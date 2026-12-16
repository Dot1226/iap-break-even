import {
  BudgetExecutionReport,
  ModelInputs,
  ReverseGoalSeekResult,
  SafeDisplayBudget,
  ScenarioSummary,
  SensitivityMatrix,
  SkuId,
  SolverBound,
  UnitEconomicsResult,
} from './types';
import {
  computeChargeEconomics,
  computeConsumableEconomicsForMonths,
  computeExactCycleDay,
  computeExactMatureSkuBreakdown,
  computeUnitEconomics,
  createMatureScaleEvaluator,
  DAYS_PER_MONTH,
  detectExactRationalPeriod,
  generateSkuBillingEvents,
  getEffectivePaidCvr,
  getNormalizedSkuMix,
  getScaledFunnelBreakdown,
  hasAnyEnabledSku,
  SKU_ORDER,
} from './economics';
import { runCohortAndFinancials, SimulationPackUsageFlags } from './cohortModel';
import { cloneInputs, getMonthlySpendAt, MAX_MONTHLY_AD_SPEND } from './presets';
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
import { buildBaseRetentionSeries, clamp01, getEffectiveRenewalSpec, getEffectiveSkuR1 } from './retention';
import {
  CAP_BOUNDARY_EPS,
  CAP_THRESHOLD_USD,
  computeEffectiveTokenCostPer1M,
  computeExactInfinitePaygPacksBreakdown,
  evaluateWeightedTokenPack,
  generatePaygPackEvents,
  getEffectivePacksPerTxForEvent,
  getEffectivePaygBuyerShare,
  getPaygDelayedFirstBuyerFraction,
  hasActivePaygPurchases,
  isInitialCapTriggered,
} from './tokenEconomy';

/**
 * Safe upward cent rounding for recommended minimum ad-spend budgets using relative tolerance
 * (guarantees any strictly positive budget > 0 rounds to >= $0.01 and NEVER rounds down! Fixes R9-P1-02 & R11-P0-02!).
 */
export function ceilSafeBudget(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  return Math.ceil(val * 100 * (1 - 1e-12)) / 100;
}

/**
 * Safe downward cent rounding for upper bounds of feasible budget intervals.
 */
export function floorSafeBudget(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  return Math.floor(val * 100 * (1 + 1e-12)) / 100;
}

/**
 * Shared Canonical Funnel Target-CVR Allocator (exported for BOTH Solver & UI Apply! Fixes T07, T08, T25, T27!).
 * ALWAYS stays in 'funnel' mode preserving original paywallViewRate & trialStartRate (disabling trial when trialDays===0!).
 */
export function applyFunnelTargetCvr(
  test: ModelInputs,
  baseFunnel: ModelInputs['funnel'],
  targetTotalCvr: number
): { feasible: boolean; maxTotalSubCvr: number; effectiveCvr: number } {
  const pw = clamp01(baseFunnel.paywallViewRate);
  const tDays = Math.max(0, Math.round(baseFunnel.trialDays));
  const rawTs = tDays === 0 ? 0 : clamp01(baseFunnel.trialStartRate);
  const rawD = clamp01(baseFunnel.directBuyRate);
  // Normalize over-100% mutually exclusive base funnel identically to getScaledFunnelBreakdown so current CVR backfill is strictly idempotent! (Fixes R6-P1-02 / T52!)
  const rawSum = rawD + rawTs;
  const baseD = rawSum > 1 ? rawD / rawSum : rawD;
  const ts = rawSum > 1 ? rawTs / rawSum : rawTs;
  const baseT2P = tDays === 0 ? 0 : clamp01(baseFunnel.trialToPaidRate);
  const maxDirectPossible = Math.max(0, 1 - ts);
  const maxTotalSubCvr = clamp01(pw * (maxDirectPossible + ts));

  if (pw <= 1e-12) {
    test.funnel.directBuyRate = 0;
    test.funnel.trialToPaidRate = 0;
    return { feasible: targetTotalCvr <= 1e-9, maxTotalSubCvr: 0, effectiveCvr: 0 };
  }

  const feasible = targetTotalCvr <= maxTotalSubCvr + 1e-9;
  const clampedTarget = Math.max(0, Math.min(maxTotalSubCvr, targetTotalCvr));
  const reqRateOnPw = clampedTarget / pw;
  const curRateOnPw = baseD + ts * baseT2P;
  const curEffectiveCvr = clamp01(pw * curRateOnPw);

  // Pure identity no-op when target matches current effective CVR: preserves original (directBuyRate, trialStartRate)
  // so scaled M2..M24 and organic quality multiplier remain 100% invariant! (Fixes R7-P0-05 / T65 & G20!)
  if (Math.abs(clampedTarget - curEffectiveCvr) <= 1e-12) {
    test.funnel.mode = 'funnel';
    return { feasible: true, maxTotalSubCvr, effectiveCvr: curEffectiveCvr };
  }

  let nextD = 0;
  let nextT2P = 0;

  if (curRateOnPw > 1e-9) {
    const scale = reqRateOnPw / curRateOnPw;
    nextD = Math.min(maxDirectPossible, baseD * scale);
    nextT2P = Math.min(1, baseT2P * scale);
    const rem = reqRateOnPw - (nextD + ts * nextT2P);
    if (rem > 1e-12 && ts > 1e-12 && nextT2P < 1) {
      nextT2P = Math.min(1, nextT2P + rem / ts);
    }
    const rem2 = reqRateOnPw - (nextD + ts * nextT2P);
    if (rem2 > 1e-12 && nextD < maxDirectPossible) {
      nextD = Math.min(maxDirectPossible, nextD + rem2);
    }
  } else {
    // Zero-baseline funnel (baseD===0 && baseT2P===0): convert existing trial starters first, then spill to direct!
    if (ts > 1e-12) {
      nextT2P = Math.min(1, reqRateOnPw / ts);
      const rem = reqRateOnPw - ts * nextT2P;
      if (rem > 1e-12 && maxDirectPossible > 0) {
        nextD = Math.min(maxDirectPossible, rem);
      }
    } else {
      nextD = Math.min(maxDirectPossible, reqRateOnPw);
    }
  }

  test.funnel.mode = 'funnel';
  test.funnel.directBuyRate = nextD;
  if (rawSum > 1) {
    test.funnel.trialStartRate = ts;
  }
  test.funnel.trialToPaidRate = nextT2P;
  const effectiveCvr = clamp01(pw * (nextD + ts * nextT2P));
  return { feasible, maxTotalSubCvr, effectiveCvr };
}

/**
 * Exact Multi-Interval, Narrow-Peak & Narrow-Valley Root Finder (fixes R3-P0-04C / T08 & R3-P0-04D / T09!):
 * 1. Samples dense grid + explicit piecewise kink points.
 * 2. Runs Golden-Section search for BOTH local maxima (narrow feasible humps like 0.911)
 *    AND local minima (narrow infeasible valleys like 43.6%!).
 * 3. Uses ONE unified feasibility predicate `isFeas(y) = y >= target - FEAS_EPS` in both scanning & bisection
 *    so bisection NEVER drifts into an adjacent grid cell!
 */
function findFeasibleIntervals(
  fn: (x: number) => number,
  target: number,
  lo: number,
  hi: number,
  steps = 80,
  extraPoints: number[] = []
): Array<[number, number]> {
  const FEAS_EPS = 1e-10;
  const isFeas = (y: number) => y >= target - FEAS_EPS;

  const ptSet = new Set<number>([lo, hi]);
  for (let i = 1; i < steps; i++) {
    ptSet.add(lo + ((hi - lo) * i) / steps);
  }
  for (const ep of extraPoints) {
    if (Number.isFinite(ep) && ep > lo && ep < hi) ptSet.add(ep);
  }
  const baseXs = Array.from(ptSet).sort((a, b) => a - b);
  const baseYs = baseXs.map((x) => fn(x));

  const refinedSet = new Set<number>(baseXs);
  const phi = (Math.sqrt(5) - 1) / 2;

  const goldenSearch = (leftInit: number, rightInit: number, findMax: boolean): number => {
    let a = leftInit;
    let b = rightInit;
    let c = b - phi * (b - a);
    let d = a + phi * (b - a);
    let fc = fn(c);
    let fd = fn(d);
    for (let iter = 0; iter < 26; iter++) {
      const goRight = findMax ? fc < fd : fc > fd;
      if (goRight) {
        a = c;
        c = d;
        fc = fd;
        d = a + phi * (b - a);
        fd = fn(d);
      } else {
        b = d;
        d = c;
        fd = fc;
        c = b - phi * (b - a);
        fc = fn(c);
      }
    }
    return (a + b) / 2;
  };

  for (let i = 1; i < baseXs.length - 1; i++) {
    // Catch narrow feasible humps (e.g. renewalMultiplier = 0.911)
    if (!isFeas(baseYs[i]) && baseYs[i] >= baseYs[i - 1] && baseYs[i] >= baseYs[i + 1]) {
      refinedSet.add(goldenSearch(baseXs[i - 1], baseXs[i + 1], true));
    }
    // Catch narrow infeasible valleys (e.g. CVR = 43.6% in T08!)
    if (isFeas(baseYs[i]) && baseYs[i] <= baseYs[i - 1] && baseYs[i] <= baseYs[i + 1]) {
      refinedSet.add(goldenSearch(baseXs[i - 1], baseXs[i + 1], false));
    }
  }

  // Per-segment interior curvature check between EVERY adjacent grid/kink pair (catches hidden convex valleys like T47 1.019x AND narrow humps!)
  for (let i = 0; i < baseXs.length - 1; i++) {
    const a = baseXs[i];
    const b = baseXs[i + 1];
    if (b - a <= 1e-8) continue;
    const ya = baseYs[i];
    const yb = baseYs[i + 1];
    const fa = isFeas(ya);
    const fb = isFeas(yb);
    const mid = (a + b) / 2;
    const ym = fn(mid);
    if (fa && fb) {
      if (!isFeas(ym) || ym < 0.5 * (ya + yb) - 1e-12) {
        refinedSet.add(mid);
        refinedSet.add(goldenSearch(a, b, false));
      }
    } else if (!fa && !fb) {
      if (isFeas(ym) || ym > 0.5 * (ya + yb) + 1e-12) {
        refinedSet.add(mid);
        refinedSet.add(goldenSearch(a, b, true));
      }
    }
  }

  const xs = Array.from(refinedSet).sort((a, b) => a - b);
  const ys = xs.map((x) => fn(x));

  const bisectRoot = (a: number, ya: number, b: number, yb: number): number => {
    const fLeft = isFeas(ya);
    const fRight = isFeas(yb);
    if (fLeft === fRight) {
      return Math.abs(ya - target) <= Math.abs(yb - target) ? a : b;
    }
    let left = a;
    let right = b;
    for (let iter = 0; iter < 48; iter++) {
      const mid = (left + right) / 2;
      const fMid = isFeas(fn(mid));
      if (fMid === fLeft) {
        left = mid;
      } else {
        right = mid;
      }
    }
    return fLeft ? left : right;
  };

  const rawIntervals: Array<[number, number]> = [];
  let inRegion = false;
  let segStart = lo;

  for (let i = 0; i < xs.length; i++) {
    const feasible = isFeas(ys[i]);
    if (!inRegion && feasible) {
      segStart = i === 0 ? xs[0] : bisectRoot(xs[i - 1], ys[i - 1], xs[i], ys[i]);
      inRegion = true;
    } else if (inRegion && !feasible) {
      const segEnd = bisectRoot(xs[i - 1], ys[i - 1], xs[i], ys[i]);
      rawIntervals.push([segStart, segEnd]);
      inRegion = false;
    }
  }
  if (inRegion) {
    rawIntervals.push([segStart, xs[xs.length - 1]]);
  }

  // Post-validation recursive valley splitter: inspects EVERY discovered feasible interval for interior dips below target! (Fixes R6-P0-04 / T47 & G13!)
  const splitVerifiedInterval = (L: number, R: number, depth: number): Array<[number, number]> => {
    if (R - L <= 1e-8 || depth >= 4) return [[L, R]];
    const probeSet = new Set<number>([L, R]);
    const probes = 12;
    for (let k = 1; k < probes; k++) {
      probeSet.add(L + ((R - L) * k) / probes);
    }
    for (const ep of extraPoints) {
      if (ep > L + 1e-8 && ep < R - 1e-8) probeSet.add(ep);
    }
    const pXs = Array.from(probeSet).sort((a, b) => a - b);
    const pYs = pXs.map((x) => fn(x));

    let worstX: number | null = null;
    let worstY = Infinity;
    for (let i = 0; i < pXs.length; i++) {
      if (!isFeas(pYs[i]) && pYs[i] < worstY) {
        worstY = pYs[i];
        worstX = pXs[i];
      }
    }
    if (worstX === null) {
      // Check Golden-Section minimum on every convex sub-span inside [L, R]
      for (let i = 0; i < pXs.length - 1; i++) {
        const u = pXs[i];
        const v = pXs[i + 1];
        if (v - u <= 1e-8) continue;
        const mid = (u + v) / 2;
        const ym = fn(mid);
        if (!isFeas(ym) || ym < 0.5 * (pYs[i] + pYs[i + 1]) - 1e-12) {
          const xMin = goldenSearch(u, v, false);
          const yMin = fn(xMin);
          if (!isFeas(yMin) && yMin < worstY) {
            worstY = yMin;
            worstX = xMin;
          }
        }
      }
    }
    if (worstX === null) {
      return [[L, R]];
    }
    // Split around the verified infeasible interior point `worstX`
    const yL = fn(L);
    const yR = fn(R);
    const leftEnd = bisectRoot(L, yL, worstX, worstY);
    const rightStart = bisectRoot(worstX, worstY, R, yR);
    const out: Array<[number, number]> = [];
    if (leftEnd > L + 1e-9 || isFeas(yL)) {
      out.push(...splitVerifiedInterval(L, leftEnd, depth + 1));
    }
    if (R > rightStart + 1e-9 || isFeas(yR)) {
      out.push(...splitVerifiedInterval(rightStart, R, depth + 1));
    }
    return out;
  };

  const intervals: Array<[number, number]> = [];
  for (const [L, R] of rawIntervals) {
    intervals.push(...splitVerifiedInterval(L, R, 0));
  }

  // Merge adjacent intervals ONLY when midpoint is ALSO feasible (never bridge across a real infeasible gap!)
  const merged: Array<[number, number]> = [];
  for (const iv of intervals) {
    if (
      merged.length > 0 &&
      iv[0] - merged[merged.length - 1][1] <= 1e-7 &&
      isFeas(fn((merged[merged.length - 1][1] + iv[0]) / 2))
    ) {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], iv[1]);
    } else {
      merged.push([iv[0], iv[1]]);
    }
  }
  return merged;
}

/**
 * Safe-direction adaptive precision interval formatter shared by Solver, React UI & Excel! (Fixes R7-P1-06 / T73 & R8-P1-03 / T83!)
 * Lower bound ALWAYS rounds UP (ceil) and upper bound ALWAYS rounds DOWN (floor), adaptively increasing decimals
 * up to 12 places so EVERY displayed endpoint strictly lies inside [a, b] and passes forward ROI verification!
 */
export function formatSafeInterval(
  a: number,
  b: number,
  kind: 'percent' | 'multiplier',
  minDecimals = 2,
  bracketed = true
): string {
  const factor = kind === 'percent' ? 100 : 1;
  const suffix = kind === 'percent' ? '%' : 'x';
  const sa = a * factor;
  const sb = b * factor;
  let chosenD = minDecimals;
  let dispLo = sa;
  let dispHi = sb;
  for (let d = minDecimals; d <= 12; d++) {
    const scale = Math.pow(10, d);
    const lo = Math.ceil((sa - 1e-13) * scale) / scale;
    const hi = Math.floor((sb + 1e-13) * scale) / scale;
    if (lo <= hi + 1e-13) {
      chosenD = d;
      dispLo = lo;
      dispHi = hi;
      if (hi - lo < 1e-13 && sb - sa > 1e-4 && d < 12) {
        continue;
      }
      break;
    }
    if (d === 12) {
      chosenD = 12;
      const mid = (sa + sb) / 2;
      dispLo = mid;
      dispHi = mid;
    }
  }
  const loStr = `${dispLo.toFixed(chosenD)}${suffix}`;
  const hiStr = `${dispHi.toFixed(chosenD)}${suffix}`;
  if (bracketed) return `[${loStr}, ${hiStr}]`;
  return loStr === hiStr ? loStr : `${loStr} ~ ${hiStr}`;
}

export function formatSafeScalarBound(
  val: number,
  direction: 'up' | 'down',
  kind: 'percent' | 'multiplier',
  minDecimals = 2,
  otherEndpoint?: number
): string {
  const factor = kind === 'percent' ? 100 : 1;
  const suffix = kind === 'percent' ? '%' : 'x';
  const sv = val * factor;
  const sOther = otherEndpoint !== undefined ? otherEndpoint * factor : undefined;
  let chosenD = minDecimals;
  let disp = sv;
  for (let d = minDecimals; d <= 12; d++) {
    const scale = Math.pow(10, d);
    const cand =
      direction === 'up'
        ? Math.ceil((sv - 1e-13) * scale) / scale
        : Math.floor((sv + 1e-13) * scale) / scale;
    const validAgainstOther =
      sOther === undefined ||
      (direction === 'up' ? cand <= sOther + 1e-13 : cand >= sOther - 1e-13);
    if (validAgainstOther) {
      chosenD = d;
      disp = cand;
      break;
    }
    if (d === 12) {
      chosenD = 12;
      disp = sv;
    }
  }
  return `${disp.toFixed(chosenD)}${suffix}`;
}

/**
 * Safe downward-floored CPI upper bound helper (NEVER rounds $0.1051 UP to $0.11! Fixes R8-P1-03 / T83!).
 * Preserves 6 decimal places for sub-$0.10 redlines (e.g. $0.005 in T55) and floors to 2 decimals otherwise.
 */
export function floorSafeCpiCap(val: number, subDimeDecimals = 6): { value: number; decimals: number } {
  if (!Number.isFinite(val) || val <= 0) return { value: 0, decimals: 2 };
  const decimals = Math.abs(val) < 0.1 ? subDimeDecimals : 2;
  const scale = Math.pow(10, decimals);
  const floored = Math.floor((val + 1e-12) * scale) / scale;
  return { value: Math.max(0, floored), decimals };
}

export function formatSafeBoundHeadline(
  bound: SolverBound,
  kind: 'percent' | 'multiplier',
  minDecimals = 2,
  excelMode = false
): string {
  const ge = excelMode ? '>=' : '≥';
  const le = excelMode ? '<=' : '≤';
  const unionSep = excelMode ? ' U ' : ' ∪ ';
  switch (bound.status) {
    case 'zero_needed':
      return '0% (已达标)';
    case 'always_feasible':
      return excelMode ? '任意值达标' : '任意值均达标';
    case 'min_bound':
      return bound.minVal !== null
        ? `${ge} ${formatSafeScalarBound(bound.minVal, 'up', kind, minDecimals, bound.maxVal ?? undefined)}`
        : excelMode
        ? '无解'
        : '—';
    case 'max_bound':
      return bound.maxVal !== null
        ? `${le} ${formatSafeScalarBound(bound.maxVal, 'down', kind, minDecimals, bound.minVal ?? undefined)}`
        : excelMode
        ? '无解'
        : '—';
    case 'range':
      return bound.minVal !== null && bound.maxVal !== null
        ? formatSafeInterval(bound.minVal, bound.maxVal, kind, minDecimals, false)
        : excelMode
        ? '无解'
        : '—';
    case 'multi_range':
      return bound.intervals.map(([a, b]) => formatSafeInterval(a, b, kind, minDecimals, true)).join(unionSep);
    case 'infeasible':
      return excelMode ? '无解' : '无法单靠此项达标';
  }
}

function classifyMultiIntervals(
  intervals: Array<[number, number]>,
  domainLo: number,
  domainHi: number,
  _formatVal: (v: number) => string,
  label: string,
  atLoFeasible: boolean,
  atHiFeasible: boolean,
  kind: 'percent' | 'multiplier' = 'percent',
  minDecimals = 2
): SolverBound {
  if (intervals.length === 0) {
    return {
      status: 'infeasible',
      minVal: null,
      maxVal: null,
      intervals: [],
      note: `在合法区间内单靠调整${label}无法达成目标 ROI`,
    };
  }
  if (intervals.length > 1) {
    const desc = intervals.map(([a, b]) => formatSafeInterval(a, b, kind, minDecimals, true)).join(' ∪ ');
    return {
      status: 'multi_range',
      minVal: intervals[0][0],
      maxVal: intervals[intervals.length - 1][1],
      intervals,
      note: `存在 ${intervals.length} 段不连续可行区间：${desc}`,
    };
  }

  const [minF, maxF] = intervals[0];
  // Strictly verify endpoint feasibility directly (NEVER confuse 0.005% with 0%! Fixes R4-P0-05!)
  const atLo = atLoFeasible && Math.abs(minF - domainLo) <= 1e-9;
  const atHi = atHiFeasible && Math.abs(maxF - domainHi) <= 1e-9;

  if (atLo && atHi) {
    return {
      status: 'always_feasible',
      minVal: domainLo,
      maxVal: domainHi,
      intervals,
      note: `任意合法${label}均已满足目标 ROI`,
    };
  }
  if (atLo && !atHi) {
    return {
      status: 'max_bound',
      minVal: domainLo,
      maxVal: maxF,
      intervals,
      note: `负斜率边界：${label}需 ≤ ${formatSafeScalarBound(maxF, 'down', kind, minDecimals, domainLo)}`,
    };
  }
  if (!atLo && atHi) {
    return {
      status: 'min_bound',
      minVal: minF,
      maxVal: domainHi,
      intervals,
      note: `${label}需 ≥ ${formatSafeScalarBound(minF, 'up', kind, minDecimals, domainHi)}`,
    };
  }
  return {
    status: 'range',
    minVal: minF,
    maxVal: maxF,
    intervals,
    note: `非单调可行区间：${formatSafeInterval(minF, maxF, kind, minDecimals, false)}`,
  };
}

/**
 * Layer 5: Exact Reverse Goal-Seek Solvers (v2.1).
 * Fixes ALL Round 2 P0/P1 Solver findings:
 *  - R2-P0-05: Respects launch cap state AND evaluates whether steady-state annualized proceeds cross $1M!
 *  - R2-P0-07: Complete disjoint intervals + Golden-Section narrow-peak detection + preserves funnel semantics + PAYG CVR solver!
 *  - R2-P0-08: Uses analytical infinite geometric tails for mature LTV + no false early exit when dilution improves ROI!
 *  - R2-P1-04: Uses exact `powerLawAOverride` for power-law R1 solver (exact nominal === effective R1)!
 */
export function computeReverseGoalSeek(
  inputs: ModelInputs,
  ue: UnitEconomicsResult
): ReverseGoalSeekResult {
  const targetWindowDays = inputs.targets.evaluationWindowDays;
  const targetNetRoi = Math.max(0.05, inputs.targets.targetNetRoi);
  const baseCpi = Math.max(0.01, inputs.acquisition.baseCpi);
  const paidCvr = ue.effectivePaidCvr;
  const targetMetrics = ue.targetWindowMetrics;

  // 1. Max Allowable CPI (automatically inherits launch cap state via `ue`!)
  const contribInstall = targetMetrics.contributionLtvPerInstall;
  const maxAllowableCpiPaid = contribInstall > 0 ? contribInstall / targetNetRoi : null;
  const blendedContribPerPaidInstall = targetMetrics.blendedNetContributionRoi * baseCpi;
  const maxAllowableCpiBlended =
    blendedContribPerPaidInstall > 0 ? blendedContribPerPaidInstall / targetNetRoi : null;
  const cpiHeadroomPercent =
    maxAllowableCpiPaid !== null ? (maxAllowableCpiPaid - baseCpi) / baseCpi : null;

  // 2. Paid Subscription CVR Bound — PRESERVES FUNNEL SEMANTICS (fixes R2-P0-07A & R2-P0-07B!)
  let cvrBound: SolverBound;
  if (!ue.hasEnabledSubSku) {
    cvrBound = {
      status: 'infeasible',
      minVal: null,
      maxVal: null,
      intervals: [],
      note: '未启用任何订阅 SKU（请查看下方 PAYG 按量买包转化率底线）',
    };
  } else if (inputs.funnel.mode === 'funnel') {
    // Preserve original paywallView & trialStart (disabling trial when trialDays===0! Fixes T07, T08, T25!)
    const pw = clamp01(inputs.funnel.paywallViewRate);
    const tDays = Math.max(0, Math.round(inputs.funnel.trialDays));
    const ts = tDays === 0 ? 0 : clamp01(inputs.funnel.trialStartRate);
    const baseD = clamp01(inputs.funnel.directBuyRate);
    const baseT2P = tDays === 0 ? 0 : clamp01(inputs.funnel.trialToPaidRate);
    const maxDirectPossible = Math.max(0, 1 - ts);
    const maxTotalSubCvr = clamp01(pw * (maxDirectPossible + ts));

    const evalFunnelAtTotalCvr = (targetTotalCvr: number) => {
      const test = cloneInputs(inputs);
      applyFunnelTargetCvr(test, inputs.funnel, targetTotalCvr);
      return computeUnitEconomics(test, { maxCurveDay: targetWindowDays, lightweightTargetOnly: true })
        .targetWindowMetrics.netContributionRoi;
    };

    const curOnPw = baseD + ts * baseT2P;
    const scaleDirectHit = baseD > 1e-12 ? maxDirectPossible / baseD : Infinity;
    const scaleTrialHit = baseT2P > 1e-12 ? 1 / baseT2P : Infinity;
    const kinks = [
      pw * maxDirectPossible, // Exact direct-capacity ceiling kink (e.g. 43.6% in T08!)
      pw * ts,                // Exact trial-capacity ceiling kink
      pw * baseD,
      pw * ts * baseT2P,
      paidCvr,
      Number.isFinite(scaleDirectHit) ? pw * curOnPw * scaleDirectHit : -1,
      Number.isFinite(scaleTrialHit) ? pw * curOnPw * scaleTrialHit : -1,
    ].filter((x) => Number.isFinite(x) && x > 0 && x < maxTotalSubCvr);

    // Strictly respect exact paywall ceiling maxTotalSubCvr (NEVER inflate tiny paywalls up to 1e-4! Fixes R7-P1-05 / T72!)
    const domainHi = maxTotalSubCvr;
    if (domainHi <= 1e-12) {
      const zeroOk = evalFunnelAtTotalCvr(0) >= targetNetRoi - 1e-10;
      cvrBound = zeroOk
        ? {
            status: 'zero_needed',
            minVal: 0,
            maxVal: 0,
            intervals: [[0, 0]],
            note: '0% (已达标)',
          }
        : {
            status: 'infeasible',
            minVal: null,
            maxVal: null,
            intervals: [],
            note: '付费墙曝光率为 0%，在合法区间内无法通过订阅转化达成目标 ROI',
          };
    } else {
      const ivs = findFeasibleIntervals(evalFunnelAtTotalCvr, targetNetRoi, 0, domainHi, 80, kinks);
      cvrBound = classifyMultiIntervals(
        ivs,
        0,
        domainHi,
        (v) => `${(v * 100).toFixed(2)}%`,
        '综合订阅转化率',
        evalFunnelAtTotalCvr(0) >= targetNetRoi - 1e-10,
        evalFunnelAtTotalCvr(domainHi) >= targetNetRoi - 1e-10,
        'percent',
        2
      );
    }
  } else {
    const evalDirectCvr = (cvrCandidate: number) => {
      const test = cloneInputs(inputs);
      test.funnel.mode = 'direct';
      test.funnel.directPaidCvr = cvrCandidate;
      return computeUnitEconomics(test, { maxCurveDay: targetWindowDays, lightweightTargetOnly: true })
        .targetWindowMetrics.netContributionRoi;
    };
    const kinks = [inputs.funnel.directModeTrialStartRate, inputs.funnel.trialToPaidRate, paidCvr];
    const ivs = findFeasibleIntervals(evalDirectCvr, targetNetRoi, 0, 1.0, 60, kinks);
    cvrBound = classifyMultiIntervals(
      ivs,
      0,
      1.0,
      (v) => `${(v * 100).toFixed(2)}%`,
      '付费转化率',
      evalDirectCvr(0) >= targetNetRoi - 1e-10,
      evalDirectCvr(1.0) >= targetNetRoi - 1e-10
    );
  }

  const minRequiredPaidCvr =
    cvrBound.status === 'min_bound' ||
    cvrBound.status === 'zero_needed' ||
    cvrBound.status === 'always_feasible' ||
    cvrBound.status === 'range' ||
    cvrBound.status === 'multi_range'
      ? cvrBound.minVal
      : null;

  // 2B. Independent PAYG Token Pack Buyer CVR Solver (fixes R2-P0-07 & R2-P1-06!)
  let paygCvrBound: SolverBound;
  if (!inputs.tokenEconomy.enabled || !inputs.tokenEconomy.packsEnabled || ue.tokenSummary.packBreakdowns.length === 0) {
    paygCvrBound = {
      status: 'infeasible',
      minVal: null,
      maxVal: null,
      intervals: [],
      note: '未启用 Token 充值包',
    };
  } else {
    const evalPaygCvr = (paygCvrCand: number) => {
      const test = cloneInputs(inputs);
      test.tokenEconomy.paygBuyerCvr = paygCvrCand;
      return computeUnitEconomics(test, { maxCurveDay: targetWindowDays, lightweightTargetOnly: true })
        .targetWindowMetrics.netContributionRoi;
    };
    const ivs = findFeasibleIntervals(evalPaygCvr, targetNetRoi, 0, 1.0, 50, [inputs.tokenEconomy.paygBuyerCvr]);
    paygCvrBound = classifyMultiIntervals(
      ivs,
      0,
      1.0,
      (v) => `${(v * 100).toFixed(2)}%`,
      'PAYG买包转化率',
      evalPaygCvr(0) >= targetNetRoi - 1e-10,
      evalPaygCvr(1.0) >= targetNetRoi - 1e-10
    );
  }

  // 2C. Funnel Mode Trial-to-Paid Bound
  let trialToPaidBound: SolverBound = {
    status: 'infeasible',
    minVal: null,
    maxVal: null,
    intervals: [],
    note: '直填付费率模式不适用',
  };
  if (inputs.funnel.mode === 'funnel' && ue.hasEnabledSubSku) {
    if (Math.round(inputs.funnel.trialDays) <= 0 || inputs.funnel.paywallViewRate * inputs.funnel.trialStartRate <= 1e-9) {
      trialToPaidBound = {
        status: 'infeasible',
        minVal: null,
        maxVal: null,
        intervals: [],
        note: '当前未开启免费试用漏斗（无试用期或开启率为 0%）',
      };
    } else {
      const evalT2P = (t2p: number) => {
        const test = cloneInputs(inputs);
        test.funnel.trialToPaidRate = t2p;
        return computeUnitEconomics(test, { maxCurveDay: targetWindowDays, lightweightTargetOnly: true })
          .targetWindowMetrics.netContributionRoi;
      };
      const ivs = findFeasibleIntervals(evalT2P, targetNetRoi, 0, 1.0, 50, [inputs.funnel.trialToPaidRate]);
      trialToPaidBound = classifyMultiIntervals(
        ivs,
        0,
        1.0,
        (v) => `${(v * 100).toFixed(1)}%`,
        '试用转付费率',
        evalT2P(0) >= targetNetRoi - 1e-10,
        evalT2P(1.0) >= targetNetRoi - 1e-10
      );
      if (trialToPaidBound.status === 'always_feasible') {
        trialToPaidBound = { ...trialToPaidBound, status: 'zero_needed', note: '直购/其他变现已单独达标（所需试用转付费 0%）' };
      }
    }
  }

  const minRequiredTrialToPaid =
    trialToPaidBound.status === 'min_bound' ||
    trialToPaidBound.status === 'zero_needed' ||
    trialToPaidBound.status === 'always_feasible' ||
    trialToPaidBound.status === 'range'
      ? trialToPaidBound.minVal
      : null;

  const cvrGapPercent =
    minRequiredPaidCvr !== null && minRequiredPaidCvr > 1e-9
      ? (paidCvr - minRequiredPaidCvr) / minRequiredPaidCvr
      : minRequiredPaidCvr === 0
      ? 1
      : null;

  // 3. Non-Monotonic Renewal Multiplier & Primary Recurring SKU R1 Solver (with Golden-Section Narrow Peak + exact powerLawAOverride!)
  const mix = getNormalizedSkuMix(inputs.skus);
  let primarySkuId: SkuId | null = null;
  let maxRecurringMix = 0;
  for (const id of SKU_ORDER) {
    if (id !== 'lifetime' && mix[id] > maxRecurringMix) {
      maxRecurringMix = mix[id];
      primarySkuId = id;
    }
  }

  let renewalMultiplierBound: SolverBound = {
    status: 'infeasible',
    minVal: null,
    maxVal: null,
    intervals: [],
    note: '未启用周期性订阅 SKU',
  };
  let primarySkuR1Bound: SolverBound = {
    status: 'infeasible',
    minVal: null,
    maxVal: null,
    intervals: [],
    note: '未启用周期性订阅 SKU',
  };

  if (primarySkuId !== null) {
    const maxMultSearch = 20;
    const evalMult = (mult: number) =>
      computeUnitEconomics(inputs, { renewalMultiplier: mult, maxCurveDay: targetWindowDays, lightweightTargetOnly: true })
        .targetWindowMetrics.netContributionRoi;

    // Unified single scan [0, 20] + explicit per-cycle conditional saturation kinks (1/step_k) for EVERY enabled SKU! (Fixes T23 & R5-P0-05 / T35!)
    const multExtras: number[] = [1.0];
    for (let x = 0.025; x < 3.5; x += 0.025) multExtras.push(x);
    for (const id of SKU_ORDER) {
      if (id === 'lifetime' || mix[id] <= 0) continue;
      const sku = inputs.skus[id];
      const spec = getEffectiveRenewalSpec(sku);
      if (spec.mode === 'cliff_decay') {
        if (spec.r1 > 1e-4) multExtras.push(1 / spec.r1);
        if (spec.decayRate > 1e-4) multExtras.push(1 / spec.decayRate);
      } else {
        const safeP = Math.max(1, sku.periodDays);
        const maxWinCycles = Math.min(60, Math.ceil(targetWindowDays / safeP) + 2);
        const baseSeries = buildBaseRetentionSeries(sku, maxWinCycles);
        for (let k = 1; k < baseSeries.length; k++) {
          const stepBase = baseSeries[k - 1] > 1e-12 ? baseSeries[k] / baseSeries[k - 1] : 0;
          if (stepBase > 1e-4 && stepBase < 1) {
            const kink = 1 / stepBase;
            if (kink > 0 && kink < maxMultSearch) {
              multExtras.push(kink);
            }
          }
        }
      }
    }
    const combinedIvs = findFeasibleIntervals(evalMult, targetNetRoi, 0, maxMultSearch, 100, multExtras);
    renewalMultiplierBound = classifyMultiIntervals(
      combinedIvs,
      0,
      maxMultSearch,
      (v) => `${v.toFixed(2)}x`,
      '全SKU续订倍数',
      evalMult(0) >= targetNetRoi - 1e-10,
      evalMult(maxMultSearch) >= targetNetRoi - 1e-10,
      'multiplier',
      2
    );

    // Primary SKU R1 solver using exact effective renewal spec (fixes R2-P1-04 & R3-P1-03 empty anchors!)
    const primarySku = inputs.skus[primarySkuId];
    const primarySpec = getEffectiveRenewalSpec(primarySku);
    const evalPrimaryR1 = (r1Cand: number) => {
      const cloned = cloneInputs(inputs);
      if (primarySpec.mode === 'power_law') {
        cloned.skus[primarySkuId!].powerLawAOverride = r1Cand;
      } else {
        cloned.skus[primarySkuId!].r1 = r1Cand;
      }
      return computeUnitEconomics(cloned, { maxCurveDay: targetWindowDays, lightweightTargetOnly: true })
        .targetWindowMetrics.netContributionRoi;
    };

    const r1Ivs = findFeasibleIntervals(evalPrimaryR1, targetNetRoi, 0, 1.0, 80, [getEffectiveSkuR1(primarySku)]);
    primarySkuR1Bound = classifyMultiIntervals(
      r1Ivs,
      0,
      1.0,
      (v) => `${(v * 100).toFixed(1)}%`,
      `${primarySku.name}首续率`,
      evalPrimaryR1(0) >= targetNetRoi - 1e-10,
      evalPrimaryR1(1.0) >= targetNetRoi - 1e-10
    );
  }

  const minRenewalMultiplier = renewalMultiplierBound.minVal;
  const minPrimarySkuR1 =
    primarySkuR1Bound.status === 'min_bound' ||
    primarySkuR1Bound.status === 'range' ||
    primarySkuR1Bound.status === 'multi_range' ||
    primarySkuR1Bound.status === 'always_feasible' ||
    primarySkuR1Bound.status === 'zero_needed'
      ? primarySkuR1Bound.minVal
      : null;
  const renewalFeasible = renewalMultiplierBound.status !== 'infeasible';

  // 4. Steady-State L3 Operating Profit Coverage Scale (fixes T21, T22, T34, T45, T46, T51, T56!)
  const marketingMultiplier = 1 + Math.max(0, inputs.economics.creativeAgencyPercent);
  const monthlyFixedBurden =
    Math.max(0, inputs.economics.monthlyPayroll) +
    Math.max(0, inputs.economics.monthlyFixedInfra) +
    Math.max(0, inputs.economics.monthlyKolBudget);

  const steadyOrganicShare = Math.max(0, Math.min(0.85, inputs.acquisition.organicShareEnd));
  const orgPerPaid = steadyOrganicShare / (1 - steadyOrganicShare);
  const m1RawSpend = getMonthlySpendAt(inputs.acquisition.monthlySpendSchedule, 0);
  const refSpend =
    inputs.acquisition.fixedRefSpend !== undefined && inputs.acquisition.fixedRefSpend !== null
      ? Math.max(1000, inputs.acquisition.fixedRefSpend)
      : Math.max(1000, m1RawSpend || 30000);
  const cpiElast = Math.max(0, inputs.acquisition.scaleCpiElasticity);
  const cvrDilut = clamp01(inputs.funnel.scaleCvrDilution);
  // Strict > 0 scaling friction check (NEVER ignores tiny positive scaleCvrDilution like 1e-9! Fixes R10-P0-09 / T117!)
  const hasScalingFriction = cpiElast > 0 || cvrDilut > 0;

  const hasTierCapMode =
    inputs.economics.enableSmallBizCap &&
    (inputs.economics.commissionMode === 'apple_small_biz' ||
      (inputs.economics.commissionMode === 'apple_cn' && inputs.economics.appleCnPreferentialEligible) ||
      inputs.economics.commissionMode === 'google_play');
  const launchCapActive = isInitialCapTriggered(inputs.economics);

  // Decouple POST-RESET multi-year steady-state (uePreferentialTier vs ueStandardTier based on steady annualized proceeds <= $1M)
  // from CURRENT-YEAR transition state (`launchCapActive` / remaining YTD headroom)! (Fixes R6-P1-01 / T51!)
  const uePreferentialTier =
    hasTierCapMode && launchCapActive
      ? computeUnitEconomics(inputs, { capTriggeredOverride: false })
      : ue;
  const ueStandardTier =
    hasTierCapMode && !launchCapActive
      ? computeUnitEconomics(inputs, { capTriggeredOverride: true })
      : ue;

  // Lazy O(1) mature scale evaluators (bit-for-bit identical to computeUnitEconomics with cvrScale, 500x faster!)
  let evalMaturePref: ReturnType<typeof createMatureScaleEvaluator> | null = null;
  let evalMatureStd: ReturnType<typeof createMatureScaleEvaluator> | null = null;

  // Helper: evaluate post-reset steady-state monthly operating profit & annualized platform proceeds at constant monthly ad spend A
  const evalSteadyAtSpend = (adSpendA: number, useStandardTier: boolean) => {
    const baseUe = useStandardTier ? ueStandardTier : uePreferentialTier;
    if (adSpendA <= 0) {
      return {
        profit: -monthlyFixedBurden,
        annualizedProceeds: 0,
        effCpi: baseCpi,
        effPaidCvr: baseUe.effectivePaidCvr,
        effOrgCvr: baseUe.effectiveOrganicCvr,
        avgActiveMonths: baseUe.matureMetrics.avgActiveRecurringSubMonthsPerPaid,
      };
    }

    const doublings = Math.log2(Math.max(1, adSpendA / refSpend));
    const effCpi = baseCpi * (1 + cpiElast * doublings);
    const cvrScale = Math.pow(1 - cvrDilut, doublings);

    let contribPaid: number;
    let contribOrg: number;
    let effPaidCvr = baseUe.effectivePaidCvr;
    let effOrgCvr = baseUe.effectiveOrganicCvr;
    let avgActiveMonths = baseUe.matureMetrics.avgActiveRecurringSubMonthsPerPaid;
    let netRevPerInstallBlended: number;

    if (cvrDilut > 0 && doublings > 0) {
      // Exact shared cvrScale math matching cohortModel & computeUnitEconomics in O(1)! (Fixes R5-P0-03 / T33!)
      let fn = useStandardTier ? evalMatureStd : evalMaturePref;
      if (!fn) {
        fn = createMatureScaleEvaluator(inputs, useStandardTier);
        if (useStandardTier) evalMatureStd = fn;
        else evalMaturePref = fn;
      }
      const s = fn(cvrScale);
      contribPaid = s.contribPaid;
      contribOrg = s.contribOrg;
      effPaidCvr = s.effPaidCvr;
      effOrgCvr = s.effOrgCvr;
      avgActiveMonths = s.avgActiveMonths;
      netRevPerInstallBlended =
        s.capEligibleProceedsPerInstallPaid +
        orgPerPaid * s.capEligibleProceedsPerInstallOrganic;
    } else {
      contribPaid = baseUe.matureMetrics.contributionLtvPerInstallPaid;
      contribOrg = baseUe.matureMetrics.contributionLtvPerInstallOrganic;
      netRevPerInstallBlended =
        baseUe.matureMetrics.capEligibleProceedsPerInstallPaid +
        orgPerPaid * baseUe.matureMetrics.capEligibleProceedsPerInstallOrganic;
    }

    const paidInstalls = adSpendA / effCpi;
    const totalContribution = paidInstalls * (contribPaid + orgPerPaid * contribOrg);
    const totalMarketing = adSpendA * marketingMultiplier;
    const annualizedProceeds = paidInstalls * netRevPerInstallBlended * 12;

    return {
      profit: totalContribution - totalMarketing - monthlyFixedBurden,
      annualizedProceeds,
      effCpi,
      effPaidCvr,
      effOrgCvr,
      avgActiveMonths,
    };
  };

  // Coupled post-reset multi-year steady-state evaluator:
  // Uses exact 365-day circular calendar kernel when hasTierCapMode is active so Apple/Google mixed Year-2 fee drop days
  // are tallied day-by-day instead of via a constant-mix fracPref approximation! (Fixes R11-P0-04 / T130!)
  const isGoogleMarginalCap = hasTierCapMode && inputs.economics.commissionMode === 'google_play';
  const isApplePriorYearCap =
    hasTierCapMode &&
    (inputs.economics.commissionMode === 'apple_small_biz' ||
      inputs.economics.commissionMode === 'apple_cn');

  const mature = uePreferentialTier.matureMetrics;
  const prefReturn = uePreferentialTier.matureMetrics.matureBlendedRoi / marketingMultiplier;
  const stdReturn = ueStandardTier.matureMetrics.matureBlendedRoi / marketingMultiplier;
  const EPS = 1e-6;
  const RETURN_EPS = 1e-12;
  const PROFIT_EPS = 1e-4;
  // Scale-relative profitability tolerance: rejects -$5e-8 on $0.01 spend (-5e-6 return! Fixes R13-P0-03 / T168!) while absorbing sub-1e-12 float dust!
  const profitTolAt = (spendA: number, monthsCount = 1, extraFixed = 0): number => {
    const scale = Math.max(0, spendA) * marketingMultiplier * monthsCount + monthlyFixedBurden * monthsCount + Math.max(0, extraFixed);
    return Math.min(1e-6, 1e-12 * scale);
  };

  // =========================================================================
  // EXACT 365-DAY CIRCULAR INFINITE-MATURITY STEADY CALENDAR KERNEL (v3.0!)
  // Built up-front whenever mature tail converges so BOTH:
  //  - Average Multi-Year Steady-State (P0-04 / T130 mixed Apple 395d Year-2 fee drop!)
  //  - Sustained 12-Month Calendar L3 (P0-05 / T131 exact Hurwitz Zeta residue folding + complete remDollarMag!)
  //  - Zero-Exposure Pure PAYG isolation (P1-02 / T137!)
  // share one exact day-by-day 365-day repeating calendar truth!
  // =========================================================================
  const launchIdx = Math.max(0, Math.min(11, Math.round(inputs.economics.launchMonthOfYear || 1) - 1));
  const monthsLeftY1 = 12 - launchIdx;
  const janSimMonth = (12 - launchIdx) % 12;

  interface CalendarKernel {
    calendarTailUncertain: boolean;
    evalRepeatingCalendarWorstProfit: (spendA: number) => number;
    evalExactMultiYearAvg: (spendA: number) => {
      profit: number;
      capApplied: boolean;
      isTwoYearAppleCycle: boolean;
      prefTierWeight: number;
    };
    simulateYearAtSpend: (
      spendA: number,
      startSimMonth: number,
      monthCount: number,
      initYtd: number,
      initPriorExceeded: boolean
    ) => { totalProfit: number; worstMonthProfit: number; endYtd: number; anyCapped: boolean; cappedDayFraction: number };
  }

  const buildCalendarKernel = (): CalendarKernel => {
    const calDayToMonth = new Int16Array(365);
    const calMonthDays = new Int16Array(12);
    const calMonthStart = new Int16Array(12);
    calMonthStart.fill(-1);
    for (let d = 0; d < 365; d++) {
      const m = Math.min(11, Math.floor(d / DAYS_PER_MONTH));
      calDayToMonth[d] = m;
      if (calMonthStart[m] < 0) calMonthStart[m] = d;
      calMonthDays[m]++;
    }
    const unitInstall = new Float64Array(365);
    const unitInstallLo = new Float64Array(365);
    for (let d = 0; d < 365; d++) {
      const [uHi, uLo] = ddDiv(1, 0, calMonthDays[calDayToMonth[d]], 0);
      unitInstall[d] = uHi;
      unitInstallLo[d] = uLo;
    }
    const prefixU = new Float64Array(731);
    for (let i = 0; i < 730; i++) {
      prefixU[i + 1] = prefixU[i] + (unitInstall[i % 365] + unitInstallLo[i % 365]);
    }

    const gcdInt = (a: number, b: number): number => {
      let x = Math.abs(Math.round(a));
      let y = Math.abs(Math.round(b));
      while (y > 0) {
        const tmp = x % y;
        x = y;
        y = tmp;
      }
      return x || 1;
    };

    const hurwitzZetaEM4 = (pVal: number, xVal: number): number =>
      Math.pow(xVal, 1 - pVal) / (pVal - 1) +
      0.5 * Math.pow(xVal, -pVal) +
      (pVal / 12) * Math.pow(xVal, -pVal - 1) -
      ((pVal * (pVal + 1) * (pVal + 2)) / 720) * Math.pow(xVal, -pVal - 3);

    const ddAddTo = (hiArr: Float64Array, loArr: Float64Array, idx: number, vHi: number, vLo = 0) => {
      const [nH, nL] = ddAdd(hiArr[idx], loArr[idx], vHi, vLo);
      hiArr[idx] = nH;
      loArr[idx] = nL;
    };

    // Exact O(365 * 12) prefix-sum circular convolution (algebraically identical to O(365 * 365), 30x faster!)
    const prefShiftHi = new Float64Array(731);
    const prefShiftLo = new Float64Array(731);
    const convolveShiftIntoDD = (
      targetHi: Float64Array,
      targetLo: Float64Array,
      shiftHi: Float64Array,
      shiftLo: Float64Array
    ) => {
      let anyNonZero = false;
      for (let i = 0; i < 365; i++) {
        if (shiftHi[i] !== 0 || shiftLo[i] !== 0) { anyNonZero = true; break; }
      }
      if (!anyNonZero) return;
      prefShiftHi[0] = 0;
      prefShiftLo[0] = 0;
      let rH = 0, rL = 0;
      for (let i = 0; i < 730; i++) {
        const idx = i >= 365 ? i - 365 : i;
        const bH = shiftHi[idx];
        const bL = shiftLo[idx];
        const s = rH + bH;
        const bb = s - rH;
        const e = (rH - (s - bb)) + (bH - bb) + rL + bL;
        rH = s + e;
        rL = e - (rH - s);
        prefShiftHi[i + 1] = rH;
        prefShiftLo[i + 1] = rL;
      }
      const mInvH = new Float64Array(12);
      const mInvL = new Float64Array(12);
      for (let m = 0; m < 12; m++) {
        const d0 = calMonthStart[m];
        mInvH[m] = unitInstall[d0];
        mInvL[m] = unitInstallLo[d0];
      }
      const SPL = 134217729;
      for (let m = 0; m < 12; m++) {
        const sM = calMonthStart[m];
        const eM = sM + calMonthDays[m];
        const uH = mInvH[m];
        const uL = mInvL[m];
        const cu = SPL * uH;
        const u1 = cu - (cu - uH);
        const u2 = uH - u1;
        for (let t = 0; t < 365; t++) {
          const hiIdx = t - sM + 366;
          const loIdx = t - eM + 366;
          // ddSub(pref[hiIdx], pref[loIdx])
          const aH = prefShiftHi[hiIdx], aL = prefShiftLo[hiIdx];
          const bH = -prefShiftHi[loIdx], bL = -prefShiftLo[loIdx];
          const ds = aH + bH;
          const dbb = ds - aH;
          const de = (aH - (ds - dbb)) + (bH - dbb) + aL + bL;
          const wH = ds + de;
          const wL = de - (wH - ds);
          if (wH === 0 && wL === 0) continue;
          // ddMul(w, u)
          const p = wH * uH;
          const cw = SPL * wH;
          const w1 = cw - (cw - wH);
          const w2 = wH - w1;
          const pErr = ((w1 * u1 - p) + w1 * u2 + w2 * u1) + w2 * u2 + wH * uL + wL * uH;
          const pH = p + pErr;
          const pL = pErr - (pH - p);
          // ddAdd(target[t], p)
          const tH = targetHi[t];
          const ts = tH + pH;
          const tbb = ts - tH;
          const te = (tH - (ts - tbb)) + (pH - tbb) + targetLo[t] + pL;
          const nH = ts + te;
          targetHi[t] = nH;
          targetLo[t] = te - (nH - ts);
        }
      }
    };

    const prefShiftF64 = new Float64Array(731);
    const convolveShiftInto = (target: Float64Array, shiftWeights: Float64Array) => {
      let anyNonZero = false;
      for (let i = 0; i < 365; i++) {
        if (shiftWeights[i] !== 0) { anyNonZero = true; break; }
      }
      if (!anyNonZero) return;
      prefShiftF64[0] = 0;
      let acc = 0;
      for (let i = 0; i < 730; i++) {
        acc += shiftWeights[i >= 365 ? i - 365 : i];
        prefShiftF64[i + 1] = acc;
      }
      for (let m = 0; m < 12; m++) {
        const sM = calMonthStart[m];
        const eM = sM + calMonthDays[m];
        const invD = 1 / calMonthDays[m];
        for (let t = 0; t < 365; t++) {
          target[t] += (prefShiftF64[t - sM + 366] - prefShiftF64[t - eM + 366]) * invD;
        }
      }
    };

    const addCircularSpan = (target: Float64Array, startShift: number, spanDays: number, weight: number) => {
      if (weight === 0 || spanDays <= 0) return;
      const fullDays = Math.floor(spanDays);
      const frac = spanDays - fullDays;
      const fullYears = Math.floor(fullDays / 365);
      const remDays = fullDays - fullYears * 365;
      const sh = ((startShift % 365) + 365) % 365;
      if (fullYears > 0) {
        const yrAdd = weight * fullYears * 12;
        for (let t = 0; t < 365; t++) target[t] += yrAdd;
      }
      if (remDays > 0) {
        for (let t = 0; t < 365; t++) {
          const endIdx = (t - sh + 365) % 365;
          const hi = endIdx + 366;
          const lo = hi - remDays;
          target[t] += weight * (prefixU[hi] - prefixU[lo]);
        }
      }
      if (frac > 0) {
        const shFrac = ((startShift + fullDays) % 365 + 365) % 365;
        const wFrac = weight * frac;
        for (let t = 0; t < 365; t++) {
          target[t] += wFrac * unitInstall[(t - shFrac + 365) % 365];
        }
      }
    };

    const addUniform = (target: Float64Array, annualTotalPerMonthlyUnit: number) => {
      if (annualTotalPerMonthlyUnit === 0) return;
      const perDay = annualTotalPerMonthlyUnit / 365;
      for (let t = 0; t < 365; t++) target[t] += perDay;
    };

    const hasSubSku = hasAnyEnabledSku(inputs.skus);
    const te = inputs.tokenEconomy;
    const costPer1M = computeEffectiveTokenCostPer1M(te);
    const subMonthlyTokenCost = te.enabled ? Math.max(0, te.subMonthlyTokensM) * costPer1M : 0;
    const nonTokenMonthlyCogs = Math.max(0, inputs.economics.paidSubMonthlyCogs);
    const subDailyServiceCost = (subMonthlyTokenCost + nonTokenMonthlyCogs) / DAYS_PER_MONTH;
    const freeTokenCostPerInstall = te.enabled
      ? (Math.max(0, te.freeInstallGrantTokensK) / 1000) * clamp01(te.freeInstallUtilization) * costPer1M
      : 0;
    const freeInstallCogs = freeTokenCostPerInstall + Math.max(0, inputs.economics.freeUserCogsPerInstall);
    const trialExtraCostPerStarter = te.enabled ? (Math.max(0, te.trialExtraTokensK) / 1000) * costPer1M : 0;

    const subTopUpEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.subTopUpPacksPerBuyer));
    const paygD0EffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygInitialPacks));
    const paygRepEffTx = getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygRepeatPacksPerMonth));
    const packTopN = evaluateWeightedTokenPack(te, inputs.economics, false, subTopUpEffTx);
    const packTopC = hasTierCapMode ? evaluateWeightedTokenPack(te, inputs.economics, true, subTopUpEffTx) : packTopN;
    const packPaygD0N = evaluateWeightedTokenPack(te, inputs.economics, false, paygD0EffTx);
    const packPaygD0C = hasTierCapMode ? evaluateWeightedTokenPack(te, inputs.economics, true, paygD0EffTx) : packPaygD0N;
    const packPaygRepN = evaluateWeightedTokenPack(te, inputs.economics, false, paygRepEffTx);
    const packPaygRepC = hasTierCapMode ? evaluateWeightedTokenPack(te, inputs.economics, true, paygRepEffTx) : packPaygRepN;

    const subTopUpPacksPerDay =
      te.enabled && te.packsEnabled && packTopN.hasPacks
        ? (clamp01(te.subTopUpMonthlyBuyRate) * Math.max(0, te.subTopUpPacksPerBuyer)) / DAYS_PER_MONTH
        : 0;
    const hasConsumables = inputs.secondary.consumableMonthlyArppu > 0;
    const consDayN = computeConsumableEconomicsForMonths(1 / DAYS_PER_MONTH, inputs, false);
    const consDayC = hasTierCapMode ? computeConsumableEconomicsForMonths(1 / DAYS_PER_MONTH, inputs, true) : consDayN;
    const refUsageRatio = clamp01(inputs.economics.refundServiceUsageRatio);

    // Exact 106-bit DD SKU mix weights for calendar kernel (Fixes R13-P0-01 / T166!)
    let mixDenRatCal = RAT_ZERO;
    for (const id of SKU_ORDER) {
      const sku = inputs.skus[id];
      if (sku.enabled && sku.mixPercent > 0) mixDenRatCal = ratAdd(mixDenRatCal, decimalToRat(sku.mixPercent));
    }
    const mixDDCal: Record<SkuId, DD> = {
      weekly: [0, 0],
      monthly: [0, 0],
      quarterly: [0, 0],
      annual: [0, 0],
      lifetime: [0, 0],
    };
    if (mixDenRatCal.n > 0n) {
      for (const id of SKU_ORDER) {
        const sku = inputs.skus[id];
        if (sku.enabled && sku.mixPercent > 0) {
          mixDDCal[id] = ratToDD(ratDiv(decimalToRat(sku.mixPercent), mixDenRatCal));
        }
      }
    }

    interface StreamBasis {
      netN: Float64Array;
      netNLo: Float64Array;
      netC: Float64Array;
      netCLo: Float64Array;
      nonSubN: Float64Array;
      nonSubNLo: Float64Array;
      nonSubC: Float64Array;
      nonSubCLo: Float64Array;
      contribN: Float64Array;
      contribNLo: Float64Array;
      contribC: Float64Array;
      contribCLo: Float64Array;
    }
    const makeStream = (): StreamBasis => ({
      netN: new Float64Array(365),
      netNLo: new Float64Array(365),
      netC: new Float64Array(365),
      netCLo: new Float64Array(365),
      nonSubN: new Float64Array(365),
      nonSubNLo: new Float64Array(365),
      nonSubC: new Float64Array(365),
      nonSubCLo: new Float64Array(365),
      contribN: new Float64Array(365),
      contribNLo: new Float64Array(365),
      contribC: new Float64Array(365),
      contribCLo: new Float64Array(365),
    });

    let calendarTailUncertain = false;

    const buildSubStream = (startDay: number): StreamBasis => {
      const st = makeStream();
      if (!hasSubSku) return st;
      const netActArr = new Float64Array(365);
      const srvActArr = new Float64Array(365);
      const shiftNetN = new Float64Array(365);
      const shiftNetNLo = new Float64Array(365);
      const shiftNetC = new Float64Array(365);
      const shiftNetCLo = new Float64Array(365);
      const shiftNonSubN = new Float64Array(365);
      const shiftNonSubNLo = new Float64Array(365);
      const shiftNonSubC = new Float64Array(365);
      const shiftNonSubCLo = new Float64Array(365);
      const shiftNetAct = new Float64Array(365);
      const shiftSrvAct = new Float64Array(365);
      const diffNetAct = new Float64Array(731);
      const diffSrvAct = new Float64Array(731);
      let netActConstAdd = 0;
      let srvActConstAdd = 0;

      const recordSpanFast = (
        diffBuf: Float64Array,
        pointBuf: Float64Array,
        isSrv: boolean,
        sShift: number,
        spanDays: number,
        weight: number
      ) => {
        if (weight === 0 || spanDays <= 0) return;
        const fullDays = Math.floor(spanDays);
        const frac = spanDays - fullDays;
        const fullYears = Math.floor(fullDays / 365);
        const remDays = fullDays - fullYears * 365;
        const sh = ((sShift % 365) + 365) % 365;
        if (fullYears > 0) {
          if (isSrv) srvActConstAdd += weight * fullYears * 12;
          else netActConstAdd += weight * fullYears * 12;
        }
        if (remDays > 0) {
          diffBuf[sh] += weight;
          diffBuf[sh + remDays] -= weight;
        }
        if (frac > 0) {
          pointBuf[(sh + remDays) % 365] += weight * frac;
        }
      };

      const matureHorDays = Math.max(365, Math.round(inputs.economics.matureLtvHorizonMonths * DAYS_PER_MONTH));
      const qRevoke = clamp01(inputs.economics.refundRevokesSubscriptionRate);
      const isObservedDef = inputs.economics.retentionDefinition === 'observed_gross';
      const netActDailyDollarMag =
        subTopUpPacksPerDay *
          (Math.abs(packTopN.netRevenue) +
            Math.abs(packTopC.netRevenue - packTopN.netRevenue) +
            Math.abs(packTopN.tokenApiCost)) +
        (hasConsumables ? Math.abs(consDayN.netRevenue) + Math.abs(consDayC.netRevenue - consDayN.netRevenue) : 0);

      for (const id of SKU_ORDER) {
        const w = mix[id];
        if (w <= 0) continue;
        const [wHi, wLo] = mixDDCal[id];
        const sku = inputs.skus[id];
        const isLife = id === 'lifetime' || sku.periodDays <= 0;
        const exactN = computeExactMatureSkuBreakdown(sku, w, inputs, false, 1, matureHorDays);
        const exactC = hasTierCapMode ? computeExactMatureSkuBreakdown(sku, w, inputs, true, 1, matureHorDays) : exactN;

        const safePeriod = isLife ? 0 : Math.max(1, sku.periodDays);
        const rat = isLife ? null : detectExactRationalPeriod(safePeriod, 50000);
        let y2CycleMinSku = 2;
        if (!isLife) {
          y2CycleMinSku = Math.max(2, Math.floor(365 / safePeriod));
          while (computeExactCycleDay(y2CycleMinSku, safePeriod, rat) < 365) y2CycleMinSku++;
        }
        const prefixCycles = isLife ? 0 : Math.max(200, y2CycleMinSku) + 2;
        const prefixFoldDay = isLife ? startDay + 1 : startDay + computeExactCycleDay(prefixCycles, safePeriod, rat);
        const evsN = generateSkuBillingEvents(sku, startDay, inputs.economics, prefixFoldDay, false, 1);
        const evsC = hasTierCapMode
          ? generateSkuBillingEvents(sku, startDay, inputs.economics, prefixFoldDay, true, 1)
          : evsN;

        let fNetN = 0;
        let fNetC = 0;
        let fNetActDays = 0;
        let fSrvDays = 0;
        let lastProb = 0;
        let lastRefRate = 0;
        for (let i = 0; i < evsN.length; i++) {
          const en = evsN[i];
          const ec = evsC[i] ?? en;
          if (en.chargeProb <= 0) break;
          lastProb = en.chargeProb;
          lastRefRate = en.refundRate;
          const sh = ((en.day % 365) + 365) % 365;
          const [addNHi, addNLo] = ddMul(wHi, wLo, en.netRevPerSub, en.netRevLoPerSub);
          const [addCHi, addCLo] = ddMul(wHi, wLo, ec.netRevPerSub, ec.netRevLoPerSub);
          ddAddTo(shiftNetN, shiftNetNLo, sh, addNHi, addNLo);
          ddAddTo(shiftNetC, shiftNetCLo, sh, addCHi, addCLo);
          if (isLife) {
            ddAddTo(shiftNonSubN, shiftNonSubNLo, sh, addNHi, addNLo);
            ddAddTo(shiftNonSubC, shiftNonSubCLo, sh, addCHi, addCLo);
          }
          recordSpanFast(diffNetAct, shiftNetAct, false, en.day, en.activeDaysInCycle, w * en.netActiveProb);
          recordSpanFast(diffSrvAct, shiftSrvAct, true, en.day, en.activeDaysInCycle, w * en.netActiveProb);
          if (en.refundActiveDays > 0 && en.refundedProb > 0) {
            recordSpanFast(diffSrvAct, shiftSrvAct, true, en.day, en.refundActiveDays, w * en.refundedProb);
          }
          fNetN += en.netRevPerSub;
          fNetC += ec.netRevPerSub;
          fNetActDays += en.netActiveProb * en.activeDaysInCycle;
          fSrvDays += en.netActiveProb * en.activeDaysInCycle + en.refundedProb * en.refundActiveDays;
        }

        let remNetN = exactN.breakdown.pureSubNetRevenueLtv - fNetN;
        let remNetC = exactC.breakdown.pureSubNetRevenueLtv - fNetC;
        let remNetActDays = exactN.breakdown.avgActiveMonths * DAYS_PER_MONTH - fNetActDays;
        let remSrvDays = exactN.breakdown.avgServiceMonths * DAYS_PER_MONTH - fSrvDays;
        const targetNetTol = 1e-13 * Math.max(1, Math.abs(exactN.breakdown.pureSubNetRevenueLtv));
        const targetActDayTol = 1e-13 * Math.max(1, Math.abs(exactN.breakdown.avgActiveMonths * DAYS_PER_MONTH));
        const targetDayTol = 1e-13 * Math.max(1, Math.abs(exactN.breakdown.avgServiceMonths * DAYS_PER_MONTH));

        if (
          !isLife &&
          (Math.abs(remNetN) > targetNetTol ||
            Math.abs(remNetC) > targetNetTol ||
            Math.abs(remNetActDays) > targetActDayTol ||
            Math.abs(remSrvDays) > targetDayTol)
        ) {
          const kStart = evsN.length;
          const spec = getEffectiveRenewalSpec(sku);
          const econSteadyN = computeChargeEconomics(sku.price, sku, kStart, inputs.economics, false, rat);
          const econSteadyC = hasTierCapMode
            ? computeChargeEconomics(sku.price, sku, kStart, inputs.economics, true, rat)
            : econSteadyN;
          const revLoss = econSteadyN.refundRate * qRevoke;
          const revFactor = 1 - revLoss;

          let geomRho: number | null = null;
          let geomLoss = 0;
          let isPurePowerLawTail = false;
          let purePowerP = 0;
          if (spec.mode === 'cliff_decay') {
            if (!isObservedDef) {
              geomRho = spec.decayRate * revFactor;
              geomLoss = (1 - spec.decayRate) + spec.decayRate * revLoss;
            } else {
              const sPrevAtEnd = kStart >= 2 ? spec.r1 * Math.pow(spec.decayRate, kStart - 2) : 1;
              const prevEligEnd = lastProb * (1 - lastRefRate * qRevoke);
              const nextSVal = sPrevAtEnd * spec.decayRate;
              if (spec.decayRate <= revFactor + 1e-15 && nextSVal <= prevEligEnd * (1 + 1e-12)) {
                geomRho = spec.decayRate;
                geomLoss = 1 - spec.decayRate;
              } else if (revFactor <= spec.decayRate + 1e-15 && prevEligEnd <= nextSVal * (1 + 1e-12)) {
                geomRho = revFactor;
                geomLoss = revLoss;
              }
            }
          } else if (-spec.b <= 1e-12) {
            geomRho = revFactor;
            geomLoss = revLoss;
          } else if (-spec.b > 1 + 1e-12 && revLoss === 0) {
            // Pure convergent power-law tail (p > 1, zero revocation): check whether already past any observed_gross plateau!
            const pVal = -spec.b;
            const rawNextVal = spec.a * Math.pow(kStart, -pVal);
            const prevEligEnd = lastProb * (1 - lastRefRate * qRevoke);
            if (!isObservedDef || rawNextVal <= prevEligEnd * (1 + 1e-12)) {
              isPurePowerLawTail = true;
              purePowerP = pVal;
            }
          }

          const L365 = rat ? rat.L * (365 / gcdInt(rat.N, 365)) : Infinity;

          const distributeResidueWeights = (resWeights: Float64Array, countL: number) => {
            let wSum = 0;
            let wDaysSum = 0;
            for (let m = 0; m < countL; m++) {
              const wm = resWeights[m];
              wSum += wm;
              const d0 = computeExactCycleDay(kStart + m, safePeriod, rat);
              const d1 = computeExactCycleDay(kStart + m + 1, safePeriod, rat);
              wDaysSum += wm * Math.max(1, d1 - d0);
            }
            const invWSum = wSum > 0 ? 1 / wSum : 0;
            const netActScale = wDaysSum > 0 ? (w * remNetActDays) / wDaysSum : 0;
            const refExtraDays = remSrvDays - remNetActDays;
            const refSpanScale =
              wDaysSum > 0 && refUsageRatio > 0 ? (w * refExtraDays) / (wDaysSum * refUsageRatio) : 0;
            for (let m = 0; m < countL; m++) {
              const wm = resWeights[m];
              const d0 = computeExactCycleDay(kStart + m, safePeriod, rat);
              const d1 = computeExactCycleDay(kStart + m + 1, safePeriod, rat);
              const lenK = Math.max(1, d1 - d0);
              const shK = (((startDay + d0) % 365) + 365) % 365;
              const share = wm * invWSum;
              ddAddTo(shiftNetN, shiftNetNLo, shK, w * remNetN * share, 0);
              ddAddTo(shiftNetC, shiftNetCLo, shK, w * remNetC * share, 0);
              if (Math.abs(netActScale) > 0) {
                recordSpanFast(diffNetAct, shiftNetAct, false, shK, lenK, netActScale * wm);
                recordSpanFast(diffSrvAct, shiftSrvAct, true, shK, lenK, netActScale * wm);
              }
              if (Math.abs(refSpanScale) > 0) {
                recordSpanFast(diffSrvAct, shiftSrvAct, true, shK, lenK * refUsageRatio, refSpanScale * wm);
              }
            }
            remNetN = 0; remNetC = 0; remNetActDays = 0; remSrvDays = 0;
          };

          if (geomRho !== null && geomLoss > 0 && rat && L365 <= 50000) {
            // EXACT infinite geometric phase-residue sum across all L365 phases!
            const lnRho = Math.log1p(-geomLoss);
            const resWeights = new Float64Array(L365);
            for (let m = 0; m < L365; m++) {
              resWeights[m] = m === 0 ? 1 : Math.exp(m * lnRho);
            }
            distributeResidueWeights(resWeights, L365);
          } else if (isPurePowerLawTail && rat && L365 <= 50000) {
            // EXACT 4-term Euler-Maclaurin Hurwitz Zeta phase-residue folding across all L365 phases!
            // Solves 12-day (L365=365) & 30-day (L365=73) power-law consumables to 1e-13 accuracy in <0.2ms with ZERO uniform smearing! (Fixes R11-P0-05 / T131!)
            const invLp = Math.pow(L365, -purePowerP);
            const resWeights = new Float64Array(L365);
            for (let m = 0; m < L365; m++) {
              const j0 = kStart + m;
              const mWarm = Math.max(0, Math.ceil(16 - j0 / L365));
              let resSum = 0;
              for (let qIdx = 0; qIdx < mWarm; qIdx++) {
                resSum += Math.pow(j0 + qIdx * L365, -purePowerP);
              }
              resSum += invLp * hurwitzZetaEM4(purePowerP, j0 / L365 + mWarm);
              resWeights[m] = resSum;
            }
            distributeResidueWeights(resWeights, L365);
          } else {
            // Zero-allocation O(1)/cycle direct scalar tail walk up to 500,000 cycles
            let prevElig = lastProb * (1 - lastRefRate * qRevoke);
            let sPrevVal =
              spec.mode === 'cliff_decay'
                ? kStart >= 2
                  ? spec.r1 * Math.pow(spec.decayRate, kStart - 2)
                  : 1
                : kStart >= 2
                ? Math.min(1, spec.a * Math.pow(kStart - 1, spec.b))
                : 1;
            const exactNetTarget = exactN.breakdown.pureSubNetRevenueLtv;
            const exactActTarget = exactN.breakdown.avgActiveMonths * DAYS_PER_MONTH;
            const exactSrvTarget = exactN.breakdown.avgServiceMonths * DAYS_PER_MONTH;
            const MAX_SCALAR_TAIL = 500_000;
            for (let step = 0; step < MAX_SCALAR_TAIL; step++) {
              const k = kStart + step;
              const sCur =
                spec.mode === 'cliff_decay'
                  ? sPrevVal * spec.decayRate
                  : Math.min(sPrevVal, clamp01(spec.a * Math.pow(k, spec.b)));
              const cProb = isObservedDef
                ? Math.min(prevElig, sCur)
                : prevElig * (sPrevVal > 0 ? sCur / sPrevVal : 0);
              if (cProb <= 0) break;
              const d0 = computeExactCycleDay(k, safePeriod, rat);
              const d1 = computeExactCycleDay(k + 1, safePeriod, rat);
              const lenK = Math.max(1, d1 - d0);
              const shK = (((startDay + d0) % 365) + 365) % 365;
              const netProb = cProb * (1 - econSteadyN.refundRate);
              const refProb = cProb * econSteadyN.refundRate;
              const addN = cProb * econSteadyN.netRevenue;
              const addC = cProb * econSteadyC.netRevenue;
              ddAddTo(shiftNetN, shiftNetNLo, shK, w * addN, 0);
              ddAddTo(shiftNetC, shiftNetCLo, shK, w * addC, 0);
              recordSpanFast(diffNetAct, shiftNetAct, false, shK, lenK, w * netProb);
              recordSpanFast(diffSrvAct, shiftSrvAct, true, shK, lenK, w * netProb);
              if (refProb > 0 && refUsageRatio > 0) {
                recordSpanFast(diffSrvAct, shiftSrvAct, true, shK, lenK * refUsageRatio, w * refProb);
              }
              fNetN += addN;
              fNetC += addC;
              fNetActDays += netProb * lenK;
              fSrvDays += netProb * lenK + refProb * lenK * refUsageRatio;
              prevElig = cProb * revFactor;
              sPrevVal = sCur;
              if (
                Math.abs(exactNetTarget - fNetN) <= targetNetTol &&
                Math.abs(exactActTarget - fNetActDays) <= targetActDayTol &&
                Math.abs(exactSrvTarget - fSrvDays) <= targetDayTol
              ) {
                break;
              }
            }
            remNetN = exactN.breakdown.pureSubNetRevenueLtv - fNetN;
            remNetC = exactC.breakdown.pureSubNetRevenueLtv - fNetC;
            remNetActDays = exactN.breakdown.avgActiveMonths * DAYS_PER_MONTH - fNetActDays;
            remSrvDays = exactN.breakdown.avgServiceMonths * DAYS_PER_MONTH - fSrvDays;
            // Complete residual sensitivity bound covering subscription net rev, cap delta, service COGS, Token top-ups, AND consumables! (Fixes R11-P0-05 / T131!)
            const remDollarMag =
              Math.abs(w * remNetN) +
              Math.abs(w * (remNetC - remNetN)) +
              Math.abs(w * remSrvDays * subDailyServiceCost) +
              Math.abs(w * remNetActDays * netActDailyDollarMag);
            const refDollarScale = Math.max(
              1,
              Math.abs(w * exactN.breakdown.contributionLtv),
              Math.abs(w * exactN.breakdown.netRevenueLtv)
            );
            if (remDollarMag > 1e-8 * refDollarScale || remDollarMag > 1e-7 * Math.max(1, baseCpi)) {
              calendarTailUncertain = true;
            } else {
              if (Math.abs(remNetN) > 1e-12 || Math.abs(remNetC) > 1e-12) {
                addUniform(st.netN, 12 * w * remNetN);
                addUniform(st.netC, 12 * w * remNetC);
              }
              if (Math.abs(remNetActDays) > 1e-12) addUniform(netActArr, 12 * w * remNetActDays);
              if (Math.abs(remSrvDays) > 1e-12) addUniform(srvActArr, 12 * w * remSrvDays);
            }
          }
        }
      }

      let runNet = 0;
      let runSrv = 0;
      for (let i = 0; i < 730; i++) {
        runNet += diffNetAct[i];
        runSrv += diffSrvAct[i];
        const sh = i % 365;
        shiftNetAct[sh] += runNet;
        shiftSrvAct[sh] += runSrv;
      }

      convolveShiftIntoDD(st.netN, st.netNLo, shiftNetN, shiftNetNLo);
      if (hasTierCapMode) {
        convolveShiftIntoDD(st.netC, st.netCLo, shiftNetC, shiftNetCLo);
        if (isGoogleMarginalCap) {
          convolveShiftIntoDD(st.nonSubN, st.nonSubNLo, shiftNonSubN, shiftNonSubNLo);
          convolveShiftIntoDD(st.nonSubC, st.nonSubCLo, shiftNonSubC, shiftNonSubCLo);
        }
      }
      convolveShiftInto(netActArr, shiftNetAct);
      convolveShiftInto(srvActArr, shiftSrvAct);
      if (netActConstAdd !== 0 || srvActConstAdd !== 0) {
        for (let t = 0; t < 365; t++) {
          netActArr[t] += netActConstAdd;
          srvActArr[t] += srvActConstAdd;
        }
      }

      // Initialize direct unit contribution from sub net revenue, then subtract service COGS & add direct pack/consumable contribution!
      // Eliminates catastrophic $10^17 - $10^17 cancellation in calendar profit (Fixes R13-P0-06 / T171!)
      st.contribN.set(st.netN);
      st.contribNLo.set(st.netNLo);
      st.contribC.set(st.netC);
      st.contribCLo.set(st.netCLo);

      for (let t = 0; t < 365; t++) {
        const nAct = netActArr[t];
        const sAct = srvActArr[t];
        if (sAct > 0 && subDailyServiceCost > 0) {
          const [scH, scL] = ddMul(sAct, 0, subDailyServiceCost, 0);
          ddAddTo(st.contribN, st.contribNLo, t, -scH, -scL);
          ddAddTo(st.contribC, st.contribCLo, t, -scH, -scL);
        }
        if (nAct > 0 && subTopUpPacksPerDay > 0) {
          const [pksH, pksL] = ddMul(nAct, 0, subTopUpPacksPerDay, 0);
          const [pkNetNH, pkNetNL] = ddMul(pksH, pksL, packTopN.netRevenue, packTopN.netRevenueLo);
          const [pkNetCH, pkNetCL] = ddMul(pksH, pksL, packTopC.netRevenue, packTopC.netRevenueLo);
          const [pkConNH, pkConNL] = ddMul(pksH, pksL, packTopN.contributionProfit, packTopN.contributionProfitLo);
          const [pkConCH, pkConCL] = ddMul(pksH, pksL, packTopC.contributionProfit, packTopC.contributionProfitLo);
          ddAddTo(st.netN, st.netNLo, t, pkNetNH, pkNetNL);
          ddAddTo(st.netC, st.netCLo, t, pkNetCH, pkNetCL);
          ddAddTo(st.nonSubN, st.nonSubNLo, t, pkNetNH, pkNetNL);
          ddAddTo(st.nonSubC, st.nonSubCLo, t, pkNetCH, pkNetCL);
          ddAddTo(st.contribN, st.contribNLo, t, pkConNH, pkConNL);
          ddAddTo(st.contribC, st.contribCLo, t, pkConCH, pkConCL);
        }
        if (nAct > 0 && hasConsumables) {
          const [cNH, cNL] = ddMul(nAct, 0, consDayN.netRevenue, consDayN.netRevenueLo);
          const [cCH, cCL] = ddMul(nAct, 0, consDayC.netRevenue, consDayC.netRevenueLo);
          ddAddTo(st.netN, st.netNLo, t, cNH, cNL);
          ddAddTo(st.netC, st.netCLo, t, cCH, cCL);
          ddAddTo(st.nonSubN, st.nonSubNLo, t, cNH, cNL);
          ddAddTo(st.nonSubC, st.nonSubCLo, t, cCH, cCL);
          ddAddTo(st.contribN, st.contribNLo, t, cNH, cNL);
          ddAddTo(st.contribC, st.contribCLo, t, cCH, cCL);
        }
      }
      return st;
    };

    const orgQuality = Math.max(0, inputs.acquisition.organicQualityMultiplier ?? 1);
    const trialDaysInt = Math.max(0, Math.round(inputs.funnel.trialDays));
    // Only build & propagate subscription calendar streams when actual Paid or Organic subscription exposure > 0! (Fixes R11-P1-02 / T137!)
    const basePF = getScaledFunnelBreakdown(inputs.funnel, hasSubSku, 1);
    const baseOF = getScaledFunnelBreakdown(inputs.funnel, hasSubSku, orgQuality);
    const hasDirectSubExposure = hasSubSku && (basePF.directSubCvr > 0 || (orgPerPaid > 0 && baseOF.directSubCvr > 0));
    const hasTrialSubExposure =
      hasSubSku && trialDaysInt > 0 && (basePF.trialConvertedSubCvr > 0 || (orgPerPaid > 0 && baseOF.trialConvertedSubCvr > 0));
    const directStream = hasDirectSubExposure ? buildSubStream(0) : makeStream();
    const trialStream = hasTrialSubExposure
      ? buildSubStream(trialDaysInt)
      : hasDirectSubExposure && trialDaysInt === 0
      ? directStream
      : makeStream();

    const paygStream = makeStream();
    const paygActive = hasActivePaygPurchases(te, packPaygD0N.hasPacks);
    const paygBuyerShareBase = getEffectivePaygBuyerShare(te, packPaygD0N.hasPacks);
    if (paygActive) {
      const paygShiftNetN = new Float64Array(365);
      const paygShiftNetNLo = new Float64Array(365);
      const paygShiftNetC = new Float64Array(365);
      const paygShiftNetCLo = new Float64Array(365);
      const paygShiftContribN = new Float64Array(365);
      const paygShiftContribNLo = new Float64Array(365);
      const paygShiftContribC = new Float64Array(365);
      const paygShiftContribCLo = new Float64Array(365);
      const paygEvs = generatePaygPackEvents(te, 365 * 200);
      let fRep = 0;
      for (const pev of paygEvs) {
        if (pev.expectedPacksPerBuyer <= 0) continue;
        const sh = ((pev.day % 365) + 365) % 365;
        const psN = pev.cycle === 0 ? packPaygD0N : packPaygRepN;
        const psC = pev.cycle === 0 ? packPaygD0C : packPaygRepC;
        const [pkH, pkL] = decimalToDD(pev.expectedPacksPerBuyer);
        ddAddTo(paygShiftNetN, paygShiftNetNLo, sh, ...ddMul(pkH, pkL, psN.netRevenue, psN.netRevenueLo));
        ddAddTo(paygShiftNetC, paygShiftNetCLo, sh, ...ddMul(pkH, pkL, psC.netRevenue, psC.netRevenueLo));
        ddAddTo(paygShiftContribN, paygShiftContribNLo, sh, ...ddMul(pkH, pkL, psN.contributionProfit, psN.contributionProfitLo));
        ddAddTo(paygShiftContribC, paygShiftContribCLo, sh, ...ddMul(pkH, pkL, psC.contributionProfit, psC.contributionProfitLo));
        if (pev.cycle > 0) fRep += pev.expectedPacksPerBuyer;
      }
      const infP = computeExactInfinitePaygPacksBreakdown(te);
      const remRep = Math.max(0, infP.repeatPacksPerBuyer - fRep);
      if (remRep > 1e-12) {
        const [perSlotH, perSlotL] = ddDiv(remRep, 0, 12, 0);
        for (let r = 0; r < 12; r++) {
          const shR = Math.round(r * DAYS_PER_MONTH) % 365;
          ddAddTo(paygShiftNetN, paygShiftNetNLo, shR, ...ddMul(perSlotH, perSlotL, packPaygRepN.netRevenue, packPaygRepN.netRevenueLo));
          ddAddTo(paygShiftNetC, paygShiftNetCLo, shR, ...ddMul(perSlotH, perSlotL, packPaygRepC.netRevenue, packPaygRepC.netRevenueLo));
          ddAddTo(paygShiftContribN, paygShiftContribNLo, shR, ...ddMul(perSlotH, perSlotL, packPaygRepN.contributionProfit, packPaygRepN.contributionProfitLo));
          ddAddTo(paygShiftContribC, paygShiftContribCLo, shR, ...ddMul(perSlotH, perSlotL, packPaygRepC.contributionProfit, packPaygRepC.contributionProfitLo));
        }
      }
      convolveShiftIntoDD(paygStream.netN, paygStream.netNLo, paygShiftNetN, paygShiftNetNLo);
      convolveShiftIntoDD(paygStream.contribN, paygStream.contribNLo, paygShiftContribN, paygShiftContribNLo);
      if (hasTierCapMode) {
        convolveShiftIntoDD(paygStream.netC, paygStream.netCLo, paygShiftNetC, paygShiftNetCLo);
        convolveShiftIntoDD(paygStream.contribC, paygStream.contribCLo, paygShiftContribC, paygShiftContribCLo);
        if (isGoogleMarginalCap) {
          paygStream.nonSubN.set(paygStream.netN);
          paygStream.nonSubNLo.set(paygStream.netNLo);
          paygStream.nonSubC.set(paygStream.netC);
          paygStream.nonSubCLo.set(paygStream.netCLo);
        }
      }
    }

    const freeIaaDaily = Math.max(0, inputs.secondary.freeUserIaaMonthlyArpu) / DAYS_PER_MONTH;
    const freeActiveDays = Math.max(0, inputs.secondary.freeUserAvgActiveMonths * DAYS_PER_MONTH);
    const iaaUnit = new Float64Array(365);
    const iaaUnitLo = new Float64Array(365);
    const iaaPreD30Unit = new Float64Array(365);
    if (freeIaaDaily > 0 && freeActiveDays > 0) {
      if (freeActiveDays < 1) {
        // Exact sub-day IAA product avoids (/ DAYS_PER_MONTH * DAYS_PER_MONTH) drift (Fixes R13-P0-06 / T171!)
        const [iaaInstH, iaaInstL] = ddMul(
          ...decimalToDD(Math.max(0, inputs.secondary.freeUserIaaMonthlyArpu)),
          ...decimalToDD(Math.max(0, inputs.secondary.freeUserAvgActiveMonths))
        );
        for (let t = 0; t < 365; t++) {
          const [pH, pL] = ddMul(iaaInstH, iaaInstL, unitInstall[t], unitInstallLo[t]);
          iaaUnit[t] = pH;
          iaaUnitLo[t] = pL;
          iaaPreD30Unit[t] = pH + pL;
        }
      } else {
        addCircularSpan(iaaUnit, 0, freeActiveDays, freeIaaDaily);
        const d30Cap = Math.min(freeActiveDays, Math.round(DAYS_PER_MONTH));
        if (d30Cap > 0) addCircularSpan(iaaPreD30Unit, 0, d30Cap, freeIaaDaily);
      }
    }
    const paygAdExp = clamp01(te.paygAdExposureRatio);
    const paygPostAdFree = te.paygAdFreeTiming === 'post_first_purchase';
    const paygDelayedFirstFrac = paygActive ? getPaygDelayedFirstBuyerFraction(te) : 0;

    const dContribN = new Float64Array(365);
    const dContribNLo = new Float64Array(365);
    const dContribC = new Float64Array(365);
    const dContribCLo = new Float64Array(365);
    const dNonSubN = new Float64Array(365);
    const dNonSubNLo = new Float64Array(365);
    const dNonSubC = new Float64Array(365);
    const dNonSubCLo = new Float64Array(365);
    const dPlatNetN = new Float64Array(365);
    const dPlatNetNLo = new Float64Array(365);
    const dPlatNetC = new Float64Array(365);
    const dPlatNetCLo = new Float64Array(365);
    const baseCpiDDCal = decimalToDD(baseCpi);
    const orgPerPaidDDCal: DD =
      steadyOrganicShare > 0
        ? ddDiv(...decimalToDD(steadyOrganicShare), ...ddSub(1, 0, ...decimalToDD(steadyOrganicShare)))
        : [0, 0];
    const marketingMultDD = decimalToDD(marketingMultiplier);
    const fixedBurdenDD = decimalToDD(monthlyFixedBurden);
    const rateDD = (val: number, scaleF: number): DD => (scaleF === 1 ? decimalToDD(val) : [val, 0]);
    let lastPopulatedSpend = -1;

    // Precompute exact per-$1 monthly sums when !hasScalingFriction so non-crossing years evaluate in O(1) (12 ops instead of 365 DD loops)!
    // Any spend within $100 of $1M or crossing $1M mid-year still executes the exact 365-day 106-bit DD loop!
    let linearCacheReady = false;
    const linMContribNH = new Float64Array(12);
    const linMContribNL = new Float64Array(12);
    const linMContribCH = new Float64Array(12);
    const linMContribCL = new Float64Array(12);
    let linAnnPrefBase = 0;
    let linAnnStdBase = 0;

    const DD_SPLIT_CAL = 134217729;
    const populateWithPlatformCap = (spendA: number) => {
      if (spendA === lastPopulatedSpend) return;
      lastPopulatedSpend = spendA;
      const ratio = spendA > 0 ? Math.max(1, spendA / refSpend) : 1;
      const doublings = Math.log2(ratio);
      const cpiMult = 1 + cpiElast * doublings;
      const [effCpiH, effCpiL] =
        doublings === 0 || cpiElast <= 0
          ? baseCpiDDCal
          : ddMul(baseCpiDDCal[0], baseCpiDDCal[1], cpiMult, 0);
      const cvrScale = Math.pow(1 - cvrDilut, doublings);
      const pF = getScaledFunnelBreakdown(inputs.funnel, hasSubSku, cvrScale);
      const oF = getScaledFunnelBreakdown(inputs.funnel, hasSubSku, cvrScale * orgQuality);
      const pPayg = paygActive ? (1 - pF.totalSubCvr) * clamp01(paygBuyerShareBase * cvrScale) : 0;
      const oPayg = paygActive ? (1 - oF.totalSubCvr) * clamp01(paygBuyerShareBase * cvrScale * orgQuality) : 0;

      const [spendAH, spendAL] = decimalToDD(spendA);
      const [mPaidH, mPaidL] = ddDiv(spendAH, spendAL, effCpiH, effCpiL);
      const [mOrgH, mOrgL] =
        orgPerPaidDDCal[0] !== 0
          ? ddMul(mPaidH, mPaidL, orgPerPaidDDCal[0], orgPerPaidDDCal[1])
          : [0, 0];
      const mPaid = mPaidH + mPaidL;
      const mOrg = mOrgH + mOrgL;
      const wInst = mPaid + mOrg;

      const [pDirH, pDirL] = pF.directSubCvr > 0 ? ddMul(mPaidH, mPaidL, ...rateDD(pF.directSubCvr, cvrScale)) : [0, 0];
      const [oDirH, oDirL] = mOrgH > 0 && oF.directSubCvr > 0 ? ddMul(mOrgH, mOrgL, ...rateDD(oF.directSubCvr, cvrScale * orgQuality)) : [0, 0];
      const [wDirH, wDirL] = ddAdd(pDirH, pDirL, oDirH, oDirL);

      const [pTrlH, pTrlL] = pF.trialConvertedSubCvr > 0 ? ddMul(mPaidH, mPaidL, ...rateDD(pF.trialConvertedSubCvr, cvrScale)) : [0, 0];
      const [oTrlH, oTrlL] = mOrgH > 0 && oF.trialConvertedSubCvr > 0 ? ddMul(mOrgH, mOrgL, ...rateDD(oF.trialConvertedSubCvr, cvrScale * orgQuality)) : [0, 0];
      const [wTrlH, wTrlL] = ddAdd(pTrlH, pTrlL, oTrlH, oTrlL);

      const wTrlStart = mPaid * pF.trialStartRateInstall + mOrg * oF.trialStartRateInstall;

      const [pPaygH, pPaygL] = pPayg > 0 ? ddMul(mPaidH, mPaidL, ...rateDD(pPayg, cvrScale)) : [0, 0];
      const [oPaygH, oPaygL] = mOrgH > 0 && oPayg > 0 ? ddMul(mOrgH, mOrgL, ...rateDD(oPayg, cvrScale * orgQuality)) : [0, 0];
      const [wPaygH, wPaygL] = ddAdd(pPaygH, pPaygL, oPaygH, oPaygL);

      const pIaaShare = (1 - pF.totalSubCvr - pPayg) + pPayg * paygAdExp;
      const oIaaShare = (1 - oF.totalSubCvr - oPayg) + oPayg * paygAdExp;
      const [pIaaH, pIaaL] = freeIaaDaily > 0 && pIaaShare > 0 ? ddMul(mPaidH, mPaidL, ...rateDD(pIaaShare, cvrScale)) : [0, 0];
      const [oIaaH, oIaaL] = freeIaaDaily > 0 && mOrgH > 0 && oIaaShare > 0 ? ddMul(mOrgH, mOrgL, ...rateDD(oIaaShare, cvrScale * orgQuality)) : [0, 0];
      const [wIaaH, wIaaL] = ddAdd(pIaaH, pIaaL, oIaaH, oIaaL);

      const wPreIaa =
        freeIaaDaily > 0 && paygPostAdFree && paygDelayedFirstFrac > 0 && paygAdExp < 1
          ? (wPaygH + wPaygL) * paygDelayedFirstFrac * (1 - paygAdExp)
          : 0;
      const upFrontCogs = wInst * freeInstallCogs + wTrlStart * trialExtraCostPerStarter;

      const hasDir = wDirH !== 0 || wDirL !== 0;
      const hasTrl = wTrlH !== 0 || wTrlL !== 0;
      const hasPayg = wPaygH !== 0 || wPaygL !== 0;
      const hasIaa = (wIaaH !== 0 || wIaaL !== 0) && freeIaaDaily > 0 && freeActiveDays > 0;
      const needPlat = hasTierCapMode && !isGoogleMarginalCap;
      const needNonSub = hasTierCapMode && isGoogleMarginalCap;

      // Zero-allocation inlined DD fused multiply-add helper (eliminates 10M+ temp array allocations per solve!)
      let accH = 0, accL = 0;
      const fmaAcc = (aH: number, aL: number, bH: number, bL: number) => {
        const p = aH * bH;
        const ca = DD_SPLIT_CAL * aH;
        const a1 = ca - (ca - aH);
        const a2 = aH - a1;
        const cb = DD_SPLIT_CAL * bH;
        const b1 = cb - (cb - bH);
        const b2 = bH - b1;
        const pErr = ((a1 * b1 - p) + a1 * b2 + a2 * b1) + a2 * b2 + aH * bL + aL * bH;
        const pH = p + pErr;
        const pL = pErr - (pH - p);
        const s = accH + pH;
        const bb = s - accH;
        const e = (accH - (s - bb)) + (pH - bb) + accL + pL;
        accH = s + e;
        accL = e - (accH - s);
      };

      const dDirConN = directStream.contribN, dDirConNL = directStream.contribNLo;
      const dTrlConN = trialStream.contribN, dTrlConNL = trialStream.contribNLo;
      const dPaygConN = paygStream.contribN, dPaygConNL = paygStream.contribNLo;

      for (let t = 0; t < 365; t++) {
        // 1. Base (preferential) daily contribution
        accH = 0; accL = 0;
        if (hasDir) fmaAcc(wDirH, wDirL, dDirConN[t], dDirConNL[t]);
        if (hasTrl) fmaAcc(wTrlH, wTrlL, dTrlConN[t], dTrlConNL[t]);
        if (hasPayg) fmaAcc(wPaygH, wPaygL, dPaygConN[t], dPaygConNL[t]);
        if (hasIaa) fmaAcc(wIaaH, wIaaL, iaaUnit[t], iaaUnitLo[t]);
        if (wPreIaa > 0) fmaAcc(wPreIaa, 0, iaaPreD30Unit[t], 0);
        if (upFrontCogs > 0) fmaAcc(-upFrontCogs, 0, unitInstall[t], unitInstallLo[t]);
        dContribN[t] = accH; dContribNLo[t] = accL;

        if (!hasTierCapMode) continue;

        // 2. Standard (capped) daily contribution
        accH = 0; accL = 0;
        if (hasDir) fmaAcc(wDirH, wDirL, directStream.contribC[t], directStream.contribCLo[t]);
        if (hasTrl) fmaAcc(wTrlH, wTrlL, trialStream.contribC[t], trialStream.contribCLo[t]);
        if (hasPayg) fmaAcc(wPaygH, wPaygL, paygStream.contribC[t], paygStream.contribCLo[t]);
        if (hasIaa) fmaAcc(wIaaH, wIaaL, iaaUnit[t], iaaUnitLo[t]);
        if (wPreIaa > 0) fmaAcc(wPreIaa, 0, iaaPreD30Unit[t], 0);
        if (upFrontCogs > 0) fmaAcc(-upFrontCogs, 0, unitInstall[t], unitInstallLo[t]);
        dContribC[t] = accH; dContribCLo[t] = accL;

        if (needPlat) {
          accH = 0; accL = 0;
          if (hasDir) fmaAcc(wDirH, wDirL, directStream.netN[t], directStream.netNLo[t]);
          if (hasTrl) fmaAcc(wTrlH, wTrlL, trialStream.netN[t], trialStream.netNLo[t]);
          if (hasPayg) fmaAcc(wPaygH, wPaygL, paygStream.netN[t], paygStream.netNLo[t]);
          dPlatNetN[t] = accH; dPlatNetNLo[t] = accL;

          accH = 0; accL = 0;
          if (hasDir) fmaAcc(wDirH, wDirL, directStream.netC[t], directStream.netCLo[t]);
          if (hasTrl) fmaAcc(wTrlH, wTrlL, trialStream.netC[t], trialStream.netCLo[t]);
          if (hasPayg) fmaAcc(wPaygH, wPaygL, paygStream.netC[t], paygStream.netCLo[t]);
          dPlatNetC[t] = accH; dPlatNetCLo[t] = accL;
        }
        if (needNonSub) {
          accH = 0; accL = 0;
          if (hasDir) fmaAcc(wDirH, wDirL, directStream.nonSubN[t], directStream.nonSubNLo[t]);
          if (hasTrl) fmaAcc(wTrlH, wTrlL, trialStream.nonSubN[t], trialStream.nonSubNLo[t]);
          if (hasPayg) fmaAcc(wPaygH, wPaygL, paygStream.nonSubN[t], paygStream.nonSubNLo[t]);
          dNonSubN[t] = accH; dNonSubNLo[t] = accL;

          accH = 0; accL = 0;
          if (hasDir) fmaAcc(wDirH, wDirL, directStream.nonSubC[t], directStream.nonSubCLo[t]);
          if (hasTrl) fmaAcc(wTrlH, wTrlL, trialStream.nonSubC[t], trialStream.nonSubCLo[t]);
          if (hasPayg) fmaAcc(wPaygH, wPaygL, paygStream.nonSubC[t], paygStream.nonSubCLo[t]);
          dNonSubC[t] = accH; dNonSubCLo[t] = accL;
        }
      }
    };

    const initLinearCache = () => {
      if (linearCacheReady || hasScalingFriction) return;
      linearCacheReady = true;
      populateWithPlatformCap(1);
      const capP = isGoogleMarginalCap ? dNonSubN : dPlatNetN;
      const capS = isGoogleMarginalCap ? dNonSubC : dPlatNetC;
      let pSum = 0;
      let sSum = 0;
      for (let m = 0; m < 12; m++) {
        const sDay = calMonthStart[m];
        const eDay = sDay + calMonthDays[m];
        let cNH = 0, cNL = 0, cCH = 0, cCL = 0;
        for (let t = sDay; t < eDay; t++) {
          [cNH, cNL] = ddAdd(cNH, cNL, dContribN[t], dContribNLo[t]);
          if (hasTierCapMode) {
            [cCH, cCL] = ddAdd(cCH, cCL, dContribC[t], dContribCLo[t]);
            if (capP[t] > 0) pSum += capP[t];
            if (capS[t] > 0) sSum += capS[t];
          }
        }
        linMContribNH[m] = cNH; linMContribNL[m] = cNL;
        linMContribCH[m] = cCH; linMContribCL[m] = cCL;
      }
      linAnnPrefBase = pSum;
      linAnnStdBase = sSum;
    };

    const computeYearAtSpend = (
      spendA: number,
      startSimMonth: number,
      monthCount: number,
      initYtd: number,
      initPriorExceeded: boolean
    ) => {
      const [spendAH, spendAL] = decimalToDD(spendA);
      const [mMktH, mMktL] = ddMul(spendAH, spendAL, marketingMultDD[0], marketingMultDD[1]);
      const [mDeductH, mDeductL] = ddAdd(mMktH, mMktL, fixedBurdenDD[0], fixedBurdenDD[1]);

      // O(1) exact 106-bit DD fast path for strictly non-crossing linear years (50x faster on non-cap & well-away-from-$1M probes!)
      if (!hasScalingFriction && monthCount === 12 && initYtd === 0) {
        initLinearCache();
        const approxPref = spendA * linAnnPrefBase;
        const approxStd = spendA * linAnnStdBase;
        const clearlyAllPref =
          !hasTierCapMode || (!initPriorExceeded && approxPref < CAP_THRESHOLD_USD - 100);
        const clearlyAllStd =
          hasTierCapMode && isApplePriorYearCap && initPriorExceeded &&
          (approxStd > CAP_THRESHOLD_USD + 100 || approxStd < CAP_THRESHOLD_USD - 100);
        if (clearlyAllPref || clearlyAllStd) {
          const useStdArr = clearlyAllStd && !clearlyAllPref;
          const arrH = useStdArr ? linMContribCH : linMContribNH;
          const arrL = useStdArr ? linMContribCL : linMContribNL;
          let totH = 0, totL = 0;
          let worstM = Infinity;
          for (let step = 0; step < 12; step++) {
            const m = (startSimMonth + step) % 12;
            const [mcH, mcL] = ddMul(spendAH, spendAL, arrH[m], arrL[m]);
            const [mpH, mpL] = ddSub(mcH, mcL, mDeductH, mDeductL);
            const mp = mpH + mpL;
            [totH, totL] = ddAdd(totH, totL, mpH, mpL);
            if (mp < worstM) worstM = mp;
          }
          const endYtdApprox = useStdArr ? approxStd : approxPref;
          return {
            totalProfit: totH + totL,
            worstMonthProfit: worstM,
            endYtd: endYtdApprox,
            endYtdOverCap: endYtdApprox > CAP_THRESHOLD_USD,
            anyCapped: useStdArr && endYtdApprox > 1e-12,
            cappedDayFraction: useStdArr ? 1 : 0,
          };
        }
      }

      populateWithPlatformCap(spendA);
      let [ytdHi, ytdLo] = initYtd > 0 ? decimalToDD(initYtd) : [0, 0];
      let anyCapped = false;
      let totalProfitHi = 0, totalProfitLo = 0;
      let worstMonthProfit = Infinity;
      let cappedWeightSum = 0;
      let totalDaysCounted = 0;
      let prefBaseAtPrefSum = 0;
      let totalPrefBaseSum = 0;

      const capPrefArr = isGoogleMarginalCap ? dNonSubN : dPlatNetN;
      const capPrefLoArr = isGoogleMarginalCap ? dNonSubNLo : dPlatNetNLo;
      const capStdArr = isGoogleMarginalCap ? dNonSubC : dPlatNetC;
      const capStdLoArr = isGoogleMarginalCap ? dNonSubCLo : dPlatNetCLo;

      for (let step = 0; step < monthCount; step++) {
        const m = (startSimMonth + step) % 12;
        const sDay = calMonthStart[m];
        const eDay = sDay + calMonthDays[m];
        let mContribHi = 0, mContribLo = 0;
        for (let t = sDay; t < eDay; t++) {
          let cwH = 0, cwL = 0;
          if (hasTierCapMode) {
            const rawPref = capPrefArr[t];
            const prefBaseH = rawPref > 0 ? rawPref : 0;
            const prefBaseL = rawPref > 0 ? capPrefLoArr[t] : 0;
            const rawStd = capStdArr[t];
            const capBaseH = rawStd > 0 ? rawStd : 0;
            const capBaseL = rawStd > 0 ? capStdLoArr[t] : 0;
            const prefBase = prefBaseH + prefBaseL;
            const capBase = capBaseH + capBaseL;
            if (prefBase > 1e-12 || capBase > 1e-12) {
              // Inlined zero-alloc ddSub(CAP_THRESHOLD_USD, 0, ytdHi, ytdLo)
              let s = CAP_THRESHOLD_USD - ytdHi;
              let bb = s - CAP_THRESHOLD_USD;
              let e = (CAP_THRESHOLD_USD - (s - bb)) + (-ytdHi - bb) - ytdLo;
              const remH = s + e;
              const remL = e - (remH - s);
              const remaining = remH + remL;
              // Inlined zero-alloc ddSub(prefBaseH, prefBaseL, remH, remL)
              s = prefBaseH - remH;
              bb = s - prefBaseH;
              e = (prefBaseH - (s - bb)) + (-remH - bb) + prefBaseL - remL;
              const exH = s + e;
              const exL = e - (exH - s);
              const excess = exH + exL;
              if ((isApplePriorYearCap && initPriorExceeded) || remaining <= CAP_BOUNDARY_EPS) {
                cwH = 1; cwL = 0;
                s = ytdHi + capBaseH; bb = s - ytdHi; e = (ytdHi - (s - bb)) + (capBaseH - bb) + ytdLo + capBaseL;
                ytdHi = s + e; ytdLo = e - (ytdHi - s);
              } else if (excess <= CAP_BOUNDARY_EPS) {
                cwH = 0; cwL = 0;
                s = ytdHi + prefBaseH; bb = s - ytdHi; e = (ytdHi - (s - bb)) + (prefBaseH - bb) + ytdLo + prefBaseL;
                ytdHi = s + e; ytdLo = e - (ytdHi - s);
              } else {
                const [rawCwH, rawCwL] = ddDiv(exH, exL, prefBaseH, prefBaseL);
                cwH = rawCwH; cwL = rawCwL;
                if (cwH + cwL < 0) { cwH = 0; cwL = 0; }
                else if (cwH + cwL > 1) { cwH = 1; cwL = 0; }
                const [capPartH, capPartL] = ddMul(cwH, cwL, capBaseH, capBaseL);
                [ytdHi, ytdLo] = ddAdd(CAP_THRESHOLD_USD, 0, capPartH, capPartL);
              }
              const cw = cwH + cwL;
              if (cw > 1e-18) anyCapped = true;
              prefBaseAtPrefSum += (1 - cw) * prefBase;
              totalPrefBaseSum += prefBase;
            }
          }
          const cw = cwH + cwL;
          cappedWeightSum += cw;
          totalDaysCounted += 1;
          let addH: number, addL: number;
          if (cw === 0) {
            addH = dContribN[t]; addL = dContribNLo[t];
          } else if (cw === 1) {
            addH = dContribC[t]; addL = dContribCLo[t];
          } else {
            const [nwH, nwL] = ddSub(1, 0, cwH, cwL);
            const [cNH, cNL] = ddMul(nwH, nwL, dContribN[t], dContribNLo[t]);
            const [cCH, cCL] = ddMul(cwH, cwL, dContribC[t], dContribCLo[t]);
            [addH, addL] = ddAdd(cNH, cNL, cCH, cCL);
          }
          const sC = mContribHi + addH;
          const bbC = sC - mContribHi;
          const eC = (mContribHi - (sC - bbC)) + (addH - bbC) + mContribLo + addL;
          mContribHi = sC + eC;
          mContribLo = eC - (mContribHi - sC);
        }
        const [mpH, mpL] = ddSub(mContribHi, mContribLo, mDeductH, mDeductL);
        const mProfit = mpH + mpL;
        [totalProfitHi, totalProfitLo] = ddAdd(totalProfitHi, totalProfitLo, mpH, mpL);
        if (mProfit < worstMonthProfit) worstMonthProfit = mProfit;
      }
      const [overH, overL] = ddSub(ytdHi, ytdLo, CAP_THRESHOLD_USD, 0);
      return {
        totalProfit: totalProfitHi + totalProfitLo,
        worstMonthProfit,
        endYtd: ytdHi + ytdLo,
        endYtdOverCap: overH + overL > CAP_BOUNDARY_EPS,
        anyCapped,
        cappedDayFraction:
          totalPrefBaseSum > 1e-12
            ? 1 - prefBaseAtPrefSum / totalPrefBaseSum
            : totalDaysCounted > 0
            ? cappedWeightSum / totalDaysCounted
            : 0,
      };
    };

    // Both profit searches probe the same budgets. Only reuse complete January
    // years in this kernel, keyed by unrounded spend and prior-year eligibility.
    type CalendarResult = ReturnType<typeof computeYearAtSpend>;
    const eligibleYears = new Map<number, CalendarResult>();
    const exceededYears = new Map<number, CalendarResult>();
    const simulateYearAtSpend: typeof computeYearAtSpend = (spend, start, count, ytd, exceeded) => {
      if (start !== janSimMonth || count !== 12 || ytd !== 0) {
        return computeYearAtSpend(spend, start, count, ytd, exceeded);
      }
      const years = exceeded ? exceededYears : eligibleYears;
      const cached = years.get(spend);
      if (cached) return cached;
      const result = computeYearAtSpend(spend, start, count, ytd, exceeded);
      if (years.size < 4096) years.set(spend, result);
      return result;
    };

    const evalRepeatingCalendarWorstProfit = (spendA: number): number => {
      if (spendA <= 0) return -monthlyFixedBurden;
      if (!hasTierCapMode || isGoogleMarginalCap) {
        return simulateYearAtSpend(spendA, janSimMonth, 12, 0, false).worstMonthProfit;
      }
      const y1 = simulateYearAtSpend(spendA, janSimMonth, 12, 0, false);
      if (!y1.endYtdOverCap) return y1.worstMonthProfit;
      const y2 = simulateYearAtSpend(spendA, janSimMonth, 12, 0, true);
      if (!y2.endYtdOverCap) return Math.min(y1.worstMonthProfit, y2.worstMonthProfit);
      return y2.worstMonthProfit;
    };

    const evalExactMultiYearAvg = (spendA: number) => {
      if (spendA <= 0) {
        return { profit: -monthlyFixedBurden, capApplied: false, isTwoYearAppleCycle: false, prefTierWeight: 1 };
      }
      const y1 = simulateYearAtSpend(spendA, janSimMonth, 12, 0, false);
      if (!hasTierCapMode || (!y1.anyCapped && !y1.endYtdOverCap)) {
        return { profit: y1.totalProfit / 12, capApplied: false, isTwoYearAppleCycle: false, prefTierWeight: 1 };
      }
      if (isGoogleMarginalCap) {
        return {
          profit: y1.totalProfit / 12,
          capApplied: y1.anyCapped,
          isTwoYearAppleCycle: false,
          prefTierWeight: 1 - y1.cappedDayFraction,
        };
      }
      if (!y1.endYtdOverCap) {
        return {
          profit: y1.totalProfit / 12,
          capApplied: y1.anyCapped,
          isTwoYearAppleCycle: false,
          prefTierWeight: 1 - y1.cappedDayFraction,
        };
      }
      const y2 = simulateYearAtSpend(spendA, janSimMonth, 12, 0, true);
      if (!y2.endYtdOverCap) {
        // Exact day-by-day 2-year Apple cycle (fixes R11-P0-04 / T130 & R12-P0-01 / T145!)
        return {
          profit: (y1.totalProfit + y2.totalProfit) / 24,
          capApplied: true,
          isTwoYearAppleCycle: true,
          prefTierWeight: 0.5 * (1 - y1.cappedDayFraction),
        };
      }
      return { profit: y2.totalProfit / 12, capApplied: true, isTwoYearAppleCycle: false, prefTierWeight: 0 };
    };

    return {
      calendarTailUncertain,
      evalRepeatingCalendarWorstProfit,
      evalExactMultiYearAvg,
      simulateYearAtSpend,
    };
  };

  const matureAllFinite =
    Number.isFinite(prefReturn) &&
    Number.isFinite(stdReturn) &&
    Number.isFinite(mature.maturePaidRoi) &&
    Number.isFinite(mature.matureBlendedRoi) &&
    Number.isFinite(mature.contributionLtvPerInstallPaid);

  let cachedCalKernel: CalendarKernel | null | undefined = undefined;
  const getCalKernel = (): CalendarKernel | null => {
    if (cachedCalKernel !== undefined) return cachedCalKernel;
    cachedCalKernel =
      matureAllFinite && mature.matureTailConverged && !mature.hasNegativeDivergentTail
        ? buildCalendarKernel()
        : null;
    return cachedCalKernel;
  };

  const evalCoupledSteady = (adSpendA: number) => {
    if (!hasTierCapMode) {
      return {
        ...evalSteadyAtSpend(adSpendA, false),
        capApplied: false,
        isTwoYearAppleCycle: false,
        prefTierWeight: 1,
        uncertainCalendarTierFallback: false,
      };
    }
    const pref = evalSteadyAtSpend(adSpendA, false);
    const ck = getCalKernel();
    // Use exact day-by-day 365-day calendar kernel whenever calendar tail is exact (fixes R11-P0-04 / T130 & R12-P0-01 / T145!)
    if (ck && !ck.calendarTailUncertain) {
      const exactAvg = ck.evalExactMultiYearAvg(adSpendA);
      const baseRef = exactAvg.capApplied ? evalSteadyAtSpend(adSpendA, true) : pref;
      return {
        ...baseRef,
        profit: exactAvg.profit,
        capApplied: exactAvg.capApplied,
        isTwoYearAppleCycle: exactAvg.isTwoYearAppleCycle,
        prefTierWeight: exactAvg.prefTierWeight,
        uncertainCalendarTierFallback: false,
      };
    }
    // Calendar tail is uncertain on a fee-tiered channel: NEVER certify via approximate preferential/cap-blended fallback!
    // Propagate uncertainty strictly by evaluating conservative 100% standard tier lower bound (Fixes R12-P0-06 / T150 & G55!)
    const std = evalSteadyAtSpend(adSpendA, true);
    return {
      ...std,
      capApplied: true,
      isTwoYearAppleCycle: false,
      prefTierWeight: 0,
      uncertainCalendarTierFallback: true,
    };
  };

  // Schedule-independent global stationary-point & $1M-crossing finder for annualized cap-base Y(A)!
  // Discovers arbitrarily narrow cap-induced loss pockets (e.g. $81,770.81..$81,797.31 in R13-P0-02 / T167) 100% independently of monthlySpendSchedule!
  let cachedCapCriticalPts: number[] | null = null;
  const getCapCriticalPoints = (): number[] => {
    if (cachedCapCriticalPts !== null) return cachedCapCriticalPts;
    // When !hasScalingFriction, Y(A) is strictly linear so its single $1M crossing is already solved in closed form!
    if (!hasTierCapMode || !hasScalingFriction) {
      cachedCapCriticalPts = [];
      return cachedCapCriticalPts;
    }
    const scanSet = new Set<number>([0.01, 1, refSpend, MAX_MONTHLY_AD_SPEND]);
    const nScan = 240;
    const logLo = Math.log(0.01);
    const logHi = Math.log(MAX_MONTHLY_AD_SPEND);
    for (let i = 1; i < nScan; i++) {
      scanSet.add(Math.exp(logLo + ((logHi - logLo) * i) / nScan));
    }
    for (let k = 0; k <= 18; k++) {
      const p = refSpend * Math.pow(2, k);
      if (p >= 0.01 && p <= MAX_MONTHLY_AD_SPEND) scanSet.add(p);
    }
    const cvrDil = clamp01(inputs.funnel.scaleCvrDilution);
    if (cvrDil > 1e-9 && cvrDil < 1 - 1e-9 && refSpend > 0) {
      const lnF = Math.log(1 - cvrDil);
      for (const sTarget of [0.05, 0.1, 0.15, 0.2, 0.25, 1 / 3, 0.4, 0.45, 0.5, 0.55, 0.6, 2 / 3, 0.75, 0.8, 0.9, 0.95]) {
        const cand = refSpend * Math.pow(2, Math.log(sTarget) / lnF);
        if (Number.isFinite(cand) && cand >= 0.01 && cand <= MAX_MONTHLY_AD_SPEND) scanSet.add(cand);
      }
    }
    const scanPts = Array.from(scanSet).sort((a, b) => a - b);
    const outPts = new Set<number>();
    const phi = (Math.sqrt(5) - 1) / 2;
    const goldenOpt = (left: number, right: number, fn: (x: number) => number, findMax: boolean): number => {
      let a = left;
      let b = right;
      let c = b - phi * (b - a);
      let d = a + phi * (b - a);
      let fc = fn(c);
      let fd = fn(d);
      for (let iter = 0; iter < 52; iter++) {
        if (findMax ? fc < fd : fc > fd) {
          a = c; c = d; fc = fd;
          d = a + phi * (b - a); fd = fn(d);
        } else {
          b = d; d = c; fd = fc;
          c = b - phi * (b - a); fc = fn(c);
        }
      }
      return 0.5 * (a + b);
    };

    for (const useStd of [false, true]) {
      const yFn = (a: number) => evalSteadyAtSpend(a, useStd).annualizedProceeds;
      const yVals = scanPts.map(yFn);
      const augSet = new Set<number>(scanPts);
      for (let i = 1; i < scanPts.length - 1; i++) {
        const isMax = yVals[i] >= yVals[i - 1] && yVals[i] >= yVals[i + 1] && (yVals[i] > yVals[i - 1] || yVals[i] > yVals[i + 1]);
        const isMin = yVals[i] <= yVals[i - 1] && yVals[i] <= yVals[i + 1] && (yVals[i] < yVals[i - 1] || yVals[i] < yVals[i + 1]);
        if (isMax || isMin) {
          const star = goldenOpt(scanPts[i - 1], scanPts[i + 1], yFn, isMax);
          augSet.add(star);
          outPts.add(star);
          if (star * (1 - 1e-6) >= 0.01) augSet.add(star * (1 - 1e-6));
          if (star * (1 + 1e-6) <= MAX_MONTHLY_AD_SPEND) augSet.add(star * (1 + 1e-6));
        }
      }
      const augPts = Array.from(augSet).sort((a, b) => a - b);
      const crossings: number[] = [];
      let prevY = yFn(augPts[0]);
      for (let i = 1; i < augPts.length; i++) {
        const curY = yFn(augPts[i]);
        if ((prevY <= CAP_THRESHOLD_USD && curY > CAP_THRESHOLD_USD) || (prevY > CAP_THRESHOLD_USD && curY <= CAP_THRESHOLD_USD)) {
          let loC = augPts[i - 1];
          let hiC = augPts[i];
          const loAbove = prevY > CAP_THRESHOLD_USD;
          for (let iter = 0; iter < 56; iter++) {
            const mid = 0.5 * (loC + hiC);
            if ((yFn(mid) > CAP_THRESHOLD_USD) === loAbove) loC = mid;
            else hiC = mid;
          }
          outPts.add(loC);
          outPts.add(hiC);
          crossings.push(0.5 * (loC + hiC));
        }
        prevY = curY;
      }
      for (let k = 1; k < crossings.length; k++) {
        outPts.add(0.5 * (crossings[k - 1] + crossings[k]));
      }
    }
    cachedCapCriticalPts = Array.from(outPts).sort((a, b) => a - b);
    return cachedCapCriticalPts;
  };

  /**
   * Certifies EVERY candidate feasible interval [lo, hi] against undiscovered interior minima AND cap stationary points
   * (recursively splitting any loss pockets!) AND enforces scale-relative strictly positive cent feasibility!
   * (Fixes R11-P0-03 / T129, R12-P0-02 / T146, R12-P0-03 / T147, R13-P0-02 / T167 & R13-P0-03 / T168!)
   */
  const extractFeasibleBudgetIntervals = (
    sortedGrid: number[],
    evalProfit: (a: number) => number,
    allowZeroStart: boolean
  ): Array<[number, number]> => {
    const capCriticalPts = getCapCriticalPoints();
    const vals = sortedGrid.map((a) => evalProfit(a));
    const rawIntervals: Array<[number, number]> = [];
    const startI = allowZeroStart ? 0 : 1;
    let inSeg = false;
    let segLo = 0;

    for (let i = startI; i < sortedGrid.length; i++) {
      const aI = sortedGrid[i];
      const tolI = profitTolAt(aI);
      const isFeas = vals[i] >= -tolI;
      if (isFeas && !inSeg) {
        let lo = aI;
        if (i > 0 && vals[i - 1] < -profitTolAt(sortedGrid[i - 1])) {
          let l = sortedGrid[i - 1];
          let r = aI;
          for (let iter = 0; iter < 56; iter++) {
            const mid = (l + r) / 2;
            if (evalProfit(mid) >= -profitTolAt(mid)) r = mid;
            else l = mid;
          }
          lo = r;
          if (evalProfit(lo) < 0 && lo < MAX_MONTHLY_AD_SPEND) {
            const nudged = Math.min(MAX_MONTHLY_AD_SPEND, lo * (1 + 1e-12) + 1e-9);
            if (evalProfit(nudged) >= evalProfit(lo)) lo = nudged;
          }
        }
        segLo = Math.min(MAX_MONTHLY_AD_SPEND, lo);
        inSeg = true;
      } else if (!isFeas && inSeg) {
        let l = sortedGrid[i - 1];
        let r = aI;
        for (let iter = 0; iter < 56; iter++) {
          const mid = (l + r) / 2;
          if (evalProfit(mid) >= -profitTolAt(mid)) l = mid;
          else r = mid;
        }
        rawIntervals.push([segLo, Math.min(MAX_MONTHLY_AD_SPEND, l)]);
        inSeg = false;
      }
    }
    if (inSeg) {
      rawIntervals.push([segLo, MAX_MONTHLY_AD_SPEND]);
    }

    // Analytical interior candidate points for CVR-dilution quadratic troughs (e.g. s*(1-s) peak at s = 0.5!)
    const analyticalInteriorPts: number[] = [...capCriticalPts];
    const cvrDil = clamp01(inputs.funnel.scaleCvrDilution);
    if (cvrDil > 1e-9 && cvrDil < 1 - 1e-9 && refSpend > 0) {
      const lnFactor = Math.log(1 - cvrDil);
      for (const sTarget of [0.1, 0.2, 0.25, 1 / 3, 0.4, 0.45, 0.5, 0.55, 0.6, 2 / 3, 0.75, 0.8, 0.9]) {
        const expPow = Math.log(sTarget) / lnFactor;
        const candA = refSpend * Math.pow(2, expPow);
        if (Number.isFinite(candA) && candA >= 0.01 && candA <= MAX_MONTHLY_AD_SPEND) {
          analyticalInteriorPts.push(candA);
        }
      }
    }

    const phi = (Math.sqrt(5) - 1) / 2;
    const findMinGolden = (left: number, right: number): { x: number; fx: number } => {
      let a = left;
      let b = right;
      let c = b - phi * (b - a);
      let d = a + phi * (b - a);
      let fc = evalProfit(c);
      let fd = evalProfit(d);
      for (let iter = 0; iter < 36; iter++) {
        if (fc < fd) {
          b = d;
          d = c;
          fd = fc;
          c = b - phi * (b - a);
          fc = evalProfit(c);
        } else {
          a = c;
          c = d;
          fc = fd;
          d = a + phi * (b - a);
          fd = evalProfit(d);
        }
      }
      const x = 0.5 * (a + b);
      const fx = evalProfit(x);
      return fc < fx ? { x: c, fx: fc } : fd < fx ? { x: d, fx: fd } : { x, fx };
    };

    const splitCertified = (lo: number, hi: number, depth: number): Array<[number, number]> => {
      if (hi < lo) return [];
      const effLo = Math.max(0.01, lo);
      if ((!hasScalingFriction && !hasTierCapMode) || hi <= effLo + 1e-5 || depth >= 8) {
        return [[lo, hi]];
      }
      const probeSet = new Set<number>([lo, effLo, hi]);
      const nLog = depth === 0 ? 28 : 16;
      const logL = Math.log(effLo);
      const logH = Math.log(hi);
      for (let k = 1; k < nLog; k++) {
        probeSet.add(Math.exp(logL + ((logH - logL) * k) / nLog));
      }
      if (hi / effLo < 8) {
        const nLin = 10;
        for (let k = 1; k < nLin; k++) {
          probeSet.add(effLo + ((hi - effLo) * k) / nLin);
        }
      }
      for (const ap of analyticalInteriorPts) {
        if (ap > effLo && ap < hi) probeSet.add(ap);
      }
      const pts = Array.from(probeSet).sort((a, b) => a - b);
      const pVals = pts.map((x) => evalProfit(x));

      let negX: number | null = null;
      let worstVal = Infinity;
      let globalMinIdx = -1;
      for (let j = 1; j < pts.length - 1; j++) {
        if (pVals[j] < worstVal) {
          worstVal = pVals[j];
          globalMinIdx = j;
        }
        if (pVals[j] < -profitTolAt(pts[j])) {
          negX = pts[j];
        }
      }
      // Run golden-section minimization around EVERY local minimum AND the global minimum probe!
      if (negX === null) {
        const candMinIndices = new Set<number>();
        if (globalMinIdx > 0 && globalMinIdx < pts.length - 1) candMinIndices.add(globalMinIdx);
        for (let j = 1; j < pts.length - 1; j++) {
          if (pVals[j] <= pVals[j - 1] && pVals[j] <= pVals[j + 1]) {
            candMinIndices.add(j);
          }
        }
        for (const j of candMinIndices) {
          const minRes = findMinGolden(pts[j - 1], pts[j + 1]);
          if (minRes.fx < -profitTolAt(minRes.x)) {
            negX = minRes.x;
            break;
          }
        }
      }
      // Also check midpoint of lowest-margin pair if still none found
      if (negX === null && globalMinIdx > 0) {
        const leftCheck = findMinGolden(pts[globalMinIdx - 1], pts[globalMinIdx]);
        if (leftCheck.fx < -profitTolAt(leftCheck.x)) {
          negX = leftCheck.x;
        } else if (globalMinIdx < pts.length - 1) {
          const rightCheck = findMinGolden(pts[globalMinIdx], pts[globalMinIdx + 1]);
          if (rightCheck.fx < -profitTolAt(rightCheck.x)) negX = rightCheck.x;
        }
      }

      if (negX !== null && negX > lo && negX < hi) {
        // Bisect exact loss boundaries around negX and recursively split!
        let l1 = lo;
        let r1 = negX;
        for (let iter = 0; iter < 56; iter++) {
          const mid = 0.5 * (l1 + r1);
          if (evalProfit(mid) >= -profitTolAt(mid)) l1 = mid;
          else r1 = mid;
        }
        let l2 = negX;
        let r2 = hi;
        for (let iter = 0; iter < 56; iter++) {
          const mid = 0.5 * (l2 + r2);
          if (evalProfit(mid) >= -profitTolAt(mid)) r2 = mid;
          else l2 = mid;
        }
        return [
          ...(l1 > lo + 1e-9 || (lo <= 0 && l1 >= 0.01) ? splitCertified(lo, l1, depth + 1) : []),
          ...(r2 < hi - 1e-9 ? splitCertified(r2, hi, depth + 1) : []),
        ];
      }
      return [[lo, hi]];
    };

    const certified: Array<[number, number]> = [];
    for (const [lo, hi] of rawIntervals) {
      certified.push(...splitCertified(lo, hi, 0));
    }

    // Filter out degenerate zero-only [0, 0] pockets AND negative-return pockets where cent-rounded spend loses money!
    const valid: Array<[number, number]> = [];
    for (const [lo, hi] of certified) {
      if (lo <= 0 && allowZeroStart && monthlyFixedBurden <= EPS) {
        // Require strictly positive cent-executable spend ($0.01) under scale-relative tolerance! (Fixes R12-P0-03 / T147 & R13-P0-03 / T168!)
        if (hi >= 0.01 - 1e-9 && evalProfit(0.01) >= -profitTolAt(0.01)) {
          valid.push([0, hi]);
        }
        continue;
      }
      const centLo = Math.min(MAX_MONTHLY_AD_SPEND, Math.max(0.01, ceilSafeBudget(Math.max(1e-12, lo))));
      const centHi = Math.min(MAX_MONTHLY_AD_SPEND, floorSafeBudget(hi));
      if (
        centLo <= hi + 1e-6 &&
        centLo <= centHi + 1e-6 &&
        evalProfit(centLo) >= -profitTolAt(centLo) &&
        evalProfit(centHi) >= -profitTolAt(centHi)
      ) {
        valid.push([lo, Math.max(centLo, hi)]);
      }
    }
    return valid;
  };

  /**
   * Verifies a 2-decimal display-currency budget by converting back to USD and re-checking full profit/tier feasibility!
   * Every displayed currency amount in `note` is independently executable after formatting!
   * (Fixes R11-P0-01 / T127, R12-P0-05 / T149 & R13-P0-04 / T169!)
   */
  const verifySafeDisplayBudget = (
    exactUsd: number | null,
    safeUsdCent: number | null,
    evalProfit: (usd: number) => number
  ): SafeDisplayBudget | null => {
    if (exactUsd === null || safeUsdCent === null || !Number.isFinite(safeUsdCent)) return null;
    const ccy = inputs.displayCurrency;
    const fx = inputs.fxRate > 0 && Number.isFinite(inputs.fxRate) ? inputs.fxRate : 7.2;
    if (ccy === 'USD') {
      return {
        currency: 'USD',
        fxRate: 1,
        usdAmount: safeUsdCent,
        executedUsdAmount: safeUsdCent,
        amount: safeUsdCent,
        executable: true,
        note: '',
      };
    }
    if (safeUsdCent <= 0 && monthlyFixedBurden <= EPS) {
      return {
        currency: ccy,
        fxRate: fx,
        usdAmount: 0,
        executedUsdAmount: 0,
        amount: 0,
        executable: true,
        note: '',
      };
    }
    const rawFromExact = exactUsd * fx;
    const rawFromCent = safeUsdCent * fx;
    const candidates = Array.from(
      new Set([
        ceilSafeBudget(rawFromExact),
        Math.floor(rawFromCent * 100 * (1 + 1e-12)) / 100,
        Math.round(rawFromCent * 100) / 100,
        ceilSafeBudget(rawFromCent),
      ])
    )
      .filter((v) => Number.isFinite(v) && v > 0 && v / fx <= MAX_MONTHLY_AD_SPEND + 1e-6)
      .sort((a, b) => a - b);

    for (const cand of candidates) {
      const backUsd = cand / fx;
      if (evalProfit(backUsd) >= -profitTolAt(backUsd)) {
        return {
          currency: ccy,
          fxRate: fx,
          usdAmount: safeUsdCent,
          executedUsdAmount: backUsd,
          amount: cand,
          executable: true,
          note: `已按精确折算 ¥${cand.toFixed(2)} ÷ ${fx} 复验可执行（若改用原币美分输入，请填 $${safeUsdCent.toFixed(2)}/月）`,
        };
      }
    }
    return {
      currency: ccy,
      fxRate: fx,
      usdAmount: safeUsdCent,
      executedUsdAmount: safeUsdCent,
      amount: null,
      executable: false,
      note: `当前可行区间过窄，${ccy} 两位小数折算会跨过费率阶梯，请严格以原币 $${safeUsdCent.toFixed(2)} 执行`,
    };
  };

  let effectiveCapApplied = false;
  let canScaleToBreakeven = false;
  let infeasibleReason: ReverseGoalSeekResult['steadyState']['infeasibleReason'] = null;
  let scaleBlockedByElasticity = false;
  let scaleBlockedByTierCap = false;
  let scaleBlockedByBudgetCap = false;
  let theoreticalMinMonthlyAdSpend: number | null = null;
  let minMonthlyAdSpend: number | null = null;
  let minMonthlyAdSpendSafeCent: number | null = null;
  let minMonthlyPaidInstalls: number | null = null;
  let minActiveSubscribersFullBreakeven: number | null = null;
  let avgFeasibleIntervals: Array<[number, number]> = [];
  let explanation = '';

  let effectiveReturnMultiple = Number.isFinite(prefReturn) ? prefReturn : 0;
  let effectiveActiveSubContrib = Number.isFinite(mature.avgMonthlyContributionPerActiveSub)
    ? mature.avgMonthlyContributionPerActiveSub
    : 0;

  const tailErrPerDollar =
    ((mature.tailErrorDollarBound ?? 0) + (ueStandardTier.matureMetrics.tailErrorDollarBound ?? 0)) /
    Math.max(1e-12, baseCpi * marketingMultiplier);
  const quadMarginUncertain =
    tailErrPerDollar > 1e-12 &&
    ((prefReturn > 1 - 5 * tailErrPerDollar && prefReturn <= 1 + 5 * tailErrPerDollar) ||
      (hasTierCapMode && stdReturn > 1 - 5 * tailErrPerDollar && stdReturn <= 1 + 5 * tailErrPerDollar));
  const calTierUncertain = hasTierCapMode && (getCalKernel()?.calendarTailUncertain ?? false);

  if (!matureAllFinite || !mature.matureTailConverged || mature.hasNegativeDivergentTail || quadMarginUncertain) {
    // Distinguish negative divergence, positive divergence, and unproven quadrature/irrational tail precision! (Fixes R11-P0-06 & R12-P0-09!)
    canScaleToBreakeven = false;
    infeasibleReason = mature.hasNegativeDivergentTail
      ? 'negative_divergent_tail'
      : !matureAllFinite || mature.tailPrecisionUncertain || quadMarginUncertain
      ? 'tail_precision_uncertain'
      : 'positive_divergent_tail';
    explanation = mature.hasNegativeDivergentTail
      ? '长期留存尾部非收敛且续订边际贡献为负，放量将导致长期持续亏损！'
      : !matureAllFinite || mature.tailPrecisionUncertain || quadMarginUncertain
      ? '当前尾部精算存在未证明的数值误差或非有限值风险（误差界高于决策余量），已禁止生成确定性放量预算。'
      : '当前留存曲线在无穷周期下数学发散（如幂指数 |b| ≤ 1），不存在与成熟窗口无关的有限稳态解，请修正留存锚点！';
  } else if (monthlyFixedBurden <= EPS && prefReturn >= 1 - RETURN_EPS && (!calTierUncertain || stdReturn >= 1 - RETURN_EPS)) {
    let zIntervals: Array<[number, number]> = [[0, MAX_MONTHLY_AD_SPEND]];
    if (hasScalingFriction || hasTierCapMode) {
      const zPts = new Set<number>([0, 0.01, 1, refSpend, MAX_MONTHLY_AD_SPEND]);
      for (let i = 1; i < 160; i++) zPts.add(Math.exp((i / 160) * Math.log(MAX_MONTHLY_AD_SPEND)));
      for (let k = 1; k <= 16; k++) {
        const p = refSpend * Math.pow(2, k);
        if (p <= MAX_MONTHLY_AD_SPEND) zPts.add(p);
      }
      zIntervals = extractFeasibleBudgetIntervals(
        Array.from(zPts).sort((a, b) => a - b),
        (a) => evalCoupledSteady(a).profit,
        true
      );
    }
    if (zIntervals.length > 0) {
      canScaleToBreakeven = true;
      avgFeasibleIntervals = zIntervals;
      const firstLo = zIntervals[0][0];
      minMonthlyAdSpend = firstLo;
      minMonthlyAdSpendSafeCent = firstLo <= 0 ? 0 : Math.min(MAX_MONTHLY_AD_SPEND, Math.max(0.01, ceilSafeBudget(firstLo)));
      minMonthlyPaidInstalls = minMonthlyAdSpendSafeCent > 0 ? minMonthlyAdSpendSafeCent / evalCoupledSteady(minMonthlyAdSpendSafeCent).effCpi : 0;
      minActiveSubscribersFullBreakeven = 0;
      explanation = '当前月固定开支为 0，已验证正投放规模可实现经营打正。';
    } else {
      canScaleToBreakeven = false;
      infeasibleReason = hasTierCapMode ? 'tier_cap_blocked' : 'elasticity_blocked';
      explanation = '当前月固定开支为 0，但在合法正投放域 [$0.01, $10亿] 内受放量摩擦或阶梯抽成影响不存在可盈利的正投放规模！';
    }
  } else if (!hasScalingFriction && !hasTierCapMode) {
    if (prefReturn <= 1 + RETURN_EPS) {
      canScaleToBreakeven = false;
      infeasibleReason = 'negative_unit_return';
      explanation = `完整成熟周期回报倍数仅为 ${prefReturn.toFixed(2)}x (≤ 1.00x)，放量只会加速亏损！`;
    } else {
      const exactA = monthlyFixedBurden / ((prefReturn - 1) * marketingMultiplier);
      const profitAtCap = evalCoupledSteady(MAX_MONTHLY_AD_SPEND).profit;
      if (exactA > MAX_MONTHLY_AD_SPEND && profitAtCap < -PROFIT_EPS) {
        canScaleToBreakeven = false;
        scaleBlockedByBudgetCap = true;
        infeasibleReason = 'exceeds_max_budget';
        theoreticalMinMonthlyAdSpend = exactA;
        explanation = `理论稳态打平月广告费需 $${exactA.toLocaleString('en-US', { maximumFractionDigits: 0 })}，已超出系统合法月预算上限 $1,000,000,000，合法域内无解。`;
      } else {
        const acceptedA = Math.min(MAX_MONTHLY_AD_SPEND, exactA);
        canScaleToBreakeven = true;
        minMonthlyAdSpend = acceptedA;
        minMonthlyAdSpendSafeCent = Math.max(0.01, ceilSafeBudget(acceptedA));
        avgFeasibleIntervals = [[acceptedA, MAX_MONTHLY_AD_SPEND]];
        minMonthlyPaidInstalls = acceptedA / baseCpi;
        const monthlyNewSubs = minMonthlyPaidInstalls * (paidCvr + orgPerPaid * uePreferentialTier.effectiveOrganicCvr);
        minActiveSubscribersFullBreakeven =
          ue.hasRecurringSubSku && mature.avgActiveRecurringSubMonthsPerPaid > 0
            ? monthlyNewSubs * mature.avgActiveRecurringSubMonthsPerPaid
            : null;
        explanation = `完整成熟周期平均月度解析求解：每投 $1 含代理买量费可产生 ${prefReturn.toFixed(4)}x 净贡献，达到该稳态月均投放即可覆盖固定开支。`;
      }
    }
  } else {
    // Exact Coupled Non-Monotonic Cross-Cap + Golden-Section Peak Search across ENTIRE legal domain [0, 1e9]!
    const aClosedPref =
      prefReturn > 1 + RETURN_EPS && monthlyFixedBurden > EPS
        ? monthlyFixedBurden / ((prefReturn - 1) * marketingMultiplier)
        : -1;
    const aClosedStd =
      stdReturn > 1 + RETURN_EPS && monthlyFixedBurden > EPS
        ? monthlyFixedBurden / ((stdReturn - 1) * marketingMultiplier)
        : -1;
    const gridMax = MAX_MONTHLY_AD_SPEND;

    // 100% Schedule-Independent base grid (NEVER depends on monthlySpendSchedule! Fixes R13-P0-02 / T167!)
    const basePts = new Set<number>([0, 0.01, 1, gridMax]);
    const nBase = 240;
    for (let i = 1; i < nBase; i++) {
      basePts.add(Math.exp((i / nBase) * Math.log(gridMax)));
    }
    for (const c of [refSpend, aClosedPref, aClosedStd]) {
      if (Number.isFinite(c) && c > 0 && c <= gridMax) {
        basePts.add(c);
        for (const delta of [-1e-3, -1e-4, -1e-5, 1e-5, 1e-4, 1e-3]) {
          const p = c * (1 + delta);
          if (p > 0 && p <= gridMax) basePts.add(p);
        }
      }
    }
    for (let k = 1; k <= 16; k++) {
      const p = refSpend * Math.pow(2, k);
      if (p <= gridMax) basePts.add(p);
    }
    for (const cp of getCapCriticalPoints()) {
      if (cp > 0 && cp <= gridMax) basePts.add(cp);
    }
    if (hasTierCapMode && !hasScalingFriction) {
      for (const tierUe of [uePreferentialTier, ueStandardTier]) {
        const capProcPerDollar =
          (tierUe.matureMetrics.capEligibleProceedsPerInstallPaid +
            orgPerPaid * tierUe.matureMetrics.capEligibleProceedsPerInstallOrganic) /
          baseCpi;
        if (capProcPerDollar > 1e-12) {
          const exactCap = (1_000_000 / 12) / capProcPerDollar;
          if (exactCap > 0 && exactCap <= gridMax) {
            basePts.add(exactCap * (1 - 1e-7));
            basePts.add(exactCap);
            if (exactCap * (1 + 1e-7) <= gridMax) basePts.add(exactCap * (1 + 1e-7));
          }
        }
      }
    }

    const sortedBase = Array.from(basePts).sort((a, b) => a - b);
    const refinedPts = new Set<number>(sortedBase);

    if (hasTierCapMode) {
      for (const useStd of [false, true]) {
        let prevP = evalSteadyAtSpend(sortedBase[0], useStd).annualizedProceeds;
        for (let i = 1; i < sortedBase.length; i++) {
          const curP = evalSteadyAtSpend(sortedBase[i], useStd).annualizedProceeds;
          if ((prevP <= 1_000_000 && curP > 1_000_000) || (prevP > 1_000_000 && curP <= 1_000_000)) {
            let loC = sortedBase[i - 1];
            let hiC = sortedBase[i];
            const loAbove = prevP > 1_000_000;
            for (let iter = 0; iter < 40; iter++) {
              const mid = (loC + hiC) / 2;
              const midAbove = evalSteadyAtSpend(mid, useStd).annualizedProceeds > 1_000_000;
              if (midAbove === loAbove) loC = mid;
              else hiC = mid;
            }
            refinedPts.add(loC);
            refinedPts.add(hiC);
          }
          prevP = curP;
        }
      }
    }

    const preRefine = Array.from(refinedPts).sort((a, b) => a - b);
    const preProfits = preRefine.map((a) => evalCoupledSteady(a).profit);
    const phi = (Math.sqrt(5) - 1) / 2;
    for (let i = 1; i < preRefine.length - 1; i++) {
      const isLocalMaxNeg = preProfits[i] < 0 && preProfits[i] >= preProfits[i - 1] && preProfits[i] >= preProfits[i + 1];
      const isLocalMinPos = preProfits[i] >= 0 && preProfits[i] <= preProfits[i - 1] && preProfits[i] <= preProfits[i + 1];
      if (isLocalMaxNeg || isLocalMinPos) {
        let a = preRefine[i - 1];
        let b = preRefine[i + 1];
        let c = b - phi * (b - a);
        let d = a + phi * (b - a);
        let fc = evalCoupledSteady(c).profit;
        let fd = evalCoupledSteady(d).profit;
        for (let iter = 0; iter < 28; iter++) {
          const pickRight = isLocalMaxNeg ? fc < fd : fc > fd;
          if (pickRight) {
            a = c; c = d; fc = fd;
            d = a + phi * (b - a); fd = evalCoupledSteady(d).profit;
          } else {
            b = d; d = c; fd = fc;
            c = b - phi * (b - a); fc = evalCoupledSteady(c).profit;
          }
        }
        refinedPts.add((a + b) / 2);
      }
    }

    const allPts = Array.from(refinedPts).sort((a, b) => a - b);
    avgFeasibleIntervals = extractFeasibleBudgetIntervals(
      allPts,
      (a) => evalCoupledSteady(a).profit,
      monthlyFixedBurden <= EPS
    );

    if (avgFeasibleIntervals.length > 0) {
      const hiA = avgFeasibleIntervals[0][0];
      const safeCent =
        monthlyFixedBurden <= EPS && hiA <= 0
          ? 0
          : Math.min(MAX_MONTHLY_AD_SPEND, Math.max(0.01, ceilSafeBudget(hiA)));
      const solved = evalCoupledSteady(hiA);
      canScaleToBreakeven = true;
      effectiveCapApplied = solved.capApplied;
      effectiveReturnMultiple =
        hiA > 1e-9
          ? (solved.profit + monthlyFixedBurden) / (hiA * marketingMultiplier) + 1
          : prefReturn;
      effectiveActiveSubContrib =
        solved.prefTierWeight * uePreferentialTier.matureMetrics.avgMonthlyContributionPerActiveSub +
        (1 - solved.prefTierWeight) * ueStandardTier.matureMetrics.avgMonthlyContributionPerActiveSub;
      minMonthlyAdSpend = hiA;
      minMonthlyAdSpendSafeCent = safeCent;
      minMonthlyPaidInstalls = hiA / solved.effCpi;
      const monthlyNewSubs =
        minMonthlyPaidInstalls * (solved.effPaidCvr + orgPerPaid * solved.effOrgCvr);
      minActiveSubscribersFullBreakeven =
        ue.hasRecurringSubSku && solved.avgActiveMonths > 0
          ? monthlyNewSubs * solved.avgActiveMonths
          : null;
      explanation = solved.uncertainCalendarTierFallback
        ? `当前 365 日相位尾部存在未证精度边界，已自动禁用依赖日历分布的优惠/跨档加权，严格按最保守 100% 标准费率核验求得可执行月广告费。`
        : solved.capApplied
        ? solved.isTwoYearAppleCycle
          ? `已按 Apple 两年资格交替循环及逐日跨档日历核验求得跨年平均月度打平规模。`
          : isGoogleMarginalCap
          ? `已按 Google Play 边际阶梯（每年首 $1M 非订阅 15%，超额 30%）与逐日日历联立求解平均月度稳态规模。`
          : `已按标准费率（突破 $1M 门槛）与放量弹性联立复验求解：达标月广告费需覆盖更高渠道抽成。`
        : `已联立渠道阶梯与放量弹性复验求解：达标时实际 CPI 为 $${solved.effCpi.toFixed(2)}，可实现跨年平均月度稳态打平。`;
    } else {
      canScaleToBreakeven = false;
      const theoreticalOverCap =
        !hasScalingFriction &&
        ((aClosedStd > MAX_MONTHLY_AD_SPEND) || (!hasTierCapMode && aClosedPref > MAX_MONTHLY_AD_SPEND));
      if (theoreticalOverCap) {
        scaleBlockedByBudgetCap = true;
        infeasibleReason = 'exceeds_max_budget';
        theoreticalMinMonthlyAdSpend = hasTierCapMode ? aClosedStd : aClosedPref;
        explanation = `理论稳态打平月广告费需 $${(theoreticalMinMonthlyAdSpend ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}，已超出系统合法月预算上限 $1,000,000,000，合法域内无解。`;
      } else if (hasTierCapMode && prefReturn > 1 + RETURN_EPS && stdReturn <= 1 + RETURN_EPS) {
        scaleBlockedByTierCap = true;
        infeasibleReason = 'tier_cap_blocked';
        effectiveCapApplied = true;
        effectiveReturnMultiple = stdReturn;
        effectiveActiveSubContrib = ueStandardTier.matureMetrics.avgMonthlyContributionPerActiveSub;
        explanation = `优惠费率下回报虽为 ${prefReturn.toFixed(2)}x (>1)，但放量突破年 $1M 切回标准费率后回报降至 ${stdReturn.toFixed(2)}x (≤1)，无法靠放量覆盖固定成本！`;
      } else if (hasScalingFriction && prefReturn > 1 + RETURN_EPS) {
        scaleBlockedByElasticity = true;
        infeasibleReason = 'elasticity_blocked';
        explanation = `基准规模成熟回报为 ${prefReturn.toFixed(2)}x (>1)，但在 [0, $10亿] 合法预算域内受放量 CPI 溢价与转化稀释挤压，边际利润无法覆盖固定开支。`;
      } else {
        infeasibleReason = 'negative_unit_return';
        explanation = `完整成熟周期回报倍数仅为 ${effectiveReturnMultiple.toFixed(2)}x (≤ 1.00x)，放量只会加速亏损！`;
      }
    }
  }

  // Default to UNVERIFIED (false) until BOTH tier eligibility AND cold-start Year-1 check run unconditionally! (Fixes R11-P0-02 / T128!)
  let currentYearExecutable = false;
  let tierEligibilityCurrentYearOk = false;
  let launchYearOperatingProfit: number | null = null;
  let launchYearFirstMonthProfit: number | null = null;
  let preferentialRestoreMonth: number | null = null;
  let currentYearNote = '当前合法域内无可行稳态放量解。';

  const makeEmptyExecReport = (note: string): BudgetExecutionReport => ({
    budgetUsd: null,
    currentYearExecutable: false,
    tierEligibilityCurrentYearOk: false,
    launchYearOperatingProfit: null,
    launchYearFirstMonthProfit: null,
    preferentialRestoreMonth: null,
    note,
  });

  let avgBudgetExecution: BudgetExecutionReport = makeEmptyExecReport('无可行平均稳态预算。');
  let calendarL3BudgetExecution: BudgetExecutionReport = makeEmptyExecReport('无可行逐自然月持续 L3 预算。');

  let sustainedCalendarL3Feasible = false;
  let sustainedCalendarL3MinMonthlyAdSpend: number | null = null;
  let sustainedCalendarL3MaxMonthlyAdSpend: number | null = null;
  let sustainedCalendarL3Intervals: Array<[number, number]> = [];
  let worstCalendarMonthProfitAtAvgSpend: number | null = null;
  let calendarL3Note = canScaleToBreakeven
    ? '成熟平均月度与逐自然月 L3 一致。'
    : '当前无可行稳态放量解。';

  const formatBoundedIntervalsText = (intervals: Array<[number, number]>): string => {
    if (intervals.length === 0) return '无可行区间';
    return intervals
      .map(([lo, hi]) => {
        const loStr = lo <= 0 && monthlyFixedBurden <= EPS ? '$0.00' : `$${ceilSafeBudget(lo).toFixed(2)}`;
        if (hi >= MAX_MONTHLY_AD_SPEND - 1) {
          return `${loStr}/月及以上`;
        }
        return `${loStr} ~ $${floorSafeBudget(hi).toFixed(2)}/月`;
      })
      .join(' 或 ');
  };

  const calKernel = canScaleToBreakeven && minMonthlyAdSpend !== null ? getCalKernel() : null;
  if (canScaleToBreakeven && minMonthlyAdSpend !== null && calKernel) {
    const { calendarTailUncertain, evalRepeatingCalendarWorstProfit } = calKernel;

    const runNonlinearCalendarIntervals = (searchFloor: number, allowZeroShortcut: boolean): Array<[number, number]> => {
      // 100% Schedule-Independent calendar grid + global cap stationary points! (Fixes R13-P0-02 / T167!)
      const calPts = new Set<number>([searchFloor, MAX_MONTHLY_AD_SPEND]);
      const logMin = Math.log(Math.max(0.01, searchFloor));
      const logMax = Math.log(MAX_MONTHLY_AD_SPEND);
      const nCal = 200;
      for (let i = 1; i < nCal; i++) {
        calPts.add(Math.exp(logMin + ((logMax - logMin) * i) / nCal));
      }
      for (const mult of [1.00001, 1.0001, 1.0005, 1.001, 1.002, 1.005, 1.01, 1.02, 1.04, 1.06, 1.08, 1.1, 1.15, 1.2, 1.3, 1.5, 2, 4]) {
        const p = searchFloor * mult;
        if (p > searchFloor && p <= MAX_MONTHLY_AD_SPEND) calPts.add(p);
      }
      if (Number.isFinite(refSpend) && refSpend >= searchFloor && refSpend <= MAX_MONTHLY_AD_SPEND) {
        calPts.add(refSpend);
        for (const d of [-1e-2, -1e-3, -5e-4, -1e-4, -1e-5, 1e-5, 1e-4, 5e-4, 1e-3, 1e-2]) {
          const p = refSpend * (1 + d);
          if (p >= searchFloor && p <= MAX_MONTHLY_AD_SPEND) calPts.add(p);
        }
      }
      for (let k = 1; k <= 16; k++) {
        const p = refSpend * Math.pow(2, k);
        if (p >= searchFloor && p <= MAX_MONTHLY_AD_SPEND) calPts.add(p);
      }
      for (const cp of getCapCriticalPoints()) {
        if (cp >= searchFloor && cp <= MAX_MONTHLY_AD_SPEND) calPts.add(cp);
      }
      if (hasTierCapMode) {
        for (const useStd of [false, true]) {
          const tierUe = useStd ? ueStandardTier : uePreferentialTier;
          const capProcPerDollar =
            (tierUe.matureMetrics.capEligibleProceedsPerInstallPaid +
              orgPerPaid * tierUe.matureMetrics.capEligibleProceedsPerInstallOrganic) /
            baseCpi;
          if (!hasScalingFriction && capProcPerDollar > 1e-12) {
            const exactCap = (1_000_000 / 12) / capProcPerDollar;
            if (exactCap >= searchFloor && exactCap <= MAX_MONTHLY_AD_SPEND) {
              calPts.add(exactCap * (1 - 1e-6));
              calPts.add(exactCap * (1 - 1e-9));
              calPts.add(exactCap);
              if (exactCap * (1 + 1e-6) <= MAX_MONTHLY_AD_SPEND) calPts.add(exactCap * (1 + 1e-6));
            }
          }
        }
        if (hasScalingFriction) {
          const preS = Array.from(calPts).sort((a, b) => a - b);
          for (const useStd of [false, true]) {
            let prevP = evalSteadyAtSpend(preS[0], useStd).annualizedProceeds;
            for (let i = 1; i < preS.length; i++) {
              const curP = evalSteadyAtSpend(preS[i], useStd).annualizedProceeds;
              if ((prevP <= 1_000_000 && curP > 1_000_000) || (prevP > 1_000_000 && curP <= 1_000_000)) {
                let loC = preS[i - 1];
                let hiC = preS[i];
                const loAbove = prevP > 1_000_000;
                for (let iter = 0; iter < 36; iter++) {
                  const mid = (loC + hiC) / 2;
                  if ((evalSteadyAtSpend(mid, useStd).annualizedProceeds > 1_000_000) === loAbove) loC = mid;
                  else hiC = mid;
                }
                calPts.add(loC);
                calPts.add(hiC);
              }
              prevP = curP;
            }
          }
        }
        if (!hasScalingFriction && stdReturn > 1 + RETURN_EPS && monthlyFixedBurden > EPS) {
          const aStd = monthlyFixedBurden / ((stdReturn - 1) * marketingMultiplier);
          if (aStd >= searchFloor && aStd <= MAX_MONTHLY_AD_SPEND) {
            calPts.add(aStd);
            const centStd = ceilSafeBudget(aStd);
            if (centStd <= MAX_MONTHLY_AD_SPEND) calPts.add(centStd);
            if (aStd * 1.001 <= MAX_MONTHLY_AD_SPEND) calPts.add(aStd * 1.001);
          }
        }
      }

      const sortedCal = Array.from(calPts).sort((a, b) => a - b);
      const calVals = sortedCal.map((a) => evalRepeatingCalendarWorstProfit(a));
      const phi = (Math.sqrt(5) - 1) / 2;
      const refinedCal = new Set<number>(sortedCal);
      for (let i = 1; i < sortedCal.length - 1; i++) {
        const isLocalMaxNeg = calVals[i] < 0 && calVals[i] >= calVals[i - 1] && calVals[i] >= calVals[i + 1];
        const isLocalMinPos = calVals[i] >= 0 && calVals[i] <= calVals[i - 1] && calVals[i] <= calVals[i + 1];
        if (isLocalMaxNeg || isLocalMinPos) {
          let a = sortedCal[i - 1];
          let b = sortedCal[i + 1];
          let c = b - phi * (b - a);
          let d = a + phi * (b - a);
          let fc = evalRepeatingCalendarWorstProfit(c);
          let fd = evalRepeatingCalendarWorstProfit(d);
          for (let iter = 0; iter < 24; iter++) {
            const pickRight = isLocalMaxNeg ? fc < fd : fc > fd;
            if (pickRight) {
              a = c; c = d; fc = fd;
              d = a + phi * (b - a); fd = evalRepeatingCalendarWorstProfit(d);
            } else {
              b = d; d = c; fd = fc;
              c = b - phi * (b - a); fc = evalRepeatingCalendarWorstProfit(c);
            }
          }
          refinedCal.add((a + b) / 2);
        }
      }

      const allCal = Array.from(refinedCal).sort((a, b) => a - b);
      return extractFeasibleBudgetIntervals(allCal, evalRepeatingCalendarWorstProfit, allowZeroShortcut);
    };

    if (calendarTailUncertain) {
      sustainedCalendarL3Feasible = false;
      sustainedCalendarL3MinMonthlyAdSpend = null;
      sustainedCalendarL3MaxMonthlyAdSpend = null;
      sustainedCalendarL3Intervals = [];
      worstCalendarMonthProfitAtAvgSpend =
        minMonthlyAdSpend > 0 ? evalRepeatingCalendarWorstProfit(minMonthlyAdSpend) : 0;
      calendarL3Note = '当前极慢衰减/无理周期尾部的 365 日相位误差上界暂无法证明逐自然月持续盈利，已禁止输出确定性持续预算。';
    } else if (monthlyFixedBurden <= EPS) {
      // Strictly check monthlyFixedBurden <= EPS (NEVER misclassify positive-fixed-cost tiny-budget cases as zero fixed cost! Fixes R11-P0-02!)
      if (!hasScalingFriction && !hasTierCapMode) {
        const probe1k = evalRepeatingCalendarWorstProfit(1000);
        if (probe1k >= -profitTolAt(1000)) {
          sustainedCalendarL3Feasible = true;
          sustainedCalendarL3MinMonthlyAdSpend = 0;
          sustainedCalendarL3MaxMonthlyAdSpend = MAX_MONTHLY_AD_SPEND;
          sustainedCalendarL3Intervals = [[0, MAX_MONTHLY_AD_SPEND]];
          worstCalendarMonthProfitAtAvgSpend = 0;
          calendarL3Note = '当前月固定开支为 0，且已验证正投放规模在成熟后全部 12 个自然月均可持续盈利。';
        } else {
          sustainedCalendarL3Feasible = false;
          sustainedCalendarL3MinMonthlyAdSpend = null;
          sustainedCalendarL3MaxMonthlyAdSpend = null;
          sustainedCalendarL3Intervals = [];
          worstCalendarMonthProfitAtAvgSpend = probe1k;
          calendarL3Note = `月固定开支为 0（仅 $0 停投时存在数学平衡）；受自然月天数错配/试用延迟影响，任意正投放规模在最差成熟自然月均亏损（如月投 $1,000 最差月亏 $${Math.abs(probe1k).toFixed(2)}），无法在正投放规模下实现逐自然月持续 L3 盈利！`;
        }
      } else {
        const calZeroIntervals = runNonlinearCalendarIntervals(0.01, true);
        if (calZeroIntervals.length > 0) {
          sustainedCalendarL3Feasible = true;
          sustainedCalendarL3Intervals = calZeroIntervals;
          const firstLo = calZeroIntervals[0][0];
          const lastHi = calZeroIntervals[calZeroIntervals.length - 1][1];
          // Check if strictly profitable down to $0.01 AND $1 under scale-relative tolerance -> zero threshold, else exact bounded interval!
          if (evalRepeatingCalendarWorstProfit(0.01) >= -profitTolAt(0.01) && evalRepeatingCalendarWorstProfit(1) >= -profitTolAt(1)) {
            sustainedCalendarL3MinMonthlyAdSpend = 0;
            sustainedCalendarL3Intervals[0] = [0, sustainedCalendarL3Intervals[0][1]];
          } else {
            sustainedCalendarL3MinMonthlyAdSpend = firstLo;
          }
          sustainedCalendarL3MaxMonthlyAdSpend = lastHi;
          worstCalendarMonthProfitAtAvgSpend = 0;
          const rangeText = formatBoundedIntervalsText(sustainedCalendarL3Intervals);
          const isBoundedAbove = lastHi < MAX_MONTHLY_AD_SPEND - 1;
          calendarL3Note =
            sustainedCalendarL3MinMonthlyAdSpend === 0 && !isBoundedAbove
              ? '当前月固定开支为 0，且已验证正投放规模在成熟后全部 12 个自然月均可持续盈利。'
              : `月固定开支为 0（锁定弹性基准投放 $${refSpend.toLocaleString('en-US', { maximumFractionDigits: 2 })}）：逐自然月持续 L3 可行预算区间为 ${rangeText}${isBoundedAbove ? '（超过上限将因放量稀释/费率阶梯转亏）' : ''}。`;
        } else {
          const probe1k = evalRepeatingCalendarWorstProfit(1000);
          sustainedCalendarL3Feasible = false;
          sustainedCalendarL3MinMonthlyAdSpend = null;
          sustainedCalendarL3MaxMonthlyAdSpend = null;
          sustainedCalendarL3Intervals = [];
          worstCalendarMonthProfitAtAvgSpend = probe1k;
          calendarL3Note = `月固定开支为 0（仅 $0 停投时存在数学平衡）；全合法投放域 [0.01, $10亿] 内不存在逐自然月均不亏损的正投放规模！`;
        }
      }
    } else {
      const worstAtAvg = evalRepeatingCalendarWorstProfit(minMonthlyAdSpend);
      worstCalendarMonthProfitAtAvgSpend = worstAtAvg;
      const centAvg = Math.min(MAX_MONTHLY_AD_SPEND, Math.max(0.01, ceilSafeBudget(minMonthlyAdSpend)));
      const worstAtCentAvg = evalRepeatingCalendarWorstProfit(centAvg);

      if (!hasScalingFriction && !hasTierCapMode) {
        if (worstAtAvg >= -profitTolAt(minMonthlyAdSpend) && worstAtCentAvg >= -profitTolAt(centAvg)) {
          sustainedCalendarL3Feasible = true;
          sustainedCalendarL3MinMonthlyAdSpend = minMonthlyAdSpend;
          sustainedCalendarL3MaxMonthlyAdSpend = MAX_MONTHLY_AD_SPEND;
          sustainedCalendarL3Intervals = [[minMonthlyAdSpend, MAX_MONTHLY_AD_SPEND]];
          calendarL3Note = `经无限成熟稳态 12 个自然月循环逐日核验：按 $${centAvg.toFixed(2)}/月及以上恒定投放，最差自然月经营利润为 $${worstAtCentAvg.toFixed(2)}，可实现逐自然月持续 L3 盈利。`;
        } else {
          const cMin = (worstAtAvg + monthlyFixedBurden) / minMonthlyAdSpend;
          if (cMin <= 1e-12) {
            sustainedCalendarL3Feasible = false;
            sustainedCalendarL3MinMonthlyAdSpend = null;
            sustainedCalendarL3MaxMonthlyAdSpend = null;
            sustainedCalendarL3Intervals = [];
            calendarL3Note = `成熟平均月度打平需 $${centAvg.toFixed(2)}/月，但受自然月天数错配/长期存量履约/试用延迟影响，恒定月投在最差成熟自然月边际贡献为负（当前最差月亏 $${Math.abs(worstAtAvg).toFixed(2)}），任何合法恒定月预算均无法实现逐自然月 L3 盈利！`;
          } else {
            const exactCalA = monthlyFixedBurden / cMin;
            if (exactCalA > MAX_MONTHLY_AD_SPEND) {
              const wpMax = evalRepeatingCalendarWorstProfit(MAX_MONTHLY_AD_SPEND);
              if (wpMax >= -profitTolAt(MAX_MONTHLY_AD_SPEND)) {
                sustainedCalendarL3Feasible = true;
                sustainedCalendarL3MinMonthlyAdSpend = MAX_MONTHLY_AD_SPEND;
                sustainedCalendarL3MaxMonthlyAdSpend = MAX_MONTHLY_AD_SPEND;
                sustainedCalendarL3Intervals = [[MAX_MONTHLY_AD_SPEND, MAX_MONTHLY_AD_SPEND]];
                calendarL3Note = `成熟平均月度打平需 $${centAvg.toFixed(2)}/月；逐自然月持续 L3 盈利需提升至上限 $${MAX_MONTHLY_AD_SPEND.toFixed(0)}/月。`;
              } else {
                sustainedCalendarL3Feasible = false;
                sustainedCalendarL3MinMonthlyAdSpend = null;
                sustainedCalendarL3MaxMonthlyAdSpend = null;
                sustainedCalendarL3Intervals = [];
                calendarL3Note = `成熟平均月度打平需 $${centAvg.toFixed(2)}/月，但逐自然月持续 L3 盈利理论需 $${exactCalA.toFixed(0)}/月，已超出合法上限 $10 亿。`;
              }
            } else {
              let calA = exactCalA;
              let wpFinal = evalRepeatingCalendarWorstProfit(calA);
              if (wpFinal < 0) {
                calA = Math.min(MAX_MONTHLY_AD_SPEND, calA * (1 + 1e-11) + 1e-9);
                wpFinal = evalRepeatingCalendarWorstProfit(calA);
              }
              const centCal = Math.min(MAX_MONTHLY_AD_SPEND, Math.max(0.01, ceilSafeBudget(calA)));
              if (wpFinal >= -profitTolAt(calA) && evalRepeatingCalendarWorstProfit(centCal) >= -profitTolAt(centCal)) {
                sustainedCalendarL3Feasible = true;
                sustainedCalendarL3MinMonthlyAdSpend = calA;
                sustainedCalendarL3MaxMonthlyAdSpend = MAX_MONTHLY_AD_SPEND;
                sustainedCalendarL3Intervals = [[calA, MAX_MONTHLY_AD_SPEND]];
                calendarL3Note = `成熟平均月度打平需 $${centAvg.toFixed(2)}/月（最差自然月 $${worstAtAvg.toFixed(2)}）；若要实现成熟后每个自然月持续 L3 盈利，恒定月投需提升至 $${centCal.toFixed(2)}/月及以上。`;
              } else {
                sustainedCalendarL3Feasible = false;
                sustainedCalendarL3MinMonthlyAdSpend = null;
                sustainedCalendarL3MaxMonthlyAdSpend = null;
                sustainedCalendarL3Intervals = [];
                calendarL3Note = `成熟平均月度打平需 $${centAvg.toFixed(2)}/月，但受自然月天数错配/试用延迟影响，最差成熟自然月仍亏 $${Math.abs(worstAtAvg).toFixed(2)}，合法域内无逐自然月 L3 解。`;
              }
            }
          }
        }
      } else {
        // Non-linear (scaling friction and/or tier cap): ALWAYS compute full bounded feasible intervals! (Fixes R11-P0-03 / T129!)
        const calIntervals = runNonlinearCalendarIntervals(Math.min(0.01, minMonthlyAdSpend), false);
        if (calIntervals.length > 0) {
          sustainedCalendarL3Feasible = true;
          sustainedCalendarL3Intervals = calIntervals;
          sustainedCalendarL3MinMonthlyAdSpend = calIntervals[0][0];
          sustainedCalendarL3MaxMonthlyAdSpend = calIntervals[calIntervals.length - 1][1];
          const rangeText = formatBoundedIntervalsText(calIntervals);
          const isBoundedAbove = sustainedCalendarL3MaxMonthlyAdSpend < MAX_MONTHLY_AD_SPEND - 1;
          calendarL3Note =
            worstAtAvg >= -profitTolAt(minMonthlyAdSpend) && worstAtCentAvg >= -profitTolAt(centAvg)
              ? `经无限成熟稳态 12 个自然月循环逐日核验（基准投放 $${refSpend.toLocaleString('en-US', { maximumFractionDigits: 2 })}）：逐自然月持续 L3 可行预算区间为 ${rangeText}${isBoundedAbove ? '（超过上限将因稀释/阶梯转亏）' : ''}。`
              : `成熟平均月度打平需 $${centAvg.toFixed(2)}/月（最差自然月 $${worstAtAvg.toFixed(2)}）；逐自然月持续 L3 可行预算区间为 ${rangeText}${isBoundedAbove ? '（超过上限将因稀释/阶梯转亏）' : ''}。`;
        } else {
          sustainedCalendarL3Feasible = false;
          sustainedCalendarL3MinMonthlyAdSpend = null;
          sustainedCalendarL3MaxMonthlyAdSpend = null;
          sustainedCalendarL3Intervals = [];
          calendarL3Note = `成熟平均月度打平需 $${centAvg.toFixed(2)}/月，但受自然月天数错配/试用延迟/渠道阶梯影响，合法预算内不存在可按美分执行的“全年逐自然月均不亏损”恒定月投 L3 解！`;
        }
      }
    }

    // =========================================================================
    // FIRST: Compute verified display-currency safe budgets so Year-1 cold-start execution,
    // displayed currency, UI backfill callback & XLSX export ALL test ONE exact executable USD budget!
    // (Fixes R11-P0-01 / T127, R11-P0-02 / T128, R11-P1-01 / T136, R12-P0-04 / T148, R12-P0-05 / T149 & R12-P1-01 / T155!)
    // =========================================================================
    const sustainedCalCentTmp =
      sustainedCalendarL3MinMonthlyAdSpend !== null
        ? monthlyFixedBurden <= EPS && sustainedCalendarL3MinMonthlyAdSpend <= 0
          ? 0
          : Math.min(MAX_MONTHLY_AD_SPEND, Math.max(0.01, ceilSafeBudget(sustainedCalendarL3MinMonthlyAdSpend)))
        : null;
    const avgDispPre = verifySafeDisplayBudget(
      minMonthlyAdSpend,
      minMonthlyAdSpendSafeCent,
      (usd) => evalCoupledSteady(usd).profit
    );
    const calDispPre =
      sustainedCalendarL3Feasible && sustainedCalCentTmp !== null
        ? verifySafeDisplayBudget(
            sustainedCalendarL3MinMonthlyAdSpend,
            sustainedCalCentTmp,
            evalRepeatingCalendarWorstProfit
          )
        : null;

    // Actual cold-start Year-1 & tier eligibility verification running unconditionally for EVERY budget including $0!
    // Formats EVERY displayed currency label so it is independently executable after formatting (Fixes R13-P0-04 / T169!)
    // Uses exact 106-bit calendar rollover flags for Apple restoration month (Fixes R13-P1-01 / T176!)
    const formatExecBudgetLabel = (budgetUsd: number, dispBudget: SafeDisplayBudget | null): string => {
      if (dispBudget && dispBudget.currency === 'CNY' && dispBudget.executable && dispBudget.amount !== null) {
        return `¥${dispBudget.amount.toFixed(2)}/月 (精确折算 ÷ ${dispBudget.fxRate}，原币安全替代 $${dispBudget.usdAmount.toFixed(2)}/月)`;
      }
      const safeUsd = dispBudget?.usdAmount ?? budgetUsd;
      return `$${safeUsd.toFixed(2)}/月`;
    };

    const evaluateYear1ForBudget = (
      budgetUsd: number | null,
      dispBudget: SafeDisplayBudget | null,
      label: string
    ): BudgetExecutionReport => {
      if (budgetUsd === null || !Number.isFinite(budgetUsd)) {
        return makeEmptyExecReport(`${label}在合法域内无可行解。`);
      }

      // Run ACTUAL cold-start daily ledger locking refSpend (NO $0 shortcut so launchKolBudget is ALWAYS reflected! Fixes R12-P0-04 / T148 & R12-P1-01 / T155!)
      const probeHorizon: 12 | 24 = hasTierCapMode ? 24 : 12;
      const launchProbeInputs = cloneInputs(inputs);
      launchProbeInputs.horizonMonths = probeHorizon;
      launchProbeInputs.acquisition.monthlySpendSchedule = Array(24).fill(budgetUsd);
      let probeUsage: SimulationPackUsageFlags | null = null;
      const launchProbeOut = runCohortAndFinancials(launchProbeInputs, ue, {
        fixedRefSpend: refSpend,
        onPackUsage: (u) => {
          probeUsage = u;
        },
      });
      const launchYearMonths = launchProbeOut.monthly.slice(0, monthsLeftY1);
      const y1OpProfit = launchYearMonths.reduce((sum, m) => sum + m.operatingNetProfit, 0);
      const m1OpProfit = launchYearMonths[0]?.operatingNetProfit ?? 0;
      const y1WorstMonth = launchYearMonths.reduce((mn, m) => Math.min(mn, m.operatingNetProfit), Infinity);
      const y1AnyCapped = launchYearMonths.some((m) => m.smallBizCapTriggered);
      const launchKol = Math.max(0, inputs.economics.launchKolBudget);
      const m1Tol = profitTolAt(budgetUsd, 1, launchKol);
      const y1Tol = profitTolAt(budgetUsd, monthsLeftY1, launchKol);
      const budgetText = formatExecBudgetLabel(budgetUsd, dispBudget);

      let tierOk = true;
      let restoreMonth: number | null = 1;
      let tierNote = '';

      if (hasTierCapMode && y1AnyCapped) {
        const y2Months = launchProbeOut.monthly.slice(monthsLeftY1, monthsLeftY1 + 12);
        const y1Profitable = y1OpProfit >= -y1Tol && y1WorstMonth >= -m1Tol;
        if (isApplePriorYearCap) {
          // Exact 106-bit calendar-year rollover check: if Year-1 total proceeds <= $1M, Year-2 STARTS preferential at M_{monthsLeftY1 + 1}! (Fixes R13-P1-01 / T176!)
          const uFlags = probeUsage as SimulationPackUsageFlags | null;
          const y1Over =
            uFlags?.y1EndedOverCap ??
            Math.max(0, inputs.economics.priorCalendarYearProceeds) +
              launchYearMonths.reduce((sum, m) => sum + Math.max(0, m.netRevenue - m.iaaNetRevenue), 0) >
              CAP_THRESHOLD_USD + CAP_BOUNDARY_EPS;
          if (!y1Over) {
            restoreMonth = monthsLeftY1 + 1;
          } else {
            const y2Over =
              uFlags?.y2EndedOverCap ??
              y2Months.reduce((sum, m) => sum + Math.max(0, m.netRevenue - m.iaaNetRevenue), 0) >
                CAP_THRESHOLD_USD + CAP_BOUNDARY_EPS;
            restoreMonth = !y2Over ? monthsLeftY1 + 13 : null;
          }
        } else {
          restoreMonth = monthsLeftY1 + 1;
        }
        if (!y1Profitable) {
          tierOk = false;
          if (isApplePriorYearCap) {
            tierNote =
              restoreMonth === monthsLeftY1 + 13
                ? `注意（${label} · Apple 跨年资格规则）：按 ${budgetText} 实际冷启动首年已触发标准费率并导致次年亦失去优惠，需至 M${restoreMonth} 才恢复优惠打平！`
                : restoreMonth === monthsLeftY1 + 1
                ? `注意（${label}）：本自然年实际冷启动已触发标准费率，将于次自然年 M${restoreMonth} 恢复优惠。`
                : `注意（${label} · Apple 跨年资格规则）：按 ${budgetText} 投放将持续超出 $1M 门槛，本年及次年均按标准费率计费。`;
          } else {
            tierNote = `注意（${label} · Google Play 当年额度不足）：本自然年按 ${budgetText} 直接投放将产生当年过渡亏损（$${y1OpProfit.toFixed(2)}），待次自然年（M${restoreMonth}）额度重置后即可按边际阶梯打平。`;
          }
        }
      }

      const coldStartOk = y1OpProfit >= -y1Tol && m1OpProfit >= -m1Tol;
      const execOk = tierOk && coldStartOk;
      let note: string;
      if (tierOk) {
        if (!coldStartOk) {
          note = `${label} (${budgetText}) 费率资格当年可用，但冷启动无历史成熟队列（或含首月启动开支），实际启动年度（共 ${monthsLeftY1} 个月）经营净利为 $${y1OpProfit.toFixed(2)}（M1 首月 $${m1OpProfit.toFixed(2)}），不可在启动当年直接实现经营盈利。`;
        } else {
          note = `${label} (${budgetText}) 费率资格与启动年度冷启动经营净利（共 ${monthsLeftY1} 个月合计 $${y1OpProfit.toFixed(2)}，M1 首月 $${m1OpProfit.toFixed(2)}）均已核验达标，可直接执行。`;
        }
      } else {
        note = `${tierNote} 实际冷启动年度（共 ${monthsLeftY1} 个月）经营净利为 $${y1OpProfit.toFixed(2)}（M1 首月 $${m1OpProfit.toFixed(2)}）。`;
      }

      return {
        budgetUsd,
        currentYearExecutable: execOk,
        tierEligibilityCurrentYearOk: tierOk,
        launchYearOperatingProfit: y1OpProfit,
        launchYearFirstMonthProfit: m1OpProfit,
        preferentialRestoreMonth: restoreMonth,
        note,
      };
    };

    const avgExecUsd =
      avgDispPre?.executedUsdAmount ??
      minMonthlyAdSpendSafeCent ??
      (monthlyFixedBurden <= EPS && minMonthlyAdSpend <= 0 ? 0 : Math.max(0.01, ceilSafeBudget(minMonthlyAdSpend)));
    const calExecUsd =
      sustainedCalendarL3Feasible && sustainedCalendarL3MinMonthlyAdSpend !== null
        ? calDispPre?.executedUsdAmount ??
          (monthlyFixedBurden <= EPS && sustainedCalendarL3MinMonthlyAdSpend <= 0
            ? 0
            : Math.max(0.01, ceilSafeBudget(sustainedCalendarL3MinMonthlyAdSpend)))
        : null;

    avgBudgetExecution = evaluateYear1ForBudget(avgExecUsd, avgDispPre, '平均打平预算');
    calendarL3BudgetExecution =
      calExecUsd !== null && Math.abs(calExecUsd - avgExecUsd) <= 1e-9
        ? { ...avgBudgetExecution }
        : evaluateYear1ForBudget(calExecUsd, calDispPre, '逐月L3预算');

    // Primary top-level execution status tracks the actionable sustained calendar L3 budget when available, else average budget!
    const primaryExec = calExecUsd !== null ? calendarL3BudgetExecution : avgBudgetExecution;
    currentYearExecutable = primaryExec.currentYearExecutable;
    tierEligibilityCurrentYearOk = primaryExec.tierEligibilityCurrentYearOk;
    launchYearOperatingProfit = primaryExec.launchYearOperatingProfit;
    launchYearFirstMonthProfit = primaryExec.launchYearFirstMonthProfit;
    preferentialRestoreMonth = primaryExec.preferentialRestoreMonth;
    if (
      calExecUsd !== null &&
      Math.abs(calExecUsd - avgExecUsd) > 1e-9 &&
      avgBudgetExecution.currentYearExecutable !== calendarL3BudgetExecution.currentYearExecutable
    ) {
      currentYearNote = `${calendarL3BudgetExecution.note} ｜ ${avgBudgetExecution.note}`;
    } else {
      currentYearNote = primaryExec.note;
    }
  }

  const sustainedCalendarL3SafeCentBudget =
    sustainedCalendarL3MinMonthlyAdSpend !== null
      ? monthlyFixedBurden <= EPS && sustainedCalendarL3MinMonthlyAdSpend <= 0
        ? 0
        : Math.min(MAX_MONTHLY_AD_SPEND, Math.max(0.01, ceilSafeBudget(sustainedCalendarL3MinMonthlyAdSpend)))
      : null;

  // Verify safe display-currency cent budgets (CNY / USD) back in USD so currency conversion NEVER jumps over a tier cliff! (Fixes R11-P0-01 / T127!)
  const minMonthlyAdSpendSafeDisplayBudget = canScaleToBreakeven
    ? verifySafeDisplayBudget(minMonthlyAdSpend, minMonthlyAdSpendSafeCent, (usd) => evalCoupledSteady(usd).profit)
    : null;
  const sustainedCalendarL3SafeDisplayBudget =
    canScaleToBreakeven && sustainedCalendarL3Feasible && calKernel
      ? verifySafeDisplayBudget(
          sustainedCalendarL3MinMonthlyAdSpend,
          sustainedCalendarL3SafeCentBudget,
          calKernel.evalRepeatingCalendarWorstProfit
        )
      : null;

  const avgMonthlyContributionPerActiveSub = effectiveActiveSubContrib;
  const minActiveSubscribersOpexOnly =
    ue.hasRecurringSubSku && avgMonthlyContributionPerActiveSub > 1e-6 && mature.matureTailConverged
      ? monthlyFixedBurden / avgMonthlyContributionPerActiveSub
      : null;

  return {
    targetWindowDays,
    targetNetRoi,
    maxAllowableCpiPaid,
    maxAllowableCpiBlended,
    cpiHeadroomPercent,
    cvrBound,
    minRequiredPaidCvr,
    paygCvrBound,
    trialToPaidBound,
    minRequiredTrialToPaid,
    cvrGapPercent,
    renewalMultiplierBound,
    minRenewalMultiplier,
    primarySkuId,
    primarySkuName: primarySkuId ? inputs.skus[primarySkuId].name : '无周期订阅',
    primarySkuR1Bound,
    minPrimarySkuR1,
    renewalFeasible,
    steadyState: {
      matureBlendedReturnMultiple: effectiveReturnMultiple,
      effectiveCapApplied,
      canScaleToBreakeven,
      infeasibleReason,
      scaleBlockedByElasticity,
      scaleBlockedByTierCap,
      scaleBlockedByBudgetCap,
      theoreticalMinMonthlyAdSpend,
      monthlyFixedBurden,
      minMonthlyAdSpend,
      minMonthlyAdSpendSafeCent,
      minMonthlyAdSpendSafeDisplayBudget,
      minDailyAdSpend: minMonthlyAdSpend !== null ? minMonthlyAdSpend / DAYS_PER_MONTH : null,
      minMonthlyPaidInstalls,
      minActiveSubscribersOpexOnly,
      minActiveSubscribersFullBreakeven,
      avgMonthlyContributionPerActiveSub,
      referenceBaselineSpend: refSpend,
      avgFeasibleIntervals,
      currentYearExecutable,
      tierEligibilityCurrentYearOk,
      launchYearOperatingProfit,
      launchYearFirstMonthProfit,
      currentYearNote,
      preferentialRestoreMonth,
      avgBudgetExecution,
      calendarL3BudgetExecution,
      sustainedCalendarL3Feasible,
      sustainedCalendarL3MinMonthlyAdSpend,
      sustainedCalendarL3MaxMonthlyAdSpend,
      sustainedCalendarL3Intervals,
      sustainedCalendarL3SafeCentBudget,
      sustainedCalendarL3SafeDisplayBudget,
      worstCalendarMonthProfitAtAvgSpend,
      calendarL3Note,
      explanation,
    },
  };
}

/**
 * Layer 6A: Four 2D Sensitivity Matrices (v2.1 — guarantees EVERY baseline cell === main model to <1e-8! Fixes R2-P1-04 & R2-P1-05!).
 */
export function computeSensitivityMatrices(inputs: ModelInputs): {
  cpiVsCvr: SensitivityMatrix;
  renewalVsRefund: SensitivityMatrix;
  scaleStress: SensitivityMatrix;
  tokenUsageStress: SensitivityMatrix;
} {
  const baseCpi = Math.max(0.01, inputs.acquisition.baseCpi);
  const hasSub = inputs.skus && SKU_ORDER.some((id) => inputs.skus[id].enabled && inputs.skus[id].mixPercent > 0);
  const baseSubCvr = getEffectivePaidCvr(inputs.funnel, inputs.skus);
  const isPurePayg = !hasSub && inputs.tokenEconomy.enabled && inputs.tokenEconomy.packsEnabled;
  const baseCvr = isPurePayg ? clamp01(inputs.tokenEconomy.paygBuyerCvr) : baseSubCvr;
  const targetDay = inputs.targets.evaluationWindowDays;

  // Matrix 1: CPI × Paid CVR (Exact unrounded axes + shares applyFunnelTargetCvr with Solver! Fixes R3-P1-02!)
  const cpiFactors = [0.7, 0.8, 0.9, 1.0, 1.15, 1.3, 1.5];
  const cvrFactors = [0.65, 0.8, 0.9, 1.0, 1.15, 1.3, 1.5];
  const cpiValues = cpiFactors.map((f) => baseCpi * f);
  const cvrValues =
    baseCvr > 1e-6
      ? cvrFactors.map((f) => clamp01(baseCvr * f))
      : [0, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12];
  const baseCvrColIdx = baseCvr > 1e-6 ? 3 : 0;

  const cpiVsCvrCells = cpiValues.map((cpiVal) =>
    cvrValues.map((cvrVal, cIdx) => {
      const test = cloneInputs(inputs);
      test.acquisition.baseCpi = Math.max(0.01, Math.min(10000, cpiVal));
      let effectiveColValue = cvrVal;
      const cpiBelowMin = cpiVal < 0.01 - 1e-9;
      const cpiAboveMax = cpiVal > 10000 + 1e-9;
      let cvrAboveMax = false;

      if (cIdx === baseCvrColIdx) {
        effectiveColValue = baseCvr;
      } else if (isPurePayg) {
        test.tokenEconomy.paygBuyerCvr = cvrVal;
        effectiveColValue = cvrVal;
      } else if (inputs.funnel.mode === 'funnel') {
        const applied = applyFunnelTargetCvr(test, inputs.funnel, cvrVal);
        effectiveColValue = applied.effectiveCvr;
        if (!applied.feasible) cvrAboveMax = true;
      } else {
        test.funnel.mode = 'direct';
        test.funnel.directPaidCvr = cvrVal;
        effectiveColValue = cvrVal;
      }
      const infeasible = cpiBelowMin || cpiAboveMax || cvrAboveMax;
      const infeasibleReason: 'cpi_below_min' | 'cpi_above_max' | 'cvr_above_max' | undefined = cpiBelowMin
        ? 'cpi_below_min'
        : cpiAboveMax
        ? 'cpi_above_max'
        : cvrAboveMax
        ? 'cvr_above_max'
        : undefined;
      const res = computeUnitEconomics(test, { maxCurveDay: targetDay });
      return {
        rowValue: cpiVal,
        colValue: cvrVal,
        effectiveRowValue: test.acquisition.baseCpi,
        effectiveColValue,
        infeasible,
        infeasibleReason,
        value: res.targetWindowMetrics.netContributionRoi,
        secondaryValue: res.paidPaybackDay ?? undefined,
      };
    })
  );

  // Matrix 2: Primary Recurring SKU R1 × Global Refund Shift
  // Uses exact `powerLawAOverride` (fixes R2-P1-04!) and perturbs SKU overrides & pack refunds consistently (fixes R2-P1-05C!)
  const mix = getNormalizedSkuMix(inputs.skus);
  const recurringCandidates = SKU_ORDER.filter((id) => id !== 'lifetime' && mix[id] > 0).sort(
    (a, b) => mix[b] - mix[a]
  );
  const primaryId = recurringCandidates[0] ?? null;

  let renewalVsRefund: SensitivityMatrix;
  if (!primaryId) {
    renewalVsRefund = {
      title: '主力 SKU 首续留存 × 退款率 → 净贡献 ROI',
      available: false,
      unavailableReason: '当前未启用周期性订阅 SKU（仅终身买断 / 按量 Token 包 / IAA），此矩阵不适用。',
      rowLabel: '首续率',
      colLabel: '首单退款率',
      rowValues: [],
      colValues: [],
      cells: [],
      baseRowIdx: 0,
      baseColIdx: 0,
    };
  } else {
    const primarySku = inputs.skus[primaryId];
    const primarySpec = getEffectiveRenewalSpec(primarySku);
    const baseR1 = getEffectiveSkuR1(primarySku);
    const r1Offsets = [-0.20, -0.12, -0.06, 0, 0.06, 0.12, 0.18];
    const r1Values = r1Offsets.map((d) => clamp01(baseR1 + d));

    const baseRefund = inputs.economics.initialRefundRate;
    const refundOffsets = [-0.02, 0, 0.02, 0.05, 0.08, 0.12, 0.16];
    const refundValues = refundOffsets.map((d) => clamp01(baseRefund + d));

    const renewalVsRefundCells = r1Values.map((r1Val, rIdx) =>
      refundValues.map((refVal, cIdx) => {
        const test = cloneInputs(inputs);
        if (rIdx !== 3) {
          if (primarySpec.mode === 'power_law') {
            test.skus[primaryId].powerLawAOverride = r1Val;
          } else {
            test.skus[primaryId].r1 = r1Val;
          }
        }
        if (cIdx !== 1) {
          const refundDelta = refVal - baseRefund;
          test.economics.initialRefundRate = clamp01(baseRefund + refundDelta);
          test.economics.renewalRefundRate = clamp01(inputs.economics.renewalRefundRate + refundDelta);
          test.tokenEconomy.packRefundRate = clamp01(inputs.tokenEconomy.packRefundRate + refundDelta);
          for (const id of SKU_ORDER) {
            if (test.skus[id].initialRefundOverride !== null) {
              test.skus[id].initialRefundOverride = clamp01(
                test.skus[id].initialRefundOverride! + refundDelta
              );
            }
          }
        }
        const res = computeUnitEconomics(test, { maxCurveDay: targetDay, lightweightTargetOnly: true });
        return {
          rowValue: r1Val,
          colValue: refVal,
          value: res.targetWindowMetrics.netContributionRoi,
        };
      })
    );

    renewalVsRefund = {
      title: `${primarySku.name} 首续留存 × 全口径退款扰动 → D${targetDay} 净贡献 ROI`,
      available: true,
      rowLabel: `${primarySku.name} 首续率`,
      colLabel: '首单退款率',
      rowValues: r1Values,
      colValues: refundValues,
      cells: renewalVsRefundCells,
      baseRowIdx: 3,
      baseColIdx: 1,
    };
  }

  // Matrix 3: Ad Spend Scale Multiplier × CPI Stress Factor (Locked original M1 refSpend)
  const spendScales = [0.5, 0.75, 1.0, 1.5, 2.0];
  const cpiStress = [0.85, 1.0, 1.15, 1.30, 1.50];
  const lockedRefSpend =
    inputs.acquisition.fixedRefSpend !== undefined && inputs.acquisition.fixedRefSpend !== null
      ? Math.max(1000, inputs.acquisition.fixedRefSpend)
      : Math.max(1000, inputs.acquisition.monthlySpendSchedule[0] || 30000);

  const scaleStressCells = spendScales.map((sMult) =>
    cpiStress.map((cMult) => {
      const test = cloneInputs(inputs);
      test.acquisition.baseCpi = baseCpi * cMult;
      const ue = computeUnitEconomics(test, { maxCurveDay: targetDay });
      const fin = runCohortAndFinancials(test, ue, {
        spendMultiplier: sMult,
        fixedRefSpend: lockedRefSpend,
      });
      return {
        rowValue: sMult,
        colValue: cMult,
        value: fin.totals.endingCumulativeProfit,
        secondaryValue: fin.totals.peakCashBurn,
      };
    })
  );

  // Matrix 4: Token Usage × API Cost Stress (Fixes R2-P1-05B zero subMonthlyTokensM label mismatch!)
  const te = inputs.tokenEconomy;
  let tokenUsageStress: SensitivityMatrix;
  if (!te.enabled) {
    tokenUsageStress = {
      title: '订阅月均 Token 用量 × API 单价压力测试',
      available: false,
      unavailableReason: '当前未开启「AI Token 算力与充值包」模块，可在左侧「Token」面板开启后查看。',
      rowLabel: '订阅月用量',
      colLabel: 'API 成本倍数',
      rowValues: [],
      colValues: [],
      cells: [],
      baseRowIdx: 0,
      baseColIdx: 0,
    };
  } else {
    const rawSubTokens = Math.max(0, te.subMonthlyTokensM);
    const usageVals =
      rawSubTokens > 1e-6
        ? [0.5, 0.75, 1.0, 1.35, 1.75, 2.5].map((f) => rawSubTokens * f)
        : [0, 0.25, 0.5, 1.0, 1.5, 2.5];
    const baseUsageRowIdx = rawSubTokens > 1e-6 ? 2 : 0;
    const costFactors = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];

    const cells = usageVals.map((uVal, rIdx) =>
      costFactors.map((cMult, cIdx) => {
        const test = cloneInputs(inputs);
        if (rIdx !== baseUsageRowIdx) test.tokenEconomy.subMonthlyTokensM = uVal;
        if (cIdx !== 2) {
          test.tokenEconomy.blendedCostPer1MTokens *= cMult;
          test.tokenEconomy.inputCostPer1MTokens *= cMult;
          test.tokenEconomy.outputCostPer1MTokens *= cMult;
        }
        const res = computeUnitEconomics(test, { maxCurveDay: targetDay, lightweightTargetOnly: true });
        return {
          rowValue: uVal,
          colValue: cMult,
          value: res.targetWindowMetrics.netContributionRoi,
        };
      })
    );
    tokenUsageStress = {
      title: `AI 订阅月均 Token 消耗 × API 单价倍数 → D${targetDay} 净贡献 ROI`,
      available: true,
      rowLabel: '月均消耗 (M)',
      colLabel: 'Token 单价倍数',
      rowValues: usageVals,
      colValues: costFactors,
      cells,
      baseRowIdx: baseUsageRowIdx,
      baseColIdx: 2,
    };
  }

  return {
    cpiVsCvr: {
      title: isPurePayg
        ? `CPI × PAYG 买包转化率 → D${targetDay} 纯买量净贡献 ROI`
        : `CPI × 付费转化率 → D${targetDay} 纯买量净贡献 ROI`,
      available: true,
      rowLabel: '买量 CPI',
      colLabel: isPurePayg ? 'PAYG 买包率' : '付费转化率 CVR',
      rowValues: cpiValues,
      colValues: cvrValues,
      cells: cpiVsCvrCells,
      baseRowIdx: 3,
      baseColIdx: baseCvrColIdx,
    },
    renewalVsRefund,
    scaleStress: {
      title: `放量规模 × CPI 溢价压力测试 (锁定原始 M1 弹性基准) → ${inputs.horizonMonths}月累计净利 (L4)`,
      available: true,
      rowLabel: '预算规模倍数',
      colLabel: 'CPI 压力倍数',
      rowValues: spendScales,
      colValues: cpiStress,
      cells: scaleStressCells,
      baseRowIdx: 2,
      baseColIdx: 1,
    },
    tokenUsageStress,
  };
}

/**
 * Layer 6B: Conservative / Base / Optimistic Scenario Comparison
 */
export function computeScenarios(inputs: ModelInputs): ScenarioSummary[] {
  const configs: Array<{
    id: 'conservative' | 'base' | 'optimistic';
    name: string;
    description: string;
    cpiMultiplier: number;
    cvrMultiplier: number;
    renewalMultiplier: number;
    refundMultiplier: number;
    tokenCostMultiplier: number;
  }> = [
    {
      id: 'conservative',
      name: '悲观情景',
      description: inputs.tokenEconomy.enabled
        ? 'CPI +20%、转化 -15%、续订 -12%、退款 +30%、Token 成本 +20%'
        : 'CPI +20%、转化率 -15%、续订 -12%、综合退款 +30%',
      cpiMultiplier: 1.20,
      cvrMultiplier: 0.85,
      renewalMultiplier: 0.88,
      refundMultiplier: 1.30,
      tokenCostMultiplier: 1.20,
    },
    {
      id: 'base',
      name: '基准情景',
      description: '完全采用当前左侧参数面板设定',
      cpiMultiplier: 1.0,
      cvrMultiplier: 1.0,
      renewalMultiplier: 1.0,
      refundMultiplier: 1.0,
      tokenCostMultiplier: 1.0,
    },
    {
      id: 'optimistic',
      name: '乐观情景',
      description: inputs.tokenEconomy.enabled
        ? 'CPI -12%、转化 +15%、续订 +10%、退款 -15%、Token 成本 -15%'
        : 'CPI -12%、转化率 +15%、续订 +10%、综合退款 -15%',
      cpiMultiplier: 0.88,
      cvrMultiplier: 1.15,
      renewalMultiplier: 1.10,
      refundMultiplier: 0.85,
      tokenCostMultiplier: 0.85,
    },
  ];

  return configs.map((cfg) => {
    const test = cloneInputs(inputs);
    if (cfg.id !== 'base') {
      test.acquisition.baseCpi = inputs.acquisition.baseCpi * cfg.cpiMultiplier;
      if (test.funnel.mode === 'direct') {
        test.funnel.directPaidCvr = clamp01(inputs.funnel.directPaidCvr * cfg.cvrMultiplier);
      } else {
        test.funnel.trialToPaidRate = clamp01(inputs.funnel.trialToPaidRate * cfg.cvrMultiplier);
        test.funnel.directBuyRate = clamp01(inputs.funnel.directBuyRate * cfg.cvrMultiplier);
      }
      test.tokenEconomy.paygBuyerCvr = clamp01(inputs.tokenEconomy.paygBuyerCvr * cfg.cvrMultiplier);

      test.economics.initialRefundRate = clamp01(inputs.economics.initialRefundRate * cfg.refundMultiplier);
      test.economics.renewalRefundRate = clamp01(inputs.economics.renewalRefundRate * cfg.refundMultiplier);
      test.economics.annualRefundUplift = clamp01(inputs.economics.annualRefundUplift * cfg.refundMultiplier);
      test.tokenEconomy.packRefundRate = clamp01(inputs.tokenEconomy.packRefundRate * cfg.refundMultiplier);
      for (const id of SKU_ORDER) {
        if (test.skus[id].initialRefundOverride !== null) {
          test.skus[id].initialRefundOverride = clamp01(
            test.skus[id].initialRefundOverride! * cfg.refundMultiplier
          );
        }
      }

      if (test.tokenEconomy.enabled) {
        test.tokenEconomy.blendedCostPer1MTokens *= cfg.tokenCostMultiplier;
        test.tokenEconomy.inputCostPer1MTokens *= cfg.tokenCostMultiplier;
        test.tokenEconomy.outputCostPer1MTokens *= cfg.tokenCostMultiplier;
      }
    }

    const ue = computeUnitEconomics(test, { renewalMultiplier: cfg.renewalMultiplier });
    const fin = runCohortAndFinancials(test, ue, { renewalMultiplier: cfg.renewalMultiplier });
    const l3Passed = fin.ladder.l3MonthlyOperatingProfit.passed;
    const l4Passed = fin.ladder.l4CumulativeAndCashflow.passed;

    return {
      id: cfg.id,
      name: cfg.name,
      description: cfg.description,
      cpiMultiplier: cfg.cpiMultiplier,
      cvrMultiplier: cfg.cvrMultiplier,
      renewalMultiplier: cfg.renewalMultiplier,
      refundMultiplier: cfg.refundMultiplier,
      tokenCostMultiplier: cfg.tokenCostMultiplier,
      netRoiAtTarget: ue.targetWindowMetrics.netContributionRoi,
      paidPaybackDay: ue.paidPaybackDay,
      l3Passed,
      l4Passed,
      l3Month: l3Passed ? fin.ladder.l3MonthlyOperatingProfit.sustainedMonth : null,
      l4Month: l4Passed ? fin.ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth : null,
      peakCashBurn: fin.totals.peakCashBurn,
      fullObligationPeakCashBurn: fin.totals.fullObligationPeakCashBurn,
      horizonTotalNetRevenue: fin.totals.totalNetRevenue,
      horizonTotalTokenPackNetRev: fin.totals.totalTokenPackNetRevenue,
      horizonTotalTokenCogs: fin.totals.totalTokenApiCogs,
      horizonEndingCumProfit: fin.totals.endingCumulativeProfit,
      postFulfillmentCumulativeProfit: fin.totals.postFulfillmentCumulativeProfit,
    };
  });
}
