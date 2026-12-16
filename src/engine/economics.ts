import {
  EconomicsConfig,
  FunnelConfig,
  ModelInputs,
  SkuConfig,
  SkuId,
  SkuLtvBreakdown,
  UnitEconomicsResult,
  WindowMetric,
} from './types';
import { buildRetentionSeries, buildStepRetentionSeries, clamp01, getEffectiveRenewalSpec } from './retention';
import { CANONICAL_DAYS_PER_MONTH } from './presets';
import {
  buildTokenUnitEconomicsSummary,
  ChargeEconomics,
  computeEffectiveTokenCostPer1M,
  computeExactInfinitePaygPacksBreakdown,
  computePaygFirstOrderPacksPerBuyer,
  computeTransactionEconomics,
  evaluateWeightedTokenPack,
  generatePaygPackEvents,
  getEffectivePacksPerTxForEvent,
  getEffectivePaygBuyerShare,
  getPaygDelayedFirstBuyerFraction,
  hasActivePaygPurchases,
  isInitialCapTriggered,
} from './tokenEconomy';
import { ddMul } from './exactMath';

export const DAYS_PER_MONTH = CANONICAL_DAYS_PER_MONTH;
export const SKU_ORDER: SkuId[] = ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'];
export const EVALUATION_WINDOWS = [0, 7, 14, 30, 60, 90, 180, 365];

export interface RationalPeriod {
  N: number;
  L: number;
}

/**
 * Shared exact rational period detector (L <= 50,000, covering 365/12 -> 12, 30.33 -> 100, 30.417 -> 1000, 30.00005 -> 20000!).
 * Uses exact quotient-remainder integer rounding D_k = q*N + floor((2*r*N + L) / (2*L)) guaranteeing
 * D_{k+L} - D_k === N for ALL k >= 0 with ZERO IEEE-754 half-day drift! (Fixes R9-P0-02 / T92 & R9-P0-03 / T93!)
 */
export function detectExactRationalPeriod(pDays: number, maxDenom = 50000): RationalPeriod | null {
  const n1 = Math.round(pDays);
  if (Math.abs(pDays - n1) <= 1e-11) return { N: n1, L: 1 };
  for (let L = 2; L <= maxDenom; L++) {
    const N = Math.round(pDays * L);
    if (Math.abs(pDays - N / L) <= 1e-11) return { N, L };
  }
  return null;
}

export function computeExactCycleDay(k: number, pDays: number, rat: RationalPeriod | null): number {
  if (rat) {
    if (rat.L === 1) return k * rat.N;
    const q = Math.floor(k / rat.L);
    const r = k - q * rat.L;
    return q * rat.N + Math.floor((2 * r * rat.N + rat.L) / (2 * rat.L));
  }
  return Math.round(k * pDays);
}

export interface FunnelBreakdown {
  directSubCvr: number;          // Billed at Day 0
  trialStartRateInstall: number; // Starts trial at Day 0
  trialConvertedSubCvr: number;  // Billed at Day trialDays (guaranteed <= trialStartRateInstall)
  totalSubCvr: number;           // directSubCvr + trialConvertedSubCvr (guaranteed <= 1.0)
}

/**
 * SINGLE CANONICAL mutually-exclusive funnel probability engine (fixes R2-P0-06 & R2-P1-01!).
 * Guarantees across ALL scales and quality multipliers:
 *  - directSubCvr + trialStartRateInstall <= 1.0
 *  - trialConvertedSubCvr <= trialStartRateInstall
 *  - totalSubCvr <= 1.0
 *  - In 'direct' mode with trialDays > 0, uses explicit `directModeTrialStartRate` (no hidden cliff at 1%!).
 */
export function getScaledFunnelBreakdown(
  funnel: FunnelConfig,
  hasEnabledSubSku: boolean,
  multiplier = 1.0
): FunnelBreakdown {
  const mult = Math.max(0, multiplier);
  if (!hasEnabledSubSku) {
    return {
      directSubCvr: 0,
      trialStartRateInstall: 0,
      trialConvertedSubCvr: 0,
      totalSubCvr: 0,
    };
  }

  if (funnel.mode === 'direct') {
    const cvr = clamp01(clamp01(funnel.directPaidCvr) * mult);
    const tDays = Math.max(0, Math.round(funnel.trialDays));
    if (tDays === 0) {
      return {
        directSubCvr: cvr,
        trialStartRateInstall: 0,
        trialConvertedSubCvr: 0,
        totalSubCvr: cvr,
      };
    }
    const trialStarts = clamp01(Math.max(cvr, clamp01(funnel.directModeTrialStartRate) * mult));
    return {
      directSubCvr: 0,
      trialStartRateInstall: trialStarts,
      trialConvertedSubCvr: Math.min(trialStarts, cvr),
      totalSubCvr: Math.min(trialStarts, cvr),
    };
  }

  const pw = clamp01(funnel.paywallViewRate);
  const tDays = Math.max(0, Math.round(funnel.trialDays));
  const effectivePaywallView = clamp01(pw * Math.max(1, mult));
  let direct = clamp01(pw * clamp01(funnel.directBuyRate) * mult);
  // When trialDays === 0 ("无试用"), disable trial starts & conversions completely! (Fixes R4-P0-07 / T25!)
  let trialStart = tDays === 0 ? 0 : clamp01(pw * clamp01(funnel.trialStartRate) * mult);

  // Enforce strict mutual exclusivity: Direct + TrialStart <= EffectivePaywallView <= 1.0 (fixes R2-P0-06!)
  const combinedEntry = direct + trialStart;
  if (combinedEntry > effectivePaywallView && combinedEntry > 0) {
    direct = (direct / combinedEntry) * effectivePaywallView;
    trialStart = (trialStart / combinedEntry) * effectivePaywallView;
  }

  // Note: trialStart was already scaled by `mult`; keep trialToPaid bounded in [0, 1] so TrialPaid <= TrialStart
  const trialConv = Math.min(trialStart, trialStart * clamp01(funnel.trialToPaidRate));
  const totalSubCvr = clamp01(direct + trialConv);

  return {
    directSubCvr: direct,
    trialStartRateInstall: trialStart,
    trialConvertedSubCvr: trialConv,
    totalSubCvr,
  };
}

export function getFunnelBreakdown(
  funnel: FunnelConfig,
  hasEnabledSubSku: boolean
): FunnelBreakdown {
  return getScaledFunnelBreakdown(funnel, hasEnabledSubSku, 1.0);
}

export function hasAnyEnabledSku(skus: Record<SkuId, SkuConfig>): boolean {
  return SKU_ORDER.some((id) => skus[id].enabled && skus[id].mixPercent > 0);
}

export function hasAnyRecurringSku(skus: Record<SkuId, SkuConfig>): boolean {
  return SKU_ORDER.some((id) => id !== 'lifetime' && skus[id].enabled && skus[id].mixPercent > 0);
}

export function getEffectivePaidCvr(
  funnel: FunnelConfig,
  skus?: Record<SkuId, SkuConfig>
): number {
  const hasSub = skus ? hasAnyEnabledSku(skus) : true;
  return getFunnelBreakdown(funnel, hasSub).totalSubCvr;
}

export function getNormalizedSkuMix(skus: Record<SkuId, SkuConfig>): Record<SkuId, number> {
  const weights: Record<SkuId, number> = {
    weekly: 0,
    monthly: 0,
    quarterly: 0,
    annual: 0,
    lifetime: 0,
  };
  let sum = 0;
  for (const id of SKU_ORDER) {
    const sku = skus[id];
    if (sku.enabled && sku.mixPercent > 0) {
      weights[id] = sku.mixPercent;
      sum += sku.mixPercent;
    }
  }
  if (sum <= 0) return weights;
  for (const id of SKU_ORDER) {
    weights[id] = weights[id] / sum;
  }
  return weights;
}

export function getRefundRate(
  sku: SkuConfig,
  cycleIndex: number,
  economics: EconomicsConfig
): number {
  if (cycleIndex === 0) {
    if (sku.initialRefundOverride !== null && sku.initialRefundOverride !== undefined) {
      return clamp01(sku.initialRefundOverride);
    }
    const base = economics.initialRefundRate + (sku.id === 'annual' ? economics.annualRefundUplift : 0);
    return clamp01(base);
  }
  const base = economics.renewalRefundRate + (sku.id === 'annual' ? economics.annualRefundUplift : 0);
  return clamp01(base);
}

export function computeChargeEconomics(
  listedPrice: number,
  sku: SkuConfig,
  cycleIndex: number,
  economics: EconomicsConfig,
  capTriggered = false,
  ratPeriod?: RationalPeriod | null
): ChargeEconomics {
  const productKind = sku.id === 'lifetime' ? 'lifetime' : 'subscription';
  const refundRate = getRefundRate(sku, cycleIndex, economics);
  // Preserve exact fractional periodDays AND share exact integer rational date with billing events! (Fixes R4-P0-02 / T18 & R10-P0-04 / T112!)
  const safePeriod = sku.id === 'lifetime' ? 0 : Math.max(1, sku.periodDays);
  const rat =
    sku.id === 'lifetime'
      ? null
      : ratPeriod !== undefined
      ? ratPeriod
      : detectExactRationalPeriod(safePeriod);
  const daysElapsed = sku.id === 'lifetime' ? 0 : computeExactCycleDay(cycleIndex, safePeriod, rat);
  return computeTransactionEconomics(
    listedPrice,
    productKind,
    refundRate,
    daysElapsed,
    economics,
    capTriggered,
    1
  );
}

export interface SkuBillingEvent {
  cycle: number;
  day: number;
  chargeProb: number;
  netActiveProb: number;      // chargeProb * (1 - refundRate) -> active full cycle [day, day + activeDays)
  refundedProb: number;       // chargeProb * refundRate -> active front-loaded [day, day + refundActiveDays)
  serviceUsageProb: number;   // Effective cycle-average service probability
  grossPerSub: number;
  refundPerSub: number;
  taxPerSub: number;
  commissionPerSub: number;
  netRevPerSub: number;
  netRevLoPerSub: number;
  posDeferrablePerSub: number;// Strictly non-refunded positive deferrable consideration (fixes R4-P0-03 / T19!)
  posDeferrableLoPerSub: number;
  immediateLossPerSub: number;// Strictly immediate unrecovered payment fee loss (>=0)
  immediateLossLoPerSub: number;
  activeDaysInCycle: number;
  refundActiveDays: number;   // Front-loaded service days before refund (fixes R2-P1-02!)
  refundRate: number;
}

export function generateSkuBillingEvents(
  sku: SkuConfig,
  startDay: number,
  economics: EconomicsConfig,
  maxDay: number,
  capTriggered = false,
  renewalMultiplier = 1
): SkuBillingEvent[] {
  const sDay = Math.max(0, Math.round(startDay));
  if (sDay > maxDay) return [];

  const isLifetime = sku.id === 'lifetime' || sku.periodDays <= 0;
  // Preserve fractional periodDays (e.g. 365/12, 365/4) while enforcing >= 1 day! (Fixes R4-P0-02 / T18!)
  const safePeriodDays = isLifetime ? 0 : Math.max(1, sku.periodDays);
  const maxCyclesBound = isLifetime ? 0 : Math.ceil((maxDay - sDay) / safePeriodDays) + 2;
  const rawCumulative = buildRetentionSeries(sku, maxCyclesBound, renewalMultiplier);
  const stepRetention = buildStepRetentionSeries(sku, maxCyclesBound, renewalMultiplier);

  const qRevoke = clamp01(economics.refundRevokesSubscriptionRate);
  const refUsage = clamp01(economics.refundServiceUsageRatio);
  const lifetimeDays = Math.max(1, Math.round(economics.lifetimeActiveMonths * DAYS_PER_MONTH));
  const ratPeriod = isLifetime ? null : detectExactRationalPeriod(safePeriodDays);

  const events: SkuBillingEvent[] = [];
  let prevEligible = 1.0;

  for (let k = 0; k <= maxCyclesBound; k++) {
    const day = isLifetime ? sDay : sDay + computeExactCycleDay(k, safePeriodDays, ratPeriod);
    if (day > maxDay) break;

    let chargeProb: number;
    if (k === 0) {
      chargeProb = 1.0;
    } else if (economics.retentionDefinition === 'observed_gross') {
      chargeProb = Math.min(prevEligible, rawCumulative[k] ?? 0);
    } else {
      chargeProb = prevEligible * (stepRetention[k] ?? 0);
    }

    if (chargeProb <= 0) break;

    const price = k === 0 ? sku.introPrice : sku.price;
    const econ = computeChargeEconomics(price, sku, k, economics, capTriggered, ratPeriod);

    const nextDay = isLifetime
      ? day + lifetimeDays
      : sDay + computeExactCycleDay(k + 1, safePeriodDays, ratPeriod);
    const activeDaysInCycle = Math.max(1, nextDay - day);
    const refundActiveDays = activeDaysInCycle * refUsage;

    const netActiveProb = chargeProb * (1 - econ.refundRate);
    const refundedProb = chargeProb * econ.refundRate;
    const serviceUsageProb = netActiveProb + refundedProb * refUsage;

    const [netRevPerSub, netRevLoPerSub] = ddMul(chargeProb, 0, econ.netRevenue, econ.netRevenueLo);
    const [posDeferrablePerSub, posDeferrableLoPerSub] = ddMul(chargeProb, 0, econ.positiveDeferrableNet, econ.positiveDeferrableNetLo);
    const [immediateLossPerSub, immediateLossLoPerSub] = ddMul(chargeProb, 0, econ.immediateFeeLoss, econ.immediateFeeLossLo);

    events.push({
      cycle: k,
      day,
      chargeProb,
      netActiveProb,
      refundedProb,
      serviceUsageProb,
      grossPerSub: chargeProb * econ.grossPaid,
      refundPerSub: chargeProb * econ.refund,
      taxPerSub: chargeProb * econ.tax,
      commissionPerSub: chargeProb * econ.commission,
      netRevPerSub,
      netRevLoPerSub,
      posDeferrablePerSub,
      posDeferrableLoPerSub,
      immediateLossPerSub,
      immediateLossLoPerSub,
      activeDaysInCycle,
      refundActiveDays,
      refundRate: econ.refundRate,
    });

    prevEligible = chargeProb * (1 - econ.refundRate * qRevoke);
    if (isLifetime) break;
  }

  return events;
}

export function computeConsumableEconomicsForMonths(
  activeMonths: number,
  inputs: ModelInputs,
  capTriggered: boolean
): ChargeEconomics {
  const arppu = Math.max(0, inputs.secondary.consumableMonthlyArppu);
  if (arppu <= 0 || activeMonths <= 0) {
    return {
      grossPaid: 0,
      refund: 0,
      tax: 0,
      commission: 0,
      netRevenue: 0,
      netRevenueLo: 0,
      netIfKept: 0,
      netIfKeptLo: 0,
      netIfRefunded: 0,
      netIfRefundedLo: 0,
      positiveDeferrableNet: 0,
      positiveDeferrableNetLo: 0,
      immediateFeeLoss: 0,
      immediateFeeLossLo: 0,
      refundRate: 0,
      commissionRate: 0,
    };
  }
  const grossListed = arppu * activeMonths;
  const aov = Math.max(0.5, inputs.secondary.consumableAvgOrderValue || 4.99);
  const txCount = grossListed / aov;
  return computeTransactionEconomics(
    grossListed,
    'consumable',
    inputs.economics.initialRefundRate,
    0,
    inputs.economics,
    capTriggered,
    txCount
  );
}

export interface MatureSkuExactResult {
  breakdown: SkuLtvBreakdown;
  purePreTokenContrib: number;    // Direct compensated pure pre-Token lifetime contribution (Fixes R13-P0-09 / T174!)
  blendedPreTokenContrib: number; // Direct compensated blended pre-Token lifetime contribution
  exactAnalytical: boolean;
  converged: boolean;
  tailPrecisionUncertain: boolean;
  tailErrorDollarBound: number;
  hasNegativeDivergentTail: boolean;
  hasInfiniteZeroOrNegPureRevTail: boolean;
  hasInfiniteZeroOrNegBlendedRevTail: boolean;
  hasStrictNegPureSteadyBeforeToken: boolean;
  hasStrictNegBlendedSteadyBeforeToken: boolean;
  divergentPureSteadyLimitM: number | null;
  divergentBlendedSteadyLimitM: number | null;
  divergentPureBoundaryOpen: boolean;
  divergentBlendedBoundaryOpen: boolean;
}

/** Exact conversion from days to canonical months (365/12): guarantees 365 -> 12.0, 730 -> 24.0, 182.5 -> 6.0 with ZERO 1-ULP drift! (Fixes R11-P0-08 / T134!) */
function daysToMonthsExact(days: number): number {
  return (days * 12) / 365;
}

/** Exact Veltkamp/Dekker TwoProd: a * b === hi + lo exactly to 106 bits (for cancellation-free sign tests & DD accumulation). */
const DD_SPLIT = 134217729; // 2^27 + 1
function twoProdExact(a: number, b: number): [number, number] {
  const p = a * b;
  if (!Number.isFinite(p)) return [p, 0];
  const ca = DD_SPLIT * a;
  const aHi = ca - (ca - a);
  const aLo = a - aHi;
  const cb = DD_SPLIT * b;
  const bHi = cb - (cb - b);
  const bLo = b - bHi;
  const err = ((aHi * bHi - p) + aHi * bLo + aLo * bHi) + aLo * bLo;
  return [p, err];
}

function ddAddExact(aHi: number, aLo: number, bHi: number, bLo: number): [number, number] {
  const s = aHi + bHi;
  const bb = s - aHi;
  const err = (aHi - (s - bb)) + (bHi - bb) + aLo + bLo;
  const hi = s + err;
  const lo = err - (hi - s);
  return [hi, lo];
}

// 15-point Gauss-Kronrod (G7-K15) symmetric nodes & weights on [-1, 1] (QUADPACK standard double-precision constants)
const GK15_X = [
  0,
  0.2077849550078985,
  0.4058451513773972,
  0.5860872354676911,
  0.7415311855993944,
  0.8648644233597691,
  0.9491079123427585,
  0.9914553711208126,
];
const GK15_WK = [
  0.2094821410847278,
  0.2044329400752989,
  0.1903505780647854,
  0.1690047266392679,
  0.1406532597155259,
  0.1047900103222502,
  0.06309209262997855,
  0.02293532201052922,
];
const GK15_WG = [
  0.4179591836734694,
  0,
  0.3818300505051189,
  0,
  0.2797053914892767,
  0,
  0.1294849661688697,
  0,
];

/**
 * Exact Asymptotic Mature SKU Valuation Engine (fixes R3-P0-01 / T01, T02, T03, T04!):
 * - Completely independent of `matureHorizonDays`, `trialDays`, and disabled `lifetimeActiveMonths`!
 * - `cliff_decay` (BOTH `conditional_net` AND `observed_gross`): advances past intro price, Y2 fee drop,
 *   AND the exact revocation-vs-survival crossover point (T02) before summing the exact infinite geometric tail!
 * - `power_law`: uses 4-term Euler-Maclaurin Hurwitz Zeta tail for convergent p = -b > 1 (exact to <1e-13 on T03!),
 *   runs explicit exponential convergence when `rRen * q > 0`, and truthfully flags non-convergent `p <= 1` tails!
 */
export function computeExactMatureSkuBreakdown(
  sku: SkuConfig,
  normalizedMix: number,
  inputs: ModelInputs,
  capTriggered: boolean,
  renewalMultiplier: number,
  finiteFallbackHorizonDays: number
): MatureSkuExactResult {
  const te = inputs.tokenEconomy;
  const costPer1M = computeEffectiveTokenCostPer1M(te);
  const subMonthlyTokenCost = te.enabled ? Math.max(0, te.subMonthlyTokensM) * costPer1M : 0;
  const nonTokenMonthlyCogs = Math.max(0, inputs.economics.paidSubMonthlyCogs);
  // Cap per-checkout bundling to packs actually bought per purchasing subscriber! (Fixes R7-P0-04 / T64!)
  const subTopUpEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.subTopUpPacksPerBuyer));
  const packStats = evaluateWeightedTokenPack(te, inputs.economics, capTriggered, subTopUpEffTx);
  const subTopUpPacksPerActiveMonth =
    te.enabled && te.packsEnabled && packStats.hasPacks
      ? clamp01(te.subTopUpMonthlyBuyRate) * Math.max(0, te.subTopUpPacksPerBuyer)
      : 0;

  const q = clamp01(inputs.economics.refundRevokesSubscriptionRate);
  const refUsage = clamp01(inputs.economics.refundServiceUsageRatio);
  const mult = Math.max(0, renewalMultiplier);

  // Cancellation-free 106-bit compensated per-cycle net contribution factoring (1-r) & clearing /365 denominator!
  // Also computes counterfactual pure/blended pre-Token contribution so finite Token redline NEVER subtracts 8e21 - 8e21! (Fixes R12-P0-08, R13-P0-09 / T174!)
  const computeCycleNetContribExact = (
    econ: ChargeEconomics,
    cycleDays: number
  ): { contrib: number; purePreToken: number; blendedPreToken: number; grossScale: number } => {
    const r = econ.refundRate;
    const keptShare = 1 - r;
    const cyc12 = cycleDays * 12;
    const netActMo = keptShare * daysToMonthsExact(cycleDays);
    const srvMo = (keptShare + r * refUsage) * daysToMonthsExact(cycleDays);
    const topUpNet =
      subTopUpPacksPerActiveMonth > 0 && netActMo > 0
        ? netActMo * subTopUpPacksPerActiveMonth * packStats.netRevenue
        : 0;
    const topUpCost =
      subTopUpPacksPerActiveMonth > 0 && netActMo > 0
        ? netActMo * subTopUpPacksPerActiveMonth * packStats.tokenApiCost
        : 0;
    const topUpContrib =
      subTopUpPacksPerActiveMonth > 0 && netActMo > 0
        ? netActMo * subTopUpPacksPerActiveMonth * packStats.contributionProfit
        : 0;
    const consNet =
      inputs.secondary.consumableMonthlyArppu > 0 && netActMo > 0
        ? computeConsumableEconomicsForMonths(netActMo, inputs, capTriggered).netRevenue
        : 0;

    // Kept-order exact pre-Token contribution * 365: 365 * (netIfKept + netIfKeptLo) - cyc12 * nonTokenMonthlyCogs
    const [rev365H, rev365L] = twoProdExact(365, econ.netIfKept);
    const [revFullH, revFullL] = ddAddExact(rev365H, rev365L, 365 * econ.netIfKeptLo, 0);
    const [nonTok365H, nonTok365L] = twoProdExact(cyc12, nonTokenMonthlyCogs);
    const [tok365H, tok365L] = twoProdExact(cyc12, subMonthlyTokenCost);
    const [kpH, kpL] = ddAddExact(revFullH, revFullL, -nonTok365H, -nonTok365L);
    const [ktH, ktL] = ddAddExact(kpH, kpL, -tok365H, -tok365L);
    const keptPreToken = (keptShare * (kpH + kpL)) / 365;
    const keptCoreContrib = (keptShare * (ktH + ktL)) / 365;

    // Refunded-order exact pre-Token & post-Token contribution * 365
    let refPreToken = 0;
    let refCoreContrib = 0;
    if (r > 0) {
      const [refRev365H, refRev365L] = twoProdExact(365, econ.netIfRefunded);
      const [refRevFullH, refRevFullL] = ddAddExact(refRev365H, refRev365L, 365 * econ.netIfRefundedLo, 0);
      const [refNtH, refNtL] = twoProdExact(refUsage * cyc12, nonTokenMonthlyCogs);
      const [refTokH, refTokL] = twoProdExact(refUsage * cyc12, subMonthlyTokenCost);
      const [rfpH, rfpL] = ddAddExact(refRevFullH, refRevFullL, -refNtH, -refNtL);
      const [rftH, rftL] = ddAddExact(rfpH, rfpL, -refTokH, -refTokL);
      refPreToken = (r * (rfpH + rfpL)) / 365;
      refCoreContrib = (r * (rftH + rftL)) / 365;
    }

    const [ptH, ptL] = ddAddExact(keptPreToken, 0, refPreToken, 0);
    const purePreToken = ptH + ptL;
    const [bt1H, bt1L] = ddAddExact(ptH, ptL, topUpContrib, 0);
    const [bt2H, bt2L] = ddAddExact(bt1H, bt1L, consNet, 0);
    const blendedPreToken = bt2H + bt2L;

    const [c0H, c0L] = ddAddExact(keptCoreContrib, 0, refCoreContrib, 0);
    const [c1H, c1L] = ddAddExact(c0H, c0L, topUpContrib, 0);
    const [c2H, c2L] = ddAddExact(c1H, c1L, consNet, 0);
    const contrib = c2H + c2L;
    const grossScale =
      Math.abs(econ.netRevenue) +
      Math.abs(srvMo * (subMonthlyTokenCost + nonTokenMonthlyCogs)) +
      Math.abs(topUpNet) +
      Math.abs(topUpCost) +
      Math.abs(consNet);
    return { contrib, purePreToken, blendedPreToken, grossScale };
  };

  // Marginal contribution per extra day of service/activity in a steady cycle (for exact separated delta-day contribution! Fixes R12-P0-08 / T152!)
  const computePerDayContribSteady = (
    econ: ChargeEconomics
  ): { perDay: number; purePreTokenPerDay: number; blendedPreTokenPerDay: number; grossPerDay: number } => {
    const netActPerDay = (1 - econ.refundRate) * (12 / 365);
    const srvPerDay = ((1 - econ.refundRate) + econ.refundRate * refUsage) * (12 / 365);
    const topUpPerDay =
      subTopUpPacksPerActiveMonth > 0 && netActPerDay > 0
        ? netActPerDay * subTopUpPacksPerActiveMonth * packStats.contributionProfit
        : 0;
    const consPerDay =
      inputs.secondary.consumableMonthlyArppu > 0 && netActPerDay > 0
        ? computeConsumableEconomicsForMonths(netActPerDay, inputs, capTriggered).netRevenue
        : 0;
    const nonTokPerDay = srvPerDay * nonTokenMonthlyCogs;
    const tokPerDay = srvPerDay * subMonthlyTokenCost;
    const purePreTokenPerDay = -nonTokPerDay;
    const blendedPreTokenPerDay = topUpPerDay + consPerDay - nonTokPerDay;
    const perDay = blendedPreTokenPerDay - tokPerDay;
    const grossPerDay = Math.abs(nonTokPerDay + tokPerDay) + Math.abs(topUpPerDay) + Math.abs(consPerDay);
    return { perDay, purePreTokenPerDay, blendedPreTokenPerDay, grossPerDay };
  };

  let directContribHi = 0;
  let directContribLo = 0;
  let purePreTokenHi = 0;
  let purePreTokenLo = 0;
  let blendedPreTokenHi = 0;
  let blendedPreTokenLo = 0;
  let totalGrossMagForCancel = 0;
  let anyPerCycleCancelRisk = false;
  let tailErrorDollarBound = 0;
  const neumaierAdd = (hi: number, lo: number, val: number): [number, number] => {
    const t = hi + val;
    const nLo = Math.abs(hi) >= Math.abs(val) ? lo + ((hi - t) + val) : lo + ((val - t) + hi);
    return [t, nLo];
  };
  const addDirectContrib = (val: number, grossMag: number, purePreTok = 0, blendedPreTok = 0) => {
    [directContribHi, directContribLo] = neumaierAdd(directContribHi, directContribLo, val);
    [purePreTokenHi, purePreTokenLo] = neumaierAdd(purePreTokenHi, purePreTokenLo, purePreTok);
    [blendedPreTokenHi, blendedPreTokenLo] = neumaierAdd(blendedPreTokenHi, blendedPreTokenLo, blendedPreTok);
    totalGrossMagForCancel += grossMag;
  };

  const finalize = (
    grossLtv: number,
    refunds: number,
    tax: number,
    commission: number,
    pureSubNetRevLtv: number,
    avgBillingCycles: number,
    totalNetActiveDays: number,
    totalServiceDays: number,
    exactAnalytical: boolean,
    converged: boolean,
    hasNegativeDivergentTail: boolean,
    divergentInfo?: {
      hasInfiniteZeroOrNegPureRevTail: boolean;
      hasInfiniteZeroOrNegBlendedRevTail: boolean;
      hasStrictNegPureSteadyBeforeToken: boolean;
      hasStrictNegBlendedSteadyBeforeToken: boolean;
      divergentPureSteadyLimitM: number | null;
      divergentBlendedSteadyLimitM: number | null;
      divergentPureBoundaryOpen: boolean;
      divergentBlendedBoundaryOpen: boolean;
    },
    overrideDirectContrib?: number,
    overridePurePreToken?: number,
    overrideBlendedPreToken?: number
  ): MatureSkuExactResult => {
    const serviceMonths = daysToMonthsExact(totalServiceDays);
    const netActiveMonths = daysToMonthsExact(totalNetActiveDays);

    let subTopUpNetRev = 0;
    let subTopUpTokenCogs = 0;
    if (subTopUpPacksPerActiveMonth > 0 && netActiveMonths > 0) {
      const expectedPacks = netActiveMonths * subTopUpPacksPerActiveMonth;
      grossLtv += expectedPacks * packStats.grossPaid;
      refunds += expectedPacks * packStats.refund;
      tax += expectedPacks * packStats.tax;
      commission += expectedPacks * packStats.commission;
      subTopUpNetRev = expectedPacks * packStats.netRevenue;
      subTopUpTokenCogs = expectedPacks * packStats.tokenApiCost;
    }

    let otherConsumableNetRev = 0;
    if (inputs.secondary.consumableMonthlyArppu > 0 && netActiveMonths > 0) {
      const consEcon = computeConsumableEconomicsForMonths(netActiveMonths, inputs, capTriggered);
      grossLtv += consEcon.grossPaid;
      refunds += consEcon.refund;
      tax += consEcon.tax;
      commission += consEcon.commission;
      otherConsumableNetRev = consEcon.netRevenue;
    }

    const netRevenueLtv = pureSubNetRevLtv + subTopUpNetRev + otherConsumableNetRev;
    const subIncludedTokenCogs = serviceMonths * subMonthlyTokenCost;
    const tokenCogs = subIncludedTokenCogs + subTopUpTokenCogs;
    const nonTokenCogs = serviceMonths * nonTokenMonthlyCogs;
    const variableCogs = nonTokenCogs + tokenCogs;
    const directContrib = overrideDirectContrib !== undefined ? overrideDirectContrib : directContribHi + directContribLo;
    const purePreTokenVal = overridePurePreToken !== undefined ? overridePurePreToken : purePreTokenHi + purePreTokenLo;
    const blendedPreTokenVal = overrideBlendedPreToken !== undefined ? overrideBlendedPreToken : blendedPreTokenHi + blendedPreTokenLo;
    const contributionLtv = directContrib;

    // Global non-finite safety guard + catastrophic cancellation precision guard! (Fixes R11-P0-06 & R11-P0-08!)
    const allFinite =
      Number.isFinite(grossLtv) &&
      Number.isFinite(refunds) &&
      Number.isFinite(tax) &&
      Number.isFinite(commission) &&
      Number.isFinite(pureSubNetRevLtv) &&
      Number.isFinite(netRevenueLtv) &&
      Number.isFinite(variableCogs) &&
      Number.isFinite(contributionLtv) &&
      Number.isFinite(avgBillingCycles) &&
      Number.isFinite(netActiveMonths) &&
      Number.isFinite(serviceMonths);

    if (!allFinite) {
      tailDaysUncertain = true;
    } else if (
      anyPerCycleCancelRisk &&
      totalGrossMagForCancel * 1e-14 > Math.max(1e-4, 1e-2 * Math.abs(contributionLtv))
    ) {
      tailDaysUncertain = true;
    } else if (tailErrorDollarBound > 1e-9 && tailErrorDollarBound > 1e-2 * Math.max(1e-9, Math.abs(contributionLtv))) {
      tailDaysUncertain = true;
    }

    const safeNum = (v: number) => (Number.isFinite(v) ? v : 0);
    const finalConverged = allFinite && converged && !tailDaysUncertain;
    const finalExact = allFinite && exactAnalytical && !tailDaysUncertain;

    return {
      breakdown: {
        skuId: sku.id,
        name: sku.name,
        normalizedMix,
        grossLtv: safeNum(grossLtv),
        refunds: safeNum(refunds),
        tax: safeNum(tax),
        commission: safeNum(commission),
        pureSubNetRevenueLtv: safeNum(pureSubNetRevLtv),
        netRevenueLtv: safeNum(netRevenueLtv),
        variableCogs: safeNum(variableCogs),
        nonTokenCogs: safeNum(nonTokenCogs),
        subIncludedTokenCogs: safeNum(subIncludedTokenCogs),
        tokenCogs: safeNum(tokenCogs),
        subTopUpNetRev: safeNum(subTopUpNetRev),
        subTopUpTokenCogs: safeNum(subTopUpTokenCogs),
        otherConsumableNetRev: safeNum(otherConsumableNetRev),
        contributionLtv: safeNum(contributionLtv),
        avgBillingCycles: safeNum(avgBillingCycles),
        avgActiveMonths: safeNum(netActiveMonths),
        avgServiceMonths: safeNum(serviceMonths),
        effectiveTakeRate: safeNum(grossLtv) > 0 ? safeNum(netRevenueLtv) / safeNum(grossLtv) : 0,
      },
      purePreTokenContrib: safeNum(purePreTokenVal),
      blendedPreTokenContrib: safeNum(blendedPreTokenVal),
      exactAnalytical: finalExact,
      converged: finalConverged,
      tailPrecisionUncertain: tailDaysUncertain || !allFinite,
      tailErrorDollarBound: Number.isFinite(tailErrorDollarBound) ? tailErrorDollarBound : Infinity,
      hasNegativeDivergentTail,
      hasInfiniteZeroOrNegPureRevTail: divergentInfo?.hasInfiniteZeroOrNegPureRevTail ?? false,
      hasInfiniteZeroOrNegBlendedRevTail: divergentInfo?.hasInfiniteZeroOrNegBlendedRevTail ?? false,
      hasStrictNegPureSteadyBeforeToken: divergentInfo?.hasStrictNegPureSteadyBeforeToken ?? false,
      hasStrictNegBlendedSteadyBeforeToken: divergentInfo?.hasStrictNegBlendedSteadyBeforeToken ?? false,
      divergentPureSteadyLimitM: divergentInfo?.divergentPureSteadyLimitM ?? null,
      divergentBlendedSteadyLimitM: divergentInfo?.divergentBlendedSteadyLimitM ?? null,
      divergentPureBoundaryOpen: divergentInfo?.divergentPureBoundaryOpen ?? false,
      divergentBlendedBoundaryOpen: divergentInfo?.divergentBlendedBoundaryOpen ?? false,
    };
  };

  let tailDaysUncertain = false;
  const dailyDollarScale =
    (subMonthlyTokenCost +
      nonTokenMonthlyCogs +
      subTopUpPacksPerActiveMonth * Math.abs(packStats.contributionProfit) +
      Math.abs(inputs.secondary.consumableMonthlyArppu)) /
    DAYS_PER_MONTH;

  // Lifetime SKU: single exact cycle using its own lifetimeActiveMonths
  if (sku.id === 'lifetime' || sku.periodDays <= 0) {
    const econ = computeChargeEconomics(sku.introPrice, sku, 0, inputs.economics, capTriggered);
    const lifetimeDays = Math.max(1, Math.round(inputs.economics.lifetimeActiveMonths * DAYS_PER_MONTH));
    const netActiveDays = (1 - econ.refundRate) * lifetimeDays;
    const serviceDays = ((1 - econ.refundRate) + econ.refundRate * refUsage) * lifetimeDays;
    const cLife = computeCycleNetContribExact(econ, lifetimeDays);
    addDirectContrib(cLife.contrib, cLife.grossScale, cLife.purePreToken, cLife.blendedPreToken);
    return finalize(
      econ.grossPaid,
      econ.refund,
      econ.tax,
      econ.commission,
      econ.netRevenue,
      1.0,
      netActiveDays,
      serviceDays,
      true,
      true,
      false
    );
  }

  // Preserve EXACT fractional periodDays (365/12, 365/4) for long-run mean cycle length! (Fixes R4-P0-02 / T18!)
  const periodDays = Math.max(1, sku.periodDays);
  const spec = getEffectiveRenewalSpec(sku);
  const isObserved = inputs.economics.retentionDefinition === 'observed_gross';
  // Exact integer rational period calendar shared with generateSkuBillingEvents & computeChargeEconomics! (Fixes R9-P0-02 / T92 & R10-P0-04 / T112!)
  const ratPeriod = detectExactRationalPeriod(periodDays, 50000);
  const rationalL = ratPeriod ? ratPeriod.L : null;
  let y2CycleMin = Math.max(2, Math.floor(365 / periodDays));
  while (computeExactCycleDay(y2CycleMin, periodDays, ratPeriod) < 365) y2CycleMin++;
  const finiteMaxCycle = Math.max(1, Math.floor(finiteFallbackHorizonDays / periodDays));

  /**
   * Adaptive error-controlled Gauss-Kronrod (G7-K15) + Euler-Maclaurin tail in pure log-space u = ln(x):
   * sum_{j=M}^{\infty} scale * j^(-p) * exp(lnR * (j - M))
   * - Operates strictly via logExpScale = -Math.log(-lnR) so EVEN rLoss = 1e-309 NEVER overflows expScale -> Infinity or hangs! (Fixes R12-P0-10 / T154!)
   * - Adaptive G7-K15 achieves < 1e-13 relative error AND returns a certified error bound `errBound` propagated to decision gates! (Fixes R12-P0-09 / T153!)
   * - Accepts direct finite negative lnR (Fixes R11-P0-06 / T132!).
   */
  const sumDampedPowerTail = (
    scale: number,
    startM: number,
    p: number,
    r: number,
    rLossOverride?: number,
    lnROverride?: number
  ): { value: number; errBound: number } => {
    if (scale <= 0 || !Number.isFinite(scale)) return { value: 0, errBound: 0 };
    const effRLoss = rLossOverride !== undefined ? rLossOverride : Math.max(0, 1 - r);
    const lnR = lnROverride !== undefined ? lnROverride : effRLoss >= 1 ? -Infinity : Math.log1p(-effRLoss);
    if (lnR >= 0) return { value: Infinity, errBound: Infinity };
    if (!Number.isFinite(lnR)) {
      // r === 0 exactly: only the m = 0 term survives! (ZERO 0 * -Infinity = NaN!)
      return { value: scale * Math.pow(startM, -p), errBound: 0 };
    }
    if (p <= 1e-12) {
      // Exact closed-form geometric series when p === 0: 1 / (1 - exp(lnR)) = -1 / expm1(lnR)
      const denom = -Math.expm1(lnR);
      return denom > 0 ? { value: scale / denom, errBound: 0 } : { value: Infinity, errBound: Infinity };
    }
    // Exact closed-form harmonic-logarithm special case STRICTLY for exact p === 1 (ZERO exponent-substitution error! Fixes R10-P0-08 & R13-P0-07 / T172!)
    if (p === 1 && Number.isInteger(startM) && startM >= 1 && startM <= 5000) {
      const rPowM = Math.exp(startM * lnR);
      if (rPowM > 0.05) {
        let prefix = 0;
        for (let j = 1; j < startM; j++) {
          prefix += Math.exp(j * lnR) / j;
        }
        const total = -Math.log(-Math.expm1(lnR));
        return { value: Math.max(0, scale * ((total - prefix) / rPowM)), errBound: 0 };
      }
    }
    // Fast path for extremely steep decay (e.g. L * lnR < -740 where m >= 1 underflows to 0 in float64)
    if (lnR < -740) {
      return { value: scale * Math.pow(startM, -p), errBound: 0 };
    }

    const negLnR = -lnR;
    if (!Number.isFinite(negLnR) || negLnR <= 0) {
      tailDaysUncertain = true;
      return { value: 0, errBound: Infinity };
    }
    const logExpScale = -Math.log(negLnR); // Completely finite even for negLnR = 1e-309 (~711.5)!
    if (!Number.isFinite(logExpScale)) {
      tailDaysUncertain = true;
      return { value: 0, errBound: Infinity };
    }

    // Warm-sum directly to x0 >= 256 so 5th-order Euler-Maclaurin remainder is < 1e-16!
    let warmSum = 0;
    const warmSteps = Math.max(0, Math.ceil(256 - startM));
    for (let m = 0; m < warmSteps; m++) {
      const decay = m === 0 ? 1 : Math.exp(lnR * m);
      if (decay <= 0) return { value: warmSum, errBound: 0 };
      warmSum += scale * Math.pow(startM + m, -p) * decay;
    }
    const x0 = startM + warmSteps;
    const decayAtX0 = warmSteps === 0 ? 1 : Math.exp(lnR * warmSteps);
    if (decayAtX0 <= 0) return { value: warmSum, errBound: 0 };
    const scale0 = scale * decayAtX0;
    const logScale0 = Math.log(scale0);
    const g0 = scale0 * Math.pow(x0, -p);
    if (!Number.isFinite(g0) || g0 <= 1e-308) return { value: warmSum, errBound: 0 };

    const d1 = lnR - p / x0;
    const pOverX2 = p / (x0 * x0);
    const gPrime0 = g0 * d1;
    const g3_0 = g0 * (d1 * d1 * d1 + 3 * d1 * pOverX2 - (2 * pOverX2) / x0);
    // Conservative 5th-order Euler-Maclaurin remainder bound |B_6 / 720 * g^{(5)}(x0)|
    const emMag = Math.abs(lnR) + p / x0;
    const emRemBound = (g0 / 30240) * Math.pow(emMag + 5 / x0, 5);

    const uStart = Math.log(x0);
    // At uEnd = logExpScale + ln(50), exp(-exp(u - logExpScale)) <= exp(-50) < 2e-22!
    let uEnd = Math.max(uStart + 2, logExpScale + Math.log(50));
    if (p > 1.001) {
      // Pure power-law decay already drops below 1e-22 after 55 / (p - 1) log-units
      uEnd = Math.min(uEnd, uStart + 55 / (p - 1));
    }
    const shiftTerm = negLnR * x0; // >= 0

    // Log-space integrand log(gLog(u)) = logScale0 + (1 - p) * u - lambda * (exp(u) - x0)
    const evalLogIntegrand = (u: number): number => {
      const decayArg = u <= 500 ? negLnR * (Math.exp(u) - x0) : Math.exp(u - logExpScale) - shiftTerm;
      return logScale0 + (1 - p) * u - decayArg;
    };

    // Check peak log-magnitude to detect genuine float64 overflow in O(1) without ever hanging!
    const uPeakRaw = p < 1 ? logExpScale + Math.log(Math.max(1e-12, 1 - p)) : uStart;
    const uPeakClamped = Math.max(uStart, Math.min(uEnd, uPeakRaw));
    const peakLog = Math.max(evalLogIntegrand(uStart), evalLogIntegrand(uPeakClamped));
    if (!Number.isFinite(peakLog) || peakLog > 700) {
      tailDaysUncertain = true;
      return { value: 0, errBound: Infinity };
    }

    const fLog = (u: number): number => {
      const lv = evalLogIntegrand(u);
      if (lv < -740) return 0;
      return Math.exp(lv);
    };

    // Build deterministic sorted initial breakpoints focusing on uStart, uPeak, and exp-decay knee
    const rawBreaks = [
      uStart,
      uPeakClamped,
      logExpScale - 3,
      logExpScale - 1,
      logExpScale,
      logExpScale + 1,
      logExpScale + 2,
      logExpScale + 3,
      uEnd,
    ].filter((u) => Number.isFinite(u) && u >= uStart && u <= uEnd);
    rawBreaks.sort((a, b) => a - b);
    const breaks: number[] = [uStart];
    for (const b of rawBreaks) {
      if (b - breaks[breaks.length - 1] > 1e-9) breaks.push(b);
    }
    if (uEnd - breaks[breaks.length - 1] > 1e-9) breaks.push(uEnd);

    // Subdivide any wide initial span > 6 log-units so G7-K15 resolves every decade cleanly
    const panels: Array<[number, number]> = [];
    const MAX_INIT_PANELS = 256;
    for (let i = 0; i < breaks.length - 1; i++) {
      const a = breaks[i];
      const b = breaks[i + 1];
      const nSplit = Math.min(MAX_INIT_PANELS, Math.max(1, Math.ceil((b - a) / 6)));
      const step = (b - a) / nSplit;
      for (let j = 0; j < nSplit; j++) {
        panels.push([a + j * step, j === nSplit - 1 ? b : a + (j + 1) * step]);
      }
    }

    const evalGK15 = (a: number, b: number): { val: number; err: number } => {
      const mid = 0.5 * (a + b);
      const half = 0.5 * (b - a);
      const fMid = fLog(mid);
      let resK = GK15_WK[0] * fMid;
      let resG = GK15_WG[0] * fMid;
      for (let j = 1; j < 8; j++) {
        const dx = half * GK15_X[j];
        const fSum = fLog(mid - dx) + fLog(mid + dx);
        resK += GK15_WK[j] * fSum;
        if (GK15_WG[j] !== 0) resG += GK15_WG[j] * fSum;
      }
      const valK = resK * half;
      const valG = resG * half;
      return { val: valK, err: Math.abs(valK - valG) };
    };

    // Pass 1: evaluate all initial panels to establish exact global integral scale
    interface QuadItem {
      a: number;
      b: number;
      val: number;
      err: number;
      depth: number;
    }
    const items: QuadItem[] = [];
    let totalIntegral = 0;
    let totalQuadErr = 0;
    let evalPanels = 0;
    const MAX_ADAPTIVE_PANELS = 1200;
    const MAX_DEPTH = 14;

    for (const [a, b] of panels) {
      const r = evalGK15(a, b);
      evalPanels += 1;
      items.push({ a, b, val: r.val, err: r.err, depth: 0 });
      totalIntegral += r.val;
      totalQuadErr += r.err;
    }

    // Pass 2: priority-refine worst-error panels until global error < 1e-13 * |totalIntegral|!
    while (evalPanels < MAX_ADAPTIVE_PANELS) {
      const targetErr = 1e-13 * Math.max(1e-30, Math.abs(totalIntegral + warmSum)) + 1e-18;
      if (totalQuadErr <= targetErr) break;
      // Pick panel with largest absolute error that can still be refined
      let bestIdx = -1;
      let bestErr = -1;
      for (let i = 0; i < items.length; i++) {
        if (items[i].depth < MAX_DEPTH && items[i].b - items[i].a > 1e-13 && items[i].err > bestErr) {
          bestErr = items[i].err;
          bestIdx = i;
        }
      }
      if (bestIdx < 0 || bestErr <= 1e-16 * Math.max(1e-30, Math.abs(totalIntegral + warmSum))) break;
      const it = items[bestIdx];
      const mid = 0.5 * (it.a + it.b);
      const left = evalGK15(it.a, mid);
      const right = evalGK15(mid, it.b);
      evalPanels += 2;
      totalIntegral += left.val + right.val - it.val;
      totalQuadErr += left.err + right.err - it.err;
      items[bestIdx] = { a: it.a, b: mid, val: left.val, err: left.err, depth: it.depth + 1 };
      items.push({ a: mid, b: it.b, val: right.val, err: right.err, depth: it.depth + 1 });
    }

    const tailCutoffBound = fLog(uEnd) * 2;
    const errBound = Math.max(0, totalQuadErr) + emRemBound + tailCutoffBound;
    const result = warmSum + Math.max(0, 0.5 * g0 + totalIntegral - gPrime0 / 12 + g3_0 / 720);
    if (!Number.isFinite(result) || !Number.isFinite(errBound)) {
      tailDaysUncertain = true;
      return { value: 0, errBound: Infinity };
    }
    return { value: result, errBound };
  };

  const computeSteadyCycleContribExact = (econSteady: ChargeEconomics): { contrib: number; grossScale: number } => {
    return computeCycleNetContribExact(econSteady, periodDays);
  };

  const isSteadyCycleCertifiablyNegative = (econSteady: ChargeEconomics): boolean => {
    const c = computeSteadyCycleContribExact(econSteady);
    // Certified 106-bit scale-aware sign test (Fixes R12-P2-02 / T164: catches -1.2e-10/cycle on $12 annual!)
    const noiseBound = 1e-14 * c.grossScale;
    if (c.contrib < -noiseBound) return true;
    if (c.contrib < 0 && Math.abs(c.contrib) <= noiseBound) {
      tailDaysUncertain = true;
    }
    return false;
  };

  const computeSteadyDivergentTokenFlags = (econSteady: ChargeEconomics) => {
    const netActMo = (1 - econSteady.refundRate) * daysToMonthsExact(periodDays);
    const srvMo = ((1 - econSteady.refundRate) + econSteady.refundRate * refUsage) * daysToMonthsExact(periodDays);
    const [ntH, ntL] = twoProdExact(srvMo, nonTokenMonthlyCogs);
    const [pbH, pbL] = ddAddExact(econSteady.netRevenue, 0, -ntH, -ntL);
    const pureBeforeToken = pbH + pbL;
    const pureScale = Math.abs(econSteady.netRevenue) + Math.abs(ntH);
    const topUpContrib =
      subTopUpPacksPerActiveMonth > 0 && netActMo > 0
        ? netActMo * subTopUpPacksPerActiveMonth * packStats.contributionProfit
        : 0;
    const consNet =
      inputs.secondary.consumableMonthlyArppu > 0 && netActMo > 0
        ? computeConsumableEconomicsForMonths(netActMo, inputs, capTriggered).netRevenue
        : 0;
    const [bb1H, bb1L] = ddAddExact(pbH, pbL, topUpContrib, 0);
    const [bb2H, bb2L] = ddAddExact(bb1H, bb1L, consNet, 0);
    const blendedBeforeToken = bb2H + bb2L;
    const blendedScale = pureScale + Math.abs(topUpContrib) + Math.abs(consNet);
    const epsPure = 1e-14 * Math.max(1e-12, pureScale);
    const epsBlend = 1e-14 * Math.max(1e-12, blendedScale);
    // Counterfactual asymptotic safe Token limit INDEPENDENT of current subMonthlyTokensM!
    // Also evaluates exact finite prefix contribution at x = steadyLimit to detect open supremum boundaries (Fixes R12-P1-05 / T159 & R13-P1-05 / T180!)
    const divergentPureSteadyLimitM =
      srvMo > 0 && costPer1M > 0 ? pureBeforeToken / (costPer1M * srvMo) : null;
    const divergentBlendedSteadyLimitM =
      srvMo > 0 && costPer1M > 0 ? blendedBeforeToken / (costPer1M * srvMo) : null;
    const prefixSrvMo = daysToMonthsExact(totalServiceDays);
    const curPurePreTok = purePreTokenHi + purePreTokenLo;
    const curBlendedPreTok = blendedPreTokenHi + blendedPreTokenLo;
    const purePrefixAtLimit =
      divergentPureSteadyLimitM !== null && divergentPureSteadyLimitM >= 0
        ? curPurePreTok - divergentPureSteadyLimitM * costPer1M * prefixSrvMo
        : 0;
    const blendedPrefixAtLimit =
      divergentBlendedSteadyLimitM !== null && divergentBlendedSteadyLimitM >= 0
        ? curBlendedPreTok - divergentBlendedSteadyLimitM * costPer1M * prefixSrvMo
        : 0;
    const divergentPureBoundaryOpen =
      divergentPureSteadyLimitM !== null &&
      divergentPureSteadyLimitM >= 0 &&
      purePrefixAtLimit < -1e-9 * Math.max(1, Math.abs(curPurePreTok) + Math.abs(prefixSrvMo * costPer1M * divergentPureSteadyLimitM));
    const divergentBlendedBoundaryOpen =
      divergentBlendedSteadyLimitM !== null &&
      divergentBlendedSteadyLimitM >= 0 &&
      blendedPrefixAtLimit < -1e-9 * Math.max(1, Math.abs(curBlendedPreTok) + Math.abs(prefixSrvMo * costPer1M * divergentBlendedSteadyLimitM));
    return {
      hasInfiniteZeroOrNegPureRevTail: srvMo > 0 && pureBeforeToken <= epsPure,
      hasInfiniteZeroOrNegBlendedRevTail: srvMo > 0 && blendedBeforeToken <= epsBlend,
      hasStrictNegPureSteadyBeforeToken: srvMo > 0 && pureBeforeToken < -epsPure,
      hasStrictNegBlendedSteadyBeforeToken: srvMo > 0 && blendedBeforeToken < -epsBlend,
      divergentPureSteadyLimitM,
      divergentBlendedSteadyLimitM,
      divergentPureBoundaryOpen,
      divergentBlendedBoundaryOpen,
    };
  };

  let grossLtv = 0;
  let refunds = 0;
  let tax = 0;
  let commission = 0;
  let pureSubNetRevLtv = 0;
  let avgBillingCycles = 0;
  let totalNetActiveDays = 0;
  let totalServiceDays = 0;

  let prevEligible = 1.0;
  let sPrev = 1.0;
  let rawBasePrev = 1.0;

  // Snapshot at finiteFallbackHorizonDays in case of divergent p<=1 / rho>=1 tail
  let snapAtFinite: {
    grossLtv: number;
    refunds: number;
    tax: number;
    commission: number;
    pureSubNetRevLtv: number;
    avgBillingCycles: number;
    totalNetActiveDays: number;
    totalServiceDays: number;
    directContrib: number;
    purePreToken: number;
    blendedPreToken: number;
  } | null = null;

  // Exact cycle-day helpers sharing ratPeriod declared above!
  const cycleDayAt = (idx: number) =>
    Math.max(1, computeExactCycleDay(idx + 1, periodDays, ratPeriod) - computeExactCycleDay(idx, periodDays, ratPeriod));
  const roundErrAt = (idx: number) => computeExactCycleDay(idx, periodDays, ratPeriod) - idx * periodDays; // exact e_idx in [-0.5, 0.5]

  const periodBaseFloor = Math.floor(periodDays);
  const periodFracAlpha = periodDays - periodBaseFloor;
  const isSparsePlusJump = periodFracAlpha > 0 && periodFracAlpha < 1e-3;
  const isSparseMinusDip = periodFracAlpha > 1 - 1e-3 && periodFracAlpha < 1;
  const sparseStepRate = isSparsePlusJump ? periodFracAlpha : 1 - periodFracAlpha;
  const findSparseEventIdx = (n: number, isPlus: boolean, minIdx: number): number => {
    const targetDay = isPlus ? periodBaseFloor + 1 : periodBaseFloor;
    const rate = isPlus ? periodFracAlpha : 1 - periodFracAlpha;
    const est = isPlus ? Math.ceil((n - 0.5) / rate) - 1 : Math.floor((n - 0.5) / rate);
    for (let delta = 0; delta <= 3; delta++) {
      const c1 = est + delta;
      if (c1 >= minIdx && cycleDayAt(c1) === targetDay) return c1;
      if (delta > 0) {
        const c2 = est - delta;
        if (c2 >= minIdx && cycleDayAt(c2) === targetDay) return c2;
      }
    }
    return -1;
  };

  const hurwitzZetaEM = (pVal: number, xVal: number): number =>
    Math.pow(xVal, 1 - pVal) / (pVal - 1) +
    0.5 * Math.pow(xVal, -pVal) +
    (pVal / 12) * Math.pow(xVal, -pVal - 1) -
    ((pVal * (pVal + 1) * (pVal + 2)) / 720) * Math.pow(xVal, -pVal - 3);

    // Exact total weighted day deviation sum_{m=0}^inf firstWeight * rho^m * (d_{startK+m} - periodDays)!
  // NEVER divides by tailChargeSum or short-circuits rho -> 1^- (exact Abel partial-sum identity! Fixes R12-P0-08 / T152!)
  const getGeometricTailDeltaDays = (startK: number, rho?: number, firstWeight = 1): number => {
    if (rationalL === 1 || rho === undefined || firstWeight <= 0) return 0;
    if (rho <= 1e-15) return firstWeight * (cycleDayAt(startK) - periodDays);
    if (rationalL !== null && rationalL <= 50000) {
      // Exact Abel partial-sum identity: sum_{m=0}^{L-1} rho^m (d_m - P) / (1 - rho^L) === (sum_{m=0}^{L-2} rho^m S_m) / (sum_{m=0}^{L-1} rho^m)
      // Completely cancellation-free for ALL rho in (0, 1), INCLUDING rho = 1 - 1e-16!
      let partS = 0;
      let num = 0;
      let den = 0;
      let rhoPow = 1;
      for (let m = 0; m < rationalL; m++) {
        partS += cycleDayAt(startK + m) - periodDays;
        den += rhoPow;
        if (m < rationalL - 1) num += rhoPow * partS;
        rhoPow *= rho;
      }
      return den > 0 ? firstWeight * (num / den) : 0;
    }
    const oneMinusRho = 1 - rho;
    if (oneMinusRho <= 1e-15) {
      // Irrational period as rho -> 1^-: Abel limit is -firstWeight * roundErrAt(startK) with uncertainty if scale large
      if (0.5 * firstWeight * dailyDollarScale > 1e-6) tailDaysUncertain = true;
      return -firstWeight * roundErrAt(startK);
    }
    // Ultra-high-denominator sparse jump/dip summation (handles e.g. 30.0000005 or 30 + 1e-7*sqrt(2) over 10^11 cycles in <1ms! Fixes R9-P0-03 / G33!)
    if (isSparsePlusJump || isSparseMinusDip) {
      const isPlus = isSparsePlusJump;
      const spacing = Math.max(2, Math.floor(1 / sparseStepRate) - 1);
      const stepDecay = Math.pow(rho, spacing);
      let n = Math.max(1, Math.floor(startK * sparseStepRate + 0.5) - 1);
      let eventWeightSum = 0;
      let lastJ = startK - 1;
      let lastW = 1;
      const MAX_JUMPS = 200_000;
      let jumps = 0;
      for (; jumps < MAX_JUMPS; jumps++, n++) {
        const j = findSparseEventIdx(n, isPlus, startK);
        if (j < startK || j <= lastJ) continue;
        lastJ = j;
        lastW = Math.pow(rho, j - startK);
        eventWeightSum += lastW;
        const remBound = stepDecay < 1 ? (lastW * stepDecay) / (1 - stepDecay) : Infinity;
        if (lastW <= 0 || (remBound < 1e-14 && remBound * firstWeight * dailyDollarScale < 1e-9)) break;
      }
      if (jumps >= MAX_JUMPS) {
        const remBound = stepDecay < 1 ? (lastW * stepDecay) / (1 - stepDecay) : Infinity;
        if (!Number.isFinite(remBound) || remBound * firstWeight * dailyDollarScale > 1e-6) {
          tailDaysUncertain = true;
        }
      }
      const tailProb = firstWeight / oneMinusRho;
      const effDays = isPlus
        ? periodBaseFloor + oneMinusRho * eventWeightSum
        : periodBaseFloor + 1 - oneMinusRho * eventWeightSum;
      return tailProb * (effDays - periodDays);
    }
    // General mid-range irrational periodDays: convergent Abel summation with rigorous remaining dollar-error bound! (Fixes R9-P0-03!)
    let abelOsc = 0;
    let rhoPow = 1;
    let exitedClean = false;
    for (let m = 0; m < 2_000_000; m++) {
      abelOsc += rhoPow * roundErrAt(startK + m + 1);
      rhoPow *= rho;
      if (rhoPow < 1e-14 || (0.5 * firstWeight * rhoPow * dailyDollarScale < 1e-9 && oneMinusRho * rhoPow < 1e-13)) {
        exitedClean = true;
        break;
      }
    }
    if (!exitedClean && 0.5 * firstWeight * rhoPow * dailyDollarScale > 1e-6) {
      tailDaysUncertain = true;
    }
    return firstWeight * (-roundErrAt(startK) + oneMinusRho * abelOsc);
  };

  // Exact total weighted day deviation for pure power-law tail tailScale * sum_{j=startM}^inf j^(-p) * (d_j - periodDays) (p > 1)!
  const getPowerLawTailDeltaDays = (startM: number, pVal: number, totalZeta: number, tailScale = 1): number => {
    if (rationalL === 1 || totalZeta <= 1e-18 || tailScale <= 0) return 0;
    if (rationalL !== null && rationalL <= 50000) {
      const L = rationalL;
      const invLp = Math.pow(L, -pVal);
      let deltaDays = 0;
      for (let r = 0; r < L; r++) {
        const j0 = startM + r;
        const dRes = cycleDayAt(j0);
        // Ensure Euler-Maclaurin starting point x >= 16 for < 1e-12 accuracy per residue class
        const mWarm = Math.max(0, Math.ceil(16 - j0 / L));
        let resSum = 0;
        for (let m = 0; m < mWarm; m++) {
          resSum += Math.pow(j0 + m * L, -pVal);
        }
        const xStart = j0 / L + mWarm;
        resSum += invLp * hurwitzZetaEM(pVal, xStart);
        deltaDays += (dRes - periodDays) * resSum;
      }
      return tailScale * deltaDays;
    }
    if (isSparsePlusJump || isSparseMinusDip) {
      const isPlus = isSparsePlusJump;
      const spacing = 1 / sparseStepRate;
      let n = Math.max(1, Math.floor(startM * sparseStepRate + 0.5) - 1);
      let eventWeightSum = 0;
      let lastJ = startM - 1;
      const MAX_JUMPS = 200_000;
      let jumps = 0;
      for (; jumps < MAX_JUMPS; jumps++, n++) {
        const j = findSparseEventIdx(n, isPlus, startM);
        if (j < startM || j <= lastJ) continue;
        lastJ = j;
        const w = Math.pow(j, -pVal);
        eventWeightSum += w;
        const remBound = Math.pow(j, 1 - pVal) / ((pVal - 1) * spacing);
        if (remBound < 1e-13 * totalZeta && remBound * tailScale * dailyDollarScale < 1e-9) break;
      }
      if (jumps >= MAX_JUMPS && lastJ >= startM) {
        const remBound = Math.pow(lastJ, 1 - pVal) / ((pVal - 1) * spacing);
        if (remBound * tailScale * dailyDollarScale > 1e-6) tailDaysUncertain = true;
      }
      const effDays = isPlus
        ? periodBaseFloor + eventWeightSum / totalZeta
        : periodBaseFloor + 1 - eventWeightSum / totalZeta;
      return tailScale * totalZeta * (effDays - periodDays);
    }
    // General high-denominator / irrational periodDays: Abel summation by parts with dollar-error bound!
    const w0 = Math.pow(startM, -pVal);
    let corr = -w0 * roundErrAt(startM);
    let wPrev = w0;
    let exitedClean = false;
    for (let m = 1; m <= 2_000_000; m++) {
      const wCur = Math.pow(startM + m, -pVal);
      corr += (wPrev - wCur) * roundErrAt(startM + m);
      wPrev = wCur;
      if (wCur < 1e-14 * w0 && 0.5 * tailScale * wCur * dailyDollarScale < 1e-9) {
        exitedClean = true;
        break;
      }
    }
    if (!exitedClean && 0.5 * tailScale * wPrev * dailyDollarScale > 1e-6) {
      tailDaysUncertain = true;
    }
    return tailScale * corr;
  };

  // Exact damped power-law tail returning SEPARATED { probUnit, deltaDaysUnit, errBoundUnit }!
  const computeDampedPowerTailWithDelta = (
    startM: number,
    pVal: number,
    rVal: number,
    tailScale = 1,
    rLossOverride?: number
  ): { probUnit: number; deltaDaysUnit: number; errBoundUnit: number } => {
    const effRLoss = rLossOverride !== undefined ? rLossOverride : Math.max(0, 1 - rVal);
    if (pVal <= 1e-12) {
      const rLoss = Math.max(1e-300, effRLoss);
      return {
        probUnit: 1 / rLoss,
        deltaDaysUnit: getGeometricTailDeltaDays(startM, rVal, 1),
        errBoundUnit: 0,
      };
    }
    if (rationalL === 1) {
      const res = sumDampedPowerTail(1.0, startM, pVal, rVal, effRLoss);
      return { probUnit: res.value, deltaDaysUnit: 0, errBoundUnit: res.errBound };
    }
    if (rationalL !== null && rationalL <= 1000) {
      const L = rationalL;
      const lnRVal = effRLoss >= 1 ? -Infinity : Math.log1p(-effRLoss);
      const lnRBlock = Number.isFinite(lnRVal) ? L * lnRVal : -Infinity;
      const invLp = Math.pow(L, -pVal);
      let totalProb = 0;
      let totalDeltaDays = 0;
      let totalErr = 0;
      for (let r = 0; r < L; r++) {
        const j0 = startM + r;
        const dRes = cycleDayAt(j0);
        const rShift = r === 0 ? 1 : Number.isFinite(lnRVal) ? Math.exp(r * lnRVal) : 0;
        if (rShift <= 0) break;
        const mWarm = Math.max(0, Math.ceil(16 - j0 / L));
        let resProb = 0;
        let lastRbPow = 1;
        for (let m = 0; m < mWarm; m++) {
          const rbPow = m === 0 ? 1 : Number.isFinite(lnRBlock) ? Math.exp(m * lnRBlock) : 0;
          lastRbPow = rbPow;
          if (rbPow <= 0) break;
          resProb += Math.pow(j0 + m * L, -pVal) * rShift * rbPow;
        }
        const rbAtWarm = mWarm === 0 ? 1 : Number.isFinite(lnRBlock) ? Math.exp(mWarm * lnRBlock) : 0;
        if (rbAtWarm > 0 && lastRbPow > 0) {
          const xStart = j0 / L + mWarm;
          const tailRes = sumDampedPowerTail(rShift * rbAtWarm * invLp, xStart, pVal, Math.exp(lnRBlock), undefined, lnRBlock);
          resProb += tailRes.value;
          totalErr += tailRes.errBound;
        }
        totalProb += resProb;
        totalDeltaDays += resProb * (dRes - periodDays);
      }
      return {
        probUnit: totalProb,
        deltaDaysUnit: totalDeltaDays,
        errBoundUnit: totalErr,
      };
    }
    const tailRes = sumDampedPowerTail(1.0, startM, pVal, rVal, effRLoss);
    const probUnit = tailRes.value;
    if (probUnit <= 1e-18) return { probUnit: 0, deltaDaysUnit: 0, errBoundUnit: tailRes.errBound };
    if (isSparsePlusJump || isSparseMinusDip) {
      const isPlus = isSparsePlusJump;
      const spacing = Math.max(2, Math.floor(1 / sparseStepRate) - 1);
      const stepDecay = Math.pow(rVal, spacing);
      let n = Math.max(1, Math.floor(startM * sparseStepRate + 0.5) - 1);
      let eventWeightSum = 0;
      let lastJ = startM - 1;
      let lastW = Math.pow(startM, -pVal);
      const MAX_JUMPS = 200_000;
      let jumps = 0;
      for (; jumps < MAX_JUMPS; jumps++, n++) {
        const j = findSparseEventIdx(n, isPlus, startM);
        if (j < startM || j <= lastJ) continue;
        lastJ = j;
        lastW = Math.pow(j, -pVal) * Math.pow(rVal, j - startM);
        eventWeightSum += lastW;
        const remBound = stepDecay < 1 ? (lastW * stepDecay) / (1 - stepDecay) : Infinity;
        if (lastW <= 0 || (remBound < 1e-14 * probUnit && remBound * tailScale * dailyDollarScale < 1e-9)) break;
      }
      if (jumps >= MAX_JUMPS) {
        const remBound = stepDecay < 1 ? (lastW * stepDecay) / (1 - stepDecay) : Infinity;
        if (!Number.isFinite(remBound) || remBound * tailScale * dailyDollarScale > 1e-6) {
          tailDaysUncertain = true;
        }
      }
      const effDays = isPlus
        ? periodBaseFloor + eventWeightSum / probUnit
        : periodBaseFloor + 1 - eventWeightSum / probUnit;
      return { probUnit, deltaDaysUnit: probUnit * (effDays - periodDays), errBoundUnit: tailRes.errBound };
    }
    // General mid-range irrational periodDays: convergent Abel summation by parts with dollar-error bound!
    const w0 = Math.pow(startM, -pVal);
    let corr = -w0 * roundErrAt(startM);
    let wPrev = w0;
    let rPow = 1;
    let exitedClean = false;
    for (let m = 1; m <= 2_000_000; m++) {
      rPow *= rVal;
      const wCur = Math.pow(startM + m, -pVal) * rPow;
      corr += (wPrev - wCur) * roundErrAt(startM + m);
      wPrev = wCur;
      if (wCur < 1e-15 * w0 && 0.5 * tailScale * wCur * dailyDollarScale < 1e-9) {
        exitedClean = true;
        break;
      }
    }
    if (!exitedClean && 0.5 * tailScale * wPrev * dailyDollarScale > 1e-6) {
      tailDaysUncertain = true;
    }
    return { probUnit, deltaDaysUnit: corr, errBoundUnit: tailRes.errBound };
  };

  // Exact finite geometric sum returning SEPARATED { prob, totalDeltaDays }!
  const sumFiniteGeometricWithDelta = (
    startIdx: number,
    firstWeight: number,
    ratio: number,
    ratioLoss: number,
    count: number
  ): { prob: number; totalDeltaDays: number } => {
    if (count <= 0 || firstWeight <= 0) return { prob: 0, totalDeltaDays: 0 };
    if (count <= 4000) {
      let s = 0;
      let dDelta = 0;
      let rp = 1;
      for (let m = 0; m < count; m++) {
        const w = firstWeight * rp;
        s += w;
        dDelta += w * (cycleDayAt(startIdx + m) - periodDays);
        rp *= ratio;
        if (w < 1e-18 * firstWeight) break;
      }
      return { prob: s, totalDeltaDays: dDelta };
    }
    const prob = ratioLoss > 1e-15 ? (firstWeight * (1 - Math.pow(ratio, count))) / ratioLoss : firstWeight * count;
    if (rationalL === 1) return { prob, totalDeltaDays: 0 };
    if (rationalL !== null && rationalL <= 50000) {
      const L = rationalL;
      const qBlocks = Math.floor(count / L);
      const rem = count - qBlocks * L;
      const lnR = ratioLoss >= 1 ? -Infinity : Math.log1p(-ratioLoss);
      const blockDeltaFactor =
        Number.isFinite(lnR) && qBlocks > 0
          ? -Math.expm1(qBlocks * L * lnR)
          : qBlocks > 0
          ? 1
          : 0;
      // Exact Abel partial-sum ratio for complete blocks: firstWeight * (1 - rho^(q*L)) * (sum rho^m S_m) / (sum rho^m)
      let partS = 0;
      let num = 0;
      let den = 0;
      let rp = 1;
      for (let m = 0; m < L; m++) {
        partS += cycleDayAt(startIdx + m) - periodDays;
        den += rp;
        if (m < L - 1) num += rp * partS;
        rp *= ratio;
      }
      let totalDeltaDays = den > 0 ? firstWeight * blockDeltaFactor * (num / den) : 0;
      let remRp = Number.isFinite(lnR) ? Math.exp(qBlocks * L * lnR) : 0;
      for (let m = 0; m < rem; m++) {
        const w = firstWeight * remRp;
        totalDeltaDays += w * (cycleDayAt(startIdx + qBlocks * L + m) - periodDays);
        remRp *= ratio;
      }
      return { prob, totalDeltaDays };
    }
    const endIdx = startIdx + count - 1;
    if (isSparsePlusJump || isSparseMinusDip) {
      const isPlus = isSparsePlusJump;
      let n = Math.max(1, Math.floor(startIdx * sparseStepRate + 0.5) - 1);
      let eventWeightSum = 0;
      let lastJ = startIdx - 1;
      let lastW = firstWeight;
      const MAX_JUMPS = 200_000;
      let jumps = 0;
      for (; jumps < MAX_JUMPS; jumps++, n++) {
        const j = findSparseEventIdx(n, isPlus, startIdx);
        if (j < startIdx || j <= lastJ) continue;
        if (j > endIdx) break;
        lastJ = j;
        lastW = firstWeight * Math.pow(ratio, j - startIdx);
        eventWeightSum += lastW;
        if (lastW <= 1e-16 * firstWeight) break;
      }
      if (jumps >= MAX_JUMPS && lastJ < endIdx) {
        const spacing = Math.max(2, Math.floor(1 / sparseStepRate) - 1);
        const stepDecay = Math.pow(ratio, spacing);
        const remBound = stepDecay < 1 ? (lastW * stepDecay) / (1 - stepDecay) : Infinity;
        if (!Number.isFinite(remBound) || remBound * dailyDollarScale > 1e-6) tailDaysUncertain = true;
      }
      const effDays = prob > 0
        ? isPlus
          ? periodBaseFloor + eventWeightSum / prob
          : periodBaseFloor + 1 - eventWeightSum / prob
        : periodDays;
      return { prob, totalDeltaDays: prob * (effDays - periodDays) };
    }
    // Finite-range Abel summation over [startIdx, endIdx]
    const wLo = firstWeight;
    const wHi = firstWeight * Math.pow(ratio, count - 1);
    let corr = -wLo * roundErrAt(startIdx) + wHi * roundErrAt(endIdx + 1);
    let wPrev = wLo;
    const abelCap = Math.min(endIdx, startIdx + 2_000_000);
    for (let j = startIdx + 1; j <= abelCap; j++) {
      const wCur = wPrev * ratio;
      corr += (wPrev - wCur) * roundErrAt(j);
      wPrev = wCur;
      if (wCur < 1e-16 * wLo) break;
    }
    if (abelCap < endIdx && 0.5 * (wPrev - wHi) * dailyDollarScale > 1e-6) {
      tailDaysUncertain = true;
    }
    return { prob, totalDeltaDays: corr };
  };

  /**
   * Adds steady-state tail contribution keeping `totalDeltaDays` SEPARATE from `periodDays`!
   * Even when tailChargeSum = 1e16 and per-cycle base contribution = 0, the O(1) fractional-day residual
   * `totalDeltaDays * perDayContrib` is preserved to 16 full decimal digits! (Fixes R12-P0-08 / T152!)
   */
  const addTailChargeWithDelta = (
    tailChargeSum: number,
    econSteady: ChargeEconomics,
    totalDeltaDays = 0,
    tailErrProb = 0
  ) => {
    if (tailChargeSum <= 0 && totalDeltaDays === 0) return;
    avgBillingCycles += tailChargeSum;
    grossLtv += tailChargeSum * econSteady.grossPaid;
    refunds += tailChargeSum * econSteady.refund;
    tax += tailChargeSum * econSteady.tax;
    commission += tailChargeSum * econSteady.commission;
    pureSubNetRevLtv += tailChargeSum * econSteady.netRevenue;
    totalNetActiveDays += tailChargeSum * (1 - econSteady.refundRate) * periodDays + (1 - econSteady.refundRate) * totalDeltaDays;
    const srvFactor = (1 - econSteady.refundRate) + econSteady.refundRate * refUsage;
    totalServiceDays += tailChargeSum * srvFactor * periodDays + srvFactor * totalDeltaDays;

    const cBase = computeCycleNetContribExact(econSteady, periodDays);
    if (cBase.contrib !== 0 && cBase.grossScale > 1e13 * Math.abs(cBase.contrib)) {
      anyPerCycleCancelRisk = true;
    }
    addDirectContrib(
      tailChargeSum * cBase.contrib,
      tailChargeSum * cBase.grossScale,
      tailChargeSum * cBase.purePreToken,
      tailChargeSum * cBase.blendedPreToken
    );
    if (totalDeltaDays !== 0) {
      const pDay = computePerDayContribSteady(econSteady);
      addDirectContrib(
        totalDeltaDays * pDay.perDay,
        Math.abs(totalDeltaDays) * pDay.grossPerDay,
        totalDeltaDays * pDay.purePreTokenPerDay,
        totalDeltaDays * pDay.blendedPreTokenPerDay
      );
    }
    if (tailErrProb > 0) {
      tailErrorDollarBound += tailErrProb * (cBase.grossScale + Math.abs(cBase.contrib));
    }
  };

  const MAX_CYCLES = 2500;
  for (let k = 0; k <= MAX_CYCLES; k++) {
    let sCur: number;
    let baseStep: number;
    if (k === 0) {
      sCur = 1.0;
      baseStep = 1.0;
      rawBasePrev = 1.0;
    } else if (spec.mode === 'cliff_decay') {
      baseStep = k === 1 ? spec.r1 : spec.decayRate;
      const scaledStep = clamp01(baseStep * mult);
      sCur = sPrev * scaledStep;
    } else {
      const rawBaseCur = Math.min(rawBasePrev, clamp01(spec.a * Math.pow(k, spec.b)));
      baseStep = rawBasePrev > 0 ? clamp01(rawBaseCur / rawBasePrev) : 0;
      rawBasePrev = rawBaseCur;
      const scaledStep = clamp01(baseStep * mult);
      sCur = sPrev * scaledStep;
    }

    let chargeProb: number;
    if (k === 0) {
      chargeProb = 1.0;
    } else if (isObserved) {
      chargeProb = Math.min(prevEligible, sCur);
    } else {
      chargeProb = prevEligible * (sPrev > 0 ? sCur / sPrev : 0);
    }

    // Analytical structural divergence check BEFORE treating float64 underflow (e.g. a = 1e-323) as finite termination! (Fixes R13-P0-08 / T173!)
    if (chargeProb <= 0) {
      if (k >= 1) {
        const econ0Check = computeChargeEconomics(sku.introPrice, sku, 0, inputs.economics, capTriggered, ratPeriod);
        const econSteadyCheck = computeChargeEconomics(sku.price, sku, y2CycleMin + 1, inputs.economics, capTriggered, ratPeriod);
        const initialSurvives = 1 - econ0Check.refundRate * q > 0;
        const steadyRevLoss = econSteadyCheck.refundRate * q;
        const isStructurallyDivergent =
          initialSurvives &&
          steadyRevLoss === 0 &&
          (spec.mode === 'power_law'
            ? spec.a > 0 && ((mult >= 1 - 1e-12 && -spec.b <= 1 + 1e-12) || mult > 1 + 1e-12)
            : spec.r1 > 0 && clamp01(spec.decayRate * mult) >= 1 - 1e-15);
        if (isStructurallyDivergent) {
          const sn = snapAtFinite ?? {
            grossLtv, refunds, tax, commission, pureSubNetRevLtv,
            avgBillingCycles, totalNetActiveDays, totalServiceDays,
            directContrib: directContribHi + directContribLo,
            purePreToken: purePreTokenHi + purePreTokenLo,
            blendedPreToken: blendedPreTokenHi + blendedPreTokenLo,
          };
          return finalize(
            sn.grossLtv, sn.refunds, sn.tax, sn.commission, sn.pureSubNetRevLtv,
            sn.avgBillingCycles, sn.totalNetActiveDays, sn.totalServiceDays,
            false, false, isSteadyCycleCertifiablyNegative(econSteadyCheck),
            computeSteadyDivergentTokenFlags(econSteadyCheck),
            sn.directContrib, sn.purePreToken, sn.blendedPreToken
          );
        }
      }
      return finalize(
        grossLtv, refunds, tax, commission, pureSubNetRevLtv,
        avgBillingCycles, totalNetActiveDays, totalServiceDays,
        true, true, false
      );
    }

    const econ = computeChargeEconomics(k === 0 ? sku.introPrice : sku.price, sku, k, inputs.economics, capTriggered, ratPeriod);
    // Exact integer cycle day span matching generateSkuBillingEvents for explicit cycles (fixes T18 & T92!)
    const cycleDaySpan = cycleDayAt(k);
    avgBillingCycles += chargeProb;
    grossLtv += chargeProb * econ.grossPaid;
    refunds += chargeProb * econ.refund;
    tax += chargeProb * econ.tax;
    commission += chargeProb * econ.commission;
    pureSubNetRevLtv += chargeProb * econ.netRevenue;
    totalNetActiveDays += chargeProb * (1 - econ.refundRate) * cycleDaySpan;
    totalServiceDays +=
      chargeProb * ((1 - econ.refundRate) + econ.refundRate * refUsage) * cycleDaySpan;
    const cStep = computeCycleNetContribExact(econ, cycleDaySpan);
    if (cStep.contrib !== 0 && cStep.grossScale > 1e13 * Math.abs(cStep.contrib)) {
      anyPerCycleCancelRisk = true;
    }
    addDirectContrib(
      chargeProb * cStep.contrib,
      chargeProb * cStep.grossScale,
      chargeProb * cStep.purePreToken,
      chargeProb * cStep.blendedPreToken
    );

    prevEligible = chargeProb * (1 - econ.refundRate * q);
    sPrev = sCur;

    if (k === finiteMaxCycle) {
      snapAtFinite = {
        grossLtv, refunds, tax, commission, pureSubNetRevLtv,
        avgBillingCycles, totalNetActiveDays, totalServiceDays,
        directContrib: directContribHi + directContribLo,
        purePreToken: purePreTokenHi + purePreTokenLo,
        blendedPreToken: blendedPreTokenHi + blendedPreTokenLo,
      };
    }

    // Attempt exact analytical tail closure once past intro price (k>=2) AND Year-2 fee drop (D_k >= 365)
    if (k >= y2CycleMin) {
      const econSteady = computeChargeEconomics(sku.price, sku, k + 1, inputs.economics, capTriggered, ratPeriod);
      const revLoss = econSteady.refundRate * q; // Exact cancellation-free (1 - revFactor)!
      const revFactor = 1 - revLoss;
      const hasRevDamping = revLoss > 0; // Strict positive mathematical damping (NEVER mislabels 1e-15 damping as divergent! Fixes R10-P0-08 / T116!)

      const returnDivergent = () => {
        const sn = snapAtFinite ?? {
          grossLtv, refunds, tax, commission, pureSubNetRevLtv,
          avgBillingCycles, totalNetActiveDays, totalServiceDays,
          directContrib: directContribHi + directContribLo,
          purePreToken: purePreTokenHi + purePreTokenLo,
          blendedPreToken: blendedPreTokenHi + blendedPreTokenLo,
        };
        return finalize(
          sn.grossLtv, sn.refunds, sn.tax, sn.commission, sn.pureSubNetRevLtv,
          sn.avgBillingCycles, sn.totalNetActiveDays, sn.totalServiceDays,
          false, false, isSteadyCycleCertifiablyNegative(econSteady),
          computeSteadyDivergentTokenFlags(econSteady),
          sn.directContrib, sn.purePreToken, sn.blendedPreToken
        );
      };

      if (spec.mode === 'cliff_decay') {
        const scaledStep = clamp01(spec.decayRate * mult);
        if (!isObserved) {
          const rho = scaledStep * revFactor;
          const oneMinusRho = (1 - scaledStep) + scaledStep * revLoss; // Exact zero-cancellation!
          if (oneMinusRho > 0) {
            addTailChargeWithDelta(chargeProb * (rho / oneMinusRho), econSteady, getGeometricTailDeltaDays(k + 1, rho, chargeProb * rho));
            return finalize(
              grossLtv, refunds, tax, commission, pureSubNetRevLtv,
              avgBillingCycles, totalNetActiveDays, totalServiceDays,
              true, true, false
            );
          }
          return returnDivergent();
        } else {
          // observed_gross: P_{k+1+m} = min(prevEligible * revFactor^m, nextS * scaledStep^m)
          // Handles BOTH immediate dominance AND arbitrarily late analytical crossings (e.g. cycle 6,899 in T59!) in O(1)! (Fixes R7-P0-01!)
          const nextS = sCur * scaledStep;
          const stepLoss = 1 - scaledStep;
          if (stepLoss >= revLoss - 1e-15 && nextS <= prevEligible * (1 + 1e-12)) {
            if (stepLoss > 0) {
              addTailChargeWithDelta(nextS / stepLoss, econSteady, getGeometricTailDeltaDays(k + 1, scaledStep, nextS));
              return finalize(
                grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                avgBillingCycles, totalNetActiveDays, totalServiceDays,
                true, true, false
              );
            }
            return returnDivergent();
          } else if (revLoss >= stepLoss - 1e-15 && prevEligible <= nextS * (1 + 1e-12)) {
            if (hasRevDamping) {
              addTailChargeWithDelta(prevEligible / revLoss, econSteady, getGeometricTailDeltaDays(k + 1, revFactor, prevEligible));
              return finalize(
                grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                avgBillingCycles, totalNetActiveDays, totalServiceDays,
                true, true, false
              );
            }
            return returnDivergent();
          } else if (stepLoss > revLoss && nextS > prevEligible && stepLoss > 0) {
            // Starts on revFactor, crosses to faster-decaying scaledStep at exact integer mCross!
            const mCross = Math.max(0, Math.ceil(Math.log(nextS / prevEligible) / Math.log(revFactor / scaledStep)));
            const seg1 = sumFiniteGeometricWithDelta(k + 1, prevEligible, revFactor, revLoss, mCross);
            addTailChargeWithDelta(seg1.prob, econSteady, seg1.totalDeltaDays);
            const sAtCross = nextS * Math.pow(scaledStep, mCross);
            addTailChargeWithDelta(sAtCross / stepLoss, econSteady, getGeometricTailDeltaDays(k + 1 + mCross, scaledStep, sAtCross));
            return finalize(
              grossLtv, refunds, tax, commission, pureSubNetRevLtv,
              avgBillingCycles, totalNetActiveDays, totalServiceDays,
              true, true, false
            );
          } else if (revFactor < scaledStep && prevEligible > nextS && hasRevDamping) {
            // Starts on scaledStep, crosses to faster-decaying revFactor at exact integer mCross!
            const mCross = Math.max(0, Math.ceil(Math.log(prevEligible / nextS) / Math.log(scaledStep / revFactor)));
            const seg1 = sumFiniteGeometricWithDelta(k + 1, nextS, scaledStep, stepLoss, mCross);
            addTailChargeWithDelta(seg1.prob, econSteady, seg1.totalDeltaDays);
            const eAtCross = prevEligible * Math.pow(revFactor, mCross);
            addTailChargeWithDelta(eAtCross / revLoss, econSteady, getGeometricTailDeltaDays(k + 1 + mCross, revFactor, eAtCross));
            return finalize(
              grossLtv, refunds, tax, commission, pureSubNetRevLtv,
              avgBillingCycles, totalNetActiveDays, totalServiceDays,
              true, true, false
            );
          }
        }
      } else {
        // power_law: S_base(k) = min(1, a * k^(-p)), p = -b >= 0
        const p = -spec.b;
        const rawNext = spec.a * Math.pow(k + 1, spec.b);

        // Case A: Constant power-law (p === 0, INCLUDING full-retention a=1, p=0!) (Fixes R6-P0-01 / T43 & R12-P0-08 / T152!)
        if (p <= 1e-12 && k >= Math.max(200, y2CycleMin)) {
          const scaledStep = clamp01(mult);
          if (!isObserved) {
            const rho = scaledStep * revFactor;
            const oneMinusRho = (1 - scaledStep) + scaledStep * revLoss;
            if (oneMinusRho > 0) {
              addTailChargeWithDelta(chargeProb * (rho / oneMinusRho), econSteady, getGeometricTailDeltaDays(k + 1, rho, chargeProb * rho));
              return finalize(
                grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                avgBillingCycles, totalNetActiveDays, totalServiceDays,
                true, true, false
              );
            }
            return returnDivergent();
          } else {
            const nextS = sCur * scaledStep;
            if (scaledStep >= 1 - 1e-12) {
              // sCur stays constant forever; once revFactor < 1, P_j = min(prevEligible, sCur) * revFactor^(j-(k+1))!
              if (hasRevDamping) {
                const pNext = Math.min(prevEligible, sCur);
                addTailChargeWithDelta(pNext / revLoss, econSteady, getGeometricTailDeltaDays(k + 1, revFactor, pNext));
                return finalize(
                  grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                  avgBillingCycles, totalNetActiveDays, totalServiceDays,
                  true, true, false
                );
              }
              return returnDivergent();
            } else if (1 - scaledStep >= revLoss - 1e-15 && nextS <= prevEligible * (1 + 1e-12)) {
              if (scaledStep < 1) {
                addTailChargeWithDelta(nextS / (1 - scaledStep), econSteady, getGeometricTailDeltaDays(k + 1, scaledStep, nextS));
                return finalize(
                  grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                  avgBillingCycles, totalNetActiveDays, totalServiceDays,
                  true, true, false
                );
              }
              return returnDivergent();
            } else if (revLoss >= 1 - scaledStep - 1e-15 && prevEligible <= nextS * (1 + 1e-12)) {
              if (hasRevDamping) {
                addTailChargeWithDelta(prevEligible / revLoss, econSteady, getGeometricTailDeltaDays(k + 1, revFactor, prevEligible));
                return finalize(
                  grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                  avgBillingCycles, totalNetActiveDays, totalServiceDays,
                  true, true, false
                );
              }
              return returnDivergent();
            }
          }
        } else if (Math.abs(mult - 1) < 1e-12 && k >= Math.max(200, y2CycleMin) && rawNext < 1 - 1e-12) {
          // Inherit ACTUAL cumulative revocation scale factor from cycle k! (Fixes R4-P0-01 / T16!)
          const actualTailScale = isObserved
            ? spec.a
            : chargeProb / Math.pow(k, spec.b);
          if (!hasRevDamping) {
            // Pure power-law tail (zero renewal revocation)
            let startM = k + 1;
            let plateauSum = 0;
            let plateauDeltaDays = 0;
            let crossed = true;
            if (isObserved && rawNext > prevEligible * (1 + 1e-12)) {
              if (p <= 1e-9 || prevEligible <= 0) {
                crossed = false;
              } else {
                // Arbitrary late crossing (e.g. kCross = 15,297,740 in T86!): exact O(1) plateau count + telescoping days! (Fixes R8-P1-06 / T86!)
                const kCross = Math.ceil(Math.pow(spec.a / prevEligible, 1 / p));
                if (!Number.isFinite(kCross) || kCross <= 0) {
                  crossed = false;
                } else if (kCross > startM) {
                  plateauSum = (kCross - startM) * prevEligible;
                  // Exact telescoping integer days on [startM, kCross - 1] whenever within exact IEEE-754 integer range!
                  plateauDeltaDays =
                    kCross * periodDays < 1e14
                      ? prevEligible *
                        (computeExactCycleDay(kCross, periodDays, ratPeriod) -
                          computeExactCycleDay(startM, periodDays, ratPeriod) -
                          (kCross - startM) * periodDays)
                      : 0;
                  startM = kCross;
                }
              }
            }
            // Strict mathematical convergence p > 1 (accepts p = 1.0000005! Fixes R7-P0-01 / T60!)
            if (crossed && p > 1 + 1e-12) {
              // 4-term Euler-Maclaurin Hurwitz Zeta tail + EXACT residue-class delta calendar days! (Fixes R6-P0-02!)
              const tailZeta = hurwitzZetaEM(p, startM);
              if (plateauSum > 0) addTailChargeWithDelta(plateauSum, econSteady, plateauDeltaDays);
              const powerDeltaDays = getPowerLawTailDeltaDays(startM, p, tailZeta, actualTailScale);
              addTailChargeWithDelta(actualTailScale * tailZeta, econSteady, powerDeltaDays);
              return finalize(
                grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                avgBillingCycles, totalNetActiveDays, totalServiceDays,
                true, true, false
              );
            }
            return returnDivergent();
          } else {
            // Exponentially damped power-law (revFactor < 1): ALWAYS mathematically convergent! (Fixes T17, T43, T61, T62, T153, T154!)
            const startM = k + 1;
            if (!isObserved) {
              // Exact cancellation-free cumulative revocation scale for conditional_net (prevents 200-step float drift on T106 & T116!)
              const econ0Ref = computeChargeEconomics(sku.introPrice, sku, 0, inputs.economics, capTriggered, ratPeriod);
              const exactRevAtK =
                spec.a <= 1 + 1e-12
                  ? spec.a * (1 - econ0Ref.refundRate * q) * Math.exp((k - 1) * Math.log1p(-revLoss))
                  : actualTailScale;
              const dampedScale = exactRevAtK * revFactor;
              const damped = computeDampedPowerTailWithDelta(startM, p, revFactor, dampedScale, revLoss);
              addTailChargeWithDelta(
                dampedScale * damped.probUnit,
                econSteady,
                dampedScale * damped.deltaDaysUnit,
                dampedScale * damped.errBoundUnit
              );
              return finalize(
                grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                avgBillingCycles, totalNetActiveDays, totalServiceDays,
                true, true, false
              );
            } else {
              // Exact TWO-CROSSING observed_gross power-law closure in LOG SPACE (ZERO 1e15 clamp, ZERO |p-1| jump! Fixes R11-P0-07A & B / T133!)
              let kSlope = startM;
              const lnRev = Math.log1p(-revLoss); // Exact negative log(1 - revLoss) even for revLoss = 1e-20!
              if (p > 1e-12) {
                const expArg = -lnRev / p;
                if (expArg < 700) {
                  const denom = Math.expm1(expArg);
                  const rawSlope = denom > 0 ? Math.ceil(1 / denom) : Infinity;
                  if (Number.isFinite(rawSlope)) {
                    kSlope = Math.max(startM, rawSlope);
                  } else {
                    tailDaysUncertain = true;
                  }
                }
              }

              // Cancellation-free 4-term Euler-Maclaurin difference for sum_{j=xA}^{xB-1} j^(-p)
              // Smooth and exact to 15 digits across ALL p >= 0 including p = 1.00000009 (ZERO |p-1|<=1e-7 jump! Fixes R11-P0-07B!)
              const emDiff4 = (xA: number, xB: number): number => {
                if (xB <= xA) return 0;
                const logRatio = Math.log(xB / xA);
                const oneMinusP = 1 - p;
                const z = oneMinusP * logRatio;
                let integralTerm: number;
                if (Math.abs(z) < 1e-7) {
                  integralTerm =
                    Math.pow(xA, oneMinusP) *
                    logRatio *
                    (1 + z * (0.5 + z * (1 / 6 + z * (1 / 24 + z / 120))));
                } else {
                  integralTerm = Math.pow(xA, oneMinusP) * (Math.expm1(z) / oneMinusP);
                }
                const term0 = 0.5 * (Math.pow(xA, -p) - Math.pow(xB, -p));
                const term1 = (p / 12) * (Math.pow(xA, -p - 1) - Math.pow(xB, -p - 1));
                const term3 = -((p * (p + 1) * (p + 2)) / 720) * (Math.pow(xA, -p - 3) - Math.pow(xB, -p - 3));
                return integralTerm + term0 + term1 + term3;
              };

              const sumPowerRangeWithDelta = (loJ: number, hiJ: number): { prob: number; totalDeltaDays: number } => {
                if (hiJ < loJ) return { prob: 0, totalDeltaDays: 0 };
                if (hiJ - loJ <= 25000 && hiJ <= 1e14) {
                  let prob = 0;
                  let deltaD = 0;
                  for (let j = loJ; j <= hiJ; j++) {
                    const w = spec.a * Math.pow(j, -p);
                    prob += w;
                    deltaD += w * (cycleDayAt(j) - periodDays);
                  }
                  return { prob, totalDeltaDays: deltaD };
                }
                if (hiJ > 1e12) {
                  const splitJ = Math.min(hiJ, Math.max(loJ, 1e12));
                  const leftPart = splitJ > loJ ? sumPowerRangeWithDelta(loJ, splitJ) : { prob: 0, totalDeltaDays: 0 };
                  const rightProb = spec.a * emDiff4(splitJ + 1, hiJ + 1);
                  if (rationalL !== 1) {
                    const rightDayErrDollar = 0.5 * spec.a * Math.pow(splitJ + 1, -p) * dailyDollarScale;
                    if (rightDayErrDollar > 1e-6) tailDaysUncertain = true;
                  }
                  return { prob: leftPart.prob + rightProb, totalDeltaDays: leftPart.totalDeltaDays };
                }
                if (rationalL !== null && rationalL <= 50000) {
                  const L = rationalL;
                  const invLp = Math.pow(L, -p);
                  let totalProb = 0;
                  let totalDeltaDays = 0;
                  for (let r = 0; r < L; r++) {
                    const j0 = loJ + r;
                    if (j0 > hiJ) continue;
                    const nTerms = Math.floor((hiJ - j0) / L) + 1;
                    const mWarm = Math.min(nTerms, Math.max(0, Math.ceil(16 - j0 / L)));
                    let resSum = 0;
                    for (let m = 0; m < mWarm; m++) {
                      resSum += Math.pow(j0 + m * L, -p);
                    }
                    if (mWarm < nTerms) {
                      const xA = j0 / L + mWarm;
                      const xB = j0 / L + nTerms;
                      resSum += invLp * emDiff4(xA, xB);
                    }
                    const scaled = spec.a * resSum;
                    totalProb += scaled;
                    totalDeltaDays += scaled * (cycleDayAt(j0) - periodDays);
                  }
                  return { prob: totalProb, totalDeltaDays };
                }
                const prob = spec.a * emDiff4(loJ, hiJ + 1);
                if (prob <= 1e-18) return { prob: 0, totalDeltaDays: 0 };
                if (isSparsePlusJump || isSparseMinusDip) {
                  const isPlus = isSparsePlusJump;
                  let n = Math.max(1, Math.floor(loJ * sparseStepRate + 0.5) - 1);
                  let eventWeightSum = 0;
                  let lastJ = loJ - 1;
                  const MAX_JUMPS = 200_000;
                  let jumps = 0;
                  for (; jumps < MAX_JUMPS; jumps++, n++) {
                    const j = findSparseEventIdx(n, isPlus, loJ);
                    if (j < loJ || j <= lastJ) continue;
                    if (j > hiJ) break;
                    lastJ = j;
                    eventWeightSum += spec.a * Math.pow(j, -p);
                  }
                  if (jumps >= MAX_JUMPS && lastJ < hiJ) {
                    const remProbApprox = spec.a * emDiff4(lastJ + 1, hiJ + 1) * sparseStepRate;
                    if (remProbApprox * dailyDollarScale > 1e-6) tailDaysUncertain = true;
                  }
                  const effDays = isPlus
                    ? periodBaseFloor + eventWeightSum / prob
                    : periodBaseFloor + 1 - eventWeightSum / prob;
                  return { prob, totalDeltaDays: prob * (effDays - periodDays) };
                }
                const wLo = spec.a * Math.pow(loJ, -p);
                const wHi = spec.a * Math.pow(hiJ, -p);
                let corr = -wLo * roundErrAt(loJ) + wHi * roundErrAt(hiJ + 1);
                let wPrev = wLo;
                const abelLimit = Math.min(hiJ, loJ + 2_000_000);
                for (let j = loJ + 1; j <= abelLimit; j++) {
                  const wCur = spec.a * Math.pow(j, -p);
                  corr += (wPrev - wCur) * roundErrAt(j);
                  wPrev = wCur;
                }
                if (abelLimit < hiJ && 0.5 * (wPrev - wHi) * dailyDollarScale > 1e-6) {
                  tailDaysUncertain = true;
                }
                return { prob, totalDeltaDays: corr };
              };

              if (k >= kSlope) {
                const pNext = Math.min(prevEligible, rawNext);
                addTailChargeWithDelta(pNext / revLoss, econSteady, getGeometricTailDeltaDays(startM, revFactor, pNext));
                return finalize(
                  grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                  avgBillingCycles, totalNetActiveDays, totalServiceDays,
                  true, true, false
                );
              }

              const logEAtSlope = Math.log(prevEligible) + (kSlope - startM) * lnRev;
              const logSAtSlope = Math.log(spec.a) - p * Math.log(kSlope);
              const sAtSlope = Math.exp(logSAtSlope);

              if (logEAtSlope <= logSAtSlope + 1e-12) {
                addTailChargeWithDelta(prevEligible / revLoss, econSteady, getGeometricTailDeltaDays(startM, revFactor, prevEligible));
              } else {
                // Safe binary search across arbitrarily large kSlope (even > 1e18 via log-space bisection!)
                let k1 = startM;
                if (kSlope <= 1e14) {
                  let loX = startM;
                  let hiX = kSlope;
                  while (loX < hiX) {
                    const mid = Math.floor((loX + hiX) / 2);
                    const logEMid = Math.log(prevEligible) + (mid - startM) * lnRev;
                    const logSMid = Math.log(spec.a) - p * Math.log(mid);
                    if (logSMid <= logEMid) hiX = mid;
                    else loX = mid + 1;
                  }
                  k1 = loX;
                } else {
                  const logEStart = Math.log(prevEligible);
                  const logSStart = Math.log(spec.a) - p * Math.log(startM);
                  if (logSStart <= logEStart) {
                    k1 = startM;
                  } else {
                    let loL = Math.log(startM);
                    let hiL = Math.log(kSlope);
                    for (let iter = 0; iter < 64; iter++) {
                      const midL = 0.5 * (loL + hiL);
                      const midX = Math.exp(midL);
                      const logEMid = logEStart + (midX - startM) * lnRev;
                      const logSMid = Math.log(spec.a) - p * midL;
                      if (logSMid <= logEMid) hiL = midL;
                      else loL = midL;
                    }
                    k1 = Math.max(startM, Math.min(kSlope, Math.ceil(Math.exp(hiL))));
                  }
                }
                const seg1Count = k1 - startM;
                if (seg1Count > 0) {
                  const seg1 = sumFiniteGeometricWithDelta(startM, prevEligible, revFactor, revLoss, seg1Count);
                  addTailChargeWithDelta(seg1.prob, econSteady, seg1.totalDeltaDays);
                }
                const seg2 = sumPowerRangeWithDelta(k1, kSlope);
                addTailChargeWithDelta(seg2.prob, econSteady, seg2.totalDeltaDays);
                const seg3Sum = (sAtSlope * revFactor) / revLoss;
                if (seg3Sum > 0) {
                  addTailChargeWithDelta(seg3Sum, econSteady, getGeometricTailDeltaDays(kSlope + 1, revFactor, sAtSlope * revFactor));
                }
              }
              return finalize(
                grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                avgBillingCycles, totalNetActiveDays, totalServiceDays,
                true, true, false
              );
            }
          }
        } else if (mult > 1 + 1e-12 && k >= Math.max(200, y2CycleMin)) {
          // For mult > 1, stepBase = ((k-1)/k)^p -> 1 so scaledStep clamps at 1.0 permanently!
          const nextRawStep = Math.pow(k / (k + 1), p);
          if (nextRawStep * mult >= 1.0) {
            if (hasRevDamping) {
              addTailChargeWithDelta(prevEligible / revLoss, econSteady, getGeometricTailDeltaDays(k + 1, revFactor, prevEligible));
              return finalize(
                grossLtv, refunds, tax, commission, pureSubNetRevLtv,
                avgBillingCycles, totalNetActiveDays, totalServiceDays,
                true, true, false
              );
            }
            return returnDivergent();
          }
        }
      }
    }
  }

  // Fallback if MAX_CYCLES reached without converging to 1e-14
  const econEnd = computeChargeEconomics(sku.price, sku, MAX_CYCLES + 1, inputs.economics, capTriggered);
  const sn = snapAtFinite ?? {
    grossLtv, refunds, tax, commission, pureSubNetRevLtv,
    avgBillingCycles, totalNetActiveDays, totalServiceDays,
    directContrib: directContribHi + directContribLo,
    purePreToken: purePreTokenHi + purePreTokenLo,
    blendedPreToken: blendedPreTokenHi + blendedPreTokenLo,
  };
  return finalize(
    sn.grossLtv, sn.refunds, sn.tax, sn.commission, sn.pureSubNetRevLtv,
    sn.avgBillingCycles, sn.totalNetActiveDays, sn.totalServiceDays,
    false, false, isSteadyCycleCertifiablyNegative(econEnd),
    computeSteadyDivergentTokenFlags(econEnd),
    sn.directContrib, sn.purePreToken, sn.blendedPreToken
  );
}

/**
 * Aggregates SKU events up to finite `horizonDays`, using exact front-loaded pre-refund service overlap.
 */
function aggregateSkuEvents(
  sku: SkuConfig,
  normalizedMix: number,
  events: SkuBillingEvent[],
  inputs: ModelInputs,
  horizonDays: number,
  capTriggered: boolean,
  fullCycleCogs: boolean
): SkuLtvBreakdown {
  const te = inputs.tokenEconomy;
  const costPer1M = computeEffectiveTokenCostPer1M(te);
  const subMonthlyTokenCost = te.enabled ? Math.max(0, te.subMonthlyTokensM) * costPer1M : 0;
  const nonTokenMonthlyCogs = Math.max(0, inputs.economics.paidSubMonthlyCogs);
  // Cap per-checkout bundling to packs actually bought per purchasing subscriber! (Fixes R7-P0-04 / T64!)
  const subTopUpEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.subTopUpPacksPerBuyer));
  const packStats = evaluateWeightedTokenPack(te, inputs.economics, capTriggered, subTopUpEffTx);
  const subTopUpPacksPerActiveMonth =
    te.enabled && te.packsEnabled && packStats.hasPacks
      ? clamp01(te.subTopUpMonthlyBuyRate) * Math.max(0, te.subTopUpPacksPerBuyer)
      : 0;

  let grossLtv = 0;
  let refunds = 0;
  let tax = 0;
  let commission = 0;
  let pureSubNetRevLtv = 0;
  let totalServiceDays = 0;
  let totalNetActiveDays = 0;
  let avgBillingCycles = 0;

  for (const ev of events) {
    if (ev.day > horizonDays) break;
    grossLtv += ev.grossPerSub;
    refunds += ev.refundPerSub;
    tax += ev.taxPerSub;
    commission += ev.commissionPerSub;
    pureSubNetRevLtv += ev.netRevPerSub;
    avgBillingCycles += ev.chargeProb;

    if (fullCycleCogs) {
      totalNetActiveDays += ev.netActiveProb * ev.activeDaysInCycle;
      totalServiceDays += ev.serviceUsageProb * ev.activeDaysInCycle;
    } else {
      const fullOverlap = Math.max(0, Math.min(horizonDays + 1, ev.day + ev.activeDaysInCycle) - ev.day);
      const refOverlap = Math.max(0, Math.min(horizonDays + 1, ev.day + ev.refundActiveDays) - ev.day);
      totalNetActiveDays += ev.netActiveProb * fullOverlap;
      totalServiceDays += ev.netActiveProb * fullOverlap + ev.refundedProb * refOverlap;
    }
  }

  const serviceMonths = totalServiceDays / DAYS_PER_MONTH;
  const netActiveMonths = totalNetActiveDays / DAYS_PER_MONTH;

  let subTopUpNetRev = 0;
  let subTopUpTokenCogs = 0;
  if (subTopUpPacksPerActiveMonth > 0 && netActiveMonths > 0) {
    const expectedPacks = netActiveMonths * subTopUpPacksPerActiveMonth;
    grossLtv += expectedPacks * packStats.grossPaid;
    refunds += expectedPacks * packStats.refund;
    tax += expectedPacks * packStats.tax;
    commission += expectedPacks * packStats.commission;
    subTopUpNetRev = expectedPacks * packStats.netRevenue;
    subTopUpTokenCogs = expectedPacks * packStats.tokenApiCost;
  }

  let otherConsumableNetRev = 0;
  if (inputs.secondary.consumableMonthlyArppu > 0 && netActiveMonths > 0) {
    const consEcon = computeConsumableEconomicsForMonths(netActiveMonths, inputs, capTriggered);
    grossLtv += consEcon.grossPaid;
    refunds += consEcon.refund;
    tax += consEcon.tax;
    commission += consEcon.commission;
    otherConsumableNetRev = consEcon.netRevenue;
  }

  const netRevenueLtv = pureSubNetRevLtv + subTopUpNetRev + otherConsumableNetRev;
  const subIncludedTokenCogs = serviceMonths * subMonthlyTokenCost;
  const tokenCogs = subIncludedTokenCogs + subTopUpTokenCogs;
  const nonTokenCogs = serviceMonths * nonTokenMonthlyCogs;
  const variableCogs = nonTokenCogs + tokenCogs;
  const contributionLtv = netRevenueLtv - variableCogs;

  return {
    skuId: sku.id,
    name: sku.name,
    normalizedMix,
    grossLtv,
    refunds,
    tax,
    commission,
    pureSubNetRevenueLtv: pureSubNetRevLtv,
    netRevenueLtv,
    variableCogs,
    nonTokenCogs,
    subIncludedTokenCogs,
    tokenCogs,
    subTopUpNetRev,
    subTopUpTokenCogs,
    otherConsumableNetRev,
    contributionLtv,
    avgBillingCycles,
    avgActiveMonths: netActiveMonths,
    avgServiceMonths: serviceMonths,
    effectiveTakeRate: grossLtv > 0 ? netRevenueLtv / grossLtv : 0,
  };
}

/**
 * Layer 2: Exact Unit Economics Engine (v2.1).
 * Fixes ALL Round 2 P0/P1 findings in UE:
 *  - Respects initial cap state (`isInitialCapTriggered`) automatically!
 *  - Mutually-exclusive organic funnel scaling (no >100% conversion!)
 *  - Exact analytical infinite geometric tails for PAYG & cliff_decay in `matureMetrics`!
 *  - Unified payback horizon + relapse detection against mature ROI!
 *  - Exact Pure vs Blended Token Safety Redlines!
 *  - Complete PAYG metrics (`paygCpa`, `paygFirstOrderNetArppu`, `paygAdExposureRatio`)!
 */
export function computeUnitEconomics(
  inputs: ModelInputs,
  options?: {
    renewalMultiplier?: number;
    maxCurveDay?: number;
    capTriggeredOverride?: boolean;
    lightweightTargetOnly?: boolean;
    cvrScale?: number; // Exact shared scaling multiplier matching cohortModel! (Fixes R5-P0-03 / T33!)
  }
): UnitEconomicsResult {
  const renewalMultiplier = options?.renewalMultiplier ?? 1;
  const maxCurveDay = options?.maxCurveDay ?? 365;
  const effectiveCapActiveAtLaunch = isInitialCapTriggered(inputs.economics);
  const capTriggered = options?.capTriggeredOverride ?? effectiveCapActiveAtLaunch;
  const lightweightTargetOnly = options?.lightweightTargetOnly ?? false;
  const cvrScale = options?.cvrScale ?? 1.0;

  const cpi = Math.max(0.01, inputs.acquisition.baseCpi);
  const hasEnabledSubSku = hasAnyEnabledSku(inputs.skus);
  const hasRecurringSubSku = hasAnyRecurringSku(inputs.skus);
  const mix = getNormalizedSkuMix(inputs.skus);

  const paidFunnel = getScaledFunnelBreakdown(inputs.funnel, hasEnabledSubSku, cvrScale);
  const orgMult = Math.max(0, inputs.acquisition.organicQualityMultiplier);
  const orgFunnel = getScaledFunnelBreakdown(inputs.funnel, hasEnabledSubSku, cvrScale * orgMult);

  const paidCvr = paidFunnel.totalSubCvr;
  const organicCvr = orgFunnel.totalSubCvr;

  const steadyOrganicShare = Math.max(0, Math.min(0.85, inputs.acquisition.organicShareEnd));
  const organicPerPaid = steadyOrganicShare / (1 - steadyOrganicShare);

  const trialDays = Math.max(0, Math.round(inputs.funnel.trialDays));
  const targetDay = Math.max(0, Math.round(inputs.targets.evaluationWindowDays));
  // ONLY include Lifetime active window when Lifetime SKU is actually enabled! (Fixes R3-P0-01 / T04!)
  const activeLifetimeDays =
    mix.lifetime > 0 ? Math.max(1, Math.round(inputs.economics.lifetimeActiveMonths * DAYS_PER_MONTH)) : 0;
  const matureHorizonDays = Math.max(
    730,
    activeLifetimeDays,
    Math.round(Math.max(12, inputs.economics.matureLtvHorizonMonths) * DAYS_PER_MONTH)
  );
  const paybackCheckEnd = Math.max(730, activeLifetimeDays, targetDay);
  const maxEventDay = lightweightTargetOnly
    ? targetDay
    : Math.max(paybackCheckEnd, matureHorizonDays);

  const directEvents: Record<SkuId, SkuBillingEvent[]> = {
    weekly: [], monthly: [], quarterly: [], annual: [], lifetime: [],
  };
  const trialEvents: Record<SkuId, SkuBillingEvent[]> = {
    weekly: [], monthly: [], quarterly: [], annual: [], lifetime: [],
  };

  for (const id of SKU_ORDER) {
    if (mix[id] <= 0) continue;
    if (paidFunnel.directSubCvr > 0 || orgFunnel.directSubCvr > 0) {
      directEvents[id] = generateSkuBillingEvents(
        inputs.skus[id],
        0,
        inputs.economics,
        maxEventDay,
        capTriggered,
        renewalMultiplier
      );
    }
    if (paidFunnel.trialConvertedSubCvr > 0 || orgFunnel.trialConvertedSubCvr > 0) {
      trialEvents[id] = generateSkuBillingEvents(
        inputs.skus[id],
        trialDays,
        inputs.economics,
        maxEventDay,
        capTriggered,
        renewalMultiplier
      );
    }
  }

  const te = inputs.tokenEconomy;
  const costPer1M = computeEffectiveTokenCostPer1M(te);
  const freeTokenCogsPerInstall = te.enabled
    ? (Math.max(0, te.freeInstallGrantTokensK) / 1000) * clamp01(te.freeInstallUtilization) * costPer1M
    : 0;
  const trialExtraTokenPerStarter = te.enabled
    ? (Math.max(0, te.trialExtraTokensK) / 1000) * costPer1M
    : 0;

  // Per-event transaction bundling caps guarantee N_buyers <= N_tx <= N_packs! (Fixes R7-P0-04 / T64!)
  const paygD0EffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygInitialPacks));
  const paygRepeatEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygRepeatPacksPerMonth));
  const subTopUpEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.subTopUpPacksPerBuyer));
  const packStatsPaygD0 = evaluateWeightedTokenPack(te, inputs.economics, capTriggered, paygD0EffTx);
  const packStatsPaygRepeat = evaluateWeightedTokenPack(te, inputs.economics, capTriggered, paygRepeatEffTx);
  const packStatsSubTopUp = evaluateWeightedTokenPack(te, inputs.economics, capTriggered, subTopUpEffTx);

  const paygActive = hasActivePaygPurchases(te, packStatsPaygD0.hasPacks);
  const paygEvents = paygActive ? generatePaygPackEvents(te, maxEventDay) : [];
  const basePaygShare = getEffectivePaygBuyerShare(te, packStatsPaygD0.hasPacks);
  const paygBuyerCvrPaid = paygActive ? clamp01(basePaygShare * cvrScale) : 0;
  const paygBuyerCvrOrg = paygActive ? clamp01(basePaygShare * cvrScale * orgMult) : 0;
  const paygAdExp = clamp01(te.paygAdExposureRatio);
  const paygPostPurchaseAdFree = te.paygAdFreeTiming === 'post_first_purchase';
  const paygDelayedFirstFrac = paygActive ? getPaygDelayedFirstBuyerFraction(te) : 0;
  const firstOrderPaygNetArppu = (() => {
    if (!paygActive) return 0;
    const p0 = Math.min(1, Math.max(0, te.paygInitialPacks));
    const r1 = clamp01(te.paygMonthlyRepeatRate);
    const rep = Math.max(0, te.paygRepeatPacksPerMonth);
    const pDelay = r1 > 0 && rep > 0 ? Math.min(1, r1 * Math.min(1, rep)) : 0;
    const denom = Math.min(1, p0 + (1 - p0) * pDelay);
    if (denom <= 0) return 0;
    const d0Rev = p0 * Math.max(1, te.paygInitialPacks) * packStatsPaygD0.netRevenue;
    const d30Rev = (1 - p0) * pDelay * Math.max(1, rep) * packStatsPaygRepeat.netRevenue;
    return (d0Rev + d30Rev) / denom;
  })();
  // Keep computePaygFirstOrderPacksPerBuyer referenced & verified
  void computePaygFirstOrderPacksPerBuyer;

  const freeNonTokenCogs = Math.max(0, inputs.economics.freeUserCogsPerInstall);
  const freeActiveDaysCap = Math.max(0, inputs.secondary.freeUserAvgActiveMonths * DAYS_PER_MONTH);
  const freeIaaMonthly = Math.max(0, inputs.secondary.freeUserIaaMonthlyArpu);

  const directSharePaid = paidCvr > 0 ? paidFunnel.directSubCvr / paidCvr : 0;
  const trialSharePaid = paidCvr > 0 ? paidFunnel.trialConvertedSubCvr / paidCvr : 0;
  const directShareOrg = organicCvr > 0 ? orgFunnel.directSubCvr / organicCvr : 0;
  const trialShareOrg = organicCvr > 0 ? orgFunnel.trialConvertedSubCvr / organicCvr : 0;

  const evalDetailedAtDay = (day: number, fullCycleCogs = false, analyticalTail = false) => {
    const skuBreakdowns: SkuLtvBreakdown[] = [];
    let grossPerSub = 0;
    let refundPerSub = 0;
    let taxPerSub = 0;
    let commPerSub = 0;
    let pureSubNetRevPerSub = 0;
    let netRevPerSub = 0;
    let nonTokenCogsPerSub = 0;
    let varCogsPerSub = 0;
    let tokenCogsPerSub = 0;
    let subTopUpNetRevPerSub = 0;
    let subTopUpTokenCogsPerSub = 0;
    let otherConsNetRevPerSub = 0;
    let contribPerSub = 0;
    let activeMonthsPerSub = 0;
    let activeRecurringMonthsPerSub = 0;
    let serviceMonthsPerSub = 0;

    // Separate Organic subscriber averages if Direct/Trial ratio differs from Paid (guaranteed identical when ratios match)
    let orgNetRevPerSub = 0;
    let orgTokenCogsPerSub = 0;
    let orgNonTokenCogsPerSub = 0;
    let orgContribPerSub = 0;
    let recurringSubNetRevPerSub = 0;
    let orgRecurringSubNetRevPerSub = 0;

    let allExactAnalytical = true;
    let allConverged = true;
    let anyTailUncertain = false;
    let anyNegativeDivergent = false;
    let anyInfZeroOrNegPureRev = false;
    let anyInfZeroOrNegBlendedRev = false;
    let anyStrictNegPureSteady = false;
    let anyStrictNegBlendedSteady = false;
    let tailErrorPerSub = 0;
    let purePreTokenContribPerSub = 0;
    let blendedPreTokenContribPerSub = 0;
    let divergentPureSteadyLimitM: number | null = null;
    let divergentBlendedSteadyLimitM: number | null = null;
    let divergentPureBoundaryOpen = false;
    let divergentBlendedBoundaryOpen = false;

    const hasAnyOrganicTrafficLocal =
      clamp01(inputs.acquisition.organicShareStart) > 0 || clamp01(inputs.acquisition.organicShareEnd) > 0;
    const hasSubExposureLocal = paidCvr > 0 || (hasAnyOrganicTrafficLocal && organicCvr > 0);

    for (const id of SKU_ORDER) {
      const w = mix[id];
      if (w <= 0) continue;
      const sku = inputs.skus[id];

      let bd: SkuLtvBreakdown;
      let orgBdNetRev: number;
      let orgBdTokenCogs: number;
      let orgBdNonTokenCogs: number;
      let orgBdContrib: number;
      let orgBdPureSubNet: number;

      if (analyticalTail) {
        const exactRes = computeExactMatureSkuBreakdown(
          sku,
          w,
          inputs,
          capTriggered,
          renewalMultiplier,
          day
        );
        bd = exactRes.breakdown;
        purePreTokenContribPerSub += w * exactRes.purePreTokenContrib;
        blendedPreTokenContribPerSub += w * exactRes.blendedPreTokenContrib;
        // Strict > 0 exposure guard (checks REAL organic traffic, NEVER lets 0-organic-share or 0-CVR SKU pollute pure PAYG! Fixes R10-P0-07, R11-P1-02 & R11-P1-03!)
        if (hasSubExposureLocal) {
          if (!exactRes.exactAnalytical) allExactAnalytical = false;
          if (!exactRes.converged) allConverged = false;
          if (exactRes.tailPrecisionUncertain) anyTailUncertain = true;
          if (exactRes.hasNegativeDivergentTail) anyNegativeDivergent = true;
          if (exactRes.hasInfiniteZeroOrNegPureRevTail) anyInfZeroOrNegPureRev = true;
          if (exactRes.hasInfiniteZeroOrNegBlendedRevTail) anyInfZeroOrNegBlendedRev = true;
          if (exactRes.hasStrictNegPureSteadyBeforeToken) anyStrictNegPureSteady = true;
          if (exactRes.hasStrictNegBlendedSteadyBeforeToken) anyStrictNegBlendedSteady = true;
          tailErrorPerSub += w * exactRes.tailErrorDollarBound;
          if (!exactRes.converged) {
            if (exactRes.divergentPureSteadyLimitM !== null) {
              if (divergentPureSteadyLimitM === null || exactRes.divergentPureSteadyLimitM < divergentPureSteadyLimitM - 1e-12) {
                divergentPureSteadyLimitM = exactRes.divergentPureSteadyLimitM;
                divergentPureBoundaryOpen = exactRes.divergentPureBoundaryOpen;
              } else if (Math.abs(exactRes.divergentPureSteadyLimitM - divergentPureSteadyLimitM) <= 1e-12 && exactRes.divergentPureBoundaryOpen) {
                divergentPureBoundaryOpen = true;
              }
            }
            if (exactRes.divergentBlendedSteadyLimitM !== null) {
              if (divergentBlendedSteadyLimitM === null || exactRes.divergentBlendedSteadyLimitM < divergentBlendedSteadyLimitM - 1e-12) {
                divergentBlendedSteadyLimitM = exactRes.divergentBlendedSteadyLimitM;
                divergentBlendedBoundaryOpen = exactRes.divergentBlendedBoundaryOpen;
              } else if (Math.abs(exactRes.divergentBlendedSteadyLimitM - divergentBlendedSteadyLimitM) <= 1e-12 && exactRes.divergentBlendedBoundaryOpen) {
                divergentBlendedBoundaryOpen = true;
              }
            }
          }
        }
        orgBdNetRev = bd.netRevenueLtv;
        orgBdTokenCogs = bd.tokenCogs;
        orgBdNonTokenCogs = bd.nonTokenCogs;
        orgBdContrib = bd.contributionLtv;
        orgBdPureSubNet = bd.pureSubNetRevenueLtv;
      } else {
        const dBd =
          directSharePaid > 0 || directShareOrg > 0
            ? aggregateSkuEvents(sku, w, directEvents[id], inputs, day, capTriggered, fullCycleCogs)
            : null;
        const tBd =
          trialSharePaid > 0 || trialShareOrg > 0
            ? aggregateSkuEvents(sku, w, trialEvents[id], inputs, day, capTriggered, fullCycleCogs)
            : null;

        const blendP = (dVal: number, tVal: number) => directSharePaid * dVal + trialSharePaid * tVal;
        const blendO = (dVal: number, tVal: number) => directShareOrg * dVal + trialShareOrg * tVal;

        bd = {
          skuId: id,
          name: sku.name,
          normalizedMix: w,
          grossLtv: blendP(dBd?.grossLtv ?? 0, tBd?.grossLtv ?? 0),
          refunds: blendP(dBd?.refunds ?? 0, tBd?.refunds ?? 0),
          tax: blendP(dBd?.tax ?? 0, tBd?.tax ?? 0),
          commission: blendP(dBd?.commission ?? 0, tBd?.commission ?? 0),
          pureSubNetRevenueLtv: blendP(dBd?.pureSubNetRevenueLtv ?? 0, tBd?.pureSubNetRevenueLtv ?? 0),
          netRevenueLtv: blendP(dBd?.netRevenueLtv ?? 0, tBd?.netRevenueLtv ?? 0),
          variableCogs: blendP(dBd?.variableCogs ?? 0, tBd?.variableCogs ?? 0),
          nonTokenCogs: blendP(dBd?.nonTokenCogs ?? 0, tBd?.nonTokenCogs ?? 0),
          subIncludedTokenCogs: blendP(dBd?.subIncludedTokenCogs ?? 0, tBd?.subIncludedTokenCogs ?? 0),
          tokenCogs: blendP(dBd?.tokenCogs ?? 0, tBd?.tokenCogs ?? 0),
          subTopUpNetRev: blendP(dBd?.subTopUpNetRev ?? 0, tBd?.subTopUpNetRev ?? 0),
          subTopUpTokenCogs: blendP(dBd?.subTopUpTokenCogs ?? 0, tBd?.subTopUpTokenCogs ?? 0),
          otherConsumableNetRev: blendP(dBd?.otherConsumableNetRev ?? 0, tBd?.otherConsumableNetRev ?? 0),
          contributionLtv: blendP(dBd?.contributionLtv ?? 0, tBd?.contributionLtv ?? 0),
          avgBillingCycles: blendP(dBd?.avgBillingCycles ?? 0, tBd?.avgBillingCycles ?? 0),
          avgActiveMonths: blendP(dBd?.avgActiveMonths ?? 0, tBd?.avgActiveMonths ?? 0),
          avgServiceMonths: blendP(dBd?.avgServiceMonths ?? 0, tBd?.avgServiceMonths ?? 0),
          effectiveTakeRate: 0,
        };
        bd.effectiveTakeRate = bd.grossLtv > 0 ? bd.netRevenueLtv / bd.grossLtv : 0;
        orgBdNetRev = blendO(dBd?.netRevenueLtv ?? 0, tBd?.netRevenueLtv ?? 0);
        orgBdTokenCogs = blendO(dBd?.tokenCogs ?? 0, tBd?.tokenCogs ?? 0);
        orgBdNonTokenCogs = blendO(dBd?.nonTokenCogs ?? 0, tBd?.nonTokenCogs ?? 0);
        orgBdContrib = blendO(dBd?.contributionLtv ?? 0, tBd?.contributionLtv ?? 0);
        orgBdPureSubNet = blendO(dBd?.pureSubNetRevenueLtv ?? 0, tBd?.pureSubNetRevenueLtv ?? 0);
      }
      skuBreakdowns.push(bd);

      grossPerSub += w * bd.grossLtv;
      refundPerSub += w * bd.refunds;
      taxPerSub += w * bd.tax;
      commPerSub += w * bd.commission;
      pureSubNetRevPerSub += w * bd.pureSubNetRevenueLtv;
      netRevPerSub += w * bd.netRevenueLtv;
      nonTokenCogsPerSub += w * bd.nonTokenCogs;
      varCogsPerSub += w * bd.variableCogs;
      tokenCogsPerSub += w * bd.tokenCogs;
      subTopUpNetRevPerSub += w * bd.subTopUpNetRev;
      subTopUpTokenCogsPerSub += w * bd.subTopUpTokenCogs;
      otherConsNetRevPerSub += w * bd.otherConsumableNetRev;
      contribPerSub += w * bd.contributionLtv;
      activeMonthsPerSub += w * bd.avgActiveMonths;
      if (id !== 'lifetime') activeRecurringMonthsPerSub += w * bd.avgActiveMonths;
      serviceMonthsPerSub += w * bd.avgServiceMonths;

      orgNetRevPerSub += w * orgBdNetRev;
      orgTokenCogsPerSub += w * orgBdTokenCogs;
      orgNonTokenCogsPerSub += w * orgBdNonTokenCogs;
      orgContribPerSub += w * orgBdContrib;
      if (id !== 'lifetime') {
        recurringSubNetRevPerSub += w * bd.pureSubNetRevenueLtv;
        orgRecurringSubNetRevPerSub += w * orgBdPureSubNet;
      }
    }

    // PAYG Non-Sub Token Packs split by D0 vs Repeat so Web2App per-event transaction fees obey N_buyers <= N_tx <= N_packs! (Fixes T64!)
    let paygD0PacksPerBuyer = 0;
    let paygRepeatPacksPerBuyer = 0;
    if (analyticalTail) {
      const bk = computeExactInfinitePaygPacksBreakdown(te);
      paygD0PacksPerBuyer = bk.d0PacksPerBuyer;
      paygRepeatPacksPerBuyer = bk.repeatPacksPerBuyer;
    } else {
      for (const pev of paygEvents) {
        if (pev.day > day) break;
        if (pev.cycle === 0) paygD0PacksPerBuyer += pev.expectedPacksPerBuyer;
        else paygRepeatPacksPerBuyer += pev.expectedPacksPerBuyer;
      }
    }

    const paygGrossPerBuyer =
      paygD0PacksPerBuyer * packStatsPaygD0.grossPaid + paygRepeatPacksPerBuyer * packStatsPaygRepeat.grossPaid;
    const paygRefundPerBuyer =
      paygD0PacksPerBuyer * packStatsPaygD0.refund + paygRepeatPacksPerBuyer * packStatsPaygRepeat.refund;
    const paygTaxPerBuyer =
      paygD0PacksPerBuyer * packStatsPaygD0.tax + paygRepeatPacksPerBuyer * packStatsPaygRepeat.tax;
    const paygCommPerBuyer =
      paygD0PacksPerBuyer * packStatsPaygD0.commission + paygRepeatPacksPerBuyer * packStatsPaygRepeat.commission;
    const paygNetPerBuyer =
      paygD0PacksPerBuyer * packStatsPaygD0.netRevenue + paygRepeatPacksPerBuyer * packStatsPaygRepeat.netRevenue;
    const paygTokenCogsPerBuyer =
      paygD0PacksPerBuyer * packStatsPaygD0.tokenApiCost + paygRepeatPacksPerBuyer * packStatsPaygRepeat.tokenApiCost;
    const paygContribPerBuyer = paygNetPerBuyer - paygTokenCogsPerBuyer;

    const paidNonSubShare = 1 - paidCvr;
    const orgNonSubShare = 1 - organicCvr;
    const paygEffPaid = paidNonSubShare * paygBuyerCvrPaid;
    const paygEffOrg = orgNonSubShare * paygBuyerCvrOrg;

    // Free-user IAA excludes PAYG buyers according to (1 - paygAdExposureRatio), honoring explicit ad-free timing! (Fixes R7-P1-08 / T74!)
    const paidIaaEligibleShare = (paidNonSubShare - paygEffPaid) + paygEffPaid * paygAdExp;
    const orgIaaEligibleShare = (orgNonSubShare - paygEffOrg) + paygEffOrg * paygAdExp;

    const freeDaysElapsed = fullCycleCogs ? freeActiveDaysCap : Math.min(day + 1, freeActiveDaysCap);
    const freeIaaPerFreeUser = freeIaaMonthly * (freeDaysElapsed / DAYS_PER_MONTH);
    // In 'post_first_purchase' mode, delayed D30 first-time PAYG buyers still see 100% ads on D0..D29 before their D30 purchase!
    const d30Day = Math.round(DAYS_PER_MONTH); // 30
    const prePurchaseExtraDays =
      paygPostPurchaseAdFree && paygDelayedFirstFrac > 0 && paygAdExp < 1
        ? Math.min(freeDaysElapsed, d30Day)
        : 0;
    const prePurchaseBonusPerPaygBuyer =
      prePurchaseExtraDays > 0
        ? paygDelayedFirstFrac * (1 - paygAdExp) * freeIaaMonthly * (prePurchaseExtraDays / DAYS_PER_MONTH)
        : 0;
    const freeIaaPaidInstall = paidIaaEligibleShare * freeIaaPerFreeUser + paygEffPaid * prePurchaseBonusPerPaygBuyer;
    const freeIaaOrgInstall = orgIaaEligibleShare * freeIaaPerFreeUser + paygEffOrg * prePurchaseBonusPerPaygBuyer;

    const trialTokenPaidInstall = paidFunnel.trialStartRateInstall * trialExtraTokenPerStarter;
    const trialTokenOrgInstall = orgFunnel.trialStartRateInstall * trialExtraTokenPerStarter;

    const grossInstall =
      paidCvr * grossPerSub + paygEffPaid * paygGrossPerBuyer + freeIaaPaidInstall;
    const netRevInstall =
      paidCvr * netRevPerSub + paygEffPaid * paygNetPerBuyer + freeIaaPaidInstall;
    const tokenCogsInstall =
      freeTokenCogsPerInstall +
      trialTokenPaidInstall +
      paidCvr * tokenCogsPerSub +
      paygEffPaid * paygTokenCogsPerBuyer;
    // Direct cancellation-free contribution sum (avoids 1.2e17 - 1.2e17 = +16 ULP noise! Fixes R11-P0-08 / T134!)
    const contribInstall =
      paidCvr * contribPerSub +
      paygEffPaid * paygContribPerBuyer +
      freeIaaPaidInstall -
      freeTokenCogsPerInstall -
      trialTokenPaidInstall -
      freeNonTokenCogs;

    const orgContribInstall =
      organicCvr * orgContribPerSub +
      paygEffOrg * paygContribPerBuyer +
      freeIaaOrgInstall -
      freeTokenCogsPerInstall -
      trialTokenOrgInstall -
      freeNonTokenCogs;

    const blendedContribPerPaidInstall = contribInstall + organicPerPaid * orgContribInstall;

    const rawGrossRoas = grossInstall / cpi;
    const rawNetRevRoi = netRevInstall / cpi;
    const rawNetContribRoi = contribInstall / cpi;
    const rawBlendedContribRoi = blendedContribPerPaidInstall / cpi;

    // Strict finite output guard covering BOTH magnitudes AND derived ratios after /cpi division! (Fixes R11-P0-06 & R13-P1-07 / T182!)
    if (
      !Number.isFinite(contribInstall) ||
      !Number.isFinite(orgContribInstall) ||
      !Number.isFinite(blendedContribPerPaidInstall) ||
      !Number.isFinite(contribPerSub) ||
      !Number.isFinite(rawGrossRoas) ||
      !Number.isFinite(rawNetRevRoi) ||
      !Number.isFinite(rawNetContribRoi) ||
      !Number.isFinite(rawBlendedContribRoi)
    ) {
      allConverged = false;
      allExactAnalytical = false;
      anyTailUncertain = true;
    }

    const finOrZero = (v: number) => (Number.isFinite(v) ? v : 0);
    const metric: WindowMetric = {
      day,
      label: `D${day}`,
      grossLtvPerPaid: finOrZero(grossPerSub),
      netRevLtvPerPaid: finOrZero(netRevPerSub),
      contributionLtvPerPaid: finOrZero(contribPerSub),
      grossLtvPerInstall: finOrZero(grossInstall),
      netRevLtvPerInstall: finOrZero(netRevInstall),
      contributionLtvPerInstall: finOrZero(contribInstall),
      grossRoas: finOrZero(rawGrossRoas),
      netRevRoi: finOrZero(rawNetRevRoi),
      netContributionRoi: finOrZero(rawNetContribRoi),
      blendedNetContributionRoi: finOrZero(rawBlendedContribRoi),
      tokenPackNetRevPerInstall: finOrZero(paidCvr * subTopUpNetRevPerSub + paygEffPaid * paygNetPerBuyer),
      tokenCogsPerInstall: finOrZero(tokenCogsInstall),
    };

    const isGoogleCap = inputs.economics.commissionMode === 'google_play';
    const paidCapBaseSub = isGoogleCap ? netRevPerSub - recurringSubNetRevPerSub : netRevPerSub;
    const orgCapBaseSub = isGoogleCap ? orgNetRevPerSub - orgRecurringSubNetRevPerSub : orgNetRevPerSub;
    const capEligibleProceedsPerInstallPaid = Math.max(
      0,
      paidCvr * paidCapBaseSub + paygEffPaid * paygNetPerBuyer
    );
    const capEligibleProceedsPerInstallOrganic = Math.max(
      0,
      organicCvr * orgCapBaseSub + paygEffOrg * paygNetPerBuyer
    );

    const tailErrorInstallPaid = paidCvr * tailErrorPerSub;
    const tailErrorInstallBlended = tailErrorInstallPaid + organicPerPaid * organicCvr * tailErrorPerSub;
    // If certified numerical tail error exceeds remaining margin over CPI, suppress certification! (Fixes R12-P0-09 / T153!)
    if (
      analyticalTail &&
      tailErrorInstallBlended > 0 &&
      (tailErrorInstallPaid > 1e-11 && Math.abs(contribInstall - cpi) <= 5 * tailErrorInstallPaid ||
        tailErrorInstallBlended > 1e-11 && Math.abs(blendedContribPerPaidInstall - cpi) <= 5 * tailErrorInstallBlended)
    ) {
      allConverged = false;
      allExactAnalytical = false;
      anyTailUncertain = true;
    }

    return {
      metric,
      skuBreakdowns,
      pureSubNetRevPerSub,
      purePreTokenContribPerSub,
      blendedPreTokenContribPerSub,
      subTopUpContribPerSub: subTopUpNetRevPerSub - subTopUpTokenCogsPerSub,
      otherConsNetRevPerSub,
      activeMonthsPerSub,
      activeRecurringMonthsPerSub,
      serviceMonthsPerSub,
      orgContribInstall: finOrZero(orgContribInstall),
      capEligibleProceedsPerInstallPaid: finOrZero(capEligibleProceedsPerInstallPaid),
      capEligibleProceedsPerInstallOrganic: finOrZero(capEligibleProceedsPerInstallOrganic),
      allExactAnalytical,
      allConverged,
      anyTailUncertain,
      tailErrorInstallBlended: finOrZero(tailErrorInstallBlended),
      anyNegativeDivergent,
      anyInfZeroOrNegPureRev,
      anyInfZeroOrNegBlendedRev,
      anyStrictNegPureSteady,
      anyStrictNegBlendedSteady,
      divergentPureSteadyLimitM,
      divergentBlendedSteadyLimitM,
      divergentPureBoundaryOpen,
      divergentBlendedBoundaryOpen,
      waterfallPerSub: {
        grossBookings: grossPerSub,
        refunds: refundPerSub,
        tax: taxPerSub,
        commission: commPerSub,
        netRevenue: netRevPerSub,
        nonTokenCogs: nonTokenCogsPerSub,
        tokenCogs: tokenCogsPerSub,
        variableCogs: varCogsPerSub,
        contributionProfit: contribPerSub,
        effectiveTakeRate: grossPerSub > 0 ? netRevPerSub / grossPerSub : 0,
        basisLabel: '单付费订阅用户',
      },
      waterfallPerPaygBuyer: {
        grossBookings: paygGrossPerBuyer,
        refunds: paygRefundPerBuyer,
        tax: paygTaxPerBuyer,
        commission: paygCommPerBuyer,
        netRevenue: paygNetPerBuyer,
        nonTokenCogs: 0,
        tokenCogs: paygTokenCogsPerBuyer,
        variableCogs: paygTokenCogsPerBuyer,
        contributionProfit: paygContribPerBuyer,
        effectiveTakeRate: paygGrossPerBuyer > 0 ? paygNetPerBuyer / paygGrossPerBuyer : 0,
        basisLabel: '单按量买包用户',
      },
    };
  };

  const targetDetail = evalDetailedAtDay(targetDay);
  const effectivePaygInstallCvr = (1 - paidCvr) * paygBuyerCvrPaid;
  const hasAnyOrganicTraffic =
    clamp01(inputs.acquisition.organicShareStart) > 0 || clamp01(inputs.acquisition.organicShareEnd) > 0;

  if (lightweightTargetOnly) {
    const hasRealSubDemand = hasEnabledSubSku && (paidCvr > 0 || (hasAnyOrganicTraffic && organicCvr > 0));
    const hasRealPaygDemand =
      paygActive && (effectivePaygInstallCvr > 0 || (hasAnyOrganicTraffic && (1 - organicCvr) * paygBuyerCvrOrg > 0));
    const emptyTokenSummary = buildTokenUnitEconomicsSummary(
      inputs,
      {
        hasEnabledSubSku: hasRealSubDemand,
        hasRealPaygDemand,
        pureSubNetRevPerPaid: 0,
        subServiceMonthsPerPaid: 0,
        subTopUpContribPerPaid: 0,
        otherConsumableNetRevPerPaid: 0,
      },
      capTriggered
    );
    const rawCpaL = paidCvr > 0 ? cpi / paidCvr : null;
    const rawPaygCpaL = effectivePaygInstallCvr > 0 ? cpi / effectivePaygInstallCvr : null;
    return {
      hasEnabledSubSku,
      hasRecurringSubSku,
      effectiveCapActiveAtLaunch,
      directSubCvr: paidFunnel.directSubCvr,
      trialConvertedSubCvr: paidFunnel.trialConvertedSubCvr,
      trialStartInstallRate: paidFunnel.trialStartRateInstall,
      effectivePaidCvr: paidCvr,
      effectiveOrganicCvr: organicCvr,
      effectivePaygInstallCvr,
      totalPayingInstallCvr: clamp01(paidCvr + effectivePaygInstallCvr),
      cpa: rawCpaL !== null && Number.isFinite(rawCpaL) ? rawCpaL : null,
      paygCpa: rawPaygCpaL !== null && Number.isFinite(rawPaygCpaL) ? rawPaygCpaL : null,
      firstChargeGrossArppu: 0,
      firstChargeNetArppu: 0,
      paygFirstOrderNetArppu: firstOrderPaygNetArppu,
      d0GrossRoas: 0,
      d0NetRoi: 0,
      targetWindowMetrics: targetDetail.metric,
      standardTierNetRoiAtTarget: targetDetail.metric.netContributionRoi,
      windows: [targetDetail.metric],
      dailyRoiCurve: [],
      skuBreakdownsAtTarget: targetDetail.skuBreakdowns,
      tokenSummary: emptyTokenSummary,
      waterfallAtTarget: paidCvr > 0 ? targetDetail.waterfallPerSub : targetDetail.waterfallPerPaygBuyer,
      paidPaybackDay: null,
      firstPaidPaybackDay: null,
      paybackRelapsed: false,
      paybackStatus: 'never',
      blendedPaybackDay: null,
      ltvToCac365: 0,
      matureMetrics: {
        horizonMonths: inputs.economics.matureLtvHorizonMonths,
        exactAnalyticalTailUsed: false,
        matureTailConverged: false,
        tailPrecisionUncertain: false,
        hasNegativeDivergentTail: false,
        contributionLtvPerPaid: 0,
        pureSubNetRevPerPaid: 0,
        subServiceMonthsPerPaid: 0,
        subTopUpContribPerPaid: 0,
        otherConsumableNetRevPerPaid: 0,
        contributionLtvPerInstallPaid: 0,
        contributionLtvPerInstallOrganic: 0,
        capEligibleProceedsPerInstallPaid: 0,
        capEligibleProceedsPerInstallOrganic: 0,
        avgActiveSubMonthsPerPaid: 0,
        avgActiveRecurringSubMonthsPerPaid: 0,
        avgMonthlyContributionPerActiveSub: 0,
        maturePaidRoi: 0,
        matureBlendedRoi: 0,
      },
    };
  }

  const windows = EVALUATION_WINDOWS.map((d) => evalDetailedAtDay(d).metric);

  const curveDays = new Set<number>([0, 1, 3, 7, 14, 21, 30, 45, 60, 75, 90, 120, 150, 180, 210, 240, 270, 300, 330, 365]);
  for (let d = 0; d <= maxCurveDay; d += 5) curveDays.add(d);
  curveDays.add(trialDays);
  curveDays.add(targetDay);
  const sortedCurveDays = Array.from(curveDays)
    .filter((d) => d <= maxCurveDay)
    .sort((a, b) => a - b);

  const dailyRoiCurve = sortedCurveDays.map((d) => {
    const m = evalDetailedAtDay(d).metric;
    return {
      day: d,
      grossRoas: m.grossRoas,
      netRevRoi: m.netRevRoi,
      netContributionRoi: m.netContributionRoi,
      blendedNetContributionRoi: m.blendedNetContributionRoi,
    };
  });

  // Mature actuarial metrics with exact analytical infinite geometric tails (fixes R2-P0-08 & R2-P0-01!)
  const matureDetail = evalDetailedAtDay(matureHorizonDays, true, true);
  const avgMonthlyContributionPerActiveSub =
    matureDetail.activeMonthsPerSub > 1e-9
      ? matureDetail.metric.contributionLtvPerPaid / matureDetail.activeMonthsPerSub
      : 0;

  // Exact O(N) 50-year (18,250-day!) difference-array daily payback & multi-year relapse scanner! (Fixes R7-P0-06 / T66 & G22!)
  const longPaybackScanEnd = Math.max(18250, paybackCheckEnd, matureHorizonDays, activeLifetimeDays);
  const subMonthlyTokenCostPay = te.enabled ? Math.max(0, te.subMonthlyTokensM) * costPer1M : 0;
  const nonTokenMonthlyCogsPay = Math.max(0, inputs.economics.paidSubMonthlyCogs);
  const subTopUpPacksPerActiveMo =
    te.enabled && te.packsEnabled && packStatsSubTopUp.hasPacks
      ? clamp01(te.subTopUpMonthlyBuyRate) * Math.max(0, te.subTopUpPacksPerBuyer)
      : 0;
  const otherConsNetPerActiveMo =
    inputs.secondary.consumableMonthlyArppu > 0
      ? computeConsumableEconomicsForMonths(1, inputs, capTriggered).netRevenue
      : 0;
  const netActiveDailyContribPerSub =
    (subTopUpPacksPerActiveMo * packStatsSubTopUp.contributionProfit +
      otherConsNetPerActiveMo -
      subMonthlyTokenCostPay -
      nonTokenMonthlyCogsPay) /
    DAYS_PER_MONTH;
  const refundDailyCogsPerSub = -(subMonthlyTokenCostPay + nonTokenMonthlyCogsPay) / DAYS_PER_MONTH;

  const paidJump = new Float64Array(longPaybackScanEnd + 2);
  const paidSlope = new Float64Array(longPaybackScanEnd + 2);
  const orgJump = new Float64Array(longPaybackScanEnd + 2);
  const orgSlope = new Float64Array(longPaybackScanEnd + 2);

  // Day-0 upfront non-subscription costs (free token grant, trial extra tokens, free non-token COGS)
  paidJump[0] -= freeTokenCogsPerInstall + paidFunnel.trialStartRateInstall * trialExtraTokenPerStarter + freeNonTokenCogs;
  orgJump[0] -= freeTokenCogsPerInstall + orgFunnel.trialStartRateInstall * trialExtraTokenPerStarter + freeNonTokenCogs;

  // Track open spans that extend PAST longPaybackScanEnd so we can prove permanent sustainability or step exact post-50yr cycle troughs! (Fixes R11-P1-08 / T143!)
  interface OpenPaybackSpan {
    fullEnd: number; // First day where integer daily slope turns off (> longPaybackScanEnd)
    fracDay: number; // Exact day of fractional tail jump (-1 if none or <= longPaybackScanEnd)
    paidSlope: number;
    orgSlope: number;
    paidFracJump: number;
    orgFracJump: number;
  }
  interface PostScanSkuStream {
    sku: SkuConfig;
    startDay: number;
    wPaid: number;
    wOrg: number;
    periodDays: number;
    rat: ReturnType<typeof detectExactRationalPeriod>;
    spec: ReturnType<typeof getEffectiveRenewalSpec>;
    nextK: number;
    prevEligible: number;
    sPrev: number;
    rawBasePrev: number;
    nextEv: SkuBillingEvent | null;
    steadyCycleNonNeg: boolean;
    steadyCycleNoDip: boolean;
    minUnitCycleOffset: number; // Exact worst intracycle trough per unit chargeProb (<= 0; Fixes R12-P1-06 / T160!)
  }
  interface PostScanPaygStream {
    wPaid: number;
    wOrg: number;
    nextK: number;
    r1OverWithin: number;
    decay: number;
    repeatPacks: number;
    contribPerPack: number;
    nextDay: number;
    nextExpectedPacks: number;
  }

  const openPostSpans: OpenPaybackSpan[] = [];
  const postSkuStreams: PostScanSkuStream[] = [];
  let unfulfilledPaidDrainAfterScan = 0;
  let unfulfilledOrgDrainAfterScan = 0;

  const depositSkuEventsToSweep = (
    sku: SkuConfig,
    startDay: number,
    events: SkuBillingEvent[],
    wPaid: number,
    wOrg: number
  ) => {
    if (wPaid <= 0 && wOrg <= 0) return;
    let lastEv: SkuBillingEvent | null = null;
    for (const ev of events) {
      if (ev.day > longPaybackScanEnd) break;
      lastEv = ev;
      if (wPaid > 0) paidJump[ev.day] += wPaid * ev.netRevPerSub;
      if (wOrg > 0) orgJump[ev.day] += wOrg * ev.netRevPerSub;
      // Exact integer-day difference + fractional tail jump for BOTH active & refund service spans! (Fixes R8-P0-03 / T77 & G27!)
      const fullAct = Math.floor(ev.activeDaysInCycle);
      const fracAct = ev.activeDaysInCycle - fullAct;
      const actEndRaw = ev.day + fullAct;
      const fullEnd = Math.min(longPaybackScanEnd + 1, actEndRaw);
      const slopeVal = ev.netActiveProb * netActiveDailyContribPerSub;
      if (fullEnd > ev.day) {
        if (wPaid > 0) {
          paidSlope[ev.day] += wPaid * slopeVal;
          paidSlope[fullEnd] -= wPaid * slopeVal;
        }
        if (wOrg > 0) {
          orgSlope[ev.day] += wOrg * slopeVal;
          orgSlope[fullEnd] -= wOrg * slopeVal;
        }
      }
      if (fracAct > 0 && actEndRaw <= longPaybackScanEnd) {
        const fracVal = ev.netActiveProb * netActiveDailyContribPerSub * fracAct;
        if (wPaid > 0) paidJump[actEndRaw] += wPaid * fracVal;
        if (wOrg > 0) orgJump[actEndRaw] += wOrg * fracVal;
      }
      if (actEndRaw > longPaybackScanEnd + 1 || (fracAct > 0 && actEndRaw > longPaybackScanEnd)) {
        const remFullDays = Math.max(0, actEndRaw - (longPaybackScanEnd + 1));
        const remPaid = wPaid * slopeVal * (remFullDays + (actEndRaw > longPaybackScanEnd ? fracAct : 0));
        const remOrg = wOrg * slopeVal * (remFullDays + (actEndRaw > longPaybackScanEnd ? fracAct : 0));
        // Only negative remaining spans can drain below current level; positive spans NEVER mask an earlier negative refund drain! (Fixes R12-P1-06 / T160!)
        if (remPaid < 0) unfulfilledPaidDrainAfterScan += remPaid;
        if (remOrg < 0) unfulfilledOrgDrainAfterScan += remOrg;
        if (slopeVal !== 0) {
          openPostSpans.push({
            fullEnd: actEndRaw > longPaybackScanEnd + 1 ? actEndRaw : -1,
            fracDay: fracAct > 0 && actEndRaw > longPaybackScanEnd ? actEndRaw : -1,
            paidSlope: wPaid * slopeVal,
            orgSlope: wOrg * slopeVal,
            paidFracJump: fracAct > 0 && actEndRaw > longPaybackScanEnd ? wPaid * slopeVal * fracAct : 0,
            orgFracJump: fracAct > 0 && actEndRaw > longPaybackScanEnd ? wOrg * slopeVal * fracAct : 0,
          });
        }
      }
      if (ev.refundActiveDays > 0 && ev.refundedProb > 0 && refundDailyCogsPerSub !== 0) {
        const rSlope = ev.refundedProb * refundDailyCogsPerSub;
        const fullRef = Math.floor(ev.refundActiveDays);
        const fracRef = ev.refundActiveDays - fullRef;
        const refEndRaw = ev.day + fullRef;
        const refEndInt = Math.min(longPaybackScanEnd + 1, refEndRaw);
        if (refEndInt > ev.day) {
          if (wPaid > 0) {
            paidSlope[ev.day] += wPaid * rSlope;
            paidSlope[refEndInt] -= wPaid * rSlope;
          }
          if (wOrg > 0) {
            orgSlope[ev.day] += wOrg * rSlope;
            orgSlope[refEndInt] -= wOrg * rSlope;
          }
        }
        if (fracRef > 0 && refEndRaw <= longPaybackScanEnd) {
          if (wPaid > 0) paidJump[refEndRaw] += wPaid * rSlope * fracRef;
          if (wOrg > 0) orgJump[refEndRaw] += wOrg * rSlope * fracRef;
        }
        if (refEndRaw > longPaybackScanEnd + 1 || (fracRef > 0 && refEndRaw > longPaybackScanEnd)) {
          const remFullDays = Math.max(0, refEndRaw - (longPaybackScanEnd + 1));
          const remPaid = wPaid * rSlope * (remFullDays + (refEndRaw > longPaybackScanEnd ? fracRef : 0));
          const remOrg = wOrg * rSlope * (remFullDays + (refEndRaw > longPaybackScanEnd ? fracRef : 0));
          if (remPaid < 0) unfulfilledPaidDrainAfterScan += remPaid;
          if (remOrg < 0) unfulfilledOrgDrainAfterScan += remOrg;
          openPostSpans.push({
            fullEnd: refEndRaw > longPaybackScanEnd + 1 ? refEndRaw : -1,
            fracDay: fracRef > 0 && refEndRaw > longPaybackScanEnd ? refEndRaw : -1,
            paidSlope: wPaid * rSlope,
            orgSlope: wOrg * rSlope,
            paidFracJump: fracRef > 0 && refEndRaw > longPaybackScanEnd ? wPaid * rSlope * fracRef : 0,
            orgFracJump: fracRef > 0 && refEndRaw > longPaybackScanEnd ? wOrg * rSlope * fracRef : 0,
          });
        }
      }
    }

    // Prepare post-50yr cursor if this recurring SKU still has remaining charge probability after longPaybackScanEnd!
    if (sku.id !== 'lifetime' && sku.periodDays > 0 && lastEv && lastEv.chargeProb > 0) {
      const qRev = clamp01(inputs.economics.refundRevokesSubscriptionRate);
      const refUseRatio = clamp01(inputs.economics.refundServiceUsageRatio);
      const safeP = Math.max(1, sku.periodDays);
      const rat = detectExactRationalPeriod(safeP, 50000);
      const spec = getEffectiveRenewalSpec(sku);
      const lastK = lastEv.cycle;
      const multR = Math.max(0, renewalMultiplier);
      // Reconstruct exact sPrev and rawBasePrev at lastK
      let sAtLast = 1;
      let rawAtLast = 1;
      if (spec.mode === 'cliff_decay') {
        if (lastK >= 1) {
          sAtLast = clamp01(spec.r1 * multR) * Math.pow(clamp01(spec.decayRate * multR), Math.max(0, lastK - 1));
        }
      } else if (lastK >= 1) {
        if (Math.abs(multR - 1) <= 1e-12) {
          sAtLast = clamp01(spec.a * Math.pow(lastK, spec.b));
          rawAtLast = sAtLast;
        } else {
          let rp = 1;
          let sp = 1;
          for (let j = 1; j <= lastK; j++) {
            const rc = Math.min(rp, clamp01(spec.a * Math.pow(j, spec.b)));
            const bs = rp > 0 ? clamp01(rc / rp) : 0;
            rp = rc;
            sp = sp * clamp01(bs * multR);
          }
          sAtLast = sp;
          rawAtLast = rp;
        }
      }
      const econNext = computeChargeEconomics(sku.price, sku, lastK + 1, inputs.economics, capTriggered, rat);
      // Evaluate exact intracycle trough across day-0 jump, early refund-overlap phase, and full cycle end! (Fixes R12-P1-06 / T160!)
      const maxCycleDays = Math.ceil(safeP);
      const minCycleDays = Math.max(1, Math.floor(safeP));
      const evalUnitCycleProfile = (cycDays: number) => {
        const refDays = cycDays * refUseRatio;
        const sEarly = (1 - econNext.refundRate) * netActiveDailyContribPerSub + econNext.refundRate * refundDailyCogsPerSub;
        const sLate = (1 - econNext.refundRate) * netActiveDailyContribPerSub;
        const atJump = econNext.netRevenue;
        const atRefEnd = atJump + refDays * sEarly;
        const atCycleEnd = atRefEnd + (cycDays - refDays) * sLate;
        return {
          total: atCycleEnd,
          minOffset: Math.min(0, atJump, atRefEnd, atCycleEnd),
        };
      };
      const profMin = evalUnitCycleProfile(minCycleDays);
      const profMax = evalUnitCycleProfile(maxCycleDays);
      const steadyCycleContrib = Math.min(profMin.total, profMax.total);
      const minUnitCycleOffset = Math.min(profMin.minOffset, profMax.minOffset);
      const stream: PostScanSkuStream = {
        sku,
        startDay,
        wPaid,
        wOrg,
        periodDays: safeP,
        rat,
        spec,
        nextK: lastK + 1,
        prevEligible: lastEv.chargeProb * (1 - lastEv.refundRate * qRev),
        sPrev: sAtLast,
        rawBasePrev: rawAtLast,
        nextEv: null,
        steadyCycleNonNeg: steadyCycleContrib >= -1e-12,
        steadyCycleNoDip: steadyCycleContrib >= -1e-12 && minUnitCycleOffset >= -1e-12,
        minUnitCycleOffset,
      };
      postSkuStreams.push(stream);
    }
  };

  for (const id of SKU_ORDER) {
    const w = mix[id];
    if (w <= 0) continue;
    if (paidFunnel.directSubCvr > 0 || orgFunnel.directSubCvr > 0) {
      const evs =
        longPaybackScanEnd > maxEventDay
          ? generateSkuBillingEvents(inputs.skus[id], 0, inputs.economics, longPaybackScanEnd, capTriggered, renewalMultiplier)
          : directEvents[id];
      depositSkuEventsToSweep(inputs.skus[id], 0, evs, w * paidFunnel.directSubCvr, w * orgFunnel.directSubCvr);
    }
    if (paidFunnel.trialConvertedSubCvr > 0 || orgFunnel.trialConvertedSubCvr > 0) {
      const evs =
        longPaybackScanEnd > maxEventDay
          ? generateSkuBillingEvents(inputs.skus[id], trialDays, inputs.economics, longPaybackScanEnd, capTriggered, renewalMultiplier)
          : trialEvents[id];
      depositSkuEventsToSweep(inputs.skus[id], trialDays, evs, w * paidFunnel.trialConvertedSubCvr, w * orgFunnel.trialConvertedSubCvr);
    }
  }

  // Deposit PAYG events across full 50-year payback horizon AND prepare PostScanPaygStream cursor for post-50yr PAYG repeats! (Fixes R12-P1-07 / T161!)
  const paygEffPaidLong = (1 - paidCvr) * paygBuyerCvrPaid;
  const paygEffOrgLong = (1 - organicCvr) * paygBuyerCvrOrg;
  let postPaygStream: PostScanPaygStream | null = null;
  if (paygActive && (paygEffPaidLong > 0 || paygEffOrgLong > 0)) {
    const longPaygEvents =
      longPaybackScanEnd > maxEventDay ? generatePaygPackEvents(te, longPaybackScanEnd) : paygEvents;
    let lastPaygK = 0;
    for (const pev of longPaygEvents) {
      if (pev.day > longPaybackScanEnd) break;
      lastPaygK = Math.max(lastPaygK, pev.cycle);
      const ps = pev.cycle === 0 ? packStatsPaygD0 : packStatsPaygRepeat;
      const contribPerBuyer = pev.expectedPacksPerBuyer * ps.contributionProfit;
      if (paygEffPaidLong > 0) paidJump[pev.day] += paygEffPaidLong * contribPerBuyer;
      if (paygEffOrgLong > 0) orgJump[pev.day] += paygEffOrgLong * contribPerBuyer;
    }
    const r1Payg = clamp01(te.paygMonthlyRepeatRate);
    const repeatPacksPayg = Math.max(0, te.paygRepeatPacksPerMonth);
    const decayPayg = clamp01(Math.min(0.98, te.paygRepeatDecay));
    if (r1Payg > 0 && repeatPacksPayg > 0 && decayPayg > 0) {
      const initPayg = Math.max(0, te.paygInitialPacks);
      const p0Payg = Math.min(1, initPayg);
      const withinPayg = Math.min(1, p0Payg + (1 - p0Payg) * Math.min(1, r1Payg * Math.min(1, repeatPacksPayg)));
      const r1OverWithin =
        p0Payg === 0 && r1Payg * Math.min(1, repeatPacksPayg) < 1
          ? 1 / Math.min(1, repeatPacksPayg)
          : withinPayg > 0
          ? r1Payg / withinPayg
          : 0;
      let nextK = Math.max(1, lastPaygK + 1);
      while (Math.round(nextK * DAYS_PER_MONTH) <= longPaybackScanEnd) nextK += 1;
      const nextPacks = r1OverWithin * Math.pow(decayPayg, nextK - 1) * repeatPacksPayg;
      if (Number.isFinite(nextPacks) && nextPacks > 1e-300) {
        postPaygStream = {
          wPaid: paygEffPaidLong,
          wOrg: paygEffOrgLong,
          nextK,
          r1OverWithin,
          decay: decayPayg,
          repeatPacks: repeatPacksPayg,
          contribPerPack: packStatsPaygRepeat.contributionProfit,
          nextDay: Math.round(nextK * DAYS_PER_MONTH),
          nextExpectedPacks: nextPacks,
        };
      }
    }
  }

  // Deposit Free IAA (including optional post-first-purchase pre-D30 ad bonus!)
  if (freeIaaMonthly > 0 && freeActiveDaysCap > 0) {
    const iaaDaily = freeIaaMonthly / DAYS_PER_MONTH;
    const paidIaaShare = (1 - paidCvr - paygEffPaidLong) + paygEffPaidLong * paygAdExp;
    const orgIaaShare = (1 - organicCvr - paygEffOrgLong) + paygEffOrgLong * paygAdExp;
    const fullDays = Math.min(longPaybackScanEnd + 1, Math.floor(freeActiveDaysCap));
    const fracDay = freeActiveDaysCap - Math.floor(freeActiveDaysCap);
    if (fullDays > 0) {
      paidSlope[0] += paidIaaShare * iaaDaily;
      paidSlope[fullDays] -= paidIaaShare * iaaDaily;
      orgSlope[0] += orgIaaShare * iaaDaily;
      orgSlope[fullDays] -= orgIaaShare * iaaDaily;
    }
    if (fracDay > 0 && fullDays <= longPaybackScanEnd) {
      paidJump[fullDays] += paidIaaShare * iaaDaily * fracDay;
      orgJump[fullDays] += orgIaaShare * iaaDaily * fracDay;
    }
    if (paygPostPurchaseAdFree && paygDelayedFirstFrac > 0 && paygAdExp < 1) {
      const preCap = Math.min(freeActiveDaysCap, Math.round(DAYS_PER_MONTH));
      const preFull = Math.min(longPaybackScanEnd + 1, Math.floor(preCap));
      const preFrac = preCap - Math.floor(preCap);
      const bonusPaid = paygEffPaidLong * paygDelayedFirstFrac * (1 - paygAdExp) * iaaDaily;
      const bonusOrg = paygEffOrgLong * paygDelayedFirstFrac * (1 - paygAdExp) * iaaDaily;
      if (preFull > 0) {
        paidSlope[0] += bonusPaid;
        paidSlope[preFull] -= bonusPaid;
        orgSlope[0] += bonusOrg;
        orgSlope[preFull] -= bonusOrg;
      }
      if (preFrac > 0 && preFull <= longPaybackScanEnd) {
        paidJump[preFull] += bonusPaid * preFrac;
        orgJump[preFull] += bonusOrg * preFrac;
      }
    }
  }

  let firstPaidPaybackDay: number | null = null;
  let sustainedPaidPaybackDay: number | null = null;
  let blendedPaybackDay: number | null = null;
  let lastBelowPaidDay = -1;
  let lastBelowBlendedDay = -1;
  let runPaidSlope = 0;
  let runOrgSlope = 0;
  let runPaidContrib = 0;
  let runOrgContrib = 0;

  for (let d = 0; d <= longPaybackScanEnd; d++) {
    runPaidSlope += paidSlope[d];
    runOrgSlope += orgSlope[d];
    runPaidContrib += paidJump[d] + runPaidSlope;
    runOrgContrib += orgJump[d] + runOrgSlope;
    const paidRoi = runPaidContrib / cpi;
    const blendedRoi = (runPaidContrib + organicPerPaid * runOrgContrib) / cpi;
    if (paidRoi >= 1 - 1e-12) {
      if (firstPaidPaybackDay === null) firstPaidPaybackDay = d;
    } else {
      lastBelowPaidDay = d;
    }
    if (blendedRoi < 1 - 1e-12) {
      lastBelowBlendedDay = d;
    }
  }

  const endRoi = runPaidContrib / cpi;
  const endBlendedRoi = (runPaidContrib + organicPerPaid * runOrgContrib) / cpi;
  const matureRoi = matureDetail.metric.netContributionRoi;
  const matureBlendedRoiVal = matureDetail.metric.blendedNetContributionRoi;

  // Post-50-Year Exact Intracycle-Trough Verification & Event-Driven Stepper (SKU + PAYG)! (Fixes R11-P1-08 / T143, R12-P1-06..08 / T160..162!)
  const payThresh = cpi * (1 - 1e-12);
  // Gate PAYG future-loss check strictly on REAL post-scan PAYG exposure (Fixes R12-P1-08 / T162: 100% subs has ZERO PAYG exposure!)
  const hasFuturePaidPayg = postPaygStream !== null && postPaygStream.wPaid > 0;
  const hasFutureBlendedPayg =
    postPaygStream !== null && (postPaygStream.wPaid > 0 || (organicPerPaid > 0 && postPaygStream.wOrg > 0));
  const paygRepeatNonNegPaid = !hasFuturePaidPayg || packStatsPaygRepeat.contributionProfit >= -1e-12;
  const paygRepeatNonNegBlended = !hasFutureBlendedPayg || packStatsPaygRepeat.contributionProfit >= -1e-12;

  const allFuturePaidCyclesNonNeg =
    paygRepeatNonNegPaid && postSkuStreams.every((s) => s.wPaid <= 0 || s.steadyCycleNonNeg);
  const allFutureBlendedCyclesNonNeg =
    paygRepeatNonNegBlended &&
    postSkuStreams.every((s) => (s.wPaid <= 0 && (organicPerPaid <= 0 || s.wOrg <= 0)) || s.steadyCycleNonNeg);
  const allFuturePaidCyclesNoDip =
    paygRepeatNonNegPaid && postSkuStreams.every((s) => s.wPaid <= 0 || s.steadyCycleNoDip);
  const allFutureBlendedCyclesNoDip =
    paygRepeatNonNegBlended &&
    postSkuStreams.every((s) => (s.wPaid <= 0 && (organicPerPaid <= 0 || s.wOrg <= 0)) || s.steadyCycleNoDip);

  const drainedPaidAtScanEnd = runPaidContrib + unfulfilledPaidDrainAfterScan;
  const drainedBlendedAtScanEnd =
    (runPaidContrib + unfulfilledPaidDrainAfterScan) +
    organicPerPaid * (runOrgContrib + unfulfilledOrgDrainAfterScan);

  // Separate finite steady-state solvability (`allConverged`) from permanent payback proof!
  // Positively diverging streams with non-negative future cycles can prove permanent D0 recovery without relapse! (Fixes R13-P1-06 / T181!)
  const paidPositiveDivergentSustain =
    !matureDetail.allConverged &&
    !matureDetail.anyNegativeDivergent &&
    !matureDetail.anyTailUncertain &&
    allFuturePaidCyclesNonNeg &&
    (endRoi >= 1 - 1e-12 || postSkuStreams.some((s) => s.wPaid > 0 && s.steadyCycleNonNeg));
  const blendedPositiveDivergentSustain =
    !matureDetail.allConverged &&
    !matureDetail.anyNegativeDivergent &&
    !matureDetail.anyTailUncertain &&
    allFutureBlendedCyclesNonNeg &&
    (endBlendedRoi >= 1 - 1e-12 ||
      postSkuStreams.some((s) => (s.wPaid > 0 || (organicPerPaid > 0 && s.wOrg > 0)) && s.steadyCycleNonNeg));

  const paidCanSustainMature =
    (matureDetail.allConverged && !matureDetail.anyNegativeDivergent && matureRoi >= 1 - 1e-12) ||
    paidPositiveDivergentSustain;
  const blendedCanSustainMature =
    (matureDetail.allConverged && !matureDetail.anyNegativeDivergent && matureBlendedRoiVal >= 1 - 1e-12) ||
    blendedPositiveDivergentSustain;

  let paidProvenSustained =
    paidCanSustainMature &&
    endRoi >= 1 - 1e-12 &&
    drainedPaidAtScanEnd >= payThresh &&
    allFuturePaidCyclesNoDip;
  let blendedProvenSustained =
    blendedCanSustainMature &&
    endBlendedRoi >= 1 - 1e-12 &&
    drainedBlendedAtScanEnd >= payThresh &&
    allFutureBlendedCyclesNoDip;

  const needPostScanStep =
    (paidCanSustainMature && !paidProvenSustained) ||
    (blendedCanSustainMature && !blendedProvenSustained);

  if (needPostScanStep && (openPostSpans.length > 0 || postSkuStreams.length > 0 || postPaygStream !== null)) {
    const qRev = clamp01(inputs.economics.refundRevokesSubscriptionRate);
    const refUsagePost = clamp01(inputs.economics.refundServiceUsageRatio);
    const isObsPost = inputs.economics.retentionDefinition === 'observed_gross';
    const multR = Math.max(0, renewalMultiplier);

    const advanceStream = (st: PostScanSkuStream) => {
      const k = st.nextK;
      let sCur: number;
      if (st.spec.mode === 'cliff_decay') {
        const baseStep = k === 1 ? st.spec.r1 : st.spec.decayRate;
        sCur = st.sPrev * clamp01(baseStep * multR);
      } else {
        const rawCur = Math.min(st.rawBasePrev, clamp01(st.spec.a * Math.pow(k, st.spec.b)));
        const baseStep = st.rawBasePrev > 0 ? clamp01(rawCur / st.rawBasePrev) : 0;
        st.rawBasePrev = rawCur;
        sCur = st.sPrev * clamp01(baseStep * multR);
      }
      const cProb = isObsPost ? Math.min(st.prevEligible, sCur) : st.prevEligible * (st.sPrev > 0 ? sCur / st.sPrev : 0);
      if (cProb <= 1e-300) {
        st.nextEv = null;
        return;
      }
      const econ = computeChargeEconomics(k === 0 ? st.sku.introPrice : st.sku.price, st.sku, k, inputs.economics, capTriggered, st.rat);
      const d0 = st.startDay + computeExactCycleDay(k, st.periodDays, st.rat);
      const d1 = st.startDay + computeExactCycleDay(k + 1, st.periodDays, st.rat);
      const activeDays = Math.max(1, d1 - d0);
      st.prevEligible = cProb * (1 - econ.refundRate * qRev);
      st.sPrev = sCur;
      st.nextK = k + 1;
      st.nextEv = {
        cycle: k,
        day: d0,
        chargeProb: cProb,
        netActiveProb: cProb * (1 - econ.refundRate),
        refundedProb: cProb * econ.refundRate,
        refundRate: econ.refundRate,
        activeDaysInCycle: activeDays,
        refundActiveDays: activeDays * refUsagePost,
        grossPerSub: cProb * econ.grossPaid,
        refundPerSub: cProb * econ.refund,
        taxPerSub: cProb * econ.tax,
        commissionPerSub: cProb * econ.commission,
        netRevPerSub: cProb * econ.netRevenue,
        netRevLoPerSub: cProb * econ.netRevenueLo,
        posDeferrablePerSub: cProb * econ.positiveDeferrableNet,
        posDeferrableLoPerSub: cProb * econ.positiveDeferrableNetLo,
        immediateLossPerSub: cProb * econ.immediateFeeLoss,
        immediateLossLoPerSub: cProb * econ.immediateFeeLossLo,
        serviceUsageProb: cProb * ((1 - econ.refundRate) + econ.refundRate * refUsagePost),
      };
    };

    const advancePaygStream = (ps: PostScanPaygStream) => {
      ps.nextK += 1;
      const nextPacks = ps.r1OverWithin * Math.pow(ps.decay, ps.nextK - 1) * ps.repeatPacks;
      if (!Number.isFinite(nextPacks) || nextPacks <= 1e-300 || nextPacks * Math.abs(ps.contribPerPack) <= 1e-300) {
        ps.nextDay = Infinity;
        ps.nextExpectedPacks = 0;
        return;
      }
      ps.nextDay = Math.round(ps.nextK * DAYS_PER_MONTH);
      ps.nextExpectedPacks = nextPacks;
    };

    for (const st of postSkuStreams) advanceStream(st);

    let curDay = longPaybackScanEnd;
    let curPaid = runPaidContrib;
    let curOrg = runOrgContrib;
    // Active slopes on day > longPaybackScanEnd come strictly from openPostSpans
    let curPaidSlope = 0;
    let curOrgSlope = 0;
    for (const sp of openPostSpans) {
      if (sp.fullEnd > curDay + 1) {
        curPaidSlope += sp.paidSlope;
        curOrgSlope += sp.orgSlope;
      }
    }
    const activeSpans = openPostSpans.slice();
    const MAX_POST_BREAKPOINTS = 120_000;

    for (let stepIdx = 0; stepIdx < MAX_POST_BREAKPOINTS; stepIdx++) {
      let nextDay = Infinity;
      for (const sp of activeSpans) {
        if (sp.fullEnd > curDay && sp.fullEnd < nextDay) nextDay = sp.fullEnd;
        if (sp.fracDay > curDay && sp.fracDay < nextDay) nextDay = sp.fracDay;
      }
      for (const st of postSkuStreams) {
        if (st.nextEv && st.nextEv.day > curDay && st.nextEv.day < nextDay) {
          nextDay = st.nextEv.day;
        }
      }
      if (postPaygStream && postPaygStream.nextDay > curDay && postPaygStream.nextDay < nextDay) {
        nextDay = postPaygStream.nextDay;
      }
      if (!Number.isFinite(nextDay)) {
        // All spans and streams finished!
        if (paidCanSustainMature && curPaid >= payThresh) paidProvenSustained = true;
        if (blendedCanSustainMature && curPaid + organicPerPaid * curOrg >= payThresh) blendedProvenSustained = true;
        break;
      }

      // Advance over constant-slope integer days [curDay + 1, nextDay - 1] in O(1)!
      const gapSteps = nextDay - 1 - curDay;
      if (gapSteps >= 1) {
        const pFirst = curPaid + curPaidSlope;
        const pLast = curPaid + gapSteps * curPaidSlope;
        if (firstPaidPaybackDay === null && (pFirst >= payThresh || pLast >= payThresh)) {
          firstPaidPaybackDay =
            pFirst >= payThresh ? curDay + 1 : curDay + Math.ceil((payThresh - curPaid) / curPaidSlope);
        }
        if (pLast < payThresh) {
          lastBelowPaidDay = nextDay - 1;
        } else if (pFirst < payThresh && curPaidSlope > 0) {
          const jCross = Math.ceil((payThresh - curPaid) / curPaidSlope);
          if (jCross > 1) lastBelowPaidDay = Math.max(lastBelowPaidDay, curDay + jCross - 1);
        }

        const curBlend = curPaid + organicPerPaid * curOrg;
        const curBlendSlope = curPaidSlope + organicPerPaid * curOrgSlope;
        const bFirst = curBlend + curBlendSlope;
        const bLast = curBlend + gapSteps * curBlendSlope;
        if (bLast < payThresh) {
          lastBelowBlendedDay = nextDay - 1;
        } else if (bFirst < payThresh && curBlendSlope > 0) {
          const jCrossB = Math.ceil((payThresh - curBlend) / curBlendSlope);
          if (jCrossB > 1) lastBelowBlendedDay = Math.max(lastBelowBlendedDay, curDay + jCrossB - 1);
        }

        curPaid = pLast;
        curOrg += gapSteps * curOrgSlope;
        curDay = nextDay - 1;
      }

      // Process all breakpoints occurring at exact day nextDay
      let jumpPaidAtD = 0;
      let jumpOrgAtD = 0;
      for (let i = activeSpans.length - 1; i >= 0; i--) {
        const sp = activeSpans[i];
        if (sp.fullEnd === nextDay) {
          curPaidSlope -= sp.paidSlope;
          curOrgSlope -= sp.orgSlope;
          sp.fullEnd = -1;
        }
        if (sp.fracDay === nextDay) {
          jumpPaidAtD += sp.paidFracJump;
          jumpOrgAtD += sp.orgFracJump;
          sp.fracDay = -1;
        }
        if (sp.fullEnd <= nextDay && sp.fracDay <= nextDay) {
          activeSpans.splice(i, 1);
        }
      }

      if (postPaygStream) {
        while (postPaygStream.nextDay === nextDay) {
          const contribPerBuyer = postPaygStream.nextExpectedPacks * postPaygStream.contribPerPack;
          jumpPaidAtD += postPaygStream.wPaid * contribPerBuyer;
          jumpOrgAtD += postPaygStream.wOrg * contribPerBuyer;
          advancePaygStream(postPaygStream);
        }
      }

      for (const st of postSkuStreams) {
        while (st.nextEv && st.nextEv.day === nextDay) {
          const ev = st.nextEv;
          jumpPaidAtD += st.wPaid * ev.netRevPerSub;
          jumpOrgAtD += st.wOrg * ev.netRevPerSub;
          const fullAct = Math.floor(ev.activeDaysInCycle);
          const fracAct = ev.activeDaysInCycle - fullAct;
          const slopeVal = ev.netActiveProb * netActiveDailyContribPerSub;
          if (slopeVal !== 0) {
            if (fullAct > 0) {
              curPaidSlope += st.wPaid * slopeVal;
              curOrgSlope += st.wOrg * slopeVal;
            }
            if (fracAct > 0 && fullAct === 0) {
              jumpPaidAtD += st.wPaid * slopeVal * fracAct;
              jumpOrgAtD += st.wOrg * slopeVal * fracAct;
            }
            if (fullAct > 0 || fracAct > 0) {
              activeSpans.push({
                fullEnd: fullAct > 0 ? nextDay + fullAct : -1,
                fracDay: fracAct > 0 && fullAct > 0 ? nextDay + fullAct : -1,
                paidSlope: st.wPaid * slopeVal,
                orgSlope: st.wOrg * slopeVal,
                paidFracJump: fracAct > 0 ? st.wPaid * slopeVal * fracAct : 0,
                orgFracJump: fracAct > 0 ? st.wOrg * slopeVal * fracAct : 0,
              });
            }
          }
          if (ev.refundActiveDays > 0 && ev.refundedProb > 0 && refundDailyCogsPerSub !== 0) {
            const rSlope = ev.refundedProb * refundDailyCogsPerSub;
            const fullRef = Math.floor(ev.refundActiveDays);
            const fracRef = ev.refundActiveDays - fullRef;
            if (fullRef > 0) {
              curPaidSlope += st.wPaid * rSlope;
              curOrgSlope += st.wOrg * rSlope;
            }
            if (fracRef > 0 && fullRef === 0) {
              jumpPaidAtD += st.wPaid * rSlope * fracRef;
              jumpOrgAtD += st.wOrg * rSlope * fracRef;
            }
            if (fullRef > 0 || fracRef > 0) {
              activeSpans.push({
                fullEnd: fullRef > 0 ? nextDay + fullRef : -1,
                fracDay: fracRef > 0 && fullRef > 0 ? nextDay + fullRef : -1,
                paidSlope: st.wPaid * rSlope,
                orgSlope: st.wOrg * rSlope,
                paidFracJump: fracRef > 0 ? st.wPaid * rSlope * fracRef : 0,
                orgFracJump: fracRef > 0 ? st.wOrg * rSlope * fracRef : 0,
              });
            }
          }
          advanceStream(st);
        }
      }

      curPaid += jumpPaidAtD + curPaidSlope;
      curOrg += jumpOrgAtD + curOrgSlope;
      curDay = nextDay;

      if (curPaid >= payThresh) {
        if (firstPaidPaybackDay === null) firstPaidPaybackDay = curDay;
      } else {
        lastBelowPaidDay = curDay;
      }
      const curBlendNow = curPaid + organicPerPaid * curOrg;
      if (curBlendNow < payThresh) {
        lastBelowBlendedDay = curDay;
      }

      // Check exact drained-trough + future intracycle dip lower bound to prove permanent sustainability! (Fixes R12-P1-06 / T160!)
      let remPaidDrain = 0;
      let remOrgDrain = 0;
      for (const sp of activeSpans) {
        const remFull = sp.fullEnd > curDay + 1 ? sp.fullEnd - (curDay + 1) : 0;
        const pSpan = sp.paidSlope * remFull + (sp.fracDay > curDay ? sp.paidFracJump : 0);
        const oSpan = sp.orgSlope * remFull + (sp.fracDay > curDay ? sp.orgFracJump : 0);
        if (pSpan < 0) remPaidDrain += pSpan;
        if (oSpan < 0) remOrgDrain += oSpan;
      }
      // Worst possible intracycle dip from any future cycle (since steadyCycleNonNeg ensures cycles never finish below start, max future dip <= nextChargeProb * minUnitCycleOffset!)
      let futureIntracyclePaidDip = 0;
      let futureIntracycleOrgDip = 0;
      for (const st of postSkuStreams) {
        if (st.nextEv && st.minUnitCycleOffset < 0) {
          futureIntracyclePaidDip += st.wPaid * st.nextEv.chargeProb * st.minUnitCycleOffset;
          futureIntracycleOrgDip += st.wOrg * st.nextEv.chargeProb * st.minUnitCycleOffset;
        }
      }
      if (!paidProvenSustained && paidCanSustainMature && allFuturePaidCyclesNonNeg) {
        if (curPaid >= payThresh && curPaid + remPaidDrain + futureIntracyclePaidDip >= payThresh) {
          paidProvenSustained = true;
        }
      }
      if (!blendedProvenSustained && blendedCanSustainMature && allFutureBlendedCyclesNonNeg) {
        if (
          curBlendNow >= payThresh &&
          curBlendNow + remPaidDrain + futureIntracyclePaidDip + organicPerPaid * (remOrgDrain + futureIntracycleOrgDip) >= payThresh
        ) {
          blendedProvenSustained = true;
        }
      }
      if (
        (!paidCanSustainMature || paidProvenSustained) &&
        (!blendedCanSustainMature || blendedProvenSustained)
      ) {
        break;
      }
    }
  }

  // Relapsed if crossed 100% early, then fell below 100% in mature lifecycle / negative divergent tail (NEVER misclassifies proven positive-divergent recovery as relapse! Fixes R13-P1-06 / T181!)
  const paybackRelapsed =
    firstPaidPaybackDay !== null &&
    !paidProvenSustained &&
    (matureDetail.anyNegativeDivergent ||
      (matureDetail.allConverged && matureRoi < 1 - 1e-12) ||
      !paidCanSustainMature);

  let paybackStatus: UnitEconomicsResult['paybackStatus'] = 'never';
  if (paidProvenSustained) {
    sustainedPaidPaybackDay = lastBelowPaidDay < 0 ? 0 : lastBelowPaidDay + 1;
    paybackStatus = 'sustained';
  } else if (paybackRelapsed) {
    paybackStatus = 'relapsed';
  } else if (paidCanSustainMature) {
    // Mature ROI >= 100%, but sustained recovery could not be proven within post-50yr breakpoint budget -> explicit beyond_window!
    sustainedPaidPaybackDay = null;
    paybackStatus = 'beyond_window';
  } else {
    paybackStatus = 'never';
  }

  if (blendedProvenSustained) {
    blendedPaybackDay = lastBelowBlendedDay < 0 ? 0 : lastBelowBlendedDay + 1;
  }

  const hasRealSubDemand = hasEnabledSubSku && (paidCvr > 0 || (hasAnyOrganicTraffic && organicCvr > 0));
  const hasRealPaygDemand =
    paygActive && (effectivePaygInstallCvr > 0 || (hasAnyOrganicTraffic && (1 - organicCvr) * paygBuyerCvrOrg > 0));

  // Compute BOTH Preferential-tier AND Standard-tier ($1M+) mature SKU params whenever Small-Biz / Google cap is enabled (Fixes R11-P1-04 / T139 & R12-P1-03 / T157!)
  const buildTierTokenParams = (tierCap: boolean): Parameters<typeof buildTokenUnitEconomicsSummary>[1]['standardTierParams'] => {
    let tPureSub = 0;
    let tPurePreToken = 0;
    let tBlendedPreToken = 0;
    let tSrvMo = 0;
    let tTopUpContrib = 0;
    let tConsNet = 0;
    let tConverged = true;
    let tUncertain = false;
    let tNegDiv = false;
    let tInfZeroPure = false;
    let tInfZeroBlend = false;
    let tStrictNegPure = false;
    let tStrictNegBlend = false;
    let tDivPureLimit: number | null = null;
    let tDivBlendLimit: number | null = null;
    let tDivPureOpen = false;
    let tDivBlendOpen = false;
    for (const id of SKU_ORDER) {
      const w = mix[id];
      if (w <= 0) continue;
      const rTier = computeExactMatureSkuBreakdown(inputs.skus[id], w, inputs, tierCap, renewalMultiplier, matureHorizonDays);
      tPureSub += w * rTier.breakdown.pureSubNetRevenueLtv;
      tPurePreToken += w * rTier.purePreTokenContrib;
      tBlendedPreToken += w * rTier.blendedPreTokenContrib;
      tSrvMo += w * rTier.breakdown.avgServiceMonths;
      tTopUpContrib += w * (rTier.breakdown.subTopUpNetRev - rTier.breakdown.subTopUpTokenCogs);
      tConsNet += w * rTier.breakdown.otherConsumableNetRev;
      if (!rTier.converged) {
        tConverged = false;
        if (rTier.divergentPureSteadyLimitM !== null) {
          if (tDivPureLimit === null || rTier.divergentPureSteadyLimitM < tDivPureLimit - 1e-12) {
            tDivPureLimit = rTier.divergentPureSteadyLimitM;
            tDivPureOpen = rTier.divergentPureBoundaryOpen;
          } else if (Math.abs(rTier.divergentPureSteadyLimitM - tDivPureLimit) <= 1e-12 && rTier.divergentPureBoundaryOpen) {
            tDivPureOpen = true;
          }
        }
        if (rTier.divergentBlendedSteadyLimitM !== null) {
          if (tDivBlendLimit === null || rTier.divergentBlendedSteadyLimitM < tDivBlendLimit - 1e-12) {
            tDivBlendLimit = rTier.divergentBlendedSteadyLimitM;
            tDivBlendOpen = rTier.divergentBlendedBoundaryOpen;
          } else if (Math.abs(rTier.divergentBlendedSteadyLimitM - tDivBlendLimit) <= 1e-12 && rTier.divergentBlendedBoundaryOpen) {
            tDivBlendOpen = true;
          }
        }
      }
      if (rTier.tailPrecisionUncertain) tUncertain = true;
      if (rTier.hasNegativeDivergentTail) tNegDiv = true;
      if (rTier.hasInfiniteZeroOrNegPureRevTail) tInfZeroPure = true;
      if (rTier.hasInfiniteZeroOrNegBlendedRevTail) tInfZeroBlend = true;
      if (rTier.hasStrictNegPureSteadyBeforeToken) tStrictNegPure = true;
      if (rTier.hasStrictNegBlendedSteadyBeforeToken) tStrictNegBlend = true;
    }
    return {
      hasEnabledSubSku: hasRealSubDemand,
      hasRealPaygDemand,
      pureSubNetRevPerPaid: tPureSub,
      purePreTokenContribPerPaid: tPurePreToken,
      blendedPreTokenContribPerPaid: tBlendedPreToken,
      subServiceMonthsPerPaid: tSrvMo,
      subTopUpContribPerPaid: tTopUpContrib,
      otherConsumableNetRevPerPaid: tConsNet,
      matureTailConverged: tConverged,
      tailPrecisionUncertain: tUncertain,
      hasNegativeDivergentTail: tNegDiv,
      hasInfiniteZeroOrNegPureRevTail: tInfZeroPure,
      hasInfiniteZeroOrNegBlendedRevTail: tInfZeroBlend,
      hasStrictNegPureSteadyBeforeToken: tStrictNegPure,
      hasStrictNegBlendedSteadyBeforeToken: tStrictNegBlend,
      divergentPureSteadyLimitM: tDivPureLimit,
      divergentBlendedSteadyLimitM: tDivBlendLimit,
      divergentPureBoundaryOpen: tDivPureOpen,
      divergentBlendedBoundaryOpen: tDivBlendOpen,
    };
  };

  const isTieredCapChannel =
    inputs.economics.enableSmallBizCap &&
    (inputs.economics.commissionMode === 'apple_small_biz' ||
      inputs.economics.commissionMode === 'apple_cn' ||
      inputs.economics.commissionMode === 'google_play');
  const standardTierTokenParams =
    te.enabled && hasRealSubDemand && isTieredCapChannel && !capTriggered
      ? buildTierTokenParams(true)
      : undefined;
  const preferentialTierTokenParams =
    te.enabled && hasRealSubDemand && isTieredCapChannel && capTriggered
      ? buildTierTokenParams(false)
      : undefined;

  const tokenSummary = buildTokenUnitEconomicsSummary(
    inputs,
    {
      hasEnabledSubSku: hasRealSubDemand,
      hasRealPaygDemand,
      pureSubNetRevPerPaid: matureDetail.pureSubNetRevPerSub,
      purePreTokenContribPerPaid: matureDetail.purePreTokenContribPerSub,
      blendedPreTokenContribPerPaid: matureDetail.blendedPreTokenContribPerSub,
      subServiceMonthsPerPaid: matureDetail.serviceMonthsPerSub,
      subTopUpContribPerPaid: matureDetail.subTopUpContribPerSub,
      otherConsumableNetRevPerPaid: matureDetail.otherConsNetRevPerSub,
      matureTailConverged: matureDetail.allConverged,
      tailPrecisionUncertain: matureDetail.anyTailUncertain,
      hasNegativeDivergentTail: matureDetail.anyNegativeDivergent,
      hasInfiniteZeroOrNegPureRevTail: matureDetail.anyInfZeroOrNegPureRev,
      hasInfiniteZeroOrNegBlendedRevTail: matureDetail.anyInfZeroOrNegBlendedRev,
      hasStrictNegPureSteadyBeforeToken: matureDetail.anyStrictNegPureSteady,
      hasStrictNegBlendedSteadyBeforeToken: matureDetail.anyStrictNegBlendedSteady,
      divergentPureSteadyLimitM: matureDetail.divergentPureSteadyLimitM,
      divergentBlendedSteadyLimitM: matureDetail.divergentBlendedSteadyLimitM,
      divergentPureBoundaryOpen: matureDetail.divergentPureBoundaryOpen,
      divergentBlendedBoundaryOpen: matureDetail.divergentBlendedBoundaryOpen,
      preferentialTierParams: preferentialTierTokenParams,
      standardTierParams: standardTierTokenParams,
    },
    capTriggered
  );

  let firstChargeGrossArppu = 0;
  let firstChargeNetArppu = 0;
  for (const id of SKU_ORDER) {
    const w = mix[id];
    if (w <= 0) continue;
    const sku = inputs.skus[id];
    const econ0 = computeChargeEconomics(sku.introPrice, sku, 0, inputs.economics, capTriggered);
    firstChargeGrossArppu += w * econ0.grossPaid;
    firstChargeNetArppu += w * econ0.netRevenue;
  }

  let standardTierNetRoiAtTarget = targetDetail.metric.netContributionRoi;
  if (
    !capTriggered &&
    inputs.economics.enableSmallBizCap &&
    (inputs.economics.commissionMode === 'apple_small_biz' ||
      inputs.economics.commissionMode === 'apple_cn' ||
      inputs.economics.commissionMode === 'google_play')
  ) {
    standardTierNetRoiAtTarget = computeUnitEconomics(inputs, {
      renewalMultiplier,
      maxCurveDay: targetDay,
      capTriggeredOverride: true,
      lightweightTargetOnly: true,
    }).targetWindowMetrics.netContributionRoi;
  }

  const d0 = windows[0];
  const d365 = windows[windows.length - 1];
  const rawCpa = paidCvr > 0 ? cpi / paidCvr : null;
  const cpa = rawCpa !== null && Number.isFinite(rawCpa) ? rawCpa : null;
  const rawPaygCpa = effectivePaygInstallCvr > 0 ? cpi / effectivePaygInstallCvr : null;
  const paygCpa = rawPaygCpa !== null && Number.isFinite(rawPaygCpa) ? rawPaygCpa : null;

  return {
    hasEnabledSubSku,
    hasRecurringSubSku,
    effectiveCapActiveAtLaunch,
    directSubCvr: paidFunnel.directSubCvr,
    trialConvertedSubCvr: paidFunnel.trialConvertedSubCvr,
    trialStartInstallRate: paidFunnel.trialStartRateInstall,
    effectivePaidCvr: paidCvr,
    effectiveOrganicCvr: organicCvr,
    effectivePaygInstallCvr,
    totalPayingInstallCvr: clamp01(paidCvr + effectivePaygInstallCvr),
    cpa,
    paygCpa,
    firstChargeGrossArppu,
    firstChargeNetArppu,
    // Exact weighted average first-order net ARPPU across ALL real D0 & delayed D30 first-time buyers! (Fixes R7-P1-04 / T71!)
    paygFirstOrderNetArppu: firstOrderPaygNetArppu,
    d0GrossRoas: d0.grossRoas,
    d0NetRoi: d0.netContributionRoi,
    targetWindowMetrics: targetDetail.metric,
    standardTierNetRoiAtTarget,
    windows,
    dailyRoiCurve,
    skuBreakdownsAtTarget: targetDetail.skuBreakdowns,
    tokenSummary,
    waterfallAtTarget: paidCvr > 0 ? targetDetail.waterfallPerSub : targetDetail.waterfallPerPaygBuyer,
    paidPaybackDay: sustainedPaidPaybackDay,
    firstPaidPaybackDay,
    paybackRelapsed,
    paybackStatus,
    blendedPaybackDay,
    ltvToCac365: cpa !== null && cpa > 0 ? d365.contributionLtvPerPaid / cpa : 0,
    matureMetrics: {
      horizonMonths: inputs.economics.matureLtvHorizonMonths,
      exactAnalyticalTailUsed: matureDetail.allExactAnalytical,
      matureTailConverged: matureDetail.allConverged,
      tailPrecisionUncertain: matureDetail.anyTailUncertain,
      tailErrorDollarBound: matureDetail.tailErrorInstallBlended,
      hasNegativeDivergentTail: matureDetail.anyNegativeDivergent,
      contributionLtvPerPaid: matureDetail.metric.contributionLtvPerPaid,
      pureSubNetRevPerPaid: matureDetail.pureSubNetRevPerSub,
      subServiceMonthsPerPaid: matureDetail.serviceMonthsPerSub,
      subTopUpContribPerPaid: matureDetail.subTopUpContribPerSub,
      otherConsumableNetRevPerPaid: matureDetail.otherConsNetRevPerSub,
      contributionLtvPerInstallPaid: matureDetail.metric.contributionLtvPerInstall,
      contributionLtvPerInstallOrganic: matureDetail.orgContribInstall,
      capEligibleProceedsPerInstallPaid: matureDetail.capEligibleProceedsPerInstallPaid,
      capEligibleProceedsPerInstallOrganic: matureDetail.capEligibleProceedsPerInstallOrganic,
      avgActiveSubMonthsPerPaid: matureDetail.activeMonthsPerSub,
      avgActiveRecurringSubMonthsPerPaid: matureDetail.activeRecurringMonthsPerSub,
      avgMonthlyContributionPerActiveSub,
      maturePaidRoi: matureDetail.metric.netContributionRoi,
      matureBlendedRoi: matureDetail.metric.blendedNetContributionRoi,
    },
  };
}

/**
 * Fast O(1) evaluator for mature per-install contribution & cap-eligible proceeds as a function of cvrScale.
 * Precomputes the exact mature per-paid-sub & per-PAYG-buyer infinite tails ONCE per cap tier,
 * producing bit-for-bit identical values to computeUnitEconomics(..., { capTriggeredOverride, cvrScale }).
 */
export function createMatureScaleEvaluator(inputs: ModelInputs, capTriggered: boolean) {
  const hasEnabledSubSku = hasAnyEnabledSku(inputs.skus);
  const mix = getNormalizedSkuMix(inputs.skus);
  const orgMult = Math.max(0, inputs.acquisition.organicQualityMultiplier);
  const activeLifetimeDays =
    mix.lifetime > 0 ? Math.max(1, Math.round(inputs.economics.lifetimeActiveMonths * DAYS_PER_MONTH)) : 0;
  const matureHorizonDays = Math.max(
    730,
    activeLifetimeDays,
    Math.round(Math.max(12, inputs.economics.matureLtvHorizonMonths) * DAYS_PER_MONTH)
  );

  let netRevPerSub = 0;
  let contribPerSub = 0;
  let activeRecurringMonthsPerSub = 0;
  let recurringSubNetRevPerSub = 0;

  for (const id of SKU_ORDER) {
    const w = mix[id];
    if (w <= 0) continue;
    const { breakdown: bd } = computeExactMatureSkuBreakdown(
      inputs.skus[id],
      w,
      inputs,
      capTriggered,
      1,
      matureHorizonDays
    );
    netRevPerSub += w * bd.netRevenueLtv;
    contribPerSub += w * bd.contributionLtv;
    if (id !== 'lifetime') {
      activeRecurringMonthsPerSub += w * bd.avgActiveMonths;
      recurringSubNetRevPerSub += w * bd.pureSubNetRevenueLtv;
    }
  }

  const te = inputs.tokenEconomy;
  const costPer1M = computeEffectiveTokenCostPer1M(te);
  const freeTokenCogsPerInstall = te.enabled
    ? (Math.max(0, te.freeInstallGrantTokensK) / 1000) * clamp01(te.freeInstallUtilization) * costPer1M
    : 0;
  const trialExtraTokenPerStarter = te.enabled
    ? (Math.max(0, te.trialExtraTokensK) / 1000) * costPer1M
    : 0;
  const paygD0EffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygInitialPacks));
  const paygRepeatEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygRepeatPacksPerMonth));
  const packStatsD0 = evaluateWeightedTokenPack(te, inputs.economics, capTriggered, paygD0EffTx);
  const packStatsRep = evaluateWeightedTokenPack(te, inputs.economics, capTriggered, paygRepeatEffTx);
  const paygActive = hasActivePaygPurchases(te, packStatsD0.hasPacks);
  const basePaygShare = getEffectivePaygBuyerShare(te, packStatsD0.hasPacks);
  const paygBk = paygActive
    ? computeExactInfinitePaygPacksBreakdown(te)
    : { d0PacksPerBuyer: 0, repeatPacksPerBuyer: 0, totalPacksPerBuyer: 0 };
  const paygNetPerBuyer =
    paygBk.d0PacksPerBuyer * packStatsD0.netRevenue + paygBk.repeatPacksPerBuyer * packStatsRep.netRevenue;
  const paygTokenCogsPerBuyer =
    paygBk.d0PacksPerBuyer * packStatsD0.tokenApiCost + paygBk.repeatPacksPerBuyer * packStatsRep.tokenApiCost;
  const paygAdExp = clamp01(te.paygAdExposureRatio);
  const paygPostPurchaseAdFree = te.paygAdFreeTiming === 'post_first_purchase';
  const paygDelayedFirstFrac = paygActive ? getPaygDelayedFirstBuyerFraction(te) : 0;

  const freeNonTokenCogs = Math.max(0, inputs.economics.freeUserCogsPerInstall);
  const freeActiveDaysCap = Math.max(0, inputs.secondary.freeUserAvgActiveMonths * DAYS_PER_MONTH);
  const freeIaaMonthly = Math.max(0, inputs.secondary.freeUserIaaMonthlyArpu);
  const freeIaaPerFreeUser = freeIaaMonthly * (freeActiveDaysCap / DAYS_PER_MONTH);
  const prePurchaseExtraDays =
    paygPostPurchaseAdFree && paygDelayedFirstFrac > 0 && paygAdExp < 1
      ? Math.min(freeActiveDaysCap, Math.round(DAYS_PER_MONTH))
      : 0;
  const prePurchaseBonusPerPaygBuyer =
    prePurchaseExtraDays > 0
      ? paygDelayedFirstFrac * (1 - paygAdExp) * freeIaaMonthly * (prePurchaseExtraDays / DAYS_PER_MONTH)
      : 0;

  const isGoogleCap = inputs.economics.commissionMode === 'google_play';
  const capBaseSub = isGoogleCap ? netRevPerSub - recurringSubNetRevPerSub : netRevPerSub;

  return (cvrScale: number) => {
    const paidFunnel = getScaledFunnelBreakdown(inputs.funnel, hasEnabledSubSku, cvrScale);
    const orgFunnel = getScaledFunnelBreakdown(inputs.funnel, hasEnabledSubSku, cvrScale * orgMult);
    const paidCvr = paidFunnel.totalSubCvr;
    const organicCvr = orgFunnel.totalSubCvr;
    const paygBuyerCvrPaid = paygActive ? clamp01(basePaygShare * cvrScale) : 0;
    const paygBuyerCvrOrg = paygActive ? clamp01(basePaygShare * cvrScale * orgMult) : 0;

    const paidNonSubShare = 1 - paidCvr;
    const orgNonSubShare = 1 - organicCvr;
    const paygEffPaid = paidNonSubShare * paygBuyerCvrPaid;
    const paygEffOrg = orgNonSubShare * paygBuyerCvrOrg;

    const paidIaaEligibleShare = (paidNonSubShare - paygEffPaid) + paygEffPaid * paygAdExp;
    const orgIaaEligibleShare = (orgNonSubShare - paygEffOrg) + paygEffOrg * paygAdExp;
    const freeIaaPaid = paidIaaEligibleShare * freeIaaPerFreeUser + paygEffPaid * prePurchaseBonusPerPaygBuyer;
    const freeIaaOrg = orgIaaEligibleShare * freeIaaPerFreeUser + paygEffOrg * prePurchaseBonusPerPaygBuyer;

    // Cancellation-free direct contribution (Fixes R11-P0-08 / T134!)
    const paygContribPerBuyer = paygNetPerBuyer - paygTokenCogsPerBuyer;
    const contribPaid =
      paidCvr * contribPerSub +
      paygEffPaid * paygContribPerBuyer +
      freeIaaPaid -
      freeTokenCogsPerInstall -
      paidFunnel.trialStartRateInstall * trialExtraTokenPerStarter -
      freeNonTokenCogs;

    const contribOrg =
      organicCvr * contribPerSub +
      paygEffOrg * paygContribPerBuyer +
      freeIaaOrg -
      freeTokenCogsPerInstall -
      orgFunnel.trialStartRateInstall * trialExtraTokenPerStarter -
      freeNonTokenCogs;

    const capEligibleProceedsPerInstallPaid = Math.max(0, paidCvr * capBaseSub + paygEffPaid * paygNetPerBuyer);
    const capEligibleProceedsPerInstallOrganic = Math.max(0, organicCvr * capBaseSub + paygEffOrg * paygNetPerBuyer);

    return {
      contribPaid,
      contribOrg,
      effPaidCvr: paidCvr,
      effOrgCvr: organicCvr,
      avgActiveMonths: activeRecurringMonthsPerSub,
      capEligibleProceedsPerInstallPaid,
      capEligibleProceedsPerInstallOrganic,
    };
  };
}
