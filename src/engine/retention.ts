import { PowerLawFit, RenewalAnchor, SkuConfig } from './types';

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

/**
 * Fits a power-law retention curve S(k) = a * k^b using log-log OLS regression,
 * then recomputes HONEST UNCLAMPED R^2 strictly against the FINAL clamped curve predictions (fixes R2-P1-03!).
 * Note: R^2 CAN BE NEGATIVE (e.g. -1.0) if anchors increase over time and violate monotonic survival!
 */
export function fitPowerLaw(anchors: RenewalAnchor[]): PowerLawFit {
  const byCycle = new Map<number, number[]>();
  for (const pt of anchors) {
    if (
      pt &&
      Number.isFinite(pt.cycle) &&
      pt.cycle >= 1 &&
      Number.isFinite(pt.retention) &&
      pt.retention > 0 &&
      pt.retention <= 1
    ) {
      const c = Math.round(pt.cycle);
      const list = byCycle.get(c) ?? [];
      list.push(pt.retention);
      byCycle.set(c, list);
    }
  }

  const valid = Array.from(byCycle.entries())
    .map(([cycle, vals]) => ({
      cycle,
      retention: vals.reduce((s, v) => s + v, 0) / vals.length,
    }))
    .sort((x, y) => x.cycle - y.cycle);

  if (valid.length === 0) {
    return { a: 0.5, b: -0.4, rSquared: null };
  }
  if (valid.length === 1) {
    const p = valid[0];
    if (p.cycle === 1) {
      return { a: clamp01(p.retention), b: -0.35, rSquared: null };
    }
    const b = Math.min(0, Math.log(p.retention) / Math.log(p.cycle));
    return { a: 1, b, rSquared: null };
  }

  const n = valid.length;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;

  for (const pt of valid) {
    const x = Math.log(pt.cycle);
    const y = Math.log(pt.retention);
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  }

  const meanX = sumX / n;
  const meanY = sumY / n;
  const denom = sumXX - n * meanX * meanX;

  let rawA: number;
  let rawB: number;
  if (Math.abs(denom) < 1e-12) {
    rawA = Math.exp(meanY);
    rawB = 0;
  } else {
    rawB = (sumXY - n * meanX * meanY) / denom;
    rawA = Math.exp(meanY - rawB * meanX);
  }

  const a = Math.max(1e-6, Math.min(1, rawA));
  const b = Math.min(0, rawB);

  // Honest unclamped R^2 in linear survival space (negative R^2 truthfully reveals poor monotonic fit!)
  const meanRet = valid.reduce((s, p) => s + p.retention, 0) / n;
  let ssTot = 0;
  let ssRes = 0;
  for (const pt of valid) {
    const pred = clamp01(a * Math.pow(pt.cycle, b));
    ssRes += (pt.retention - pred) ** 2;
    ssTot += (pt.retention - meanRet) ** 2;
  }

  const rSquared = ssTot < 1e-12 ? null : 1 - ssRes / ssTot;
  return { a, b, rSquared };
}

export type EffectiveRenewalSpec =
  | { mode: 'power_law'; a: number; b: number; rSquared: number | null }
  | { mode: 'cliff_decay'; r1: number; decayRate: number };

/**
 * Single Canonical Renewal Specification (fixes R3-P1-03!):
 * If `renewalModel === 'power_law'` but NO valid anchors exist, ALL layers (getEffectiveSkuR1,
 * billing events, Solver, Sensitivity Matrix) fall back identically to `cliff_decay` (sku.r1 / sku.decayRate).
 */
export function getEffectiveRenewalSpec(sku: SkuConfig): EffectiveRenewalSpec {
  if (sku.id === 'lifetime' || sku.periodDays <= 0) {
    return { mode: 'cliff_decay', r1: 0, decayRate: 0 };
  }
  if (sku.renewalModel === 'power_law') {
    const validAnchors = (sku.anchors ?? []).filter(
      (pt) =>
        pt &&
        Number.isFinite(pt.cycle) &&
        pt.cycle >= 1 &&
        Number.isFinite(pt.retention) &&
        pt.retention > 0 &&
        pt.retention <= 1
    );
    if (validAnchors.length >= 1) {
      const fit = fitPowerLaw(validAnchors);
      const effA =
        sku.powerLawAOverride !== null && sku.powerLawAOverride !== undefined
          ? clamp01(sku.powerLawAOverride)
          : fit.a;
      return { mode: 'power_law', a: effA, b: fit.b, rSquared: fit.rSquared };
    }
  }
  return {
    mode: 'cliff_decay',
    r1: clamp01(sku.r1),
    decayRate: Math.min(0.995, clamp01(sku.decayRate)),
  };
}

/**
 * Returns effective first-renewal probability S_base(1) for a SKU (consistent across all layers!).
 */
export function getEffectiveSkuR1(sku: SkuConfig): number {
  if (sku.id === 'lifetime' || sku.periodDays <= 0) return 0;
  const spec = getEffectiveRenewalSpec(sku);
  return spec.mode === 'power_law' ? spec.a : spec.r1;
}

/**
 * Returns baseline unscaled raw survival series S_base(0..maxCycles) strictly monotonic non-increasing.
 */
export function buildBaseRetentionSeries(sku: SkuConfig, maxCycles: number): number[] {
  const series: number[] = [1];
  if (sku.id === 'lifetime' || sku.periodDays <= 0 || maxCycles <= 0) {
    return series;
  }

  const spec = getEffectiveRenewalSpec(sku);

  for (let k = 1; k <= maxCycles; k++) {
    let raw: number;
    if (spec.mode === 'power_law') {
      raw = clamp01(spec.a * Math.pow(k, spec.b));
    } else {
      raw = spec.r1 * Math.pow(spec.decayRate, k - 1);
    }
    series.push(Math.min(series[k - 1], raw));
  }
  return series;
}

/**
 * Builds cumulative conditional survival S_cond(k) = prod_{j=1..k} clamp01(stepBase_j * renewalMultiplier).
 */
export function buildRetentionSeries(
  sku: SkuConfig,
  maxCycles: number,
  renewalMultiplier = 1
): number[] {
  const base = buildBaseRetentionSeries(sku, maxCycles);
  if (Math.abs(renewalMultiplier - 1) < 1e-12 || base.length <= 1) {
    return base;
  }
  const mult = Math.max(0, renewalMultiplier);
  const out: number[] = [1];

  for (let k = 1; k < base.length; k++) {
    const prevBase = base[k - 1];
    const stepBase = prevBase > 0 ? base[k] / prevBase : 0;
    const scaledStep = clamp01(stepBase * mult);
    out.push(out[k - 1] * scaledStep);
  }
  return out;
}

export function buildStepRetentionSeries(
  sku: SkuConfig,
  maxCycles: number,
  renewalMultiplier = 1
): number[] {
  const series = buildRetentionSeries(sku, maxCycles, renewalMultiplier);
  const steps: number[] = [1];
  for (let k = 1; k < series.length; k++) {
    steps.push(series[k - 1] > 0 ? clamp01(series[k] / series[k - 1]) : 0);
  }
  return steps;
}
