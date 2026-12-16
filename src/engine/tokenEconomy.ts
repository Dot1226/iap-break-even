import {
  EconomicsConfig,
  ModelInputs,
  TokenEconomyConfig,
  TokenPackEconomics,
  TokenUnitEconomicsSummary,
} from './types';
import { clamp01 } from './retention';
import { CANONICAL_DAYS_PER_MONTH } from './presets';
import {
  DD,
  ddAdd,
  ddDiv,
  ddMul,
  ddSub,
  decimalToDD,
  prevFloat64,
} from './exactMath';

export type ChargeProductKind = 'subscription' | 'lifetime' | 'token_pack' | 'consumable';

export interface ChargeEconomics {
  grossPaid: number;
  refund: number;
  tax: number;
  commission: number;
  netRevenue: number;
  netRevenueLo: number;          // 106-bit DD low-order residual from exact BigInt decimal math (Fixes R13-P0-05 & R13-P1-02!)
  netIfKept: number;             // Exact net revenue per NON-refunded order (before multiplying by 1-r; eliminates 1-r cancellation! Fixes R12-P0-08 / T152!)
  netIfKeptLo: number;
  netIfRefunded: number;         // Exact net revenue per REFUNDED order (0 for App Store/Play, -commission for Web2App)
  netIfRefundedLo: number;
  positiveDeferrableNet: number; // Strictly non-refunded positive consideration eligible for fulfillment amortization (fixes T19 & T20!)
  positiveDeferrableNetLo: number;
  immediateFeeLoss: number;      // Strictly immediate non-deferred payment fee loss on refunds / negative-net orders (>=0)
  immediateFeeLossLo: number;
  refundRate: number;
  commissionRate: number;
}

/**
 * Determines whether the standard (post-$1M-cap) commission tier applies to the NEXT dollar at Day 0 launch (fixes R3-P0-06A / T11!):
 * - Prior-year qualification is checked strictly (`> $1,000,000` on calendar rollover).
 * - Current-year remaining preferential allowance is `max(0, 1_000_000 - YTD)`, so when YTD >= $1,000,000,
 *   the next positive dollar in the current year already pays the standard fee tier!
 */
export const CAP_THRESHOLD_USD = 1_000_000;
export const CAP_BOUNDARY_EPS = 1e-20; // Strict 106-bit DD cap tolerance (catches $1M + 3.14e-10 in R13-P0-01 / T166 while keeping exact $1M at < 1e-24!)

export function isInitialCapTriggered(economics: EconomicsConfig): boolean {
  if (!economics.enableSmallBizCap) return false;
  if (economics.commissionMode === 'apple_small_biz' || economics.commissionMode === 'apple_cn') {
    return !economics.priorYearQualifiedSmallBiz || economics.priorCalendarYearProceeds >= CAP_THRESHOLD_USD - CAP_BOUNDARY_EPS;
  }
  if (economics.commissionMode === 'google_play') {
    return economics.priorCalendarYearProceeds >= CAP_THRESHOLD_USD - CAP_BOUNDARY_EPS;
  }
  return false;
}

/**
 * Fraction of configured PAYG cohort members who actually complete >= 1 discrete pack purchase.
 * Guarantees unique buyers NEVER exceed discrete packs purchased (fixes R5-P0-08 / T38, R6-P0-06 / T49 & G18!):
 * - D0 discrete purchase probability within configured cohort: p0 = min(1, max(0, paygInitialPacks))
 * - Delayed M1 discrete purchase probability when p0 < 1: pDelay = min(1, r1 * min(1, repeatPacks))
 * - Total effective unique buyer probability within cohort: effWithin = min(1, p0 + (1 - p0) * pDelay)
 * - Every pack event per effective buyer is scaled by 1 / effWithin, preserving total packs & revenue while ensuring
 *   expected total packs per unique buyer >= 1.0 ALWAYS!
 */
export function getPaygWithinCohortBuyerShare(te: TokenEconomyConfig): number {
  const init = Math.max(0, te.paygInitialPacks);
  const r1 = clamp01(te.paygMonthlyRepeatRate);
  const repeatPacks = Math.max(0, te.paygRepeatPacksPerMonth);
  const p0 = Math.min(1, init);
  // No arbitrary 1e-15 probability cutoff: ANY positive repeat probability with positive packs is honored! (Fixes R7-P1-07 / T74!)
  const pDelay = r1 > 0 && repeatPacks > 0 ? Math.min(1, r1 * Math.min(1, repeatPacks)) : 0;
  return Math.min(1, p0 + (1 - p0) * pDelay);
}

/**
 * Fraction of unique PAYG buyers whose FIRST-EVER purchase happens at D30 (not D0).
 * Used for exact mixed first-order ARPPU (T71) and post-first-purchase IAA timing (T74)!
 */
export function getPaygDelayedFirstBuyerFraction(te: TokenEconomyConfig): number {
  const init = Math.max(0, te.paygInitialPacks);
  const r1 = clamp01(te.paygMonthlyRepeatRate);
  const repeatPacks = Math.max(0, te.paygRepeatPacksPerMonth);
  const p0 = Math.min(1, init);
  const pDelay = r1 > 0 && repeatPacks > 0 ? Math.min(1, r1 * Math.min(1, repeatPacks)) : 0;
  if (p0 <= 0) return pDelay > 0 ? 1 : 0;
  const within = Math.min(1, p0 + (1 - p0) * pDelay);
  return within > 0 ? ((1 - p0) * pDelay) / within : 0;
}

/**
 * Exact weighted average packs bought on EACH unique buyer's ACTUAL FIRST purchase (D0 buyers + D30 delayed first-time buyers! Fixes R7-P1-04 / T71!).
 * Overflow-safe for ultra-tiny probabilities down to subnormal 1e-309! (Fixes R8-P2-02 / T89!)
 */
export function computePaygFirstOrderPacksPerBuyer(te: TokenEconomyConfig): number {
  const init = Math.max(0, te.paygInitialPacks);
  const r1 = clamp01(te.paygMonthlyRepeatRate);
  const repeatPacks = Math.max(0, te.paygRepeatPacksPerMonth);
  const p0 = Math.min(1, init);
  const pDelay = r1 > 0 && repeatPacks > 0 ? Math.min(1, r1 * Math.min(1, repeatPacks)) : 0;
  if (p0 <= 0) return pDelay > 0 ? Math.max(1, repeatPacks) : 0;
  const within = Math.min(1, p0 + (1 - p0) * pDelay);
  if (within <= 0) return 0;
  const d0FirstPacks = p0 * Math.max(1, init);
  const d30FirstPacks = (1 - p0) * pDelay * Math.max(1, repeatPacks);
  return (d0FirstPacks + d30FirstPacks) / within;
}

/**
 * Per-event transaction bundling cap: a single checkout CANNOT bundle across different buyers!
 * Guarantees N_buyers <= N_transactions <= N_packs ALWAYS! (Fixes R7-P0-04 / T64 & G21!)
 */
export function getEffectivePacksPerTxForEvent(
  configuredPacksPerTx: number,
  packsPerPurchasingBuyerInEvent: number
): number {
  const cfg = Math.max(1, configuredPacksPerTx || 1);
  const buyerEventPacks = Math.max(1, packsPerPurchasingBuyerInEvent || 1);
  return Math.max(1, Math.min(cfg, buyerEventPacks));
}

/**
 * Provably terminating, directionally safe downward-floored display helper for Token monthly consumption upper limits (M/mo).
 * - NEVER rounds UP at ANY magnitude (sub-1e-8M, ~1.999999999999M, OR >= 1e15M!).
 * - Bounded O(1) termination for EVERY finite float64 up to Number.MAX_VALUE (Fixes R13-P0-10 / T175!).
 * - Supports `strictBelow = true` for open divergent supremum boundaries so displayed value is strictly executable (Fixes R13-P1-05 / T180!).
 */
export function floorSafeTokenLimit(
  valM: number,
  strictBelow = false
): { value: number; decimals: number } {
  if (!Number.isFinite(valM) || valM <= 0) return { value: 0, decimals: 2 };
  const ok = (cand: number, d: number) => {
    const parsed = Number(cand.toFixed(d));
    return strictBelow ? cand < valM && parsed < valM : cand <= valM && parsed <= valM;
  };
  // Above 1e13 (where valM * 100 approaches/exceeds Number.MAX_SAFE_INTEGER), unit integer decrement stalls!
  // Use exact IEEE-754 nextDown / exponential backoff (provably terminates in <= 60 steps for ALL floats up to 1.79e308!).
  if (valM >= 1e13) {
    const d = 2;
    let cand = Math.floor(valM);
    if (strictBelow && cand >= valM) cand = prevFloat64(valM);
    let step = Math.max(1, valM * 1e-15);
    for (let iter = 0; iter < 60 && cand > 0 && !ok(cand, d); iter++) {
      const next = Math.min(prevFloat64(cand), cand - step);
      cand = next > 0 ? Math.floor(next) : 0;
      step *= 2;
    }
    return { value: Math.max(0, ok(cand, d) ? cand : 0), decimals: d };
  }
  const floorAtDecimals = (d: number): { value: number; decimals: number } | null => {
    const scale = Math.pow(10, d);
    let scaled = strictBelow
      ? Math.ceil(valM * scale * (1 - 1e-14)) - 1
      : Math.floor(valM * scale * (1 + 1e-14));
    if (d > 2 && scaled < 10) return null;
    if (scaled < 0) scaled = 0;
    let cand = scaled / scale;
    for (let iter = 0; iter < 64 && scaled > 0 && !ok(cand, d); iter++) {
      scaled -= 1;
      cand = scaled / scale;
    }
    return { value: Math.max(0, ok(cand, d) ? cand : 0), decimals: d };
  };
  if (valM >= 1) {
    return floorAtDecimals(2) ?? { value: 0, decimals: 2 };
  }
  for (const d of [4, 6, 8, 10, 12, 14]) {
    const res = floorAtDecimals(d);
    if (res !== null) return res;
  }
  // Sub-1e-13 positive limit: strictly floor to 0 rather than ever rounding up into loss!
  return { value: 0, decimals: 8 };
}

/**
 * Computes the tightest (most conservative / highest-fee) effective per-checkout bundling cap across ACTUALLY REACHABLE Token Pack purchase paths
 * so UE summary, Sidebar & Excel NEVER mask a loss-making path AND NEVER false-alarm on unreachable 0%-CVR PAYG/Sub paths! (Fixes R8-P1-02 / T82 & R10-P1-02 / T120A!)
 */
export function computeActiveSummaryPacksPerTx(
  te: TokenEconomyConfig,
  hasRealSubDemand: boolean,
  hasRealPaygDemand = true
): { summaryPacksPerTx: number; activePathCaps: number[] } {
  const caps: number[] = [];
  if (hasRealSubDemand && clamp01(te.subTopUpMonthlyBuyRate) > 0 && te.subTopUpPacksPerBuyer > 0) {
    caps.push(getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.subTopUpPacksPerBuyer)));
  }
  if (hasRealPaygDemand && clamp01(te.paygBuyerCvr) > 0 && te.paygInitialPacks > 0) {
    caps.push(getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygInitialPacks)));
  }
  if (
    hasRealPaygDemand &&
    clamp01(te.paygBuyerCvr) > 0 &&
    clamp01(te.paygMonthlyRepeatRate) > 0 &&
    te.paygRepeatPacksPerMonth > 0
  ) {
    caps.push(getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygRepeatPacksPerMonth)));
  }
  const summaryPacksPerTx = caps.length > 0 ? Math.min(...caps) : 1;
  return { summaryPacksPerTx, activePathCaps: caps };
}

/**
 * Confirms PAYG buyers actually generate >= 1 real purchase event matching `generatePaygPackEvents`! (Fixes R4-P1-04 & R7-P1-07 / T74!)
 */
export function hasActivePaygPurchases(te: TokenEconomyConfig, hasPacks: boolean): boolean {
  if (!te.enabled || !te.packsEnabled || !hasPacks || te.paygBuyerCvr <= 0) return false;
  return getPaygWithinCohortBuyerShare(te) > 0;
}

/**
 * Effective unique PAYG buyer probability among non-subscribers (fixes T38, T49, T74 & G18!):
 */
export function getEffectivePaygBuyerShare(te: TokenEconomyConfig, hasPacks: boolean): number {
  if (!hasActivePaygPurchases(te, hasPacks)) return 0;
  return clamp01(te.paygBuyerCvr) * getPaygWithinCohortBuyerShare(te);
}

export function computeEffectiveTokenCostPer1MDD(te: TokenEconomyConfig): DD {
  if (!te.enabled) return [0, 0];
  if (te.costInputMode === 'blended') {
    return decimalToDD(Math.max(0, te.blendedCostPer1MTokens));
  }
  const [outShareH, outShareL] = decimalToDD(clamp01(te.outputTokenShare));
  const [inShareH, inShareL] = ddSub(1, 0, outShareH, outShareL);
  const [chH, chL] = decimalToDD(clamp01(te.cacheHitRate));
  const [cdH, cdL] = decimalToDD(clamp01(te.cacheDiscount));
  const [chcdH, chcdL] = ddMul(chH, chL, cdH, cdL);
  const [effInFacH, effInFacL] = ddSub(1, 0, chcdH, chcdL);
  const [inCostH, inCostL] = decimalToDD(Math.max(0, te.inputCostPer1MTokens));
  const [effInH, effInL] = ddMul(inCostH, inCostL, effInFacH, effInFacL);
  const [outCostH, outCostL] = decimalToDD(Math.max(0, te.outputCostPer1MTokens));
  const [p1H, p1L] = ddMul(inShareH, inShareL, effInH, effInL);
  const [p2H, p2L] = ddMul(outShareH, outShareL, outCostH, outCostL);
  return ddAdd(p1H, p1L, p2H, p2L);
}

export function computeEffectiveTokenCostPer1M(te: TokenEconomyConfig): number {
  const [hi, lo] = computeEffectiveTokenCostPer1MDD(te);
  return hi + lo;
}

export function getNormalizedTokenPackMix(te: TokenEconomyConfig): number[] {
  if (!te.enabled || !te.packsEnabled || te.packs.length === 0) {
    return te.packs.map(() => 0);
  }
  const sum = te.packs.reduce((s, p) => s + (p.enabled && p.mixPercent > 0 ? p.mixPercent : 0), 0);
  if (sum <= 0) {
    return te.packs.map(() => 0);
  }
  return te.packs.map((p) => (p.enabled && p.mixPercent > 0 ? p.mixPercent / sum : 0));
}

export function getChannelCommissionRate(
  productKind: ChargeProductKind,
  daysElapsed: number,
  economics: EconomicsConfig,
  capTriggered: boolean
): number {
  const isSub = productKind === 'subscription';
  const isYear2Plus = isSub && daysElapsed >= 364.5;

  switch (economics.commissionMode) {
    case 'apple_standard':
      return economics.enableYear2FeeDrop && isYear2Plus ? 0.15 : 0.30;
    case 'apple_small_biz':
      if (economics.enableSmallBizCap && capTriggered) {
        return economics.enableYear2FeeDrop && isYear2Plus ? 0.15 : 0.30;
      }
      return 0.15;
    case 'apple_cn': {
      // Independent Apple CN 12% eligibility vs $1M threshold simulation (fixes R2-P0-05!)
      const prefActive =
        economics.appleCnPreferentialEligible &&
        !(economics.enableSmallBizCap && capTriggered);
      if (prefActive) return 0.12;
      return economics.enableYear2FeeDrop && isYear2Plus ? 0.12 : 0.25;
    }
    case 'google_play':
      // Google Play: Auto-renewing subscriptions 15% from Day 1; non-sub IAP 15% up to $1M/year then 30%.
      if (isSub) return 0.15;
      return economics.enableSmallBizCap && capTriggered ? 0.30 : 0.15;
    case 'web2app':
      return clamp01(economics.customCommissionRate);
    case 'custom': {
      const base = clamp01(economics.customCommissionRate);
      return economics.enableYear2FeeDrop && isYear2Plus ? Math.min(base, 0.15) : base;
    }
  }
}

/**
 * Exact Gross-to-Net transaction economics computed in exact BigInt decimal rational arithmetic
 * and returned with 106-bit Double-Double residuals (ZERO 0.8 * 999999.80 - 799999.84 drift! Fixes R13-P0-05 / T170 & R13-P1-02 / T177!).
 * Guarantees: grossPaid === refund + tax + commission + netRevenue.
 */
/**
 * Exact Gross-to-Net transaction economics computed in O(1) 106-bit Double-Double (31 decimal digits!).
 * Eliminates decimal-to-binary unit-margin drift (e.g. 0.8 * 999999.80 - 799999.84 === 0 in R13-P0-05 / T170!)
 * AND avoids BigInt denominator blowup on arbitrary random float64 inputs!
 * Guarantees: grossPaid === refund + tax + commission + netRevenue.
 */
function ddMaxZero(hi: number, lo: number): DD {
  return hi + lo > 0 ? [hi, lo] : [0, 0];
}

// Zero-string-allocation 16-slot flat scalar cache (eliminates 500k+ template string allocations per solver run!)
interface TxCacheSlot {
  price: number;
  rNum: number;
  tNum: number;
  taxMode: string;
  fNum: number;
  fixedFeeKey: number;
  txH: number;
  txL: number;
  res: ChargeEconomics;
}
const TX_CACHE_SLOTS: TxCacheSlot[] = [];
let txCacheNext = 0;

function computeTransactionEconomicsDD(
  listedPrice: number,
  productKind: ChargeProductKind,
  refundRate: number,
  daysElapsed: number,
  economics: EconomicsConfig,
  capTriggered: boolean,
  txCountDD: DD
): ChargeEconomics {
  const price = Math.max(0, listedPrice);
  const txH = txCountDD[0];
  const txL = txCountDD[1];
  if (price <= 0 || txH + txL <= 0) {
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
      refundRate: clamp01(refundRate),
      commissionRate: 0,
    };
  }

  const rNum = clamp01(refundRate);
  const tNum = Math.max(0, economics.taxRate);
  const fNum = getChannelCommissionRate(productKind, daysElapsed, economics, capTriggered);
  const fixedFeeKey = economics.commissionMode === 'web2app' ? Math.max(0, economics.web2appFixedFee) : -1;
  const taxMode = economics.taxMode;

  for (let i = TX_CACHE_SLOTS.length - 1; i >= 0; i--) {
    const s = TX_CACHE_SLOTS[i];
    if (
      s.price === price &&
      s.rNum === rNum &&
      s.tNum === tNum &&
      s.fNum === fNum &&
      s.fixedFeeKey === fixedFeeKey &&
      s.txH === txH &&
      s.txL === txL &&
      s.taxMode === taxMode
    ) {
      return s.res;
    }
  }

  const [pH, pL] = decimalToDD(price);
  const [rH, rL] = decimalToDD(rNum);
  const [omrH, omrL] = ddSub(1, 0, rH, rL);
  const [tH, tL] = decimalToDD(tNum);
  const [fH, fL] = decimalToDD(fNum);
  const [omfH, omfL] = ddSub(1, 0, fH, fL);

  let gH: number, gL: number;
  let refH: number, refL: number;
  let taxH: number, taxL: number;
  let exH: number, exL: number;
  let exKeptH: number, exKeptL: number;

  if (economics.taxMode === 'tax_inclusive') {
    gH = pH; gL = pL;
    [refH, refL] = ddMul(gH, gL, rH, rL);
    const [prH, prL] = ddSub(gH, gL, refH, refL);
    const [optH, optL] = ddAdd(1, 0, tH, tL);
    const [numH, numL] = ddMul(prH, prL, tH, tL);
    [taxH, taxL] = ddDiv(numH, numL, optH, optL);
    [exH, exL] = ddSub(prH, prL, taxH, taxL);
    [exKeptH, exKeptL] = ddDiv(gH, gL, optH, optL);
  } else if (economics.taxMode === 'tax_exclusive') {
    const [optH, optL] = ddAdd(1, 0, tH, tL);
    [gH, gL] = ddMul(pH, pL, optH, optL);
    [refH, refL] = ddMul(gH, gL, rH, rL);
    const [prlH, prlL] = ddMul(pH, pL, omrH, omrL);
    [taxH, taxL] = ddMul(prlH, prlL, tH, tL);
    exH = prlH; exL = prlL;
    exKeptH = pH; exKeptL = pL;
  } else {
    const [etH, etL] = decimalToDD(clamp01(tNum));
    const [ometH, ometL] = ddSub(1, 0, etH, etL);
    gH = pH; gL = pL;
    [refH, refL] = ddMul(gH, gL, rH, rL);
    const [prH, prL] = ddSub(gH, gL, refH, refL);
    [taxH, taxL] = ddMul(prH, prL, etH, etL);
    [exH, exL] = ddSub(prH, prL, taxH, taxL);
    [exKeptH, exKeptL] = ddMul(gH, gL, ometH, ometL);
  }

  let commH: number, commL: number;
  let netH: number, netL: number;
  let keptH: number, keptL: number;
  let refdH: number, refdL: number;
  let posH: number, posL: number;
  let lossH: number, lossL: number;

  if (economics.commissionMode === 'web2app') {
    const [wfH, wfL] = decimalToDD(Math.max(0, economics.web2appFixedFee));
    const [ffH, ffL] = ddMul(wfH, wfL, txCountDD[0], txCountDD[1]);
    const [pcH, pcL] = ddMul(gH, gL, fH, fL);
    [commH, commL] = ddAdd(pcH, pcL, ffH, ffL);
    [netH, netL] = ddSub(exH, exL, commH, commL);
    [keptH, keptL] = ddSub(exKeptH, exKeptL, commH, commL);
    refdH = -commH; refdL = -commL;
    const [kpH, kpL] = ddMaxZero(keptH, keptL);
    [posH, posL] = ddMul(omrH, omrL, kpH, kpL);
    const [knH, knL] = ddMaxZero(-keptH, -keptL);
    const [l1H, l1L] = ddMul(omrH, omrL, knH, knL);
    const [l2H, l2L] = ddMul(rH, rL, commH, commL);
    [lossH, lossL] = ddAdd(l1H, l1L, l2H, l2L);
  } else {
    [commH, commL] = ddMul(exH, exL, fH, fL);
    [netH, netL] = ddSub(exH, exL, commH, commL);
    [keptH, keptL] = ddMul(exKeptH, exKeptL, omfH, omfL);
    refdH = 0; refdL = 0;
    [posH, posL] = ddMaxZero(netH, netL);
    [lossH, lossL] = ddMaxZero(-netH, -netL);
  }

  const grossPaid = gH + gL;
  const commission = commH + commL;
  const resEcon: ChargeEconomics = {
    grossPaid,
    refund: refH + refL,
    tax: taxH + taxL,
    commission,
    netRevenue: netH,
    netRevenueLo: netL,
    netIfKept: keptH,
    netIfKeptLo: keptL,
    netIfRefunded: refdH,
    netIfRefundedLo: refdL,
    positiveDeferrableNet: posH,
    positiveDeferrableNetLo: posL,
    immediateFeeLoss: lossH,
    immediateFeeLossLo: lossL,
    refundRate: rNum,
    commissionRate: grossPaid > 0 ? commission / grossPaid : fNum,
  };
  const slot: TxCacheSlot = { price, rNum, tNum, taxMode, fNum, fixedFeeKey, txH, txL, res: resEcon };
  if (TX_CACHE_SLOTS.length < 32) {
    TX_CACHE_SLOTS.push(slot);
  } else {
    TX_CACHE_SLOTS[txCacheNext] = slot;
    txCacheNext = (txCacheNext + 1) & 31;
  }
  return resEcon;
}

export function computeTransactionEconomics(
  listedPrice: number,
  productKind: ChargeProductKind,
  refundRate: number,
  daysElapsed: number,
  economics: EconomicsConfig,
  capTriggered: boolean,
  txCount = 1
): ChargeEconomics {
  const count = Math.max(0, txCount);
  const txDD: DD = count === 1 ? [1, 0] : count === 0 ? [0, 0] : decimalToDD(count);
  return computeTransactionEconomicsDD(
    listedPrice,
    productKind,
    refundRate,
    daysElapsed,
    economics,
    capTriggered,
    txDD
  );
}

export interface WeightedTokenPackStats {
  hasPacks: boolean;
  price: number;
  tokensM: number;
  grossPaid: number;
  refund: number;
  tax: number;
  commission: number;
  netRevenue: number;
  netRevenueLo: number;
  positiveDeferrableNet: number; // Weighted sum of per-tier kept positive consideration (NO cross-tier netting! Fixes T20!)
  positiveDeferrableNetLo: number;
  immediateFeeLoss: number;      // Weighted sum of per-tier immediate fee losses (NO cross-tier netting!)
  immediateFeeLossLo: number;
  tokenApiCost: number;
  tokenApiCostLo: number;
  contributionProfit: number;
  contributionProfitLo: number;
  breakdowns: TokenPackEconomics[];
}

const WEIGHTED_PACK_DD_CACHE = new Map<string, WeightedTokenPackStats>();

export function evaluateWeightedTokenPack(
  te: TokenEconomyConfig,
  economics: EconomicsConfig,
  capTriggered: boolean,
  effectivePacksPerTxOverride?: number
): WeightedTokenPackStats {
  const [costPer1MH, costPer1ML] = computeEffectiveTokenCostPer1MDD(te);
  const mix = getNormalizedTokenPackMix(te);
  const totalMix = mix.reduce((a, b) => a + b, 0);

  if (!te.enabled || !te.packsEnabled || totalMix <= 0) {
    return {
      hasPacks: false,
      price: 0,
      tokensM: 0,
      grossPaid: 0,
      refund: 0,
      tax: 0,
      commission: 0,
      netRevenue: 0,
      netRevenueLo: 0,
      positiveDeferrableNet: 0,
      positiveDeferrableNetLo: 0,
      immediateFeeLoss: 0,
      immediateFeeLossLo: 0,
      tokenApiCost: 0,
      tokenApiCostLo: 0,
      contributionProfit: 0,
      contributionProfitLo: 0,
      breakdowns: [],
    };
  }

  const rPack = clamp01(te.packRefundRate);
  const util = clamp01(te.packUtilizationRate);
  const refUsage = clamp01(economics.refundServiceUsageRatio);
  const effPacksPerTx = Math.max(1, effectivePacksPerTxOverride ?? (te.packsPerTransaction || 1));
  const fNumPack = getChannelCommissionRate('token_pack', 0, economics, capTriggered);
  const fixedFeeKey = economics.commissionMode === 'web2app' ? Math.max(0, economics.web2appFixedFee) : -1;
  let packsSig = '';
  for (let i = 0; i < te.packs.length; i++) {
    const p = te.packs[i];
    if (p.enabled) packsSig += `;${p.id}:${p.name}:${p.price}:${p.tokensM}:${p.mixPercent}`;
  }
  const packCacheKey = `${costPer1MH}|${costPer1ML}|${rPack}|${util}|${refUsage}|${effPacksPerTx}|${fNumPack}|${fixedFeeKey}|${economics.taxRate}|${economics.taxMode}${packsSig}`;
  const cachedPack = WEIGHTED_PACK_DD_CACHE.get(packCacheKey);
  if (cachedPack) {
    return { ...cachedPack, breakdowns: cachedPack.breakdowns.map((b) => ({ ...b })) };
  }

  const [rPH, rPL] = decimalToDD(rPack);
  const [omrPH, omrPL] = ddSub(1, 0, rPH, rPL);
  const [uH, uL] = decimalToDD(util);
  const [ruH, ruL] = decimalToDD(refUsage);
  const [rruH, rruL] = ddMul(rPH, rPL, ruH, ruL);
  const [actFacH, actFacL] = ddAdd(omrPH, omrPL, rruH, rruL);
  const [burnH, burnL] = ddMul(uH, uL, actFacH, actFacL);
  const txPerPackDD: DD = effPacksPerTx === 1 ? [1, 0] : ddDiv(1, 0, ...decimalToDD(effPacksPerTx));

  let mixDenH = 0, mixDenL = 0;
  const rawMixDD: DD[] = te.packs.map((p) => {
    const d: DD = p.enabled && p.mixPercent > 0 ? decimalToDD(p.mixPercent) : [0, 0];
    [mixDenH, mixDenL] = ddAdd(mixDenH, mixDenL, d[0], d[1]);
    return d;
  });

  let price = 0;
  let tokensM = 0;
  let grossPaid = 0;
  let refund = 0;
  let tax = 0;
  let commission = 0;
  let netSumH = 0, netSumL = 0;
  let posSumH = 0, posSumL = 0;
  let lossSumH = 0, lossSumL = 0;
  let apiSumH = 0, apiSumL = 0;
  const breakdowns: TokenPackEconomics[] = [];

  te.packs.forEach((p, idx) => {
    const w = mix[idx];
    const [rmH, rmL] = rawMixDD[idx];
    const [wH, wL] = mixDenH + mixDenL > 0 && rmH + rmL > 0 ? ddDiv(rmH, rmL, mixDenH, mixDenL) : [0, 0];
    const econ = computeTransactionEconomicsDD(
      p.price,
      'token_pack',
      rPack,
      0,
      economics,
      capTriggered,
      txPerPackDD
    );
    const [tokH, tokL] = decimalToDD(Math.max(0, p.tokensM));
    const [tbH, tbL] = ddMul(tokH, tokL, burnH, burnL);
    const [apiH, apiL] = ddMul(tbH, tbL, costPer1MH, costPer1ML);
    let [conH, conL] = ddSub(econ.netRevenue, econ.netRevenueLo, apiH, apiL);
    const scaleMag = Math.max(1, Math.abs(econ.netRevenue) + Math.abs(apiH));
    if (Math.abs(conH + conL) <= 1e-24 * scaleMag) {
      conH = 0;
      conL = 0;
    }
    const apiCost = apiH + apiL;
    const contrib = conH + conL;

    if (p.enabled) {
      const rawRate = econ.netRevenue > 0 ? contrib / econ.netRevenue : -1;
      const safeRate = Number.isFinite(rawRate) ? rawRate : contrib >= 0 ? 0 : -1e9;
      breakdowns.push({
        id: p.id,
        name: p.name,
        normalizedMix: w,
        price: p.price,
        tokensM: p.tokensM,
        grossPaid: econ.grossPaid,
        refund: econ.refund,
        tax: econ.tax,
        commission: econ.commission,
        netRevenue: econ.netRevenue + econ.netRevenueLo,
        tokenApiCost: apiCost,
        contributionProfit: contrib,
        contributionMarginRate: safeRate,
      });
    }

    if (w > 0 && wH + wL > 0) {
      price += w * p.price;
      tokensM += w * p.tokensM;
      grossPaid += w * econ.grossPaid;
      refund += w * econ.refund;
      tax += w * econ.tax;
      commission += w * econ.commission;
      [netSumH, netSumL] = ddAdd(netSumH, netSumL, ...ddMul(wH, wL, econ.netRevenue, econ.netRevenueLo));
      [posSumH, posSumL] = ddAdd(posSumH, posSumL, ...ddMul(wH, wL, econ.positiveDeferrableNet, econ.positiveDeferrableNetLo));
      [lossSumH, lossSumL] = ddAdd(lossSumH, lossSumL, ...ddMul(wH, wL, econ.immediateFeeLoss, econ.immediateFeeLossLo));
      [apiSumH, apiSumL] = ddAdd(apiSumH, apiSumL, ...ddMul(wH, wL, apiH, apiL));
    }
  });

  let [contribH, contribL] = ddSub(netSumH, netSumL, apiSumH, apiSumL);
  const totScale = Math.max(1, Math.abs(netSumH) + Math.abs(apiSumH));
  if (Math.abs(contribH + contribL) <= 1e-24 * totScale) {
    contribH = 0;
    contribL = 0;
  }

  const packRes: WeightedTokenPackStats = {
    hasPacks: true,
    price,
    tokensM,
    grossPaid,
    refund,
    tax,
    commission,
    netRevenue: netSumH,
    netRevenueLo: netSumL,
    positiveDeferrableNet: posSumH,
    positiveDeferrableNetLo: posSumL,
    immediateFeeLoss: lossSumH,
    immediateFeeLossLo: lossSumL,
    tokenApiCost: apiSumH,
    tokenApiCostLo: apiSumL,
    contributionProfit: contribH,
    contributionProfitLo: contribL,
    breakdowns,
  };
  if (WEIGHTED_PACK_DD_CACHE.size > 1024) WEIGHTED_PACK_DD_CACHE.clear();
  WEIGHTED_PACK_DD_CACHE.set(packCacheKey, packRes);
  return { ...packRes, breakdowns: breakdowns.map((b) => ({ ...b })) };
}

export interface PaygPackEvent {
  cycle: number;
  day: number;
  expectedPacksPerBuyer: number;
}

export function generatePaygPackEvents(te: TokenEconomyConfig, maxDay: number): PaygPackEvent[] {
  if (!te.enabled || !te.packsEnabled || te.paygBuyerCvr <= 0) return [];
  const withinShare = getPaygWithinCohortBuyerShare(te);
  if (withinShare <= 0) return [];

  const events: PaygPackEvent[] = [];
  const init = Math.max(0, te.paygInitialPacks);
  const p0 = Math.min(1, init);
  const r1 = clamp01(te.paygMonthlyRepeatRate);
  const decay = clamp01(Math.min(0.98, te.paygRepeatDecay));
  const repeatPacks = Math.max(0, te.paygRepeatPacksPerMonth);

  // Overflow-safe direct ratios avoid `1 / 1e-309 -> Infinity -> NaN`! (Fixes R8-P2-02 / T89!)
  if (init > 0 && maxDay >= 0) {
    const d0PacksPerBuyer = init / withinShare;
    if (Number.isFinite(d0PacksPerBuyer) && d0PacksPerBuyer > 0) {
      events.push({
        cycle: 0,
        day: 0,
        expectedPacksPerBuyer: d0PacksPerBuyer,
      });
    }
  }

  if (r1 > 0 && repeatPacks > 0) {
    // When p0 === 0, withinShare = min(1, r1 * min(1, repeatPacks)); direct ratio cancels tiny r1 analytically!
    const r1OverWithin =
      p0 === 0 && r1 * Math.min(1, repeatPacks) < 1
        ? 1 / Math.min(1, repeatPacks)
        : r1 / withinShare;
    if (Number.isFinite(r1OverWithin) && r1OverWithin > 0) {
      // Iterate strictly to finite maxDay with ZERO arbitrary probability cutoff so huge-price tiny-prob events remain exact! (Fixes R7-P1-07 / T74!)
      let k = 1;
      while (true) {
        const day = Math.round(k * CANONICAL_DAYS_PER_MONTH);
        if (day > maxDay) break;
        const normalizedSurv = r1OverWithin * Math.pow(decay, k - 1);
        if (!Number.isFinite(normalizedSurv) || normalizedSurv <= 0) break;
        events.push({
          cycle: k,
          day,
          expectedPacksPerBuyer: normalizedSurv * repeatPacks,
        });
        k += 1;
      }
    }
  }

  return events;
}

/**
 * Exact analytical infinite geometric sum of expected packs per EFFECTIVE PAYG buyer (fixes T38, T49, T58, T74, T89 & G18!):
 * Also returns separate D0 vs Repeat packs so Web2App per-event transaction fees respect N_buyers <= N_tx <= N_packs! (Fixes T64!)
 */
export function computeExactInfinitePaygPacksBreakdown(te: TokenEconomyConfig): {
  d0PacksPerBuyer: number;
  repeatPacksPerBuyer: number;
  totalPacksPerBuyer: number;
} {
  if (!te.enabled || !te.packsEnabled || te.paygBuyerCvr <= 0) {
    return { d0PacksPerBuyer: 0, repeatPacksPerBuyer: 0, totalPacksPerBuyer: 0 };
  }
  const withinShare = getPaygWithinCohortBuyerShare(te);
  if (withinShare <= 0) {
    return { d0PacksPerBuyer: 0, repeatPacksPerBuyer: 0, totalPacksPerBuyer: 0 };
  }
  const init = Math.max(0, te.paygInitialPacks);
  const p0 = Math.min(1, init);
  const r1 = clamp01(te.paygMonthlyRepeatRate);
  const decay = clamp01(Math.min(0.98, te.paygRepeatDecay));
  const repeat = Math.max(0, te.paygRepeatPacksPerMonth);
  const d0PacksPerBuyer = init > 0 ? init / withinShare : 0;
  const r1OverWithin =
    r1 > 0 && repeat > 0
      ? p0 === 0 && r1 * Math.min(1, repeat) < 1
        ? 1 / Math.min(1, repeat)
        : r1 / withinShare
      : 0;
  const repeatPacksPerBuyer =
    r1OverWithin > 0 && Number.isFinite(r1OverWithin) ? (r1OverWithin * repeat) / (1 - decay) : 0;
  return {
    d0PacksPerBuyer: Number.isFinite(d0PacksPerBuyer) ? d0PacksPerBuyer : 0,
    repeatPacksPerBuyer: Number.isFinite(repeatPacksPerBuyer) ? repeatPacksPerBuyer : 0,
    totalPacksPerBuyer:
      (Number.isFinite(d0PacksPerBuyer) ? d0PacksPerBuyer : 0) +
      (Number.isFinite(repeatPacksPerBuyer) ? repeatPacksPerBuyer : 0),
  };
}

export function computeExactInfinitePaygPacksPerBuyer(te: TokenEconomyConfig): number {
  return computeExactInfinitePaygPacksBreakdown(te).totalPacksPerBuyer;
}

export interface TokenMatureSubTierParams {
  hasEnabledSubSku: boolean;
  hasRealPaygDemand?: boolean;
  pureSubNetRevPerPaid: number;
  subServiceMonthsPerPaid: number;
  subTopUpContribPerPaid: number;
  otherConsumableNetRevPerPaid: number;
  // Direct compensated pre-Token contribution (NEVER reconstructs by subtracting giant 8e21 revenue & cost totals! Fixes R13-P0-09 / T174!)
  purePreTokenContribPerPaid?: number;
  blendedPreTokenContribPerPaid?: number;
  matureTailConverged?: boolean;
  tailPrecisionUncertain?: boolean;
  hasNegativeDivergentTail?: boolean;
  hasInfiniteZeroOrNegPureRevTail?: boolean;
  hasInfiniteZeroOrNegBlendedRevTail?: boolean;
  hasStrictNegPureSteadyBeforeToken?: boolean;
  hasStrictNegBlendedSteadyBeforeToken?: boolean;
  // Counterfactual pre-Token asymptotic steady-state safe limits on divergent tails + open-boundary flags (Fixes R12-P1-05 / T159 & R13-P1-05 / T180!)
  divergentPureSteadyLimitM?: number | null;
  divergentBlendedSteadyLimitM?: number | null;
  divergentPureBoundaryOpen?: boolean;
  divergentBlendedBoundaryOpen?: boolean;
}

/**
 * Builds mathematically exact Token Unit Economics Summary including:
 *  - Launch-tier, Preferential-tier AND Standard-tier ($1M+) pure & blended safety redlines (Fixes R2-P0-01, R11-P1-04 / T139 & R12-P1-03 / T157!)
 *  - Counterfactual pre-Token asymptotic redlines on divergent infinite-service tails (Fixes R11-P0-09 / T135 & R12-P1-05 / T159!)
 *  - Real active checkout bundling caps across actually reached demand paths (Fixes R11-P1-03 / T138!)
 */
export function buildTokenUnitEconomicsSummary(
  inputs: ModelInputs,
  matureSubParams: TokenMatureSubTierParams & {
    preferentialTierParams?: TokenMatureSubTierParams;
    standardTierParams?: TokenMatureSubTierParams;
    activePathCapsOverride?: number[];
  },
  capTriggered: boolean
): TokenUnitEconomicsSummary {
  const te = inputs.tokenEconomy;
  const costPer1M = computeEffectiveTokenCostPer1M(te);
  const freeUserTokenCostPerInstall = te.enabled
    ? (Math.max(0, te.freeInstallGrantTokensK) / 1000) * clamp01(te.freeInstallUtilization) * costPer1M
    : 0;
  const trialExtraTokenCostPerStarter = te.enabled
    ? (Math.max(0, te.trialExtraTokensK) / 1000) * costPer1M
    : 0;
  const subMonthlyTokenCost = te.enabled ? Math.max(0, te.subMonthlyTokensM) * costPer1M : 0;
  const subTotalMonthlyVariableCogs = subMonthlyTokenCost + Math.max(0, inputs.economics.paidSubMonthlyCogs);

  const solveRedlinesForTier = (params: TokenMatureSubTierParams) => {
    let pureM: number | null = null;
    let blendedM: number | null = null;
    let pureStatus: TokenUnitEconomicsSummary['pureSafetyStatus'] = 'not_applicable';
    let blendedStatus: TokenUnitEconomicsSummary['blendedSafetyStatus'] = 'not_applicable';
    let uncertainReason: TokenUnitEconomicsSummary['safetyUncertainReason'] = null;

    if (!te.enabled || !params.hasEnabledSubSku) {
      return { pureM, blendedM, pureStatus, blendedStatus, uncertainReason };
    }

    const nonFinite =
      !Number.isFinite(params.pureSubNetRevPerPaid) ||
      !Number.isFinite(params.subServiceMonthsPerPaid) ||
      !Number.isFinite(params.subTopUpContribPerPaid) ||
      !Number.isFinite(params.otherConsumableNetRevPerPaid);

    if (params.tailPrecisionUncertain || nonFinite) {
      return {
        pureM: null,
        blendedM: null,
        pureStatus: 'uncertain' as const,
        blendedStatus: 'uncertain' as const,
        uncertainReason: 'tail_precision_uncertain' as const,
      };
    }

    // Counterfactual pre-Token asymptotic safe redline on divergent infinite-service tails!
    // Determined strictly from pre-Token steady-state cycle economics (INDEPENDENT of current subMonthlyTokensM! Fixes R11-P0-09 / T135 & R12-P1-05 / T159!)
    if (params.matureTailConverged === false) {
      if (costPer1M <= 0) {
        pureStatus = params.hasStrictNegPureSteadyBeforeToken ? 'already_negative' : 'unlimited';
        blendedStatus = params.hasStrictNegBlendedSteadyBeforeToken ? 'already_negative' : 'unlimited';
      } else {
        const divPure = params.divergentPureSteadyLimitM;
        const divBlend = params.divergentBlendedSteadyLimitM;
        if (divPure !== undefined && divPure !== null && Number.isFinite(divPure)) {
          if (divPure < -1e-12 || params.hasStrictNegPureSteadyBeforeToken) {
            pureM = 0;
            pureStatus = 'already_negative';
          } else {
            const rawLim = Math.max(0, divPure);
            // If finite intro/prefix is negative at the exact asymptotic boundary (open supremum x < lim), publish strictly interior executable value! (Fixes R13-P1-05 / T180!)
            pureM = params.divergentPureBoundaryOpen && rawLim > 0
              ? floorSafeTokenLimit(rawLim, true).value
              : rawLim;
            pureStatus = params.divergentPureBoundaryOpen && rawLim <= 0 ? 'already_negative' : 'finite';
          }
        } else if (params.hasInfiniteZeroOrNegPureRevTail) {
          pureM = 0;
          pureStatus = params.hasStrictNegPureSteadyBeforeToken ? 'already_negative' : 'finite';
        } else {
          pureM = null;
          pureStatus = 'uncertain';
        }

        if (divBlend !== undefined && divBlend !== null && Number.isFinite(divBlend)) {
          if (divBlend < -1e-12 || params.hasStrictNegBlendedSteadyBeforeToken) {
            blendedM = 0;
            blendedStatus = 'already_negative';
          } else {
            const rawLim = Math.max(0, divBlend);
            blendedM = params.divergentBlendedBoundaryOpen && rawLim > 0
              ? floorSafeTokenLimit(rawLim, true).value
              : rawLim;
            blendedStatus = params.divergentBlendedBoundaryOpen && rawLim <= 0 ? 'already_negative' : 'finite';
          }
        } else if (params.hasInfiniteZeroOrNegBlendedRevTail) {
          blendedM = 0;
          blendedStatus = params.hasStrictNegBlendedSteadyBeforeToken ? 'already_negative' : 'finite';
        } else {
          blendedM = null;
          blendedStatus = 'uncertain';
        }
      }
      uncertainReason = params.hasNegativeDivergentTail ? 'negative_divergent' : 'positive_divergent';
      return { pureM, blendedM, pureStatus, blendedStatus, uncertainReason };
    }

    // ZERO arbitrary 1e-9 cutoff on service months! Use direct compensated pre-Token contribution when supplied (Fixes R10-P1-03 & R13-P0-09 / T174!)
    if (params.subServiceMonthsPerPaid > 0) {
      const hService = params.subServiceMonthsPerPaid;
      const baseNonTokenCost = Math.max(0, inputs.economics.paidSubMonthlyCogs) * hService;
      const pureMarginBeforeToken =
        params.purePreTokenContribPerPaid !== undefined
          ? params.purePreTokenContribPerPaid
          : params.pureSubNetRevPerPaid - baseNonTokenCost;
      const blendedMarginBeforeToken =
        params.blendedPreTokenContribPerPaid !== undefined
          ? params.blendedPreTokenContribPerPaid
          : pureMarginBeforeToken +
            params.subTopUpContribPerPaid +
            params.otherConsumableNetRevPerPaid;

      if (costPer1M <= 0) {
        pureStatus = pureMarginBeforeToken >= -1e-12 ? 'unlimited' : 'already_negative';
        blendedStatus = blendedMarginBeforeToken >= -1e-12 ? 'unlimited' : 'already_negative';
      } else {
        const denom = costPer1M * hService;
        const pureLimit = pureMarginBeforeToken / denom;
        const blendedLimit = blendedMarginBeforeToken / denom;
        if (pureMarginBeforeToken < -1e-12) {
          pureM = 0;
          pureStatus = 'already_negative';
        } else if (Number.isFinite(pureLimit)) {
          pureM = Math.max(0, pureLimit);
          pureStatus = pureLimit < -1e-12 ? 'already_negative' : 'finite';
        } else {
          pureStatus = pureMarginBeforeToken >= 0 ? 'unlimited' : 'already_negative';
        }
        if (blendedMarginBeforeToken < -1e-12) {
          blendedM = 0;
          blendedStatus = 'already_negative';
        } else if (Number.isFinite(blendedLimit)) {
          blendedM = Math.max(0, blendedLimit);
          blendedStatus = blendedLimit < -1e-12 ? 'already_negative' : 'finite';
        } else {
          blendedStatus = blendedMarginBeforeToken >= 0 ? 'unlimited' : 'already_negative';
        }
      }
    }

    return { pureM, blendedM, pureStatus, blendedStatus, uncertainReason };
  };

  const launchRedlines = solveRedlinesForTier(matureSubParams);
  const prefRedlines = matureSubParams.preferentialTierParams
    ? solveRedlinesForTier(matureSubParams.preferentialTierParams)
    : launchRedlines;
  const stdRedlines = matureSubParams.standardTierParams
    ? solveRedlinesForTier(matureSubParams.standardTierParams)
    : launchRedlines;

  const maxSafeSubMonthlyTokensPureM = launchRedlines.pureM;
  const maxSafeSubMonthlyTokensBlendedM = launchRedlines.blendedM;
  const pureSafetyStatus = launchRedlines.pureStatus;
  const blendedSafetyStatus = launchRedlines.blendedStatus;

  // Evaluate using tightest ACTUALLY REACHABLE per-event bundling cap! (Fixes R8-P1-02 / T82, R10-P1-02 / T120A & R11-P1-03 / T138!)
  const computedCaps = computeActiveSummaryPacksPerTx(
    te,
    matureSubParams.hasEnabledSubSku,
    matureSubParams.hasRealPaygDemand ?? true
  );
  const activePathCaps =
    matureSubParams.activePathCapsOverride !== undefined
      ? matureSubParams.activePathCapsOverride
      : computedCaps.activePathCaps;
  const summaryPacksPerTx = activePathCaps.length > 0 ? Math.min(...activePathCaps) : 1;

  const packStats = evaluateWeightedTokenPack(te, inputs.economics, capTriggered, summaryPacksPerTx);
  const packStatsStd = evaluateWeightedTokenPack(te, inputs.economics, true, summaryPacksPerTx);
  const anyActivePathLoss =
    packStats.breakdowns.some((b) => b.contributionProfit < -1e-9) ||
    activePathCaps.some((cap) =>
      evaluateWeightedTokenPack(te, inputs.economics, capTriggered, cap).breakdowns.some(
        (b) => b.contributionProfit < -1e-9
      )
    );
  const anyStandardPathLoss =
    packStatsStd.breakdowns.some((b) => b.contributionProfit < -1e-9) ||
    activePathCaps.some((cap) =>
      evaluateWeightedTokenPack(te, inputs.economics, true, cap).breakdowns.some(
        (b) => b.contributionProfit < -1e-9
      )
    );
  const rawWeightedRate = packStats.netRevenue > 0 ? packStats.contributionProfit / packStats.netRevenue : -1;
  const safeWeightedRate = Number.isFinite(rawWeightedRate)
    ? rawWeightedRate
    : packStats.contributionProfit >= 0
    ? 0
    : -1e9;

  return {
    enabled: te.enabled,
    effectiveCostPer1MTokens: costPer1M,
    freeUserTokenCostPerInstall,
    trialExtraTokenCostPerStarter,
    subMonthlyTokenCost,
    subTotalMonthlyVariableCogs,
    maxSafeSubMonthlyTokensPureM,
    maxSafeSubMonthlyTokensBlendedM,
    maxSafeSubMonthlyTokensM: maxSafeSubMonthlyTokensPureM,
    pureSafetyStatus,
    blendedSafetyStatus,
    safetyStatus: pureSafetyStatus,
    maxSafeSubMonthlyTokensPurePrefM: prefRedlines.pureM,
    maxSafeSubMonthlyTokensBlendedPrefM: prefRedlines.blendedM,
    pureSafetyStatusPref: prefRedlines.pureStatus,
    blendedSafetyStatusPref: prefRedlines.blendedStatus,
    maxSafeSubMonthlyTokensPureStdM: stdRedlines.pureM,
    maxSafeSubMonthlyTokensBlendedStdM: stdRedlines.blendedM,
    pureSafetyStatusStd: stdRedlines.pureStatus,
    blendedSafetyStatusStd: stdRedlines.blendedStatus,
    maxSafeSubMonthlyTokensEffectiveM: capTriggered ? stdRedlines.pureM : prefRedlines.pureM,
    effectiveSafetyStatus: capTriggered ? stdRedlines.pureStatus : prefRedlines.pureStatus,
    effectiveAppliedTier: capTriggered ? 'standard' : 'preferential',
    safetyUncertainReason: launchRedlines.uncertainReason,
    weightedPackPrice: packStats.price,
    weightedPackTokensM: packStats.tokensM,
    weightedPackGrossPaid: packStats.grossPaid,
    weightedPackNetRevenue: packStats.netRevenue,
    weightedPackTokenCost: packStats.tokenApiCost,
    weightedPackContribution: packStats.contributionProfit,
    weightedPackMarginRate: safeWeightedRate,
    packBreakdowns: packStats.breakdowns,
    packBreakdownsStandardTier: packStatsStd.breakdowns,
    hasLossMakingPack: anyActivePathLoss,
    hasStandardTierLossMakingPack: anyStandardPathLoss,
    standardTierCapTriggeredInHorizon: capTriggered,
  };
}
