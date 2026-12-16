import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(path.join(projectRoot, 'package.json'));
const esbuild = require('esbuild');
const XLSX = require('xlsx');

const builtEngine = esbuild.buildSync({
  entryPoints: [path.join(projectRoot, 'src/engine/index.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
});

const engMod = { exports: {} };
new Function('require', 'module', 'exports', builtEngine.outputFiles[0].text)(require, engMod, engMod.exports);
const engine = engMod.exports;

const {
  PRESETS,
  cloneInputs,
  runModel,
  computeUnitEconomics,
  computeSensitivityMatrices,
  sanitizeInputs,
  SKU_ORDER,
} = engine;

// Deterministic PRNG
let seed = 20261215;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000;
}
function pick(arr) {
  return arr[Math.floor(rand() * arr.length)];
}

const failures = [];
// Keep stdout machine-readable. A long randomized sweep should report progress on stderr.
const started = performance.now();
let lastCheckpoint = started;
function checkpoint(section) {
  const now = performance.now();
  if (process.env.AUDIT_QUIET !== '1') {
    console.error(`[${((now-started)/1000).toFixed(1)}s, +${((now-lastCheckpoint)/1000).toFixed(1)}s] ${section} | failures: ${failures.length}`);
  }
  lastCheckpoint = now;
}

// =========================================================================
// GATE 1: 500 Targeted Cross-Cap vs Uncrossed Full-Fulfillment Deferred Zeroing
checkpoint('GATE 1');
// =========================================================================
let crossCapChecked = 0;
let maxDeferredAfterFulfill = 0;
for (let i = 0; i < 500; i++) {
  if (i && i % 50 === 0) checkpoint(`${i}/500`);
  const cross = i >= 250;
  const inp = cloneInputs(PRESETS[1].inputs);
  inp.horizonMonths = 12;
  inp.acquisition.baseCpi = 1;
  inp.acquisition.scaleCpiElasticity = 0;
  inp.acquisition.organicShareStart = 0;
  inp.acquisition.organicShareEnd = 0;
  inp.acquisition.monthlySpendSchedule = new Array(24).fill(0);
  inp.acquisition.monthlySpendSchedule[0] = cross ? Math.round(15000 + rand() * 35000) : Math.round(500 + rand() * 4000);
  for (const id of SKU_ORDER) {
    inp.skus[id].enabled = false;
    inp.skus[id].mixPercent = 0;
  }
  inp.economics.commissionMode = pick(['apple_small_biz', 'apple_cn', 'google_play']);
  inp.economics.enableSmallBizCap = true;
  inp.economics.appleCnPreferentialEligible = true;
  inp.economics.priorYearQualifiedSmallBiz = true;
  inp.economics.priorCalendarYearProceeds = cross ? Math.round(rand() * 500000) : 0;
  inp.economics.taxMode = pick(['tax_inclusive', 'tax_exclusive', 'effective_deduction']);
  inp.economics.taxRate = Number((rand() * 0.2).toFixed(3));
  inp.tokenEconomy.enabled = true;
  inp.tokenEconomy.packsEnabled = true;
  inp.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 2 }];
  inp.tokenEconomy.packRecognitionDays = Math.round(2 + rand() * 88); // 2..90 days -> 100% fulfilled by M12!
  inp.tokenEconomy.packRefundRate = Number((rand() * 0.2).toFixed(3));
  inp.tokenEconomy.paygBuyerCvr = 1.0;
  inp.tokenEconomy.paygInitialPacks = 1.0;
  inp.tokenEconomy.paygMonthlyRepeatRate = 0;

  const out = runModel(inp);
  const defErr = Math.abs(out.totals.endingDeferredRevenue);
  maxDeferredAfterFulfill = Math.max(maxDeferredAfterFulfill, defErr);
  if (defErr > 1e-6) {
    failures.push({ gate: 'GATE1_DEFERRED_ZERO', trial: i, cross, defErr });
  }
  crossCapChecked++;
}

// =========================================================================
// GATE 2: Token Safety Redline Exact Round-Trip across 100 random AI configs
checkpoint('GATE 2');
// =========================================================================
let maxPureRedlineErr = 0;
let maxBlendedRedlineErr = 0;
for (let i = 0; i < 100; i++) {
  const ai = cloneInputs(PRESETS[1].inputs);
  ai.tokenEconomy.blendedCostPer1MTokens = 0.5 + rand() * 5;
  ai.tokenEconomy.inputCostPer1MTokens = 0.3 + rand() * 3;
  ai.tokenEconomy.outputCostPer1MTokens = 1 + rand() * 12;
  ai.tokenEconomy.subTopUpMonthlyBuyRate = rand() * 0.5;
  ai.economics.initialRefundRate = rand() * 0.2;
  ai.economics.renewalRefundRate = rand() * 0.2;
  ai.economics.refundServiceUsageRatio = rand();
  ai.economics.paidSubMonthlyCogs = rand() * 2;
  ai.secondary.consumableMonthlyArppu = rand() < 0.4 ? rand() * 3 : 0;

  const ue = computeUnitEconomics(ai);
  const pureM = ue.tokenSummary.maxSafeSubMonthlyTokensPureM;
  const blendM = ue.tokenSummary.maxSafeSubMonthlyTokensBlendedM;
  if (ue.tokenSummary.safetyStatus === 'finite' && pureM !== null && pureM > 0 && blendM !== null && blendM > 0) {
    const tPure = cloneInputs(ai);
    tPure.tokenEconomy.subTopUpMonthlyBuyRate = 0;
    tPure.secondary.consumableMonthlyArppu = 0;
    tPure.tokenEconomy.subMonthlyTokensM = pureM;
    const errP = Math.abs(computeUnitEconomics(tPure).matureMetrics.contributionLtvPerPaid);
    maxPureRedlineErr = Math.max(maxPureRedlineErr, errP);
    if (errP > 1e-5) failures.push({ gate: 'GATE2_PURE_REDLINE', trial: i, errP });

    const tBlend = cloneInputs(ai);
    tBlend.tokenEconomy.subMonthlyTokensM = blendM;
    const errB = Math.abs(computeUnitEconomics(tBlend).matureMetrics.contributionLtvPerPaid);
    maxBlendedRedlineErr = Math.max(maxBlendedRedlineErr, errB);
    if (errB > 1e-5) failures.push({ gate: 'GATE2_BLENDED_REDLINE', trial: i, errB });
  }
}

// =========================================================================
// GATES 3–7: 500 Randomized Full-Model Business & Solver Invariant Trials
checkpoint('GATES 3–7');
// =========================================================================
let maxGrossErr = 0;
let maxChannelErr = 0;
let maxCashIdErr = 0;
let maxCpiRtErr = 0;
let maxCvrRtErr = 0;
let maxPaygRtErr = 0;
let solverIntervalsChecked = 0;

for (let i = 0; i < 500; i++) {
  if (i && i % 50 === 0) checkpoint(`${i}/500`);
  const base = cloneInputs(pick(PRESETS).inputs);
  base.horizonMonths = pick([12, 18, 24]);
  base.acquisition.baseCpi = Number((0.4 + rand() * 8).toFixed(2));
  base.acquisition.scaleCpiElasticity = rand() < 0.5 ? 0 : Number((rand() * 0.25).toFixed(2));
  base.acquisition.organicShareStart = Number((rand() * 0.4).toFixed(2));
  base.acquisition.organicShareEnd = Number(Math.min(0.85, base.acquisition.organicShareStart + rand() * 0.4).toFixed(2));
  base.acquisition.organicQualityMultiplier = Number((0.5 + rand() * 2.5).toFixed(2)); // Tests up to 3.0x!

  const m1Spend = rand() < 0.05 ? 0 : Math.round(5000 + rand() * 60000);
  const peakSpend = m1Spend === 0 ? 0 : Math.round(m1Spend * (1 + rand() * 4));
  base.acquisition.monthlySpendSchedule = engine.buildSpendSchedule(m1Spend / 30.4167, peakSpend / 30.4167, 1 + Math.floor(rand() * 8), 24);

  base.funnel.mode = pick(['direct', 'funnel']);
  base.funnel.directPaidCvr = rand() < 0.05 ? 0 : Number((0.01 + rand() * 0.35).toFixed(3));
  base.funnel.directModeTrialStartRate = Number((base.funnel.directPaidCvr + rand() * 0.3).toFixed(3));
  base.funnel.paywallViewRate = Number((0.4 + rand() * 0.6).toFixed(2));
  base.funnel.trialStartRate = Number((rand() * 0.6).toFixed(2));
  base.funnel.trialToPaidRate = Number((0.1 + rand() * 0.85).toFixed(2));
  base.funnel.directBuyRate = Number((rand() * 0.35).toFixed(3));
  base.funnel.trialDays = pick([0, 3, 7, 14]);
  base.funnel.scaleCvrDilution = rand() < 0.5 ? 0 : Number((rand() * 0.2).toFixed(2));

  const disableAll = rand() < 0.1;
  for (const id of SKU_ORDER) {
    base.skus[id].enabled = !disableAll && rand() < 0.55;
    base.skus[id].mixPercent = base.skus[id].enabled ? Math.round(10 + rand() * 90) : 0;
    base.skus[id].renewalModel = pick(['cliff_decay', 'power_law']);
    base.skus[id].r1 = Number((0.1 + rand() * 0.75).toFixed(2));
    base.skus[id].decayRate = Number((0.5 + rand() * 0.44).toFixed(2));
  }

  base.tokenEconomy.enabled = rand() < 0.65;
  base.tokenEconomy.packsEnabled = rand() < 0.8;
  base.tokenEconomy.subMonthlyTokensM = rand() < 0.1 ? 0 : Number((rand() * 4).toFixed(2));
  base.tokenEconomy.paygBuyerCvr = Number((rand() * 0.3).toFixed(3));
  base.tokenEconomy.packsPerTransaction = pick([1, 2, 5]);
  base.tokenEconomy.paygAdExposureRatio = pick([0, 0.5, 1]);

  base.economics.taxMode = pick(['tax_inclusive', 'tax_exclusive', 'effective_deduction']);
  base.economics.taxRate = Number((rand() * 0.22).toFixed(3));
  base.economics.initialRefundRate = Number((rand() * 0.25).toFixed(3));
  base.economics.renewalRefundRate = Number((rand() * 0.25).toFixed(3));
  base.economics.refundRevokesSubscriptionRate = pick([0, 0.5, 1.0]);
  base.economics.refundServiceUsageRatio = Number(rand().toFixed(2));
  base.economics.commissionMode = pick(['apple_standard', 'apple_small_biz', 'apple_cn', 'google_play', 'web2app', 'custom']);
  base.economics.priorYearQualifiedSmallBiz = rand() < 0.85;
  base.economics.priorCalendarYearProceeds = rand() < 0.3 ? Math.round(rand() * 1200000) : 0;
  base.economics.storePayoutLagDays = pick([0, 7, 15, 35, 60]);
  base.economics.adPaymentLagDays = pick([0, 15, 30]);
  base.targets.evaluationWindowDays = pick([30, 60, 90, 180, 365]);
  base.targets.targetNetRoi = Number((0.9 + rand() * 0.8).toFixed(2));

  const out = runModel(base);
  const t = out.totals;

  // Gate 3: User count conservation (distinctFirstTimeBuyers <= totalInstalls!)
  for (const m of out.monthly) {
    if (m.totalNewSubscribers > m.totalInstalls + 1e-6) {
      failures.push({ gate: 'GATE3_BUYERS_EXCEED_INSTALLS', trial: i, month: m.month, subs: m.totalNewSubscribers, inst: m.totalInstalls });
    }
  }
  if (out.unitEconomics.totalPayingInstallCvr > 1 + 1e-9) {
    failures.push({ gate: 'GATE3_UE_TOTAL_CVR_GT_1', trial: i, cvr: out.unitEconomics.totalPayingInstallCvr });
  }

  // Gate 5: Full runoff peak burn dominance
  if (t.peakCashBurn + 1e-6 < t.horizonPeakCashBurn || t.fullObligationPeakCashBurn + 1e-6 < t.peakCashBurn) {
    failures.push({ gate: 'GATE5_PEAK_BURN_ORDER', trial: i, h: t.horizonPeakCashBurn, r: t.peakCashBurn, o: t.fullObligationPeakCashBurn });
  }

  // Gate 6: Strict L4 & Mature Contribution integrity
  if (out.ladder.l4CumulativeAndCashflow.passed) {
    if (!out.ladder.hasBusinessActivity || out.unitEconomics.matureMetrics.matureBlendedRoi < 1 - 1e-5 || t.postFulfillmentCumulativeProfit < -1e-4) {
      failures.push({ gate: 'GATE6_L4_INTEGRITY', trial: i, matureRoi: out.unitEconomics.matureMetrics.matureBlendedRoi, postFulfill: t.postFulfillmentCumulativeProfit });
    }
  }

  // Gate 7: Accounting conservations
  const gErr = Math.abs(t.totalGrossBookings - (t.totalRefunds + t.totalTax + t.totalCommission + t.totalNetRevenue));
  const cErr = Math.abs(t.totalNetRevenue - (t.paidNetRevenueTotal + t.organicNetRevenueTotal));
  const cashErr = Math.abs(t.endingCashBalance - (t.endingCumulativeProfit - t.endingAR + t.endingAP));
  maxGrossErr = Math.max(maxGrossErr, gErr);
  maxChannelErr = Math.max(maxChannelErr, cErr);
  maxCashIdErr = Math.max(maxCashIdErr, cashErr);
  if (gErr > 1e-3 || cErr > 1e-3 || cashErr > 1e-2) {
    failures.push({ gate: 'GATE7_CONSERVATION', trial: i, gErr, cErr, cashErr });
  }

  // Gate 4: Solver boundary round-trip, interior & gap/exterior sampling (fixes R3-P1-06!)
  if (out.reverseSeek.maxAllowableCpiPaid !== null && out.reverseSeek.maxAllowableCpiPaid > 0.02) {
    const tc = cloneInputs(base);
    tc.acquisition.baseCpi = out.reverseSeek.maxAllowableCpiPaid;
    const err = Math.abs(computeUnitEconomics(tc, { lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi - base.targets.targetNetRoi);
    maxCpiRtErr = Math.max(maxCpiRtErr, err);
    if (err > 1e-4) failures.push({ gate: 'GATE4_CPI_RT', trial: i, err });
  }

  const pb = out.reverseSeek.paygCvrBound;
  if (pb.intervals.length > 0) {
    for (let k = 0; k < pb.intervals.length; k++) {
      const [a, b] = pb.intervals[k];
      const mid = (a + b) / 2;
      const tm = cloneInputs(base);
      tm.tokenEconomy.paygBuyerCvr = mid;
      const midRoi = computeUnitEconomics(tm, { lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi;
      if (midRoi < base.targets.targetNetRoi - 1e-4) {
        failures.push({ gate: 'GATE4_PAYG_INTERIOR', trial: i, k, mid, midRoi, target: base.targets.targetNetRoi });
      }
      if (a > 1e-4) {
        const te = cloneInputs(base);
        te.tokenEconomy.paygBuyerCvr = a;
        const err = Math.abs(computeUnitEconomics(te, { lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi - base.targets.targetNetRoi);
        maxPaygRtErr = Math.max(maxPaygRtErr, err);
        if (err > 1e-3) failures.push({ gate: 'GATE4_PAYG_EDGE_LO', trial: i, err });
      }
      if (b < 1 - 1e-4) {
        const te = cloneInputs(base);
        te.tokenEconomy.paygBuyerCvr = b;
        const err = Math.abs(computeUnitEconomics(te, { lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi - base.targets.targetNetRoi);
        maxPaygRtErr = Math.max(maxPaygRtErr, err);
        if (err > 1e-3) failures.push({ gate: 'GATE4_PAYG_EDGE_HI', trial: i, err });
      }
      // Verify gap between disjoint intervals is genuinely infeasible!
      if (k + 1 < pb.intervals.length) {
        const gapMid = (b + pb.intervals[k + 1][0]) / 2;
        const tg = cloneInputs(base);
        tg.tokenEconomy.paygBuyerCvr = gapMid;
        const gapRoi = computeUnitEconomics(tg, { lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi;
        if (gapRoi >= base.targets.targetNetRoi + 1e-4) {
          failures.push({ gate: 'GATE4_PAYG_GAP_FALSE_SPLIT', trial: i, gapMid, gapRoi });
        }
      }
      solverIntervalsChecked++;
    }
  }

  // Also verify Sub CVR & Renewal Multiplier intervals (fixes R4-P1-06!)
  const cb = out.reverseSeek.cvrBound;
  if (cb.intervals.length > 0 && base.funnel.mode === 'direct') {
    const [a, b] = cb.intervals[0];
    const mid = (a + b) / 2;
    const tc2 = cloneInputs(base);
    tc2.funnel.directPaidCvr = mid;
    const midRoi = computeUnitEconomics(tc2, { lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi;
    if (midRoi < base.targets.targetNetRoi - 1e-4) {
      failures.push({ gate: 'GATE4_SUBCVR_INTERIOR', trial: i, mid, midRoi, target: base.targets.targetNetRoi });
    }
    solverIntervalsChecked++;
  }
  const rb = out.reverseSeek.renewalMultiplierBound;
  if (rb.intervals.length > 0) {
    const [a, b] = rb.intervals[0];
    const mid = (a + b) / 2;
    const midRoi = computeUnitEconomics(base, { renewalMultiplier: mid, lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi;
    if (midRoi < base.targets.targetNetRoi - 1e-4) {
      failures.push({ gate: 'GATE4_RENMULT_INTERIOR', trial: i, mid, midRoi, target: base.targets.targetNetRoi });
    }
    solverIntervalsChecked++;
  }

  if (i % 50 === 0) {
    const mats = computeSensitivityMatrices(base);
    const bRoi = out.unitEconomics.targetWindowMetrics.netContributionRoi;
    const e1 = Math.abs(mats.cpiVsCvr.cells[mats.cpiVsCvr.baseRowIdx][mats.cpiVsCvr.baseColIdx].value - bRoi);
    if (e1 > 1e-5) failures.push({ gate: 'GATE4_SENS_CPI', trial: i, err: e1 });
    if (mats.renewalVsRefund.available) {
      const e2 = Math.abs(mats.renewalVsRefund.cells[mats.renewalVsRefund.baseRowIdx][mats.renewalVsRefund.baseColIdx].value - bRoi);
      if (e2 > 1e-5) failures.push({ gate: 'GATE4_SENS_REN', trial: i, err: e2 });
    }
    if (mats.tokenUsageStress.available) {
      const e3 = Math.abs(mats.tokenUsageStress.cells[mats.tokenUsageStress.baseRowIdx][mats.tokenUsageStress.baseColIdx].value - bRoi);
      if (e3 > 1e-5) failures.push({ gate: 'GATE4_SENS_TOK', trial: i, err: e3 });
    }
  }
}

// =========================================================================
// GATE 8: Excel 7-Sheet Base64 + SHA-256 Lossless Round-Trip (Presets + Non-Preset `_x000A_` + Anchor 2000!)
checkpoint('GATE 8');
// =========================================================================
const builtExcel = esbuild.buildSync({
  entryPoints: [path.join(projectRoot, 'src/utils/excelExport.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  external: ['xlsx'],
  write: false,
});

const exMod = { exports: {} };
new Function('require', 'module', 'exports', builtExcel.outputFiles[0].text)(require, exMod, exMod.exports);

const specialModified = cloneInputs(PRESETS[1].inputs);
specialModified.projectName = 'Audit_x000A_Special_中文';
specialModified.displayCurrency = 'CNY';
specialModified.skus.weekly.renewalModel = 'power_law';
specialModified.skus.weekly.anchors = [
  { cycle: 1, retention: 0.55 },
  { cycle: 2000, retention: 0.02 },
];
specialModified.skus.weekly.powerLawAOverride = 0.61;
specialModified.economics.lifetimeActiveMonths = 3.49;
specialModified.tokenEconomy.packRecognitionDays = 45;
specialModified.tokenEconomy.packsPerTransaction = 3;

const excelCases = [
  ...PRESETS.map((p) => ({ id: p.id, inputs: p.inputs })),
  { id: 'special_x000A_modified', inputs: specialModified },
];

let excelRoundTripMaxErr = 0;
for (const tc of excelCases) {
  const origOut = runModel(tc.inputs);
  const wb = exMod.exports.buildModelWorkbook(tc.inputs, origOut);
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const parsedWb = XLSX.read(buf, { type: 'buffer' });
  if (parsedWb.SheetNames.length !== 7) {
    failures.push({ gate: 'GATE8_EXCEL_SHEETS', case: tc.id, count: parsedWb.SheetNames.length });
    continue;
  }
  const decoded = exMod.exports.parseInputsFromExcelWorkbook(parsedWb);
  if (!decoded.ok || !decoded.checksumVerified || !decoded.inputs) {
    failures.push({ gate: 'GATE8_EXCEL_SHA256', case: tc.id, errors: decoded.errors });
    continue;
  }
  const recomputed = runModel(decoded.inputs);
  const diff =
    Math.abs(recomputed.totals.totalNetRevenue - origOut.totals.totalNetRevenue) +
    Math.abs(recomputed.totals.endingCumulativeProfit - origOut.totals.endingCumulativeProfit) +
    Math.abs(recomputed.totals.fullObligationPeakCashBurn - origOut.totals.fullObligationPeakCashBurn);
  excelRoundTripMaxErr = Math.max(excelRoundTripMaxErr, diff);
  if (diff > 1e-6 || JSON.stringify(recomputed.totals) !== JSON.stringify(origOut.totals)) {
    failures.push({ gate: 'GATE8_EXCEL_DEEP_DIFF', case: tc.id, diff });
  }
}

// =========================================================================
// GATE 9: Independent Analytical Reference Verification (Geometric, Observed-Gross Crossover & Hurwitz Zeta!)
checkpoint('GATE 9');
// =========================================================================
let gate9MaxIndependentErr = 0;
for (let i = 0; i < 60; i++) {
  const base = cloneInputs(PRESETS[0].inputs);
  base.horizonMonths = 12;
  base.acquisition.baseCpi = 1;
  base.acquisition.organicShareStart = 0;
  base.acquisition.organicShareEnd = 0;
  base.funnel.mode = 'direct';
  base.funnel.directPaidCvr = 1;
  base.funnel.trialDays = pick([0, 7, 14]);
  base.funnel.directModeTrialStartRate = 1;
  for (const id of SKU_ORDER) {
    base.skus[id].enabled = false;
    base.skus[id].mixPercent = 0;
    base.skus[id].initialRefundOverride = null;
  }
  base.tokenEconomy.enabled = true;
  base.tokenEconomy.costInputMode = 'blended';
  base.tokenEconomy.blendedCostPer1MTokens = 1;
  base.tokenEconomy.freeInstallGrantTokensK = 0;
  base.tokenEconomy.trialExtraTokensK = 0;
  base.tokenEconomy.subMonthlyTokensM = Number((1 + rand() * 5).toFixed(2));
  base.tokenEconomy.packsEnabled = false;
  base.secondary.consumableMonthlyArppu = 0;
  base.secondary.freeUserIaaMonthlyArpu = 0;
  base.economics.taxRate = 0;
  base.economics.initialRefundRate = 0;
  base.economics.renewalRefundRate = Number((rand() * 0.2).toFixed(2));
  base.economics.annualRefundUplift = 0;
  base.economics.refundRevokesSubscriptionRate = 1;
  base.economics.refundServiceUsageRatio = 1;
  base.economics.commissionMode = 'custom';
  base.economics.customCommissionRate = 0;
  base.economics.freeUserCogsPerInstall = 0;
  base.economics.paidSubMonthlyCogs = 0;
  base.economics.matureLtvHorizonMonths = pick([12, 24, 36]);

  const price = Number((20 + rand() * 80).toFixed(2));
  const r1 = Number((0.15 + rand() * 0.7).toFixed(2));
  const dec = Number((0.5 + rand() * 0.45).toFixed(2));
  base.skus.annual.enabled = true;
  base.skus.annual.mixPercent = 100;
  base.skus.annual.renewalModel = 'cliff_decay';
  base.skus.annual.price = price;
  base.skus.annual.introPrice = price;
  base.skus.annual.r1 = r1;
  base.skus.annual.decayRate = dec;

  // Independent closed-form geometric series formula:
  const c0 = price - 12 * base.tokenEconomy.subMonthlyTokensM;
  const cRen = price * (1 - base.economics.renewalRefundRate) - 12 * base.tokenEconomy.subMonthlyTokensM;
  const rho = dec * (1 - base.economics.renewalRefundRate);
  const independentExact = c0 + (r1 * cRen) / (1 - rho);
  const engineVal = computeUnitEconomics(base).matureMetrics.maturePaidRoi;
  const err = Math.abs(engineVal - independentExact);
  gate9MaxIndependentErr = Math.max(gate9MaxIndependentErr, err);
  if (err > 1e-6) {
    failures.push({ gate: 'GATE9_INDEPENDENT_TAIL', trial: i, engineVal, independentExact, err });
  }
}

// =========================================================================
// GATE 10: Independent Power-Law + Initial Refund Revocation & Steady-State Forward Check (R4-P1-06!)
checkpoint('GATE 10');
// =========================================================================
let gate10PowerLawMaxErr = 0;
for (let i = 0; i < 30; i++) {
  const base = cloneInputs(PRESETS[0].inputs);
  base.horizonMonths = 12;
  base.acquisition.baseCpi = 1;
  base.acquisition.organicShareStart = 0;
  base.acquisition.organicShareEnd = 0;
  base.funnel.mode = 'direct';
  base.funnel.directPaidCvr = 1;
  base.funnel.trialDays = 0;
  for (const id of SKU_ORDER) {
    base.skus[id].enabled = false;
    base.skus[id].mixPercent = 0;
    base.skus[id].initialRefundOverride = null;
  }
  base.tokenEconomy.enabled = false;
  base.secondary.consumableMonthlyArppu = 0;
  base.secondary.freeUserIaaMonthlyArpu = 0;
  base.economics.taxRate = 0;
  base.economics.renewalRefundRate = 0;
  base.economics.annualRefundUplift = 0;
  base.economics.refundRevokesSubscriptionRate = 1;
  base.economics.refundServiceUsageRatio = 0;
  base.economics.commissionMode = 'custom';
  base.economics.customCommissionRate = 0;
  base.economics.freeUserCogsPerInstall = 0;
  base.economics.paidSubMonthlyCogs = 0;

  const r0 = Number((0.05 + rand() * 0.55).toFixed(2));
  const a = Number((0.2 + rand() * 0.6).toFixed(2));
  const p = Number((1.3 + rand() * 1.5).toFixed(2));
  const price = Number((10 + rand() * 40).toFixed(2));
  base.economics.initialRefundRate = r0;
  base.skus.annual.enabled = true;
  base.skus.annual.mixPercent = 100;
  base.skus.annual.renewalModel = 'power_law';
  base.skus.annual.price = price;
  base.skus.annual.introPrice = price;
  base.skus.annual.anchors = [
    { cycle: 1, retention: a },
    { cycle: 2, retention: a * Math.pow(2, -p) },
  ];

  // Independent high-precision Zeta sum (explicit 1..5000 + Euler-Maclaurin tail from 5001)
  let zetaSum = 0;
  for (let k = 1; k <= 5000; k++) zetaSum += Math.pow(k, -p);
  const M = 5001;
  zetaSum += Math.pow(M, 1 - p) / (p - 1) + 0.5 * Math.pow(M, -p) + (p / 12) * Math.pow(M, -p - 1);
  const independentLtv = price * (1 - r0) * (1 + a * zetaSum);
  const engineLtv = computeUnitEconomics(base).matureMetrics.contributionLtvPerPaid;
  const err = Math.abs(engineLtv - independentLtv);
  gate10PowerLawMaxErr = Math.max(gate10PowerLawMaxErr, err);
  if (err > 1e-4) {
    failures.push({ gate: 'GATE10_POWERLAW_REVOCATION', trial: i, engineLtv, independentLtv, err });
  }
}

// =========================================================================
// GATE 11: Steady-State Solver Daily-Ledger Forward Verification (R5-G11!)
checkpoint('GATE 11');
// =========================================================================
let gate11Checked = 0;
for (let i = 0; i < 20; i++) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.horizonMonths = 12;
  s.acquisition.baseCpi = Number((1 + rand() * 3).toFixed(2));
  s.acquisition.scaleCpiElasticity = rand() < 0.5 ? 0 : 0.1;
  s.acquisition.organicShareStart = Number((rand() * 0.4).toFixed(2));
  s.acquisition.organicShareEnd = s.acquisition.organicShareStart;
  s.acquisition.organicQualityMultiplier = Number((0.8 + rand() * 1.4).toFixed(2));
  s.acquisition.monthlySpendSchedule = new Array(24).fill(10000);
  s.funnel.mode = pick(['direct', 'funnel']);
  s.funnel.directPaidCvr = 0.25;
  s.funnel.paywallViewRate = 0.6;
  s.funnel.directBuyRate = 0.5;
  s.funnel.trialStartRate = 0.4;
  s.funnel.trialToPaidRate = 0.5;
  s.funnel.trialDays = 0;
  s.funnel.scaleCvrDilution = rand() < 0.5 ? 0 : 0.15;
  for (const id of SKU_ORDER) {
    s.skus[id].enabled = false;
    s.skus[id].mixPercent = 0;
  }
  s.skus.annual.enabled = true;
  s.skus.annual.mixPercent = 100;
  s.skus.annual.price = 25;
  s.skus.annual.introPrice = 25;
  s.skus.annual.r1 = 0;
  s.tokenEconomy.enabled = false;
  s.secondary.consumableMonthlyArppu = 0;
  s.secondary.freeUserIaaMonthlyArpu = 0;
  s.economics.commissionMode = pick(['custom', 'apple_small_biz', 'google_play']);
  s.economics.customCommissionRate = 0.15;
  s.economics.enableSmallBizCap = true;
  s.economics.priorYearQualifiedSmallBiz = true;
  s.economics.priorCalendarYearProceeds = 0;
  s.economics.monthlyPayroll = Math.round(2000 + rand() * 15000);
  s.economics.monthlyFixedInfra = 0;
  s.economics.monthlyKolBudget = 0;
  s.economics.launchKolBudget = 0;
  s.economics.creativeAgencyPercent = 0;
  s.economics.preLaunchSunkCost = 0;

  const out = runModel(s);
  const ss = out.reverseSeek.steadyState;
  if (ss.canScaleToBreakeven && ss.minMonthlyAdSpend !== null && ss.minMonthlyAdSpend > 100 && ss.minMonthlyAdSpend < 5e7) {
    const fwd = cloneInputs(s);
    // Keep M1 as reference spend, set M2..M12 to Solver's recommended spend!
    for (let m = 1; m < 24; m++) fwd.acquisition.monthlySpendSchedule[m] = ss.minMonthlyAdSpend;
    const fwdOut = runModel(fwd);
    // Single-cycle annual with r1=0 reaches steady state by M2 (allow tiny calendar-day variance across 30/31d months)
    const m2ToM12AvgProfit = fwdOut.monthly.slice(1, 12).reduce((a, b) => a + b.operatingNetProfit, 0) / 11;
    if (m2ToM12AvgProfit < -Math.max(250, ss.monthlyFixedBurden * 0.05)) {
      failures.push({ gate: 'GATE11_STEADY_FWD_DAILY', trial: i, spend: ss.minMonthlyAdSpend, avgProfit: m2ToM12AvgProfit });
    }
    gate11Checked++;
  }
}

// =========================================================================
// GATE 12: Exact Field-by-Field Deep Equality (Original === Sanitized === Excel Restored!) (R5-G12!)
checkpoint('GATE 12');
// =========================================================================
function deepEqualStrict(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, idx) => deepEqualStrict(v, b[idx]));
  }
  if (typeof a === 'object') {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqualStrict(a[k], b[k]));
  }
  return false;
}

let gate12Checked = 0;
for (const tc of excelCases) {
  const val = engine.validateAndSanitizeInputs(tc.inputs);
  if (!val.ok || !deepEqualStrict(val.inputs, tc.inputs)) {
    failures.push({ gate: 'GATE12_SANITIZE_DEEP_EQ', case: tc.id, errors: val.errors });
  }
  const wb = exMod.exports.buildModelWorkbook(tc.inputs, runModel(tc.inputs));
  const decoded = exMod.exports.parseInputsFromExcelWorkbook(XLSX.read(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' }));
  if (!decoded.ok || !deepEqualStrict(decoded.inputs, tc.inputs)) {
    failures.push({ gate: 'GATE12_EXCEL_DEEP_EQ', case: tc.id, errors: decoded.errors });
  }
  gate12Checked++;
}

// =========================================================================
// GATE 13: Multi-Point Interior Feasibility Verification Across Solver Intervals (R6-G13!)
checkpoint('GATE 13');
// =========================================================================
let gate13InteriorProbes = 0;
for (let i = 0; i < 25; i++) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.targets.evaluationWindowDays = pick([60, 90, 180]);
  s.targets.targetNetRoi = 1.0;
  s.acquisition.baseCpi = Number((0.02 + rand() * 3).toFixed(4));
  s.funnel.mode = 'direct';
  s.funnel.directPaidCvr = Number((0.1 + rand() * 0.9).toFixed(3));
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; }
  s.skus.monthly.enabled = true;
  s.skus.monthly.mixPercent = 100;
  s.skus.monthly.periodDays = 30;
  s.skus.monthly.introPrice = Number((5 + rand() * 150).toFixed(2));
  s.skus.monthly.price = Number((2 + rand() * 100).toFixed(2));
  s.skus.monthly.renewalModel = pick(['cliff_decay', 'power_law']);
  s.skus.monthly.r1 = Number((0.2 + rand() * 0.6).toFixed(3));
  s.skus.monthly.decayRate = Number((0.4 + rand() * 0.5).toFixed(3));
  s.skus.monthly.anchors = [
    { cycle: 1, retention: 0.5 },
    { cycle: 2, retention: Number((0.3 + rand() * 0.19).toFixed(4)) },
  ];
  s.economics.paidSubMonthlyCogs = Number((rand() * 120).toFixed(2));
  s.tokenEconomy.enabled = false;
  s.secondary.consumableMonthlyArppu = 0;
  s.secondary.freeUserIaaMonthlyArpu = 0;
  const out = runModel(s);
  for (const [a, b] of out.reverseSeek.renewalMultiplierBound.intervals) {
    for (let k = 1; k <= 5; k++) {
      const x = a + ((b - a) * k) / 6;
      const roi = computeUnitEconomics(s, {
        renewalMultiplier: x,
        maxCurveDay: s.targets.evaluationWindowDays,
        lightweightTargetOnly: true,
      }).targetWindowMetrics.netContributionRoi;
      if (roi < s.targets.targetNetRoi - 1e-6) {
        failures.push({ gate: 'GATE13_INTERIOR_VALLEY', trial: i, interval: [a, b], x, roi });
      }
      gate13InteriorProbes++;
    }
  }
}

// =========================================================================
// GATE 14: Destructive Schema & Short/Overlong Budget Round-Trip Integrity (R6-G14!)
checkpoint('GATE 14');
// =========================================================================
let gate14Checked = 0;
{
  const d1 = cloneInputs(PRESETS[1].inputs);
  delete d1.tokenEconomy.packs;
  if (engine.validateAndSanitizeInputs(d1).ok) failures.push({ gate: 'GATE14_MISSING_PACKS' });
  gate14Checked++;

  const d2 = cloneInputs(PRESETS[0].inputs);
  delete d2.skus.annual.introPrice;
  if (engine.validateAndSanitizeInputs(d2).ok) failures.push({ gate: 'GATE14_MISSING_INTRO' });
  gate14Checked++;

  const d3 = cloneInputs(PRESETS[0].inputs);
  d3.acquisition.monthlySpendSchedule = [];
  if (engine.validateAndSanitizeInputs(d3).ok) failures.push({ gate: 'GATE14_EMPTY_SPEND' });
  gate14Checked++;

  const d4 = cloneInputs(PRESETS[0].inputs);
  d4.acquisition.monthlySpendSchedule = new Array(25).fill(100);
  if (engine.validateAndSanitizeInputs(d4).ok) failures.push({ gate: 'GATE14_OVERLONG_SPEND' });
  gate14Checked++;

  const d5 = cloneInputs(PRESETS[1].inputs);
  d5.horizonMonths = 12;
  d5.acquisition.monthlySpendSchedule = [1234];
  const d5Orig = runModel(d5);
  const d5Wb = exMod.exports.buildModelWorkbook(d5, d5Orig);
  const d5Dec = exMod.exports.parseInputsFromExcelWorkbook(XLSX.read(XLSX.write(d5Wb, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' }));
  if (!d5Dec.ok || Math.abs(runModel(d5Dec.inputs).totals.postFulfillmentCumulativeProfit - d5Orig.totals.postFulfillmentCumulativeProfit) > 1e-4) {
    failures.push({ gate: 'GATE14_SHORT_SPEND_ROUNDTRIP', ok: d5Dec.ok, errors: d5Dec.errors });
  }
  gate14Checked++;
}

// =========================================================================
// GATE 15: Solver Legal Domain [0, 1e9] & Schema Compatibility (R6-G15!)
checkpoint('GATE 15');
// =========================================================================
let gate15Checked = 0;
for (let i = 0; i < 30; i++) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = Number((0.5 + rand() * 5).toFixed(2));
  s.acquisition.scaleCpiElasticity = rand() < 0.5 ? 0 : Number((rand() * 0.05).toFixed(4));
  s.economics.monthlyPayroll = rand() < 0.25 ? 80_000_000 : Math.round(5000 + rand() * 100000);
  const out = runModel(s);
  const ss = out.reverseSeek.steadyState;
  if (ss.canScaleToBreakeven) {
    if (ss.minMonthlyAdSpend === null || ss.minMonthlyAdSpend < 0 || ss.minMonthlyAdSpend > 1e9) {
      failures.push({ gate: 'GATE15_BUDGET_OUT_OF_DOMAIN', trial: i, spend: ss.minMonthlyAdSpend });
    } else {
      const testNext = cloneInputs(s);
      testNext.acquisition.monthlySpendSchedule = new Array(24).fill(ss.minMonthlyAdSpend);
      if (!engine.validateAndSanitizeInputs(testNext).ok) {
        failures.push({ gate: 'GATE15_SCHEMA_REJECTED', trial: i, spend: ss.minMonthlyAdSpend });
      }
    }
  }
  gate15Checked++;
}

// =========================================================================
// GATE 16: Independent Cycle-by-Cycle Reference for Decimal Periods & Full-Retention Damped Power-Law (R6-G16!)
checkpoint('GATE 16');
// =========================================================================
let gate16MaxErr = 0;
for (const pDays of [30.375, 30.125, 28.5, 365 / 12, 365 / 4]) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 1;
  s.funnel.mode = 'direct';
  s.funnel.directPaidCvr = 1;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; }
  s.skus.monthly.enabled = true;
  s.skus.monthly.mixPercent = 100;
  s.skus.monthly.periodDays = pDays;
  s.skus.monthly.price = 200;
  s.skus.monthly.introPrice = 200;
  s.skus.monthly.r1 = 1.0;
  s.skus.monthly.decayRate = 0.94;
  s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0;
  s.economics.renewalRefundRate = 0;
  s.economics.commissionMode = 'custom';
  s.economics.customCommissionRate = 0;
  s.economics.paidSubMonthlyCogs = 200;
  s.tokenEconomy.enabled = false;
  s.secondary.consumableMonthlyArppu = 0;
  s.secondary.freeUserIaaMonthlyArpu = 0;
  const engLtv = computeUnitEconomics(s).matureMetrics.contributionLtvPerPaid;
  let refLtv = 0;
  let prob = 1.0;
  const dailyCost = 200 / (365 / 12);
  for (let k = 0; k < 4000; k++) {
    const dk = Math.round((k + 1) * pDays) - Math.round(k * pDays);
    refLtv += prob * (200 - dailyCost * dk);
    prob *= k === 0 ? 1.0 : 0.94;
    if (prob < 1e-16) break;
  }
  const err = Math.abs(engLtv - refLtv);
  gate16MaxErr = Math.max(gate16MaxErr, err);
  if (err > 1e-7) failures.push({ gate: 'GATE16_DECIMAL_PERIOD', pDays, engLtv, refLtv, err });
}
// Also verify long-horizon damped monthly power-law weighted days under BOTH conditional_net & observed_gross! (R7-P0-02)
for (const retDef of ['conditional_net', 'observed_gross']) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 1.5;
  s.funnel.mode = 'direct';
  s.funnel.directPaidCvr = 1;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; }
  s.skus.monthly.enabled = true;
  s.skus.monthly.mixPercent = 100;
  s.skus.monthly.periodDays = 365 / 12;
  s.skus.monthly.price = 1000;
  s.skus.monthly.introPrice = 1000;
  s.skus.monthly.renewalModel = 'power_law';
  s.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 256, retention: 0.4 }];
  s.economics.retentionDefinition = retDef;
  s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0;
  s.economics.renewalRefundRate = 0.00002;
  s.economics.annualRefundUplift = 0;
  s.economics.refundRevokesSubscriptionRate = 1;
  s.economics.refundServiceUsageRatio = 0;
  s.economics.commissionMode = 'custom';
  s.economics.customCommissionRate = 0;
  s.economics.freeUserCogsPerInstall = 0;
  s.economics.paidSubMonthlyCogs = 1000;
  s.tokenEconomy.enabled = false;
  s.secondary.consumableMonthlyArppu = 0;
  s.secondary.freeUserIaaMonthlyArpu = 0;
  const engRoi = computeUnitEconomics(s).matureMetrics.maturePaidRoi;
  const expectedRoi = retDef === 'conditional_net' ? 0.94426747 : 0.94432782;
  if (Math.abs(engRoi - expectedRoi) > 1e-4) {
    failures.push({ gate: 'GATE16_DAMPED_POWERLAW_DAYS', retDef, engRoi, expectedRoi });
  }
}

// =========================================================================
// GATE 17: Sustained Cash Payback Daily Monotonicity (No Post-Payback Intra-Month Negative Cash!) (R6-G17!)
checkpoint('GATE 17');
// =========================================================================
let gate17Checked = 0;
for (let i = 0; i < 40; i++) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.horizonMonths = 12;
  s.acquisition.monthlySpendSchedule = Array.from({ length: 24 }, (_, m) => (m < 12 && rand() < 0.4 ? Math.round(50 + rand() * 5000) : 0));
  s.economics.storePayoutLagDays = pick([0, 15, 30, 60, 90]);
  s.economics.adPaymentLagDays = pick([0, 15, 30]);
  const out = runModel(s);
  const payM = out.ladder.l4CumulativeAndCashflow.sustainedCashPaybackMonth;
  if (payM !== null) {
    for (let m = payM; m < out.monthly.length; m++) {
      if (out.monthly[m].intraMonthMinCashBalance < -1e-4) {
        failures.push({ gate: 'GATE17_POST_PAYBACK_DIP', trial: i, payM, dipMonth: m + 1, minCash: out.monthly[m].intraMonthMinCashBalance });
      }
    }
  }
  gate17Checked++;
}

// =========================================================================
// GATE 18: Discrete PAYG Buyer Conservation (Unique Buyers <= Total Packs Purchased!) (R6-G18!)
checkpoint('GATE 18');
// =========================================================================
let gate18Checked = 0;
for (let i = 0; i < 40; i++) {
  const s = cloneInputs(PRESETS[1].inputs);
  s.funnel.mode = 'direct';
  s.funnel.directPaidCvr = 0;
  s.tokenEconomy.enabled = true;
  s.tokenEconomy.packsEnabled = true;
  s.tokenEconomy.paygBuyerCvr = Number((0.05 + rand() * 0.95).toFixed(3));
  s.tokenEconomy.paygInitialPacks = pick([0, 0.2, 0.5, 0.75, 1, 2.5]);
  s.tokenEconomy.paygMonthlyRepeatRate = pick([0, 1e-8, 0.05, 0.25, 0.6]);
  s.tokenEconomy.paygRepeatDecay = pick([0, 0.5, 0.95]);
  s.tokenEconomy.paygRepeatPacksPerMonth = pick([0, 0.4, 1, 3]);
  const ue = computeUnitEconomics(s);
  const packsPerBuyer = engine.computeExactInfinitePaygPacksPerBuyer(s.tokenEconomy);
  if (ue.effectivePaygInstallCvr > 1e-12 && packsPerBuyer < 1 - 1e-9) {
    failures.push({ gate: 'GATE18_BUYERS_EXCEED_PACKS', trial: i, buyersCvr: ue.effectivePaygInstallCvr, packsPerBuyer });
  }
  gate18Checked++;
}

// =========================================================================
// GATE 19: Displayed Solver Interval Endpoints Pass Forward ROI & Schema! (R7-G19 / T73!)
checkpoint('GATE 19');
// =========================================================================
let gate19Checked = 0;
for (let i = 0; i < 20; i++) {
  const s = cloneInputs(PRESETS[i % PRESETS.length].inputs);
  s.acquisition.baseCpi = Number((0.2 + rand() * 8).toFixed(2));
  s.targets.targetNetRoi = Number((0.8 + rand() * 0.8).toFixed(2));
  const out = runModel(s);
  const checkDisplayed = (bound, fmt, applyFn) => {
    for (const excelMode of [false, true]) {
      const kind = fmt === 'pct' ? 'percent' : 'multiplier';
      const hl = engine.formatSafeBoundHeadline(bound, kind, excelMode ? 3 : 2, excelMode);
      const re = fmt === 'pct' ? /(\d+\.\d+)%/g : /(\d+\.\d+)x/g;
      const vals = [...hl.matchAll(re)].map((m) => (fmt === 'pct' ? Number(m[1]) / 100 : Number(m[1])));
      for (const v of vals) {
        const roi = applyFn(v);
        if (roi < s.targets.targetNetRoi - 1e-5) {
          failures.push({ gate: 'GATE19_DISPLAYED_ENDPOINT_FAIL', trial: i, fmt, excelMode, v, roi, target: s.targets.targetNetRoi, hl });
        }
        gate19Checked++;
      }
    }
  };
  checkDisplayed(out.reverseSeek.cvrBound, 'pct', (c) => {
    const p = cloneInputs(s);
    if (p.funnel.mode === 'funnel') {
      engine.applyFunnelTargetCvr(p, s.funnel, c);
    } else {
      p.funnel.directPaidCvr = c;
    }
    return computeUnitEconomics(p, { maxCurveDay: p.targets.evaluationWindowDays, lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi;
  });
  checkDisplayed(out.reverseSeek.renewalMultiplierBound, 'mult', (m) => {
    const p = cloneInputs(s);
    return computeUnitEconomics(p, { maxCurveDay: p.targets.evaluationWindowDays, lightweightTargetOnly: true, renewalMultiplier: m }).targetWindowMetrics.netContributionRoi;
  });
}

// =========================================================================
// GATE 20: Same-Value CVR Backfill Identity Across Scaling & Organic Multipliers! (R7-G20 / T65!)
checkpoint('GATE 20');
// =========================================================================
let gate20Checked = 0;
for (let i = 0; i < 25; i++) {
  const s = cloneInputs(PRESETS[i % PRESETS.length].inputs);
  s.funnel.mode = 'funnel';
  s.funnel.paywallViewRate = Number((0.2 + rand() * 0.8).toFixed(3));
  s.funnel.directBuyRate = Number((0.1 + rand() * 0.8).toFixed(3));
  s.funnel.trialStartRate = Number((0.1 + rand() * 0.8).toFixed(3));
  s.funnel.trialToPaidRate = Number((rand() * 0.8).toFixed(3));
  s.funnel.scaleCvrDilution = Number((rand() * 0.4).toFixed(3));
  s.acquisition.organicShareStart = Number((rand() * 0.4).toFixed(3));
  s.acquisition.organicShareEnd = s.acquisition.organicShareStart;
  s.acquisition.organicQualityMultiplier = Number((0.5 + rand() * 2.0).toFixed(3));
  const orig = runModel(s);
  const back = cloneInputs(s);
  engine.applyFunnelTargetCvr(back, s.funnel, orig.unitEconomics.effectivePaidCvr);
  const after = runModel(back);
  const diff = Math.abs(after.totals.postFulfillmentCumulativeProfit - orig.totals.postFulfillmentCumulativeProfit);
  if (diff > 1e-6) {
    failures.push({ gate: 'GATE20_SAME_VALUE_CVR_DRIFT', trial: i, diff });
  }
  gate20Checked++;
}

// =========================================================================
// GATE 21: Web2App Triple Conservation (N_buyers <= N_tx <= N_packs)! (R7-G21 / T64!)
checkpoint('GATE 21');
// =========================================================================
let gate21Checked = 0;
for (let i = 0; i < 30; i++) {
  const s = cloneInputs(PRESETS[1].inputs);
  s.horizonMonths = 12;
  s.acquisition.monthlySpendSchedule = [100, ...new Array(23).fill(0)];
  s.acquisition.baseCpi = 1;
  s.acquisition.organicShareStart = 0;
  s.acquisition.organicShareEnd = 0;
  s.funnel.mode = 'direct';
  s.funnel.directPaidCvr = 0;
  s.economics.commissionMode = 'web2app';
  s.economics.customCommissionRate = 0.029;
  s.economics.web2appFixedFee = 0.5;
  s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0;
  s.economics.renewalRefundRate = 0;
  s.economics.annualRefundUplift = 0;
  s.tokenEconomy.enabled = true;
  s.tokenEconomy.packsEnabled = true;
  s.tokenEconomy.packRefundRate = 0;
  s.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 2, tokensM: 1 }];
  s.tokenEconomy.paygBuyerCvr = 1.0;
  s.tokenEconomy.paygInitialPacks = pick([0.5, 1, 1.5, 2, 3]);
  s.tokenEconomy.paygMonthlyRepeatRate = 0;
  s.tokenEconomy.packsPerTransaction = pick([1, 2, 3, 5]);
  const out = runModel(s);
  const buyers = 100 * engine.getPaygWithinCohortBuyerShare(s.tokenEconomy);
  const totalPacks = 100 * s.tokenEconomy.paygInitialPacks;
  const impliedTx = (out.totals.totalCommission - 0.029 * out.totals.totalGrossBookings) / 0.5;
  if (impliedTx < buyers - 1e-6 || impliedTx > totalPacks + 1e-6) {
    failures.push({ gate: 'GATE21_TX_CONSERVATION_VIOLATION', trial: i, buyers, impliedTx, totalPacks });
  }
  gate21Checked++;
}

// =========================================================================
// GATE 22: 50-Year Multi-Year UE Payback Relapse Detection! (R7-G22 / T66!)
checkpoint('GATE 22');
// =========================================================================
let gate22Checked = 0;
{
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 1;
  s.acquisition.organicShareStart = 0;
  s.acquisition.organicShareEnd = 0;
  s.funnel.mode = 'direct';
  s.funnel.directPaidCvr = 0.5;
  s.funnel.directModeTrialStartRate = 0;
  s.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; }
  s.skus.annual.enabled = true;
  s.skus.annual.mixPercent = 100;
  s.skus.annual.introPrice = 42;
  s.skus.annual.price = 24;
  s.skus.annual.renewalModel = 'cliff_decay';
  s.skus.annual.r1 = 1;
  s.skus.annual.decayRate = 0.95;
  s.economics.commissionMode = 'custom';
  s.economics.customCommissionRate = 0;
  s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0;
  s.economics.renewalRefundRate = 0;
  s.economics.annualRefundUplift = 0;
  s.economics.freeUserCogsPerInstall = 0;
  s.economics.paidSubMonthlyCogs = 1;
  s.secondary.consumableMonthlyArppu = 0;
  s.secondary.freeUserIaaMonthlyArpu = 0;
  s.tokenEconomy.enabled = true;
  s.tokenEconomy.costInputMode = 'blended';
  s.tokenEconomy.blendedCostPer1MTokens = 3;
  s.tokenEconomy.freeInstallGrantTokensK = 0;
  s.tokenEconomy.trialExtraTokensK = 0;
  s.tokenEconomy.subMonthlyTokensM = 0;
  s.tokenEconomy.subTopUpMonthlyBuyRate = 0;
  s.tokenEconomy.packsEnabled = true;
  s.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
  s.tokenEconomy.packUtilizationRate = 1;
  s.tokenEconomy.packRefundRate = 0;
  s.tokenEconomy.packsPerTransaction = 1;
  s.tokenEconomy.paygBuyerCvr = 1.0;
  s.tokenEconomy.paygInitialPacks = 1;
  s.tokenEconomy.paygMonthlyRepeatRate = 1.0;
  s.tokenEconomy.paygRepeatDecay = 0.98;
  s.tokenEconomy.paygRepeatPacksPerMonth = 1;
  const ue = computeUnitEconomics(s);
  if (ue.firstPaidPaybackDay !== 0 || ue.paidPaybackDay !== 1460) {
    failures.push({ gate: 'GATE22_MULTI_YEAR_PAYBACK_MISSED', firstPaidPaybackDay: ue.firstPaidPaybackDay, paidPaybackDay: ue.paidPaybackDay });
  }
  gate22Checked++;
}

// =========================================================================
// GATE 23: Field-by-Field Deletion of Enabled Financial Fields Cannot Revive Profitable Defaults! (R7-G23 / T63!)
checkpoint('GATE 23');
// =========================================================================
let gate23Checked = 0;
{
  const baseLoss = cloneInputs(PRESETS[1].inputs);
  baseLoss.tokenEconomy.enabled = true;
  baseLoss.tokenEconomy.costInputMode = 'blended';
  baseLoss.tokenEconomy.blendedCostPer1MTokens = 25;
  baseLoss.tokenEconomy.subMonthlyTokensM = 10;
  baseLoss.tokenEconomy.packsEnabled = true;
  baseLoss.tokenEconomy.packRefundRate = 0.95;
  baseLoss.tokenEconomy.packUtilizationRate = 1;
  const tokenFieldsToDelete = [
    'costInputMode', 'blendedCostPer1MTokens', 'subMonthlyTokensM', 'freeInstallGrantTokensK',
    'trialExtraTokensK', 'packsEnabled', 'packs', 'packRefundRate', 'packUtilizationRate',
    'packRecognitionDays', 'packsPerTransaction', 'paygBuyerCvr', 'paygInitialPacks',
  ];
  for (const field of tokenFieldsToDelete) {
    const mutated = cloneInputs(baseLoss);
    delete mutated.tokenEconomy[field];
    const res = engine.validateAndSanitizeInputs(mutated);
    if (res.ok || runModel(res.inputs).totals.totalNetRevenue > 0) {
      failures.push({ gate: 'GATE23_TOKEN_FIELD_DELETE_REVIVED', field, ok: res.ok });
    }
    gate23Checked++;
  }
  const econFieldsToDelete = ['commissionMode', 'taxMode', 'taxRate', 'initialRefundRate', 'renewalRefundRate', 'retentionDefinition', 'paidSubMonthlyCogs', 'monthlyPayroll'];
  for (const field of econFieldsToDelete) {
    const mutated = cloneInputs(baseLoss);
    delete mutated.economics[field];
    const res = engine.validateAndSanitizeInputs(mutated);
    if (res.ok || runModel(res.inputs).totals.totalNetRevenue > 0) {
      failures.push({ gate: 'GATE23_ECON_FIELD_DELETE_REVIVED', field, ok: res.ok });
    }
    gate23Checked++;
  }
}

// =========================================================================
// GATE 24: Sustained Calendar-Month L3 Forward Daily Verification (All 12 Repeating Months >= 0)! (R7-G24 / T67 & T69!)
checkpoint('GATE 24');
// Tracks ACTUAL positive-budget forward verification count separately from total loop count! (Fixes R8-G24 observability!)
// =========================================================================
let gate24Trials = 0;
let gate24PositiveVerified = 0;
for (let i = 0; i < 15; i++) {
  const s = cloneInputs(PRESETS[i % PRESETS.length].inputs);
  s.horizonMonths = 24;
  s.acquisition.scaleCpiElasticity = 0;
  s.funnel.scaleCvrDilution = 0;
  s.acquisition.organicShareStart = s.acquisition.organicShareEnd;
  s.economics.launchKolBudget = 0;
  s.economics.preLaunchSunkCost = 0;
  s.economics.launchMonthOfYear = 1;
  s.economics.priorCalendarYearProceeds = 0;
  s.economics.priorYearQualifiedSmallBiz = true;
  for (const id of SKU_ORDER) {
    s.skus[id].r1 = 0;
    s.skus[id].decayRate = 0;
    s.skus[id].renewalModel = 'cliff_decay';
  }
  s.funnel.trialDays = pick([0, 3, 7, 14, 61]);
  const out = runModel(s);
  const ss = out.reverseSeek.steadyState;
  if (ss.sustainedCalendarL3Feasible && ss.sustainedCalendarL3MinMonthlyAdSpend !== null && ss.sustainedCalendarL3MinMonthlyAdSpend > 0) {
    const ver = cloneInputs(s);
    ver.acquisition.monthlySpendSchedule = new Array(24).fill(ss.sustainedCalendarL3MinMonthlyAdSpend);
    const verFin = engine.runCohortAndFinancials(ver, computeUnitEconomics(ver));
    const y2Min = Math.min(...verFin.monthly.slice(12, 24).map((r) => r.operatingNetProfit));
    if (y2Min < -1e-2) {
      failures.push({ gate: 'GATE24_CALENDAR_L3_WORST_MONTH_NEG', trial: i, spend: ss.sustainedCalendarL3MinMonthlyAdSpend, y2Min });
    }
    gate24PositiveVerified++;
  }
  gate24Trials++;
}

// =========================================================================
// GATE 25: Exhaustive Field Deletion incl. Booleans, Enums & Channel Conditionals (R8-G25 / T75!)
checkpoint('GATE 25');
// =========================================================================
let gate25Checked = 0;
{
  const ai = cloneInputs(PRESETS[1].inputs);
  // Delete tokenEconomy section & enabled flag & pack enabled flag
  const dSec = cloneInputs(ai); delete dSec.tokenEconomy;
  if (engine.validateAndSanitizeInputs(dSec).ok) failures.push({ gate: 'GATE25_DEL_TOK_SEC' });
  gate25Checked++;
  const dEn = cloneInputs(ai); delete dEn.tokenEconomy.enabled;
  if (engine.validateAndSanitizeInputs(dEn).ok) failures.push({ gate: 'GATE25_DEL_TOK_ENABLED' });
  gate25Checked++;
  const dPkEn = cloneInputs(ai); delete dPkEn.tokenEconomy.packs[0].enabled;
  if (engine.validateAndSanitizeInputs(dPkEn).ok) failures.push({ gate: 'GATE25_DEL_PACK_ENABLED' });
  gate25Checked++;
  // Apple cap fields
  const ap = cloneInputs(PRESETS[0].inputs);
  ap.economics.commissionMode = 'apple_small_biz';
  ap.economics.enableSmallBizCap = true;
  for (const f of ['enableSmallBizCap', 'priorYearQualifiedSmallBiz', 'priorCalendarYearProceeds', 'launchMonthOfYear']) {
    const m = cloneInputs(ap); delete m.economics[f];
    if (engine.validateAndSanitizeInputs(m).ok) failures.push({ gate: 'GATE25_DEL_APPLE_CAP', f });
    gate25Checked++;
  }
  // Web2App required rate + fixed fee
  const w2 = cloneInputs(PRESETS[3].inputs);
  for (const f of ['customCommissionRate', 'web2appFixedFee']) {
    const m = cloneInputs(w2); delete m.economics[f];
    if (engine.validateAndSanitizeInputs(m).ok) failures.push({ gate: 'GATE25_DEL_WEB2APP', f });
    gate25Checked++;
  }
}

// =========================================================================
// GATE 26: High-Denominator Decimal Periods (L = 251..1000) & Closed-Form p=1 Damped Tail! (R8-G26 / T76 & T88!)
checkpoint('GATE 26');
// =========================================================================
let gate26MaxErr = 0;
{
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 2;
  s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0;
  s.acquisition.scaleCpiElasticity = 0; s.funnel.scaleCvrDilution = 0;
  s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 1; s.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; }
  s.skus.monthly.enabled = true; s.skus.monthly.mixPercent = 100; s.skus.monthly.periodDays = 30.417;
  s.skus.monthly.price = 912.51; s.skus.monthly.introPrice = 912.51;
  s.skus.monthly.renewalModel = 'power_law';
  s.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 256, retention: 0.4 }];
  s.economics.commissionMode = 'custom'; s.economics.customCommissionRate = 0;
  s.economics.taxRate = 0; s.economics.initialRefundRate = 0; s.economics.renewalRefundRate = 0.00002;
  s.economics.annualRefundUplift = 0; s.economics.refundRevokesSubscriptionRate = 1; s.economics.refundServiceUsageRatio = 0;
  s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = 912.5;
  s.economics.retentionDefinition = 'observed_gross';
  s.economics.monthlyPayroll = 100; s.economics.monthlyFixedInfra = 0; s.economics.monthlyKolBudget = 0; s.economics.launchKolBudget = 0;
  s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0;
  s.tokenEconomy.enabled = false;
  const out = runModel(s);
  const err76 = Math.abs(out.unitEconomics.matureMetrics.contributionLtvPerPaid - 1.922338136);
  gate26MaxErr = Math.max(gate26MaxErr, err76);
  if (err76 > 1e-3 || out.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE26_HIGH_DENOM_PERIOD', ltv: out.unitEconomics.matureMetrics.contributionLtvPerPaid, canScale: out.reverseSeek.steadyState.canScaleToBreakeven });
  }
  // Exact closed-form p=1 damped power-law: 1 - 0.8 * ln(0.00002)
  const s88 = cloneInputs(s);
  s88.economics.retentionDefinition = 'conditional_net';
  s88.economics.paidSubMonthlyCogs = 0;
  s88.skus.monthly.periodDays = 30;
  s88.skus.monthly.price = 1; s88.skus.monthly.introPrice = 1;
  s88.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.4 }];
  const err88 = Math.abs(computeUnitEconomics(s88).matureMetrics.contributionLtvPerPaid - (1 - 0.8 * Math.log(0.00002)));
  if (err88 > 1e-11) failures.push({ gate: 'GATE26_CLOSED_FORM_P1', err88 });
}

// =========================================================================
// GATE 27: Fractional Refund Service Days in 50-Year Payback Sweep vs Naive Daily Expansion! (R8-G27 / T77!)
checkpoint('GATE 27');
// =========================================================================
let gate27Checked = 0;
for (const refUsage of [0.15, 0.35, 0.55, 0.75, 0.95]) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 1; s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0;
  s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 1; s.funnel.directModeTrialStartRate = 0; s.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; s.skus[id].r1 = 0; s.skus[id].decayRate = 0; }
  s.skus.monthly.enabled = true; s.skus.monthly.mixPercent = 100; s.skus.monthly.periodDays = 30;
  s.skus.monthly.price = 10; s.skus.monthly.introPrice = 10;
  s.economics.commissionMode = 'custom'; s.economics.customCommissionRate = 0;
  s.economics.taxRate = 0; s.economics.initialRefundRate = 0.1; s.economics.renewalRefundRate = 0; s.economics.annualRefundUplift = 0;
  s.economics.refundServiceUsageRatio = refUsage; s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = 1;
  s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0; s.tokenEconomy.enabled = false;
  const ue = computeUnitEconomics(s);
  if (ue.paidPaybackDay !== 0 || ue.blendedPaybackDay !== 0 || ue.paybackRelapsed) {
    failures.push({ gate: 'GATE27_FRAC_REFUND_PAYBACK', refUsage, paidPaybackDay: ue.paidPaybackDay, relapsed: ue.paybackRelapsed });
  }
  gate27Checked++;
}

// =========================================================================
// GATE 28: 60-Month Independent Mature Calendar + Apple 2-Year Cycle + Google YTD Transition! (R8-G28 / T78, T80, T81!)
checkpoint('GATE 28');
// =========================================================================
let gate28Checked = 0;
{
  // 36m Lifetime must reject sustained calendar L3
  const s78 = cloneInputs(PRESETS[0].inputs);
  s78.acquisition.baseCpi = 1; s78.acquisition.organicShareStart = 0; s78.acquisition.organicShareEnd = 0;
  s78.acquisition.scaleCpiElasticity = 0; s78.funnel.scaleCvrDilution = 0;
  s78.funnel.mode = 'direct'; s78.funnel.directPaidCvr = 1; s78.funnel.directModeTrialStartRate = 0; s78.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s78.skus[id].enabled = false; s78.skus[id].mixPercent = 0; s78.skus[id].initialRefundOverride = null; s78.skus[id].r1 = 0; s78.skus[id].decayRate = 0; }
  s78.skus.lifetime.enabled = true; s78.skus.lifetime.mixPercent = 100; s78.skus.lifetime.price = 37.5; s78.skus.lifetime.introPrice = 37.5;
  s78.economics.lifetimeActiveMonths = 36; s78.economics.commissionMode = 'custom'; s78.economics.customCommissionRate = 0;
  s78.economics.taxRate = 0; s78.economics.initialRefundRate = 0; s78.economics.renewalRefundRate = 0; s78.economics.annualRefundUplift = 0;
  s78.economics.freeUserCogsPerInstall = 0; s78.economics.paidSubMonthlyCogs = 1; s78.economics.monthlyPayroll = 50;
  s78.economics.monthlyFixedInfra = 0; s78.economics.monthlyKolBudget = 0; s78.economics.launchKolBudget = 0; s78.economics.creativeAgencyPercent = 0;
  s78.secondary.consumableMonthlyArppu = 0; s78.secondary.freeUserIaaMonthlyArpu = 0; s78.tokenEconomy.enabled = false;
  const o78 = runModel(s78);
  if (o78.reverseSeek.steadyState.sustainedCalendarL3Feasible || Math.abs((o78.reverseSeek.steadyState.worstCalendarMonthProfitAtAvgSpend ?? 0) - (-69.041096)) > 0.01) {
    failures.push({ gate: 'GATE28_LIFETIME_36M_MATURE', ss: o78.reverseSeek.steadyState });
  }
  gate28Checked++;

  // Apple 2-year alternating cycle ($11,274.51 avg vs $12,500 sustained L3)
  const s81 = cloneInputs(s78);
  s81.skus.lifetime.enabled = false; s81.skus.lifetime.mixPercent = 0;
  s81.skus.annual.enabled = true; s81.skus.annual.mixPercent = 100; s81.skus.annual.price = 10; s81.skus.annual.introPrice = 10;
  s81.economics.paidSubMonthlyCogs = 0; s81.economics.commissionMode = 'apple_small_biz';
  s81.economics.enableSmallBizCap = true; s81.economics.priorYearQualifiedSmallBiz = true; s81.economics.priorCalendarYearProceeds = 0; s81.economics.launchMonthOfYear = 1;
  s81.economics.monthlyPayroll = 75000;
  const o81 = runModel(s81);
  if (
    Math.abs((o81.reverseSeek.steadyState.minMonthlyAdSpend ?? 0) - 11274.509804) > 0.5 ||
    Math.abs((o81.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend ?? 0) - 12500) > 0.5
  ) {
    failures.push({ gate: 'GATE28_APPLE_2YR_CYCLE', avg: o81.reverseSeek.steadyState.minMonthlyAdSpend, cal: o81.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend });
  }
  gate28Checked++;
}

// =========================================================================
// GATE 29: Safe Displayed CPI Cap & Ultra-Narrow CVR Intervals in Real Excel Sheet 2! (R8-G29 / T83!)
checkpoint('GATE 29');
// =========================================================================
let gate29Checked = 0;
for (const price of [0.1051, 0.2551, 1.0051, 0.005]) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = Math.max(0.01, price); s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0;
  s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 1; s.funnel.directModeTrialStartRate = 0; s.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; s.skus[id].r1 = 0; s.skus[id].decayRate = 0; }
  s.skus.annual.enabled = true; s.skus.annual.mixPercent = 100; s.skus.annual.price = price; s.skus.annual.introPrice = price;
  s.economics.commissionMode = 'custom'; s.economics.customCommissionRate = 0; s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0; s.economics.renewalRefundRate = 0; s.economics.annualRefundUplift = 0;
  s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = 0;
  s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0; s.tokenEconomy.enabled = false;
  s.targets.targetNetRoi = 1.0; s.targets.evaluationWindowDays = 90;
  const out = runModel(s);
  const wb = exMod.exports.buildModelWorkbook(s, out);
  const s2 = XLSX.utils.sheet_to_json(wb.Sheets['2_单客UE与反向倒推'], { header: 1 });
  const dispCpi = Number(s2.find((r) => r[0] === '最大可承受 CPI (纯买量)')?.[1]);
  if (!Number.isFinite(dispCpi) || dispCpi > price + 1e-12) {
    failures.push({ gate: 'GATE29_CPI_ROUNDED_UP', price, dispCpi });
  }
  if (dispCpi >= 0.01) {
    const p = cloneInputs(s); p.acquisition.baseCpi = dispCpi;
    const roi = computeUnitEconomics(p, { maxCurveDay: 90, lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi;
    if (roi < 1.0 - 1e-6) failures.push({ gate: 'GATE29_CPI_FORWARD_FAIL', price, dispCpi, roi });
  }
  gate29Checked++;
}

// =========================================================================
// GATE 30: Bidirectional Calendar L3 Solver (Feasible Window Discovery + Infeasible Non-Existence) (R8-G30 / T79!)
checkpoint('GATE 30');
// =========================================================================
let gate30FeasibleVerified = 0;
let gate30InfeasibleVerified = 0;
{
  // Feasible narrow window T79: [72,401.71, 75,414.78]
  const s79 = cloneInputs(PRESETS[0].inputs);
  s79.horizonMonths = 24; s79.acquisition.baseCpi = 1; s79.acquisition.organicShareStart = 0; s79.acquisition.organicShareEnd = 0;
  s79.acquisition.scaleCpiElasticity = 0; s79.funnel.scaleCvrDilution = 0;
  s79.funnel.mode = 'direct'; s79.funnel.directPaidCvr = 1; s79.funnel.directModeTrialStartRate = 1; s79.funnel.trialDays = 7;
  for (const id of SKU_ORDER) { s79.skus[id].enabled = false; s79.skus[id].mixPercent = 0; s79.skus[id].initialRefundOverride = null; s79.skus[id].r1 = 0; s79.skus[id].decayRate = 0; }
  s79.skus.annual.enabled = true; s79.skus.annual.mixPercent = 100; s79.skus.annual.price = 1.3; s79.skus.annual.introPrice = 1.3;
  s79.economics.commissionMode = 'apple_small_biz'; s79.economics.enableSmallBizCap = true;
  s79.economics.priorYearQualifiedSmallBiz = true; s79.economics.priorCalendarYearProceeds = 0; s79.economics.launchMonthOfYear = 1;
  s79.economics.taxRate = 0; s79.economics.initialRefundRate = 0; s79.economics.renewalRefundRate = 0; s79.economics.annualRefundUplift = 0;
  s79.economics.freeUserCogsPerInstall = 0; s79.economics.paidSubMonthlyCogs = 0; s79.economics.monthlyPayroll = 7000;
  s79.economics.monthlyFixedInfra = 0; s79.economics.monthlyKolBudget = 0; s79.economics.launchKolBudget = 0; s79.economics.creativeAgencyPercent = 0;
  s79.secondary.consumableMonthlyArppu = 0; s79.secondary.freeUserIaaMonthlyArpu = 0; s79.tokenEconomy.enabled = false;
  const o79 = runModel(s79);
  const calA = o79.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend;
  if (!o79.reverseSeek.steadyState.sustainedCalendarL3Feasible || calA === null || Math.abs(calA - 72401.712729) > 1.0) {
    failures.push({ gate: 'GATE30_MISSED_NARROW_WINDOW', ss: o79.reverseSeek.steadyState });
  } else {
    const v79 = cloneInputs(s79); v79.acquisition.monthlySpendSchedule = new Array(24).fill(calA);
    const y2Min = Math.min(...engine.runCohortAndFinancials(v79, computeUnitEconomics(v79)).monthly.slice(12, 24).map((r) => r.operatingNetProfit));
    if (y2Min < -1e-4) failures.push({ gate: 'GATE30_WINDOW_FORWARD_FAIL', calA, y2Min });
    gate30FeasibleVerified++;
  }
  // Infeasible 61-day trial T67: verify solver reports infeasible AND probes confirm negative worst month
  const s67 = cloneInputs(s79);
  s67.funnel.trialDays = 61; s67.skus.annual.price = 1.03; s67.skus.annual.introPrice = 1.03;
  s67.economics.commissionMode = 'custom'; s67.economics.customCommissionRate = 0; s67.economics.enableSmallBizCap = false;
  s67.economics.monthlyPayroll = 3000;
  const o67 = runModel(s67);
  if (o67.reverseSeek.steadyState.sustainedCalendarL3Feasible) {
    failures.push({ gate: 'GATE30_FALSE_CALENDAR_FEASIBLE', ss: o67.reverseSeek.steadyState });
  } else {
    gate30InfeasibleVerified++;
  }
}

// =========================================================================
// GATE 31: Comprehensive Conditional Financial Field Deletion Audit (R9-G31 / T91!)
checkpoint('GATE 31');
// =========================================================================
let gate31Checked = 0;
{
  const base = cloneInputs(PRESETS[1].inputs);
  base.funnel.mode = 'direct';
  base.funnel.trialDays = 7;
  base.funnel.directModeTrialStartRate = 0.5;
  const sectionDeletions = ['acquisition', 'funnel', 'skus', 'economics', 'tokenEconomy', 'secondary', 'targets'];
  for (const sec of sectionDeletions) {
    const m = cloneInputs(base);
    delete m[sec];
    const r = engine.validateAndSanitizeInputs(m);
    if (r.ok || runModel(r.inputs).totals.totalNetRevenue > 0) failures.push({ gate: 'GATE31_DEL_SECTION', sec });
    gate31Checked++;
  }
  const acqDel = ['baseCpi', 'scaleCpiElasticity', 'organicShareStart', 'organicShareEnd', 'organicRampMonths', 'organicQualityMultiplier', 'monthlySpendSchedule'];
  for (const f of acqDel) {
    const m = cloneInputs(base);
    delete m.acquisition[f];
    const r = engine.validateAndSanitizeInputs(m);
    if (r.ok || runModel(r.inputs).totals.totalNetRevenue > 0) failures.push({ gate: 'GATE31_DEL_ACQ', f });
    gate31Checked++;
  }
  const funnelDel = ['mode', 'directPaidCvr', 'trialDays', 'directModeTrialStartRate', 'scaleCvrDilution'];
  for (const f of funnelDel) {
    const m = cloneInputs(base);
    delete m.funnel[f];
    const r = engine.validateAndSanitizeInputs(m);
    if (r.ok || runModel(r.inputs).totals.totalNetRevenue > 0) failures.push({ gate: 'GATE31_DEL_FUNNEL', f });
    gate31Checked++;
  }
  for (const f of ['renewalModel', 'initialRefundOverride', 'periodDays', 'price', 'introPrice']) {
    const m = cloneInputs(base);
    delete m.skus.monthly[f];
    const r = engine.validateAndSanitizeInputs(m);
    if (r.ok || runModel(r.inputs).totals.totalNetRevenue > 0) failures.push({ gate: 'GATE31_DEL_SKU', f });
    gate31Checked++;
  }
  for (const f of ['storePayoutLagDays', 'iaaPayoutLagDays', 'adPaymentLagDays', 'monthlyFixedInfra', 'preLaunchSunkCost', 'monthlyKolBudget', 'launchKolBudget', 'creativeAgencyPercent']) {
    const m = cloneInputs(base);
    delete m.economics[f];
    const r = engine.validateAndSanitizeInputs(m);
    if (r.ok || runModel(r.inputs).totals.totalNetRevenue > 0) failures.push({ gate: 'GATE31_DEL_ECON', f });
    gate31Checked++;
  }
}

// =========================================================================
// GATE 32: Exact Integer Rational Period Calendar Identity D_{k+L} - D_k === N (R9-G32 / T92!)
checkpoint('GATE 32');
// =========================================================================
let gate32Checked = 0;
for (const [pDays, expN, expL] of [
  [30.33, 3033, 100],
  [30.417, 30417, 1000],
  [30.00005, 600001, 20000],
  [365 / 12, 365, 12],
  [365 / 4, 365, 4],
  [182.5, 365, 2],
  [730, 730, 1],
]) {
  const rat = engine.detectExactRationalPeriod(pDays);
  if (!rat || rat.N !== expN || rat.L !== expL) {
    failures.push({ gate: 'GATE32_RAT_DETECT', pDays, rat, expN, expL });
  } else {
    for (const k of [0, 1, 7, 50, 8450, 12345, 50000]) {
      const diff = engine.computeExactCycleDay(k + expL, pDays, rat) - engine.computeExactCycleDay(k, pDays, rat);
      if (diff !== expN) failures.push({ gate: 'GATE32_PERIOD_DRIFT', pDays, k, diff, expN });
      gate32Checked++;
    }
  }
}

// =========================================================================
// GATE 33: Ultra-High-Denominator & Sparse-Jump Period Accuracy vs Independent Long Recurrence (R9-G33 / T93!)
checkpoint('GATE 33');
// =========================================================================
let gate33MaxErr = 0;
{
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 0.4; s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0;
  s.acquisition.scaleCpiElasticity = 0; s.funnel.scaleCvrDilution = 0;
  s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 1; s.funnel.directModeTrialStartRate = 0; s.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; }
  s.skus.monthly.enabled = true; s.skus.monthly.mixPercent = 100; s.skus.monthly.periodDays = 30.00005;
  s.skus.monthly.price = 900.0015; s.skus.monthly.introPrice = 900.0015;
  s.skus.monthly.renewalModel = 'power_law';
  s.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 256, retention: 0.4 }];
  s.economics.commissionMode = 'custom'; s.economics.customCommissionRate = 0; s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0; s.economics.renewalRefundRate = 0.00002; s.economics.annualRefundUplift = 0;
  s.economics.refundRevokesSubscriptionRate = 1; s.economics.refundServiceUsageRatio = 0;
  s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = 912.5;
  s.economics.retentionDefinition = 'observed_gross';
  s.economics.monthlyPayroll = 100; s.economics.monthlyFixedInfra = 0; s.economics.monthlyKolBudget = 0; s.economics.launchKolBudget = 0; s.economics.creativeAgencyPercent = 0;
  s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0; s.tokenEconomy.enabled = false;
  const o93 = runModel(s);
  const err93 = Math.abs(o93.unitEconomics.matureMetrics.contributionLtvPerPaid - 0.346936784);
  gate33MaxErr = Math.max(gate33MaxErr, err93);
  if (err93 > 1e-4 || o93.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE33_ULTRA_HIGH_DENOM', ltv: o93.unitEconomics.matureMetrics.contributionLtvPerPaid, canScale: o93.reverseSeek.steadyState.canScaleToBreakeven });
  }
  // Sparse-jump period 30.000005 (L = 200,000 > 50,000!) verified against independent recurrence!
  const sSparse = cloneInputs(s);
  sSparse.skus.monthly.periodDays = 30.000005;
  sSparse.skus.monthly.price = 900.00015;
  sSparse.skus.monthly.introPrice = 900.00015;
  let indLtv = 0;
  let prevE = 1;
  for (let k = 0; k < 1400000; k++) {
    const e = k === 0 ? 1 : 0.99998 * Math.min(prevE, 0.8 * Math.pow(k, -0.125));
    const dSpan = Math.round((k + 1) * 30.000005) - Math.round(k * 30.000005);
    indLtv += e * (900.00015 - 30 * dSpan);
    prevE = e;
    if (k > 100000 && e < 1e-13) break;
  }
  const oSparse = runModel(sSparse);
  const errSparse = Math.abs(oSparse.unitEconomics.matureMetrics.contributionLtvPerPaid - indLtv);
  gate33MaxErr = Math.max(gate33MaxErr, errSparse);
  if (errSparse > 1e-3 || !oSparse.unitEconomics.matureMetrics.matureTailConverged) {
    failures.push({ gate: 'GATE33_SPARSE_JUMP_MISMATCH', eng: oSparse.unitEconomics.matureMetrics.contributionLtvPerPaid, indLtv, errSparse });
  }
}

// =========================================================================
// GATE 34: All 12 Launch Months × BOTH Google Play AND Apple Small Biz Cap Forward Daily Alignment (24 Combos! R9-G34 & R10-G34!)
checkpoint('GATE 34');
// =========================================================================
let gate34Checked = 0;
for (const mode of ['google_play', 'apple_small_biz']) {
  for (let launchM = 1; launchM <= 12; launchM++) {
    const s = cloneInputs(PRESETS[0].inputs);
    s.horizonMonths = 24;
    s.acquisition.baseCpi = 1; s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0;
    s.acquisition.scaleCpiElasticity = 0; s.funnel.scaleCvrDilution = 0;
    s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 0; s.funnel.directModeTrialStartRate = 0; s.funnel.trialDays = 0;
    for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; }
    s.economics.commissionMode = mode; s.economics.enableSmallBizCap = true;
    s.economics.launchMonthOfYear = launchM; s.economics.priorCalendarYearProceeds = 0; s.economics.priorYearQualifiedSmallBiz = true;
    s.economics.taxRate = 0; s.economics.initialRefundRate = 0; s.economics.renewalRefundRate = 0; s.economics.annualRefundUplift = 0;
    s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = 0;
    s.economics.monthlyPayroll = 61800; s.economics.monthlyFixedInfra = 0; s.economics.monthlyKolBudget = 0; s.economics.launchKolBudget = 0; s.economics.creativeAgencyPercent = 0;
    s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0;
    s.tokenEconomy.enabled = true; s.tokenEconomy.costInputMode = 'blended'; s.tokenEconomy.blendedCostPer1MTokens = 1;
    s.tokenEconomy.packsEnabled = true; s.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    s.tokenEconomy.packUtilizationRate = 1; s.tokenEconomy.packRefundRate = 0; s.tokenEconomy.packsPerTransaction = 1;
    s.tokenEconomy.subTopUpMonthlyBuyRate = 0; s.tokenEconomy.paygBuyerCvr = 1;
    s.tokenEconomy.paygInitialPacks = 0; s.tokenEconomy.paygMonthlyRepeatRate = 1; s.tokenEconomy.paygRepeatPacksPerMonth = 1; s.tokenEconomy.paygRepeatDecay = 0;
    const out = runModel(s);
    const centA = out.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget;
    if (!out.reverseSeek.steadyState.sustainedCalendarL3Feasible || centA === null) {
      failures.push({ gate: 'GATE34_LAUNCH_MONTH_INFEASIBLE', mode, launchM });
    } else {
      const ver = cloneInputs(s); ver.acquisition.monthlySpendSchedule = new Array(24).fill(centA);
      const y2Min = Math.min(...engine.runCohortAndFinancials(ver, computeUnitEconomics(ver)).monthly.slice(12, 24).map((r) => r.operatingNetProfit));
      if (y2Min < -1e-2) failures.push({ gate: 'GATE34_LAUNCH_MONTH_DEFICIT', mode, launchM, centA, y2Min });
    }
    gate34Checked++;
  }
}

// =========================================================================
// GATE 35: 365-Day Residue-Grouped Tail Folding Across Semi-Annual (182.5d), Annual (365d), Biennial (730d) & Triennial (1095d) (R9-G35 / T95!)
checkpoint('GATE 35');
// =========================================================================
let gate35Checked = 0;
for (const [pDays, price, cogs, payroll, expectFeasible] of [
  [182.5, 6.01, 1, 100, false],
  [182.5, 6.08, 1, 100, true],
  [365, 12.17, 1, 100, false],
  [730, 24.35, 1, 6935, false],
  [1095, 36.52, 1, 100, false],
]) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 1; s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0;
  s.acquisition.scaleCpiElasticity = 0; s.funnel.scaleCvrDilution = 0;
  s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 1; s.funnel.directModeTrialStartRate = 0; s.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; }
  s.skus.annual.enabled = true; s.skus.annual.mixPercent = 100; s.skus.annual.periodDays = pDays;
  s.skus.annual.price = price; s.skus.annual.introPrice = price;
  s.skus.annual.renewalModel = 'cliff_decay'; s.skus.annual.r1 = 1; s.skus.annual.decayRate = 0.995;
  s.economics.commissionMode = 'custom'; s.economics.customCommissionRate = 0; s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0; s.economics.renewalRefundRate = 0; s.economics.annualRefundUplift = 0;
  s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = cogs;
  s.economics.monthlyPayroll = payroll; s.economics.monthlyFixedInfra = 0; s.economics.monthlyKolBudget = 0; s.economics.launchKolBudget = 0; s.economics.creativeAgencyPercent = 0;
  s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0; s.tokenEconomy.enabled = false;
  const out = runModel(s);
  if (out.reverseSeek.steadyState.sustainedCalendarL3Feasible !== expectFeasible) {
    failures.push({ gate: 'GATE35_PERIOD_RESIDUE_MISMATCH', pDays, got: out.reverseSeek.steadyState.sustainedCalendarL3Feasible, expectFeasible });
  }
  gate35Checked++;
}

// =========================================================================
// GATE 36: Exact Un-padded Budget Forward Verification (NO +$1 crutch! Tests exact calA & safeCentBudget!) (R9-G36 / T100!)
checkpoint('GATE 36');
// =========================================================================
let gate36Checked = 0;
{
  const s79 = cloneInputs(PRESETS[0].inputs);
  s79.horizonMonths = 24; s79.acquisition.baseCpi = 1; s79.acquisition.organicShareStart = 0; s79.acquisition.organicShareEnd = 0;
  s79.acquisition.scaleCpiElasticity = 0; s79.funnel.scaleCvrDilution = 0;
  s79.funnel.mode = 'direct'; s79.funnel.directPaidCvr = 1; s79.funnel.directModeTrialStartRate = 1; s79.funnel.trialDays = 7;
  for (const id of SKU_ORDER) { s79.skus[id].enabled = false; s79.skus[id].mixPercent = 0; s79.skus[id].initialRefundOverride = null; s79.skus[id].r1 = 0; s79.skus[id].decayRate = 0; }
  s79.skus.annual.enabled = true; s79.skus.annual.mixPercent = 100; s79.skus.annual.price = 1.3; s79.skus.annual.introPrice = 1.3;
  s79.economics.commissionMode = 'apple_small_biz'; s79.economics.enableSmallBizCap = true;
  s79.economics.priorYearQualifiedSmallBiz = true; s79.economics.priorCalendarYearProceeds = 0; s79.economics.launchMonthOfYear = 1;
  s79.economics.taxRate = 0; s79.economics.initialRefundRate = 0; s79.economics.renewalRefundRate = 0; s79.economics.annualRefundUplift = 0;
  s79.economics.freeUserCogsPerInstall = 0; s79.economics.paidSubMonthlyCogs = 0; s79.economics.monthlyPayroll = 7000;
  s79.economics.monthlyFixedInfra = 0; s79.economics.monthlyKolBudget = 0; s79.economics.launchKolBudget = 0; s79.economics.creativeAgencyPercent = 0;
  s79.secondary.consumableMonthlyArppu = 0; s79.secondary.freeUserIaaMonthlyArpu = 0; s79.tokenEconomy.enabled = false;
  const o79 = runModel(s79);
  const exactA = o79.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend;
  const centA = o79.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget;
  if (centA !== 72401.72 || exactA === null) {
    failures.push({ gate: 'GATE36_CENT_BUDGET', exactA, centA });
  } else {
    for (const testA of [exactA, centA]) {
      const v = cloneInputs(s79); v.acquisition.monthlySpendSchedule = new Array(24).fill(testA);
      const y2Min = Math.min(...engine.runCohortAndFinancials(v, computeUnitEconomics(v)).monthly.slice(12, 24).map((r) => r.operatingNetProfit));
      if (y2Min < -1e-4) failures.push({ gate: 'GATE36_EXACT_BUDGET_NEG', testA, y2Min });
      gate36Checked++;
    }
  }
}

// =========================================================================
// GATE 37: Real Binary XLSX Sheet 2 + Safe CPI Endpoint Verification ($0.1051, $0.01999, T83 Narrow Interval!) (R9-G37 / T104!)
checkpoint('GATE 37');
// =========================================================================
let gate37Checked = 0;
for (const [price, expectedSafe] of [[0.1051, 0.10], [0.01999, 0.0199], [0.005, 0.005]]) {
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 1; s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0;
  s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 1; s.funnel.directModeTrialStartRate = 0; s.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; s.skus[id].r1 = 0; s.skus[id].decayRate = 0; }
  s.skus.annual.enabled = true; s.skus.annual.mixPercent = 100; s.skus.annual.price = price; s.skus.annual.introPrice = price;
  s.economics.commissionMode = 'custom'; s.economics.customCommissionRate = 0; s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0; s.economics.renewalRefundRate = 0; s.economics.annualRefundUplift = 0;
  s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = 0;
  s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0; s.tokenEconomy.enabled = false;
  s.targets.targetNetRoi = 1.0; s.targets.evaluationWindowDays = 90;
  const out = runModel(s);
  const wbBin = XLSX.read(XLSX.write(exMod.exports.buildModelWorkbook(s, out), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const s2 = XLSX.utils.sheet_to_json(wbBin.Sheets['2_单客UE与反向倒推'], { header: 1 });
  const cpiCell = Number(s2.find((r) => r[0] === '最大可承受 CPI (纯买量)')?.[1]);
  if (Math.abs(cpiCell - expectedSafe) > 1e-9 || cpiCell > price + 1e-12) {
    failures.push({ gate: 'GATE37_XLSX_SAFE_CPI', price, expectedSafe, cpiCell });
  }
  gate37Checked++;
}

// =========================================================================
// GATE 38: Extreme Tiny-Prob / Huge-Dollar Stress + Full ModelOutput Deep Finiteness Walk! (R9-G38 / T98, T105, T107!)
checkpoint('GATE 38');
// =========================================================================
let gate38NodesScanned = 0;
{
  const s107 = cloneInputs(PRESETS[0].inputs);
  s107.acquisition.baseCpi = 1; s107.acquisition.monthlySpendSchedule = new Array(24).fill(0); s107.acquisition.monthlySpendSchedule[0] = 100;
  s107.acquisition.organicShareStart = 0; s107.acquisition.organicShareEnd = 0;
  s107.funnel.mode = 'direct'; s107.funnel.directPaidCvr = 0; s107.funnel.directModeTrialStartRate = 0; s107.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s107.skus[id].enabled = false; s107.skus[id].mixPercent = 0; s107.skus[id].initialRefundOverride = null; }
  s107.economics.commissionMode = 'custom'; s107.economics.customCommissionRate = 0; s107.economics.taxRate = 0;
  s107.economics.initialRefundRate = 0; s107.economics.renewalRefundRate = 0; s107.economics.annualRefundUplift = 0;
  s107.economics.freeUserCogsPerInstall = 0; s107.economics.paidSubMonthlyCogs = 0; s107.economics.monthlyPayroll = 0; s107.economics.monthlyFixedInfra = 0;
  s107.secondary.consumableMonthlyArppu = 0; s107.secondary.freeUserIaaMonthlyArpu = 0;
  s107.tokenEconomy.enabled = true; s107.tokenEconomy.costInputMode = 'blended'; s107.tokenEconomy.blendedCostPer1MTokens = 1;
  s107.tokenEconomy.packsEnabled = true; s107.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
  s107.tokenEconomy.packUtilizationRate = 1; s107.tokenEconomy.packRefundRate = 0; s107.tokenEconomy.packsPerTransaction = 1;
  s107.tokenEconomy.paygBuyerCvr = 1; s107.tokenEconomy.paygInitialPacks = 0;
  s107.tokenEconomy.paygMonthlyRepeatRate = 1e-309; s107.tokenEconomy.paygRepeatDecay = 0; s107.tokenEconomy.paygRepeatPacksPerMonth = 1;
  const out107 = runModel(s107);
  const walk = (v, p) => {
    gate38NodesScanned++;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) failures.push({ gate: 'GATE38_NON_FINITE', path: p, value: String(v) });
      return;
    }
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) walk(v[i], `${p}[${i}]`); return; }
    if (v && typeof v === 'object') { for (const [k, val] of Object.entries(v)) walk(val, `${p}.${k}`); }
  };
  walk(out107, 'out107');
  walk(computeUnitEconomics(s107, { maxCurveDay: 90, lightweightTargetOnly: true }), 'lw107');
}

// =========================================================================
// GATE 39: Discrete Cent-Feasible Calendar Domain & Non-Linear Kink Peak Discovery (R10-G39 / T108, T110, T111!)
checkpoint('GATE 39');
// =========================================================================
let gate39Checked = 0;
{
  const makeZ = () => {
    const m = cloneInputs(PRESETS[0].inputs);
    m.horizonMonths = 24;
    m.acquisition.baseCpi = 1; m.acquisition.monthlySpendSchedule = new Array(24).fill(0);
    m.acquisition.scaleCpiElasticity = 0; m.acquisition.organicShareStart = 0; m.acquisition.organicShareEnd = 0; m.acquisition.organicQualityMultiplier = 1;
    m.funnel.mode = 'direct'; m.funnel.directPaidCvr = 1; m.funnel.directModeTrialStartRate = 0; m.funnel.trialDays = 0; m.funnel.scaleCvrDilution = 0;
    for (const id of SKU_ORDER) { m.skus[id].enabled = false; m.skus[id].mixPercent = 0; m.skus[id].r1 = 0; m.skus[id].decayRate = 0; m.skus[id].renewalModel = 'cliff_decay'; m.skus[id].initialRefundOverride = null; }
    m.economics.taxRate = 0; m.economics.initialRefundRate = 0; m.economics.renewalRefundRate = 0; m.economics.annualRefundUplift = 0;
    m.economics.commissionMode = 'custom'; m.economics.customCommissionRate = 0; m.economics.enableYear2FeeDrop = false; m.economics.enableSmallBizCap = false;
    m.economics.priorYearQualifiedSmallBiz = true; m.economics.priorCalendarYearProceeds = 0; m.economics.launchMonthOfYear = 1;
    m.economics.freeUserCogsPerInstall = 0; m.economics.paidSubMonthlyCogs = 0; m.economics.monthlyPayroll = 0; m.economics.monthlyFixedInfra = 0;
    m.economics.preLaunchSunkCost = 0; m.economics.monthlyKolBudget = 0; m.economics.launchKolBudget = 0; m.economics.creativeAgencyPercent = 0;
    m.secondary.consumableMonthlyArppu = 0; m.secondary.freeUserIaaMonthlyArpu = 0; m.secondary.freeUserAvgActiveMonths = 0;
    m.tokenEconomy.enabled = false; m.tokenEconomy.packsEnabled = false; m.tokenEconomy.freeInstallGrantTokensK = 0; m.tokenEconomy.trialExtraTokensK = 0; m.tokenEconomy.subMonthlyTokensM = 0; m.tokenEconomy.subTopUpMonthlyBuyRate = 0; m.tokenEconomy.paygBuyerCvr = 0; m.tokenEconomy.paygInitialPacks = 0; m.tokenEconomy.paygMonthlyRepeatRate = 0; m.tokenEconomy.paygRepeatDecay = 0; m.tokenEconomy.paygRepeatPacksPerMonth = 0; m.tokenEconomy.packRefundRate = 0; m.tokenEconomy.packsPerTransaction = 1;
    return m;
  };
  const s108 = makeZ();
  s108.economics.commissionMode = 'apple_small_biz'; s108.economics.enableSmallBizCap = true; s108.economics.monthlyPayroll = 73529.41;
  s108.skus.annual.enabled = true; s108.skus.annual.mixPercent = 100; s108.skus.annual.price = 10; s108.skus.annual.introPrice = 10;
  const o108 = runModel(s108);
  if (o108.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget !== 12254.91) {
    failures.push({ gate: 'GATE39_APPLE_CENT_CLIFF', got: o108.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget });
  }
  gate39Checked++;

  const s110 = makeZ();
  s110.acquisition.monthlySpendSchedule = [10000, ...new Array(23).fill(20000)];
  s110.funnel.trialDays = 61; s110.funnel.directModeTrialStartRate = 1; s110.funnel.scaleCvrDilution = 0.5;
  s110.skus.annual.enabled = true; s110.skus.annual.mixPercent = 100; s110.skus.annual.price = 1.03; s110.skus.annual.introPrice = 1.03;
  s110.tokenEconomy.enabled = true; s110.tokenEconomy.costInputMode = 'blended'; s110.tokenEconomy.blendedCostPer1MTokens = 1;
  s110.tokenEconomy.packsEnabled = true; s110.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 4, tokensM: 1 }];
  s110.tokenEconomy.packUtilizationRate = 1; s110.tokenEconomy.paygBuyerCvr = 1; s110.tokenEconomy.paygInitialPacks = 1;
  const o110 = runModel(s110);
  if (o110.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget !== 10016.17) {
    failures.push({ gate: 'GATE39_T110_ZERO_FIXED_NONLINEAR', got: o110.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget });
  }
  gate39Checked++;

  const s111 = makeZ();
  s111.acquisition.monthlySpendSchedule = new Array(24).fill(100000); s111.economics.monthlyPayroll = 99950;
  s111.funnel.mode = 'funnel'; s111.funnel.paywallViewRate = 0.2; s111.funnel.directBuyRate = 0.198;
  s111.funnel.trialStartRate = 0.004; s111.funnel.trialToPaidRate = 0.5; s111.funnel.trialDays = 7; s111.funnel.scaleCvrDilution = 0.6;
  s111.skus.annual.enabled = true; s111.skus.annual.mixPercent = 100; s111.skus.annual.price = 50; s111.skus.annual.introPrice = 50;
  const o111 = runModel(s111);
  if (o111.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget !== 99965.05) {
    failures.push({ gate: 'GATE39_REFSPEND_KINK', got: o111.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget });
  }
  gate39Checked++;
}

// =========================================================================
// GATE 40: Exact Retention-Weighted Phase Tails (365.001/365.1/7d) & Exact Integer Y2 Fee-Drop Date (729/22d)! (R10-G40 / T109 & T112!)
checkpoint('GATE 40');
// =========================================================================
let gate40Checked = 0;
{
  for (const [pDays, price, trialDays] of [[365.001, 0.1023, 30], [365.1, 0.101413, 30], [7, 0.1013891, 0]]) {
    const s = cloneInputs(PRESETS[0].inputs);
    s.acquisition.baseCpi = 1000; s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0; s.acquisition.scaleCpiElasticity = 0;
    s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 1; s.funnel.trialDays = trialDays; s.funnel.directModeTrialStartRate = trialDays > 0 ? 1 : 0; s.funnel.scaleCvrDilution = 0;
    for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].initialRefundOverride = null; }
    s.skus.monthly.enabled = true; s.skus.monthly.mixPercent = 100; s.skus.monthly.periodDays = pDays;
    s.skus.monthly.price = price; s.skus.monthly.introPrice = price; s.skus.monthly.renewalModel = 'power_law';
    s.skus.monthly.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
    s.economics.commissionMode = 'custom'; s.economics.customCommissionRate = 0; s.economics.taxRate = 0;
    s.economics.initialRefundRate = 0; s.economics.renewalRefundRate = 0.0001; s.economics.annualRefundUplift = 0; s.economics.refundRevokesSubscriptionRate = 1;
    s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = 0; s.economics.monthlyPayroll = 100; s.economics.monthlyFixedInfra = 0; s.economics.monthlyKolBudget = 0; s.economics.creativeAgencyPercent = 0;
    s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0; s.tokenEconomy.enabled = false;
    if (runModel(s).reverseSeek.steadyState.sustainedCalendarL3Feasible) {
      failures.push({ gate: 'GATE40_PHASE_TAIL_FALSE_FEASIBLE', pDays });
    }
    gate40Checked++;
  }
  const s112 = cloneInputs(PRESETS[0].inputs);
  s112.acquisition.baseCpi = 74.5; s112.acquisition.organicShareStart = 0; s112.acquisition.organicShareEnd = 0; s112.acquisition.scaleCpiElasticity = 0;
  s112.funnel.mode = 'direct'; s112.funnel.directPaidCvr = 1; s112.funnel.trialDays = 0; s112.funnel.scaleCvrDilution = 0;
  for (const id of SKU_ORDER) { s112.skus[id].enabled = false; s112.skus[id].mixPercent = 0; s112.skus[id].initialRefundOverride = null; }
  s112.skus.monthly.enabled = true; s112.skus.monthly.mixPercent = 100; s112.skus.monthly.periodDays = 729 / 22;
  s112.skus.monthly.price = 10; s112.skus.monthly.introPrice = 10; s112.skus.monthly.renewalModel = 'cliff_decay'; s112.skus.monthly.r1 = 0.9; s112.skus.monthly.decayRate = 0.9;
  s112.economics.commissionMode = 'apple_standard'; s112.economics.enableYear2FeeDrop = true; s112.economics.taxRate = 0;
  s112.economics.initialRefundRate = 0; s112.economics.renewalRefundRate = 0; s112.economics.annualRefundUplift = 0;
  s112.economics.freeUserCogsPerInstall = 0; s112.economics.paidSubMonthlyCogs = 0; s112.economics.monthlyPayroll = 1000; s112.economics.monthlyFixedInfra = 0; s112.economics.monthlyKolBudget = 0; s112.economics.creativeAgencyPercent = 0;
  s112.secondary.consumableMonthlyArppu = 0; s112.secondary.freeUserIaaMonthlyArpu = 0; s112.tokenEconomy.enabled = false;
  const err112 = Math.abs(runModel(s112).unitEconomics.matureMetrics.contributionLtvPerPaid - (70 + 15 * Math.pow(0.9, 11)));
  if (err112 > 1e-7) failures.push({ gate: 'GATE40_Y2_FEE_DATE', err112 });
  gate40Checked++;
}

// =========================================================================
// GATE 41: Log-Space Probability Upper Bounds, Harmonic Cancellation-Free Damping & High-Denom Pure Power-Law (R10-G41 / T114, T115, T116, T119!)
checkpoint('GATE 41');
// =========================================================================
let gate41Checked = 0;
{
  const s114 = cloneInputs(PRESETS[0].inputs);
  s114.acquisition.baseCpi = 20.5; s114.acquisition.organicShareStart = 0; s114.acquisition.organicShareEnd = 0; s114.acquisition.scaleCpiElasticity = 0;
  s114.funnel.mode = 'direct'; s114.funnel.directPaidCvr = 1; s114.funnel.trialDays = 0; s114.funnel.scaleCvrDilution = 0;
  for (const id of SKU_ORDER) { s114.skus[id].enabled = false; s114.skus[id].mixPercent = 0; s114.skus[id].initialRefundOverride = null; }
  s114.skus.monthly.enabled = true; s114.skus.monthly.mixPercent = 100; s114.skus.monthly.periodDays = 30;
  s114.skus.monthly.price = 10; s114.skus.monthly.introPrice = 10; s114.skus.monthly.renewalModel = 'power_law';
  s114.skus.monthly.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: Math.pow(2, -6.6) }];
  s114.economics.commissionMode = 'custom'; s114.economics.customCommissionRate = 0; s114.economics.taxRate = 0;
  s114.economics.initialRefundRate = 0; s114.economics.renewalRefundRate = 1e-14; s114.economics.annualRefundUplift = 0; s114.economics.refundRevokesSubscriptionRate = 1;
  s114.economics.retentionDefinition = 'observed_gross'; s114.economics.freeUserCogsPerInstall = 0; s114.economics.paidSubMonthlyCogs = 0;
  s114.economics.monthlyPayroll = 100; s114.economics.monthlyFixedInfra = 0; s114.economics.monthlyKolBudget = 0; s114.economics.creativeAgencyPercent = 0;
  s114.secondary.consumableMonthlyArppu = 0; s114.secondary.freeUserIaaMonthlyArpu = 0; s114.tokenEconomy.enabled = false;
  const o114 = runModel(s114);
  if (o114.unitEconomics.matureMetrics.contributionLtvPerPaid > 20.11161015 || o114.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE41_OBSERVED_UPPER_BOUND', ltv: o114.unitEconomics.matureMetrics.contributionLtvPerPaid });
  }
  gate41Checked++;

  const s115 = cloneInputs(s114);
  s115.funnel.directPaidCvr = 1e-12;
  s115.economics.retentionDefinition = 'conditional_net'; s115.economics.renewalRefundRate = 0;
  s115.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.4 }];
  const o115 = runModel(s115);
  if (o115.unitEconomics.matureMetrics.matureTailConverged || o115.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE41_TINY_CVR_DIVERGENT', conv: o115.unitEconomics.matureMetrics.matureTailConverged });
  }
  gate41Checked++;

  const s116 = cloneInputs(s114);
  s116.economics.retentionDefinition = 'conditional_net'; s116.economics.renewalRefundRate = 1e-15;
  s116.skus.monthly.price = 1; s116.skus.monthly.introPrice = 1;
  s116.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.4 }];
  const o116 = runModel(s116);
  if (!o116.unitEconomics.matureMetrics.matureTailConverged || Math.abs(o116.unitEconomics.matureMetrics.contributionLtvPerPaid - (1 - 0.8 * Math.log(1e-15))) > 1e-11) {
    failures.push({ gate: 'GATE41_HARMONIC_1E15', ltv: o116.unitEconomics.matureMetrics.contributionLtvPerPaid, conv: o116.unitEconomics.matureMetrics.matureTailConverged });
  }
  gate41Checked++;

  const s119 = cloneInputs(s114);
  s119.acquisition.baseCpi = 100; s119.economics.retentionDefinition = 'conditional_net'; s119.economics.renewalRefundRate = 0;
  s119.economics.paidSubMonthlyCogs = 1000; s119.skus.monthly.periodDays = 30.4167; s119.skus.monthly.price = 1200; s119.skus.monthly.introPrice = 1200;
  s119.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) }];
  const o119 = runModel(s119);
  if (!o119.unitEconomics.matureMetrics.matureTailConverged || Math.abs((o119.reverseSeek.steadyState.minMonthlyAdSpend ?? 0) - 5.574317) > 0.01) {
    failures.push({ gate: 'GATE41_HIGH_DENOM_PURE_PL', conv: o119.unitEconomics.matureMetrics.matureTailConverged, spend: o119.reverseSeek.steadyState.minMonthlyAdSpend });
  }
  gate41Checked++;
}

// =========================================================================
// GATE 42: Additional Conditional Schema Mutations + Tiny Friction / Tiny IAA / Dimensionless L1 ROI (R10-G42 / T113, T117, T118, T123!)
checkpoint('GATE 42');
// =========================================================================
let gate42Checked = 0;
{
  const mA = cloneInputs(PRESETS[0].inputs); mA.economics.commissionMode = 'custom'; mA.economics.customCommissionRate = 0.3; delete mA.economics.enableYear2FeeDrop;
  if (engine.validateAndSanitizeInputs(mA).ok) failures.push({ gate: 'GATE42_DEL_CUSTOM_Y2' });
  gate42Checked++;
  const mB = cloneInputs(PRESETS[0].inputs); delete mB.horizonMonths;
  if (engine.validateAndSanitizeInputs(mB).ok) failures.push({ gate: 'GATE42_DEL_HORIZON' });
  gate42Checked++;
  const mC = cloneInputs(PRESETS[1].inputs); mC.secondary.freeUserIaaMonthlyArpu = 5; mC.tokenEconomy.paygInitialPacks = 0; mC.tokenEconomy.paygAdExposureRatio = 0; delete mC.tokenEconomy.paygAdFreeTiming;
  if (engine.validateAndSanitizeInputs(mC).ok) failures.push({ gate: 'GATE42_DEL_ADFREE_TIMING' });
  gate42Checked++;

  // T117: Tiny positive CVR dilution 1e-9 honored
  const s117 = cloneInputs(PRESETS[0].inputs);
  s117.acquisition.baseCpi = 1; s117.acquisition.monthlySpendSchedule = new Array(24).fill(1000);
  s117.acquisition.organicShareStart = 0; s117.acquisition.organicShareEnd = 0; s117.acquisition.scaleCpiElasticity = 0;
  s117.funnel.mode = 'direct'; s117.funnel.directPaidCvr = 1; s117.funnel.trialDays = 0; s117.funnel.scaleCvrDilution = 1e-9;
  for (const id of SKU_ORDER) { s117.skus[id].enabled = false; s117.skus[id].mixPercent = 0; s117.skus[id].r1 = 0; s117.skus[id].decayRate = 0; s117.skus[id].initialRefundOverride = null; }
  s117.skus.annual.enabled = true; s117.skus.annual.mixPercent = 100; s117.skus.annual.price = 1 + 1e-8; s117.skus.annual.introPrice = 1 + 1e-8;
  s117.economics.commissionMode = 'custom'; s117.economics.customCommissionRate = 0; s117.economics.taxRate = 0;
  s117.economics.initialRefundRate = 0; s117.economics.renewalRefundRate = 0; s117.economics.annualRefundUplift = 0;
  s117.economics.freeUserCogsPerInstall = 0; s117.economics.paidSubMonthlyCogs = 0; s117.economics.monthlyPayroll = 100; s117.economics.monthlyFixedInfra = 0; s117.economics.monthlyKolBudget = 0; s117.economics.creativeAgencyPercent = 0;
  s117.secondary.consumableMonthlyArppu = 0; s117.secondary.freeUserIaaMonthlyArpu = 0; s117.tokenEconomy.enabled = false;
  if (runModel(s117).reverseSeek.steadyState.canScaleToBreakeven) failures.push({ gate: 'GATE42_TINY_DILUTION_1E9' });
  gate42Checked++;

  // T118: Tiny IAA 1e-10 honored
  const s118 = cloneInputs(s117); s118.funnel.directPaidCvr = 0; s118.funnel.scaleCvrDilution = 0;
  s118.secondary.freeUserIaaMonthlyArpu = 1e-10; s118.secondary.freeUserAvgActiveMonths = 1;
  s118.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000);
  if (runModel(s118).totals.totalNetRevenue <= 0) failures.push({ gate: 'GATE42_TINY_IAA_1E10' });
  gate42Checked++;

  // T123: L1 dimensionless ROI tolerance blocks 0.9999995
  const s123 = cloneInputs(s117); s123.funnel.scaleCvrDilution = 0;
  s123.skus.annual.price = 0.9999995; s123.skus.annual.introPrice = 0.9999995;
  if (runModel(s123).ladder.l1UnitEconomics.passed) failures.push({ gate: 'GATE42_L1_ROI_EPS' });
  gate42Checked++;
}

// =========================================================================
// GATE 43: Forward Safety of ALL Displayed Limits in Real Binary XLSX (Token Limit, Safe Cent Budget, CPI & CVR)! (R10-G43 / T124!)
checkpoint('GATE 43');
// =========================================================================
let gate43Checked = 0;
{
  const s = cloneInputs(PRESETS[0].inputs);
  s.acquisition.baseCpi = 1; s.acquisition.organicShareStart = 0; s.acquisition.organicShareEnd = 0;
  s.funnel.mode = 'direct'; s.funnel.directPaidCvr = 1; s.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s.skus[id].enabled = false; s.skus[id].mixPercent = 0; s.skus[id].r1 = 0; s.skus[id].decayRate = 0; s.skus[id].initialRefundOverride = null; }
  s.skus.monthly.enabled = true; s.skus.monthly.mixPercent = 100; s.skus.monthly.periodDays = 30; s.skus.monthly.price = 5; s.skus.monthly.introPrice = 5;
  s.economics.commissionMode = 'custom'; s.economics.customCommissionRate = 0; s.economics.taxRate = 0;
  s.economics.initialRefundRate = 0; s.economics.renewalRefundRate = 0; s.economics.annualRefundUplift = 0;
  s.economics.freeUserCogsPerInstall = 0; s.economics.paidSubMonthlyCogs = 0;
  s.secondary.consumableMonthlyArppu = 0; s.secondary.freeUserIaaMonthlyArpu = 0;
  s.tokenEconomy.enabled = true; s.tokenEconomy.costInputMode = 'blended'; s.tokenEconomy.blendedCostPer1MTokens = 1000; s.tokenEconomy.packsEnabled = false;
  const out = runModel(s);
  const wbBin = XLSX.read(XLSX.write(exMod.exports.buildModelWorkbook(s, out), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const s2 = XLSX.utils.sheet_to_json(wbBin.Sheets['2_单客UE与反向倒推'], { header: 1 });
  const tokLim = Number(s2.find((r) => r[0] === '订阅月均 Token 安全红线')?.[1]);
  const probe = cloneInputs(s); probe.tokenEconomy.subMonthlyTokensM = tokLim;
  const fwdContrib = computeUnitEconomics(probe).matureMetrics.contributionLtvPerPaid;
  if (!Number.isFinite(tokLim) || fwdContrib < 0) failures.push({ gate: 'GATE43_TOKEN_LIMIT_OVERSHOOT', tokLim, fwdContrib });
  gate43Checked++;

  // Budget cent safety in XLSX
  const sBud = cloneInputs(s); sBud.tokenEconomy.enabled = false; sBud.economics.monthlyPayroll = 100; sBud.skus.monthly.price = 3; sBud.skus.monthly.introPrice = 3;
  const oBud = runModel(sBud);
  const wbBud = XLSX.read(XLSX.write(exMod.exports.buildModelWorkbook(sBud, oBud), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const s2Bud = XLSX.utils.sheet_to_json(wbBud.Sheets['2_单客UE与反向倒推'], { header: 1 });
  const budVal = Number(s2Bud.find((r) => r[0] === '逐自然月持续 L3 最低月广告费')?.[1]);
  if (!Number.isFinite(budVal) || budVal < 50) failures.push({ gate: 'GATE43_BUDGET_XLSX', budVal });
  gate43Checked++;

  // CPI 0.01999 -> safe 0.0199 in XLSX
  const sCpi = cloneInputs(s); sCpi.targets.targetNetRoi = 1.0; sCpi.tokenEconomy.enabled = false; sCpi.skus.monthly.price = 0.01999; sCpi.skus.monthly.introPrice = 0.01999;
  const oCpi = runModel(sCpi);
  const wbCpi = XLSX.read(XLSX.write(exMod.exports.buildModelWorkbook(sCpi, oCpi), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const s2Cpi = XLSX.utils.sheet_to_json(wbCpi.Sheets['2_单客UE与反向倒推'], { header: 1 });
  const cpiCapVal = Number(s2Cpi.find((r) => r[0] === '最大可承受 CPI (纯买量)')?.[1]);
  const pCpi = cloneInputs(sCpi); pCpi.acquisition.baseCpi = cpiCapVal;
  if (!Number.isFinite(cpiCapVal) || computeUnitEconomics(pCpi).targetWindowMetrics.netContributionRoi < 1 - 1e-12) {
    failures.push({ gate: 'GATE43_CPI_XLSX_OVERSHOOT', cpiCapVal });
  }
  gate43Checked++;

  // CVR 33.333...% -> safe 33.34% in XLSX
  const sCvr = cloneInputs(s); sCvr.targets.targetNetRoi = 1.0; sCvr.tokenEconomy.enabled = false; sCvr.skus.monthly.price = 3; sCvr.skus.monthly.introPrice = 3;
  const oCvr = runModel(sCvr);
  const wbCvr = XLSX.read(XLSX.write(exMod.exports.buildModelWorkbook(sCvr, oCvr), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const s2Cvr = XLSX.utils.sheet_to_json(wbCvr.Sheets['2_单客UE与反向倒推'], { header: 1 });
  const cvrText = String(s2Cvr.find((r) => r[0] === '订阅付费转化率边界')?.[1] ?? '');
  if (!cvrText.includes('33.34%')) failures.push({ gate: 'GATE43_CVR_XLSX', cvrText });
  gate43Checked++;
}

// =========================================================================
// GATE 44: 106-Bit Double-Double Non-Negativity at $1B Spend + Extreme Tiny-Price 1e-309 Full-Tree Finite Sweep! (R10-G44 / T122 & T126!)
checkpoint('GATE 44');
// =========================================================================
let gate44Checked = 0;
let gate44NodesScanned = 0;
{
  const s122 = cloneInputs(PRESETS[0].inputs);
  s122.horizonMonths = 12; s122.acquisition.baseCpi = 0.01;
  s122.acquisition.monthlySpendSchedule = new Array(24).fill(0); s122.acquisition.monthlySpendSchedule[0] = 1_000_000_000;
  s122.acquisition.organicShareStart = 0; s122.acquisition.organicShareEnd = 0; s122.acquisition.scaleCpiElasticity = 0;
  s122.funnel.mode = 'direct'; s122.funnel.directPaidCvr = 1; s122.funnel.trialDays = 0; s122.funnel.scaleCvrDilution = 0;
  for (const id of SKU_ORDER) { s122.skus[id].enabled = false; s122.skus[id].mixPercent = 0; s122.skus[id].initialRefundOverride = null; }
  s122.skus.monthly.enabled = true; s122.skus.monthly.mixPercent = 100; s122.skus.monthly.periodDays = 30;
  s122.skus.monthly.price = 0.01; s122.skus.monthly.introPrice = 0.01; s122.skus.monthly.r1 = 0.1; s122.skus.monthly.decayRate = 0.0001;
  s122.economics.commissionMode = 'custom'; s122.economics.customCommissionRate = 0; s122.economics.taxRate = 0;
  s122.economics.initialRefundRate = 0; s122.economics.renewalRefundRate = 0; s122.economics.annualRefundUplift = 0;
  s122.economics.retentionDefinition = 'observed_gross'; s122.economics.freeUserCogsPerInstall = 0; s122.economics.paidSubMonthlyCogs = 0;
  s122.economics.monthlyPayroll = 0; s122.economics.monthlyFixedInfra = 0; s122.economics.monthlyKolBudget = 0; s122.economics.creativeAgencyPercent = 0;
  s122.secondary.consumableMonthlyArppu = 0; s122.secondary.freeUserIaaMonthlyArpu = 0;
  s122.tokenEconomy.enabled = true; s122.tokenEconomy.costInputMode = 'blended'; s122.tokenEconomy.blendedCostPer1MTokens = 1; s122.tokenEconomy.subMonthlyTokensM = 1;
  s122.tokenEconomy.packsEnabled = true; s122.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 100 }];
  s122.tokenEconomy.packUtilizationRate = 1; s122.tokenEconomy.packRefundRate = 0; s122.tokenEconomy.subTopUpMonthlyBuyRate = 1; s122.tokenEconomy.subTopUpPacksPerBuyer = 1; s122.tokenEconomy.paygBuyerCvr = 0;
  const o122 = runModel(s122);
  if (Math.abs(o122.monthly[7].accruedTokenPackCogs - 1.15876110324349e-5) > 1e-10 || o122.monthly[7].endingDeferredRevenue < 0) {
    failures.push({ gate: 'GATE44_T122_DD_1B', m8Cogs: o122.monthly[7].accruedTokenPackCogs, def: o122.monthly[7].endingDeferredRevenue });
  }
  gate44Checked++;

  const s126 = cloneInputs(PRESETS[0].inputs);
  s126.acquisition.baseCpi = 1; s126.acquisition.monthlySpendSchedule = new Array(24).fill(0); s126.acquisition.monthlySpendSchedule[0] = 100;
  s126.acquisition.organicShareStart = 0; s126.acquisition.organicShareEnd = 0;
  s126.funnel.mode = 'direct'; s126.funnel.directPaidCvr = 0; s126.funnel.trialDays = 0;
  for (const id of SKU_ORDER) { s126.skus[id].enabled = false; s126.skus[id].mixPercent = 0; s126.skus[id].initialRefundOverride = null; }
  s126.economics.commissionMode = 'custom'; s126.economics.customCommissionRate = 0; s126.economics.taxRate = 0;
  s126.economics.initialRefundRate = 0; s126.economics.renewalRefundRate = 0; s126.economics.annualRefundUplift = 0;
  s126.economics.freeUserCogsPerInstall = 0; s126.economics.paidSubMonthlyCogs = 0; s126.economics.monthlyPayroll = 0; s126.economics.monthlyFixedInfra = 0;
  s126.secondary.consumableMonthlyArppu = 0; s126.secondary.freeUserIaaMonthlyArpu = 0;
  s126.tokenEconomy.enabled = true; s126.tokenEconomy.costInputMode = 'blended'; s126.tokenEconomy.blendedCostPer1MTokens = 1;
  s126.tokenEconomy.packsEnabled = true; s126.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1e-309, tokensM: 1 }];
  s126.tokenEconomy.packUtilizationRate = 1; s126.tokenEconomy.packRefundRate = 0; s126.tokenEconomy.packsPerTransaction = 1;
  s126.tokenEconomy.paygBuyerCvr = 1; s126.tokenEconomy.paygInitialPacks = 1; s126.tokenEconomy.paygMonthlyRepeatRate = 0;
  const walk44 = (v, p) => {
    gate44NodesScanned++;
    if (typeof v === 'number') { if (!Number.isFinite(v)) failures.push({ gate: 'GATE44_TINY_PRICE_NONFINITE', path: p, value: String(v) }); return; }
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) walk44(v[i], `${p}[${i}]`); return; }
    if (v && typeof v === 'object') { for (const [k, val] of Object.entries(v)) walk44(val, `${p}.${k}`); }
  };
  walk44(runModel(s126), 'out126');
  walk44(computeUnitEconomics(s126, { maxCurveDay: 90, lightweightTargetOnly: true }), 'lw126');
  gate44Checked++;
}

// =========================================================================
// GATE 45: Cross-Currency Apple Narrow Pocket (CNY 7.17), Unconditional Zero-Fixed Cold-Start & Bounded Intervals (R11-G45 / T127, T128, T129!)
checkpoint('GATE 45');
// =========================================================================
let gate45Checked = 0;
const makeZero11 = () => {
  const m = cloneInputs(PRESETS[0].inputs);
  m.horizonMonths = 24; m.displayCurrency = 'USD'; m.fxRate = 7.2;
  m.acquisition.baseCpi = 1; m.acquisition.monthlySpendSchedule = new Array(24).fill(0);
  m.acquisition.scaleCpiElasticity = 0; m.acquisition.organicShareStart = 0; m.acquisition.organicShareEnd = 0; m.acquisition.organicQualityMultiplier = 1;
  m.funnel.mode = 'direct'; m.funnel.directPaidCvr = 1; m.funnel.directModeTrialStartRate = 0; m.funnel.trialDays = 0; m.funnel.scaleCvrDilution = 0;
  for (const id of SKU_ORDER) { m.skus[id].enabled = false; m.skus[id].mixPercent = 0; m.skus[id].r1 = 0; m.skus[id].decayRate = 0; m.skus[id].renewalModel = 'cliff_decay'; m.skus[id].initialRefundOverride = null; }
  m.economics.taxMode = 'tax_inclusive'; m.economics.taxRate = 0; m.economics.initialRefundRate = 0; m.economics.renewalRefundRate = 0; m.economics.annualRefundUplift = 0;
  m.economics.retentionDefinition = 'conditional_net'; m.economics.refundRevokesSubscriptionRate = 1; m.economics.refundServiceUsageRatio = 0;
  m.economics.commissionMode = 'custom'; m.economics.customCommissionRate = 0; m.economics.web2appFixedFee = 0; m.economics.enableYear2FeeDrop = false; m.economics.enableSmallBizCap = false;
  m.economics.priorYearQualifiedSmallBiz = true; m.economics.priorCalendarYearProceeds = 0; m.economics.launchMonthOfYear = 1;
  m.economics.freeUserCogsPerInstall = 0; m.economics.paidSubMonthlyCogs = 0; m.economics.monthlyPayroll = 0; m.economics.monthlyFixedInfra = 0;
  m.economics.preLaunchSunkCost = 0; m.economics.monthlyKolBudget = 0; m.economics.launchKolBudget = 0; m.economics.creativeAgencyPercent = 0;
  m.economics.storePayoutLagDays = 0; m.economics.iaaPayoutLagDays = 0; m.economics.adPaymentLagDays = 0;
  m.secondary.consumableMonthlyArppu = 0; m.secondary.freeUserIaaMonthlyArpu = 0; m.secondary.freeUserAvgActiveMonths = 0;
  m.tokenEconomy.enabled = false; m.tokenEconomy.packsEnabled = false; m.tokenEconomy.freeInstallGrantTokensK = 0; m.tokenEconomy.trialExtraTokensK = 0; m.tokenEconomy.subMonthlyTokensM = 0; m.tokenEconomy.subTopUpMonthlyBuyRate = 0; m.tokenEconomy.paygBuyerCvr = 0; m.tokenEconomy.paygInitialPacks = 0; m.tokenEconomy.paygMonthlyRepeatRate = 0; m.tokenEconomy.paygRepeatDecay = 0; m.tokenEconomy.paygRepeatPacksPerMonth = 0; m.tokenEconomy.packRefundRate = 0; m.tokenEconomy.packsPerTransaction = 1;
  return m;
};
{
  const s127 = makeZero11();
  s127.displayCurrency = 'CNY'; s127.fxRate = 7.17;
  s127.economics.commissionMode = 'apple_small_biz'; s127.economics.enableSmallBizCap = true; s127.economics.monthlyPayroll = 72700;
  s127.skus.annual.enabled = true; s127.skus.annual.mixPercent = 100; s127.skus.annual.price = 9.22; s127.skus.annual.introPrice = 9.22;
  const o127 = runModel(s127);
  const wb127 = XLSX.read(XLSX.write(exMod.exports.buildModelWorkbook(s127, o127), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const s2_127 = XLSX.utils.sheet_to_json(wb127.Sheets['2_单客UE与反向倒推'], { header: 1 });
  const b15 = s2_127.find((r) => r[0] === '稳态经营打平最低月广告费')?.[1];
  const b16 = s2_127.find((r) => r[0] === '逐自然月持续 L3 最低月广告费')?.[1];
  if (b15 !== 76240.9 || b16 !== 76240.9) failures.push({ gate: 'GATE45_T127_CNY_CLIFF', b15, b16 });
  gate45Checked++;

  const s128 = makeZero11();
  s128.acquisition.monthlySpendSchedule = [10000, ...new Array(23).fill(20000)];
  s128.funnel.trialDays = 61; s128.funnel.directModeTrialStartRate = 1; s128.funnel.scaleCvrDilution = 0.5;
  s128.skus.annual.enabled = true; s128.skus.annual.mixPercent = 100; s128.skus.annual.price = 1.03; s128.skus.annual.introPrice = 1.03;
  s128.tokenEconomy.enabled = true; s128.tokenEconomy.costInputMode = 'blended'; s128.tokenEconomy.blendedCostPer1MTokens = 1;
  s128.tokenEconomy.packsEnabled = true; s128.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 4, tokensM: 1 }];
  s128.tokenEconomy.packUtilizationRate = 1; s128.tokenEconomy.paygBuyerCvr = 1; s128.tokenEconomy.paygInitialPacks = 1;
  const o128 = runModel(s128);
  if (o128.reverseSeek.steadyState.currentYearExecutable || Math.abs((o128.reverseSeek.steadyState.launchYearOperatingProfit ?? 0) - (-16945.117833)) > 1e-2) {
    failures.push({ gate: 'GATE45_T128_ZERO_FIXED_COLD_START', exec: o128.reverseSeek.steadyState.currentYearExecutable, y1: o128.reverseSeek.steadyState.launchYearOperatingProfit });
  }
  gate45Checked++;

  const hi129 = o128.reverseSeek.steadyState.sustainedCalendarL3Intervals[0]?.[1] ?? Infinity;
  const safeHi129 = engine.floorSafeBudget(hi129);
  const s129Pass = cloneInputs(s128);
  s129Pass.acquisition.fixedRefSpend = 10000;
  s129Pass.acquisition.monthlySpendSchedule = new Array(24).fill(safeHi129);
  const s129Lose = cloneInputs(s128);
  s129Lose.acquisition.fixedRefSpend = 10000;
  s129Lose.acquisition.monthlySpendSchedule = new Array(24).fill(Number((safeHi129 + 0.01).toFixed(2)));
  const minPass129 = Math.min(...runModel(s129Pass).monthly.slice(12).map((m) => m.operatingNetProfit));
  const minLose129 = Math.min(...runModel(s129Lose).monthly.slice(12).map((m) => m.operatingNetProfit));
  if (safeHi129 !== 29951.57 || minPass129 <= 0 || minLose129 >= 0) {
    failures.push({ gate: 'GATE45_T129_EXACT_BOUNDED_CENTS', safeHi129, minPass129, minLose129 });
  }
  gate45Checked += 2;
}

// =========================================================================
// GATE 46: Apple 395d Mixed Year-2 Fee Drop & Pure Power-Law Consumables Residue Folding (R11-G46 / T130, T131!)
checkpoint('GATE 46');
// =========================================================================
let gate46Checked = 0;
{
  const s130 = makeZero11();
  s130.economics.commissionMode = 'apple_small_biz'; s130.economics.enableSmallBizCap = true; s130.economics.enableYear2FeeDrop = true;
  s130.economics.launchMonthOfYear = 2; s130.economics.monthlyPayroll = 79000;
  s130.skus.annual.enabled = true; s130.skus.annual.mixPercent = 100; s130.skus.annual.periodDays = 395;
  s130.skus.annual.price = 10; s130.skus.annual.introPrice = 10; s130.skus.annual.r1 = 1; s130.skus.annual.decayRate = 0;
  if (runModel(s130).reverseSeek.steadyState.minMonthlyAdSpendSafeCent !== 5194.98) {
    failures.push({ gate: 'GATE46_T130_APPLE_395D', got: runModel(s130).reverseSeek.steadyState.minMonthlyAdSpendSafeCent });
  }
  gate46Checked++;

  const s131A = makeZero11();
  s131A.acquisition.baseCpi = 0.01; s131A.economics.freeUserCogsPerInstall = 67942.273745; s131A.economics.monthlyPayroll = 7000;
  s131A.secondary.consumableMonthlyArppu = 10000; s131A.skus.monthly.enabled = true; s131A.skus.monthly.mixPercent = 100;
  s131A.skus.monthly.periodDays = 12; s131A.skus.monthly.price = 0; s131A.skus.monthly.introPrice = 0;
  s131A.skus.monthly.renewalModel = 'power_law'; s131A.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.05) }];
  if (runModel(s131A).reverseSeek.steadyState.sustainedCalendarL3Feasible) failures.push({ gate: 'GATE46_T131_12D_CONSUMABLE' });
  gate46Checked++;

  const s131B = makeZero11();
  s131B.acquisition.baseCpi = 0.01; s131B.economics.freeUserCogsPerInstall = 933.7766; s131B.economics.monthlyPayroll = 7000;
  s131B.secondary.consumableMonthlyArppu = 100; s131B.skus.monthly.enabled = true; s131B.skus.monthly.mixPercent = 100;
  s131B.skus.monthly.periodDays = 30; s131B.skus.monthly.price = 0; s131B.skus.monthly.introPrice = 0;
  s131B.skus.monthly.renewalModel = 'power_law'; s131B.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) }];
  if (runModel(s131B).reverseSeek.steadyState.sustainedCalendarL3Feasible) failures.push({ gate: 'GATE46_T131_30D_CONSUMABLE' });
  gate46Checked++;
}

// =========================================================================
// GATE 47: NaN-Free 30.417d/4% Refund, Extreme Damping & Near-Critical Power-Law, Zero-Cancellation Giant Tail (R11-G47 / T132, T133, T134!)
checkpoint('GATE 47');
// =========================================================================
let gate47Checked = 0;
{
  const s132 = makeZero11();
  s132.acquisition.baseCpi = 10; s132.economics.monthlyPayroll = 100; s132.economics.renewalRefundRate = 0.04;
  s132.skus.monthly.enabled = true; s132.skus.monthly.mixPercent = 100; s132.skus.monthly.periodDays = 30.417;
  s132.skus.monthly.price = 10; s132.skus.monthly.introPrice = 10; s132.skus.monthly.renewalModel = 'power_law';
  s132.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  const o132 = runModel(s132);
  if (!Number.isFinite(o132.unitEconomics.matureMetrics.contributionLtvPerPaid) || Math.abs(o132.unitEconomics.matureMetrics.contributionLtvPerPaid - 68.565602935953) > 1e-5) {
    failures.push({ gate: 'GATE47_T132_30417_NAN', ltv: o132.unitEconomics.matureMetrics.contributionLtvPerPaid });
  }
  gate47Checked++;

  const s133A = makeZero11();
  s133A.acquisition.monthlySpendSchedule = new Array(24).fill(100); s133A.economics.monthlyPayroll = 100;
  s133A.economics.retentionDefinition = 'observed_gross'; s133A.economics.renewalRefundRate = 1e-18;
  s133A.skus.monthly.enabled = true; s133A.skus.monthly.mixPercent = 100; s133A.skus.monthly.periodDays = 30;
  s133A.skus.monthly.price = 1; s133A.skus.monthly.introPrice = 1; s133A.skus.monthly.renewalModel = 'power_law';
  s133A.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.4 }];
  const o133A = runModel(s133A);
  if (Math.abs(o133A.unitEconomics.matureMetrics.contributionLtvPerPaid - 35.418998) > 1e-3) {
    failures.push({ gate: 'GATE47_T133A_P1_1E18', ltv: o133A.unitEconomics.matureMetrics.contributionLtvPerPaid });
  }
  gate47Checked++;

  const s133B = makeZero11();
  s133B.acquisition.baseCpi = 8735; s133B.economics.monthlyPayroll = 10;
  s133B.economics.retentionDefinition = 'observed_gross'; s133B.economics.renewalRefundRate = 2e-5;
  s133B.skus.monthly.enabled = true; s133B.skus.monthly.mixPercent = 100; s133B.skus.monthly.periodDays = 30;
  s133B.skus.monthly.price = 800.1; s133B.skus.monthly.introPrice = 800.1; s133B.skus.monthly.renewalModel = 'power_law';
  s133B.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.00000009) }];
  const o133B = runModel(s133B);
  if (Math.abs(o133B.unitEconomics.matureMetrics.contributionLtvPerPaid - 8734.998794) > 1e-3 || o133B.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE47_T133B_NEAR_CRITICAL_P', ltv: o133B.unitEconomics.matureMetrics.contributionLtvPerPaid });
  }
  gate47Checked++;

  const s133C = makeZero11();
  s133C.acquisition.monthlySpendSchedule = new Array(24).fill(100); s133C.economics.monthlyPayroll = 100;
  s133C.economics.renewalRefundRate = 1e-20; s133C.economics.paidSubMonthlyCogs = 1e-8;
  s133C.skus.monthly.enabled = true; s133C.skus.monthly.mixPercent = 100; s133C.skus.monthly.periodDays = 30;
  s133C.skus.monthly.price = 0; s133C.skus.monthly.introPrice = 50; s133C.skus.monthly.renewalModel = 'power_law';
  s133C.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  const o133C = runModel(s133C);
  if (o133C.unitEconomics.matureMetrics.contributionLtvPerPaid > -89.85 || o133C.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE47_T133C_1E20_DAMP', ltv: o133C.unitEconomics.matureMetrics.contributionLtvPerPaid });
  }
  gate47Checked++;

  const s134 = makeZero11();
  s134.acquisition.monthlySpendSchedule = new Array(24).fill(100); s134.economics.renewalRefundRate = 1e-16;
  s134.economics.paidSubMonthlyCogs = 1; s134.economics.monthlyPayroll = 50;
  s134.skus.annual.enabled = true; s134.skus.annual.mixPercent = 100; s134.skus.annual.price = 12; s134.skus.annual.introPrice = 12;
  s134.skus.annual.renewalModel = 'power_law'; s134.skus.annual.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
  const o134 = runModel(s134);
  if (o134.unitEconomics.matureMetrics.contributionLtvPerPaid !== 0 || o134.ladder.l1UnitEconomics.passed) {
    failures.push({ gate: 'GATE47_T134_ZERO_CANCEL', ltv: o134.unitEconomics.matureMetrics.contributionLtvPerPaid });
  }
  gate47Checked++;
}

// =========================================================================
// GATE 48: Divergent Token Limit 0, Split Avg vs Calendar Year-1 Execution & Pure PAYG Isolation (R11-G48 / T135, T136, T137!)
checkpoint('GATE 48');
// =========================================================================
let gate48Checked = 0;
{
  const s135 = makeZero11();
  s135.skus.monthly.enabled = true; s135.skus.monthly.mixPercent = 100; s135.skus.monthly.periodDays = 30;
  s135.skus.monthly.introPrice = 100; s135.skus.monthly.price = 0; s135.skus.monthly.renewalModel = 'power_law';
  s135.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  s135.tokenEconomy.enabled = true; s135.tokenEconomy.costInputMode = 'blended'; s135.tokenEconomy.blendedCostPer1MTokens = 1; s135.tokenEconomy.subMonthlyTokensM = 1;
  if (runModel(s135).unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM !== 0) {
    failures.push({ gate: 'GATE48_T135_DIVERGENT_TOKEN', lim: runModel(s135).unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM });
  }
  gate48Checked++;

  const s136 = makeZero11();
  s136.economics.commissionMode = 'apple_small_biz'; s136.economics.enableSmallBizCap = true; s136.economics.priorCalendarYearProceeds = 1_000_000;
  s136.economics.monthlyPayroll = 73529.41; s136.skus.annual.enabled = true; s136.skus.annual.mixPercent = 100; s136.skus.annual.price = 10; s136.skus.annual.introPrice = 10;
  const o136 = runModel(s136);
  if (o136.reverseSeek.steadyState.avgBudgetExecution.currentYearExecutable !== false || o136.reverseSeek.steadyState.calendarL3BudgetExecution.currentYearExecutable !== true) {
    failures.push({ gate: 'GATE48_T136_SPLIT_EXEC', avg: o136.reverseSeek.steadyState.avgBudgetExecution, cal: o136.reverseSeek.steadyState.calendarL3BudgetExecution });
  }
  gate48Checked++;

  const s137 = makeZero11();
  s137.economics.monthlyPayroll = 100; s137.funnel.directPaidCvr = 0;
  s137.skus.monthly.enabled = true; s137.skus.monthly.mixPercent = 100; s137.skus.monthly.periodDays = 30.4167;
  s137.skus.monthly.price = 1200; s137.skus.monthly.introPrice = 1200; s137.skus.monthly.renewalModel = 'power_law';
  s137.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) }];
  s137.tokenEconomy.enabled = true; s137.tokenEconomy.costInputMode = 'blended'; s137.tokenEconomy.blendedCostPer1MTokens = 1;
  s137.tokenEconomy.packsEnabled = true; s137.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 4, tokensM: 1 }];
  s137.tokenEconomy.packUtilizationRate = 1; s137.tokenEconomy.paygBuyerCvr = 1; s137.tokenEconomy.paygInitialPacks = 1;
  if (runModel(s137).reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget !== 50) {
    failures.push({ gate: 'GATE48_T137_PURE_PAYG_ISOLATION', got: runModel(s137).reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget });
  }
  gate48Checked++;
}

// =========================================================================
// GATE 49: Dynamic Pack Path Loss Detection, Dual Launch/Standard Token Redlines & Ultra-Tiny Safe Floor (R11-G49 / T138, T139, T140!)
checkpoint('GATE 49');
// =========================================================================
let gate49Checked = 0;
{
  const s138 = makeZero11();
  s138.acquisition.monthlySpendSchedule = new Array(24).fill(1000); s138.acquisition.monthlySpendSchedule[1] = 2000;
  s138.funnel.scaleCvrDilution = 0.5;
  s138.economics.commissionMode = 'web2app'; s138.economics.customCommissionRate = 0.029; s138.economics.web2appFixedFee = 0.3;
  s138.skus.annual.enabled = true; s138.skus.annual.mixPercent = 100; s138.skus.annual.price = 10; s138.skus.annual.introPrice = 10;
  s138.tokenEconomy.enabled = true; s138.tokenEconomy.costInputMode = 'blended'; s138.tokenEconomy.blendedCostPer1MTokens = 0.75;
  s138.tokenEconomy.packsEnabled = true; s138.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
  s138.tokenEconomy.packUtilizationRate = 1; s138.tokenEconomy.packsPerTransaction = 2;
  s138.tokenEconomy.subTopUpMonthlyBuyRate = 1; s138.tokenEconomy.subTopUpPacksPerBuyer = 2; s138.tokenEconomy.paygBuyerCvr = 1; s138.tokenEconomy.paygInitialPacks = 1;
  if (!runModel(s138).unitEconomics.tokenSummary.hasLossMakingPack) failures.push({ gate: 'GATE49_T138_DYNAMIC_PAYG_LOSS' });
  gate49Checked++;

  const s139 = makeZero11();
  s139.acquisition.baseCpi = 0.01; s139.acquisition.monthlySpendSchedule[0] = 1000;
  s139.economics.commissionMode = 'apple_small_biz'; s139.economics.enableSmallBizCap = true; s139.economics.priorCalendarYearProceeds = 999999;
  s139.skus.annual.enabled = true; s139.skus.annual.mixPercent = 100; s139.skus.annual.price = 12; s139.skus.annual.introPrice = 12;
  s139.tokenEconomy.enabled = true; s139.tokenEconomy.costInputMode = 'blended'; s139.tokenEconomy.blendedCostPer1MTokens = 1; s139.tokenEconomy.subMonthlyTokensM = 0.84;
  const o139 = runModel(s139);
  if (Math.abs((o139.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM ?? 0) - 0.85) > 1e-6 ||
      Math.abs((o139.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureStdM ?? 0) - 0.70) > 1e-6) {
    failures.push({ gate: 'GATE49_T139_DUAL_TOKEN_TIER', launch: o139.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM, std: o139.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureStdM });
  }
  gate49Checked++;

  const tinyF = engine.floorSafeTokenLimit(1.5833333333e-8);
  if (tinyF.value > 1.5833333333e-8 || Number(tinyF.value.toFixed(tinyF.decimals)) > 1.5833333333e-8) {
    failures.push({ gate: 'GATE49_T140_TINY_TOKEN_FLOOR', tinyF });
  }
  gate49Checked++;
}

// =========================================================================
// GATE 50: Unified L4 ROI Tolerance, 106-Bit DD Deferred/Cash Conservation & Post-50Yr D50370 Sustained Payback (R11-G50 / T141, T142, T143!)
checkpoint('GATE 50');
// =========================================================================
let gate50Checked = 0;
{
  const s141 = makeZero11();
  s141.horizonMonths = 12; s141.acquisition.monthlySpendSchedule = new Array(24).fill(100_000_000);
  s141.economics.paidSubMonthlyCogs = 1 / 30; s141.skus.annual.enabled = true; s141.skus.annual.mixPercent = 100;
  s141.skus.annual.introPrice = 2.1999995; s141.skus.annual.price = 0; s141.skus.annual.r1 = 1; s141.skus.annual.decayRate = 0.5;
  if (runModel(s141).ladder.l4CumulativeAndCashflow.passed) failures.push({ gate: 'GATE50_T141_L4_ROI_EPS' });
  gate50Checked++;

  const s142 = makeZero11();
  s142.horizonMonths = 12; s142.acquisition.monthlySpendSchedule[0] = 1_000_000_000; s142.acquisition.baseCpi = 0.01;
  s142.economics.retentionDefinition = 'observed_gross';
  s142.skus.monthly.enabled = true; s142.skus.monthly.mixPercent = 100; s142.skus.monthly.periodDays = 30;
  s142.skus.monthly.price = 0.01; s142.skus.monthly.introPrice = 0.01; s142.skus.monthly.r1 = 0.1; s142.skus.monthly.decayRate = 0.0001;
  s142.tokenEconomy.enabled = true; s142.tokenEconomy.costInputMode = 'blended'; s142.tokenEconomy.blendedCostPer1MTokens = 1; s142.tokenEconomy.subMonthlyTokensM = 1;
  s142.tokenEconomy.packsEnabled = true; s142.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10000, tokensM: 10000 }];
  s142.tokenEconomy.packUtilizationRate = 1; s142.tokenEconomy.subTopUpMonthlyBuyRate = 1; s142.tokenEconomy.subTopUpPacksPerBuyer = 1000;
  const o142 = runModel(s142);
  const minDef142 = Math.min(...o142.monthly.map((m) => m.endingDeferredRevenue));
  const cashDiff142 = Math.abs(o142.totals.postHorizonSettledCash - o142.totals.endingCumulativeProfit);
  if (minDef142 < 0 || cashDiff142 > 1e-4 || o142.ladder.l3MonthlyOperatingProfit.passed) {
    failures.push({ gate: 'GATE50_T142_DD_STRESS', minDef142, cashDiff142, l3: o142.ladder.l3MonthlyOperatingProfit.passed });
  }
  gate50Checked++;

  const s143 = makeZero11();
  s143.economics.paidSubMonthlyCogs = 1; s143.skus.annual.enabled = true; s143.skus.annual.mixPercent = 100;
  s143.skus.annual.price = 12.01; s143.skus.annual.introPrice = 12.01; s143.skus.annual.r1 = 0.995; s143.skus.annual.decayRate = 0.995;
  const o143 = runModel(s143);
  if (o143.unitEconomics.paidPaybackDay !== 50370 || o143.unitEconomics.paybackStatus !== 'sustained') {
    failures.push({ gate: 'GATE50_T143_D50370_PAYBACK', day: o143.unitEconomics.paidPaybackDay, status: o143.unitEconomics.paybackStatus });
  }
  gate50Checked++;
}

// =========================================================================
// GATE 51: Exact Cap-Boundary Arithmetic ($47,890.03 rejected, $81,851.10 passes! R12-G51 / T145!)
checkpoint('GATE 51');
// =========================================================================
let gate51Checked = 0;
{
  const s145 = makeZero11();
  s145.horizonMonths = 24; s145.acquisition.baseCpi = 23.53; s145.acquisition.monthlySpendSchedule = new Array(24).fill(47890.03);
  s145.economics.commissionMode = 'apple_small_biz'; s145.economics.enableSmallBizCap = true; s145.economics.monthlyPayroll = 35443.3;
  s145.skus.monthly.enabled = true; s145.skus.monthly.mixPercent = 100; s145.skus.monthly.price = 48.17; s145.skus.monthly.introPrice = 48.17;
  const o145 = runModel(s145);
  if (o145.ladder.l3MonthlyOperatingProfit.passed || o145.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget !== 81851.10) {
    failures.push({ gate: 'GATE51_T145_CAP_BOUNDARY', l3: o145.ladder.l3MonthlyOperatingProfit.passed, cal: o145.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget, cum: o145.totals.endingCumulativeProfit });
  }
  gate51Checked++;
  const s145Pass = cloneInputs(s145);
  s145Pass.acquisition.monthlySpendSchedule = new Array(24).fill(81851.10);
  if (runModel(s145Pass).monthly[12].operatingNetProfit <= 0) failures.push({ gate: 'GATE51_T145_PASS_81851' });
  gate51Checked++;
}

// =========================================================================
// GATE 52: Feasible Interval Interior-Minimum Completeness (excludes $24,857,694.72 loss pocket! R12-G52 / T146!)
checkpoint('GATE 52');
// =========================================================================
let gate52Checked = 0;
{
  const s146 = makeZero11();
  s146.acquisition.monthlySpendSchedule = new Array(24).fill(10_000_000); s146.funnel.scaleCvrDilution = 0.41; s146.economics.monthlyPayroll = 100;
  s146.skus.annual.enabled = true; s146.skus.annual.mixPercent = 100; s146.skus.annual.price = 10; s146.skus.annual.introPrice = 10;
  s146.secondary.freeUserIaaMonthlyArpu = 1000; s146.secondary.freeUserAvgActiveMonths = 0.01;
  s146.tokenEconomy.enabled = true; s146.tokenEconomy.costInputMode = 'blended'; s146.tokenEconomy.blendedCostPer1MTokens = 37.004;
  s146.tokenEconomy.packsEnabled = true; s146.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
  s146.tokenEconomy.packUtilizationRate = 1; s146.tokenEconomy.paygBuyerCvr = 1; s146.tokenEconomy.paygInitialPacks = 1; s146.tokenEconomy.paygAdExposureRatio = 1;
  const o146 = runModel(s146);
  const badPt = 24_857_694.72;
  const avgHasBad = o146.reverseSeek.steadyState.avgFeasibleIntervals.some(([lo, hi]) => badPt >= lo && badPt <= hi);
  const calHasBad = o146.reverseSeek.steadyState.sustainedCalendarL3Intervals.some(([lo, hi]) => badPt >= lo && badPt <= hi);
  if (avgHasBad || calHasBad || o146.reverseSeek.steadyState.avgFeasibleIntervals.length < 2) {
    failures.push({ gate: 'GATE52_T146_INTERIOR_MINIMA', avg: o146.reverseSeek.steadyState.avgFeasibleIntervals, cal: o146.reverseSeek.steadyState.sustainedCalendarL3Intervals });
  }
  gate52Checked += 2;

  // T167 (R13-P0-02): Cap-function stationary-point splitting + 100% schedule invariance!
  const s167A = makeZero11();
  s167A.acquisition.fixedRefSpend = 62387.94; s167A.acquisition.monthlySpendSchedule = new Array(24).fill(10000);
  s167A.funnel.scaleCvrDilution = 0.75; s167A.economics.commissionMode = 'apple_small_biz'; s167A.economics.enableSmallBizCap = true;
  s167A.economics.monthlyPayroll = 30000; s167A.skus.annual.enabled = true; s167A.skus.annual.mixPercent = 100;
  s167A.skus.annual.price = 1.32; s167A.skus.annual.introPrice = 1.32;
  s167A.secondary.freeUserIaaMonthlyArpu = 100; s167A.secondary.freeUserAvgActiveMonths = 0.01;
  s167A.tokenEconomy.enabled = true; s167A.tokenEconomy.costInputMode = 'blended'; s167A.tokenEconomy.blendedCostPer1MTokens = 0;
  s167A.tokenEconomy.packsEnabled = true; s167A.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1.77, tokensM: 1 }];
  s167A.tokenEconomy.paygBuyerCvr = 1; s167A.tokenEconomy.paygInitialPacks = 1; s167A.tokenEconomy.paygAdExposureRatio = 1;
  const o167A = runModel(s167A);
  const s167B = cloneInputs(s167A);
  s167B.acquisition.monthlySpendSchedule = new Array(24).fill(81784.06);
  const o167B = runModel(s167B);
  const bad167 = [81770.81, 81784.06, 81797.31];
  for (const o of [o167A, o167B]) {
    for (const ivs of [o.reverseSeek.steadyState.avgFeasibleIntervals, o.reverseSeek.steadyState.sustainedCalendarL3Intervals]) {
      if (ivs.length !== 2 || bad167.some((x) => ivs.some(([lo, hi]) => x >= lo && x <= hi))) {
        failures.push({ gate: 'GATE52_T167_CAP_STATIONARY_SPLIT', ivs });
      }
    }
  }
  if (Math.abs((o167A.reverseSeek.steadyState.avgFeasibleIntervals[0]?.[1] ?? 0) - (o167B.reverseSeek.steadyState.avgFeasibleIntervals[0]?.[1] ?? 1)) > 1e-4) {
    failures.push({ gate: 'GATE52_T167_SCHEDULE_INVARIANCE' });
  }
  gate52Checked += 3;
}

// =========================================================================
// GATE 53: Zero-Only Spend Rejection & Zero-Budget Launch Expense Execution (R12-G53 / T147, T148!)
checkpoint('GATE 53');
// =========================================================================
let gate53Checked = 0;
{
  const s147 = makeZero11();
  s147.acquisition.monthlySpendSchedule = new Array(24).fill(20000); s147.funnel.scaleCvrDilution = 0.1;
  s147.skus.annual.enabled = true; s147.skus.annual.mixPercent = 100; s147.skus.annual.price = 0.5; s147.skus.annual.introPrice = 0.5;
  const o147 = runModel(s147);
  if (o147.reverseSeek.steadyState.canScaleToBreakeven || o147.reverseSeek.steadyState.avgFeasibleIntervals.length > 0) {
    failures.push({ gate: 'GATE53_T147_ZERO_ONLY_SCALABILITY', ss: o147.reverseSeek.steadyState });
  }
  gate53Checked++;

  const s148 = makeZero11();
  s148.economics.launchKolBudget = 5000; s148.skus.annual.enabled = true; s148.skus.annual.mixPercent = 100; s148.skus.annual.price = 10; s148.skus.annual.introPrice = 10;
  const o148 = runModel(s148);
  if (o148.reverseSeek.steadyState.avgBudgetExecution.currentYearExecutable || Math.abs((o148.reverseSeek.steadyState.avgBudgetExecution.launchYearOperatingProfit ?? 0) + 5000) > 1e-2) {
    failures.push({ gate: 'GATE53_T148_ZERO_BUDGET_LAUNCH_KOL', exec: o148.reverseSeek.steadyState.avgBudgetExecution });
  }
  gate53Checked++;
}

// =========================================================================
// GATE 54: Single Synchronized Executable Budget Across Display Currency, Export & Cold-Start Report (R12-G54 / T149, T155!)
checkpoint('GATE 54');
// =========================================================================
let gate54Checked = 0;
{
  const s149 = makeZero11();
  s149.displayCurrency = 'CNY'; s149.fxRate = 7.17; s149.acquisition.baseCpi = 0.01;
  s149.economics.launchMonthOfYear = 12; s149.economics.monthlyPayroll = 10050; s149.economics.launchKolBudget = 30;
  s149.skus.annual.enabled = true; s149.skus.annual.mixPercent = 100; s149.skus.annual.price = 100; s149.skus.annual.introPrice = 100;
  const o149 = runModel(s149);
  const exec149 = o149.reverseSeek.steadyState.avgBudgetExecution;
  if (o149.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget?.amount !== 7.21 || exec149.currentYearExecutable || Math.abs((exec149.launchYearOperatingProfit ?? 0) - (-25.217573)) > 1e-2) {
    failures.push({ gate: 'GATE54_T149_CNY_EXEC_SYNC', disp: o149.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget, exec149 });
  }
  gate54Checked++;

  const s155 = makeZero11();
  s155.economics.commissionMode = 'apple_small_biz'; s155.economics.enableSmallBizCap = true; s155.economics.enableYear2FeeDrop = true;
  s155.economics.launchMonthOfYear = 7; s155.economics.priorCalendarYearProceeds = 710000; s155.economics.paidSubMonthlyCogs = 0.5; s155.economics.monthlyPayroll = 12000;
  s155.skus.annual.enabled = true; s155.skus.annual.mixPercent = 100; s155.skus.annual.periodDays = 395; s155.skus.annual.price = 10; s155.skus.annual.introPrice = 10; s155.skus.annual.r1 = 1;
  const o155 = runModel(s155);
  if (!o155.reverseSeek.steadyState.calendarL3BudgetExecution.currentYearExecutable || Math.abs((o155.reverseSeek.steadyState.calendarL3BudgetExecution.launchYearOperatingProfit ?? 0) - 75727.12) > 1) {
    failures.push({ gate: 'GATE54_T155_COLD_START_ELIGIBILITY', exec: o155.reverseSeek.steadyState.calendarL3BudgetExecution });
  }
  gate54Checked++;
}

// =========================================================================
// GATE 55: Calendar-Tail Uncertainty Propagates Into Fee-Dependent Budget Certification (R12-G55 / T150!)
checkpoint('GATE 55');
// =========================================================================
let gate55Checked = 0;
{
  const s150 = makeZero11();
  s150.economics.commissionMode = 'apple_small_biz'; s150.economics.enableSmallBizCap = true; s150.economics.enableYear2FeeDrop = true;
  s150.economics.launchMonthOfYear = 2; s150.economics.monthlyPayroll = 79000;
  s150.skus.annual.enabled = true; s150.skus.annual.mixPercent = 99; s150.skus.annual.periodDays = 395; s150.skus.annual.price = 10; s150.skus.annual.introPrice = 10; s150.skus.annual.r1 = 1;
  s150.skus.monthly.enabled = true; s150.skus.monthly.mixPercent = 1; s150.skus.monthly.periodDays = 365.001; s150.skus.monthly.price = 0.01; s150.skus.monthly.introPrice = 0.01;
  s150.skus.monthly.renewalModel = 'power_law'; s150.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) }];
  const o150 = runModel(s150);
  if (o150.reverseSeek.steadyState.sustainedCalendarL3Feasible || (o150.reverseSeek.steadyState.canScaleToBreakeven && (o150.reverseSeek.steadyState.minMonthlyAdSpendSafeCent ?? 0) <= 5450)) {
    failures.push({ gate: 'GATE55_T150_CALENDAR_UNCERTAINTY', ss: o150.reverseSeek.steadyState });
  }
  gate55Checked++;
}

// =========================================================================
// GATE 56: Fractional-Cycle Near-Unit Survival Reproduces -$1.50 Analytical Counterexample (R12-G56 / T152!)
checkpoint('GATE 56');
// =========================================================================
let gate56Checked = 0;
{
  const s152 = makeZero11();
  s152.acquisition.monthlySpendSchedule[3] = 100; s152.targets.evaluationWindowDays = 30;
  s152.economics.renewalRefundRate = 1e-16; s152.economics.paidSubMonthlyCogs = 365; s152.economics.monthlyPayroll = 1;
  s152.skus.monthly.enabled = true; s152.skus.monthly.mixPercent = 100; s152.skus.monthly.periodDays = 30.25;
  s152.skus.monthly.price = 363; s152.skus.monthly.introPrice = 363; s152.skus.monthly.renewalModel = 'power_law';
  s152.skus.monthly.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
  const o152 = runModel(s152);
  if (Math.abs(o152.unitEconomics.matureMetrics.contributionLtvPerPaid - (-1.5)) > 1e-6 || o152.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE56_T152_FRAC_SURVIVAL', ltv: o152.unitEconomics.matureMetrics.contributionLtvPerPaid });
  }
  gate56Checked++;
}

// =========================================================================
// GATE 57: Certified Adaptive Quadrature Accuracy & Guaranteed Subnormal Termination (R12-G57 / T153, T154, T164!)
checkpoint('GATE 57');
// =========================================================================
let gate57Checked = 0;
{
  const s153 = makeZero11();
  s153.acquisition.baseCpi = 0.01; s153.economics.renewalRefundRate = 0.00001; s153.economics.freeUserCogsPerInstall = 4482.288944; s153.economics.monthlyPayroll = 1;
  s153.skus.monthly.enabled = true; s153.skus.monthly.mixPercent = 100; s153.skus.monthly.periodDays = 30; s153.skus.monthly.price = 10; s153.skus.monthly.introPrice = 10;
  s153.skus.monthly.renewalModel = 'power_law'; s153.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  const o153 = runModel(s153);
  if (Math.abs(o153.unitEconomics.matureMetrics.contributionLtvPerPaid - 4482.298943663708) > 1e-6 || o153.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE57_T153_ADAPTIVE_QUAD', ltv: o153.unitEconomics.matureMetrics.contributionLtvPerPaid });
  }
  gate57Checked++;

  const s154 = makeZero11();
  s154.economics.renewalRefundRate = 1e-309;
  s154.skus.monthly.enabled = true; s154.skus.monthly.mixPercent = 100; s154.skus.monthly.periodDays = 30; s154.skus.monthly.price = 1; s154.skus.monthly.introPrice = 1;
  s154.skus.monthly.renewalModel = 'power_law'; s154.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  const t0_154 = Date.now();
  const o154 = runModel(s154);
  if (Date.now() - t0_154 > 1000 || !Number.isFinite(o154.unitEconomics.matureMetrics.contributionLtvPerPaid)) {
    failures.push({ gate: 'GATE57_T154_SUBNORMAL_TERMINATE', ms: Date.now() - t0_154 });
  }
  gate57Checked++;

  const s164 = makeZero11();
  s164.economics.paidSubMonthlyCogs = 1.00000000001;
  s164.skus.annual.enabled = true; s164.skus.annual.mixPercent = 100; s164.skus.annual.price = 12; s164.skus.annual.introPrice = 12;
  s164.skus.annual.renewalModel = 'power_law'; s164.skus.annual.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  if (!runModel(s164).unitEconomics.matureMetrics.hasNegativeDivergentTail) failures.push({ gate: 'GATE57_T164_DIV_SIGN' });
  gate57Checked++;
}

// =========================================================================
// GATE 58: Full 3-Ledger Conservation & Certified Loss Detection Under Extreme Zero-Margin Turnover (R12-G58 / T151, T156!)
checkpoint('GATE 58');
// =========================================================================
let gate58Checked = 0;
{
  const s151 = makeZero11();
  s151.horizonMonths = 12; s151.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000); s151.acquisition.baseCpi = 0.01;
  s151.economics.monthlyPayroll = 10000; s151.skus.monthly.enabled = true; s151.skus.monthly.mixPercent = 100; s151.skus.monthly.periodDays = 1;
  s151.skus.monthly.price = 0.01; s151.skus.monthly.introPrice = 0.01;
  s151.tokenEconomy.enabled = true; s151.tokenEconomy.costInputMode = 'blended'; s151.tokenEconomy.blendedCostPer1MTokens = 1;
  s151.tokenEconomy.packsEnabled = true; s151.tokenEconomy.packRecognitionDays = 1;
  s151.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10000, tokensM: 10000 }];
  s151.tokenEconomy.packUtilizationRate = 1; s151.tokenEconomy.subTopUpMonthlyBuyRate = 1; s151.tokenEconomy.subTopUpPacksPerBuyer = 1000;
  const o151 = runModel(s151);
  if (o151.ladder.l3MonthlyOperatingProfit.passed || o151.ladder.l4CumulativeAndCashflow.passed) {
    failures.push({ gate: 'GATE58_T151_LOSS_NOT_ERASED', l3: o151.ladder.l3MonthlyOperatingProfit.passed, l4: o151.ladder.l4CumulativeAndCashflow.passed });
  }
  gate58Checked++;

  for (const rDays of [1, 30]) {
    const s156 = makeZero11();
    s156.horizonMonths = 12; s156.acquisition.monthlySpendSchedule[0] = 1_000_000_000; s156.acquisition.baseCpi = 0.01; s156.economics.monthlyPayroll = 10;
    s156.skus.monthly.enabled = true; s156.skus.monthly.mixPercent = 100; s156.skus.monthly.periodDays = 30; s156.skus.monthly.price = 0.01; s156.skus.monthly.introPrice = 0.01;
    s156.tokenEconomy.enabled = true; s156.tokenEconomy.costInputMode = 'blended'; s156.tokenEconomy.blendedCostPer1MTokens = 1;
    s156.tokenEconomy.packsEnabled = true; s156.tokenEconomy.packRecognitionDays = rDays;
    s156.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10000, tokensM: 10000 }];
    s156.tokenEconomy.packUtilizationRate = 1; s156.tokenEconomy.subTopUpMonthlyBuyRate = 1; s156.tokenEconomy.subTopUpPacksPerBuyer = 1000;
    const o156 = runModel(s156);
    if (Math.abs(o156.totals.endingRecognizedCumulativeProfit - (-120)) > 1e-2 || Math.abs(o156.totals.endingCumulativeProfit - (-120)) > 1e-2) {
      failures.push({ gate: 'GATE58_T156_RECOG_CONSERVATION', rDays, booked: o156.totals.endingCumulativeProfit, recog: o156.totals.endingRecognizedCumulativeProfit });
    }
    gate58Checked++;
  }

  // T170 (R13-P0-05): Exact decimal zero-margin pack ($999999.80 * 0.8 - 799999.84 === 0) -> -$60,000 annual profit!
  const s170 = makeZero11();
  s170.tokenEconomy.packUtilizationRate = 1; // Full redemption, matching T170 economics.
  s170.horizonMonths = 12; s170.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000); s170.acquisition.baseCpi = 0.01;
  s170.funnel.directPaidCvr = 0.01; s170.economics.commissionMode = 'custom'; s170.economics.customCommissionRate = 0.2; s170.economics.monthlyPayroll = 5000;
  s170.skus.monthly.enabled = true; s170.skus.monthly.mixPercent = 100; s170.skus.monthly.price = 1.25; s170.skus.monthly.introPrice = 1.25;
  s170.tokenEconomy.enabled = true; s170.tokenEconomy.costInputMode = 'blended'; s170.tokenEconomy.blendedCostPer1MTokens = 1;
  s170.tokenEconomy.packsEnabled = true; s170.tokenEconomy.packRecognitionDays = 1;
  s170.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 999999.8, tokensM: 799999.84 }];
  s170.tokenEconomy.paygBuyerCvr = 1; s170.tokenEconomy.paygInitialPacks = 1000;
  const o170 = runModel(s170);
  if (o170.unitEconomics.tokenSummary.weightedPackContribution !== 0 || Math.abs(o170.totals.totalOperatingProfit + 60000) > 1e-1 || o170.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE58_T170_DECIMAL_ZERO_MARGIN', pack: o170.unitEconomics.tokenSummary.weightedPackContribution, op: o170.totals.totalOperatingProfit });
  }
  gate58Checked++;

  // T177 (R13-P1-02): Web2App 50% partial-refund & fixed fee (T151 variant) -> ALL 3 ledgers reconcile at -$12!
  const s177 = makeZero11();
  s177.tokenEconomy.packUtilizationRate = 1; // Full redemption, matching T177 economics.
  s177.horizonMonths = 12; s177.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000); s177.acquisition.baseCpi = 0.25;
  s177.funnel.directPaidCvr = 1.0; s177.economics.commissionMode = 'web2app'; s177.economics.customCommissionRate = 0; s177.economics.web2appFixedFee = 0.25;
  s177.economics.monthlyPayroll = 1; s177.skus.monthly.enabled = true; s177.skus.monthly.mixPercent = 100; s177.skus.monthly.periodDays = 1;
  s177.skus.monthly.price = 0.5; s177.skus.monthly.introPrice = 0.5;
  s177.tokenEconomy.enabled = true; s177.tokenEconomy.costInputMode = 'blended'; s177.tokenEconomy.blendedCostPer1MTokens = 1;
  s177.tokenEconomy.packsEnabled = true; s177.tokenEconomy.packRefundRate = 0.5; s177.tokenEconomy.packRecognitionDays = 1;
  s177.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1_000_000, tokensM: 999999.5 }];
  s177.tokenEconomy.subTopUpMonthlyBuyRate = 1; s177.tokenEconomy.subTopUpPacksPerBuyer = 1000;
  const o177 = runModel(s177);
  if (Math.abs(o177.totals.endingCumulativeProfit + 12) > 1e-2 || Math.abs(o177.totals.endingRecognizedCumulativeProfit + 12) > 1e-2 || Math.abs(o177.totals.postHorizonSettledCash + 12) > 1e-2) {
    failures.push({ gate: 'GATE58_T177_WEB2APP_REFUND_3LEDGER', b: o177.totals.endingCumulativeProfit, r: o177.totals.endingRecognizedCumulativeProfit, c: o177.totals.postHorizonSettledCash });
  }
  gate58Checked++;

  // T178 (R13-P1-03): Cohort matrix 106-bit DD preserves exact ROI 0.999995 on M1 & M2!
  const s178 = makeZero11();
  s178.tokenEconomy.packUtilizationRate = 1; // Full redemption, matching T178 economics.
  s178.horizonMonths = 12; s178.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000); s178.acquisition.baseCpi = 0.01;
  s178.funnel.directPaidCvr = 0.01; s178.economics.freeUserCogsPerInstall = 5e-8;
  s178.skus.monthly.enabled = true; s178.skus.monthly.mixPercent = 100; s178.skus.monthly.periodDays = 1; s178.skus.monthly.price = 1; s178.skus.monthly.introPrice = 1;
  s178.tokenEconomy.enabled = true; s178.tokenEconomy.costInputMode = 'blended'; s178.tokenEconomy.blendedCostPer1MTokens = 1;
  s178.tokenEconomy.packsEnabled = true; s178.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1_000_000, tokensM: 1_000_000 }];
  s178.tokenEconomy.paygBuyerCvr = 1; s178.tokenEconomy.paygInitialPacks = 1000;
  const o178 = runModel(s178);
  if (Math.abs((o178.cohortMatrix[0].roiByMonthOffset[0] ?? 0) - 0.999995) > 1e-8 || Math.abs((o178.cohortMatrix[1].roiByMonthOffset[0] ?? 0) - 0.999995) > 1e-8) {
    failures.push({ gate: 'GATE58_T178_COHORT_DD_ROI', m1: o178.cohortMatrix[0].roiByMonthOffset[0], m2: o178.cohortMatrix[1].roiByMonthOffset[0] });
  }
  gate58Checked++;
}

// =========================================================================
// GATE 59: Realized-Tier Effective Token Limits, Counterfactual Divergent Redline & Universal Safe Floor (R12-G59 / T157, T159, T163!)
checkpoint('GATE 59');
// =========================================================================
let gate59Checked = 0;
{
  const s157 = makeZero11();
  s157.acquisition.baseCpi = 0.01; s157.acquisition.monthlySpendSchedule[0] = 0; s157.acquisition.monthlySpendSchedule[1] = 100;
  s157.economics.commissionMode = 'apple_small_biz'; s157.economics.enableSmallBizCap = true; s157.economics.launchMonthOfYear = 12; s157.economics.priorCalendarYearProceeds = 1_000_000;
  s157.skus.annual.enabled = true; s157.skus.annual.mixPercent = 100; s157.skus.annual.price = 12; s157.skus.annual.introPrice = 12;
  s157.tokenEconomy.enabled = true; s157.tokenEconomy.costInputMode = 'blended'; s157.tokenEconomy.blendedCostPer1MTokens = 1; s157.tokenEconomy.subMonthlyTokensM = 0.84;
  const o157 = runModel(s157);
  if (o157.unitEconomics.tokenSummary.standardTierCapTriggeredInHorizon || Math.abs((o157.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensEffectiveM ?? 0) - 0.85) > 1e-6) {
    failures.push({ gate: 'GATE59_T157_REALIZED_TIER', ts: o157.unitEconomics.tokenSummary });
  }
  gate59Checked++;

  const s159 = makeZero11();
  s159.economics.paidSubMonthlyCogs = 1; s159.skus.annual.enabled = true; s159.skus.annual.mixPercent = 100; s159.skus.annual.price = 120; s159.skus.annual.introPrice = 120;
  s159.skus.annual.renewalModel = 'power_law'; s159.skus.annual.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  s159.tokenEconomy.enabled = true; s159.tokenEconomy.costInputMode = 'blended'; s159.tokenEconomy.blendedCostPer1MTokens = 1; s159.tokenEconomy.subMonthlyTokensM = 11;
  const o159 = runModel(s159);
  if (Math.abs((o159.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM ?? 0) - 9) > 1e-6) {
    failures.push({ gate: 'GATE59_T159_COUNTERFACTUAL_9M', lim: o159.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM });
  }
  gate59Checked++;

  const fl163 = engine.floorSafeTokenLimit(1.999999999999);
  if (fl163.value !== 1.99 || Number(fl163.value.toFixed(fl163.decimals)) > 1.999999999999) {
    failures.push({ gate: 'GATE59_T163_FLOOR_ABOVE_1M', fl163 });
  }
  gate59Checked++;

  // T179 (R13-P1-04): Jan-only PAYG pack reconciles to preferential +$0.05 & no loss warning!
  for (const mode of ['apple_small_biz', 'google_play']) {
    const s179 = makeZero11();
    s179.tokenEconomy.packUtilizationRate = 1; // Full redemption, matching T179 economics.
    s179.acquisition.baseCpi = 0.01; s179.acquisition.monthlySpendSchedule[0] = 0; s179.acquisition.monthlySpendSchedule[1] = 100;
    s179.funnel.directPaidCvr = 0; s179.economics.commissionMode = mode; s179.economics.enableSmallBizCap = true;
    s179.economics.launchMonthOfYear = 12; s179.economics.priorCalendarYearProceeds = 1_000_000;
    s179.tokenEconomy.enabled = true; s179.tokenEconomy.costInputMode = 'blended'; s179.tokenEconomy.blendedCostPer1MTokens = 0.8;
    s179.tokenEconomy.packsEnabled = true; s179.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    s179.tokenEconomy.paygBuyerCvr = 1; s179.tokenEconomy.paygInitialPacks = 1;
    const o179 = runModel(s179);
    if (Math.abs(o179.unitEconomics.tokenSummary.weightedPackContribution - 0.05) > 1e-6 || o179.unitEconomics.tokenSummary.hasLossMakingPack) {
      failures.push({ gate: 'GATE59_T179_JAN_PAYG_PACK_TIER', mode, contrib: o179.unitEconomics.tokenSummary.weightedPackContribution, loss: o179.unitEconomics.tokenSummary.hasLossMakingPack });
    }
    // Keep the prior 80% utilization case as a second independent check.
    // $1 * (1 - 15%) less $0.80 * 80% = $0.21 per pack.
    const partial = cloneInputs(s179);
    partial.tokenEconomy.packUtilizationRate = 0.8;
    const partialStats = runModel(partial).unitEconomics.tokenSummary;
    if (!(Math.abs(partialStats.weightedPackContribution - 0.21) < 1e-8) || partialStats.hasLossMakingPack) {
      failures.push({ gate: 'GATE59_PARTIAL_REDEMPTION', mode, contrib: partialStats.weightedPackContribution });
    }
    gate59Checked++;
    gate59Checked++;
  }

  // T180 (R13-P1-05): Divergent open upper boundary with $0 intro excludes unsafe 9.00M -> 8.99M!
  const s180 = makeZero11();
  s180.economics.paidSubMonthlyCogs = 1; s180.skus.annual.enabled = true; s180.skus.annual.mixPercent = 100;
  s180.skus.annual.introPrice = 0; s180.skus.annual.price = 120; s180.skus.annual.renewalModel = 'power_law';
  s180.skus.annual.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  s180.tokenEconomy.enabled = true; s180.tokenEconomy.costInputMode = 'blended'; s180.tokenEconomy.blendedCostPer1MTokens = 1;
  const o180 = runModel(s180);
  if (o180.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM !== 8.99 || o180.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensBlendedM !== 8.99) {
    failures.push({ gate: 'GATE59_T180_OPEN_DIVERGENT_LIMIT', pure: o180.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM, blend: o180.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensBlendedM });
  }
  gate59Checked++;
}

// =========================================================================
// GATE 60: Long-Horizon Event Simulation (D174142 Intracycle Trough, D18433 PAYG & Zero-Exposure D0! R12-G60 / T160, T161, T162!)
checkpoint('GATE 60');
// =========================================================================
let gate60Checked = 0;
{
  const s160 = makeZero11();
  s160.acquisition.baseCpi = 35; s160.economics.renewalRefundRate = 0.5; s160.economics.refundRevokesSubscriptionRate = 0; s160.economics.refundServiceUsageRatio = 0.1;
  s160.economics.paidSubMonthlyCogs = 365 / 12; s160.secondary.consumableMonthlyArppu = (1.1 * 365) / 12;
  s160.skus.annual.enabled = true; s160.skus.annual.mixPercent = 100; s160.skus.annual.price = 0; s160.skus.annual.introPrice = 0; s160.skus.annual.r1 = 0.995; s160.skus.annual.decayRate = 0.995;
  if (runModel(s160).unitEconomics.paidPaybackDay !== 174142) failures.push({ gate: 'GATE60_T160_D174142', got: runModel(s160).unitEconomics.paidPaybackDay });
  gate60Checked++;

  const s161 = makeZero11();
  s161.acquisition.baseCpi = 2550.49; s161.funnel.directPaidCvr = 0.5;
  s161.skus.annual.enabled = true; s161.skus.annual.mixPercent = 100; s161.skus.annual.price = 1; s161.skus.annual.introPrice = 1; s161.skus.annual.r1 = 0.0001; s161.skus.annual.decayRate = 0.995;
  s161.tokenEconomy.enabled = true; s161.tokenEconomy.costInputMode = 'blended'; s161.tokenEconomy.blendedCostPer1MTokens = 0;
  s161.tokenEconomy.packsEnabled = true; s161.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 1 }];
  s161.tokenEconomy.paygBuyerCvr = 1; s161.tokenEconomy.paygInitialPacks = 1; s161.tokenEconomy.paygMonthlyRepeatRate = 1; s161.tokenEconomy.paygRepeatDecay = 0.98; s161.tokenEconomy.paygRepeatPacksPerMonth = 1;
  if (runModel(s161).unitEconomics.paidPaybackDay !== 18433) failures.push({ gate: 'GATE60_T161_D18433', got: runModel(s161).unitEconomics.paidPaybackDay });
  gate60Checked++;

  const s162 = makeZero11();
  s162.acquisition.monthlySpendSchedule[0] = 100; s162.skus.monthly.enabled = true; s162.skus.monthly.mixPercent = 100; s162.skus.monthly.periodDays = 30;
  s162.skus.monthly.price = 10; s162.skus.monthly.introPrice = 10; s162.skus.monthly.renewalModel = 'power_law'; s162.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.2 }];
  s162.tokenEconomy.enabled = true; s162.tokenEconomy.costInputMode = 'blended'; s162.tokenEconomy.blendedCostPer1MTokens = 2;
  s162.tokenEconomy.packsEnabled = true; s162.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
  s162.tokenEconomy.packUtilizationRate = 1; s162.tokenEconomy.paygBuyerCvr = 1; s162.tokenEconomy.paygInitialPacks = 1;
  if (runModel(s162).unitEconomics.paidPaybackDay !== 0) failures.push({ gate: 'GATE60_T162_ZERO_EXPOSURE_D0', got: runModel(s162).unitEconomics.paidPaybackDay });
  gate60Checked++;
}

// =========================================================================
// GATE 61: Exact 106-bit Apple $1M + 3.14e-10 Cap Boundary & Dec Prior-Ineligible Restoration (R13-G61 / T166, T176!)
checkpoint('GATE 61');
// =========================================================================
let gate61Checked = 0;
{
  const s166 = makeZero11();
  s166.horizonMonths = 24; s166.acquisition.baseCpi = 10.49; s166.acquisition.monthlySpendSchedule = new Array(24).fill(55389.99);
  s166.funnel.directPaidCvr = 0.0398; s166.economics.commissionMode = 'apple_small_biz'; s166.economics.enableSmallBizCap = true;
  s166.economics.monthlyPayroll = 27943.34; s166.skus.monthly.enabled = true; s166.skus.monthly.mixPercent = 100;
  s166.skus.monthly.price = 466.51; s166.skus.monthly.introPrice = 466.51;
  const o166 = runModel(s166);
  if (Math.abs(o166.monthly[12].operatingNetProfit + 14705.87902) > 0.05 || o166.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget !== 116924.34) {
    failures.push({ gate: 'GATE61_T166_APPLE_314E10', m13: o166.monthly[12].operatingNetProfit, cal: o166.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget });
  }
  gate61Checked++;
  const s166Lose = cloneInputs(s166); s166Lose.acquisition.monthlySpendSchedule = new Array(24).fill(116924.33);
  const s166Win = cloneInputs(s166); s166Win.acquisition.monthlySpendSchedule = new Array(24).fill(116924.34);
  if (runModel(s166Lose).monthly[12].operatingNetProfit >= 0 || runModel(s166Win).monthly[12].operatingNetProfit <= 0) {
    failures.push({ gate: 'GATE61_T166_ADJACENT_CENTS' });
  }
  gate61Checked++;

  const s176 = makeZero11();
  s176.economics.commissionMode = 'apple_small_biz'; s176.economics.enableSmallBizCap = true; s176.economics.launchMonthOfYear = 12;
  s176.economics.priorYearQualifiedSmallBiz = false; s176.economics.priorCalendarYearProceeds = 0; s176.economics.monthlyPayroll = 75000;
  s176.skus.monthly.enabled = true; s176.skus.monthly.mixPercent = 100; s176.skus.monthly.price = 10; s176.skus.monthly.introPrice = 10;
  const o176 = runModel(s176);
  if (o176.reverseSeek.steadyState.avgBudgetExecution.preferentialRestoreMonth !== 2) {
    failures.push({ gate: 'GATE61_T176_DEC_RESTORE_M2', got: o176.reverseSeek.steadyState.avgBudgetExecution.preferentialRestoreMonth });
  }
  gate61Checked++;
}

// =========================================================================
// GATE 62: Scale-Relative Positive Feasibility & Direct-Contribution Google Calendar Kernel (R13-G62 / T168, T171!)
checkpoint('GATE 62');
// =========================================================================
let gate62Checked = 0;
{
  const s168 = makeZero11();
  s168.acquisition.baseCpi = 2000.01; s168.acquisition.fixedRefSpend = 1_000_000_000; s168.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000);
  s168.funnel.scaleCvrDilution = 0.1; s168.skus.annual.enabled = true; s168.skus.annual.mixPercent = 100; s168.skus.annual.price = 2000; s168.skus.annual.introPrice = 2000;
  const o168 = runModel(s168);
  if (o168.reverseSeek.steadyState.canScaleToBreakeven || o168.reverseSeek.steadyState.avgFeasibleIntervals.length > 0 || o168.reverseSeek.steadyState.sustainedCalendarL3Intervals.length > 0) {
    failures.push({ gate: 'GATE62_T168_NEG_MARGIN_CENT_REJECT', ss: o168.reverseSeek.steadyState });
  }
  gate62Checked++;

  const s171 = makeZero11();
  s171.tokenEconomy.packUtilizationRate = 1; // Full redemption, matching T171 economics.
  s171.acquisition.baseCpi = 0.01; s171.funnel.directPaidCvr = 0; s171.economics.commissionMode = 'google_play'; s171.economics.enableSmallBizCap = true;
  s171.economics.monthlyPayroll = 15000; s171.secondary.freeUserIaaMonthlyArpu = 1; s171.secondary.freeUserAvgActiveMonths = 0.01;
  s171.tokenEconomy.enabled = true; s171.tokenEconomy.costInputMode = 'blended'; s171.tokenEconomy.blendedCostPer1MTokens = 1;
  s171.tokenEconomy.packsEnabled = true; s171.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1_000_000, tokensM: 700_000 }];
  s171.tokenEconomy.paygBuyerCvr = 1; s171.tokenEconomy.paygInitialPacks = 1000; s171.tokenEconomy.paygAdExposureRatio = 1;
  const o171 = runModel(s171);
  if (o171.reverseSeek.steadyState.canScaleToBreakeven || o171.reverseSeek.steadyState.avgFeasibleIntervals.length > 0 || o171.reverseSeek.steadyState.sustainedCalendarL3Intervals.length > 0) {
    failures.push({ gate: 'GATE62_T171_GOOGLE_DIRECT_CONTRIB', avgLen: o171.reverseSeek.steadyState.avgFeasibleIntervals.length, calLen: o171.reverseSeek.steadyState.sustainedCalendarL3Intervals.length });
  }
  gate62Checked++;
}

// =========================================================================
// GATE 63: Near-Harmonic GK15, Subnormal Amplitude Structural Divergence & Compensated Pre-Token Redline (R13-G63 / T172, T173, T174!)
checkpoint('GATE 63');
// =========================================================================
let gate63Checked = 0;
{
  const s172 = makeZero11();
  s172.acquisition.baseCpi = 0.01; s172.economics.renewalRefundRate = 0.00001; s172.economics.freeUserCogsPerInstall = 10210.33037195;
  s172.economics.monthlyPayroll = 1000; s172.skus.monthly.enabled = true; s172.skus.monthly.mixPercent = 100; s172.skus.monthly.periodDays = 30;
  s172.skus.monthly.price = 1000; s172.skus.monthly.introPrice = 1000; s172.skus.monthly.renewalModel = 'power_law';
  s172.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.0000000000008) }];
  const o172 = runModel(s172);
  if (Math.abs(o172.unitEconomics.matureMetrics.contributionLtvPerPaid - 10210.340371937433) > 1e-6 || o172.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE63_T172_NEAR_HARMONIC', ltv: o172.unitEconomics.matureMetrics.contributionLtvPerPaid, scale: o172.reverseSeek.steadyState.canScaleToBreakeven });
  }
  gate63Checked++;

  const s173 = makeZero11();
  s173.acquisition.monthlySpendSchedule = new Array(24).fill(100); s173.economics.paidSubMonthlyCogs = 1; s173.economics.monthlyPayroll = 10;
  s173.skus.monthly.enabled = true; s173.skus.monthly.mixPercent = 100; s173.skus.monthly.periodDays = 30;
  s173.skus.monthly.introPrice = 10; s173.skus.monthly.price = 0; s173.skus.monthly.renewalModel = 'power_law';
  s173.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  s173.skus.monthly.powerLawAOverride = 1e-323;
  const o173 = runModel(s173);
  if (!o173.unitEconomics.matureMetrics.hasNegativeDivergentTail || o173.reverseSeek.steadyState.canScaleToBreakeven) {
    failures.push({ gate: 'GATE63_T173_SUBNORMAL_AMPLITUDE', negDiv: o173.unitEconomics.matureMetrics.hasNegativeDivergentTail });
  }
  gate63Checked++;

  const s174 = makeZero11();
  s174.economics.paidSubMonthlyCogs = 10000; s174.economics.renewalRefundRate = 1.5e-17;
  s174.skus.annual.enabled = true; s174.skus.annual.mixPercent = 100; s174.skus.annual.introPrice = 0; s174.skus.annual.price = 120000;
  s174.skus.annual.renewalModel = 'power_law'; s174.skus.annual.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
  s174.tokenEconomy.enabled = true; s174.tokenEconomy.costInputMode = 'blended'; s174.tokenEconomy.blendedCostPer1MTokens = 1;
  const o174 = runModel(s174);
  if (o174.unitEconomics.tokenSummary.pureSafetyStatus !== 'already_negative' || o174.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM !== 0) {
    failures.push({ gate: 'GATE63_T174_PRE_TOKEN_REDLINE', status: o174.unitEconomics.tokenSummary.pureSafetyStatus, lim: o174.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM });
  }
  gate63Checked++;
}

// =========================================================================
// GATE 64: Positive-Divergent Sustained Payback & Complete Finite Output Contract (R13-G64 / T181, T182!)
checkpoint('GATE 64');
// =========================================================================
let gate64Checked = 0;
{
  const s181 = makeZero11();
  s181.acquisition.monthlySpendSchedule = new Array(24).fill(100); s181.economics.paidSubMonthlyCogs = 1;
  s181.skus.annual.enabled = true; s181.skus.annual.mixPercent = 100; s181.skus.annual.price = 120; s181.skus.annual.introPrice = 120;
  s181.skus.annual.renewalModel = 'power_law'; s181.skus.annual.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
  s181.tokenEconomy.enabled = true; s181.tokenEconomy.costInputMode = 'blended'; s181.tokenEconomy.blendedCostPer1MTokens = 1; s181.tokenEconomy.subMonthlyTokensM = 1;
  const o181 = runModel(s181);
  if (o181.unitEconomics.paidPaybackDay !== 0 || o181.unitEconomics.paybackStatus !== 'sustained' || o181.unitEconomics.paybackRelapsed) {
    failures.push({ gate: 'GATE64_T181_POS_DIV_D0', day: o181.unitEconomics.paidPaybackDay, status: o181.unitEconomics.paybackStatus, rel: o181.unitEconomics.paybackRelapsed });
  }
  gate64Checked++;

  const s182 = makeZero11();
  s182.acquisition.baseCpi = 0.01; s182.economics.renewalRefundRate = 1e-304;
  s182.skus.annual.enabled = true; s182.skus.annual.mixPercent = 100; s182.skus.annual.introPrice = 1; s182.skus.annual.price = 1000;
  s182.skus.annual.renewalModel = 'power_law'; s182.skus.annual.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
  const o182 = runModel(s182);
  let bad182 = 0;
  const walk182 = (v) => {
    if (typeof v === 'number') { if (!Number.isFinite(v)) bad182++; }
    else if (Array.isArray(v)) v.forEach(walk182);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk182);
  };
  walk182(o182);
  if (bad182 > 0) failures.push({ gate: 'GATE64_T182_FINITE_TREE', bad182 });
  gate64Checked++;
}

// =========================================================================
// GATE 65: Actual React SSR + Binary XLSX Executable Currency Parser & 1e15 Flooring Watchdog (R13-G65 / T169, T175, T183!)
checkpoint('GATE 65');
// =========================================================================
let gate65Checked = 0;
{
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const builtUi = esbuild.buildSync({
    stdin: {
      contents: `
        export { BreakevenBanner } from './src/components/BreakevenBanner';
        export { ReverseSeekTab } from './src/components/views/ReverseSeekTab';
      `,
      resolveDir: projectRoot,
      loader: 'tsx',
    },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['react', 'react-dom'],
    write: false,
  });
  const uiMod = { exports: {} };
  new Function('require', 'module', 'exports', builtUi.outputFiles[0].text)(require, uiMod, uiMod.exports);

  // T169: Verify EVERY actionable displayed USD/CNY amount in React SSR + XLSX is independently executable!
  const s169 = makeZero11();
  s169.displayCurrency = 'CNY'; s169.fxRate = 7.17; s169.acquisition.baseCpi = 0.01;
  s169.economics.launchMonthOfYear = 12; s169.economics.monthlyPayroll = 10138.30;
  s169.skus.annual.enabled = true; s169.skus.annual.mixPercent = 100; s169.skus.annual.price = 100; s169.skus.annual.introPrice = 100;
  const o169 = runModel(s169);
  const rsHtml = renderToStaticMarkup(React.createElement(uiMod.exports.ReverseSeekTab, { inputs: s169, output: o169, onChangeInputs: () => {} }));
  const wb169 = XLSX.read(XLSX.write(exMod.exports.buildModelWorkbook(s169, o169), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const s2_169 = XLSX.utils.sheet_to_json(wb169.Sheets['2_单客UE与反向倒推'], { header: 1 });
  const xText169 = JSON.stringify(s2_169.filter((r) => String(r[0]).includes('最低月广告费')));
  if (!rsHtml.includes('¥7.27') || rsHtml.includes('$1.0139') || rsHtml.includes('$1.01/月') || xText169.includes('$1.0139') || xText169.includes('$1.01/月')) {
    failures.push({ gate: 'GATE65_T169_EXECUTABLE_LABELS', has10139: rsHtml.includes('$1.0139'), has101: rsHtml.includes('$1.01/月') });
  }
  gate65Checked++;

  // T127 non-compact BreakevenBanner check
  const s127B = makeZero11();
  s127B.displayCurrency = 'CNY'; s127B.fxRate = 7.17; s127B.acquisition.monthlySpendSchedule = new Array(24).fill(1000);
  s127B.economics.commissionMode = 'apple_small_biz'; s127B.economics.enableSmallBizCap = true; s127B.economics.monthlyPayroll = 72700;
  s127B.skus.annual.enabled = true; s127B.skus.annual.mixPercent = 100; s127B.skus.annual.price = 9.22; s127B.skus.annual.introPrice = 9.22;
  const ban127 = renderToStaticMarkup(React.createElement(uiMod.exports.BreakevenBanner, { inputs: s127B, output: runModel(s127B) }));
  if (!ban127.includes('¥76,240.90') || ban127.includes('7.6万')) {
    failures.push({ gate: 'GATE65_T127_NON_COMPACT_BANNER' });
  }
  gate65Checked++;

  // T175: 1e15M Token limit bounded termination across floorSafeTokenLimit, React SSR & binary XLSX!
  const s175 = makeZero11();
  s175.skus.annual.enabled = true; s175.skus.annual.mixPercent = 100; s175.skus.annual.price = 120; s175.skus.annual.introPrice = 120;
  s175.tokenEconomy.enabled = true; s175.tokenEconomy.costInputMode = 'blended'; s175.tokenEconomy.blendedCostPer1MTokens = 1e-14;
  const t0_175 = Date.now();
  const o175 = runModel(s175);
  const f175 = engine.floorSafeTokenLimit(o175.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM ?? 0);
  const h175 = renderToStaticMarkup(React.createElement(uiMod.exports.BreakevenBanner, { inputs: s175, output: o175 }));
  const wb175 = exMod.exports.buildModelWorkbook(s175, o175);
  const dt175 = Date.now() - t0_175;
  if (dt175 > 2000 || f175.value > 1e15 || h175.length === 0 || wb175.SheetNames.length !== 7) {
    failures.push({ gate: 'GATE65_T175_1E15_TERMINATION', dt175, f175 });
  }
  gate65Checked++;
}

checkpoint('Complete');
console.log(JSON.stringify({
  status: failures.length === 0 ? 'ALL_65_GATES_PASSED' : 'FAILED',
  failureCount: failures.length,
  gate1_crossCapDeferredTrials: crossCapChecked,
  gate1_maxDeferredAfterFullFulfill: maxDeferredAfterFulfill,
  gate2_maxPureRedlineRoundTripErr: maxPureRedlineErr,
  gate2_maxBlendedRedlineRoundTripErr: maxBlendedRedlineErr,
  gate3_to_7_randomTrials: 500,
  maxGrossErr,
  maxChannelErr,
  maxCashIdErr,
  maxCpiRtErr,
  maxPaygRtErr,
  solverIntervalsChecked,
  gate8_excelCasesRoundTripped: excelCases.length,
  gate8_excelRoundTripMaxErr: excelRoundTripMaxErr,
  gate9_independentTailMaxErr: gate9MaxIndependentErr,
  gate10_powerLawRevocationMaxErr: gate10PowerLawMaxErr,
  gate11_steadyForwardDailyChecked: gate11Checked,
  gate12_deepInputRoundTripsChecked: gate12Checked,
  gate13_interiorProbesChecked: gate13InteriorProbes,
  gate14_destructiveSchemaChecks: gate14Checked,
  gate15_legalDomainChecks: gate15Checked,
  gate16_decimalPeriodMaxErr: gate16MaxErr,
  gate17_dailyCashMonotonicityChecks: gate17Checked,
  gate18_paygBuyerConservationChecks: gate18Checked,
  gate19_displayedEndpointChecks: gate19Checked,
  gate20_sameValueCvrIdentityChecks: gate20Checked,
  gate21_web2appTxConservationChecks: gate21Checked,
  gate22_multiYearPaybackChecks: gate22Checked,
  gate23_fieldDeletionChecks: gate23Checked,
  gate24_calendarL3Trials: gate24Trials,
  gate24_calendarL3PositiveBudgetVerified: gate24PositiveVerified,
  gate25_booleanAndChannelFieldDeletes: gate25Checked,
  gate26_highDenomPeriodMaxErr: gate26MaxErr,
  gate27_fractionalRefundPaybackChecks: gate27Checked,
  gate28_matureCalendarAndCycleChecks: gate28Checked,
  gate29_safeCpiDisplayChecks: gate29Checked,
  gate30_bidirectionalFeasibleVerified: gate30FeasibleVerified,
  gate30_bidirectionalInfeasibleVerified: gate30InfeasibleVerified,
  gate31_comprehensiveFieldDeletes: gate31Checked,
  gate32_rationalCalendarIdentityChecks: gate32Checked,
  gate33_ultraHighDenomMaxErr: gate33MaxErr,
  gate34_launchMonthAlignmentChecks: gate34Checked,
  gate35_periodResidueTailChecks: gate35Checked,
  gate36_unpaddedBudgetForwardChecks: gate36Checked,
  gate37_binaryXlsxSafeCpiChecks: gate37Checked,
  gate38_deepFiniteNodesScanned: gate38NodesScanned,
  gate39_discreteCentAndKinkChecks: gate39Checked,
  gate40_phaseTailAndY2DateChecks: gate40Checked,
  gate41_logSpaceAndHarmonicChecks: gate41Checked,
  gate42_schemaAndTinyStressChecks: gate42Checked,
  gate43_xlsxDisplayedLimitsChecks: gate43Checked,
  gate44_doubleDoubleAndFiniteChecks: gate44Checked,
  gate44_tinyPriceFiniteNodesScanned: gate44NodesScanned,
  gate45_currencyColdStartAndIntervalsChecks: gate45Checked,
  gate46_apple395AndPowerLawConsumablesChecks: gate46Checked,
  gate47_nanFreeExtremeDampingAndCancelChecks: gate47Checked,
  gate48_divergentTokenSplitExecAndPaygChecks: gate48Checked,
  gate49_dynamicPackDualTokenAndFloorChecks: gate49Checked,
  gate50_l4RoiDdStressAndD50370Checks: gate50Checked,
  gate51_exactCapBoundaryChecks: gate51Checked,
  gate52_interiorMinimaSplitChecks: gate52Checked,
  gate53_zeroSpendAndLaunchExpenseChecks: gate53Checked,
  gate54_syncedDisplayCurrencyAndColdStartChecks: gate54Checked,
  gate55_calendarUncertaintyPropagationChecks: gate55Checked,
  gate56_fractionalNearUnitSurvivalChecks: gate56Checked,
  gate57_adaptiveQuadratureAndTerminationChecks: gate57Checked,
  gate58_extremeTurnoverConservationAndLossChecks: gate58Checked,
  gate59_realizedTierTokenAndFloorChecks: gate59Checked,
  gate60_longHorizonIntracyclePaygChecks: gate60Checked,
  gate61_exactCapBoundaryAndRestoreChecks: gate61Checked,
  gate62_scaleRelativeAndGoogleKernelChecks: gate62Checked,
  gate63_nearHarmonicSubnormalPreTokenChecks: gate63Checked,
  gate64_posDivPaybackAndFiniteTreeChecks: gate64Checked,
  gate65_reactXlsxExecutableLabelsAnd1e15Checks: gate65Checked,
  failures: failures.slice(0, 10),
}, null, 2));

if (failures.length > 0) process.exit(1);
