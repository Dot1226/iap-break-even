import {
  BreakevenLadder,
  CohortSummaryRow,
  ModelInputs,
  ModelOutput,
  MonthlyRecord,
  SkuId,
  UnitEconomicsResult,
} from './types';
import {
  computeConsumableEconomicsForMonths,
  DAYS_PER_MONTH,
  generateSkuBillingEvents,
  getNormalizedSkuMix,
  getScaledFunnelBreakdown,
  hasAnyEnabledSku,
  SKU_ORDER,
  SkuBillingEvent,
} from './economics';
import { clamp01 } from './retention';
import {
  CAP_BOUNDARY_EPS,
  CAP_THRESHOLD_USD,
  computeEffectiveTokenCostPer1M,
  evaluateWeightedTokenPack,
  generatePaygPackEvents,
  getEffectivePacksPerTxForEvent,
  getEffectivePaygBuyerShare,
  getPaygDelayedFirstBuyerFraction,
  hasActivePaygPurchases,
} from './tokenEconomy';
import { getMonthlySpendAt } from './presets';
import {
  DD,
  ddAdd,
  ddDiv,
  ddMul,
  ddSub,
  decimalToDD,
  decimalToRat,
  RAT_ZERO,
  ratAdd,
  ratDiv,
  ratToDD,
} from './exactMath';

function safeFinite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function emptySkuMap(): Record<SkuId, number> {
  return { weekly: 0, monthly: 0, quarterly: 0, annual: 0, lifetime: 0 };
}

interface DailyFlowRegime {
  grossBookings: number;
  refunds: number;
  tax: number;
  commission: number;
  netRevenue: number;
  netRevenueLo: number; // 106-bit Double-Double low-order compensation for exact cash/profit conservation (Fixes R11-P1-07 / T142!)
  nonSubNetRevenue: number; // Strictly non-subscription IAP (Lifetime + Token Packs + Consumables) for Google Play cap
  nonSubNetRevenueLo: number; // 106-bit DD low-order compensation for Google Play cap (Fixes R12-P0-01 / T145!)
  paidCohortNetRev: number;
  organicCohortNetRev: number;
  tokenPackGross: number;
  tokenPackNetRev: number;
  secondaryNetRev: number;
  grossBySku: Record<SkuId, number>;
  netRevBySku: Record<SkuId, number>;
}

function makeDailyRegimes(totalDays: number): DailyFlowRegime[] {
  return Array.from({ length: totalDays }, () => ({
    grossBookings: 0,
    refunds: 0,
    tax: 0,
    commission: 0,
    netRevenue: 0,
    netRevenueLo: 0,
    nonSubNetRevenue: 0,
    nonSubNetRevenueLo: 0,
    paidCohortNetRev: 0,
    organicCohortNetRev: 0,
    tokenPackGross: 0,
    tokenPackNetRev: 0,
    secondaryNetRev: 0,
    grossBySku: emptySkuMap(),
    netRevBySku: emptySkuMap(),
  }));
}

interface AmortEntry {
  normalNet: number;
  normalNetLo: number;
  cappedNet: number;
  cappedNetLo: number;
}

export interface SimulationPackUsageFlags {
  subTopUpOccurred: boolean;
  paygD0Occurred: boolean;
  paygRepeatOccurred: boolean;
  anyCapTriggered: boolean;
  anyPreferentialOrderOccurred: boolean;
  anyStandardTierOrderOccurred: boolean;
  y1EndedOverCap?: boolean;
  y2EndedOverCap?: boolean;
}

/**
 * Layer 3 & Layer 4 (v2.1): Exact Daily-Cohort Three-Ledger Waterfall Engine.
 * Fixes ALL Round 2 P0/P1 findings:
 *  - R2-P0-02: Locks channel fee on TRANSACTION DAY before building revenue amortization -> ZERO permanent fake deferred revenue!
 *  - R2-P0-03: Amortizes Token Pack API cost synchronously with pack recognition days + never defers negative payment-fee losses!
 *  - R2-P0-04: Independent `mCvrScale[m]` shared across Subs, Trials, AND Pure PAYG!
 *  - R2-P0-05: Strict >$1M calendar-year threshold, separate priorYearQualifiedSmallBiz vs YTD proceeds, Google non-sub tracking!
 *  - R2-P0-06: Mutually-exclusive funnel scaling via shared `getScaledFunnelBreakdown` (distinct buyers <= installs)!
 *  - R2-P0-09 & R2-P0-10: Post-horizon daily settlement runoff + unavoidable unfulfilled future COGS + zero-activity guard!
 *  - R2-P1-02/07/09: Front-loaded pre-refund COGS, `paygAdExposureRatio`, and separated recurring vs lifetime active headcount!
 */
export function runCohortAndFinancials(
  inputs: ModelInputs,
  unitEconomics: UnitEconomicsResult,
  options?: {
    renewalMultiplier?: number;
    spendMultiplier?: number;
    fixedRefSpend?: number;
    onPackUsage?: (usage: SimulationPackUsageFlags) => void;
  }
): Omit<ModelOutput, 'reverseSeek'> {
  const renewalMultiplier = options?.renewalMultiplier ?? 1;
  const spendMultiplier = options?.spendMultiplier ?? 1;

  const horizonMonths = inputs.horizonMonths;
  const totalDays = Math.ceil(horizonMonths * DAYS_PER_MONTH);

  const hasEnabledSubSku = hasAnyEnabledSku(inputs.skus);
  const mix = getNormalizedSkuMix(inputs.skus);
  // Exact 106-bit DD SKU mix weights (eliminates decimal mix drift on single & multi-SKU portfolios! Fixes R13-P0-01!)
  let mixDenRat = RAT_ZERO;
  for (const id of SKU_ORDER) {
    const sku = inputs.skus[id];
    if (sku.enabled && sku.mixPercent > 0) {
      mixDenRat = ratAdd(mixDenRat, decimalToRat(sku.mixPercent));
    }
  }
  const mixDD: Record<SkuId, DD> = {
    weekly: [0, 0],
    monthly: [0, 0],
    quarterly: [0, 0],
    annual: [0, 0],
    lifetime: [0, 0],
  };
  if (mixDenRat.n > 0n) {
    for (const id of SKU_ORDER) {
      const sku = inputs.skus[id];
      if (sku.enabled && sku.mixPercent > 0) {
        mixDD[id] = ratToDD(ratDiv(decimalToRat(sku.mixPercent), mixDenRat));
      }
    }
  }
  const baseCpi = Math.max(0.01, inputs.acquisition.baseCpi);
  const baseCpiDD = decimalToDD(baseCpi);
  const spendMultDD = decimalToDD(spendMultiplier);

  const refSpend =
    options?.fixedRefSpend !== undefined
      ? Math.max(1000, options.fixedRefSpend)
      : inputs.acquisition.fixedRefSpend !== undefined && inputs.acquisition.fixedRefSpend !== null
      ? Math.max(1000, inputs.acquisition.fixedRefSpend)
      : Math.max(1000, (inputs.acquisition.monthlySpendSchedule[0] || 30000) * spendMultiplier);

  const dayToMonth = new Int16Array(totalDays);
  const daysPerMonth = new Int16Array(horizonMonths);
  const monthLastDay = new Int16Array(horizonMonths);
  for (let d = 0; d < totalDays; d++) {
    const mIdx = Math.min(horizonMonths - 1, Math.floor(d / DAYS_PER_MONTH));
    dayToMonth[d] = mIdx;
    daysPerMonth[mIdx] += 1;
    monthLastDay[mIdx] = d;
  }

  const mAdSpend = new Float64Array(horizonMonths);
  const mAdSpendLo = new Float64Array(horizonMonths);
  const mEffectiveCpi = new Float64Array(horizonMonths);
  const mEffectiveCpiLo = new Float64Array(horizonMonths);
  const mCvrScale = new Float64Array(horizonMonths); // Independent scale dilution factor (fixes R2-P0-04!)
  const mEffectivePaidCvr = new Float64Array(horizonMonths);
  const mPaidInstalls = new Float64Array(horizonMonths);
  const mOrganicInstalls = new Float64Array(horizonMonths);
  const mOrganicShare = new Float64Array(horizonMonths);
  const mTrialStarts = new Float64Array(horizonMonths);
  const mFirstTimeSubCharges = new Float64Array(horizonMonths);
  const mNewPaidSubs = new Float64Array(horizonMonths);
  const mNewOrganicSubs = new Float64Array(horizonMonths);

  for (let m = 0; m < horizonMonths; m++) {
    const baseScheduled = Math.max(0, getMonthlySpendAt(inputs.acquisition.monthlySpendSchedule, m));
    const [schedHi, schedLo] =
      spendMultiplier === 1
        ? decimalToDD(baseScheduled)
        : ddMul(...decimalToDD(baseScheduled), spendMultDD[0], spendMultDD[1]);
    const scheduled = Math.max(0, schedHi + schedLo);
    mAdSpend[m] = schedHi > 0 ? schedHi : 0;
    mAdSpendLo[m] = schedHi > 0 ? schedLo : 0;

    const ratio = scheduled > 0 ? Math.max(1, scheduled / refSpend) : 1;
    const doublings = Math.log2(ratio);

    const cpiMult = 1 + Math.max(0, inputs.acquisition.scaleCpiElasticity) * doublings;
    const [effCpiHi, effCpiLo] =
      doublings === 0 || inputs.acquisition.scaleCpiElasticity <= 0
        ? baseCpiDD
        : ddMul(baseCpiDD[0], baseCpiDD[1], cpiMult, 0);
    const cvrScale = Math.pow(1 - clamp01(inputs.funnel.scaleCvrDilution), doublings);

    mCvrScale[m] = cvrScale;
    mEffectiveCpi[m] = effCpiHi;
    mEffectiveCpiLo[m] = effCpiLo;
    mEffectivePaidCvr[m] = getScaledFunnelBreakdown(inputs.funnel, hasEnabledSubSku, cvrScale).totalSubCvr;

    const orgRamp = Math.max(1, inputs.acquisition.organicRampMonths);
    const orgProgress = orgRamp <= 1 ? 1 : Math.min(1, m / (orgRamp - 1));
    const orgStart = Math.max(0, Math.min(0.85, inputs.acquisition.organicShareStart));
    const orgEnd = Math.max(0, Math.min(0.85, inputs.acquisition.organicShareEnd));
    mOrganicShare[m] = orgStart + (orgEnd - orgStart) * orgProgress;
  }

  const trialDays = Math.max(0, Math.round(inputs.funnel.trialDays));
  const hasDynamicCap =
    inputs.economics.enableSmallBizCap &&
    (inputs.economics.commissionMode === 'apple_small_biz' ||
      inputs.economics.commissionMode === 'apple_cn' ||
      inputs.economics.commissionMode === 'google_play');

  const preEvents = (startDay: number, cap: boolean): Record<SkuId, SkuBillingEvent[]> => {
    const map: Record<SkuId, SkuBillingEvent[]> = {
      weekly: [], monthly: [], quarterly: [], annual: [], lifetime: [],
    };
    for (const id of SKU_ORDER) {
      if (mix[id] <= 0) continue;
      map[id] = generateSkuBillingEvents(
        inputs.skus[id],
        startDay,
        inputs.economics,
        totalDays - 1,
        cap,
        renewalMultiplier
      );
    }
    return map;
  };

  const directEventsNormal = preEvents(0, false);
  const trialEventsNormal = preEvents(trialDays, false);
  const directEventsCapped = hasDynamicCap ? preEvents(0, true) : directEventsNormal;
  const trialEventsCapped = hasDynamicCap ? preEvents(trialDays, true) : trialEventsNormal;

  // Token Economy & Consumables
  const te = inputs.tokenEconomy;
  const costPer1M = computeEffectiveTokenCostPer1M(te);
  const freeTokenCostPerInstall = te.enabled
    ? (Math.max(0, te.freeInstallGrantTokensK) / 1000) * clamp01(te.freeInstallUtilization) * costPer1M
    : 0;
  const trialExtraTokenPerStarter = te.enabled
    ? (Math.max(0, te.trialExtraTokensK) / 1000) * costPer1M
    : 0;
  const subMonthlyTokenCost = te.enabled ? Math.max(0, te.subMonthlyTokensM) * costPer1M : 0;
  const subDailyTokenCost = subMonthlyTokenCost / DAYS_PER_MONTH;

  // Per-event transaction bundling caps guarantee N_buyers <= N_tx <= N_packs! (Fixes R7-P0-04 / T64!)
  const subTopUpEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.subTopUpPacksPerBuyer));
  const paygD0EffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygInitialPacks));
  const paygRepEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygRepeatPacksPerMonth));

  const packStatsNormal = evaluateWeightedTokenPack(te, inputs.economics, false, subTopUpEffTx);
  const packStatsCapped = hasDynamicCap
    ? evaluateWeightedTokenPack(te, inputs.economics, true, subTopUpEffTx)
    : packStatsNormal;
  const packStatsPaygD0Normal = evaluateWeightedTokenPack(te, inputs.economics, false, paygD0EffTx);
  const packStatsPaygD0Capped = hasDynamicCap
    ? evaluateWeightedTokenPack(te, inputs.economics, true, paygD0EffTx)
    : packStatsPaygD0Normal;
  const packStatsPaygRepNormal = evaluateWeightedTokenPack(te, inputs.economics, false, paygRepEffTx);
  const packStatsPaygRepCapped = hasDynamicCap
    ? evaluateWeightedTokenPack(te, inputs.economics, true, paygRepEffTx)
    : packStatsPaygRepNormal;

  const subTopUpPacksPerActiveDay =
    te.enabled && te.packsEnabled && packStatsNormal.hasPacks
      ? (clamp01(te.subTopUpMonthlyBuyRate) * Math.max(0, te.subTopUpPacksPerBuyer)) / DAYS_PER_MONTH
      : 0;
  const paygActive = hasActivePaygPurchases(te, packStatsPaygD0Normal.hasPacks);
  const paygEvents = paygActive ? generatePaygPackEvents(te, totalDays - 1) : [];
  // Uses exact effective buyer share (fixes T38, T49 & T74!)
  const paygBuyerCvrBase = getEffectivePaygBuyerShare(te, packStatsPaygD0Normal.hasPacks);
  const packRecogDays = Math.max(1, Math.round(te.packRecognitionDays || 30));
  const paygAdExp = clamp01(te.paygAdExposureRatio);
  const paygPostPurchaseAdFree = te.paygAdFreeTiming === 'post_first_purchase';
  const paygDelayedFirstFrac = paygActive ? getPaygDelayedFirstBuyerFraction(te) : 0;

  const consEconPerActiveDayNormal = computeConsumableEconomicsForMonths(
    1 / DAYS_PER_MONTH,
    inputs,
    false
  );
  const consEconPerActiveDayCapped = hasDynamicCap
    ? computeConsumableEconomicsForMonths(1 / DAYS_PER_MONTH, inputs, true)
    : consEconPerActiveDayNormal;
  const hasConsumables = inputs.secondary.consumableMonthlyArppu > 0;

  const freeNonTokenCogs = Math.max(0, inputs.economics.freeUserCogsPerInstall);
  const paidSubDailyNonTokenCogs = Math.max(0, inputs.economics.paidSubMonthlyCogs) / DAYS_PER_MONTH;
  const freeIaaDaily = Math.max(0, inputs.secondary.freeUserIaaMonthlyArpu) / DAYS_PER_MONTH;
  const freeActiveDaysExact = Math.max(0, inputs.secondary.freeUserAvgActiveMonths * DAYS_PER_MONTH);

  // Daily transaction-day buckets
  const dailyNormal = makeDailyRegimes(totalDays);
  const dailyCapped = hasDynamicCap ? makeDailyRegimes(totalDays) : dailyNormal;

  // Transaction-day amortization maps: strictly POSITIVE net bookings locked to txDay!
  // Negative net settlements (unrecovered payment processing fees on refunds) are separated BEFORE merging
  // so they NEVER offset positive deferred revenue or get amortized over packRecognitionDays! (Fixes R3-P0-02 / T05!)
  const amortByTxDay: Array<Map<number, AmortEntry>> = Array.from(
    { length: totalDays },
    () => new Map<number, AmortEntry>()
  );
  const dailyUnrecoveredFeeLossNormal = new Float64Array(totalDays);
  const dailyUnrecoveredFeeLossNormalLo = new Float64Array(totalDays);
  const dailyUnrecoveredFeeLossCapped = new Float64Array(totalDays);
  const dailyUnrecoveredFeeLossCappedLo = new Float64Array(totalDays);

  const addRegimeNetDd = (reg: DailyFlowRegime, valHi: number, valLo = 0) => {
    const [nh, nl] = ddAdd(reg.netRevenue, reg.netRevenueLo, valHi, valLo);
    reg.netRevenue = nh;
    reg.netRevenueLo = nl;
  };

  const addRegimeNonSubDd = (reg: DailyFlowRegime, valHi: number, valLo = 0) => {
    const [nh, nl] = ddAdd(reg.nonSubNetRevenue, reg.nonSubNetRevenueLo, valHi, valLo);
    reg.nonSubNetRevenue = nh;
    reg.nonSubNetRevenueLo = nl;
  };

  let simSubTopUpOccurred = false;
  let simPaygD0Occurred = false;
  let simPaygRepeatOccurred = false;
  let simAnyPreferentialOrder = false;
  let simAnyStandardTierOrder = false;

  const recordAmort = (
    txDay: number,
    durationDays: number,
    posNHi: number,
    posNLo: number,
    posCHi: number,
    posCLo: number,
    lossNHi: number,
    lossNLo: number,
    lossCHi: number,
    lossCLo: number
  ) => {
    if (lossNHi + lossNLo > 1e-18) {
      const [nh, nl] = ddAdd(dailyUnrecoveredFeeLossNormal[txDay], dailyUnrecoveredFeeLossNormalLo[txDay], lossNHi, lossNLo);
      dailyUnrecoveredFeeLossNormal[txDay] = nh;
      dailyUnrecoveredFeeLossNormalLo[txDay] = nl;
    }
    if (lossCHi + lossCLo > 1e-18) {
      const [nh, nl] = ddAdd(dailyUnrecoveredFeeLossCapped[txDay], dailyUnrecoveredFeeLossCappedLo[txDay], lossCHi, lossCLo);
      dailyUnrecoveredFeeLossCapped[txDay] = nh;
      dailyUnrecoveredFeeLossCappedLo[txDay] = nl;
    }

    if (posNHi + posNLo > 1e-18 || posCHi + posCLo > 1e-18) {
      const dur = Math.max(1, Math.round(durationDays));
      const map = amortByTxDay[txDay];
      let entry = map.get(dur);
      if (!entry) {
        entry = { normalNet: 0, normalNetLo: 0, cappedNet: 0, cappedNetLo: 0 };
        map.set(dur, entry);
      }
      const [nhN, nlN] = ddAdd(entry.normalNet, entry.normalNetLo, posNHi, posNLo);
      entry.normalNet = nhN;
      entry.normalNetLo = nlN;
      const [nhC, nlC] = ddAdd(entry.cappedNet, entry.cappedNetLo, posCHi, posCLo);
      entry.cappedNet = nhC;
      entry.cappedNetLo = nlC;
    }
  };

  // Daily IAA, Active Headcount (split recurring vs lifetime!), and COGS (booked vs fulfillment-matched accrued!)
  const dailyIaaPaid = new Float64Array(totalDays);
  const dailyIaaOrg = new Float64Array(totalDays);
  const dailyActiveRecurringSubs = new Float64Array(totalDays);
  const dailyActiveLifetimeUsers = new Float64Array(totalDays);
  const dailyFreeTrialTokenCogs = new Float64Array(totalDays);
  const dailySubIncludedTokenCogs = new Float64Array(totalDays);
  const dailyTokenPackBookedCogs = new Float64Array(totalDays);
  const dailyTokenPackBookedCogsLo = new Float64Array(totalDays);
  const dailyTokenPackAccruedCogs = new Float64Array(totalDays);
  const dailyTokenPackAccruedCogsLo = new Float64Array(totalDays);
  const dailyNonTokenCogs = new Float64Array(totalDays);

  // Day-by-day post-horizon service COGS schedule for sold active orders (fixes R3-P0-03 / T06!)
  const storeLag = Math.max(0, Math.round(inputs.economics.storePayoutLagDays));
  const iaaLag = Math.max(0, Math.round(inputs.economics.iaaPayoutLagDays));
  const adLag = Math.max(0, Math.round(inputs.economics.adPaymentLagDays));
  const maxLag = Math.max(storeLag, iaaLag, adLag);
  const lifetimeDaysBound = Math.max(1, Math.round(inputs.economics.lifetimeActiveMonths * DAYS_PER_MONTH));
  let maxSkuSpillSpan = maxLag + 1;
  for (const id of SKU_ORDER) {
    if (mix[id] <= 0) continue;
    const span = id === 'lifetime' ? lifetimeDaysBound : Math.max(1, Math.round(inputs.skus[id].periodDays));
    if (span + 2 > maxSkuSpillSpan) maxSkuSpillSpan = span + 2;
  }
  const dailyPostHorizonServiceCogs = new Float64Array(maxSkuSpillSpan + 2);
  let unfulfilledFutureCogs = 0;

  // Cohort matrix exact daily tracking (106-bit Double-Double so giant zero-margin turnover never corrupts cohort ROI! Fixes R13-P1-03 / T178!)
  const cohortRowsCount = Math.min(12, horizonMonths);
  const dailyCohortPaidNormal: Float64Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Float64Array(totalDays)
  );
  const dailyCohortPaidNormalLo: Float64Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Float64Array(totalDays)
  );
  const dailyCohortPaidCapped: Float64Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Float64Array(totalDays)
  );
  const dailyCohortPaidCappedLo: Float64Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Float64Array(totalDays)
  );
  const cohortPaidIaa: number[][] = Array.from({ length: cohortRowsCount }, () =>
    new Array(horizonMonths).fill(0)
  );
  const cohortPaidCogs: number[][] = Array.from({ length: cohortRowsCount }, () =>
    new Array(horizonMonths).fill(0)
  );
  const cohortPaidCogsLo: number[][] = Array.from({ length: cohortRowsCount }, () =>
    new Array(horizonMonths).fill(0)
  );

  // O(1) difference arrays with 106-bit Knuth TwoSum compensation + integer interval counts (ZERO float cancellation drift even across 1e16 range! Fixes R8-P1-05 / T85, R9-P1-07 / T105 & R10-P1-04 / T122!)
  const diffPostServiceCogs = new Float64Array(dailyPostHorizonServiceCogs.length + 1);
  const diffPostServiceCogsLo = new Float64Array(dailyPostHorizonServiceCogs.length + 1);
  const diffPostCount = new Int32Array(dailyPostHorizonServiceCogs.length + 1);
  const diffPackAccruedCogs = new Float64Array(totalDays + 1);
  const diffPackAccruedCogsLo = new Float64Array(totalDays + 1);
  const diffPackAccruedCount = new Int32Array(totalDays + 1);
  const diffActPaid = new Float64Array(totalDays + 1);
  const diffActPaidLo = new Float64Array(totalDays + 1);
  const diffActOrg = new Float64Array(totalDays + 1);
  const diffActOrgLo = new Float64Array(totalDays + 1);
  const diffActRec = new Float64Array(totalDays + 1);
  const diffActRecLo = new Float64Array(totalDays + 1);
  const diffActLife = new Float64Array(totalDays + 1);
  const diffActLifeLo = new Float64Array(totalDays + 1);
  const diffActCount = new Int32Array(totalDays + 1);
  const diffRefTot = new Float64Array(totalDays + 1);
  const diffRefTotLo = new Float64Array(totalDays + 1);
  const diffRefCount = new Int32Array(totalDays + 1);
  const diffActCohortPaid: Float64Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Float64Array(totalDays + 1)
  );
  const diffActCohortPaidLo: Float64Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Float64Array(totalDays + 1)
  );
  const diffActCohortCount: Int32Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Int32Array(totalDays + 1)
  );
  const diffRefCohortPaid: Float64Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Float64Array(totalDays + 1)
  );
  const diffRefCohortPaidLo: Float64Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Float64Array(totalDays + 1)
  );
  const diffRefCohortCount: Int32Array[] = Array.from(
    { length: cohortRowsCount },
    () => new Int32Array(totalDays + 1)
  );

  const ddStep = (runHi: number, runLo: number, addHi: number, addLo: number): [number, number] =>
    ddAdd(runHi, runLo, addHi, addLo);

  const ddAccum = (hiArr: Float64Array, loArr: Float64Array, idx: number, val: number) => {
    const [nh, nl] = ddAdd(hiArr[idx], loArr[idx], val, 0);
    hiArr[idx] = nh;
    loArr[idx] = nl;
  };

  const ddAccumPair = (hiArr: Float64Array, loArr: Float64Array, idx: number, vHi: number, vLo: number) => {
    const [nh, nl] = ddAdd(hiArr[idx], loArr[idx], vHi, vLo);
    hiArr[idx] = nh;
    loArr[idx] = nl;
  };

  const addCohortCogsDd = (cIdx: number, mIdx: number, vHi: number, vLo = 0) => {
    const [nh, nl] = ddAdd(cohortPaidCogs[cIdx][mIdx], cohortPaidCogsLo[cIdx][mIdx], vHi, vLo);
    cohortPaidCogs[cIdx][mIdx] = nh;
    cohortPaidCogsLo[cIdx][mIdx] = nl;
  };

  // Helper: spread Token Pack API cost across packRecogDays with EXACT 106-bit DD input & completion residual! (Fixes R2-P0-03, R12-P1-02 / T156 & R13-P1-02 / T177!)
  const spreadPackApiCost = (txDay: number, totalHi: number, totalLo = 0) => {
    if (totalHi + totalLo <= 0) return;
    ddAccumPair(dailyTokenPackBookedCogs, dailyTokenPackBookedCogsLo, txDay, totalHi, totalLo);
    if (packRecogDays <= 1) {
      ddAccumPair(dailyTokenPackAccruedCogs, dailyTokenPackAccruedCogsLo, txDay, totalHi, totalLo);
      return;
    }
    const [perDayHi, perDayLo] = ddDiv(totalHi, totalLo, packRecogDays, 0);
    const orderEndDay = txDay + packRecogDays - 1;
    const spreadEnd = Math.min(totalDays, orderEndDay);
    if (spreadEnd > txDay) {
      ddAccumPair(diffPackAccruedCogs, diffPackAccruedCogsLo, txDay, perDayHi, perDayLo);
      ddAccumPair(diffPackAccruedCogs, diffPackAccruedCogsLo, spreadEnd, -perDayHi, -perDayLo);
      diffPackAccruedCount[txDay] += 1;
      diffPackAccruedCount[spreadEnd] -= 1;
    }
    if (orderEndDay < totalDays) {
      // Exact 106-bit order-completion residual guarantees sum(accrued) === totalPackApiCost identically!
      const [subH, subL] = ddMul(perDayHi, perDayLo, packRecogDays - 1, 0);
      const [remH, remL] = ddSub(totalHi, totalLo, subH, subL);
      ddAccumPair(dailyTokenPackAccruedCogs, dailyTokenPackAccruedCogsLo, orderEndDay, remH, remL);
    }
  };

  // Helper: project a subscriber sub-cohort (Direct or Trial-Converted) in 106-bit DD
  const projectSubCohort = (
    d: number,
    mIdx: number,
    paidSubsHi: number,
    paidSubsLo: number,
    orgSubsHi: number,
    orgSubsLo: number,
    eventsNormalMap: Record<SkuId, SkuBillingEvent[]>,
    eventsCappedMap: Record<SkuId, SkuBillingEvent[]>
  ) => {
    if (paidSubsHi + paidSubsLo + orgSubsHi + orgSubsLo <= 0) return;
    for (const id of SKU_ORDER) {
      const w = mix[id];
      if (w <= 0) continue;
      const [wHi, wLo] = mixDD[id];
      const isLifetime = id === 'lifetime';
      const [skuPaidHi, skuPaidLo] = ddMul(paidSubsHi, paidSubsLo, wHi, wLo);
      const [skuOrgHi, skuOrgLo] = ddMul(orgSubsHi, orgSubsLo, wHi, wLo);
      const skuPaid = skuPaidHi + skuPaidLo;
      const skuOrg = skuOrgHi + skuOrgLo;
      const [totSubsHi, totSubsLo] = ddAdd(skuPaidHi, skuPaidLo, skuOrgHi, skuOrgLo);
      const totSubs = totSubsHi + totSubsLo;
      const evsN = eventsNormalMap[id];
      const evsC = eventsCappedMap[id];

      for (let idx = 0; idx < evsN.length; idx++) {
        const en = evsN[idx];
        const eventAbsDay = d + en.day;
        if (eventAbsDay >= totalDays) break;

        const tm = dayToMonth[eventAbsDay];

        if (en.cycle === 0) {
          mFirstTimeSubCharges[tm] += totSubs * en.chargeProb;
        }

        const dn = dailyNormal[eventAbsDay];
        const gN = totSubs * en.grossPerSub;
        const [nNHi, nNLo] = ddMul(totSubsHi, totSubsLo, en.netRevPerSub, en.netRevLoPerSub);
        const nN = nNHi + nNLo;
        const [pNetNHi, pNetNLo] = ddMul(skuPaidHi, skuPaidLo, en.netRevPerSub, en.netRevLoPerSub);
        dn.grossBookings += gN;
        dn.refunds += totSubs * en.refundPerSub;
        dn.tax += totSubs * en.taxPerSub;
        dn.commission += totSubs * en.commissionPerSub;
        addRegimeNetDd(dn, nNHi, nNLo);
        if (isLifetime) addRegimeNonSubDd(dn, nNHi, nNLo);
        dn.paidCohortNetRev += pNetNHi + pNetNLo;
        dn.organicCohortNetRev += skuOrg * en.netRevPerSub;
        dn.grossBySku[id] += gN;
        dn.netRevBySku[id] += nN;
        if (mIdx < cohortRowsCount) {
          ddAccumPair(dailyCohortPaidNormal[mIdx], dailyCohortPaidNormalLo[mIdx], eventAbsDay, pNetNHi, pNetNLo);
        }

        const [posNHi, posNLo] = ddMul(totSubsHi, totSubsLo, en.posDeferrablePerSub, en.posDeferrableLoPerSub);
        const [lossNHi, lossNLo] = ddMul(totSubsHi, totSubsLo, en.immediateLossPerSub, en.immediateLossLoPerSub);
        let posCHi = posNHi, posCLo = posNLo;
        let lossCHi = lossNHi, lossCLo = lossNLo;
        if (hasDynamicCap) {
          const ec = evsC[idx];
          const dc = dailyCapped[eventAbsDay];
          const gC = totSubs * ec.grossPerSub;
          const [nCHi, nCLo] = ddMul(totSubsHi, totSubsLo, ec.netRevPerSub, ec.netRevLoPerSub);
          const nC = nCHi + nCLo;
          const [pNetCHi, pNetCLo] = ddMul(skuPaidHi, skuPaidLo, ec.netRevPerSub, ec.netRevLoPerSub);
          [posCHi, posCLo] = ddMul(totSubsHi, totSubsLo, ec.posDeferrablePerSub, ec.posDeferrableLoPerSub);
          [lossCHi, lossCLo] = ddMul(totSubsHi, totSubsLo, ec.immediateLossPerSub, ec.immediateLossLoPerSub);
          dc.grossBookings += gC;
          dc.refunds += totSubs * ec.refundPerSub;
          dc.tax += totSubs * ec.taxPerSub;
          dc.commission += totSubs * ec.commissionPerSub;
          addRegimeNetDd(dc, nCHi, nCLo);
          if (isLifetime) addRegimeNonSubDd(dc, nCHi, nCLo);
          dc.paidCohortNetRev += pNetCHi + pNetCLo;
          dc.organicCohortNetRev += skuOrg * ec.netRevPerSub;
          dc.grossBySku[id] += gC;
          dc.netRevBySku[id] += nC;
          if (mIdx < cohortRowsCount) {
            ddAccumPair(dailyCohortPaidCapped[mIdx], dailyCohortPaidCappedLo[mIdx], eventAbsDay, pNetCHi, pNetCLo);
          }
        }

        // Exact refund-outcome split locked to eventAbsDay's cap weight! (Fixes R4-P0-03 / T19!)
        recordAmort(eventAbsDay, en.activeDaysInCycle, posNHi, posNLo, posCHi, posCLo, lossNHi, lossNLo, lossCHi, lossCLo);

        // Daily service coverage: non-refunded users full cycle + refunded users front-loaded (fixes R2-P1-02!)
        const paidNetActive = skuPaid * en.netActiveProb;
        const orgNetActive = skuOrg * en.netActiveProb;
        const totNetActive = paidNetActive + orgNetActive;

        const paidRefunded = skuPaid * en.refundedProb;
        const totRefunded = totSubs * en.refundedProb;

        const activeFullDays = en.activeDaysInCycle;
        const inHorizonEnd = Math.min(totalDays, eventAbsDay + activeFullDays);
        const spillFullDays = Math.max(0, eventAbsDay + activeFullDays - totalDays);

        // Track day-by-day unavoidable post-horizon service/token COGS for sold active cycles! (Fixes R3-P0-03 / T06!)
        const dailyServiceUnitCost = subDailyTokenCost + paidSubDailyNonTokenCogs;
        if (spillFullDays > 0 && dailyServiceUnitCost > 0) {
          const perDaySpill = totNetActive * dailyServiceUnitCost;
          unfulfilledFutureCogs += spillFullDays * perDaySpill;
          const postEnd = Math.min(dailyPostHorizonServiceCogs.length, eventAbsDay + activeFullDays - totalDays);
          if (postEnd > 0) {
            ddAccum(diffPostServiceCogs, diffPostServiceCogsLo, 0, perDaySpill);
            ddAccum(diffPostServiceCogs, diffPostServiceCogsLo, postEnd, -perDaySpill);
            diffPostCount[0] += 1;
            diffPostCount[postEnd] -= 1;
          }
        }

        // Front-loaded refunded user pre-refund usage [eventAbsDay, eventAbsDay + refundActiveDays)
        // ZERO arbitrary 1e-9 cutoff so tiny fractional service spans with huge unit token cost stay exact! (Fixes R9-P0-08 / T98!)
        const refDays = en.refundActiveDays;
        if (totRefunded > 0 && refDays > 0) {
          const fullRefDays = Math.floor(refDays);
          const fracRef = refDays - fullRefDays;
          const refEnd = Math.min(totalDays, eventAbsDay + fullRefDays);
          if (refEnd > eventAbsDay) {
            ddAccum(diffRefTot, diffRefTotLo, eventAbsDay, totRefunded);
            ddAccum(diffRefTot, diffRefTotLo, refEnd, -totRefunded);
            diffRefCount[eventAbsDay] += 1;
            diffRefCount[refEnd] -= 1;
            if (mIdx < cohortRowsCount) {
              ddAccum(diffRefCohortPaid[mIdx], diffRefCohortPaidLo[mIdx], eventAbsDay, paidRefunded);
              ddAccum(diffRefCohortPaid[mIdx], diffRefCohortPaidLo[mIdx], refEnd, -paidRefunded);
              diffRefCohortCount[mIdx][eventAbsDay] += 1;
              diffRefCohortCount[mIdx][refEnd] -= 1;
            }
          }
          if (fracRef > 0 && eventAbsDay + fullRefDays < totalDays) {
            const t = eventAbsDay + fullRefDays;
            const sm = dayToMonth[t];
            if (subDailyTokenCost > 0) {
              dailySubIncludedTokenCogs[t] += totRefunded * fracRef * subDailyTokenCost;
              if (mIdx < cohortRowsCount) addCohortCogsDd(mIdx, sm, paidRefunded * fracRef * subDailyTokenCost);
            }
            if (paidSubDailyNonTokenCogs > 0) {
              dailyNonTokenCogs[t] += totRefunded * fracRef * paidSubDailyNonTokenCogs;
              if (mIdx < cohortRowsCount) addCohortCogsDd(mIdx, sm, paidRefunded * fracRef * paidSubDailyNonTokenCogs);
            }
          }
          const spillRefDays = Math.max(0, eventAbsDay + refDays - totalDays);
          if (spillRefDays > 0 && dailyServiceUnitCost > 0) {
            const perDayRefSpill = totRefunded * dailyServiceUnitCost;
            unfulfilledFutureCogs += spillRefDays * perDayRefSpill;
            const postStartDay = Math.max(totalDays, eventAbsDay);
            const refFullEnd = eventAbsDay + fullRefDays;
            const sIdx = postStartDay - totalDays;
            const eIdx = Math.min(dailyPostHorizonServiceCogs.length, refFullEnd - totalDays);
            if (eIdx > sIdx) {
              ddAccum(diffPostServiceCogs, diffPostServiceCogsLo, sIdx, perDayRefSpill);
              ddAccum(diffPostServiceCogs, diffPostServiceCogsLo, eIdx, -perDayRefSpill);
              diffPostCount[sIdx] += 1;
              diffPostCount[eIdx] -= 1;
            }
            if (fracRef > 0 && refFullEnd >= totalDays) {
              const postIdx = refFullEnd - totalDays;
              if (postIdx < dailyPostHorizonServiceCogs.length) {
                dailyPostHorizonServiceCogs[postIdx] += perDayRefSpill * fracRef;
              }
            }
          }
        }

        if (inHorizonEnd > eventAbsDay && totNetActive > 0) {
          ddAccum(diffActPaid, diffActPaidLo, eventAbsDay, paidNetActive);
          ddAccum(diffActPaid, diffActPaidLo, inHorizonEnd, -paidNetActive);
          ddAccum(diffActOrg, diffActOrgLo, eventAbsDay, orgNetActive);
          ddAccum(diffActOrg, diffActOrgLo, inHorizonEnd, -orgNetActive);
          diffActCount[eventAbsDay] += 1;
          diffActCount[inHorizonEnd] -= 1;
          if (isLifetime) {
            ddAccum(diffActLife, diffActLifeLo, eventAbsDay, totNetActive);
            ddAccum(diffActLife, diffActLifeLo, inHorizonEnd, -totNetActive);
          } else {
            ddAccum(diffActRec, diffActRecLo, eventAbsDay, totNetActive);
            ddAccum(diffActRec, diffActRecLo, inHorizonEnd, -totNetActive);
          }
          if (mIdx < cohortRowsCount && paidNetActive > 0) {
            ddAccum(diffActCohortPaid[mIdx], diffActCohortPaidLo[mIdx], eventAbsDay, paidNetActive);
            ddAccum(diffActCohortPaid[mIdx], diffActCohortPaidLo[mIdx], inHorizonEnd, -paidNetActive);
            diffActCohortCount[mIdx][eventAbsDay] += 1;
            diffActCohortCount[mIdx][inHorizonEnd] -= 1;
          }
        }
      }
    }
  };

  // Main Daily Cohort Acquisition Loop (D0..totalDays-1) in 106-bit DD!
  // Precompute all month-constant DD volumes once per month (<= 24 months, NOT 730 days!) for zero-overhead 106-bit precision!
  const orgMult = Math.max(0, inputs.acquisition.organicQualityMultiplier);
  const freeNonTokenCogsDD = decimalToDD(freeNonTokenCogs);
  const freeTokenCostPerInstallDD = decimalToDD(freeTokenCostPerInstall);
  const trialExtraTokenPerStarterDD = decimalToDD(trialExtraTokenPerStarter);
  const paygEventPacksDD = paygEvents.map((pev) => decimalToDD(pev.expectedPacksPerBuyer));
  const computeFunnelRateDD = (rateVal: number, scaleFactor: number): DD =>
    scaleFactor === 1 ? decimalToDD(rateVal) : [rateVal, 0];

  const monthCache = Array.from({ length: horizonMonths }, (_, mIdx) => {
    const [daySpendHi, daySpendLo] =
      daysPerMonth[mIdx] > 0
        ? ddDiv(mAdSpend[mIdx], mAdSpendLo[mIdx], daysPerMonth[mIdx], 0)
        : [0, 0];
    const [paidInstallsHi, paidInstallsLo] = ddDiv(daySpendHi, daySpendLo, mEffectiveCpi[mIdx], mEffectiveCpiLo[mIdx]);
    const orgShare = mOrganicShare[mIdx];
    const cvrScale = mCvrScale[mIdx];
    let orgInstallsHi = 0, orgInstallsLo = 0;
    if (orgShare > 0) {
      const [osHi, osLo] = decimalToDD(orgShare);
      const [omHi, omLo] = ddSub(1, 0, osHi, osLo);
      const [orHi, orLo] = ddDiv(osHi, osLo, omHi, omLo);
      [orgInstallsHi, orgInstallsLo] = ddMul(paidInstallsHi, paidInstallsLo, orHi, orLo);
    }
    const paidInstalls = paidInstallsHi + paidInstallsLo;
    const orgInstalls = orgInstallsHi + orgInstallsLo;
    const totInstalls = paidInstalls + orgInstalls;
    const pFunnel = getScaledFunnelBreakdown(inputs.funnel, hasEnabledSubSku, cvrScale);
    const oFunnel = getScaledFunnelBreakdown(inputs.funnel, hasEnabledSubSku, cvrScale * orgMult);
    const [pDirCvrHi, pDirCvrLo] = computeFunnelRateDD(pFunnel.directSubCvr, cvrScale);
    const [pTrlCvrHi, pTrlCvrLo] = computeFunnelRateDD(pFunnel.trialConvertedSubCvr, cvrScale);
    const [oDirCvrHi, oDirCvrLo] = computeFunnelRateDD(oFunnel.directSubCvr, cvrScale * orgMult);
    const [oTrlCvrHi, oTrlCvrLo] = computeFunnelRateDD(oFunnel.trialConvertedSubCvr, cvrScale * orgMult);
    const [pDirectSubsHi, pDirectSubsLo] = ddMul(paidInstallsHi, paidInstallsLo, pDirCvrHi, pDirCvrLo);
    const pTrialStarts = paidInstalls * pFunnel.trialStartRateInstall;
    const [pTrialConvSubsHi, pTrialConvSubsLo] = ddMul(paidInstallsHi, paidInstallsLo, pTrlCvrHi, pTrlCvrLo);
    const [oDirectSubsHi, oDirectSubsLo] = ddMul(orgInstallsHi, orgInstallsLo, oDirCvrHi, oDirCvrLo);
    const oTrialStarts = orgInstalls * oFunnel.trialStartRateInstall;
    const [oTrialConvSubsHi, oTrialConvSubsLo] = ddMul(orgInstallsHi, orgInstallsLo, oTrlCvrHi, oTrlCvrLo);

    const pPaygRate = clamp01(paygBuyerCvrBase * cvrScale);
    const oPaygRate = clamp01(paygBuyerCvrBase * cvrScale * orgMult);
    const [pRemSubHi, pRemSubLo] = ddSub(1, 0, ...computeFunnelRateDD(pFunnel.totalSubCvr, cvrScale));
    const [oRemSubHi, oRemSubLo] = ddSub(1, 0, ...computeFunnelRateDD(oFunnel.totalSubCvr, cvrScale * orgMult));
    const [pPaygEffHi, pPaygEffLo] = ddMul(pRemSubHi, pRemSubLo, ...computeFunnelRateDD(pPaygRate, cvrScale));
    const [oPaygEffHi, oPaygEffLo] = ddMul(oRemSubHi, oRemSubLo, ...computeFunnelRateDD(oPaygRate, cvrScale * orgMult));
    const [pPaygBuyersHi, pPaygBuyersLo] = ddMul(paidInstallsHi, paidInstallsLo, pPaygEffHi, pPaygEffLo);
    const [oPaygBuyersHi, oPaygBuyersLo] = ddMul(orgInstallsHi, orgInstallsLo, oPaygEffHi, oPaygEffLo);
    return {
      paidInstallsHi, paidInstallsLo, paidInstalls, orgInstalls, totInstalls,
      pFunnel, oFunnel,
      pDirectSubsHi, pDirectSubsLo, pTrialStarts, pTrialConvSubsHi, pTrialConvSubsLo,
      oDirectSubsHi, oDirectSubsLo, oTrialStarts, oTrialConvSubsHi, oTrialConvSubsLo,
      pPaygEff: pPaygEffHi + pPaygEffLo, oPaygEff: oPaygEffHi + oPaygEffLo,
      pPaygBuyersHi, pPaygBuyersLo, oPaygBuyersHi, oPaygBuyersLo,
    };
  });

  for (let d = 0; d < totalDays; d++) {
    const mIdx = dayToMonth[d];
    const mc = monthCache[mIdx];
    const {
      paidInstallsHi, paidInstallsLo, paidInstalls, orgInstalls, totInstalls,
      pFunnel, oFunnel,
      pDirectSubsHi, pDirectSubsLo, pTrialStarts, pTrialConvSubsHi, pTrialConvSubsLo,
      oDirectSubsHi, oDirectSubsLo, oTrialStarts, oTrialConvSubsHi, oTrialConvSubsLo,
      pPaygEff, oPaygEff, pPaygBuyersHi, pPaygBuyersLo, oPaygBuyersHi, oPaygBuyersLo,
    } = mc;

    mPaidInstalls[mIdx] += paidInstalls;
    mOrganicInstalls[mIdx] += orgInstalls;
    mTrialStarts[mIdx] += pTrialStarts + oTrialStarts;
    mNewPaidSubs[mIdx] += pDirectSubsHi + pDirectSubsLo + pTrialConvSubsHi + pTrialConvSubsLo;
    mNewOrganicSubs[mIdx] += oDirectSubsHi + oDirectSubsLo + oTrialConvSubsHi + oTrialConvSubsLo;

    if (freeNonTokenCogs > 0) {
      dailyNonTokenCogs[d] += totInstalls * freeNonTokenCogs;
      if (mIdx < cohortRowsCount) {
        const [fcHi, fcLo] = ddMul(paidInstallsHi, paidInstallsLo, freeNonTokenCogsDD[0], freeNonTokenCogsDD[1]);
        addCohortCogsDd(mIdx, mIdx, fcHi, fcLo);
      }
    }
    if (freeTokenCostPerInstall > 0) {
      dailyFreeTrialTokenCogs[d] += totInstalls * freeTokenCostPerInstall;
      if (mIdx < cohortRowsCount) {
        const [ftHi, ftLo] = ddMul(paidInstallsHi, paidInstallsLo, freeTokenCostPerInstallDD[0], freeTokenCostPerInstallDD[1]);
        addCohortCogsDd(mIdx, mIdx, ftHi, ftLo);
      }
    }
    if (trialExtraTokenPerStarter > 0) {
      dailyFreeTrialTokenCogs[d] += (pTrialStarts + oTrialStarts) * trialExtraTokenPerStarter;
      if (mIdx < cohortRowsCount) {
        const [ttHi, ttLo] = ddMul(pTrialStarts, 0, trialExtraTokenPerStarterDD[0], trialExtraTokenPerStarterDD[1]);
        addCohortCogsDd(mIdx, mIdx, ttHi, ttLo);
      }
    }

    projectSubCohort(d, mIdx, pDirectSubsHi, pDirectSubsLo, oDirectSubsHi, oDirectSubsLo, directEventsNormal, directEventsCapped);
    projectSubCohort(d, mIdx, pTrialConvSubsHi, pTrialConvSubsLo, oTrialConvSubsHi, oTrialConvSubsLo, trialEventsNormal, trialEventsCapped);

    if (paygBuyerCvrBase > 0 && paygEvents.length > 0) {

      if (pPaygBuyersHi + pPaygBuyersLo + oPaygBuyersHi + oPaygBuyersLo > 0) {
        for (let pIdx = 0; pIdx < paygEvents.length; pIdx++) {
          const pev = paygEvents[pIdx];
          const eventAbsDay = d + pev.day;
          if (eventAbsDay >= totalDays) break;
          const tm = dayToMonth[eventAbsDay];

          const [evPkHi, evPkLo] = paygEventPacksDD[pIdx];
          const [pPacksHi, pPacksLo] = ddMul(pPaygBuyersHi, pPaygBuyersLo, evPkHi, evPkLo);
          const [oPacksHi, oPacksLo] = ddMul(oPaygBuyersHi, oPaygBuyersLo, evPkHi, evPkLo);
          const [tPacksHi, tPacksLo] = ddAdd(pPacksHi, pPacksLo, oPacksHi, oPacksLo);
          const oPacks = oPacksHi + oPacksLo;
          const tPacks = tPacksHi + tPacksLo;
          const psN = pev.cycle === 0 ? packStatsPaygD0Normal : packStatsPaygRepNormal;
          const psC = pev.cycle === 0 ? packStatsPaygD0Capped : packStatsPaygRepCapped;
          if (tPacks > 0) {
            if (pev.cycle === 0) simPaygD0Occurred = true;
            else simPaygRepeatOccurred = true;
          }

          const dN = dailyNormal[eventAbsDay];
          const [pkNetNHi, pkNetNLo] = ddMul(tPacksHi, tPacksLo, psN.netRevenue, psN.netRevenueLo);
          const [pPkNetNHi, pPkNetNLo] = ddMul(pPacksHi, pPacksLo, psN.netRevenue, psN.netRevenueLo);
          dN.grossBookings += tPacks * psN.grossPaid;
          dN.refunds += tPacks * psN.refund;
          dN.tax += tPacks * psN.tax;
          dN.commission += tPacks * psN.commission;
          addRegimeNetDd(dN, pkNetNHi, pkNetNLo);
          addRegimeNonSubDd(dN, pkNetNHi, pkNetNLo);
          dN.paidCohortNetRev += pPkNetNHi + pPkNetNLo;
          dN.organicCohortNetRev += oPacks * psN.netRevenue;
          dN.tokenPackGross += tPacks * psN.grossPaid;
          dN.tokenPackNetRev += pkNetNHi + pkNetNLo;
          if (mIdx < cohortRowsCount) {
            ddAccumPair(dailyCohortPaidNormal[mIdx], dailyCohortPaidNormalLo[mIdx], eventAbsDay, pPkNetNHi, pPkNetNLo);
          }

          const [posNHi, posNLo] = ddMul(tPacksHi, tPacksLo, psN.positiveDeferrableNet, psN.positiveDeferrableNetLo);
          const [lossNHi, lossNLo] = ddMul(tPacksHi, tPacksLo, psN.immediateFeeLoss, psN.immediateFeeLossLo);
          let posCHi = posNHi, posCLo = posNLo;
          let lossCHi = lossNHi, lossCLo = lossNLo;
          if (hasDynamicCap) {
            const dC = dailyCapped[eventAbsDay];
            const [pkNetCHi, pkNetCLo] = ddMul(tPacksHi, tPacksLo, psC.netRevenue, psC.netRevenueLo);
            const [pPkNetCHi, pPkNetCLo] = ddMul(pPacksHi, pPacksLo, psC.netRevenue, psC.netRevenueLo);
            [posCHi, posCLo] = ddMul(tPacksHi, tPacksLo, psC.positiveDeferrableNet, psC.positiveDeferrableNetLo);
            [lossCHi, lossCLo] = ddMul(tPacksHi, tPacksLo, psC.immediateFeeLoss, psC.immediateFeeLossLo);
            dC.grossBookings += tPacks * psC.grossPaid;
            dC.refunds += tPacks * psC.refund;
            dC.tax += tPacks * psC.tax;
            dC.commission += tPacks * psC.commission;
            addRegimeNetDd(dC, pkNetCHi, pkNetCLo);
            addRegimeNonSubDd(dC, pkNetCHi, pkNetCLo);
            dC.paidCohortNetRev += pPkNetCHi + pPkNetCLo;
            dC.organicCohortNetRev += oPacks * psC.netRevenue;
            dC.tokenPackGross += tPacks * psC.grossPaid;
            dC.tokenPackNetRev += pkNetCHi + pkNetCLo;
            if (mIdx < cohortRowsCount) {
              ddAccumPair(dailyCohortPaidCapped[mIdx], dailyCohortPaidCappedLo[mIdx], eventAbsDay, pPkNetCHi, pPkNetCLo);
            }
          }

          recordAmort(eventAbsDay, packRecogDays, posNHi, posNLo, posCHi, posCLo, lossNHi, lossNLo, lossCHi, lossCLo);
          const [tApiHi, tApiLo] = ddMul(tPacksHi, tPacksLo, psN.tokenApiCost, psN.tokenApiCostLo);
          spreadPackApiCost(eventAbsDay, tApiHi, tApiLo);
          if (mIdx < cohortRowsCount) {
            const [pApiHi, pApiLo] = ddMul(pPacksHi, pPacksLo, psN.tokenApiCost, psN.tokenApiCostLo);
            addCohortCogsDd(mIdx, tm, pApiHi, pApiLo);
          }
        }
      }
    }

    // Free-User IAA respecting `paygAdExposureRatio` & explicit `paygAdFreeTiming`! (Fixes R2-P1-07 & R7-P1-08 / T74!)
    if (freeIaaDaily > 0 && freeActiveDaysExact > 0) {
      const pIaaUsers = paidInstalls * ((1 - pFunnel.totalSubCvr - pPaygEff) + pPaygEff * paygAdExp);
      const oIaaUsers = orgInstalls * ((1 - oFunnel.totalSubCvr - oPaygEff) + oPaygEff * paygAdExp);
      const pPreBonus =
        paygPostPurchaseAdFree && paygDelayedFirstFrac > 0 && paygAdExp < 1
          ? paidInstalls * pPaygEff * paygDelayedFirstFrac * (1 - paygAdExp)
          : 0;
      const oPreBonus =
        paygPostPurchaseAdFree && paygDelayedFirstFrac > 0 && paygAdExp < 1
          ? orgInstalls * oPaygEff * paygDelayedFirstFrac * (1 - paygAdExp)
          : 0;
      const d30Cutoff = Math.round(DAYS_PER_MONTH);
      const fullDays = Math.floor(freeActiveDaysExact);
      const fracDay = freeActiveDaysExact - fullDays;
      const fullEnd = Math.min(totalDays, d + fullDays);
      for (let t = d; t < fullEnd; t++) {
        const tm = dayToMonth[t];
        const preExtraP = t - d < d30Cutoff ? pPreBonus : 0;
        const preExtraO = t - d < d30Cutoff ? oPreBonus : 0;
        const pRev = (pIaaUsers + preExtraP) * freeIaaDaily;
        const oRev = (oIaaUsers + preExtraO) * freeIaaDaily;
        dailyIaaPaid[t] += pRev;
        dailyIaaOrg[t] += oRev;
        if (mIdx < cohortRowsCount) cohortPaidIaa[mIdx][tm] += pRev;
      }
      if (fracDay > 0 && d + fullDays < totalDays) {
        const t = d + fullDays;
        const tm = dayToMonth[t];
        const preExtraP = fullDays < d30Cutoff ? pPreBonus : 0;
        const preExtraO = fullDays < d30Cutoff ? oPreBonus : 0;
        const pRev = (pIaaUsers + preExtraP) * freeIaaDaily * fracDay;
        const oRev = (oIaaUsers + preExtraO) * freeIaaDaily * fracDay;
        dailyIaaPaid[t] += pRev;
        dailyIaaOrg[t] += oRev;
        if (mIdx < cohortRowsCount) cohortPaidIaa[mIdx][tm] += pRev;
      }
    }
  }

  // O(N) Prefix-Sum Flush with 106-bit Knuth TwoSum + EXACT zero-snap whenever active integer interval count === 0! (Fixes R8-P1-05 / T85 & R10-P1-04 / T122!)
  let runPostCogs = 0, runPostCogsLo = 0;
  let runPostCnt = 0;
  for (let i = 0; i < dailyPostHorizonServiceCogs.length; i++) {
    runPostCnt += diffPostCount[i];
    if (runPostCnt <= 0) {
      runPostCogs = 0; runPostCogsLo = 0;
    } else {
      const [nh, nl] = ddStep(runPostCogs, runPostCogsLo, diffPostServiceCogs[i], diffPostServiceCogsLo[i]);
      runPostCogs = nh; runPostCogsLo = nl;
    }
    dailyPostHorizonServiceCogs[i] += Math.max(0, runPostCogs + runPostCogsLo);
  }

  let runActPaid = 0, runActPaidLo = 0;
  let runActOrg = 0, runActOrgLo = 0;
  let runActRec = 0, runActRecLo = 0;
  let runActLife = 0, runActLifeLo = 0;
  let runActCnt = 0;
  let runRefTot = 0, runRefTotLo = 0;
  let runRefCnt = 0;
  const runActCohortPaid = new Float64Array(cohortRowsCount);
  const runActCohortPaidLo = new Float64Array(cohortRowsCount);
  const runActCohortCnt = new Int32Array(cohortRowsCount);
  const runRefCohortPaid = new Float64Array(cohortRowsCount);
  const runRefCohortPaidLo = new Float64Array(cohortRowsCount);
  const runRefCohortCnt = new Int32Array(cohortRowsCount);

  for (let t = 0; t < totalDays; t++) {
    runActCnt += diffActCount[t];
    if (runActCnt <= 0) {
      runActPaid = 0; runActPaidLo = 0;
      runActOrg = 0; runActOrgLo = 0;
      runActRec = 0; runActRecLo = 0;
      runActLife = 0; runActLifeLo = 0;
    } else {
      [runActPaid, runActPaidLo] = ddStep(runActPaid, runActPaidLo, diffActPaid[t], diffActPaidLo[t]);
      [runActOrg, runActOrgLo] = ddStep(runActOrg, runActOrgLo, diffActOrg[t], diffActOrgLo[t]);
      [runActRec, runActRecLo] = ddStep(runActRec, runActRecLo, diffActRec[t], diffActRecLo[t]);
      [runActLife, runActLifeLo] = ddStep(runActLife, runActLifeLo, diffActLife[t], diffActLifeLo[t]);
    }
    runRefCnt += diffRefCount[t];
    if (runRefCnt <= 0) {
      runRefTot = 0; runRefTotLo = 0;
    } else {
      [runRefTot, runRefTotLo] = ddStep(runRefTot, runRefTotLo, diffRefTot[t], diffRefTotLo[t]);
    }
    const actPaidVal = Math.max(0, runActPaid + runActPaidLo);
    const actOrgVal = Math.max(0, runActOrg + runActOrgLo);
    const actRecVal = Math.max(0, runActRec + runActRecLo);
    const actLifeVal = Math.max(0, runActLife + runActLifeLo);
    const refTotVal = Math.max(0, runRefTot + runRefTotLo);
    const totNetActive = actPaidVal + actOrgVal;
    const segMonth = dayToMonth[t];

    dailyActiveRecurringSubs[t] += actRecVal;
    dailyActiveLifetimeUsers[t] += actLifeVal;

    if (subDailyTokenCost > 0) {
      dailySubIncludedTokenCogs[t] += (totNetActive + refTotVal) * subDailyTokenCost;
    }
    if (paidSubDailyNonTokenCogs > 0) {
      dailyNonTokenCogs[t] += (totNetActive + refTotVal) * paidSubDailyNonTokenCogs;
    }

    // Path A: Active Subscriber Token Top-Up Packs (O(1) per day, 106-bit DD!)
    if (subTopUpPacksPerActiveDay > 0 && totNetActive > 0) {
      const [pPacksHi, pPacksLo] = ddMul(actPaidVal, 0, subTopUpPacksPerActiveDay, 0);
      const [oPacksHi, oPacksLo] = ddMul(actOrgVal, 0, subTopUpPacksPerActiveDay, 0);
      const [tPacksHi, tPacksLo] = ddAdd(pPacksHi, pPacksLo, oPacksHi, oPacksLo);
      const pPacks = pPacksHi + pPacksLo;
      const oPacks = oPacksHi + oPacksLo;
      const tPacks = tPacksHi + tPacksLo;
      if (tPacks > 0) simSubTopUpOccurred = true;

      const dN = dailyNormal[t];
      const [pkNetNHi, pkNetNLo] = ddMul(tPacksHi, tPacksLo, packStatsNormal.netRevenue, packStatsNormal.netRevenueLo);
      dN.grossBookings += tPacks * packStatsNormal.grossPaid;
      dN.refunds += tPacks * packStatsNormal.refund;
      dN.tax += tPacks * packStatsNormal.tax;
      dN.commission += tPacks * packStatsNormal.commission;
      addRegimeNetDd(dN, pkNetNHi, pkNetNLo);
      addRegimeNonSubDd(dN, pkNetNHi, pkNetNLo);
      dN.paidCohortNetRev += pPacks * packStatsNormal.netRevenue;
      dN.organicCohortNetRev += oPacks * packStatsNormal.netRevenue;
      dN.tokenPackGross += tPacks * packStatsNormal.grossPaid;
      dN.tokenPackNetRev += pkNetNHi + pkNetNLo;

      const [posNHi, posNLo] = ddMul(tPacksHi, tPacksLo, packStatsNormal.positiveDeferrableNet, packStatsNormal.positiveDeferrableNetLo);
      const [lossNHi, lossNLo] = ddMul(tPacksHi, tPacksLo, packStatsNormal.immediateFeeLoss, packStatsNormal.immediateFeeLossLo);
      let posCHi = posNHi, posCLo = posNLo;
      let lossCHi = lossNHi, lossCLo = lossNLo;
      if (hasDynamicCap) {
        const dC = dailyCapped[t];
        const [pkNetCHi, pkNetCLo] = ddMul(tPacksHi, tPacksLo, packStatsCapped.netRevenue, packStatsCapped.netRevenueLo);
        [posCHi, posCLo] = ddMul(tPacksHi, tPacksLo, packStatsCapped.positiveDeferrableNet, packStatsCapped.positiveDeferrableNetLo);
        [lossCHi, lossCLo] = ddMul(tPacksHi, tPacksLo, packStatsCapped.immediateFeeLoss, packStatsCapped.immediateFeeLossLo);
        dC.grossBookings += tPacks * packStatsCapped.grossPaid;
        dC.refunds += tPacks * packStatsCapped.refund;
        dC.tax += tPacks * packStatsCapped.tax;
        dC.commission += tPacks * packStatsCapped.commission;
        addRegimeNetDd(dC, pkNetCHi, pkNetCLo);
        addRegimeNonSubDd(dC, pkNetCHi, pkNetCLo);
        dC.paidCohortNetRev += pPacks * packStatsCapped.netRevenue;
        dC.organicCohortNetRev += oPacks * packStatsCapped.netRevenue;
        dC.tokenPackGross += tPacks * packStatsCapped.grossPaid;
        dC.tokenPackNetRev += pkNetCHi + pkNetCLo;
      }

      recordAmort(t, packRecogDays, posNHi, posNLo, posCHi, posCLo, lossNHi, lossNLo, lossCHi, lossCLo);
      const [tApiHi, tApiLo] = ddMul(tPacksHi, tPacksLo, packStatsNormal.tokenApiCost, packStatsNormal.tokenApiCostLo);
      spreadPackApiCost(t, tApiHi, tApiLo);
    }

    // Optional Non-Token Consumables (O(1) per day, 106-bit DD!)
    if (hasConsumables && totNetActive > 0) {
      const dN = dailyNormal[t];
      const [cNetNHi, cNetNLo] = ddMul(totNetActive, 0, consEconPerActiveDayNormal.netRevenue, consEconPerActiveDayNormal.netRevenueLo);
      dN.grossBookings += totNetActive * consEconPerActiveDayNormal.grossPaid;
      dN.refunds += totNetActive * consEconPerActiveDayNormal.refund;
      dN.tax += totNetActive * consEconPerActiveDayNormal.tax;
      dN.commission += totNetActive * consEconPerActiveDayNormal.commission;
      addRegimeNetDd(dN, cNetNHi, cNetNLo);
      addRegimeNonSubDd(dN, cNetNHi, cNetNLo);
      dN.paidCohortNetRev += actPaidVal * consEconPerActiveDayNormal.netRevenue;
      dN.organicCohortNetRev += actOrgVal * consEconPerActiveDayNormal.netRevenue;
      dN.secondaryNetRev += cNetNHi + cNetNLo;

      const [cPosNHi, cPosNLo] = ddMul(totNetActive, 0, consEconPerActiveDayNormal.positiveDeferrableNet, consEconPerActiveDayNormal.positiveDeferrableNetLo);
      const [cLossNHi, cLossNLo] = ddMul(totNetActive, 0, consEconPerActiveDayNormal.immediateFeeLoss, consEconPerActiveDayNormal.immediateFeeLossLo);
      let cPosCHi = cPosNHi, cPosCLo = cPosNLo;
      let cLossCHi = cLossNHi, cLossCLo = cLossNLo;
      if (hasDynamicCap) {
        const dC = dailyCapped[t];
        const [cNetCHi, cNetCLo] = ddMul(totNetActive, 0, consEconPerActiveDayCapped.netRevenue, consEconPerActiveDayCapped.netRevenueLo);
        [cPosCHi, cPosCLo] = ddMul(totNetActive, 0, consEconPerActiveDayCapped.positiveDeferrableNet, consEconPerActiveDayCapped.positiveDeferrableNetLo);
        [cLossCHi, cLossCLo] = ddMul(totNetActive, 0, consEconPerActiveDayCapped.immediateFeeLoss, consEconPerActiveDayCapped.immediateFeeLossLo);
        dC.grossBookings += totNetActive * consEconPerActiveDayCapped.grossPaid;
        dC.refunds += totNetActive * consEconPerActiveDayCapped.refund;
        dC.tax += totNetActive * consEconPerActiveDayCapped.tax;
        dC.commission += totNetActive * consEconPerActiveDayCapped.commission;
        addRegimeNetDd(dC, cNetCHi, cNetCLo);
        addRegimeNonSubDd(dC, cNetCHi, cNetCLo);
        dC.paidCohortNetRev += actPaidVal * consEconPerActiveDayCapped.netRevenue;
        dC.organicCohortNetRev += actOrgVal * consEconPerActiveDayCapped.netRevenue;
        dC.secondaryNetRev += cNetCHi + cNetCLo;
      }
      recordAmort(t, 1, cPosNHi, cPosNLo, cPosCHi, cPosCLo, cLossNHi, cLossNLo, cLossCHi, cLossCLo);
    }

    // Cohort-row exact attribution (at most 12 rows, 106-bit DD!)
    for (let m = 0; m < cohortRowsCount; m++) {
      runActCohortCnt[m] += diffActCohortCount[m][t];
      if (runActCohortCnt[m] <= 0) {
        runActCohortPaid[m] = 0; runActCohortPaidLo[m] = 0;
      } else {
        const [nh, nl] = ddStep(runActCohortPaid[m], runActCohortPaidLo[m], diffActCohortPaid[m][t], diffActCohortPaidLo[m][t]);
        runActCohortPaid[m] = nh; runActCohortPaidLo[m] = nl;
      }
      runRefCohortCnt[m] += diffRefCohortCount[m][t];
      if (runRefCohortCnt[m] <= 0) {
        runRefCohortPaid[m] = 0; runRefCohortPaidLo[m] = 0;
      } else {
        const [nh, nl] = ddStep(runRefCohortPaid[m], runRefCohortPaidLo[m], diffRefCohortPaid[m][t], diffRefCohortPaidLo[m][t]);
        runRefCohortPaid[m] = nh; runRefCohortPaidLo[m] = nl;
      }
      const cAct = Math.max(0, runActCohortPaid[m] + runActCohortPaidLo[m]);
      const cRef = Math.max(0, runRefCohortPaid[m] + runRefCohortPaidLo[m]);
      if (cAct + cRef > 0 && (subDailyTokenCost > 0 || paidSubDailyNonTokenCogs > 0)) {
        addCohortCogsDd(m, segMonth, (cAct + cRef) * (subDailyTokenCost + paidSubDailyNonTokenCogs));
      }
      if (subTopUpPacksPerActiveDay > 0 && cAct > 0) {
        const [pPacksHi, pPacksLo] = ddMul(cAct, 0, subTopUpPacksPerActiveDay, 0);
        const [cPkNHi, cPkNLo] = ddMul(pPacksHi, pPacksLo, packStatsNormal.netRevenue, packStatsNormal.netRevenueLo);
        ddAccumPair(dailyCohortPaidNormal[m], dailyCohortPaidNormalLo[m], t, cPkNHi, cPkNLo);
        if (hasDynamicCap) {
          const [cPkCHi, cPkCLo] = ddMul(pPacksHi, pPacksLo, packStatsCapped.netRevenue, packStatsCapped.netRevenueLo);
          ddAccumPair(dailyCohortPaidCapped[m], dailyCohortPaidCappedLo[m], t, cPkCHi, cPkCLo);
        }
        const [cApiHi, cApiLo] = ddMul(pPacksHi, pPacksLo, packStatsNormal.tokenApiCost, packStatsNormal.tokenApiCostLo);
        addCohortCogsDd(m, segMonth, cApiHi, cApiLo);
      }
      if (hasConsumables && cAct > 0) {
        const [cCNHi, cCNLo] = ddMul(cAct, 0, consEconPerActiveDayNormal.netRevenue, consEconPerActiveDayNormal.netRevenueLo);
        ddAccumPair(dailyCohortPaidNormal[m], dailyCohortPaidNormalLo[m], t, cCNHi, cCNLo);
        if (hasDynamicCap) {
          const [cCCHi, cCCLo] = ddMul(cAct, 0, consEconPerActiveDayCapped.netRevenue, consEconPerActiveDayCapped.netRevenueLo);
          ddAccumPair(dailyCohortPaidCapped[m], dailyCohortPaidCappedLo[m], t, cCCHi, cCCLo);
        }
      }
    }
  }

  let runPackAccrued = 0, runPackAccruedLo = 0;
  let runPackAccruedCnt = 0;
  for (let t = 0; t < totalDays; t++) {
    runPackAccruedCnt += diffPackAccruedCount[t];
    if (runPackAccruedCnt <= 0) {
      runPackAccrued = 0; runPackAccruedLo = 0;
    } else {
      const [nh, nl] = ddStep(runPackAccrued, runPackAccruedLo, diffPackAccruedCogs[t], diffPackAccruedCogsLo[t]);
      runPackAccrued = nh; runPackAccruedLo = nl;
    }
    if (runPackAccrued + runPackAccruedLo > 0) {
      ddAccumPair(dailyTokenPackAccruedCogs, dailyTokenPackAccruedCogsLo, t, runPackAccrued, runPackAccruedLo);
    }
  }

  // STEP A: Chronological Resolution of Calendar-Year $1M Cap with 106-bit Double-Double YTD & positive-order exposure gating!
  // (Fixes R3-P0-06A/B / T11-12, R12-P0-01 / T145, R12-P1-03 / T157, R13-P0-01 / T166 & R13-P1-01 / T176!)
  const dailyCappedWeight = new Float64Array(totalDays);
  const dailyHasPositiveOrder = new Uint8Array(totalDays);
  const launchMonthIdx = Math.max(1, Math.min(12, Math.round(inputs.economics.launchMonthOfYear || 1))) - 1;
  let currentCalYear = Math.floor(launchMonthIdx / 12);
  let [calYearYtdHi, calYearYtdLo] = decimalToDD(Math.max(0, inputs.economics.priorCalendarYearProceeds));
  let priorYearExceededCap = !inputs.economics.priorYearQualifiedSmallBiz;
  let y1EndedOverCap = false;
  let y2EndedOverCap = false;
  const isAppleCap =
    inputs.economics.commissionMode === 'apple_small_biz' ||
    inputs.economics.commissionMode === 'apple_cn';
  const isGoogleCap = inputs.economics.commissionMode === 'google_play';

  for (let t = 0; t < totalDays; t++) {
    // Month-aligned calendar year ensures e.g. Dec launch (month 12) stays in calYear 0 for ALL days of M1! (Fixes T12!)
    const calYear = Math.floor((dayToMonth[t] + launchMonthIdx) / 12);
    if (calYear !== currentCalYear) {
      // Strict > $1,000,000 in 106-bit compensated arithmetic (exact $1M keeps eligibility; $1M + 3.14e-10 loses it! Fixes R13-P0-01 / T166!)
      const [overH, overL] = ddSub(calYearYtdHi, calYearYtdLo, CAP_THRESHOLD_USD, 0);
      const exceeded = overH + overL > CAP_BOUNDARY_EPS;
      if (currentCalYear === 0) y1EndedOverCap = exceeded;
      else if (currentCalYear === 1) y2EndedOverCap = exceeded;
      priorYearExceededCap = exceeded;
      calYearYtdHi = 0;
      calYearYtdLo = 0;
      currentCalYear = calYear;
    }

    const hasAnyPlatformOrder =
      dailyNormal[t].grossBookings > 1e-12 ||
      (hasDynamicCap && dailyCapped[t].grossBookings > 1e-12);
    if (hasAnyPlatformOrder) dailyHasPositiveOrder[t] = 1;

    if (!hasDynamicCap) {
      dailyCappedWeight[t] = 0;
      if (hasAnyPlatformOrder) {
        if (unitEconomics.effectiveCapActiveAtLaunch) simAnyStandardTierOrder = true;
        else simAnyPreferentialOrder = true;
      }
      continue;
    }

    // For Google Play: track non-sub proceeds vs threshold (subs are 15% from Day 1 regardless of cap)
    const prefBaseHi = isGoogleCap ? Math.max(0, dailyNormal[t].nonSubNetRevenue) : Math.max(0, dailyNormal[t].netRevenue);
    const prefBaseLo = isGoogleCap
      ? dailyNormal[t].nonSubNetRevenue > 0 ? dailyNormal[t].nonSubNetRevenueLo : 0
      : dailyNormal[t].netRevenue > 0 ? dailyNormal[t].netRevenueLo : 0;
    const capBaseHi = isGoogleCap ? Math.max(0, dailyCapped[t].nonSubNetRevenue) : Math.max(0, dailyCapped[t].netRevenue);
    const capBaseLo = isGoogleCap
      ? dailyCapped[t].nonSubNetRevenue > 0 ? dailyCapped[t].nonSubNetRevenueLo : 0
      : dailyCapped[t].netRevenue > 0 ? dailyCapped[t].netRevenueLo : 0;
    const prefDayBase = prefBaseHi + prefBaseLo;
    const capDayBase = capBaseHi + capBaseLo;
    const hasCapEligibleVolume = prefDayBase > 1e-12 || capDayBase > 1e-12 || (!isGoogleCap && hasAnyPlatformOrder);

    if (!hasCapEligibleVolume) {
      // Zero cap-eligible orders today -> NEVER flag cap triggered on empty zero-spend months! (Fixes R12-P1-03 / T157!)
      dailyCappedWeight[t] = 0;
      if (hasAnyPlatformOrder && isGoogleCap) simAnyPreferentialOrder = true;
      continue;
    }

    const [remH, remL] = ddSub(CAP_THRESHOLD_USD, 0, calYearYtdHi, calYearYtdLo);
    const remaining = remH + remL;
    const [exH, exL] = ddSub(prefBaseHi, prefBaseLo, remH, remL);
    const excess = exH + exL;

    if ((isAppleCap && priorYearExceededCap) || remaining <= CAP_BOUNDARY_EPS) {
      dailyCappedWeight[t] = 1;
      [calYearYtdHi, calYearYtdLo] = ddAdd(calYearYtdHi, calYearYtdLo, capBaseHi, capBaseLo);
      simAnyStandardTierOrder = true;
    } else if (excess <= CAP_BOUNDARY_EPS) {
      dailyCappedWeight[t] = 0;
      [calYearYtdHi, calYearYtdLo] = ddAdd(calYearYtdHi, calYearYtdLo, prefBaseHi, prefBaseLo);
      simAnyPreferentialOrder = true;
    } else {
      // Compute capped fraction directly from 106-bit excess (ZERO 1 - prefShare catastrophic cancellation! Fixes R13-P0-01 / T166!)
      const [rawCwH, rawCwL] = ddDiv(exH, exL, prefBaseHi, prefBaseLo);
      let cwH = rawCwH, cwL = rawCwL;
      if (cwH + cwL < 0) { cwH = 0; cwL = 0; }
      else if (cwH + cwL > 1) { cwH = 1; cwL = 0; }
      const cw = cwH + cwL;
      dailyCappedWeight[t] = cw;
      const [capPartH, capPartL] = ddMul(cwH, cwL, capBaseHi, capBaseLo);
      [calYearYtdHi, calYearYtdLo] = ddAdd(CAP_THRESHOLD_USD, 0, capPartH, capPartL);
      if (1 - cw > 1e-12) simAnyPreferentialOrder = true;
      if (cw > 1e-18) simAnyStandardTierOrder = true;
    }
  }
  // Capture final calendar-year cap outcome if horizon ended before rollover
  {
    const [overH, overL] = ddSub(calYearYtdHi, calYearYtdLo, CAP_THRESHOLD_USD, 0);
    const exceeded = overH + overL > CAP_BOUNDARY_EPS;
    if (currentCalYear === 0) y1EndedOverCap = exceeded;
    else if (currentCalYear === 1) y2EndedOverCap = exceeded;
  }

  // STEP B: Build strictly POSITIVE Recognized Revenue & Unrecovered Fee Loss locked to txDay with 106-bit DD! (Fixes R3-P0-02, R11-P1-07, R12-P1-02 & R13-P1-02 / T177!)
  const dailyRecognizedPlatform = new Float64Array(totalDays);
  const dailyRecognizedPlatformLo = new Float64Array(totalDays);
  const dailyUnrecoveredFeeLoss = new Float64Array(totalDays);
  const dailyUnrecoveredFeeLossLo = new Float64Array(totalDays);
  const mEndDeferredHi = new Float64Array(horizonMonths);
  const mEndDeferredLo = new Float64Array(horizonMonths);

  for (let txDay = 0; txDay < totalDays; txDay++) {
    const cw = dailyCappedWeight[txDay];
    const nw = 1 - cw;
    if (cw === 0) {
      dailyUnrecoveredFeeLoss[txDay] = dailyUnrecoveredFeeLossNormal[txDay];
      dailyUnrecoveredFeeLossLo[txDay] = dailyUnrecoveredFeeLossNormalLo[txDay];
    } else if (cw === 1) {
      dailyUnrecoveredFeeLoss[txDay] = dailyUnrecoveredFeeLossCapped[txDay];
      dailyUnrecoveredFeeLossLo[txDay] = dailyUnrecoveredFeeLossCappedLo[txDay];
    } else {
      const [lnH, lnL] = ddMul(nw, 0, dailyUnrecoveredFeeLossNormal[txDay], dailyUnrecoveredFeeLossNormalLo[txDay]);
      const [lcH, lcL] = ddMul(cw, 0, dailyUnrecoveredFeeLossCapped[txDay], dailyUnrecoveredFeeLossCappedLo[txDay]);
      const [lbH, lbL] = ddAdd(lnH, lnL, lcH, lcL);
      dailyUnrecoveredFeeLoss[txDay] = lbH;
      dailyUnrecoveredFeeLossLo[txDay] = lbL;
    }
    const map = amortByTxDay[txDay];
    for (const [dur, entry] of map.entries()) {
      let lockedHi: number;
      let lockedLo: number;
      if (cw === 0) {
        lockedHi = entry.normalNet;
        lockedLo = entry.normalNetLo;
      } else if (cw === 1) {
        lockedHi = entry.cappedNet;
        lockedLo = entry.cappedNetLo;
      } else {
        const [nH, nL] = ddMul(nw, 0, entry.normalNet, entry.normalNetLo);
        const [cH, cL] = ddMul(cw, 0, entry.cappedNet, entry.cappedNetLo);
        const [bh, bl] = ddAdd(nH, nL, cH, cL);
        lockedHi = bh;
        lockedLo = bl;
      }
      if (lockedHi + lockedLo <= 1e-18) continue;
      if (dur <= 1) {
        ddAccumPair(dailyRecognizedPlatform, dailyRecognizedPlatformLo, txDay, lockedHi, lockedLo);
        continue;
      }
      const [perDayHi, perDayLo] = ddDiv(lockedHi, lockedLo, dur, 0);
      const orderEndDay = txDay + dur - 1;
      const end = Math.min(totalDays, txDay + dur);
      for (let t = txDay; t < end; t++) {
        if (t === orderEndDay) {
          // Exact 106-bit completion residual guarantees sum(recognized) === lockedPosNet identically! (Fixes R12-P1-02 / T156 & R13-P1-02 / T177!)
          const [subH, subL] = ddMul(perDayHi, perDayLo, dur - 1, 0);
          const [remH, remL] = ddSub(lockedHi, lockedLo, subH, subL);
          ddAccumPair(dailyRecognizedPlatform, dailyRecognizedPlatformLo, t, remH, remL);
        } else {
          ddAccumPair(dailyRecognizedPlatform, dailyRecognizedPlatformLo, t, perDayHi, perDayLo);
        }
      }
      // Exact non-negative rolling unfulfilled balance at each month-end where this order is still fulfilling!
      const startM = dayToMonth[txDay];
      for (let m = startM; m < horizonMonths; m++) {
        const mLast = monthLastDay[m];
        if (orderEndDay <= mLast) break; // 100% fulfilled by end of month m -> strictly 0 deferred!
        const elapsed = mLast - txDay + 1;
        const [elH, elL] = ddMul(perDayHi, perDayLo, elapsed, 0);
        const [unfulH, unfulL] = ddSub(lockedHi, lockedLo, elH, elL);
        if (unfulH + unfulL > 0) {
          ddAccumPair(mEndDeferredHi, mEndDeferredLo, m, unfulH, unfulL);
        }
      }
    }
  }

  // STEP C: Exact Daily Cashflow extending into FULL POST-HORIZON SETTLEMENT & OBLIGATION RUNOFF with 106-bit Double-Double! (Fixes R3-P0-03 & R11-P1-07 / T142!)
  const runoffDays = totalDays + maxLag + 1;
  const obligationDays = totalDays + dailyPostHorizonServiceCogs.length;

  const dailyCashInflow = new Float64Array(runoffDays);
  const dailyCashInflowLo = new Float64Array(runoffDays);
  const dailyCashOutflow = new Float64Array(runoffDays);
  const dailyCashOutflowLo = new Float64Array(runoffDays);
  const dailyReceivablesBooked = new Float64Array(totalDays);
  const dailyReceivablesBookedLo = new Float64Array(totalDays);
  const dailyAdPayablesBooked = new Float64Array(totalDays);
  const dailyAdPayablesBookedLo = new Float64Array(totalDays);
  const dailyAdCashPaid = new Float64Array(runoffDays);
  const dailyAdCashPaidLo = new Float64Array(runoffDays);

  const mCapDaysWeightSum = new Float64Array(horizonMonths);
  const mGrossBookings = new Float64Array(horizonMonths);
  const mRefunds = new Float64Array(horizonMonths);
  const mTax = new Float64Array(horizonMonths);
  const mCommission = new Float64Array(horizonMonths);
  const mNetRevenue = new Float64Array(horizonMonths);
  const mNetRevenueLo = new Float64Array(horizonMonths);
  const mRecognizedRev = new Float64Array(horizonMonths);
  const mRecognizedRevLo = new Float64Array(horizonMonths);
  const mUnrecoveredFeeLoss = new Float64Array(horizonMonths);
  const mUnrecoveredFeeLossLo = new Float64Array(horizonMonths);
  const mPaidCohortNet = new Float64Array(horizonMonths);
  const mOrgCohortNet = new Float64Array(horizonMonths);
  const mTokenPackGross = new Float64Array(horizonMonths);
  const mTokenPackNet = new Float64Array(horizonMonths);
  const mSecondaryNet = new Float64Array(horizonMonths);
  const mIaaNet = new Float64Array(horizonMonths);
  const mFreeTrialTokenCogs = new Float64Array(horizonMonths);
  const mSubTokenCogs = new Float64Array(horizonMonths);
  const mPackBookedCogs = new Float64Array(horizonMonths);
  const mPackBookedCogsLo = new Float64Array(horizonMonths);
  const mPackAccruedCogs = new Float64Array(horizonMonths);
  const mPackAccruedCogsLo = new Float64Array(horizonMonths);
  const mNonTokenCogs = new Float64Array(horizonMonths);
  const mActiveSubDays = new Float64Array(horizonMonths);
  const mGrossBySku = Array.from({ length: horizonMonths }, () => emptySkuMap());
  const mNetBySku = Array.from({ length: horizonMonths }, () => emptySkuMap());

  for (let t = 0; t < totalDays; t++) {
    const m = dayToMonth[t];
    const cw = dailyCappedWeight[t];
    const nw = 1 - cw;
    mCapDaysWeightSum[m] += dailyHasPositiveOrder[t] ? cw : 0;

    const dn = dailyNormal[t];
    const dc = dailyCapped[t];
    const blend = (a: number, b: number) => nw * a + cw * b;

    const platformGross = blend(dn.grossBookings, dc.grossBookings);
    const platformRef = blend(dn.refunds, dc.refunds);
    const platformTax = blend(dn.tax, dc.tax);
    const platformComm = blend(dn.commission, dc.commission);
    let platformNetHi: number;
    let platformNetLo: number;
    if (cw === 0) {
      platformNetHi = dn.netRevenue;
      platformNetLo = dn.netRevenueLo;
    } else if (cw === 1) {
      platformNetHi = dc.netRevenue;
      platformNetLo = dc.netRevenueLo;
    } else {
      const [nH, nL] = ddMul(nw, 0, dn.netRevenue, dn.netRevenueLo);
      const [cH, cL] = ddMul(cw, 0, dc.netRevenue, dc.netRevenueLo);
      const [bh, bl] = ddAdd(nH, nL, cH, cL);
      platformNetHi = bh;
      platformNetLo = bl;
    }
    const platformRecogHi = dailyRecognizedPlatform[t];
    const platformRecogLo = dailyRecognizedPlatformLo[t];

    const iaaPaid = dailyIaaPaid[t];
    const iaaOrg = dailyIaaOrg[t];
    const iaaTot = iaaPaid + iaaOrg;

    mGrossBookings[m] += platformGross + iaaTot;
    mRefunds[m] += platformRef;
    mTax[m] += platformTax;
    mCommission[m] += platformComm;
    ddAccumPair(mNetRevenue, mNetRevenueLo, m, platformNetHi, platformNetLo);
    if (iaaTot !== 0) ddAccum(mNetRevenue, mNetRevenueLo, m, iaaTot);
    ddAccumPair(mRecognizedRev, mRecognizedRevLo, m, platformRecogHi, platformRecogLo);
    if (iaaTot !== 0) ddAccum(mRecognizedRev, mRecognizedRevLo, m, iaaTot);
    ddAccumPair(mUnrecoveredFeeLoss, mUnrecoveredFeeLossLo, m, dailyUnrecoveredFeeLoss[t], dailyUnrecoveredFeeLossLo[t]);
    mPaidCohortNet[m] += blend(dn.paidCohortNetRev, dc.paidCohortNetRev) + iaaPaid;
    mOrgCohortNet[m] += blend(dn.organicCohortNetRev, dc.organicCohortNetRev) + iaaOrg;
    mTokenPackGross[m] += blend(dn.tokenPackGross, dc.tokenPackGross);
    mTokenPackNet[m] += blend(dn.tokenPackNetRev, dc.tokenPackNetRev);
    mSecondaryNet[m] += blend(dn.secondaryNetRev, dc.secondaryNetRev) + iaaTot;
    mIaaNet[m] += iaaTot;

    for (const id of SKU_ORDER) {
      mGrossBySku[m][id] += blend(dn.grossBySku[id], dc.grossBySku[id]);
      mNetBySku[m][id] += blend(dn.netRevBySku[id], dc.netRevBySku[id]);
    }

    mFreeTrialTokenCogs[m] += dailyFreeTrialTokenCogs[t];
    mSubTokenCogs[m] += dailySubIncludedTokenCogs[t];
    ddAccumPair(mPackBookedCogs, mPackBookedCogsLo, m, dailyTokenPackBookedCogs[t], dailyTokenPackBookedCogsLo[t]);
    ddAccumPair(mPackAccruedCogs, mPackAccruedCogsLo, m, dailyTokenPackAccruedCogs[t], dailyTokenPackAccruedCogsLo[t]);
    mNonTokenCogs[m] += dailyNonTokenCogs[t];
    mActiveSubDays[m] += dailyActiveRecurringSubs[t] + dailyActiveLifetimeUsers[t];

    // Daily cash inflows scheduled across full runoff window (106-bit DD!)
    const [recH, recL] = ddStep(platformNetHi, platformNetLo, iaaTot, 0);
    dailyReceivablesBooked[t] = recH;
    dailyReceivablesBookedLo[t] = recL;
    ddAccumPair(dailyCashInflow, dailyCashInflowLo, t + storeLag, platformNetHi, platformNetLo);
    if (iaaTot !== 0) ddAccum(dailyCashInflow, dailyCashInflowLo, t + iaaLag, iaaTot);

    // Daily cash outflows scheduled across full runoff window (106-bit DD!)
    const [dayAdHi, dayAdLo] =
      daysPerMonth[m] > 0 ? ddDiv(mAdSpend[m], mAdSpendLo[m], daysPerMonth[m], 0) : [0, 0];
    dailyAdPayablesBooked[t] = dayAdHi;
    dailyAdPayablesBookedLo[t] = dayAdLo;
    ddAccumPair(dailyAdCashPaid, dailyAdCashPaidLo, t + adLag, dayAdHi, dayAdLo);
    ddAccumPair(dailyCashOutflow, dailyCashOutflowLo, t + adLag, dayAdHi, dayAdLo);

    const monthKol =
      Math.max(0, inputs.economics.monthlyKolBudget) +
      (m === 0 ? Math.max(0, inputs.economics.launchKolBudget) : 0);
    const [dayKolHi, dayKolLo] = daysPerMonth[m] > 0 ? ddDiv(monthKol, 0, daysPerMonth[m], 0) : [0, 0];
    const [dayCreativeHi, dayCreativeLo] = ddMul(dayAdHi, dayAdLo, Math.max(0, inputs.economics.creativeAgencyPercent), 0);
    const monthOpex =
      Math.max(0, inputs.economics.monthlyPayroll) +
      Math.max(0, inputs.economics.monthlyFixedInfra);
    const [dayOpexHi, dayOpexLo] = daysPerMonth[m] > 0 ? ddDiv(monthOpex, 0, daysPerMonth[m], 0) : [0, 0];

    ddAccumPair(dailyCashOutflow, dailyCashOutflowLo, t, dailyTokenPackBookedCogs[t], dailyTokenPackBookedCogsLo[t]);
    ddAccumPair(dailyCashOutflow, dailyCashOutflowLo, t, dayKolHi, dayKolLo);
    ddAccumPair(dailyCashOutflow, dailyCashOutflowLo, t, dayCreativeHi, dayCreativeLo);
    ddAccumPair(dailyCashOutflow, dailyCashOutflowLo, t, dayOpexHi, dayOpexLo);
    ddAccum(
      dailyCashOutflow,
      dailyCashOutflowLo,
      t,
      dailyFreeTrialTokenCogs[t] +
        dailySubIncludedTokenCogs[t] +
        dailyNonTokenCogs[t]
    );
  }

  // Walk Daily Cash Balance across BOTH Horizon (0..totalDays-1) AND Post-Horizon Settlement Runoff (totalDays..runoffDays-1) in 106-bit DD!
  const sunk = Math.max(0, inputs.economics.preLaunchSunkCost);
  let runCashHi = -sunk, runCashLo = 0;
  let runARHi = 0, runARLo = 0;
  let runAPHi = 0, runAPLo = 0;

  let horizonPeakCashBurn = sunk;
  let fullRunoffPeakCashBurn = sunk;
  let peakCashBurnDay = 0;
  let peakCashBurnMonth = 0;
  const CASH_EPS = 1e-11;
  // Track LAST day across the ENTIRE daily timeline (horizon + runoff + obligation) where daily cash < -EPS! (Fixes R6-P1-04 / T54, G17 & R11-P1-06 / T141!)
  let lastNegativeCashDay = -1;

  const mCashInflow = new Float64Array(horizonMonths);
  const mCashInflowLo = new Float64Array(horizonMonths);
  const mCashOutflow = new Float64Array(horizonMonths);
  const mCashOutflowLo = new Float64Array(horizonMonths);
  const mEndCash = new Float64Array(horizonMonths);
  const mEndCashLo = new Float64Array(horizonMonths);
  const mIntraMinCash = new Float64Array(horizonMonths).fill(Infinity);
  const mEndAR = new Float64Array(horizonMonths);
  const mEndARLo = new Float64Array(horizonMonths);
  const mEndAP = new Float64Array(horizonMonths);
  const mEndAPLo = new Float64Array(horizonMonths);

  for (let t = 0; t < totalDays; t++) {
    const m = dayToMonth[t];
    ddAccumPair(mCashInflow, mCashInflowLo, m, dailyCashInflow[t], dailyCashInflowLo[t]);
    ddAccumPair(mCashOutflow, mCashOutflowLo, m, dailyCashOutflow[t], dailyCashOutflowLo[t]);

    [runCashHi, runCashLo] = ddStep(runCashHi, runCashLo, dailyCashInflow[t], dailyCashInflowLo[t]);
    [runCashHi, runCashLo] = ddStep(runCashHi, runCashLo, -dailyCashOutflow[t], -dailyCashOutflowLo[t]);
    [runARHi, runARLo] = ddStep(runARHi, runARLo, dailyReceivablesBooked[t], dailyReceivablesBookedLo[t]);
    [runARHi, runARLo] = ddStep(runARHi, runARLo, -dailyCashInflow[t], -dailyCashInflowLo[t]);
    [runAPHi, runAPLo] = ddStep(runAPHi, runAPLo, dailyAdPayablesBooked[t], dailyAdPayablesBookedLo[t]);
    [runAPHi, runAPLo] = ddStep(runAPHi, runAPLo, -dailyAdCashPaid[t], -dailyAdCashPaidLo[t]);

    const runningDailyCash = runCashHi + runCashLo;
    if (runningDailyCash < -CASH_EPS) {
      lastNegativeCashDay = t;
    }
    if (runningDailyCash < mIntraMinCash[m]) {
      mIntraMinCash[m] = runningDailyCash;
    }
    if (-runningDailyCash > horizonPeakCashBurn) {
      horizonPeakCashBurn = -runningDailyCash;
    }
    if (-runningDailyCash > fullRunoffPeakCashBurn) {
      fullRunoffPeakCashBurn = -runningDailyCash;
      peakCashBurnDay = t + 1;
      peakCashBurnMonth = m + 1;
    }
    if (t === monthLastDay[m]) {
      mEndCash[m] = runCashHi;
      mEndCashLo[m] = runCashLo;
      mEndAR[m] = runARHi;
      mEndARLo[m] = runARLo;
      mEndAP[m] = runAPHi;
      mEndAPLo[m] = runAPLo;
    }
  }

  // Continue walking post-horizon AR/AP settlement AND full stock obligation cash trajectories day-by-day in 106-bit DD!
  let runoffHi = runCashHi, runoffLo = runCashLo;
  for (let t = totalDays; t < runoffDays; t++) {
    [runoffHi, runoffLo] = ddStep(runoffHi, runoffLo, dailyCashInflow[t], dailyCashInflowLo[t]);
    [runoffHi, runoffLo] = ddStep(runoffHi, runoffLo, -dailyCashOutflow[t], -dailyCashOutflowLo[t]);
    const runoffCash = runoffHi + runoffLo;
    if (runoffCash < -CASH_EPS) {
      lastNegativeCashDay = Math.max(lastNegativeCashDay, t);
    }
    if (-runoffCash > fullRunoffPeakCashBurn) {
      fullRunoffPeakCashBurn = -runoffCash;
      peakCashBurnDay = t + 1;
      peakCashBurnMonth = Math.floor(t / DAYS_PER_MONTH) + 1;
    }
  }

  let fullObligationPeakCashBurn = fullRunoffPeakCashBurn;
  let fullObligationPeakCashBurnDay = peakCashBurnDay;
  let fullObligationPeakCashBurnMonth = peakCashBurnMonth;
  let obligHi = runCashHi, obligLo = runCashLo;
  for (let t = totalDays; t < obligationDays; t++) {
    if (t < runoffDays) {
      [obligHi, obligLo] = ddStep(obligHi, obligLo, dailyCashInflow[t], dailyCashInflowLo[t]);
      [obligHi, obligLo] = ddStep(obligHi, obligLo, -dailyCashOutflow[t], -dailyCashOutflowLo[t]);
    }
    const postCogs = dailyPostHorizonServiceCogs[t - totalDays] ?? 0;
    if (postCogs !== 0) [obligHi, obligLo] = ddStep(obligHi, obligLo, -postCogs, 0);
    const obligationCash = obligHi + obligLo;
    if (obligationCash < -CASH_EPS) {
      lastNegativeCashDay = Math.max(lastNegativeCashDay, t);
    }
    if (-obligationCash > fullObligationPeakCashBurn) {
      fullObligationPeakCashBurn = -obligationCash;
      fullObligationPeakCashBurnDay = t + 1;
      fullObligationPeakCashBurnMonth = Math.floor(t / DAYS_PER_MONTH) + 1;
    }
  }

  // Assemble Monthly Three-Ledger Records with full 106-bit DD across BOTH Booked & Recognized ledgers! (Fixes R11-P1-07 & R12-P1-02 / T156!)
  const monthlyRecords: MonthlyRecord[] = [];
  let cumBookingsHi = -sunk, cumBookingsLo = 0;
  let cumRecogHi = -sunk, cumRecogLo = 0;
  let totOpHi = 0, totOpLo = 0;
  let totRecogOpHi = 0, totRecogOpLo = 0;

  for (let m = 0; m < horizonMonths; m++) {
    const adSpend = mAdSpend[m];
    const kolSpend =
      Math.max(0, inputs.economics.monthlyKolBudget) +
      (m === 0 ? Math.max(0, inputs.economics.launchKolBudget) : 0);
    const creativeSpend = adSpend * Math.max(0, inputs.economics.creativeAgencyPercent);
    const kolAndCreativeSpend = kolSpend + creativeSpend;
    const totalMarketingSpend = adSpend + kolAndCreativeSpend;

    const nonPackTokenCogs = mFreeTrialTokenCogs[m] + mSubTokenCogs[m];
    const [tokBookedHi, tokBookedLo] = ddStep(mPackBookedCogs[m], mPackBookedCogsLo[m], nonPackTokenCogs, 0);
    const tokenApiCogs = tokBookedHi + tokBookedLo;
    const [tokAccHi, tokAccLo] = ddStep(mPackAccruedCogs[m], mPackAccruedCogsLo[m], nonPackTokenCogs, 0);
    const accruedTokenApiCogs = tokAccHi + tokAccLo;
    const nonTokenVariableCogs = mNonTokenCogs[m];
    const [varCogsHi, varCogsLo] = ddStep(tokBookedHi, tokBookedLo, nonTokenVariableCogs, 0);
    const variableCogs = varCogsHi + varCogsLo;
    const [accVarHi, accVarLo] = ddStep(tokAccHi, tokAccLo, nonTokenVariableCogs, 0);
    const accruedVariableCogs = accVarHi + accVarLo;

    const netRevenue = mNetRevenue[m] + mNetRevenueLo[m];
    const recognizedRevenue = mRecognizedRev[m] + mRecognizedRevLo[m];
    const unrecoveredPaymentFeeLoss = mUnrecoveredFeeLoss[m] + mUnrecoveredFeeLossLo[m];
    const endingDeferredRevenue = Math.max(0, mEndDeferredHi[m] + mEndDeferredLo[m]);

    const [gmHi, gmLo] = ddStep(mNetRevenue[m], mNetRevenueLo[m], -varCogsHi, -varCogsLo);
    const grossMargin = gmHi + gmLo;
    const [rgm0Hi, rgm0Lo] = ddStep(mRecognizedRev[m], mRecognizedRevLo[m], -accVarHi, -accVarLo);
    const [rgmHi, rgmLo] = ddStep(rgm0Hi, rgm0Lo, -mUnrecoveredFeeLoss[m], -mUnrecoveredFeeLossLo[m]);
    const recognizedGrossMargin = rgmHi + rgmLo;
    const [mktHi, mktLo] = ddAdd(mAdSpend[m], mAdSpendLo[m], kolAndCreativeSpend, 0);
    const [cmHi, cmLo] = ddStep(gmHi, gmLo, -mktHi, -mktLo);
    const contributionMargin = cmHi + cmLo;

    const fixedOpex =
      Math.max(0, inputs.economics.monthlyPayroll) +
      Math.max(0, inputs.economics.monthlyFixedInfra);
    const [opHi, opLo] = ddStep(cmHi, cmLo, -fixedOpex, 0);
    const operatingNetProfit = opHi + opLo;
    const [rop0Hi, rop0Lo] = ddStep(rgmHi, rgmLo, -mktHi, -mktLo);
    const [ropHi, ropLo] = ddStep(rop0Hi, rop0Lo, -fixedOpex, 0);
    const recognizedOperatingProfit = ropHi + ropLo;

    [totOpHi, totOpLo] = ddStep(totOpHi, totOpLo, opHi, opLo);
    [totRecogOpHi, totRecogOpLo] = ddStep(totRecogOpHi, totRecogOpLo, ropHi, ropLo);
    [cumBookingsHi, cumBookingsLo] = ddStep(cumBookingsHi, cumBookingsLo, opHi, opLo);
    [cumRecogHi, cumRecogLo] = ddStep(cumRecogHi, cumRecogLo, ropHi, ropLo);

    const [netCfHi, netCfLo] = ddStep(mCashInflow[m], mCashInflowLo[m], -mCashOutflow[m], -mCashOutflowLo[m]);

    const endRec = dailyActiveRecurringSubs[monthLastDay[m]];
    const endLife = dailyActiveLifetimeUsers[monthLastDay[m]];

    monthlyRecords.push({
      month: m + 1,
      label: `M${m + 1}`,
      adSpend,
      effectiveCpi: mEffectiveCpi[m],
      effectivePaidCvr: mEffectivePaidCvr[m],
      paidInstalls: mPaidInstalls[m],
      organicInstalls: mOrganicInstalls[m],
      totalInstalls: mPaidInstalls[m] + mOrganicInstalls[m],
      organicShare: mOrganicShare[m],
      trialStarts: mTrialStarts[m],
      firstTimeSubCharges: mFirstTimeSubCharges[m],
      cohortExpectedNewSubs: mNewPaidSubs[m] + mNewOrganicSubs[m],
      newPaidSubscribers: mNewPaidSubs[m],
      newOrganicSubscribers: mNewOrganicSubs[m],
      totalNewSubscribers: mNewPaidSubs[m] + mNewOrganicSubs[m],
      activeSubMonths: mActiveSubDays[m] / DAYS_PER_MONTH,
      endingActiveSubscribers: endRec + endLife,
      endingActiveRecurringSubscribers: endRec,
      endingActiveLifetimeUsers: endLife,
      grossBookings: mGrossBookings[m],
      grossBySku: { ...mGrossBySku[m] },
      netRevBySku: { ...mNetBySku[m] },
      tokenPackGrossBookings: mTokenPackGross[m],
      tokenPackNetRevenue: mTokenPackNet[m],
      secondaryNetRev: mSecondaryNet[m],
      iaaNetRevenue: mIaaNet[m],
      refunds: mRefunds[m],
      tax: mTax[m],
      commission: mCommission[m],
      netRevenue,
      recognizedRevenue,
      unrecoveredPaymentFeeLoss,
      endingDeferredRevenue,
      paidCohortNetRevenue: mPaidCohortNet[m],
      organicCohortNetRevenue: mOrgCohortNet[m],
      tokenApiCogs,
      accruedTokenApiCogs,
      freeAndTrialTokenCogs: mFreeTrialTokenCogs[m],
      subIncludedTokenCogs: mSubTokenCogs[m],
      tokenPackFulfillmentCogs: mPackBookedCogs[m] + mPackBookedCogsLo[m],
      accruedTokenPackCogs: mPackAccruedCogs[m] + mPackAccruedCogsLo[m],
      nonTokenVariableCogs,
      variableCogs,
      accruedVariableCogs,
      grossMargin,
      recognizedGrossMargin,
      kolAndCreativeSpend,
      totalMarketingSpend,
      contributionMargin,
      fixedOpex,
      operatingNetProfit,
      recognizedOperatingProfit,
      cumulativeNetProfit: cumBookingsHi + cumBookingsLo,
      cumulativeRecognizedProfit: cumRecogHi + cumRecogLo,
      cashInflow: mCashInflow[m] + mCashInflowLo[m],
      cashOutflow: mCashOutflow[m] + mCashOutflowLo[m],
      monthlyNetCashflow: netCfHi + netCfLo,
      cumulativeCashBalance: mEndCash[m] + mEndCashLo[m],
      intraMonthMinCashBalance: mIntraMinCash[m],
      endingAR: mEndAR[m] + mEndARLo[m],
      endingAP: mEndAP[m] + mEndAPLo[m],
      monthlyBlendedRoas: adSpend > 0 ? safeFinite(mGrossBookings[m] / adSpend) : 0,
      monthlyNetMer: totalMarketingSpend > 0 ? safeFinite(netRevenue / totalMarketingSpend) : 0,
      smallBizCapTriggered: mCapDaysWeightSum[m] > 0,
    });
  }

  const skuNetRevenueTotals = emptySkuMap();
  let totalAdSpend = 0;
  let totalMarketingSpend = 0;
  let totalInstalls = 0;
  let totalNewSubscribers = 0;
  let totalGrossBookings = 0;
  let totalRefunds = 0;
  let totalTax = 0;
  let totalCommission = 0;
  let totalNetRevenue = 0;
  let totalRecognizedRevenue = 0;
  let totalUnrecoveredPaymentFeeLoss = 0;
  let totalTokenPackGrossBookings = 0;
  let totalTokenPackNetRevenue = 0;
  let totalTokenApiCogs = 0;
  let totalAccruedTokenApiCogs = 0;
  let totalNonTokenVariableCogs = 0;
  let totalVariableCogs = 0;
  let totalAccruedVariableCogs = 0;
  let totalContributionMargin = 0;
  let totalFixedOpex = 0;
  let totalOperatingProfit = 0;
  let totalRecognizedOperatingProfit = 0;
  let paidNetRevenueTotal = 0;
  let organicNetRevenueTotal = 0;

  for (const r of monthlyRecords) {
    totalAdSpend += r.adSpend;
    totalMarketingSpend += r.totalMarketingSpend;
    totalInstalls += r.totalInstalls;
    totalNewSubscribers += r.totalNewSubscribers;
    totalGrossBookings += r.grossBookings;
    totalRefunds += r.refunds;
    totalTax += r.tax;
    totalCommission += r.commission;
    totalNetRevenue += r.netRevenue;
    totalRecognizedRevenue += r.recognizedRevenue;
    totalUnrecoveredPaymentFeeLoss += r.unrecoveredPaymentFeeLoss;
    totalTokenPackGrossBookings += r.tokenPackGrossBookings;
    totalTokenPackNetRevenue += r.tokenPackNetRevenue;
    totalTokenApiCogs += r.tokenApiCogs;
    totalAccruedTokenApiCogs += r.accruedTokenApiCogs;
    totalNonTokenVariableCogs += r.nonTokenVariableCogs;
    totalVariableCogs += r.variableCogs;
    totalAccruedVariableCogs += r.accruedVariableCogs;
    totalContributionMargin += r.contributionMargin;
    totalFixedOpex += r.fixedOpex;
    totalOperatingProfit += r.operatingNetProfit;
    totalRecognizedOperatingProfit += r.recognizedOperatingProfit;
    paidNetRevenueTotal += r.paidCohortNetRevenue;
    organicNetRevenueTotal += r.organicCohortNetRevenue;
    for (const id of SKU_ORDER) {
      skuNetRevenueTotals[id] += r.netRevBySku[id];
    }
  }

  const last = monthlyRecords[monthlyRecords.length - 1];
  const lastIdx = horizonMonths - 1;
  const endingCashBalance = last ? mEndCash[lastIdx] + mEndCashLo[lastIdx] : -sunk;
  const endingAR = last ? mEndAR[lastIdx] + mEndARLo[lastIdx] : 0;
  const endingAP = last ? mEndAP[lastIdx] + mEndAPLo[lastIdx] : 0;
  // Exact 106-bit Double-Double settled cash conservation (Fixes R11-P1-07 / T142!)
  const [settledHi1, settledLo1] = last
    ? ddStep(mEndCash[lastIdx], mEndCashLo[lastIdx], mEndAR[lastIdx], mEndARLo[lastIdx])
    : [-sunk, 0];
  const [settledHi, settledLo] = last
    ? ddStep(settledHi1, settledLo1, -mEndAP[lastIdx], -mEndAPLo[lastIdx])
    : [-sunk, 0];
  const postHorizonSettledCash = settledHi + settledLo;
  const endingCumulativeProfit = cumBookingsHi + cumBookingsLo;
  const postFulfillmentCumulativeProfit = endingCumulativeProfit - unfulfilledFutureCogs;
  const terminalObligationDeficit = -(postHorizonSettledCash - unfulfilledFutureCogs);
  if (terminalObligationDeficit > fullObligationPeakCashBurn + 1e-9) {
    fullObligationPeakCashBurn = terminalObligationDeficit;
    fullObligationPeakCashBurnDay = obligationDays;
    fullObligationPeakCashBurnMonth = Math.floor((obligationDays - 1) / DAYS_PER_MONTH) + 1;
  }

  const totals: ModelOutput['totals'] = {
    totalAdSpend,
    totalMarketingSpend,
    totalInstalls,
    totalNewSubscribers,
    totalGrossBookings,
    totalRefunds,
    totalTax,
    totalCommission,
    totalNetRevenue,
    totalRecognizedRevenue,
    totalUnrecoveredPaymentFeeLoss,
    endingDeferredRevenue: last?.endingDeferredRevenue ?? 0,
    totalTokenPackGrossBookings,
    totalTokenPackNetRevenue,
    totalTokenApiCogs,
    totalAccruedTokenApiCogs,
    totalNonTokenVariableCogs,
    totalVariableCogs,
    totalAccruedVariableCogs,
    totalContributionMargin,
    totalFixedOpex,
    totalOperatingProfit: totOpHi + totOpLo,
    totalRecognizedOperatingProfit: totRecogOpHi + totRecogOpLo,
    endingCumulativeProfit,
    endingRecognizedCumulativeProfit: cumRecogHi + cumRecogLo,
    unfulfilledFutureCogs,
    postFulfillmentCumulativeProfit,
    endingCashBalance,
    endingAR,
    endingAP,
    postHorizonSettledCash,
    horizonPeakCashBurn,
    peakCashBurn: fullRunoffPeakCashBurn,
    peakCashBurnDay,
    peakCashBurnMonth,
    fullObligationPeakCashBurn,
    fullObligationPeakCashBurnDay,
    fullObligationPeakCashBurnMonth,
    overallBlendedRoas: totalAdSpend > 0 ? safeFinite(totalGrossBookings / totalAdSpend) : 0,
    overallNetMer: totalMarketingSpend > 0 ? safeFinite(totalNetRevenue / totalMarketingSpend) : 0,
    skuNetRevenueTotals,
    paidNetRevenueTotal,
    organicNetRevenueTotal,
  };

  // Cohort Summary Matrix (first 12 months, 106-bit Double-Double! Fixes R13-P1-03 / T178!)
  const cohortPaidNetRevHi: number[][] = Array.from({ length: cohortRowsCount }, () =>
    new Array(horizonMonths).fill(0)
  );
  const cohortPaidNetRevLo: number[][] = Array.from({ length: cohortRowsCount }, () =>
    new Array(horizonMonths).fill(0)
  );
  for (let c = 0; c < cohortRowsCount; c++) {
    const arrN = dailyCohortPaidNormal[c];
    const arrNLo = dailyCohortPaidNormalLo[c];
    const arrC = dailyCohortPaidCapped[c];
    const arrCLo = dailyCohortPaidCappedLo[c];
    for (let t = 0; t < totalDays; t++) {
      const tm = dayToMonth[t];
      const cw = dailyCappedWeight[t];
      let dHi: number, dLo: number;
      if (cw === 0) {
        dHi = arrN[t]; dLo = arrNLo[t];
      } else if (cw === 1) {
        dHi = arrC[t]; dLo = arrCLo[t];
      } else {
        const [nH, nL] = ddMul(1 - cw, 0, arrN[t], arrNLo[t]);
        const [cH, cL] = ddMul(cw, 0, arrC[t], arrCLo[t]);
        [dHi, dLo] = ddAdd(nH, nL, cH, cL);
      }
      const [nh, nl] = ddAdd(cohortPaidNetRevHi[c][tm], cohortPaidNetRevLo[c][tm], dHi, dLo);
      cohortPaidNetRevHi[c][tm] = nh;
      cohortPaidNetRevLo[c][tm] = nl;
    }
  }

  const cohortMatrix: CohortSummaryRow[] = [];
  for (let c = 0; c < cohortRowsCount; c++) {
    const cumNetArr: Array<number | null> = [];
    const roiArr: Array<number | null> = [];
    let runNetHi = 0, runNetLo = 0;
    let runCogsHi = 0, runCogsLo = 0;
    const cSpend = mAdSpend[c] + mAdSpendLo[c];

    for (let offset = 0; offset < 12; offset++) {
      const tm = c + offset;
      if (tm >= horizonMonths) {
        cumNetArr.push(null);
        roiArr.push(null);
      } else {
        [runNetHi, runNetLo] = ddAdd(runNetHi, runNetLo, cohortPaidNetRevHi[c][tm], cohortPaidNetRevLo[c][tm]);
        if (cohortPaidIaa[c][tm] !== 0) {
          [runNetHi, runNetLo] = ddAdd(runNetHi, runNetLo, cohortPaidIaa[c][tm], 0);
        }
        [runCogsHi, runCogsLo] = ddAdd(runCogsHi, runCogsLo, cohortPaidCogs[c][tm], cohortPaidCogsLo[c][tm]);
        const [contribHi, contribLo] = ddSub(runNetHi, runNetLo, runCogsHi, runCogsLo);
        cumNetArr.push(safeFinite(runNetHi + runNetLo));
        roiArr.push(cSpend > 0 ? safeFinite((contribHi + contribLo) / cSpend) : 0);
      }
    }

    cohortMatrix.push({
      cohortMonth: c + 1,
      label: `M${c + 1} 批次`,
      adSpend: cSpend,
      paidInstalls: mPaidInstalls[c],
      newSubscribers: mNewPaidSubs[c],
      cumulativeNetRevByMonthOffset: cumNetArr,
      roiByMonthOffset: roiArr,
    });
  }

  const ladder = evaluateBreakevenLadder(
    inputs,
    unitEconomics,
    monthlyRecords,
    totals,
    lastNegativeCashDay,
    totalDays,
    dayToMonth
  );

  if (options?.onPackUsage) {
    options.onPackUsage({
      subTopUpOccurred: simSubTopUpOccurred,
      paygD0Occurred: simPaygD0Occurred,
      paygRepeatOccurred: simPaygRepeatOccurred,
      anyCapTriggered: simAnyStandardTierOrder,
      anyPreferentialOrderOccurred: simAnyPreferentialOrder,
      anyStandardTierOrderOccurred: simAnyStandardTierOrder,
      y1EndedOverCap,
      y2EndedOverCap,
    });
  }

  return {
    unitEconomics,
    monthly: monthlyRecords,
    totals,
    ladder,
    cohortMatrix,
  };
}

function evaluateBreakevenLadder(
  inputs: ModelInputs,
  ue: UnitEconomicsResult,
  monthly: MonthlyRecord[],
  totals: ModelOutput['totals'],
  lastNegativeCashDay: number,
  totalDays: number,
  dayToMonth: Int16Array
): BreakevenLadder {
  // Unified dimensionless relative tolerance (1e-12) across L1-L4! (Fixes R10-P1-05 & R11-P1-06 / T141!)
  const ACTIVITY_EPS = 1e-12;
  const ROI_EPS = 1e-12;
  // Separate Contribution-Active months (excludes pure-payroll AND passive zero-revenue/zero-cost subscriber months! Fixes T53 & R7-P1-03 / T70!)
  // from Operating-Active months (includes payroll/fixedOpex loss months! Fixes R5-P0-06 / T36!)
  const isContribActive = (m: MonthlyRecord) =>
    m.adSpend > ACTIVITY_EPS ||
    m.totalMarketingSpend > ACTIVITY_EPS ||
    m.grossBookings > ACTIVITY_EPS ||
    Math.abs(m.netRevenue) > ACTIVITY_EPS ||
    m.totalInstalls > ACTIVITY_EPS ||
    m.variableCogs > ACTIVITY_EPS;
  const isOperatingActive = (m: MonthlyRecord) => isContribActive(m) || m.fixedOpex > ACTIVITY_EPS;
  // Separate Recognized-Active predicate so deferred 365-day pack/sub fulfillment loss months are NEVER clipped off! (Fixes R8-P1-04 / T84!)
  const isRecognizedActive = (m: MonthlyRecord) =>
    isOperatingActive(m) ||
    Math.abs(m.recognizedRevenue) > ACTIVITY_EPS ||
    Math.abs(m.accruedVariableCogs) > ACTIVITY_EPS ||
    Math.abs(m.unrecoveredPaymentFeeLoss) > ACTIVITY_EPS;

  const hasRevenueOrAcqActivity =
    totals.totalAdSpend > ACTIVITY_EPS || totals.totalGrossBookings > ACTIVITY_EPS || totals.totalInstalls > ACTIVITY_EPS;
  const hasBusinessActivity = hasRevenueOrAcqActivity;

  const firstContribIdx = monthly.findIndex(isContribActive);
  let lastContribIdx = firstContribIdx;
  if (firstContribIdx >= 0) {
    for (let i = monthly.length - 1; i >= firstContribIdx; i--) {
      if (isContribActive(monthly[i])) {
        lastContribIdx = i;
        break;
      }
    }
  }

  const firstActiveMonthIdx = Math.max(0, monthly.findIndex(isOperatingActive));
  let lastActiveMonthIdx = firstActiveMonthIdx;
  for (let i = monthly.length - 1; i >= 0; i--) {
    if (isOperatingActive(monthly[i])) {
      lastActiveMonthIdx = i;
      break;
    }
  }

  const firstRecogActiveIdx = Math.max(0, monthly.findIndex(isRecognizedActive));
  let lastRecogActiveIdx = firstRecogActiveIdx;
  for (let i = monthly.length - 1; i >= 0; i--) {
    if (isRecognizedActive(monthly[i])) {
      lastRecogActiveIdx = i;
      break;
    }
  }

  const targetDay = inputs.targets.evaluationWindowDays;
  const roiAtTarget = safeFinite(ue.targetWindowMetrics.netContributionRoi);
  const maturePaidRoi = safeFinite(ue.matureMetrics.maturePaidRoi);
  const matureBlendedRoi = safeFinite(ue.matureMetrics.matureBlendedRoi);
  const tailConverged = ue.matureMetrics.matureTailConverged;
  const hasNegDivTail = ue.matureMetrics.hasNegativeDivergentTail;
  const meetsPaybackTarget =
    ue.paidPaybackDay !== null && ue.paidPaybackDay <= inputs.targets.targetPaybackDays;

  // L1 requires active business, converged finite mature tail, target ROI >= 100%, no relapse, and mature ROI >= 100%!
  const l1Passed =
    hasBusinessActivity &&
    tailConverged &&
    !hasNegDivTail &&
    Number.isFinite(roiAtTarget) &&
    Number.isFinite(maturePaidRoi) &&
    roiAtTarget >= 1.0 - ROI_EPS &&
    !ue.paybackRelapsed &&
    maturePaidRoi >= 1.0 - ROI_EPS;

  const mScale = monthly.map((m) =>
    Math.max(
      Math.abs(m.grossBookings),
      Math.abs(m.netRevenue),
      Math.abs(m.recognizedRevenue),
      Math.abs(m.variableCogs),
      Math.abs(m.accruedVariableCogs),
      Math.abs(m.totalMarketingSpend),
      Math.abs(m.fixedOpex)
    )
  );
  const sunkCost = Math.max(0, inputs.economics.preLaunchSunkCost);
  const cumScale: number[] = [];
  let runningScale = sunkCost;
  for (let i = 0; i < monthly.length; i++) {
    runningScale += mScale[i];
    cumScale.push(runningScale);
  }
  const totalScale = runningScale;
  // Certified 106-bit Double-Double balance tolerances: NEVER let gross-turnover scaling erase real monetary losses (Fixes R12-P0-07 / T151!)
  // For tiny months (e.g. T105 $3e-11), 1e-14 * scale keeps sub-picodollar strictness; for giant $10^16 pack turnover, hard cap <= $1e-6 blocks any genuine loss!
  const mTol = (idx: number) => Math.min(1e-6, 1e-14 * mScale[idx]);
  const cTol = (idx: number) => Math.min(1e-5, 1e-14 * cumScale[idx]);
  const findSustainedWithTols = (
    vals: number[],
    tols: number[],
    minStartIdx: number,
    maxEndIdx?: number
  ): number | null => {
    if (vals.length === 0) return null;
    const endIdx = maxEndIdx !== undefined ? Math.max(0, Math.min(vals.length - 1, maxEndIdx)) : vals.length - 1;
    const floorIdx = Math.max(0, Math.min(endIdx, minStartIdx));
    if (vals[endIdx] < -tols[endIdx]) return null;
    let idx = endIdx;
    while (idx > floorIdx && vals[idx - 1] >= -tols[idx - 1]) {
      idx -= 1;
    }
    return idx + 1;
  };
  const mTols = monthly.map((_, i) => mTol(i));
  const cTols = monthly.map((_, i) => cTol(i));

  const l2Values = monthly.map((m) => m.contributionMargin);
  const hasActiveContribSpan = hasBusinessActivity && firstContribIdx >= 0;
  const l2First = hasActiveContribSpan
    ? (monthly.find((m, idx) => idx >= firstContribIdx && idx <= lastContribIdx && m.contributionMargin >= -mTol(idx))?.month ?? null)
    : null;
  const l2Sustained = hasActiveContribSpan
    ? findSustainedWithTols(l2Values, mTols, firstContribIdx, lastContribIdx)
    : null;
  const l2Peak = hasActiveContribSpan
    ? monthly.slice(firstContribIdx, lastContribIdx + 1).reduce((max, m) => Math.max(max, m.contributionMargin), -Infinity)
    : 0;

  const l3Values = monthly.map((m) => m.operatingNetProfit);
  const l3RecogValues = monthly.map((m) => m.recognizedOperatingProfit);
  const l3First = hasBusinessActivity
    ? (monthly.find((m, idx) => idx >= firstActiveMonthIdx && idx <= lastActiveMonthIdx && m.operatingNetProfit >= -mTol(idx))?.month ?? null)
    : null;
  const l3Sustained = hasBusinessActivity
    ? findSustainedWithTols(l3Values, mTols, firstActiveMonthIdx, lastActiveMonthIdx)
    : null;
  const l3RecogFirst = hasBusinessActivity
    ? (monthly.find((m, idx) => idx >= firstRecogActiveIdx && idx <= lastRecogActiveIdx && m.recognizedOperatingProfit >= -mTol(idx))?.month ?? null)
    : null;
  const l3RecogSustained = hasBusinessActivity
    ? findSustainedWithTols(l3RecogValues, mTols, firstRecogActiveIdx, lastRecogActiveIdx)
    : null;
  const lastM = monthly[monthly.length - 1];

  const cumProfits = monthly.map((m) => m.cumulativeNetProfit);
  const cumCash = monthly.map((m) => m.cumulativeCashBalance);
  const firstProfitPayback = hasBusinessActivity
    ? (monthly.find((m, idx) => idx >= firstActiveMonthIdx && m.cumulativeNetProfit >= -cTol(idx))?.month ?? null)
    : null;
  const sustainedProfitPayback = hasBusinessActivity
    ? findSustainedWithTols(cumProfits, cTols, firstActiveMonthIdx)
    : null;
  const firstCashPayback = hasBusinessActivity
    ? (monthly.find((m, idx) => idx >= firstActiveMonthIdx && m.cumulativeCashBalance >= -cTol(idx))?.month ?? null)
    : null;

  // Sustained cash payback strictly determined from the ENTIRE daily cash trajectory (horizon + runoff + obligation)!
  // Neither intra-month dips (D107 -$26 in T54) nor post-horizon dips (D395 -$176 in T40) can ever falsely report early payback! (Fixes G17!)
  let sustainedCashPayback: number | null = null;
  if (hasBusinessActivity && lastNegativeCashDay < totalDays - 1) {
    const recoveryMonthFromDaily =
      lastNegativeCashDay < 0
        ? firstActiveMonthIdx + 1
        : Math.max(firstActiveMonthIdx + 1, dayToMonth[lastNegativeCashDay + 1] + 1);
    const monthEndSustained = findSustainedWithTols(cumCash, cTols, firstActiveMonthIdx);
    if (monthEndSustained !== null) {
      sustainedCashPayback = Math.max(monthEndSustained, recoveryMonthFromDaily);
    }
  }
  // L4 complete payback month requires BOTH profit AND uninterrupted daily cash recovery! (Fixes T28, T40 & T54!)
  const l4CompletePaybackMonth =
    sustainedProfitPayback !== null && sustainedCashPayback !== null
      ? Math.max(sustainedProfitPayback, sustainedCashPayback)
      : null;

  const totalTol = Math.min(1e-5, 1e-14 * totalScale);
  // L3 requires sustained active-month bookings profit AND (recognized profit OR converged mature positive ROI with strict ROI_EPS!)
  const l3Passed =
    hasBusinessActivity &&
    l3Sustained !== null &&
    !hasNegDivTail &&
    (l3RecogSustained !== null || (tailConverged && Number.isFinite(matureBlendedRoi) && matureBlendedRoi >= 1.0 - ROI_EPS));

  // L4 requires converged mature model, sustained profit, post-fulfillment profit >= 0, mature blended ROI >= 100% (strict ROI_EPS!), and cash recovery!
  const l4Passed =
    hasBusinessActivity &&
    tailConverged &&
    !hasNegDivTail &&
    sustainedProfitPayback !== null &&
    totals.endingCumulativeProfit >= -totalTol &&
    totals.postFulfillmentCumulativeProfit >= -totalTol &&
    Number.isFinite(matureBlendedRoi) &&
    matureBlendedRoi >= 1.0 - ROI_EPS &&
    (sustainedCashPayback !== null || totals.postHorizonSettledCash - totals.unfulfilledFutureCogs >= -totalTol);

  // Funding recommendation uses FULL OBLIGATION peak cash burn (includes post-horizon service COGS! Fixes R3-P0-03 / T06!)
  const newFundingNeededPostLaunch = Math.max(
    0,
    totals.fullObligationPeakCashBurn - Math.max(0, inputs.economics.preLaunchSunkCost)
  );

  if (!hasBusinessActivity) {
    return {
      hasBusinessActivity: false,
      l1UnitEconomics: {
        passed: false,
        metricLabel: `D${targetDay} 纯买量净贡献 ROI`,
        valueText: `${(roiAtTarget * 100).toFixed(1)}%`,
        detail: '当前尚无经营活动（广告预算与新增安装为 0）',
        paybackDay: null,
        paybackRelapsed: false,
        roiAtTarget,
        maturePaidRoi,
        meetsPaybackTarget: false,
      },
      l2ContributionMargin: {
        passed: false,
        firstMonth: null,
        sustainedMonth: null,
        peakMonthlyValue: l2Peak,
        detail: '尚无经营活动',
      },
      l3MonthlyOperatingProfit: {
        passed: false,
        firstMonth: null,
        sustainedMonth: null,
        recognizedFirstMonth: null,
        recognizedSustainedMonth: null,
        lastMonthValue: lastM?.operatingNetProfit ?? 0,
        lastMonthRecognizedValue: lastM?.recognizedOperatingProfit ?? 0,
        detail: '尚无经营活动',
      },
      l4CumulativeAndCashflow: {
        passed: false,
        firstProfitPaybackMonth: null,
        sustainedProfitPaybackMonth: null,
        firstCashPaybackMonth: null,
        sustainedCashPaybackMonth: null,
        l4CompletePaybackMonth: null,
        horizonPeakCashBurn: totals.horizonPeakCashBurn,
        peakCashBurn: totals.peakCashBurn,
        peakCashBurnDay: totals.peakCashBurnDay,
        peakCashBurnMonth: totals.peakCashBurnMonth,
        fullObligationPeakCashBurn: totals.fullObligationPeakCashBurn,
        fullObligationPeakCashBurnDay: totals.fullObligationPeakCashBurnDay,
        fullObligationPeakCashBurnMonth: totals.fullObligationPeakCashBurnMonth,
        unfulfilledFutureCogs: totals.unfulfilledFutureCogs,
        newFundingNeededPostLaunch,
        endingCumulativeProfit: totals.endingCumulativeProfit,
        endingRecognizedCumulativeProfit: totals.endingRecognizedCumulativeProfit,
        postFulfillmentCumulativeProfit: totals.postFulfillmentCumulativeProfit,
        endingCashBalance: totals.endingCashBalance,
        endingAR: totals.endingAR,
        endingAP: totals.endingAP,
        postHorizonSettledCash: totals.postHorizonSettledCash,
        detail: '尚无经营活动',
      },
    };
  }

  let l1Detail = '';
  if (ue.paybackRelapsed || (tailConverged && roiAtTarget >= 1 && maturePaidRoi < 1)) {
    l1Detail = `警告：虽早期看似回本，但全生命周期成熟净 ROI 仅 ${(maturePaidRoi * 100).toFixed(1)}%（后续服务/Token 成本拖累倒挂）`;
  } else if (!tailConverged && !hasNegDivTail && ue.paidPaybackDay !== null) {
    l1Detail = `纯买量 D${ue.paidPaybackDay} 永久持续回本（但留存尾部数学发散，无有限稳态 LTV，L1 仍暂不通过）`;
  } else if (ue.paidPaybackDay !== null) {
    l1Detail = `纯买量 D${ue.paidPaybackDay} 持续回本${meetsPaybackTarget ? '（达标）' : `（慢于目标 D${inputs.targets.targetPaybackDays}）`}`;
  } else if (l1Passed) {
    l1Detail = `目标窗口与成熟净 ROI 均达标（持续回本点位于超长回溯窗口之外）`;
  } else if (ue.blendedPaybackDay !== null) {
    l1Detail = `纯买量未打平，依赖自然量 D${ue.blendedPaybackDay} 回本`;
  } else {
    l1Detail = '纯买量与混合口径均未打平，单客模型亏损';
  }

  let l4Detail = '';
  if (l4Passed) {
    l4Detail =
      sustainedCashPayback !== null
        ? `M${sustainedProfitPayback} 累计净利持续回本，M${sustainedCashPayback} 资金回正，完整履约净利为正`
        : `M${sustainedProfitPayback} 累计净利回本，结清 AR/AP 及剩余履约成本后净现金回正`;
  } else if (totals.endingCumulativeProfit >= 0 && totals.postFulfillmentCumulativeProfit < 0) {
    l4Detail = `账单期看似盈利，但扣除已售订单未来不可避免履约成本后实际净亏（全履约净利为负）`;
  } else {
    l4Detail = `${inputs.horizonMonths} 个月内尚未真正回本，全结算周期日级垫资峰值发生于 D${totals.peakCashBurnDay}`;
  }

  return {
    hasBusinessActivity: true,
    l1UnitEconomics: {
      passed: l1Passed,
      metricLabel: `D${targetDay} 纯买量净贡献 ROI`,
      valueText: `${(roiAtTarget * 100).toFixed(1)}%`,
      detail: l1Detail,
      paybackDay: ue.paidPaybackDay,
      paybackRelapsed: ue.paybackRelapsed,
      roiAtTarget,
      maturePaidRoi,
      meetsPaybackTarget,
    },
    l2ContributionMargin: {
      passed: l2Sustained !== null,
      firstMonth: l2First,
      sustainedMonth: l2Sustained,
      peakMonthlyValue: l2Peak,
      detail:
        l2Sustained !== null
          ? `M${l2Sustained} 起月度投放毛利持续打正`
          : l2First !== null
          ? `曾于 M${l2First} 短暂打正，但期末回落亏损`
          : `${inputs.horizonMonths} 个月内投放毛利始终为负`,
    },
    l3MonthlyOperatingProfit: {
      passed: l3Passed,
      firstMonth: l3First,
      sustainedMonth: l3Sustained,
      recognizedFirstMonth: l3RecogFirst,
      recognizedSustainedMonth: l3RecogSustained,
      lastMonthValue: lastM?.operatingNetProfit ?? 0,
      lastMonthRecognizedValue: lastM?.recognizedOperatingProfit ?? 0,
      detail:
        l3Passed
          ? `M${l3Sustained} 起账单净利持续盈利${l3RecogSustained !== null ? `（预计履约净利 M${l3RecogSustained} 持续盈利）` : ''}`
          : l3Sustained !== null
          ? `账单净利虽转正，但受后续履约成本拖累（全周期成熟回报不足）`
          : `${inputs.horizonMonths} 个月内尚未实现持续单月盈利`,
    },
    l4CumulativeAndCashflow: {
      passed: l4Passed,
      firstProfitPaybackMonth: firstProfitPayback,
      sustainedProfitPaybackMonth: sustainedProfitPayback,
      firstCashPaybackMonth: firstCashPayback,
      sustainedCashPaybackMonth: sustainedCashPayback,
      l4CompletePaybackMonth,
      horizonPeakCashBurn: totals.horizonPeakCashBurn,
      peakCashBurn: totals.peakCashBurn,
      peakCashBurnDay: totals.peakCashBurnDay,
      peakCashBurnMonth: totals.peakCashBurnMonth,
      fullObligationPeakCashBurn: totals.fullObligationPeakCashBurn,
      fullObligationPeakCashBurnDay: totals.fullObligationPeakCashBurnDay,
      fullObligationPeakCashBurnMonth: totals.fullObligationPeakCashBurnMonth,
      unfulfilledFutureCogs: totals.unfulfilledFutureCogs,
      newFundingNeededPostLaunch,
      endingCumulativeProfit: totals.endingCumulativeProfit,
      endingRecognizedCumulativeProfit: totals.endingRecognizedCumulativeProfit,
      postFulfillmentCumulativeProfit: totals.postFulfillmentCumulativeProfit,
      endingCashBalance: totals.endingCashBalance,
      endingAR: totals.endingAR,
      endingAP: totals.endingAP,
      postHorizonSettledCash: totals.postHorizonSettledCash,
      detail: l4Detail,
    },
  };
}
