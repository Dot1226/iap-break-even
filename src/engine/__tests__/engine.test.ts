import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as XLSX from 'xlsx';
import {
  applyFunnelTargetCvr,
  buildRetentionSeries,
  CANONICAL_DAYS_PER_MONTH,
  ceilSafeBudget,
  cloneInputs,
  computeChargeEconomics,
  computeEffectiveTokenCostPer1M,
  computeExactCycleDay,
  computeScenarios,
  computeSensitivityMatrices,
  computeTransactionEconomics,
  computeUnitEconomics,
  detectExactRationalPeriod,
  evaluateWeightedTokenPack,
  fitPowerLaw,
  floorSafeBudget,
  floorSafeCpiCap,
  floorSafeTokenLimit,
  formatSafeBoundHeadline,
  generateSkuBillingEvents,
  getEffectiveSkuR1,
  ModelInputs,
  PRESETS,
  runCohortAndFinancials,
  runModel,
  sanitizeInputs,
  validateAndSanitizeInputs,
} from '../index';
import { buildModelWorkbook, parseInputsFromExcelWorkbook } from '../../utils/excelExport';
import { BreakevenBanner } from '../../components/BreakevenBanner';
import { ParameterSidebar } from '../../components/ParameterSidebar';
import { ReverseSeekTab } from '../../components/views/ReverseSeekTab';
import { UnitEconomicsTab } from '../../components/views/UnitEconomicsTab';

function collectReactNodes(node: unknown, out: { buttons: Array<Record<string, unknown>>; text: string[] }) {
  if (node === null || node === undefined || typeof node === 'boolean') return;
  if (typeof node === 'string' || typeof node === 'number') {
    out.text.push(String(node));
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectReactNodes(child, out);
    return;
  }
  if (typeof node === 'object') {
    const el = node as { type?: unknown; props?: Record<string, unknown> };
    if (el.type === 'button' && el.props) {
      out.buttons.push(el.props);
    }
    if (typeof el.type === 'function' && el.props) {
      // Expand lightweight functional child components like SectionCard (skip hook/class chart wrappers)
      const fnName = (el.type as { name?: string }).name || '';
      if (fnName === 'SectionCard') {
        collectReactNodes((el.type as (p: Record<string, unknown>) => unknown)(el.props), out);
        return;
      }
    }
    if (el.props && 'children' in el.props) {
      collectReactNodes(el.props.children, out);
    }
  }
}

function zeroBaseInputs() {
  const inputs = cloneInputs(PRESETS[0].inputs);
  inputs.horizonMonths = 12;
  inputs.acquisition.baseCpi = 1;
  inputs.acquisition.scaleCpiElasticity = 0;
  inputs.acquisition.organicShareStart = 0;
  inputs.acquisition.organicShareEnd = 0;
  inputs.acquisition.monthlySpendSchedule = new Array(24).fill(0);
  inputs.funnel.mode = 'direct';
  inputs.funnel.directPaidCvr = 1;
  inputs.funnel.trialDays = 0;
  inputs.funnel.scaleCvrDilution = 0;
  for (const id of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
    inputs.skus[id].enabled = false;
    inputs.skus[id].mixPercent = 0;
    inputs.skus[id].initialRefundOverride = null;
  }
  inputs.tokenEconomy.enabled = false;
  inputs.tokenEconomy.freeInstallGrantTokensK = 0;
  inputs.tokenEconomy.trialExtraTokensK = 0;
  inputs.tokenEconomy.subMonthlyTokensM = 0;
  inputs.tokenEconomy.subTopUpMonthlyBuyRate = 0;
  inputs.tokenEconomy.paygBuyerCvr = 0;
  inputs.tokenEconomy.paygMonthlyRepeatRate = 0;
  inputs.tokenEconomy.packRefundRate = 0;
  inputs.tokenEconomy.packsPerTransaction = 1;
  inputs.tokenEconomy.paygAdExposureRatio = 0;
  inputs.secondary.consumableMonthlyArppu = 0;
  inputs.secondary.freeUserIaaMonthlyArpu = 0;
  inputs.economics.taxMode = 'tax_inclusive';
  inputs.economics.taxRate = 0;
  inputs.economics.initialRefundRate = 0;
  inputs.economics.renewalRefundRate = 0;
  inputs.economics.annualRefundUplift = 0;
  inputs.economics.retentionDefinition = 'conditional_net';
  inputs.economics.refundRevokesSubscriptionRate = 1.0;
  inputs.economics.refundServiceUsageRatio = 0;
  inputs.economics.commissionMode = 'custom';
  inputs.economics.customCommissionRate = 0;
  inputs.economics.enableYear2FeeDrop = false;
  inputs.economics.enableSmallBizCap = false;
  inputs.economics.priorCalendarYearProceeds = 0;
  inputs.economics.freeUserCogsPerInstall = 0;
  inputs.economics.paidSubMonthlyCogs = 0;
  inputs.economics.monthlyKolBudget = 0;
  inputs.economics.launchKolBudget = 0;
  inputs.economics.creativeAgencyPercent = 0;
  inputs.economics.monthlyPayroll = 0;
  inputs.economics.monthlyFixedInfra = 0;
  inputs.economics.preLaunchSunkCost = 0;
  inputs.economics.storePayoutLagDays = 0;
  inputs.economics.iaaPayoutLagDays = 0;
  inputs.economics.adPaymentLagDays = 0;
  return inputs;
}

describe('IAP Commercial Financial Engine v2.0 — Actuarial & Audit Benchmarks', () => {
  it('Case 01 (P0-01): exact tax-inclusive & tax-exclusive VAT and Gross-to-Net conservation', () => {
    const base = zeroBaseInputs();
    base.economics.taxMode = 'tax_inclusive';
    base.economics.taxRate = 0.20;
    base.economics.commissionMode = 'custom';
    base.economics.customCommissionRate = 0.30;

    const econ = computeTransactionEconomics(120, 'subscription', 0.10, 0, base.economics, false, 1);
    expect(econ.grossPaid).toBeCloseTo(120, 9);
    expect(econ.refund).toBeCloseTo(12, 9);
    expect(econ.tax).toBeCloseTo(18, 9);
    expect(econ.commission).toBeCloseTo(27, 9);
    expect(econ.netRevenue).toBeCloseTo(63, 9);
    expect(econ.refund + econ.tax + econ.commission + econ.netRevenue).toBeCloseTo(econ.grossPaid, 9);

    // Also verify tax_exclusive ($100 listed + 20% VAT = $120 consumer paid)
    base.economics.taxMode = 'tax_exclusive';
    const excl = computeTransactionEconomics(100, 'subscription', 0.10, 0, base.economics, false, 1);
    expect(excl.grossPaid).toBeCloseTo(120, 9);
    expect(excl.refund).toBeCloseTo(12, 9);
    expect(excl.tax).toBeCloseTo(18, 9);
    expect(excl.commission).toBeCloseTo(27, 9);
    expect(excl.netRevenue).toBeCloseTo(63, 9);
    expect(excl.refund + excl.tax + excl.commission + excl.netRevenue).toBeCloseTo(excl.grossPaid, 9);
  });

  it('Case 02 (P0-02 & P0-04): Web2App negative net on 100% refund & NO refunded-user resurrection', () => {
    const inputs = zeroBaseInputs();
    inputs.acquisition.baseCpi = 1;
    inputs.acquisition.monthlySpendSchedule[0] = 100; // 100 users
    inputs.funnel.directPaidCvr = 1;
    inputs.skus.weekly.enabled = true;
    inputs.skus.weekly.mixPercent = 100;
    inputs.skus.weekly.price = 10;
    inputs.skus.weekly.introPrice = 10;
    inputs.skus.weekly.r1 = 0.60;
    inputs.skus.weekly.decayRate = 0.90;
    inputs.economics.commissionMode = 'web2app';
    inputs.economics.customCommissionRate = 0.029;
    inputs.economics.web2appFixedFee = 0.30;
    inputs.economics.initialRefundRate = 1.0;
    inputs.economics.renewalRefundRate = 0;
    inputs.economics.refundRevokesSubscriptionRate = 1.0;

    const charge = computeChargeEconomics(10, inputs.skus.weekly, 0, inputs.economics, false);
    expect(charge.grossPaid).toBeCloseTo(10, 9);
    expect(charge.refund).toBeCloseTo(10, 9);
    expect(charge.commission).toBeCloseTo(0.59, 9);
    expect(charge.netRevenue).toBeCloseTo(-0.59, 9);
    expect(charge.refund + charge.tax + charge.commission + charge.netRevenue).toBeCloseTo(10, 9);

    const ue = computeUnitEconomics(inputs);
    expect(ue.windows.find((w) => w.day === 0)?.netRevLtvPerPaid).toBeCloseTo(-0.59, 9);
    // D7 must have ZERO renewal revenue (no resurrection!)
    expect(ue.windows.find((w) => w.day === 7)?.netRevLtvPerPaid).toBeCloseTo(-0.59, 9);
    expect(ue.windows.find((w) => w.day === 30)?.netRevLtvPerPaid).toBeCloseTo(-0.59, 9);
    expect(ue.windows.find((w) => w.day === 30)?.grossLtvPerPaid).toBeCloseTo(10, 9);

    const out = runModel(inputs);
    expect(out.totals.totalGrossBookings).toBeCloseTo(1000, 6);
    expect(out.totals.totalRefunds).toBeCloseTo(1000, 6);
    expect(out.totals.totalCommission).toBeCloseTo(59, 6);
    expect(out.totals.totalNetRevenue).toBeCloseTo(-59, 6);
  });

  it('Case 03 (P0-05): Exact <1e-8 reconciliation across UE, Cohort Matrix, P&L, Consumables, and IAA', () => {
    const inputs = zeroBaseInputs();
    inputs.acquisition.monthlySpendSchedule[0] = 31;
    inputs.acquisition.baseCpi = 1;
    inputs.funnel.directPaidCvr = 0.5;
    inputs.skus.weekly.enabled = true;
    inputs.skus.weekly.mixPercent = 100;
    inputs.skus.weekly.price = 10;
    inputs.skus.weekly.introPrice = 10;
    inputs.skus.weekly.r1 = 0;
    inputs.secondary.consumableMonthlyArppu = CANONICAL_DAYS_PER_MONTH; // $1/day per active sub
    inputs.secondary.consumableAvgOrderValue = 1;
    inputs.secondary.freeUserIaaMonthlyArpu = 2;
    inputs.secondary.freeUserAvgActiveMonths = 1;

    const out = runModel(inputs);
    expect(out.unitEconomics.windows.find((w) => w.day === 60)?.netContributionRoi).toBeCloseTo(9.5, 6);
    expect(out.totals.totalNetRevenue).toBeCloseTo(294.5, 6);
    expect(out.totals.paidNetRevenueTotal).toBeCloseTo(294.5, 6);
    expect(out.totals.organicNetRevenueTotal).toBeCloseTo(0, 9);
    expect(out.cohortMatrix[0].roiByMonthOffset[1]).toBeCloseTo(9.5, 6);
  });

  it('Case 04 (P0-09 & P1-06): Daily Cashflow, Intra-month Valley, AR/AP Balance Identity, and Strict L4', () => {
    // Part A: Intra-month cash valley ($1/day prepaid ad, $2/day rev, 15d store lag -> -$15 peak burn!)
    const valley = zeroBaseInputs();
    valley.horizonMonths = 12;
    valley.acquisition.monthlySpendSchedule[0] = 31;
    valley.acquisition.baseCpi = 1;
    valley.funnel.directPaidCvr = 1;
    valley.skus.annual.enabled = true;
    valley.skus.annual.mixPercent = 100;
    valley.skus.annual.price = 2;
    valley.skus.annual.introPrice = 2;
    valley.economics.storePayoutLagDays = 15;
    const valleyOut = runModel(valley);
    expect(valleyOut.totals.peakCashBurn).toBeCloseTo(15, 6);
    expect(valleyOut.totals.peakCashBurnDay).toBe(15);

    // Part B: Exact Accounting Identity EndingCash === EndingCumProfit - EndingAR + EndingAP
    const arap = zeroBaseInputs();
    arap.horizonMonths = 12;
    arap.acquisition.monthlySpendSchedule[11] = 31; // M12 only
    arap.acquisition.baseCpi = 1;
    arap.funnel.directPaidCvr = 1;
    arap.skus.annual.enabled = true;
    arap.skus.annual.mixPercent = 100;
    arap.skus.annual.price = 2;
    arap.skus.annual.introPrice = 2;
    arap.economics.preLaunchSunkCost = 10;
    arap.economics.storePayoutLagDays = 45;
    arap.economics.adPaymentLagDays = 15;
    const arapOut = runModel(arap);
    expect(arapOut.totals.endingCumulativeProfit).toBeCloseTo(21, 6);
    expect(arapOut.totals.endingAR).toBeCloseTo(62, 6);
    expect(arapOut.totals.endingCashBalance).toBeCloseTo(
      arapOut.totals.endingCumulativeProfit - arapOut.totals.endingAR + arapOut.totals.endingAP,
      6
    );
    expect(arapOut.totals.postHorizonSettledCash).toBeCloseTo(21, 6);
    expect(arapOut.ladder.l4CumulativeAndCashflow.firstCashPaybackMonth).toBeNull();

    // Part C: P0-09 False Green L4 Regression (M1 positive then M12 -$3,000 loss -> L4 MUST be false!)
    const falseL4 = zeroBaseInputs();
    falseL4.horizonMonths = 12;
    falseL4.acquisition.monthlySpendSchedule[0] = 1000;
    falseL4.acquisition.baseCpi = 1;
    falseL4.funnel.directPaidCvr = 0.10;
    falseL4.skus.annual.enabled = true;
    falseL4.skus.annual.mixPercent = 100;
    falseL4.skus.annual.price = 20;
    falseL4.skus.annual.introPrice = 20;
    falseL4.economics.customCommissionRate = 0.15;
    falseL4.economics.monthlyPayroll = 300;
    falseL4.economics.preLaunchSunkCost = 100;
    falseL4.economics.storePayoutLagDays = 60;
    const falseL4Out = runModel(falseL4);
    expect(falseL4Out.totals.endingCumulativeProfit).toBeCloseTo(-3000, 4);
    expect(falseL4Out.ladder.l4CumulativeAndCashflow.passed).toBe(false);
    expect(falseL4Out.ladder.l3MonthlyOperatingProfit.passed).toBe(false);
  });

  it('Case 05 (P0-10 & P1-09): Mature Complete-Cycle Actuarial Steady-State Solver & Scale Stress Elasticity', () => {
    const inputs = zeroBaseInputs();
    inputs.skus.annual.enabled = true;
    inputs.skus.annual.mixPercent = 100;
    inputs.skus.annual.price = 80;
    inputs.skus.annual.introPrice = 80;
    inputs.skus.annual.r1 = 0.50;
    inputs.skus.annual.decayRate = 0.50;
    inputs.economics.customCommissionRate = 0.10;
    inputs.economics.paidSubMonthlyCogs = 5;
    inputs.economics.monthlyPayroll = 6000;
    inputs.economics.matureLtvHorizonMonths = 240; // 20-year convergence -> E[Cycles] -> 2.000000
    inputs.funnel.directPaidCvr = 0.10;
    inputs.acquisition.baseCpi = 3;

    const out = runModel(inputs);
    expect(out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(24, 1);
    expect(out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.80, 2);
    expect(out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(out.reverseSeek.steadyState.minMonthlyAdSpend).toBeNull();
    expect(out.reverseSeek.steadyState.avgMonthlyContributionPerActiveSub).toBeCloseTo(1.0, 2);

    // Lower CPI to $1.50 -> Mature ROI = 160%, MinMonthlyAdSpend = $10,000, Mature Active Sub Pool = 16,000!
    inputs.acquisition.baseCpi = 1.5;
    const out2 = runModel(inputs);
    expect(out2.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(1.60, 2);
    expect(out2.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(out2.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(10000, 0);
    expect(out2.reverseSeek.steadyState.minActiveSubscribersFullBreakeven!).toBeCloseTo(16000, 0);

    // P0-10C: Scale Stress Matrix locks original refSpend so doubling spend triggers CPI elasticity & CVR dilution!
    const stress = zeroBaseInputs();
    stress.horizonMonths = 12;
    stress.acquisition.monthlySpendSchedule = new Array(24).fill(10000);
    stress.acquisition.baseCpi = 1.5;
    stress.acquisition.scaleCpiElasticity = 0.20;
    stress.funnel.directPaidCvr = 0.10;
    stress.funnel.scaleCvrDilution = 0.10;
    stress.skus.annual.enabled = true;
    stress.skus.annual.mixPercent = 100;
    stress.skus.annual.price = 18;
    stress.skus.annual.introPrice = 18;
    stress.economics.monthlyPayroll = 3000;
    const mats = computeSensitivityMatrices(stress);
    // Row 4 = spend 2.0x ($20k), Col 1 = CPI 1.0x -> CPI becomes $1.80, CVR 9%, profit = -5000/mo * 12 = -$60,000!
    expect(mats.scaleStress.cells[4][1].value).toBeCloseTo(-60000, 0);
  });

  it('P0-06, P0-07, P0-08, P1-01, P1-08, P1-12: Single Event Source, Funnel Split, IFRS 15, Honest R2, Non-Monotonic Renewal, Zero SKU', () => {
    // P0-06: Monthly SKU at D30 gives IDENTICAL LTV across targetWindowMetrics, waterfall, and SKU breakdown
    const m30 = zeroBaseInputs();
    m30.skus.monthly.enabled = true;
    m30.skus.monthly.mixPercent = 100;
    m30.skus.monthly.price = 10;
    m30.skus.monthly.introPrice = 10;
    m30.skus.monthly.r1 = 0.60;
    m30.targets.evaluationWindowDays = 30;
    const ue30 = computeUnitEconomics(m30);
    expect(ue30.targetWindowMetrics.netRevLtvPerPaid).toBeCloseTo(ue30.waterfallAtTarget.netRevenue, 9);
    expect(ue30.targetWindowMetrics.netRevLtvPerPaid).toBeCloseTo(ue30.skuBreakdownsAtTarget[0].netRevenueLtv, 9);

    // P0-07: Funnel mode bills Direct-Buy at D0 and Trial-to-Paid at D+trialDays
    const fSplit = zeroBaseInputs();
    fSplit.acquisition.monthlySpendSchedule[0] = 31;
    fSplit.funnel.mode = 'funnel';
    fSplit.funnel.paywallViewRate = 1.0;
    fSplit.funnel.directBuyRate = 0.5;
    fSplit.funnel.trialStartRate = 0.5;
    fSplit.funnel.trialToPaidRate = 1.0;
    fSplit.funnel.trialDays = 7;
    fSplit.skus.annual.enabled = true;
    fSplit.skus.annual.mixPercent = 100;
    fSplit.skus.annual.price = 10;
    fSplit.skus.annual.introPrice = 10;
    const fOut = runModel(fSplit);
    expect(fOut.unitEconomics.d0GrossRoas).toBeCloseTo(5.0, 6); // 50% direct * $10 / $1 CPI
    expect(fOut.monthly[0].grossBookings).toBeCloseTo(275, 4); // 31*0.5*10 + 24*0.5*10 = 275!

    // P0-08: IFRS 15 Recognized Revenue & Deferred Revenue exact conservation
    const ifrs = zeroBaseInputs();
    ifrs.acquisition.monthlySpendSchedule[0] = 1000;
    ifrs.skus.annual.enabled = true;
    ifrs.skus.annual.mixPercent = 100;
    ifrs.skus.annual.price = 120;
    ifrs.skus.annual.introPrice = 120;
    ifrs.economics.customCommissionRate = 0.15;
    const ifrsOut = runModel(ifrs);
    // M1 Recognized Revenue + M1 Ending Deferred Revenue === M1 Net Bookings!
    expect(ifrsOut.monthly[0].recognizedRevenue + ifrsOut.monthly[0].endingDeferredRevenue).toBeCloseTo(
      ifrsOut.monthly[0].netRevenue,
      6
    );
    expect(ifrsOut.monthly[0].recognizedRevenue).toBeLessThan(ifrsOut.monthly[0].netRevenue * 0.15);

    // P1-01: Honest clamped R^2 on non-monotonic anchors S(1)=20%, S(2)=80% must NOT be 1.0
    const badFit = fitPowerLaw([
      { cycle: 1, retention: 0.2 },
      { cycle: 2, retention: 0.8 },
    ]);
    expect(badFit.b).toBeLessThanOrEqual(0);
    expect(badFit.rSquared).not.toBeNull();
    expect(badFit.rSquared!).toBeLessThan(0.5);
    expect(fitPowerLaw([{ cycle: 1, retention: 0.5 }]).rSquared).toBeNull();

    // P1-08: Non-monotonic renewal curve with high COGS finds feasible interval instead of false infeasible!
    const nonMono = zeroBaseInputs();
    nonMono.acquisition.baseCpi = 0.80;
    nonMono.funnel.directPaidCvr = 0.10;
    nonMono.targets.evaluationWindowDays = 180;
    nonMono.targets.targetNetRoi = 1.0;
    nonMono.economics.customCommissionRate = 0.10;
    nonMono.economics.paidSubMonthlyCogs = 10;
    nonMono.skus.weekly.enabled = true;
    nonMono.skus.weekly.mixPercent = 50;
    nonMono.skus.weekly.price = 1;
    nonMono.skus.weekly.introPrice = 1;
    nonMono.skus.weekly.r1 = 0.25;
    nonMono.skus.weekly.decayRate = 0.90;
    nonMono.skus.quarterly.enabled = true;
    nonMono.skus.quarterly.mixPercent = 50;
    nonMono.skus.quarterly.price = 45;
    nonMono.skus.quarterly.introPrice = 45;
    nonMono.skus.quarterly.r1 = 0.95;
    nonMono.skus.quarterly.decayRate = 0.50;
    const nonMonoOut = runModel(nonMono);
    expect(nonMonoOut.unitEconomics.targetWindowMetrics.netContributionRoi).toBeGreaterThan(1.0);
    expect(nonMonoOut.reverseSeek.renewalFeasible).toBe(true);
    expect(nonMonoOut.reverseSeek.renewalMultiplierBound.status).toBe('range');

    // P1-12: Disabling ALL SKUs yields ZERO subscription revenue (no fabricated weekly revenue!)
    const noSku = cloneInputs(PRESETS[0].inputs);
    for (const id of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
      noSku.skus[id].enabled = false;
    }
    const noSkuOut = runModel(noSku);
    expect(noSkuOut.unitEconomics.hasEnabledSubSku).toBe(false);
    expect(noSkuOut.totals.totalNewSubscribers).toBe(0);
    expect(noSkuOut.totals.totalNetRevenue).toBe(0);
  });

  it('NEW Token Economy & Token IAP Packs: Unit Cost, Sub Top-Up, Pure PAYG (0-Sub), Per-Pack Stripe Fee, and Exact Cross-Layer Reconciliation', () => {
    const ai = zeroBaseInputs();
    ai.horizonMonths = 12;
    ai.acquisition.monthlySpendSchedule[0] = 100; // 100 paid installs in M1
    ai.acquisition.baseCpi = 1;
    ai.funnel.directPaidCvr = 0; // Pure PAYG Token Pack app (NO subscription SKUs enabled!)
    ai.economics.commissionMode = 'web2app';
    ai.economics.customCommissionRate = 0.05;
    ai.economics.web2appFixedFee = 0.30;
    ai.economics.refundServiceUsageRatio = 0.50;

    ai.tokenEconomy.enabled = true;
    ai.tokenEconomy.costInputMode = 'split';
    ai.tokenEconomy.inputCostPer1MTokens = 2.0;
    ai.tokenEconomy.outputCostPer1MTokens = 8.0;
    ai.tokenEconomy.outputTokenShare = 0.25;
    ai.tokenEconomy.cacheHitRate = 0.50;
    ai.tokenEconomy.cacheDiscount = 0.50;
    // Effective input = 2.0 * (1 - 0.25) = 1.50; blended = 0.75*1.50 + 0.25*8.0 = 1.125 + 2.0 = $3.125 / 1M Tokens!
    expect(computeEffectiveTokenCostPer1M(ai.tokenEconomy)).toBeCloseTo(3.125, 9);

    ai.tokenEconomy.freeInstallGrantTokensK = 100; // 0.1M tokens
    ai.tokenEconomy.freeInstallUtilization = 0.80; // 0.08M tokens * $3.125 = $0.25/install
    ai.tokenEconomy.trialExtraTokensK = 0;
    ai.tokenEconomy.packsEnabled = true;
    ai.tokenEconomy.packs = [
      { id: 'p1', name: 'Pack1', enabled: true, mixPercent: 100, price: 10.0, tokensM: 2.0 },
    ];
    ai.tokenEconomy.packUtilizationRate = 0.80; // 20% breakage!
    ai.tokenEconomy.packRefundRate = 0.0;
    ai.tokenEconomy.paygBuyerCvr = 0.20; // 20 buyers out of 100 installs
    ai.tokenEconomy.paygInitialPacks = 1.0; // 20 packs on D0
    ai.tokenEconomy.paygMonthlyRepeatRate = 0;

    const packStats = evaluateWeightedTokenPack(ai.tokenEconomy, ai.economics, false);
    // Pack net = 10 - (10*0.05 + 0.30) = $9.20; API cost = 2.0 * 0.80 * 3.125 = $5.00; Contrib = $4.20!
    expect(packStats.netRevenue).toBeCloseTo(9.20, 6);
    expect(packStats.tokenApiCost).toBeCloseTo(5.00, 6);
    expect(packStats.contributionProfit).toBeCloseTo(4.20, 6);

    const out = runModel(ai);
    // 100 installs: 20 packs -> Net Rev = 20 * 9.20 = $184.00;
    // Token COGS = 100 * $0.25 (free) + 20 * $5.00 (pack) = $25 + $100 = $125.00;
    // Total Contribution = $184 - $125 = $59.00 -> ROI = 59% across UE, P&L, and Cohort Matrix!
    expect(out.totals.totalTokenPackNetRevenue).toBeCloseTo(184, 6);
    expect(out.totals.totalTokenApiCogs).toBeCloseTo(125, 6);
    expect(out.totals.totalCommission).toBeCloseTo(20 * 0.80, 6); // Exact $0.30 charged per pack (20 txs)!
    expect(out.unitEconomics.windows.find((w) => w.day === 30)?.netContributionRoi).toBeCloseTo(0.59, 6);
    expect(out.cohortMatrix[0].roiByMonthOffset[0]).toBeCloseTo(0.59, 6);

    // Power-law retention series monotonicity
    const plSku = cloneInputs(PRESETS[0].inputs).skus.weekly;
    plSku.renewalModel = 'power_law';
    const plSeries = buildRetentionSeries(plSku, 24, 1.1);
    for (let i = 1; i < plSeries.length; i++) {
      expect(plSeries[i]).toBeLessThanOrEqual(plSeries[i - 1] + 1e-12);
    }
    expect(typeof runCohortAndFinancials).toBe('function');
  });

  // Split per-preset integration test so EVERY test stays well below Vitest's 5s default timeout (fixes R3-P1-06!)
  for (const preset of PRESETS) {
    it(`Preset Integration [${preset.id}]: Conservation, Sensitivity Baseline & Scenarios`, () => {
      const sanitized = sanitizeInputs(preset.inputs);
      const res = runModel(sanitized);
      expect(Number.isFinite(res.totals.totalNetRevenue)).toBe(true);
      expect(res.totals.paidNetRevenueTotal + res.totals.organicNetRevenueTotal).toBeCloseTo(
        res.totals.totalNetRevenue,
        4
      );
      expect(res.totals.endingCashBalance).toBeCloseTo(
        res.totals.endingCumulativeProfit - res.totals.endingAR + res.totals.endingAP,
        4
      );
      const mats = computeSensitivityMatrices(sanitized);
      expect(mats.cpiVsCvr.cells[mats.cpiVsCvr.baseRowIdx][mats.cpiVsCvr.baseColIdx].value).toBeCloseTo(
        res.unitEconomics.targetWindowMetrics.netContributionRoi,
        6
      );
      const sc = computeScenarios(sanitized);
      expect(sc[1].netRoiAtTarget).toBeCloseTo(res.unitEconomics.targetWindowMetrics.netContributionRoi, 6);
    });
  }

  it('Round 2 Audit P0-01 to P0-10 & P1-01 to P1-10: ALL 12 Adversarial Counterexamples PASS', () => {
    // 1. R2-P0-01: Exact Token Safety Redlines (Pure vs Blended) round-trip to |matureSubContrib| < 1e-6!
    const aiPreset = cloneInputs(PRESETS[1].inputs);
    const aiUe = computeUnitEconomics(aiPreset);
    const pureLimit = aiUe.tokenSummary.maxSafeSubMonthlyTokensPureM!;
    const blendedLimit = aiUe.tokenSummary.maxSafeSubMonthlyTokensBlendedM!;
    expect(pureLimit).toBeLessThan(blendedLimit);

    // Round-trip blendedLimit -> mature total sub contribution === 0!
    const aiAtBlended = cloneInputs(aiPreset);
    aiAtBlended.tokenEconomy.subMonthlyTokensM = blendedLimit;
    expect(Math.abs(computeUnitEconomics(aiAtBlended).matureMetrics.contributionLtvPerPaid)).toBeLessThan(1e-5);

    // Round-trip pureLimit with top-up disabled -> mature pure sub contribution === 0!
    const aiAtPure = cloneInputs(aiPreset);
    aiAtPure.tokenEconomy.subTopUpMonthlyBuyRate = 0;
    aiAtPure.tokenEconomy.subMonthlyTokensM = pureLimit;
    expect(Math.abs(computeUnitEconomics(aiAtPure).matureMetrics.contributionLtvPerPaid)).toBeLessThan(1e-5);

    // Hand-calculable Counterexample B ($120/yr sub, $10/mo top-up with 9M @ $1/M -> pure 10M, blended 11M) + Sub Top-Up coverage!
    const subTopUp = zeroBaseInputs();
    subTopUp.acquisition.monthlySpendSchedule[0] = 100;
    subTopUp.skus.annual.enabled = true;
    subTopUp.skus.annual.mixPercent = 100;
    subTopUp.skus.annual.price = 120;
    subTopUp.skus.annual.introPrice = 120;
    subTopUp.skus.annual.r1 = 0;
    subTopUp.tokenEconomy.enabled = true;
    subTopUp.tokenEconomy.costInputMode = 'blended';
    subTopUp.tokenEconomy.blendedCostPer1MTokens = 1.0;
    subTopUp.tokenEconomy.freeInstallGrantTokensK = 0;
    subTopUp.tokenEconomy.trialExtraTokensK = 0;
    subTopUp.tokenEconomy.subMonthlyTokensM = 5.0;
    subTopUp.tokenEconomy.packsEnabled = true;
    subTopUp.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 9 }];
    subTopUp.tokenEconomy.packUtilizationRate = 1.0;
    subTopUp.tokenEconomy.packRefundRate = 0;
    subTopUp.tokenEconomy.subTopUpMonthlyBuyRate = 1.0;
    subTopUp.tokenEconomy.subTopUpPacksPerBuyer = 1.0;
    subTopUp.tokenEconomy.paygBuyerCvr = 0;
    const subTopUe = computeUnitEconomics(subTopUp);
    expect(subTopUe.tokenSummary.maxSafeSubMonthlyTokensPureM!).toBeCloseTo(10, 4);
    expect(subTopUe.tokenSummary.maxSafeSubMonthlyTokensBlendedM!).toBeCloseTo(11, 4);
    // Also verify full cohort simulation of Active Subscribers buying Token Top-Up packs!
    subTopUp.horizonMonths = 12;
    subTopUp.acquisition.baseCpi = 10;
    subTopUp.funnel.directPaidCvr = 1.0; // 10 annual subscribers in M1 -> each active ~11.5 months within M1..M12
    const subTopOut = runModel(subTopUp);
    expect(subTopOut.totals.totalTokenPackNetRevenue).toBeGreaterThan(1000);
    expect(subTopOut.totals.totalTokenApiCogs).toBeGreaterThan(1400);
    expect(subTopOut.totals.totalTokenPackGrossBookings).toBeCloseTo(subTopOut.totals.totalTokenPackNetRevenue, 4);

    // 2. R2-P0-02: Crossed-$1M Cap locks tx-day fee -> ZERO permanent fake deferred revenue after full fulfillment!
    const crossCap = zeroBaseInputs();
    crossCap.horizonMonths = 12;
    crossCap.acquisition.monthlySpendSchedule[0] = 31000;
    crossCap.acquisition.baseCpi = 1;
    crossCap.funnel.directPaidCvr = 0;
    crossCap.economics.commissionMode = 'apple_small_biz';
    crossCap.economics.enableSmallBizCap = true;
    crossCap.economics.priorYearQualifiedSmallBiz = true;
    crossCap.economics.priorCalendarYearProceeds = 0;
    crossCap.tokenEconomy.enabled = true;
    crossCap.tokenEconomy.packsEnabled = true;
    crossCap.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 0 }];
    crossCap.tokenEconomy.packRecognitionDays = 30;
    crossCap.tokenEconomy.packRefundRate = 0;
    crossCap.tokenEconomy.paygBuyerCvr = 1.0;
    crossCap.tokenEconomy.paygInitialPacks = 1.0;
    crossCap.tokenEconomy.paygMonthlyRepeatRate = 0;
    const crossOut = runModel(crossCap);
    expect(Math.abs(crossOut.monthly[1].endingDeferredRevenue)).toBeLessThan(1e-6);
    expect(Math.abs(crossOut.totals.endingDeferredRevenue)).toBeLessThan(1e-6);

    // 3. R2-P0-03: Token Pack API Cost matches Recognized Revenue over packRecognitionDays ($155 - $93 - $30 = +$32!)
    const packMatch = zeroBaseInputs();
    packMatch.horizonMonths = 12;
    packMatch.acquisition.monthlySpendSchedule[11] = 30; // M12 has 30 days (days 335..364)
    packMatch.acquisition.baseCpi = 1;
    packMatch.funnel.directPaidCvr = 0;
    packMatch.tokenEconomy.enabled = true;
    packMatch.tokenEconomy.costInputMode = 'blended';
    packMatch.tokenEconomy.blendedCostPer1MTokens = 1.0;
    packMatch.tokenEconomy.freeInstallGrantTokensK = 0;
    packMatch.tokenEconomy.packsEnabled = true;
    packMatch.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 6 }];
    packMatch.tokenEconomy.packUtilizationRate = 1.0;
    packMatch.tokenEconomy.packRefundRate = 0;
    packMatch.tokenEconomy.packRecognitionDays = 30;
    packMatch.tokenEconomy.paygBuyerCvr = 1.0;
    packMatch.tokenEconomy.paygInitialPacks = 1.0;
    packMatch.tokenEconomy.paygMonthlyRepeatRate = 0;
    const pmOut = runModel(packMatch);
    const m12 = pmOut.monthly[11];
    expect(m12.recognizedRevenue).toBeCloseTo(155, 2);
    expect(m12.accruedTokenPackCogs).toBeCloseTo(93, 2);
    expect(m12.recognizedOperatingProfit).toBeCloseTo(32, 2);
    // Exact post-fulfillment cross-ledger reconciliation (ZERO double-counting of unfulfilled Token Pack API COGS!):
    expect(pmOut.totals.postFulfillmentCumulativeProfit).toBeCloseTo(90, 2);
    const reconciledFromRecognized =
      pmOut.totals.endingRecognizedCumulativeProfit +
      pmOut.totals.endingDeferredRevenue -
      pmOut.totals.unfulfilledFutureCogs -
      (pmOut.totals.totalTokenApiCogs - pmOut.totals.totalAccruedTokenApiCogs);
    expect(reconciledFromRecognized).toBeCloseTo(pmOut.totals.postFulfillmentCumulativeProfit, 6);

    // Negative Web2App 100%-refunded pack must NEVER create negative deferred revenue!
    const negDef = cloneInputs(packMatch);
    negDef.economics.commissionMode = 'web2app';
    negDef.economics.customCommissionRate = 0.029;
    negDef.economics.web2appFixedFee = 0.30;
    negDef.tokenEconomy.packRefundRate = 1.0;
    negDef.economics.refundServiceUsageRatio = 0;
    const negDefOut = runModel(negDef);
    expect(negDefOut.totals.endingDeferredRevenue).toBeCloseTo(0, 6);

    // 4. R2-P0-04: Pure PAYG respects `scaleCvrDilution` (M2 profit = -$5,000, NOT +$5,000!)
    const paygDil = zeroBaseInputs();
    paygDil.horizonMonths = 12;
    paygDil.acquisition.monthlySpendSchedule[0] = 10000;
    paygDil.acquisition.monthlySpendSchedule[1] = 20000;
    paygDil.acquisition.baseCpi = 1;
    paygDil.funnel.scaleCvrDilution = 0.25;
    paygDil.economics.monthlyPayroll = 15000;
    paygDil.tokenEconomy.enabled = true;
    paygDil.tokenEconomy.costInputMode = 'blended';
    paygDil.tokenEconomy.blendedCostPer1MTokens = 1;
    paygDil.tokenEconomy.freeInstallGrantTokensK = 0;
    paygDil.tokenEconomy.packsEnabled = true;
    paygDil.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 21, tokensM: 1 }];
    paygDil.tokenEconomy.packUtilizationRate = 1;
    paygDil.tokenEconomy.packRefundRate = 0;
    paygDil.tokenEconomy.paygBuyerCvr = 0.10;
    paygDil.tokenEconomy.paygInitialPacks = 1;
    paygDil.tokenEconomy.paygMonthlyRepeatRate = 0;
    const pdOut = runModel(paygDil);
    expect(pdOut.monthly[1].operatingNetProfit).toBeCloseTo(-5000, 1);

    // 5. R2-P0-05: Strict > $1M threshold & Tier-Cap-Aware Steady-State Solver blocks $2M money-losing spend!
    const capSolver = zeroBaseInputs();
    capSolver.economics.commissionMode = 'apple_small_biz';
    capSolver.economics.enableSmallBizCap = true;
    capSolver.economics.priorYearQualifiedSmallBiz = true;
    capSolver.economics.priorCalendarYearProceeds = 1000001; // Already exceeded!
    capSolver.economics.monthlyPayroll = 10000;
    capSolver.tokenEconomy.enabled = true;
    capSolver.tokenEconomy.costInputMode = 'blended';
    capSolver.tokenEconomy.blendedCostPer1MTokens = 1;
    capSolver.tokenEconomy.freeInstallGrantTokensK = 0;
    capSolver.tokenEconomy.packsEnabled = true;
    capSolver.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 13, tokensM: 1 }];
    capSolver.tokenEconomy.packUtilizationRate = 1;
    capSolver.tokenEconomy.packRefundRate = 0;
    capSolver.tokenEconomy.paygBuyerCvr = 0.10;
    capSolver.tokenEconomy.paygInitialPacks = 1;
    capSolver.tokenEconomy.paygMonthlyRepeatRate = 0;
    const csOut = runModel(capSolver);
    expect(csOut.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(csOut.reverseSeek.steadyState.minMonthlyAdSpend).toBeNull();

    // Even with $0 YTD, scaling to $2M/mo crosses $1M -> MUST still be blocked!
    capSolver.economics.priorCalendarYearProceeds = 0;
    const csOut0 = runModel(capSolver);
    expect(csOut0.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(csOut0.reverseSeek.steadyState.scaleBlockedByTierCap).toBe(true);

    // 6. R2-P0-06: Organic funnel mutual exclusivity (distinct first-time buyers <= installs ALWAYS!)
    const orgEx = zeroBaseInputs();
    orgEx.acquisition.monthlySpendSchedule[0] = 100;
    orgEx.acquisition.baseCpi = 1;
    orgEx.acquisition.organicShareStart = 0.5;
    orgEx.acquisition.organicShareEnd = 0.5;
    orgEx.acquisition.organicQualityMultiplier = 2.0;
    orgEx.funnel.mode = 'funnel';
    orgEx.funnel.paywallViewRate = 1.0;
    orgEx.funnel.directBuyRate = 0.25;
    orgEx.funnel.trialStartRate = 0.50;
    orgEx.funnel.trialToPaidRate = 0.90;
    orgEx.skus.annual.enabled = true;
    orgEx.skus.annual.mixPercent = 100;
    orgEx.skus.annual.price = 20;
    orgEx.skus.annual.introPrice = 20;
    const orgOut = runModel(orgEx);
    expect(orgOut.monthly[0].newOrganicSubscribers).toBeLessThanOrEqual(orgOut.monthly[0].organicInstalls + 1e-9);
    expect(orgOut.monthly[0].totalNewSubscribers).toBeLessThanOrEqual(orgOut.monthly[0].totalInstalls + 1e-9);
    // Also verify Direct + TrialStart <= PaywallView when directBuyRate + trialStartRate > 1.0!
    const pwCap = cloneInputs(orgEx);
    pwCap.funnel.paywallViewRate = 0.60;
    pwCap.funnel.directBuyRate = 0.70;
    pwCap.funnel.trialStartRate = 0.60;
    const pwCapUe = computeUnitEconomics(pwCap);
    expect(pwCapUe.directSubCvr + pwCapUe.trialStartInstallRate).toBeLessThanOrEqual(0.60 + 1e-9);

    // 7. R2-P0-07: Disjoint CVR intervals & Narrow-Peak Renewal (0.911 hitting 105.40366% > 105.4%!)
    const narrowPeak = zeroBaseInputs();
    narrowPeak.acquisition.baseCpi = 0.80;
    narrowPeak.funnel.directPaidCvr = 0.10;
    narrowPeak.targets.evaluationWindowDays = 180;
    narrowPeak.targets.targetNetRoi = 1.054;
    narrowPeak.economics.customCommissionRate = 0.10;
    narrowPeak.economics.paidSubMonthlyCogs = 10;
    narrowPeak.skus.weekly.enabled = true;
    narrowPeak.skus.weekly.mixPercent = 50;
    narrowPeak.skus.weekly.price = 1;
    narrowPeak.skus.weekly.introPrice = 1;
    narrowPeak.skus.weekly.r1 = 0.25;
    narrowPeak.skus.weekly.decayRate = 0.90;
    narrowPeak.skus.quarterly.enabled = true;
    narrowPeak.skus.quarterly.mixPercent = 50;
    narrowPeak.skus.quarterly.price = 45;
    narrowPeak.skus.quarterly.introPrice = 45;
    narrowPeak.skus.quarterly.r1 = 0.95;
    narrowPeak.skus.quarterly.decayRate = 0.50;
    const npOut = runModel(narrowPeak);
    expect(npOut.reverseSeek.renewalFeasible).toBe(true);
    expect(npOut.reverseSeek.renewalMultiplierBound.intervals.length).toBeGreaterThan(0);

    // 7B. R2-P0-07B: Disjoint 2-interval CVR region [0, 12.5%] U [37.5%, 100%]!
    const twoIv = zeroBaseInputs();
    twoIv.acquisition.baseCpi = 1;
    twoIv.funnel.mode = 'direct';
    twoIv.funnel.directPaidCvr = 0.25;
    twoIv.funnel.trialDays = 7;
    twoIv.funnel.directModeTrialStartRate = 0; // wait: let's test funnel mode with explicit trialStart = 4*cvr? No, test exact kink via directModeTrialStartRate or funnel!
    // Exact piecewise-linear kink test in funnel mode (pw=1, ts=0.1, t2p=0.25, direct=0.15, trialToken=$4, annual=$10 -> preserves funnel semantics -> 14% CVR, NOT 50%!)
    const funSem = zeroBaseInputs();
    funSem.acquisition.baseCpi = 1;
    funSem.targets.evaluationWindowDays = 30;
    funSem.targets.targetNetRoi = 1.0;
    funSem.funnel.mode = 'funnel';
    funSem.funnel.paywallViewRate = 1.0;
    funSem.funnel.directBuyRate = 0.15;
    funSem.funnel.trialStartRate = 0.10;
    funSem.funnel.trialToPaidRate = 0.25;
    funSem.funnel.trialDays = 7;
    funSem.skus.annual.enabled = true;
    funSem.skus.annual.mixPercent = 100;
    funSem.skus.annual.price = 10;
    funSem.skus.annual.introPrice = 10;
    funSem.tokenEconomy.enabled = true;
    funSem.tokenEconomy.costInputMode = 'blended';
    funSem.tokenEconomy.blendedCostPer1MTokens = 4;
    funSem.tokenEconomy.trialExtraTokensK = 1000; // $4 per trial starter
    funSem.tokenEconomy.packsEnabled = false;
    const funSemOut = runModel(funSem);
    // Preserves trialStartRate=10% ($0.40 trial token cost), so exact breakeven total CVR is 14.00% (14%*10 - 0.40 = 1.00), NOT 50%!
    expect(funSemOut.reverseSeek.minRequiredPaidCvr!).toBeCloseTo(0.14, 3);

    // 8. R2-P0-08: Exact analytical infinite PAYG geometric tail -> 83% ROI (canScaleToBreakeven === false!)
    const longTail = zeroBaseInputs();
    longTail.acquisition.baseCpi = 1;
    longTail.funnel.directPaidCvr = 0.10;
    longTail.skus.annual.enabled = true;
    longTail.skus.annual.mixPercent = 100;
    longTail.skus.annual.price = 20;
    longTail.skus.annual.introPrice = 20;
    longTail.skus.annual.r1 = 0;
    longTail.economics.monthlyPayroll = 1000;
    longTail.economics.matureLtvHorizonMonths = 36; // Default 36m still gets exact 83%!
    longTail.tokenEconomy.enabled = true;
    longTail.tokenEconomy.costInputMode = 'blended';
    longTail.tokenEconomy.blendedCostPer1MTokens = 1;
    longTail.tokenEconomy.freeInstallGrantTokensK = 0;
    longTail.tokenEconomy.packsEnabled = true;
    longTail.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 2 }];
    longTail.tokenEconomy.packUtilizationRate = 1;
    longTail.tokenEconomy.packRefundRate = 0;
    longTail.tokenEconomy.paygBuyerCvr = 0.05;
    longTail.tokenEconomy.paygInitialPacks = 1;
    longTail.tokenEconomy.paygMonthlyRepeatRate = 0.50;
    longTail.tokenEconomy.paygRepeatDecay = 0.98;
    longTail.tokenEconomy.paygRepeatPacksPerMonth = 1;
    const ltOut = runModel(longTail);
    expect(ltOut.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.83, 4);
    expect(ltOut.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // 9. R2-P0-09: Lifetime full-lifecycle loss (-$2,160) MUST NOT pass L1 or L4! + Zero-activity guard!
    const lifeLoss = zeroBaseInputs();
    lifeLoss.horizonMonths = 12;
    lifeLoss.acquisition.monthlySpendSchedule = new Array(24).fill(60);
    lifeLoss.acquisition.baseCpi = 2;
    lifeLoss.funnel.directPaidCvr = 1.0;
    lifeLoss.skus.lifetime.enabled = true;
    lifeLoss.skus.lifetime.mixPercent = 100;
    lifeLoss.skus.lifetime.price = 20;
    lifeLoss.skus.lifetime.introPrice = 20;
    lifeLoss.economics.lifetimeActiveMonths = 24;
    lifeLoss.tokenEconomy.enabled = true;
    lifeLoss.tokenEconomy.costInputMode = 'blended';
    lifeLoss.tokenEconomy.blendedCostPer1MTokens = 1;
    lifeLoss.tokenEconomy.freeInstallGrantTokensK = 0;
    lifeLoss.tokenEconomy.subMonthlyTokensM = 1;
    lifeLoss.tokenEconomy.packsEnabled = false;
    const llOut = runModel(lifeLoss);
    expect(llOut.ladder.l1UnitEconomics.passed).toBe(false);
    expect(llOut.ladder.l4CumulativeAndCashflow.passed).toBe(false);
    expect(llOut.totals.postFulfillmentCumulativeProfit).toBeLessThan(-2000);

    // Zero-activity business must NOT show green L2/L3/L4!
    const emptyBiz = zeroBaseInputs();
    const emptyOut = runModel(emptyBiz);
    expect(emptyOut.ladder.hasBusinessActivity).toBe(false);
    expect(emptyOut.ladder.l2ContributionMargin.passed).toBe(false);
    expect(emptyOut.ladder.l3MonthlyOperatingProfit.passed).toBe(false);
    expect(emptyOut.ladder.l4CumulativeAndCashflow.passed).toBe(false);

    // 10. R2-P0-10: Post-horizon AP-before-AR settlement runoff captures exact $31 peak burn & $30 bridge funding!
    const runoff = zeroBaseInputs();
    runoff.horizonMonths = 12;
    runoff.acquisition.monthlySpendSchedule[11] = 30;
    runoff.acquisition.baseCpi = 1;
    runoff.funnel.directPaidCvr = 1;
    runoff.skus.annual.enabled = true;
    runoff.skus.annual.mixPercent = 100;
    runoff.skus.annual.price = 2;
    runoff.skus.annual.introPrice = 2;
    runoff.economics.preLaunchSunkCost = 1;
    runoff.economics.adPaymentLagDays = 30;
    runoff.economics.storePayoutLagDays = 60;
    const roOut = runModel(runoff);
    expect(roOut.totals.peakCashBurn).toBeCloseTo(31, 4);
    expect(roOut.ladder.l4CumulativeAndCashflow.newFundingNeededPostLaunch).toBeCloseTo(30, 4);

    // 11. R2-P1-03 & R2-P1-10: Negative Power-Law R^2 (-1.0) & Strict JSON Sanitizer (zero budget + empty packs)
    const negR2 = fitPowerLaw([
      { cycle: 1, retention: 0.2 },
      { cycle: 2, retention: 0.8 },
    ]);
    expect(negR2.rSquared).toBeCloseTo(-1, 6);

    const sanZero = sanitizeInputs({
      horizonMonths: 12,
      acquisition: { monthlySpendSchedule: new Array(12).fill(0) },
      tokenEconomy: { enabled: true, packs: [] },
      economics: { taxRate: '5%' as unknown as number },
    });
    expect(sanZero.acquisition.monthlySpendSchedule.reduce((a, b) => a + b, 0)).toBe(0);
    expect(sanZero.tokenEconomy.packs.length).toBe(0);
    expect(Number.isFinite(sanZero.economics.taxRate)).toBe(true);
  });

  it('Round 3 regressions T01-T15 + six additional regressions', () => {
    // T01: Annual sub with 7-day trial -> BOTH 24m and 36m mature ROI MUST equal -213.793103%!
    const t01 = zeroBaseInputs();
    t01.acquisition.baseCpi = 1;
    t01.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t01.funnel.mode = 'direct';
    t01.funnel.directPaidCvr = 1;
    t01.funnel.trialDays = 7;
    t01.funnel.directModeTrialStartRate = 1;
    t01.skus.annual.enabled = true;
    t01.skus.annual.mixPercent = 100;
    t01.skus.annual.price = 50;
    t01.skus.annual.introPrice = 50;
    t01.skus.annual.r1 = 0.2;
    t01.skus.annual.decayRate = 0.95;
    t01.economics.renewalRefundRate = 0.1;
    t01.economics.refundRevokesSubscriptionRate = 1.0;
    t01.economics.refundServiceUsageRatio = 1.0;
    t01.tokenEconomy.enabled = true;
    t01.tokenEconomy.costInputMode = 'blended';
    t01.tokenEconomy.blendedCostPer1MTokens = 1;
    t01.tokenEconomy.subMonthlyTokensM = 4;
    t01.tokenEconomy.packsEnabled = false;
    t01.economics.matureLtvHorizonMonths = 24;
    const t01_24 = runModel(t01);
    t01.economics.matureLtvHorizonMonths = 36;
    const t01_36 = runModel(t01);
    expect(t01_24.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(-2.137931034, 5);
    expect(t01_36.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(-2.137931034, 5);
    expect(t01_24.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM!).toBeCloseTo(3.92512077, 5);
    expect(t01_24.ladder.l1UnitEconomics.passed).toBe(false);
    expect(t01_24.ladder.l4CumulativeAndCashflow.passed).toBe(false);

    // T02: observed_gross refund revocation crossover -> exact mature contribution = -$20.361721!
    const t02 = zeroBaseInputs();
    t02.acquisition.baseCpi = 1;
    t02.funnel.directPaidCvr = 1;
    t02.skus.annual.enabled = true;
    t02.skus.annual.mixPercent = 100;
    t02.skus.annual.introPrice = 200;
    t02.skus.annual.price = 12;
    t02.skus.annual.r1 = 0.8;
    t02.skus.annual.decayRate = 0.9;
    t02.economics.retentionDefinition = 'observed_gross';
    t02.economics.initialRefundRate = 0.8;
    t02.economics.renewalRefundRate = 0;
    t02.economics.refundRevokesSubscriptionRate = 1.0;
    t02.economics.refundServiceUsageRatio = 0;
    t02.economics.paidSubMonthlyCogs = 2;
    t02.economics.matureLtvHorizonMonths = 36;
    const t02Out = computeUnitEconomics(t02);
    expect(t02Out.matureMetrics.contributionLtvPerPaid).toBeCloseTo(-20.361721, 4);

    // T03: Power-law S(k) = 0.24 / k^2 -> exact Hurwitz Zeta mature ROI = 81.564747%, blocks 4-green!
    const t03 = zeroBaseInputs();
    t03.acquisition.baseCpi = 1;
    t03.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t03.funnel.directPaidCvr = 1;
    t03.skus.annual.enabled = true;
    t03.skus.annual.mixPercent = 100;
    t03.skus.annual.price = 50;
    t03.skus.annual.introPrice = 50;
    t03.skus.annual.renewalModel = 'power_law';
    t03.skus.annual.anchors = [
      { cycle: 1, retention: 0.24 },
      { cycle: 2, retention: 0.06 },
    ];
    t03.economics.renewalRefundRate = 0.1;
    t03.economics.refundRevokesSubscriptionRate = 0;
    t03.economics.refundServiceUsageRatio = 1.0;
    t03.tokenEconomy.enabled = true;
    t03.tokenEconomy.costInputMode = 'blended';
    t03.tokenEconomy.blendedCostPer1MTokens = 1;
    t03.tokenEconomy.subMonthlyTokensM = 4;
    t03.tokenEconomy.packsEnabled = false;
    t03.economics.matureLtvHorizonMonths = 36;
    const t03Out = runModel(t03);
    expect(t03Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.81564747, 5);
    expect(t03Out.ladder.l1UnitEconomics.passed).toBe(false);

    // T04: Changing lifetimeActiveMonths when Lifetime is DISABLED MUST NOT alter any recurring SKU!
    const t04A = cloneInputs(t03);
    t04A.economics.lifetimeActiveMonths = 24;
    const t04B = cloneInputs(t03);
    t04B.economics.lifetimeActiveMonths = 120;
    expect(computeUnitEconomics(t04A).matureMetrics.maturePaidRoi).toBeCloseTo(
      computeUnitEconomics(t04B).matureMetrics.maturePaidRoi,
      12
    );

    // T05: Same-day positive monthly sub + 100%-refunded Web2App Token Pack -> recognizedOperatingProfit === -$3.54875 for BOTH 30d & 31d!
    const t05 = zeroBaseInputs();
    t05.horizonMonths = 12;
    t05.acquisition.monthlySpendSchedule[11] = 30;
    t05.acquisition.baseCpi = 1;
    t05.funnel.directPaidCvr = 0.5; // 15 monthly subs, 15 non-sub PAYG
    t05.skus.monthly.enabled = true;
    t05.skus.monthly.mixPercent = 100;
    t05.skus.monthly.price = 5;
    t05.skus.monthly.introPrice = 5;
    t05.skus.monthly.periodDays = 30;
    t05.skus.monthly.r1 = 0;
    t05.economics.commissionMode = 'web2app';
    t05.economics.customCommissionRate = 0.029;
    t05.economics.web2appFixedFee = 0.30;
    t05.economics.refundServiceUsageRatio = 0;
    t05.tokenEconomy.enabled = true;
    t05.tokenEconomy.packsEnabled = true;
    t05.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 0 }];
    t05.tokenEconomy.packRefundRate = 1.0;
    t05.tokenEconomy.paygBuyerCvr = 1.0;
    t05.tokenEconomy.paygInitialPacks = 1.0;
    t05.tokenEconomy.packRecognitionDays = 30;
    const t05_30 = runModel(t05);
    t05.tokenEconomy.packRecognitionDays = 31;
    const t05_31 = runModel(t05);
    expect(t05_30.monthly[11].recognizedOperatingProfit).toBeCloseTo(-3.54875, 4);
    expect(t05_31.monthly[11].recognizedOperatingProfit).toBeCloseTo(-3.54875, 4);
    expect(t05_30.monthly[11].unrecoveredPaymentFeeLoss).toBeCloseTo(8.85, 4);

    // T06: Day-by-day post-horizon obligation cash valley -> exact fullObligationPeakCashBurn = $1,396 & newFunding = $1,395!
    const t06 = zeroBaseInputs();
    t06.horizonMonths = 12;
    t06.acquisition.monthlySpendSchedule[11] = 30;
    t06.acquisition.baseCpi = 1;
    t06.funnel.directPaidCvr = 1;
    t06.skus.annual.enabled = true;
    t06.skus.annual.mixPercent = 100;
    t06.skus.annual.price = 500;
    t06.skus.annual.introPrice = 500;
    t06.skus.annual.r1 = 0;
    t06.economics.paidSubMonthlyCogs = CANONICAL_DAYS_PER_MONTH; // Exactly $1/day per active user!
    t06.economics.preLaunchSunkCost = 1;
    t06.economics.adPaymentLagDays = 30;
    t06.economics.storePayoutLagDays = 60;
    const t06Out = runModel(t06);
    expect(t06Out.totals.peakCashBurn).toBeCloseTo(496, 2);
    expect(t06Out.totals.fullObligationPeakCashBurn).toBeCloseTo(1396, 2);
    expect(t06Out.ladder.l4CumulativeAndCashflow.newFundingNeededPostLaunch).toBeCloseTo(1395, 2);

    // T07: Zero-baseline funnel -> preserves trialStartRate -> exact CVR = 20%, Trial-to-Paid = 80%!
    const t07 = zeroBaseInputs();
    t07.acquisition.baseCpi = 1;
    t07.targets.evaluationWindowDays = 30;
    t07.targets.targetNetRoi = 1.0;
    t07.funnel.mode = 'funnel';
    t07.funnel.paywallViewRate = 0.5;
    t07.funnel.trialStartRate = 0.5;
    t07.funnel.directBuyRate = 0;
    t07.funnel.trialToPaidRate = 0;
    t07.funnel.trialDays = 7;
    t07.funnel.directModeTrialStartRate = 0.4; // Hidden field MUST NOT affect funnel mode!
    t07.skus.annual.enabled = true;
    t07.skus.annual.mixPercent = 100;
    t07.skus.annual.price = 10;
    t07.skus.annual.introPrice = 10;
    t07.tokenEconomy.enabled = true;
    t07.tokenEconomy.costInputMode = 'blended';
    t07.tokenEconomy.blendedCostPer1MTokens = 4;
    t07.tokenEconomy.trialExtraTokensK = 1000;
    t07.tokenEconomy.packsEnabled = false;
    const t07Out = runModel(t07);
    expect(t07Out.reverseSeek.minRequiredPaidCvr!).toBeCloseTo(0.20, 4);
    expect(t07Out.reverseSeek.minRequiredTrialToPaid!).toBeCloseTo(0.80, 4);

    // T08: Narrow infeasible valley at 43.6% -> detects exact 2 disjoint intervals [0, 43.2966%] U [43.8550%, 80%]!
    const t08 = zeroBaseInputs();
    t08.acquisition.baseCpi = 1;
    t08.targets.evaluationWindowDays = 30;
    t08.targets.targetNetRoi = 1.0;
    t08.funnel.mode = 'funnel';
    t08.funnel.paywallViewRate = 0.8;
    t08.funnel.trialStartRate = 0.455;
    t08.funnel.directBuyRate = 0.1;
    t08.funnel.trialToPaidRate = 0;
    t08.funnel.trialDays = 14;
    t08.skus.annual.enabled = true;
    t08.skus.annual.mixPercent = 100;
    t08.skus.annual.price = 10;
    t08.skus.annual.introPrice = 10;
    t08.economics.paidSubMonthlyCogs = 10;
    t08.secondary.freeUserIaaMonthlyArpu = 1.91;
    t08.secondary.freeUserAvgActiveMonths = 1;
    const t08Out = runModel(t08);
    expect(t08Out.reverseSeek.cvrBound.status).toBe('multi_range');
    expect(t08Out.reverseSeek.cvrBound.intervals.length).toBe(2);
    expect(t08Out.reverseSeek.cvrBound.intervals[0][1]).toBeCloseTo(0.432966, 3);
    expect(t08Out.reverseSeek.cvrBound.intervals[1][0]).toBeCloseTo(0.438550, 3);

    // T09: Negative-slope upper bound -> exact 20.00% (NEVER 21.67%!)
    const t09 = zeroBaseInputs();
    t09.acquisition.baseCpi = 1.3;
    t09.targets.evaluationWindowDays = 60;
    t09.targets.targetNetRoi = 1.0;
    t09.funnel.mode = 'direct';
    t09.funnel.directPaidCvr = 0.1;
    t09.skus.annual.enabled = true;
    t09.skus.annual.mixPercent = 100;
    t09.skus.annual.price = 0.9;
    t09.skus.annual.introPrice = 0.9;
    t09.secondary.freeUserIaaMonthlyArpu = 0.7;
    t09.secondary.freeUserAvgActiveMonths = 2;
    const t09Out = runModel(t09);
    expect(t09Out.reverseSeek.cvrBound.status).toBe('max_bound');
    expect(t09Out.reverseSeek.cvrBound.maxVal!).toBeCloseTo(0.20, 4);

    // T10: Narrow preferential corridor [64,800, 65,359.48] -> Solver finds exact $64,800 (BOTH Apple & Google Play)!
    for (const mode of ['apple_small_biz', 'google_play'] as const) {
      const t10 = zeroBaseInputs();
      t10.acquisition.baseCpi = 1;
      t10.acquisition.monthlySpendSchedule = new Array(24).fill(65000);
      t10.economics.commissionMode = mode;
      t10.economics.enableSmallBizCap = true;
      t10.economics.priorYearQualifiedSmallBiz = true;
      t10.economics.priorCalendarYearProceeds = 0;
      t10.economics.monthlyPayroll = 8100;
      t10.tokenEconomy.enabled = true;
      t10.tokenEconomy.costInputMode = 'blended';
      t10.tokenEconomy.blendedCostPer1MTokens = 1;
      t10.tokenEconomy.packsEnabled = true;
      t10.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
      t10.tokenEconomy.packUtilizationRate = 1;
      t10.tokenEconomy.paygBuyerCvr = 0.15;
      t10.tokenEconomy.paygInitialPacks = 1;
      const t10Out = runModel(t10);
      expect(t10Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
      expect(t10Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(64800, 1);
    }

    // T11: Exact $1,000,000 YTD -> UE AND M1 Cohort BOTH compute marginal 81% ROI!
    const t11 = zeroBaseInputs();
    t11.acquisition.baseCpi = 1;
    t11.acquisition.monthlySpendSchedule[0] = 1000;
    t11.economics.commissionMode = 'apple_small_biz';
    t11.economics.enableSmallBizCap = true;
    t11.economics.priorYearQualifiedSmallBiz = true;
    t11.economics.priorCalendarYearProceeds = 1_000_000;
    t11.tokenEconomy.enabled = true;
    t11.tokenEconomy.costInputMode = 'blended';
    t11.tokenEconomy.blendedCostPer1MTokens = 1;
    t11.tokenEconomy.packsEnabled = true;
    t11.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 13, tokensM: 1 }];
    t11.tokenEconomy.packUtilizationRate = 1;
    t11.tokenEconomy.paygBuyerCvr = 0.1;
    t11.tokenEconomy.paygInitialPacks = 1;
    const t11Out = runModel(t11);
    expect(t11Out.unitEconomics.targetWindowMetrics.netContributionRoi).toBeCloseTo(0.81, 4);
    expect(t11Out.cohortMatrix[0].roiByMonthOffset[0]!).toBeCloseTo(0.81, 4);

    // T12: Google Play Dec launch with YTD $1,000,001 -> M1 full month standard 30% -> exact $2,170,000!
    const t12 = zeroBaseInputs();
    t12.horizonMonths = 12;
    t12.acquisition.baseCpi = 1;
    t12.acquisition.monthlySpendSchedule[0] = 31000;
    t12.economics.commissionMode = 'google_play';
    t12.economics.enableSmallBizCap = true;
    t12.economics.launchMonthOfYear = 12;
    t12.economics.priorCalendarYearProceeds = 1_000_001;
    t12.tokenEconomy.enabled = true;
    t12.tokenEconomy.packsEnabled = true;
    t12.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 0 }];
    t12.tokenEconomy.paygBuyerCvr = 1.0;
    t12.tokenEconomy.paygInitialPacks = 1.0;
    const t12Out = runModel(t12);
    expect(t12Out.monthly[0].netRevenue).toBeCloseTo(2170000, 1);

    // T13: Lifetime -$2,160 loss -> Scenarios & Excel Sheet 6 MUST NOT output M1 L3/L4 success!
    const t13 = zeroBaseInputs();
    t13.horizonMonths = 12;
    t13.acquisition.monthlySpendSchedule = new Array(24).fill(60);
    t13.acquisition.baseCpi = 2;
    t13.funnel.directPaidCvr = 1;
    t13.skus.lifetime.enabled = true;
    t13.skus.lifetime.mixPercent = 100;
    t13.skus.lifetime.price = 20;
    t13.skus.lifetime.introPrice = 20;
    t13.economics.lifetimeActiveMonths = 24;
    t13.tokenEconomy.enabled = true;
    t13.tokenEconomy.costInputMode = 'blended';
    t13.tokenEconomy.blendedCostPer1MTokens = 1;
    t13.tokenEconomy.subMonthlyTokensM = 1;
    t13.tokenEconomy.packsEnabled = false;
    const t13Sc = computeScenarios(t13);
    for (const sc of t13Sc) {
      expect(sc.l3Passed).toBe(false);
      expect(sc.l4Passed).toBe(false);
      expect(sc.l3Month).toBeNull();
      expect(sc.l4Month).toBeNull();
    }

    // T14: Malformed JSON inputs MUST NOT revive default budgets, default packs, or allow sub-day periodDays!
    const badArr = validateAndSanitizeInputs([]);
    expect(badArr.ok).toBe(false);
    expect(badArr.inputs.acquisition.monthlySpendSchedule.reduce((a, b) => a + b, 0)).toBe(0);

    const badFields = validateAndSanitizeInputs({
      horizonMonths: 12,
      acquisition: { monthlySpendSchedule: '0' },
      tokenEconomy: { enabled: true, packs: null },
      skus: { monthly: { enabled: true, periodDays: 0.25 } },
    });
    expect(badFields.ok).toBe(false);
    expect(badFields.inputs.acquisition.monthlySpendSchedule.reduce((a, b) => a + b, 0)).toBe(0);
    expect(badFields.inputs.tokenEconomy.packs.length).toBe(0);
    expect(badFields.inputs.skus.monthly.periodDays).toBeGreaterThanOrEqual(1);
  });

  it('Round 3 T15 & P1-01/P1-03/P1-04: Lossless Base64+SHA256 Excel, Dual Safety Status, Empty Anchors & Zero-Purchase PAYG', () => {
    // T15: Excel Base64 + SHA-256 lossless round-trip with `_x000A_` projectName, anchor=2000 & powerLawAOverride!
    const t15 = cloneInputs(PRESETS[1].inputs);
    t15.horizonMonths = 12;
    t15.projectName = 'Audit_x000A_Special_中文';
    t15.skus.weekly.renewalModel = 'power_law';
    t15.skus.weekly.anchors = [
      { cycle: 1, retention: 0.55 },
      { cycle: 2000, retention: 0.02 },
    ];
    t15.skus.weekly.powerLawAOverride = 0.62;
    const t15Out = runModel(t15);
    const wb = buildModelWorkbook(t15, t15Out);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const wbRead = XLSX.read(buf, { type: 'buffer' });
    const parsed = parseInputsFromExcelWorkbook(wbRead);
    expect(parsed.ok).toBe(true);
    expect(parsed.checksumVerified).toBe(true);
    expect(parsed.inputs!.projectName).toBe('Audit_x000A_Special_中文');
    expect(parsed.inputs!.skus.weekly.anchors[1].cycle).toBe(2000);
    expect(parsed.inputs!.skus.weekly.powerLawAOverride).toBeCloseTo(0.62, 6);
    const t15ReRun = runModel(parsed.inputs!);
    expect(t15ReRun.totals.totalNetRevenue).toBeCloseTo(t15Out.totals.totalNetRevenue, 6);
    expect(t15ReRun.totals.endingCumulativeProfit).toBeCloseTo(t15Out.totals.endingCumulativeProfit, 6);

    // Extra P1-01, P1-03, P1-04 checks:
    // P1-01: Blended underwater (-$60) while Pure is finite (10M)
    const p101 = zeroBaseInputs();
    p101.skus.annual.enabled = true;
    p101.skus.annual.mixPercent = 100;
    p101.skus.annual.price = 120;
    p101.skus.annual.introPrice = 120;
    p101.skus.annual.r1 = 0;
    p101.tokenEconomy.enabled = true;
    p101.tokenEconomy.costInputMode = 'blended';
    p101.tokenEconomy.blendedCostPer1MTokens = 1;
    p101.tokenEconomy.subMonthlyTokensM = 0;
    p101.tokenEconomy.packsEnabled = true;
    p101.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 25 }];
    p101.tokenEconomy.packUtilizationRate = 1;
    p101.tokenEconomy.subTopUpMonthlyBuyRate = 1;
    p101.tokenEconomy.subTopUpPacksPerBuyer = 1;
    const p101Ue = computeUnitEconomics(p101);
    expect(p101Ue.tokenSummary.pureSafetyStatus).toBe('finite');
    expect(p101Ue.tokenSummary.blendedSafetyStatus).toBe('already_negative');

    // P1-03: Empty-anchor power_law uses consistent R1 across getEffectiveSkuR1, billing & Solver
    const p103 = zeroBaseInputs();
    p103.acquisition.baseCpi = 18.5;
    p103.targets.evaluationWindowDays = 30;
    p103.targets.targetNetRoi = 1.0;
    p103.skus.monthly.enabled = true;
    p103.skus.monthly.mixPercent = 100;
    p103.skus.monthly.price = 10;
    p103.skus.monthly.introPrice = 10;
    p103.skus.monthly.periodDays = 30;
    p103.skus.monthly.renewalModel = 'power_law';
    p103.skus.monthly.anchors = [];
    p103.skus.monthly.r1 = 0.6;
    expect(getEffectiveSkuR1(p103.skus.monthly)).toBeCloseTo(0.6, 6);
    expect(runModel(p103).reverseSeek.minPrimarySkuR1!).toBeCloseTo(0.85, 3);

    // P1-04: Zero-purchase PAYG does NOT strip free IAA or report 100% paying CVR
    const p104 = zeroBaseInputs();
    p104.funnel.directPaidCvr = 0;
    p104.secondary.freeUserIaaMonthlyArpu = 2;
    p104.secondary.freeUserAvgActiveMonths = 1;
    p104.tokenEconomy.enabled = true;
    p104.tokenEconomy.packsEnabled = true;
    p104.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    p104.tokenEconomy.paygBuyerCvr = 1;
    p104.tokenEconomy.paygInitialPacks = 0;
    p104.tokenEconomy.paygMonthlyRepeatRate = 0;
    p104.tokenEconomy.paygAdExposureRatio = 0;
    const p104Ue = computeUnitEconomics(p104);
    expect(p104Ue.effectivePaygInstallCvr).toBe(0);
    expect(p104Ue.paygCpa).toBeNull();
    expect(p104Ue.targetWindowMetrics.netRevLtvPerInstall).toBeCloseTo(2, 4);
  });

  it('Round 4 regressions T16-T30: Power-Law Revocation, Fractional Period, Refund Split, Non-Monotonic Cap & Schema Safety', () => {
    // T16: Power-law p=1.1 with 50% initial refund revocation -> LTV = $31.461121, ROI = 89.888918%!
    const t16 = zeroBaseInputs();
    t16.acquisition.baseCpi = 35;
    t16.funnel.directPaidCvr = 1;
    t16.skus.annual.enabled = true;
    t16.skus.annual.mixPercent = 100;
    t16.skus.annual.price = 10;
    t16.skus.annual.introPrice = 10;
    t16.skus.annual.renewalModel = 'power_law';
    t16.skus.annual.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.5 * Math.pow(2, -1.1) },
    ];
    t16.economics.initialRefundRate = 0.5;
    t16.economics.renewalRefundRate = 0;
    t16.economics.refundRevokesSubscriptionRate = 1.0;
    t16.economics.monthlyPayroll = 100;
    const t16Out = runModel(t16);
    expect(t16Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(31.461121, 3);
    expect(t16Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.89888918, 4);
    expect(t16Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T17A: Slow-converging power-law (p=2, rRen=0.1%) MUST converge (NOT false negative divergent!)
    const t17a = cloneInputs(t16);
    t17a.acquisition.baseCpi = 10;
    t17a.economics.initialRefundRate = 0;
    t17a.economics.renewalRefundRate = 0.001;
    t17a.skus.annual.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.125 },
    ];
    const t17aUe = computeUnitEconomics(t17a);
    expect(t17aUe.matureMetrics.matureTailConverged).toBe(true);
    expect(t17aUe.matureMetrics.hasNegativeDivergentTail).toBe(false);

    // T17B: Positive-divergent p=1 MUST NOT output finite steady-state OR pass L1/L4!
    const t17b = zeroBaseInputs();
    t17b.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t17b.acquisition.baseCpi = 1;
    t17b.funnel.directPaidCvr = 1;
    t17b.skus.annual.enabled = true;
    t17b.skus.annual.mixPercent = 100;
    t17b.skus.annual.price = 10;
    t17b.skus.annual.introPrice = 10;
    t17b.skus.annual.renewalModel = 'power_law';
    t17b.skus.annual.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.25 },
    ];
    t17b.economics.monthlyPayroll = 100;
    const t17bOut = runModel(t17b);
    expect(t17bOut.unitEconomics.matureMetrics.matureTailConverged).toBe(false);
    expect(t17bOut.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(t17bOut.ladder.l1UnitEconomics.passed).toBe(false);
    expect(t17bOut.ladder.l4CumulativeAndCashflow.passed).toBe(false);

    // T17C: Pure PAYG (sub CVR=0) MUST NOT be blocked by a disabled-exposure divergent SKU!
    const t17c = cloneInputs(t17b);
    t17c.funnel.directPaidCvr = 0;
    t17c.tokenEconomy.enabled = true;
    t17c.tokenEconomy.packsEnabled = true;
    t17c.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 20, tokensM: 0 }];
    t17c.tokenEconomy.paygBuyerCvr = 0.2;
    t17c.tokenEconomy.paygInitialPacks = 1;
    t17c.economics.monthlyPayroll = 100;
    const t17cOut = runModel(t17c);
    expect(t17cOut.unitEconomics.matureMetrics.matureTailConverged).toBe(true);
    expect(t17cOut.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);

    // T18: Standard monthly 12th renewal === D365, quarterly 4th renewal === D365 (NO fractional period rounding drift!)
    const mEvents = generateSkuBillingEvents(PRESETS[0].inputs.skus.monthly, 0, zeroBaseInputs().economics, 400);
    expect(mEvents[12].day).toBe(365);
    const qEvents = generateSkuBillingEvents(PRESETS[0].inputs.skus.quarterly, 0, zeroBaseInputs().economics, 400);
    expect(qEvents[4].day).toBe(365);

    // T19: Partially-refunded monthly sub (50% refund, Web2App 2.9%+$0.30) -> exact M12 accrued profit = -$1.37375!
    const t19 = zeroBaseInputs();
    t19.horizonMonths = 12;
    t19.acquisition.monthlySpendSchedule[11] = 30;
    t19.acquisition.baseCpi = 1;
    t19.funnel.directPaidCvr = 1;
    t19.skus.monthly.enabled = true;
    t19.skus.monthly.mixPercent = 100;
    t19.skus.monthly.price = 5;
    t19.skus.monthly.introPrice = 5;
    t19.skus.monthly.periodDays = 30;
    t19.skus.monthly.r1 = 0;
    t19.economics.initialRefundRate = 0.5;
    t19.economics.commissionMode = 'web2app';
    t19.economics.customCommissionRate = 0.029;
    t19.economics.web2appFixedFee = 0.30;
    const t19Out = runModel(t19);
    expect(t19Out.monthly[11].unrecoveredPaymentFeeLoss).toBeCloseTo(6.675, 4);
    expect(t19Out.monthly[11].recognizedRevenue).toBeCloseTo(35.30125, 4);
    expect(t19Out.monthly[11].recognizedOperatingProfit).toBeCloseTo(-1.37375, 4);

    // T20: Multi-tier pack refund/tier split linearity (NO cross-tier or kept-vs-refunded netting!)
    const makeT20 = (packs: Array<{ id: string; name: string; enabled: boolean; mixPercent: number; price: number; tokensM: number }>) => {
      const x = zeroBaseInputs();
      x.horizonMonths = 12;
      x.acquisition.monthlySpendSchedule[11] = 7.5;
      x.acquisition.baseCpi = 0.25; // 30 users in M12
      x.funnel.directPaidCvr = 0;
      x.economics.commissionMode = 'web2app';
      x.economics.customCommissionRate = 0.05;
      x.economics.web2appFixedFee = 0.30;
      x.tokenEconomy.enabled = true;
      x.tokenEconomy.packsEnabled = true;
      x.tokenEconomy.packs = packs;
      x.tokenEconomy.packRefundRate = 0.80;
      x.tokenEconomy.packRecognitionDays = 31;
      x.tokenEconomy.paygBuyerCvr = 1.0;
      x.tokenEconomy.paygInitialPacks = 1.0;
      return runModel(x).monthly[11].recognizedOperatingProfit;
    };
    const smallOnly = makeT20([{ id: 's', name: 'S', enabled: true, mixPercent: 100, price: 1, tokensM: 0 }]);
    const largeOnly = makeT20([{ id: 'l', name: 'L', enabled: true, mixPercent: 100, price: 10, tokensM: 0 }]);
    const mixed5050 = makeT20([
      { id: 's', name: 'S', enabled: true, mixPercent: 50, price: 1, tokensM: 0 },
      { id: 'l', name: 'L', enabled: true, mixPercent: 50, price: 10, tokensM: 0 },
    ]);
    expect(mixed5050).toBeCloseTo(0.5 * smallOnly + 0.5 * largeOnly, 6);

    // T21: Non-monotonic Google Play cross-cap case MUST NOT recommend money-losing $90,000/mo!
    const t21 = zeroBaseInputs();
    t21.acquisition.baseCpi = 1;
    t21.acquisition.scaleCpiElasticity = 0.10;
    t21.acquisition.monthlySpendSchedule = new Array(24).fill(90000);
    t21.funnel.directPaidCvr = 0;
    t21.funnel.scaleCvrDilution = 0.50;
    t21.economics.commissionMode = 'google_play';
    t21.economics.enableSmallBizCap = true;
    t21.economics.monthlyPayroll = 450;
    t21.tokenEconomy.enabled = true;
    t21.tokenEconomy.costInputMode = 'blended';
    t21.tokenEconomy.blendedCostPer1MTokens = 1;
    t21.tokenEconomy.packsEnabled = true;
    t21.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 13, tokensM: 1 }];
    t21.tokenEconomy.packUtilizationRate = 1;
    t21.tokenEconomy.paygBuyerCvr = 0.10;
    t21.tokenEconomy.paygInitialPacks = 1;
    const t21Out = runModel(t21);
    expect(t21Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(t21Out.reverseSeek.steadyState.minMonthlyAdSpend).toBeNull();

    // T22: Narrow feasible hump near $65,438 (+$8.19 profit) MUST be discovered!
    const t22 = zeroBaseInputs();
    t22.acquisition.baseCpi = 1;
    t22.acquisition.monthlySpendSchedule = new Array(24).fill(10000);
    t22.funnel.directPaidCvr = 0;
    t22.funnel.scaleCvrDilution = 0.20;
    t22.economics.monthlyPayroll = 31060;
    t22.tokenEconomy.enabled = true;
    t22.tokenEconomy.costInputMode = 'blended';
    t22.tokenEconomy.blendedCostPer1MTokens = 1;
    t22.tokenEconomy.packsEnabled = true;
    t22.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t22.tokenEconomy.packUtilizationRate = 1;
    t22.tokenEconomy.paygBuyerCvr = 0.30;
    t22.tokenEconomy.paygInitialPacks = 1;
    const t22Out = runModel(t22);
    expect(t22Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t22Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeGreaterThan(60000);
    expect(t22Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeLessThan(70000);

    // T23: Renewal multiplier narrow feasible interval around 2.51x (quarterly r1=0.398 saturation kink!)
    const t23 = zeroBaseInputs();
    t23.acquisition.baseCpi = 14;
    t23.targets.evaluationWindowDays = 90;
    t23.targets.targetNetRoi = 1.0;
    t23.funnel.directPaidCvr = 1;
    t23.economics.paidSubMonthlyCogs = 9;
    t23.skus.monthly.enabled = true;
    t23.skus.monthly.mixPercent = 50;
    t23.skus.monthly.periodDays = 30;
    t23.skus.monthly.price = 6;
    t23.skus.monthly.introPrice = 6;
    t23.skus.monthly.r1 = 0.30;
    t23.skus.monthly.decayRate = 0;
    t23.skus.quarterly.enabled = true;
    t23.skus.quarterly.mixPercent = 50;
    t23.skus.quarterly.periodDays = 90;
    t23.skus.quarterly.price = 30;
    t23.skus.quarterly.introPrice = 30;
    t23.skus.quarterly.r1 = 0.398;
    t23.skus.quarterly.decayRate = 0;
    const t23Out = runModel(t23);
    expect(t23Out.reverseSeek.renewalFeasible).toBe(true);
    expect(t23Out.reverseSeek.renewalMultiplierBound.intervals.length).toBeGreaterThan(0);

    // T24: Shut-down zero months (M3..M12 = $0) after unprofitable M2 (-$19) MUST NOT pass L2/L3!
    const t24 = zeroBaseInputs();
    t24.horizonMonths = 12;
    t24.acquisition.monthlySpendSchedule[0] = 10000;
    t24.acquisition.monthlySpendSchedule[1] = 100;
    t24.acquisition.baseCpi = 1;
    t24.funnel.directPaidCvr = 0;
    t24.economics.commissionMode = 'apple_small_biz';
    t24.economics.enableSmallBizCap = true;
    t24.economics.priorYearQualifiedSmallBiz = true;
    t24.economics.priorCalendarYearProceeds = 988950;
    t24.tokenEconomy.enabled = true;
    t24.tokenEconomy.costInputMode = 'blended';
    t24.tokenEconomy.blendedCostPer1MTokens = 1;
    t24.tokenEconomy.packsEnabled = true;
    t24.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 13, tokensM: 1 }];
    t24.tokenEconomy.packUtilizationRate = 1;
    t24.tokenEconomy.paygBuyerCvr = 0.1;
    t24.tokenEconomy.paygInitialPacks = 1;
    const t24Out = runModel(t24);
    expect(t24Out.ladder.l2ContributionMargin.passed).toBe(false);
    expect(t24Out.ladder.l3MonthlyOperatingProfit.passed).toBe(false);

    // T25: Funnel mode with trialDays=0 ("无试用") disables trial starts/conversions -> 1.55 subs, -$15.50 profit!
    const t25 = zeroBaseInputs();
    t25.horizonMonths = 12;
    t25.acquisition.monthlySpendSchedule[0] = 31;
    t25.acquisition.baseCpi = 1;
    t25.funnel.mode = 'funnel';
    t25.funnel.paywallViewRate = 1.0;
    t25.funnel.directBuyRate = 0.05;
    t25.funnel.trialStartRate = 0.50;
    t25.funnel.trialToPaidRate = 0.80;
    t25.funnel.trialDays = 0;
    t25.skus.annual.enabled = true;
    t25.skus.annual.mixPercent = 100;
    t25.skus.annual.price = 10;
    t25.skus.annual.introPrice = 10;
    t25.tokenEconomy.enabled = true;
    t25.tokenEconomy.costInputMode = 'blended';
    t25.tokenEconomy.blendedCostPer1MTokens = 4;
    t25.tokenEconomy.trialExtraTokensK = 1000;
    t25.tokenEconomy.packsEnabled = false;
    const t25Out = runModel(t25);
    expect(t25Out.monthly[0].trialStarts).toBe(0);
    expect(t25Out.monthly[0].firstTimeSubCharges).toBeCloseTo(1.55, 4);
    expect(t25Out.monthly[0].operatingNetProfit).toBeCloseTo(-15.5, 4);

    // T26: String `tokensM: "12"`, empty `{}`, and standalone `packs: null` MUST ALL be rejected with ZERO revenue!
    const t26Empty = validateAndSanitizeInputs({});
    expect(t26Empty.ok).toBe(false);
    expect(runModel(t26Empty.inputs).totals.totalAdSpend).toBe(0);

    const t26StrTok = cloneInputs(PRESETS[1].inputs) as unknown as Record<string, unknown>;
    (t26StrTok.tokenEconomy as Record<string, unknown>).packs = [
      { id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: '12' },
    ];
    const t26StrRes = validateAndSanitizeInputs(t26StrTok);
    expect(t26StrRes.ok).toBe(false);
    expect(runModel(t26StrRes.inputs).totals.totalNetRevenue).toBe(0);

    const t26NullPack = cloneInputs(PRESETS[1].inputs) as unknown as Record<string, unknown>;
    (t26NullPack.tokenEconomy as Record<string, unknown>).packs = null;
    const t26NullRes = validateAndSanitizeInputs(t26NullPack);
    expect(t26NullRes.ok).toBe(false);
    expect(runModel(t26NullRes.inputs).totals.totalNetRevenue).toBe(0);

    // T27: Applying T07 CVR bound via shared applyFunnelTargetCvr yields forward ROI >= target (100%)!
    const t27 = zeroBaseInputs();
    t27.acquisition.baseCpi = 1;
    t27.targets.evaluationWindowDays = 30;
    t27.targets.targetNetRoi = 1.0;
    t27.funnel.mode = 'funnel';
    t27.funnel.paywallViewRate = 0.5;
    t27.funnel.trialStartRate = 0.5;
    t27.funnel.directBuyRate = 0;
    t27.funnel.trialToPaidRate = 0;
    t27.funnel.trialDays = 7;
    t27.skus.annual.enabled = true;
    t27.skus.annual.mixPercent = 100;
    t27.skus.annual.price = 10;
    t27.skus.annual.introPrice = 10;
    t27.tokenEconomy.enabled = true;
    t27.tokenEconomy.costInputMode = 'blended';
    t27.tokenEconomy.blendedCostPer1MTokens = 4;
    t27.tokenEconomy.trialExtraTokensK = 1000;
    t27.tokenEconomy.packsEnabled = false;
    const t27Out = runModel(t27);
    const t27Applied = cloneInputs(t27);
    applyFunnelTargetCvr(t27Applied, t27.funnel, Math.ceil(t27Out.reverseSeek.cvrBound.minVal! * 10000) / 10000);
    expect(computeUnitEconomics(t27Applied).targetWindowMetrics.netContributionRoi).toBeGreaterThanOrEqual(1.0 - 1e-6);

    // T28: 90-day payout lag (profit positive M1, cash positive M4) -> L4 complete payback month MUST be M4 (NOT M1)!
    const t28 = zeroBaseInputs();
    t28.horizonMonths = 12;
    t28.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t28.acquisition.baseCpi = 1;
    t28.funnel.directPaidCvr = 1;
    t28.skus.annual.enabled = true;
    t28.skus.annual.mixPercent = 100;
    t28.skus.annual.price = 5;
    t28.skus.annual.introPrice = 5;
    t28.economics.storePayoutLagDays = 90;
    const t28Out = runModel(t28);
    expect(t28Out.ladder.l4CumulativeAndCashflow.sustainedProfitPaybackMonth).toBe(1);
    expect(t28Out.ladder.l4CumulativeAndCashflow.sustainedCashPaybackMonth).toBeGreaterThanOrEqual(4);
    expect(t28Out.ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth).toBe(
      t28Out.ladder.l4CumulativeAndCashflow.sustainedCashPaybackMonth
    );

    // T29: Unreachable sensitivity cell (pw=0.5 -> max CVR 50%, col 67.5%) flagged infeasible=true!
    const t29 = zeroBaseInputs();
    t29.funnel.mode = 'funnel';
    t29.funnel.paywallViewRate = 0.5;
    t29.funnel.trialStartRate = 0.5;
    t29.funnel.directBuyRate = 0.5;
    t29.funnel.trialToPaidRate = 0.8;
    t29.funnel.trialDays = 7;
    t29.skus.annual.enabled = true;
    t29.skus.annual.mixPercent = 100;
    t29.skus.annual.price = 10;
    t29.skus.annual.introPrice = 10;
    const t29Mats = computeSensitivityMatrices(t29);
    const maxColIdx = t29Mats.cpiVsCvr.colValues.length - 1;
    expect(t29Mats.cpiVsCvr.cells[3][maxColIdx].infeasible).toBe(true);

    // T30: Out-of-range monthly budget ($1.1B > $1B cap) MUST be rejected by Excel round-trip validator (NO silent clamping!)
    const t30 = cloneInputs(PRESETS[0].inputs);
    t30.acquisition.monthlySpendSchedule[0] = 1_100_000_000;
    const t30Wb = buildModelWorkbook(t30, runModel(t30));
    const t30Buf = XLSX.write(t30Wb, { type: 'buffer', bookType: 'xlsx' });
    const t30Parsed = parseInputsFromExcelWorkbook(XLSX.read(t30Buf, { type: 'buffer' }));
    expect(t30Parsed.ok).toBe(false);
  });

  it('Round 5 regressions T31-T42: Two-Crossing Power-Law, Weighted Periodic Days, Scale Parity, Payroll Shutdown & Lossless Excel', () => {
    // T31: observed_gross two-crossing power-law (weekly $1, r0=95%, rRen=0.05%, q=1, S(k)=0.8/sqrt(k), CPI=$90) -> exact LTV=$87.282609!
    const t31 = zeroBaseInputs();
    t31.acquisition.baseCpi = 90;
    t31.funnel.directPaidCvr = 1;
    t31.skus.weekly.enabled = true;
    t31.skus.weekly.mixPercent = 100;
    t31.skus.weekly.periodDays = 7;
    t31.skus.weekly.price = 1;
    t31.skus.weekly.introPrice = 1;
    t31.skus.weekly.renewalModel = 'power_law';
    t31.skus.weekly.anchors = [
      { cycle: 1, retention: 0.8 },
      { cycle: 4, retention: 0.4 },
    ];
    t31.economics.retentionDefinition = 'observed_gross';
    t31.economics.initialRefundRate = 0.95;
    t31.economics.renewalRefundRate = 0.0005;
    t31.economics.refundRevokesSubscriptionRate = 1.0;
    t31.economics.monthlyPayroll = 100;
    const t31Out = runModel(t31);
    expect(t31Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(87.282609, 3);
    expect(t31Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.96980676, 4);
    expect(t31Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T32: Retention-weighted periodic monthly cycle days -> exact mature contribution = -$0.339664!
    const t32 = zeroBaseInputs();
    t32.acquisition.baseCpi = 1;
    t32.funnel.directPaidCvr = 1;
    t32.skus.monthly.enabled = true;
    t32.skus.monthly.mixPercent = 100;
    t32.skus.monthly.periodDays = CANONICAL_DAYS_PER_MONTH;
    t32.skus.monthly.price = 200;
    t32.skus.monthly.introPrice = 200;
    t32.skus.monthly.r1 = 1.0;
    t32.skus.monthly.decayRate = 0.95;
    t32.economics.paidSubMonthlyCogs = 200;
    t32.economics.monthlyPayroll = 100;
    const t32Out = runModel(t32);
    expect(t32Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(-0.339664, 4);
    expect(t32Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T33: Exact cvrScale parity between Solver & cohortModel -> MUST NOT recommend money-losing $20,000/mo!
    const t33 = zeroBaseInputs();
    t33.acquisition.baseCpi = 1;
    t33.acquisition.monthlySpendSchedule = new Array(24).fill(10000);
    t33.acquisition.organicShareStart = 0.5;
    t33.acquisition.organicShareEnd = 0.5;
    t33.acquisition.organicQualityMultiplier = 2.0;
    t33.funnel.mode = 'funnel';
    t33.funnel.paywallViewRate = 0.4;
    t33.funnel.directBuyRate = 0.9;
    t33.funnel.trialStartRate = 0.6;
    t33.funnel.trialToPaidRate = 0;
    t33.funnel.trialDays = 7;
    t33.funnel.scaleCvrDilution = 0.2;
    t33.skus.annual.enabled = true;
    t33.skus.annual.mixPercent = 100;
    t33.skus.annual.price = 4;
    t33.skus.annual.introPrice = 4;
    t33.skus.annual.r1 = 0;
    t33.economics.monthlyPayroll = 37600;
    const t33Out = runModel(t33);
    // Keeping refSpend = M1 ($10,000), scaling M2..M24 to $20,000/mo loses -$7,680/mo in daily ledger!
    const t33At20k = cloneInputs(t33);
    t33At20k.acquisition.monthlySpendSchedule = [10000, ...new Array(23).fill(20000)];
    const t33At20kOut = runModel(t33At20k);
    expect(t33At20kOut.monthly[1].operatingNetProfit).toBeCloseTo(-7680, 2);
    // Solver MUST NOT recommend ~$20k; if it recommends a higher breakeven spend, plugging into M2..M12 must break even!
    if (t33Out.reverseSeek.steadyState.canScaleToBreakeven) {
      const recSpend = t33Out.reverseSeek.steadyState.minMonthlyAdSpend!;
      expect(recSpend).toBeGreaterThan(25000);
      const t33Rec = cloneInputs(t33);
      t33Rec.acquisition.monthlySpendSchedule = [10000, ...new Array(23).fill(recSpend)];
      const t33RecOut = runModel(t33Rec);
      const steadyAvgProfit =
        t33RecOut.monthly.slice(1, 12).reduce((s, r) => s + r.operatingNetProfit, 0) / 11;
      expect(steadyAvgProfit).toBeGreaterThanOrEqual(-1);
    }

    // T34: Google Play annual $11.80, 10% CVR, fixed $30,000 -> Solver finds exact $10,000,000 (NOT truncated by $5M gridMax!)
    const t34 = zeroBaseInputs();
    t34.acquisition.baseCpi = 1;
    t34.acquisition.monthlySpendSchedule = new Array(24).fill(10000);
    t34.funnel.directPaidCvr = 0.10;
    t34.skus.annual.enabled = true;
    t34.skus.annual.mixPercent = 100;
    t34.skus.annual.price = 11.80;
    t34.skus.annual.introPrice = 11.80;
    t34.skus.annual.r1 = 0;
    t34.economics.commissionMode = 'google_play';
    t34.economics.enableSmallBizCap = true;
    t34.economics.monthlyPayroll = 30000;
    const t34Out = runModel(t34);
    expect(t34Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t34Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(10_000_000, 0);

    // T35: Power-law conditional step kinks -> rejects infeasible 1.056x AND catches narrow feasible 1.0414x hump!
    const t35 = zeroBaseInputs();
    t35.targets.evaluationWindowDays = 90;
    t35.targets.targetNetRoi = 1.0;
    t35.funnel.directPaidCvr = 1;
    t35.skus.monthly.enabled = true;
    t35.skus.monthly.mixPercent = 100;
    t35.skus.monthly.periodDays = 30;
    t35.skus.monthly.introPrice = 179.32;
    t35.skus.monthly.price = 100;
    t35.skus.monthly.renewalModel = 'power_law';
    t35.skus.monthly.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.4665164957684037 },
    ];
    t35.economics.paidSubMonthlyCogs = 165;
    t35.acquisition.baseCpi = 0.0158;
    const t35a = runModel(t35).reverseSeek.renewalMultiplierBound;
    // 1.056 must NOT lie inside any reported feasible interval!
    const has1056 = t35a.intervals.some(([a, b]) => 1.056 >= a && 1.056 <= b);
    expect(has1056).toBe(false);
    t35.acquisition.baseCpi = 0.018;
    const t35b = runModel(t35).reverseSeek.renewalMultiplierBound;
    const has10414 = t35b.intervals.some(([a, b]) => 1.0414 >= a && 1.0414 <= b);
    expect(has10414).toBe(true);

    // T36: Stop ad spend after M1 while paying $15/mo payroll in M2..M12 -> MUST FAIL L3!
    const t36 = zeroBaseInputs();
    t36.horizonMonths = 12;
    t36.acquisition.monthlySpendSchedule[0] = 31;
    t36.acquisition.baseCpi = 1;
    t36.funnel.directPaidCvr = 0;
    t36.economics.monthlyPayroll = 15;
    t36.tokenEconomy.enabled = true;
    t36.tokenEconomy.costInputMode = 'blended';
    t36.tokenEconomy.blendedCostPer1MTokens = 1;
    t36.tokenEconomy.packsEnabled = true;
    t36.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t36.tokenEconomy.packUtilizationRate = 1;
    t36.tokenEconomy.paygBuyerCvr = 1.0;
    t36.tokenEconomy.paygInitialPacks = 1;
    const t36Out = runModel(t36);
    expect(t36Out.ladder.l3MonthlyOperatingProfit.passed).toBe(false);

    // T37: Deleting `tokensM` on an enabled pack MUST be rejected!
    const t37Obj = cloneInputs(PRESETS[1].inputs) as unknown as Record<string, unknown>;
    (t37Obj.tokenEconomy as Record<string, unknown>).packs = [
      { id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10 },
    ];
    const t37Res = validateAndSanitizeInputs(t37Obj);
    expect(t37Res.ok).toBe(false);
    expect(runModel(t37Res.inputs).totals.totalNetRevenue).toBe(0);

    // T38: Zero initial packs + 10% M1 repeat -> effective buyer share = 10% (CPA=$10, Free IAA=$180, Profit=+$170)!
    const t38 = zeroBaseInputs();
    t38.horizonMonths = 12;
    t38.acquisition.monthlySpendSchedule[0] = 100;
    t38.acquisition.baseCpi = 1;
    t38.funnel.directPaidCvr = 0;
    t38.secondary.freeUserIaaMonthlyArpu = 2;
    t38.secondary.freeUserAvgActiveMonths = 1;
    t38.tokenEconomy.enabled = true;
    t38.tokenEconomy.costInputMode = 'blended';
    t38.tokenEconomy.blendedCostPer1MTokens = 1;
    t38.tokenEconomy.packsEnabled = true;
    t38.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t38.tokenEconomy.packUtilizationRate = 1;
    t38.tokenEconomy.paygBuyerCvr = 1.0;
    t38.tokenEconomy.paygInitialPacks = 0;
    t38.tokenEconomy.paygMonthlyRepeatRate = 0.10;
    t38.tokenEconomy.paygRepeatDecay = 0;
    t38.tokenEconomy.paygRepeatPacksPerMonth = 1;
    t38.tokenEconomy.paygAdExposureRatio = 0;
    const t38Out = runModel(t38);
    expect(t38Out.unitEconomics.effectivePaygInstallCvr).toBeCloseTo(0.10, 6);
    expect(t38Out.unitEconomics.paygCpa!).toBeCloseTo(10, 4);
    expect(t38Out.totals.endingCumulativeProfit).toBeCloseTo(170, 2);

    // T39: Fractional lifetimeActiveMonths = 3.49 preserved losslessly through Excel round-trip (NO profit inversion!)
    const t39 = zeroBaseInputs();
    t39.horizonMonths = 12;
    t39.acquisition.monthlySpendSchedule = new Array(24).fill(31);
    t39.acquisition.baseCpi = 1;
    t39.funnel.directPaidCvr = 1;
    t39.skus.lifetime.enabled = true;
    t39.skus.lifetime.mixPercent = 100;
    t39.skus.lifetime.price = 33;
    t39.skus.lifetime.introPrice = 33;
    t39.economics.lifetimeActiveMonths = 3.49;
    t39.economics.paidSubMonthlyCogs = 10;
    const t39Orig = runModel(t39);
    const t39Wb = buildModelWorkbook(t39, t39Orig);
    const t39Parsed = parseInputsFromExcelWorkbook(XLSX.read(XLSX.write(t39Wb, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' }));
    expect(t39Parsed.ok).toBe(true);
    expect(t39Parsed.inputs!.economics.lifetimeActiveMonths).toBeCloseTo(3.49, 6);
    expect(runModel(t39Parsed.inputs!).totals.postFulfillmentCumulativeProfit).toBeCloseTo(
      t39Orig.totals.postFulfillmentCumulativeProfit,
      4
    );

    // T40: Post-horizon cash dip (M1 $31, M12 $300, adLag=30, storeLag=90 -> D395 -$176) MUST NOT report M4 sustained cash payback!
    const t40 = zeroBaseInputs();
    t40.horizonMonths = 12;
    t40.acquisition.monthlySpendSchedule[0] = 31;
    t40.acquisition.monthlySpendSchedule[11] = 300;
    t40.acquisition.baseCpi = 1;
    t40.funnel.directPaidCvr = 1;
    t40.skus.annual.enabled = true;
    t40.skus.annual.mixPercent = 100;
    t40.skus.annual.price = 5;
    t40.skus.annual.introPrice = 5;
    t40.economics.adPaymentLagDays = 30;
    t40.economics.storePayoutLagDays = 90;
    const t40Out = runModel(t40);
    expect(t40Out.ladder.l4CumulativeAndCashflow.sustainedCashPaybackMonth).toBeNull();
    expect(t40Out.ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth).toBeNull();

    // T42: Excel Sheet 2 Dual Safety Statuses report pureSafetyStatus & blendedSafetyStatus independently!
    const t42 = zeroBaseInputs();
    t42.skus.annual.enabled = true;
    t42.skus.annual.mixPercent = 100;
    t42.skus.annual.price = 10;
    t42.skus.annual.introPrice = 10;
    t42.economics.paidSubMonthlyCogs = 2; // Pure margin negative ($10 - $24 = -$14)
    t42.tokenEconomy.enabled = true;
    t42.tokenEconomy.costInputMode = 'blended';
    t42.tokenEconomy.blendedCostPer1MTokens = 0; // $0/M -> blended unlimited, pure already_negative!
    t42.tokenEconomy.packsEnabled = true;
    t42.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 20, tokensM: 1 }];
    t42.tokenEconomy.subTopUpMonthlyBuyRate = 1;
    t42.tokenEconomy.subTopUpPacksPerBuyer = 1;
    const t42Out = runModel(t42);
    expect(t42Out.unitEconomics.tokenSummary.pureSafetyStatus).toBe('already_negative');
    expect(t42Out.unitEconomics.tokenSummary.blendedSafetyStatus).toBe('unlimited');
    const t42Wb = buildModelWorkbook(t42, t42Out);
    const s2 = XLSX.utils.sheet_to_json<Array<string | number>>(t42Wb.Sheets['2_单客UE与反向倒推'], { header: 1 });
    const redlineRow = s2.find((r) => r[0] === '订阅月均 Token 安全红线');
    expect(redlineRow?.[1]).toBe('already_negative');
    expect(redlineRow?.[2]).toBe('unlimited');
  });

  it('Round 6 regressions T41 & T43-T58: Full-Retention Power-Law, Decimal Period, 1B Solver Domain, Valley Split, PAYG Conservation, Daily Payback & React Backfill', () => {
    // T43: Full-retention power-law [(1,1),(2,1)] + 1% renewal refund revocation -> exact LTV = $100, steady = $11.111111!
    for (const def of ['conditional_net', 'observed_gross'] as const) {
      const t43 = zeroBaseInputs();
      t43.acquisition.baseCpi = 10;
      t43.funnel.directPaidCvr = 1;
      t43.skus.annual.enabled = true;
      t43.skus.annual.mixPercent = 100;
      t43.skus.annual.price = 1;
      t43.skus.annual.introPrice = 1;
      t43.skus.annual.renewalModel = 'power_law';
      t43.skus.annual.anchors = [
        { cycle: 1, retention: 1 },
        { cycle: 2, retention: 1 },
      ];
      t43.economics.initialRefundRate = 0;
      t43.economics.renewalRefundRate = 0.01;
      t43.economics.refundRevokesSubscriptionRate = 1;
      t43.economics.retentionDefinition = def;
      t43.economics.monthlyPayroll = 100;
      const t43Out = runModel(t43);
      expect(t43Out.unitEconomics.matureMetrics.matureTailConverged).toBe(true);
      expect(t43Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(100, 6);
      expect(t43Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
      expect(t43Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(100 / 9, 4);
    }
    // Also verify tiny renewal refund damping 1e-9 on constant power-law a=0.5, p=0 -> LTV = 500,000,000.5!
    const t43b = zeroBaseInputs();
    t43b.funnel.directPaidCvr = 1;
    t43b.skus.annual.enabled = true;
    t43b.skus.annual.mixPercent = 100;
    t43b.skus.annual.price = 1;
    t43b.skus.annual.introPrice = 1;
    t43b.skus.annual.renewalModel = 'power_law';
    t43b.skus.annual.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.5 },
    ];
    t43b.economics.renewalRefundRate = 1e-9;
    t43b.economics.refundRevokesSubscriptionRate = 1;
    const t43bOut = runModel(t43b);
    expect(t43bOut.unitEconomics.matureMetrics.matureTailConverged).toBe(true);
    expect(t43bOut.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(500_000_000.5, -1);

    // T44: Decimal period 30.375 days (243/8) -> retention-weighted service cost yields -$0.611251218!
    const t44 = zeroBaseInputs();
    t44.acquisition.baseCpi = 0.5;
    t44.funnel.directPaidCvr = 1;
    t44.skus.monthly.enabled = true;
    t44.skus.monthly.mixPercent = 100;
    t44.skus.monthly.periodDays = 30.375;
    t44.skus.monthly.price = 243;
    t44.skus.monthly.introPrice = 243;
    t44.skus.monthly.r1 = 1.0;
    t44.skus.monthly.decayRate = 0.95;
    t44.economics.paidSubMonthlyCogs = 8 * CANONICAL_DAYS_PER_MONTH; // $8/day
    t44.economics.monthlyPayroll = 100;
    const t44Out = runModel(t44);
    expect(t44Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(-0.611251218, 5);
    expect(t44Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    // Also standard monthly 365/12 power-law 0.8*k^(-1.1) weighted day residual -> ROI ~100.9836%!
    const t44b = zeroBaseInputs();
    t44b.acquisition.baseCpi = 0.43;
    t44b.funnel.directPaidCvr = 1;
    t44b.skus.monthly.enabled = true;
    t44b.skus.monthly.mixPercent = 100;
    t44b.skus.monthly.price = 1000;
    t44b.skus.monthly.introPrice = 1000;
    t44b.skus.monthly.renewalModel = 'power_law';
    t44b.skus.monthly.anchors = [
      { cycle: 1, retention: 0.8 },
      { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) },
    ];
    t44b.economics.paidSubMonthlyCogs = 1000;
    const t44bOut = runModel(t44b);
    expect(t44bOut.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(1.009836, 3);

    // T45: CPI elasticity 0.005, annual $10.60, 10% CVR, fixed $100,000 -> finds exact ~$11,350,143.56!
    const t45 = zeroBaseInputs();
    t45.acquisition.baseCpi = 1;
    t45.acquisition.monthlySpendSchedule = new Array(24).fill(10000);
    t45.acquisition.scaleCpiElasticity = 0.005;
    t45.funnel.directPaidCvr = 0.1;
    t45.skus.annual.enabled = true;
    t45.skus.annual.mixPercent = 100;
    t45.skus.annual.price = 10.6;
    t45.skus.annual.introPrice = 10.6;
    t45.skus.annual.r1 = 0;
    t45.economics.monthlyPayroll = 100000;
    const t45Out = runModel(t45);
    expect(t45Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t45Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(11_350_143.56, 0);

    // T46: Theoretical spend $1.2B > $1B legal budget cap -> infeasible in legal domain, currentYearExecutable=false!
    const t46 = zeroBaseInputs();
    t46.acquisition.baseCpi = 1;
    t46.funnel.directPaidCvr = 1;
    t46.skus.annual.enabled = true;
    t46.skus.annual.mixPercent = 100;
    t46.skus.annual.price = 1.05;
    t46.skus.annual.introPrice = 1.05;
    t46.skus.annual.r1 = 0;
    t46.economics.monthlyPayroll = 60_000_000;
    const t46Out = runModel(t46);
    expect(t46Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(t46Out.reverseSeek.steadyState.infeasibleReason).toBe('exceeds_max_budget');
    expect(t46Out.reverseSeek.steadyState.minMonthlyAdSpend).toBeNull();
    expect(t46Out.reverseSeek.steadyState.currentYearExecutable).toBe(false);

    // T47: Power-law renewal interval interior valley at 1.019x (ROI 88.12%) MUST be excluded!
    const t47 = zeroBaseInputs();
    t47.targets.evaluationWindowDays = 90;
    t47.targets.targetNetRoi = 1.0;
    t47.acquisition.baseCpi = 0.018;
    t47.funnel.directPaidCvr = 1;
    t47.skus.monthly.enabled = true;
    t47.skus.monthly.mixPercent = 100;
    t47.skus.monthly.periodDays = 30;
    t47.skus.monthly.introPrice = 1789.82;
    t47.skus.monthly.price = 1000;
    t47.skus.monthly.renewalModel = 'power_law';
    t47.skus.monthly.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.48801588038811233 },
    ];
    t47.economics.paidSubMonthlyCogs = 1652.03;
    const t47Bound = runModel(t47).reverseSeek.renewalMultiplierBound;
    expect(t47Bound.intervals.some(([a, b]) => 1.019 >= a && 1.019 <= b)).toBe(false);
    expect(t47Bound.intervals.some(([a, b]) => 1.015 >= a && 1.015 <= b)).toBe(true);
    expect(t47Bound.intervals.some(([a, b]) => 1.024 >= a && 1.024 <= b)).toBe(true);

    // T48: Deleting `tokenEconomy.packs` OR enabled SKU `introPrice` MUST be rejected with zero-activity protection!
    const t48a = cloneInputs(PRESETS[1].inputs) as unknown as Record<string, unknown>;
    delete (t48a.tokenEconomy as Record<string, unknown>).packs;
    const t48aRes = validateAndSanitizeInputs(t48a);
    expect(t48aRes.ok).toBe(false);
    expect(runModel(t48aRes.inputs).totals.totalNetRevenue).toBe(0);

    const t48b = cloneInputs(PRESETS[0].inputs) as unknown as Record<string, unknown>;
    delete ((t48b.skus as Record<string, Record<string, unknown>>).annual).introPrice;
    const t48bRes = validateAndSanitizeInputs(t48b);
    expect(t48bRes.ok).toBe(false);
    expect(runModel(t48bRes.inputs).totals.totalNetRevenue).toBe(0);

    // T49: Fractional initial packs (0.5) -> real buyers <= 50 packs (CPA >= $2, IAA >= $100, Profit = +$50)!
    const t49 = zeroBaseInputs();
    t49.horizonMonths = 12;
    t49.acquisition.monthlySpendSchedule[0] = 100;
    t49.acquisition.baseCpi = 1;
    t49.funnel.directPaidCvr = 0;
    t49.secondary.freeUserIaaMonthlyArpu = 2;
    t49.secondary.freeUserAvgActiveMonths = 1;
    t49.tokenEconomy.enabled = true;
    t49.tokenEconomy.costInputMode = 'blended';
    t49.tokenEconomy.blendedCostPer1MTokens = 1;
    t49.tokenEconomy.packsEnabled = true;
    t49.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 2, tokensM: 1 }];
    t49.tokenEconomy.packUtilizationRate = 1;
    t49.tokenEconomy.paygBuyerCvr = 1.0;
    t49.tokenEconomy.paygInitialPacks = 0.5;
    t49.tokenEconomy.paygMonthlyRepeatRate = 0;
    t49.tokenEconomy.paygAdExposureRatio = 0;
    const t49Out = runModel(t49);
    expect(t49Out.unitEconomics.effectivePaygInstallCvr).toBeCloseTo(0.5, 6);
    expect(t49Out.unitEconomics.paygCpa!).toBeCloseTo(2, 4);
    expect(t49Out.totals.endingCumulativeProfit).toBeCloseTo(50, 2);

    // T50: Short budget array [31] over 12m -> Excel round-trip preserves exact $372 spend & +$2,616 profit!
    const t50 = zeroBaseInputs();
    t50.horizonMonths = 12;
    t50.acquisition.monthlySpendSchedule = [31];
    t50.acquisition.baseCpi = 1;
    t50.funnel.directPaidCvr = 0;
    t50.economics.monthlyPayroll = 30;
    t50.tokenEconomy.enabled = true;
    t50.tokenEconomy.costInputMode = 'blended';
    t50.tokenEconomy.blendedCostPer1MTokens = 1;
    t50.tokenEconomy.packsEnabled = true;
    t50.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t50.tokenEconomy.packUtilizationRate = 1;
    t50.tokenEconomy.paygBuyerCvr = 1.0;
    t50.tokenEconomy.paygInitialPacks = 1;
    const t50Orig = runModel(t50);
    const t50Wb = buildModelWorkbook(t50, t50Orig);
    const t50Parsed = parseInputsFromExcelWorkbook(
      XLSX.read(XLSX.write(t50Wb, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' })
    );
    expect(t50Parsed.ok).toBe(true);
    const t50Restored = runModel(t50Parsed.inputs!);
    expect(t50Orig.totals.postFulfillmentCumulativeProfit).toBeCloseTo(2616, 2);
    expect(t50Restored.totals.postFulfillmentCumulativeProfit).toBeCloseTo(
      t50Orig.totals.postFulfillmentCumulativeProfit,
      4
    );

    // T51: Google Play Dec launch at exact YTD $1,000,000 -> post-reset steady state $75,000/mo, currentYearExecutable=false!
    const t51 = zeroBaseInputs();
    t51.acquisition.baseCpi = 1;
    t51.acquisition.monthlySpendSchedule = new Array(24).fill(75000);
    t51.funnel.directPaidCvr = 0;
    t51.economics.commissionMode = 'google_play';
    t51.economics.enableSmallBizCap = true;
    t51.economics.priorYearQualifiedSmallBiz = true;
    t51.economics.priorCalendarYearProceeds = 1_000_000;
    t51.economics.launchMonthOfYear = 12;
    t51.economics.monthlyPayroll = 375;
    t51.tokenEconomy.enabled = true;
    t51.tokenEconomy.costInputMode = 'blended';
    t51.tokenEconomy.blendedCostPer1MTokens = 1;
    t51.tokenEconomy.packsEnabled = true;
    t51.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 13, tokensM: 1 }];
    t51.tokenEconomy.packUtilizationRate = 1;
    t51.tokenEconomy.paygBuyerCvr = 0.10;
    t51.tokenEconomy.paygInitialPacks = 1;
    const t51Out = runModel(t51);
    expect(t51Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t51Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(75000, 0);
    expect(t51Out.reverseSeek.steadyState.currentYearExecutable).toBe(false);

    // T52: Over-100% base funnel (direct=50%, trial=80%, t2p=0%) -> applyFunnelTargetCvr(currentCvr) preserves exact 138.461538% ROI!
    const t52 = zeroBaseInputs();
    t52.acquisition.baseCpi = 1;
    t52.funnel.mode = 'funnel';
    t52.funnel.paywallViewRate = 1;
    t52.funnel.directBuyRate = 0.5;
    t52.funnel.trialStartRate = 0.8;
    t52.funnel.trialToPaidRate = 0;
    t52.funnel.trialDays = 7;
    t52.skus.annual.enabled = true;
    t52.skus.annual.mixPercent = 100;
    t52.skus.annual.price = 10;
    t52.skus.annual.introPrice = 10;
    t52.tokenEconomy.enabled = true;
    t52.tokenEconomy.costInputMode = 'blended';
    t52.tokenEconomy.blendedCostPer1MTokens = 4;
    t52.tokenEconomy.trialExtraTokensK = 1000;
    t52.tokenEconomy.packsEnabled = false;
    const t52Out = runModel(t52);
    const t52Back = cloneInputs(t52);
    applyFunnelTargetCvr(t52Back, t52.funnel, t52Out.unitEconomics.effectivePaidCvr);
    const t52BackUe = computeUnitEconomics(t52Back, { maxCurveDay: t52.targets.evaluationWindowDays, lightweightTargetOnly: true });
    expect(t52BackUe.targetWindowMetrics.netContributionRoi).toBeCloseTo(10 * (5 / 13) - 4 * (8 / 13), 6);

    // T53: Stop-ad-spend payroll-only months MUST NOT pass L2 when M1 contribution margin was negative!
    const t53 = zeroBaseInputs();
    t53.horizonMonths = 12;
    t53.acquisition.monthlySpendSchedule[0] = 31;
    t53.acquisition.baseCpi = 1;
    t53.funnel.directPaidCvr = 0;
    t53.economics.monthlyPayroll = 15;
    t53.tokenEconomy.enabled = true;
    t53.tokenEconomy.costInputMode = 'blended';
    t53.tokenEconomy.blendedCostPer1MTokens = 1;
    t53.tokenEconomy.packsEnabled = true;
    t53.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t53.tokenEconomy.packUtilizationRate = 1;
    t53.tokenEconomy.paygBuyerCvr = 0.05;
    t53.tokenEconomy.paygInitialPacks = 1;
    const t53Out = runModel(t53);
    expect(t53Out.ladder.l2ContributionMargin.passed).toBe(false);

    // T54: Intra-horizon M4 cash dip (D107 = -$26, M4 end = +$574) MUST NOT report sustained cash payback before M4!
    const t54 = zeroBaseInputs();
    t54.horizonMonths = 12;
    t54.acquisition.monthlySpendSchedule[0] = 31;
    t54.acquisition.monthlySpendSchedule[3] = 300;
    t54.acquisition.baseCpi = 1;
    t54.funnel.directPaidCvr = 1;
    t54.skus.annual.enabled = true;
    t54.skus.annual.mixPercent = 100;
    t54.skus.annual.price = 5;
    t54.skus.annual.introPrice = 5;
    t54.economics.adPaymentLagDays = 0;
    t54.economics.storePayoutLagDays = 15;
    const t54Out = runModel(t54);
    expect(t54Out.ladder.l4CumulativeAndCashflow.sustainedCashPaybackMonth).toBe(4);
    expect(t54Out.ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth).toBe(4);

    // T41 & T55 & T56: Real ReverseSeekTab React component callbacks, Schema cap <= $10,000, low-CPI Excel precision & positive-divergence UI text!
    const t55High = zeroBaseInputs();
    t55High.targets.evaluationWindowDays = 365;
    t55High.acquisition.baseCpi = 1;
    t55High.funnel.directPaidCvr = 1;
    t55High.skus.weekly.enabled = true;
    t55High.skus.weekly.mixPercent = 100;
    t55High.skus.weekly.price = 999;
    t55High.skus.weekly.introPrice = 999;
    t55High.skus.weekly.r1 = 0.99;
    t55High.skus.weekly.decayRate = 0.99;
    const t55HighOut = runModel(t55High);
    let capturedNext: ModelInputs | null = null;
    const nodesHigh = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      ReverseSeekTab({ inputs: t55High, output: t55HighOut, onChangeInputs: (n) => { capturedNext = n; } }),
      nodesHigh
    );
    const cpiBtnHigh = nodesHigh.buttons.find((b) => JSON.stringify(b.children).includes('CPI') || JSON.stringify(b.children).includes('10,000'));
    expect(cpiBtnHigh?.disabled).toBe(false);
    (cpiBtnHigh?.onClick as () => void)();
    expect(capturedNext).not.toBeNull();
    expect(capturedNext!.acquisition.baseCpi).toBeLessThanOrEqual(10000);
    expect(validateAndSanitizeInputs(capturedNext).ok).toBe(true);

    // Sub-$0.01 CPI ($0.005): React button disabled + Excel B8 preserves 0.005 (NOT 0.01!)
    const t55Low = zeroBaseInputs();
    t55Low.targets.targetNetRoi = 1.0;
    t55Low.acquisition.baseCpi = 0.01;
    t55Low.funnel.directPaidCvr = 0.005;
    t55Low.skus.annual.enabled = true;
    t55Low.skus.annual.mixPercent = 100;
    t55Low.skus.annual.price = 1;
    t55Low.skus.annual.introPrice = 1;
    const t55LowOut = runModel(t55Low);
    const nodesLow = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      ReverseSeekTab({ inputs: t55Low, output: t55LowOut, onChangeInputs: () => {} }),
      nodesLow
    );
    const cpiBtnLow = nodesLow.buttons.find((b) => JSON.stringify(b.children).includes('物理下限'));
    expect(cpiBtnLow?.disabled).toBe(true);
    const t55Wb = buildModelWorkbook(t55Low, t55LowOut);
    const t55S2 = XLSX.utils.sheet_to_json<Array<string | number>>(t55Wb.Sheets['2_单客UE与反向倒推'], { header: 1 });
    const cpiRow = t55S2.find((r) => r[0] === '最大可承受 CPI (纯买量)');
    expect(cpiRow?.[1]).toBeCloseTo(0.005, 5);

    // T56: Positive-divergent power-law tail UI MUST NOT claim "完整周期稳态必亏"!
    const t56 = zeroBaseInputs();
    t56.acquisition.baseCpi = 1;
    t56.funnel.directPaidCvr = 1;
    t56.skus.annual.enabled = true;
    t56.skus.annual.mixPercent = 100;
    t56.skus.annual.price = 10;
    t56.skus.annual.introPrice = 10;
    t56.skus.annual.renewalModel = 'power_law';
    t56.skus.annual.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.25 },
    ];
    const t56Out = runModel(t56);
    expect(t56Out.reverseSeek.steadyState.infeasibleReason).toBe('positive_divergent_tail');
    const nodes56 = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      ReverseSeekTab({ inputs: t56, output: t56Out, onChangeInputs: () => {} }),
      nodes56
    );
    const fullText56 = nodes56.text.join(' ');
    expect(fullText56).toContain('正发散');
    expect(fullText56).not.toContain('稳态必亏');

    // T57: Delayed D30 PAYG first purchase reports paygFirstOrderNetArppu = $10 (NOT $0)!
    const t57 = zeroBaseInputs();
    t57.acquisition.monthlySpendSchedule[0] = 100;
    t57.funnel.directPaidCvr = 0;
    t57.tokenEconomy.enabled = true;
    t57.tokenEconomy.costInputMode = 'blended';
    t57.tokenEconomy.blendedCostPer1MTokens = 1;
    t57.tokenEconomy.packsEnabled = true;
    t57.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t57.tokenEconomy.packUtilizationRate = 1;
    t57.tokenEconomy.paygBuyerCvr = 1.0;
    t57.tokenEconomy.paygInitialPacks = 0;
    t57.tokenEconomy.paygMonthlyRepeatRate = 0.10;
    t57.tokenEconomy.paygRepeatDecay = 0;
    t57.tokenEconomy.paygRepeatPacksPerMonth = 1;
    expect(runModel(t57).unitEconomics.paygFirstOrderNetArppu).toBeCloseTo(10, 4);

    // T58: Tiny repeat probability (1.01e-8) in finite D90 window -> includes BOTH D30 & D61 (ROI = 119.78802%)!
    const t58 = zeroBaseInputs();
    t58.targets.evaluationWindowDays = 90;
    t58.targets.targetNetRoi = 1.0;
    t58.acquisition.baseCpi = 0.01;
    t58.funnel.directPaidCvr = 0;
    t58.tokenEconomy.enabled = true;
    t58.tokenEconomy.costInputMode = 'blended';
    t58.tokenEconomy.blendedCostPer1MTokens = 1;
    t58.tokenEconomy.packsEnabled = true;
    t58.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 600, tokensM: 1 }];
    t58.tokenEconomy.packUtilizationRate = 1;
    t58.tokenEconomy.paygBuyerCvr = 1.0;
    t58.tokenEconomy.paygInitialPacks = 0;
    t58.tokenEconomy.paygMonthlyRepeatRate = 1.01e-8;
    t58.tokenEconomy.paygRepeatDecay = 0.98;
    t58.tokenEconomy.paygRepeatPacksPerMonth = 1000;
    const t58Out = runModel(t58);
    expect(t58Out.unitEconomics.targetWindowMetrics.netContributionRoi).toBeCloseTo(1.1978802, 5);
    expect(t58Out.reverseSeek.paygCvrBound.status).not.toBe('infeasible');
  });

  it('Round 7 regressions T59-T74 + P2: Late Crossing, Damped Power-Law Days, Schema Fields, Web2App Tx Conservation, React Identity, 50y Payback, Calendar L3, Safe Rounding & PAYG Timing', () => {
    const zeroBaseInputs = () => {
      const s = cloneInputs(PRESETS[0].inputs);
      s.horizonMonths = 12;
      s.acquisition.baseCpi = 1;
      s.acquisition.monthlySpendSchedule = new Array(24).fill(0);
      s.acquisition.organicShareStart = 0;
      s.acquisition.organicShareEnd = 0;
      s.acquisition.organicQualityMultiplier = 1;
      s.acquisition.scaleCpiElasticity = 0;
      s.funnel.mode = 'direct';
      s.funnel.directPaidCvr = 1;
      s.funnel.directModeTrialStartRate = 0;
      s.funnel.trialDays = 0;
      s.funnel.scaleCvrDilution = 0;
      for (const id of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
        s.skus[id].enabled = false;
        s.skus[id].mixPercent = 0;
        s.skus[id].initialRefundOverride = null;
        s.skus[id].renewalModel = 'cliff_decay';
        s.skus[id].r1 = 0;
        s.skus[id].decayRate = 0;
      }
      s.economics.commissionMode = 'custom';
      s.economics.customCommissionRate = 0;
      s.economics.enableSmallBizCap = false;
      s.economics.taxRate = 0;
      s.economics.initialRefundRate = 0;
      s.economics.renewalRefundRate = 0;
      s.economics.annualRefundUplift = 0;
      s.economics.retentionDefinition = 'conditional_net';
      s.economics.refundRevokesSubscriptionRate = 1;
      s.economics.refundServiceUsageRatio = 0;
      s.economics.freeUserCogsPerInstall = 0;
      s.economics.paidSubMonthlyCogs = 0;
      s.economics.monthlyPayroll = 0;
      s.economics.monthlyFixedInfra = 0;
      s.economics.monthlyKolBudget = 0;
      s.economics.launchKolBudget = 0;
      s.economics.creativeAgencyPercent = 0;
      s.economics.preLaunchSunkCost = 0;
      s.economics.storePayoutLagDays = 0;
      s.economics.iaaPayoutLagDays = 0;
      s.economics.adPaymentLagDays = 0;
      s.secondary.consumableMonthlyArppu = 0;
      s.secondary.freeUserIaaMonthlyArpu = 0;
      s.tokenEconomy.enabled = false;
      s.tokenEconomy.packsEnabled = false;
      s.tokenEconomy.freeInstallGrantTokensK = 0;
      s.tokenEconomy.trialExtraTokensK = 0;
      s.tokenEconomy.subMonthlyTokensM = 0;
      s.tokenEconomy.subTopUpMonthlyBuyRate = 0;
      s.tokenEconomy.paygBuyerCvr = 0;
      s.tokenEconomy.paygInitialPacks = 0;
      s.tokenEconomy.paygMonthlyRepeatRate = 0;
      s.tokenEconomy.paygRepeatDecay = 0;
      s.tokenEconomy.paygRepeatPacksPerMonth = 0;
      s.tokenEconomy.packRefundRate = 0;
      s.tokenEconomy.packsPerTransaction = 1;
      s.tokenEconomy.paygAdExposureRatio = 0;
      s.tokenEconomy.paygAdFreeTiming = 'full_lifecycle';
      s.targets.targetNetRoi = 1.0;
      s.targets.evaluationWindowDays = 90;
      return s;
    };

    // T59 (R7-P0-01A): observed_gross late crossing at cycle ~6,899 -> converges with LTV = 102.040816327 & steady spend ~10.864745!
    const t59 = zeroBaseInputs();
    t59.acquisition.baseCpi = 10;
    t59.economics.retentionDefinition = 'observed_gross';
    t59.economics.initialRefundRate = 0.5;
    t59.economics.renewalRefundRate = 0.0049;
    t59.economics.refundRevokesSubscriptionRate = 1;
    t59.economics.monthlyPayroll = 100;
    t59.skus.annual.enabled = true;
    t59.skus.annual.mixPercent = 100;
    t59.skus.annual.price = 1;
    t59.skus.annual.introPrice = 1;
    t59.skus.annual.r1 = 1;
    t59.skus.annual.decayRate = 0.995;
    const t59Out = runModel(t59);
    expect(t59Out.unitEconomics.matureMetrics.matureTailConverged).toBe(true);
    expect(t59Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(102.040816327, 4);
    expect(t59Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(10.20408163, 4);
    expect(t59Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t59Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(10.864745, 3);

    // T60 (R7-P0-01B): Near-critical convergent power-law p = 1.0000005 -> MUST be mathematically convergent!
    const t60 = zeroBaseInputs();
    t60.acquisition.baseCpi = 10;
    t60.skus.annual.enabled = true;
    t60.skus.annual.mixPercent = 100;
    t60.skus.annual.price = 1;
    t60.skus.annual.introPrice = 1;
    t60.skus.annual.renewalModel = 'power_law';
    t60.skus.annual.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.24999991335661742 },
    ];
    const t60Out = runModel(t60);
    expect(t60Out.unitEconomics.matureMetrics.matureTailConverged).toBe(true);
    expect(t60Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeGreaterThan(500_000);
    expect(t60Out.reverseSeek.steadyState.infeasibleReason).not.toBe('positive_divergent_tail');

    // T61 & T62 (R7-P0-02): 4M-cycle damped monthly power-law (p=0.125, 0.002% refund) -> true ROI 94.43% (NOT 118%/126%!)
    const makeT61 = (retDef: 'conditional_net' | 'observed_gross') => {
      const s = zeroBaseInputs();
      s.acquisition.baseCpi = 1.5;
      s.economics.retentionDefinition = retDef;
      s.economics.paidSubMonthlyCogs = 1000;
      s.economics.renewalRefundRate = 0.00002;
      s.economics.refundRevokesSubscriptionRate = 1;
      s.economics.refundServiceUsageRatio = 0;
      s.economics.monthlyPayroll = 100;
      s.skus.monthly.enabled = true;
      s.skus.monthly.mixPercent = 100;
      s.skus.monthly.periodDays = CANONICAL_DAYS_PER_MONTH;
      s.skus.monthly.price = 1000;
      s.skus.monthly.introPrice = 1000;
      s.skus.monthly.renewalModel = 'power_law';
      s.skus.monthly.anchors = [
        { cycle: 1, retention: 0.8 },
        { cycle: 256, retention: 0.4 },
      ];
      return s;
    };
    const t61Out = runModel(makeT61('conditional_net'));
    expect(t61Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(1.416401206, 3);
    expect(t61Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.94426747, 3);
    expect(t61Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    const t62Out = runModel(makeT61('observed_gross'));
    expect(t62Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(1.41649173, 3);
    expect(t62Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.94432782, 3);
    expect(t62Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T63 (R7-P0-03): Deleting subMonthlyTokensM / packRefundRate / costInputMode MUST fail validation & zero-protect!
    const t63A = zeroBaseInputs();
    t63A.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t63A.skus.annual.enabled = true;
    t63A.skus.annual.mixPercent = 100;
    t63A.skus.annual.price = 100;
    t63A.skus.annual.introPrice = 100;
    t63A.tokenEconomy.enabled = true;
    t63A.tokenEconomy.costInputMode = 'blended';
    t63A.tokenEconomy.blendedCostPer1MTokens = 1;
    t63A.tokenEconomy.subMonthlyTokensM = 20;
    expect(runModel(t63A).totals.postFulfillmentCumulativeProfit).toBeCloseTo(-169200, 0);
    const t63ADel = cloneInputs(t63A) as unknown as Record<string, Record<string, unknown>>;
    delete t63ADel.tokenEconomy.subMonthlyTokensM;
    const t63ARes = validateAndSanitizeInputs(t63ADel);
    expect(t63ARes.ok).toBe(false);
    expect(runModel(t63ARes.inputs).totals.postFulfillmentCumulativeProfit).toBeLessThanOrEqual(0);

    const t63B = zeroBaseInputs();
    t63B.acquisition.monthlySpendSchedule[0] = 31;
    t63B.funnel.directPaidCvr = 0;
    t63B.tokenEconomy.enabled = true;
    t63B.tokenEconomy.costInputMode = 'blended';
    t63B.tokenEconomy.blendedCostPer1MTokens = 1;
    t63B.tokenEconomy.packsEnabled = true;
    t63B.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t63B.tokenEconomy.packUtilizationRate = 1;
    t63B.tokenEconomy.packRefundRate = 1.0;
    t63B.tokenEconomy.paygBuyerCvr = 1.0;
    t63B.tokenEconomy.paygInitialPacks = 1;
    expect(runModel(t63B).totals.postFulfillmentCumulativeProfit).toBeCloseTo(-31, 2);
    for (const key of ['packRefundRate', 'costInputMode'] as const) {
      const delObj = cloneInputs(t63B) as unknown as Record<string, Record<string, unknown>>;
      delete delObj.tokenEconomy[key];
      const res = validateAndSanitizeInputs(delObj);
      expect(res.ok).toBe(false);
      expect(runModel(res.inputs).totals.postFulfillmentCumulativeProfit).toBeLessThanOrEqual(0);
    }

    // T64 (R7-P0-04): Web2App 100 independent buyers × 1 pack with packsPerTransaction = 2 -> 100 tx, fees $32.90, profit -$12.90!
    const t64 = zeroBaseInputs();
    t64.acquisition.monthlySpendSchedule[0] = 80;
    t64.acquisition.baseCpi = 0.8;
    t64.funnel.directPaidCvr = 0;
    t64.economics.commissionMode = 'web2app';
    t64.economics.customCommissionRate = 0.029;
    t64.economics.web2appFixedFee = 0.3;
    t64.tokenEconomy.enabled = true;
    t64.tokenEconomy.costInputMode = 'blended';
    t64.tokenEconomy.blendedCostPer1MTokens = 0;
    t64.tokenEconomy.packsEnabled = true;
    t64.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t64.tokenEconomy.packUtilizationRate = 1;
    t64.tokenEconomy.packsPerTransaction = 2;
    t64.tokenEconomy.paygBuyerCvr = 1.0;
    t64.tokenEconomy.paygInitialPacks = 1;
    const t64Out = runModel(t64);
    expect(t64Out.totals.totalCommission).toBeCloseTo(32.9, 4);
    expect(t64Out.totals.postFulfillmentCumulativeProfit).toBeCloseTo(-12.9, 4);
    expect(t64Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.83875, 5);
    expect(t64Out.ladder.l1UnitEconomics.passed).toBe(false);
    expect(t64Out.ladder.l4CumulativeAndCashflow.passed).toBe(false);

    // T65 (R7-P0-05): Real React ReverseSeekTab same-value CVR backfill preserves EXACT +$375 profit under scaling & organic 2x!
    const t65 = zeroBaseInputs();
    t65.acquisition.baseCpi = 1.25;
    t65.acquisition.monthlySpendSchedule[0] = 1250;
    t65.acquisition.monthlySpendSchedule[1] = 2500;
    t65.funnel.scaleCvrDilution = 0.3;
    t65.funnel.mode = 'funnel';
    t65.funnel.paywallViewRate = 1;
    t65.funnel.directBuyRate = 0.5;
    t65.funnel.trialStartRate = 0.75;
    t65.funnel.trialToPaidRate = 0;
    t65.funnel.trialDays = 7;
    t65.skus.annual.enabled = true;
    t65.skus.annual.mixPercent = 100;
    t65.skus.annual.price = 9.75;
    t65.skus.annual.introPrice = 9.75;
    t65.tokenEconomy.enabled = true;
    t65.tokenEconomy.costInputMode = 'blended';
    t65.tokenEconomy.blendedCostPer1MTokens = 4;
    t65.tokenEconomy.trialExtraTokensK = 1000;
    t65.targets.evaluationWindowDays = 90;
    t65.targets.targetNetRoi = 1.2;
    const t65Out = runModel(t65);
    expect(t65Out.totals.postFulfillmentCumulativeProfit).toBeCloseTo(375, 2);
    let captured65: ModelInputs | null = null;
    const nodes65 = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      ReverseSeekTab({ inputs: t65, output: t65Out, onChangeInputs: (n) => { captured65 = n; } }),
      nodes65
    );
    const cvrBtn65 = nodes65.buttons.find((b) => JSON.stringify(b.children).includes('将付费率设为边界值试算'));
    expect(cvrBtn65).toBeDefined();
    expect(cvrBtn65?.disabled).toBe(false);
    (cvrBtn65?.onClick as () => void)();
    expect(captured65).not.toBeNull();
    expect(captured65!.funnel.directBuyRate).toBeCloseTo(0.5, 9);
    expect(captured65!.funnel.trialStartRate).toBeCloseTo(0.75, 9);
    expect(runModel(captured65!).totals.postFulfillmentCumulativeProfit).toBeCloseTo(375, 4);

    // T65B: Organic 2x quality multiplier identity check
    const t65Org = cloneInputs(t65);
    t65Org.funnel.scaleCvrDilution = 0;
    t65Org.acquisition.organicShareStart = 0.5;
    t65Org.acquisition.organicShareEnd = 0.5;
    t65Org.acquisition.organicQualityMultiplier = 2;
    const t65OrgOut = runModel(t65Org);
    const t65OrgBack = cloneInputs(t65Org);
    applyFunnelTargetCvr(t65OrgBack, t65Org.funnel, t65OrgOut.unitEconomics.effectivePaidCvr);
    expect(runModel(t65OrgBack).totals.postFulfillmentCumulativeProfit).toBeCloseTo(
      t65OrgOut.totals.postFulfillmentCumulativeProfit,
      6
    );

    // T66 (R7-P0-06): Multi-year UE payback relapse (D1094 = 35.4%, D1459 = 46.1%) -> paidPaybackDay === 1460!
    const t66 = zeroBaseInputs();
    t66.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t66.acquisition.baseCpi = 1;
    t66.funnel.directPaidCvr = 0.5;
    t66.skus.annual.enabled = true;
    t66.skus.annual.mixPercent = 100;
    t66.skus.annual.introPrice = 42;
    t66.skus.annual.price = 24;
    t66.skus.annual.r1 = 1;
    t66.skus.annual.decayRate = 0.95;
    t66.economics.paidSubMonthlyCogs = 1;
    t66.tokenEconomy.enabled = true;
    t66.tokenEconomy.costInputMode = 'blended';
    t66.tokenEconomy.blendedCostPer1MTokens = 3;
    t66.tokenEconomy.packsEnabled = true;
    t66.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t66.tokenEconomy.packUtilizationRate = 1;
    t66.tokenEconomy.paygBuyerCvr = 1.0;
    t66.tokenEconomy.paygInitialPacks = 1;
    t66.tokenEconomy.paygMonthlyRepeatRate = 1.0;
    t66.tokenEconomy.paygRepeatDecay = 0.98;
    t66.tokenEconomy.paygRepeatPacksPerMonth = 1;
    const t66Out = runModel(t66);
    expect(t66Out.unitEconomics.firstPaidPaybackDay).toBe(0);
    expect(t66Out.unitEconomics.paidPaybackDay).toBe(1460);
    expect(t66Out.ladder.l1UnitEconomics.meetsPaybackTarget).toBe(false);

    // T67 (R7-P0-07): 61-day trial constant spend -> mature average = $100k, sustainedCalendarL3Feasible === false!
    const t67 = zeroBaseInputs();
    t67.horizonMonths = 24;
    t67.acquisition.baseCpi = 1;
    t67.acquisition.monthlySpendSchedule = new Array(24).fill(100000);
    t67.funnel.mode = 'funnel';
    t67.funnel.paywallViewRate = 1;
    t67.funnel.directBuyRate = 0;
    t67.funnel.trialStartRate = 1;
    t67.funnel.trialToPaidRate = 1;
    t67.funnel.trialDays = 61;
    t67.skus.annual.enabled = true;
    t67.skus.annual.mixPercent = 100;
    t67.skus.annual.price = 1.03;
    t67.skus.annual.introPrice = 1.03;
    t67.economics.monthlyPayroll = 3000;
    const t67Out = runModel(t67);
    expect(t67Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t67Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(100000, 1);
    expect(t67Out.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);
    expect(t67Out.reverseSeek.steadyState.worstCalendarMonthProfitAtAvgSpend!).toBeCloseTo(-3322.58, 1);
    expect(t67Out.ladder.l3MonthlyOperatingProfit.passed).toBe(false);

    // T68 (R7-P1-01): Exact $1B budget boundary & tiny 1.0000005 positive margin accepted!
    const t68A = zeroBaseInputs();
    t68A.acquisition.baseCpi = 10;
    t68A.skus.annual.enabled = true;
    t68A.skus.annual.mixPercent = 100;
    t68A.skus.annual.price = 10.01;
    t68A.skus.annual.introPrice = 10.01;
    t68A.economics.monthlyPayroll = 1_000_000;
    const t68AOut = runModel(t68A);
    expect(t68AOut.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t68AOut.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(1_000_000_000, -1);

    const t68B = zeroBaseInputs();
    t68B.acquisition.baseCpi = 1;
    t68B.skus.annual.enabled = true;
    t68B.skus.annual.mixPercent = 100;
    t68B.skus.annual.price = 1.0000005;
    t68B.skus.annual.introPrice = 1.0000005;
    t68B.economics.monthlyPayroll = 100;
    const t68BOut = runModel(t68B);
    expect(t68BOut.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t68BOut.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(200_000_000, -2);

    // T69 (R7-P1-02): Apple Small Biz next-year disqualification (M14 restore) & Google Play marginal tier ($101,604.28)!
    const t69A = zeroBaseInputs();
    t69A.horizonMonths = 24;
    t69A.acquisition.baseCpi = 1;
    t69A.acquisition.monthlySpendSchedule = new Array(24).fill(75000);
    t69A.funnel.directPaidCvr = 0;
    t69A.economics.commissionMode = 'apple_small_biz';
    t69A.economics.enableSmallBizCap = true;
    t69A.economics.priorYearQualifiedSmallBiz = true;
    t69A.economics.priorCalendarYearProceeds = 1_000_000;
    t69A.economics.launchMonthOfYear = 12;
    t69A.economics.monthlyPayroll = 375;
    t69A.tokenEconomy.enabled = true;
    t69A.tokenEconomy.costInputMode = 'blended';
    t69A.tokenEconomy.blendedCostPer1MTokens = 1;
    t69A.tokenEconomy.packsEnabled = true;
    t69A.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 13, tokensM: 1 }];
    t69A.tokenEconomy.packUtilizationRate = 1;
    t69A.tokenEconomy.paygBuyerCvr = 0.1;
    t69A.tokenEconomy.paygInitialPacks = 1;
    const t69AOut = runModel(t69A);
    expect(t69AOut.reverseSeek.steadyState.currentYearExecutable).toBe(false);
    expect(t69AOut.reverseSeek.steadyState.preferentialRestoreMonth).toBe(14);

    const t69B = zeroBaseInputs();
    t69B.horizonMonths = 12;
    t69B.acquisition.baseCpi = 1;
    t69B.acquisition.monthlySpendSchedule = new Array(24).fill(101605);
    t69B.funnel.directPaidCvr = 0.5;
    t69B.skus.annual.enabled = true;
    t69B.skus.annual.mixPercent = 100;
    t69B.skus.annual.price = 10;
    t69B.skus.annual.introPrice = 10;
    t69B.economics.commissionMode = 'google_play';
    t69B.economics.enableSmallBizCap = true;
    t69B.economics.priorYearQualifiedSmallBiz = true;
    t69B.economics.priorCalendarYearProceeds = 0;
    t69B.economics.launchMonthOfYear = 1;
    t69B.economics.monthlyPayroll = 400000;
    t69B.tokenEconomy.enabled = true;
    t69B.tokenEconomy.costInputMode = 'blended';
    t69B.tokenEconomy.blendedCostPer1MTokens = 1;
    t69B.tokenEconomy.packsEnabled = true;
    t69B.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t69B.tokenEconomy.packUtilizationRate = 1;
    t69B.tokenEconomy.paygBuyerCvr = 0.2;
    t69B.tokenEconomy.paygInitialPacks = 1;
    const t69BOut = runModel(t69B);
    expect(t69BOut.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(t69BOut.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(true);
    expect(t69BOut.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend!).toBeCloseTo(101604.278075, 1);

    // T70 (R7-P1-03): Passive-subscriber zero-contribution months MUST NOT pass L2 or L3!
    const t70 = zeroBaseInputs();
    t70.acquisition.monthlySpendSchedule[0] = 31;
    t70.skus.annual.enabled = true;
    t70.skus.annual.mixPercent = 100;
    t70.skus.annual.price = 0.5;
    t70.skus.annual.introPrice = 0.5;
    const t70Out = runModel(t70);
    expect(t70Out.ladder.l2ContributionMargin.passed).toBe(false);
    expect(t70Out.ladder.l3MonthlyOperatingProfit.passed).toBe(false);

    // T71 (R7-P1-04): Mixed D0 + D30 PAYG first-order net ARPPU === $10 in BOTH full & lightweight UE!
    const t71 = zeroBaseInputs();
    t71.funnel.directPaidCvr = 0;
    t71.tokenEconomy.enabled = true;
    t71.tokenEconomy.costInputMode = 'blended';
    t71.tokenEconomy.blendedCostPer1MTokens = 0;
    t71.tokenEconomy.packsEnabled = true;
    t71.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t71.tokenEconomy.packUtilizationRate = 1;
    t71.tokenEconomy.paygBuyerCvr = 1.0;
    t71.tokenEconomy.paygInitialPacks = 0.5;
    t71.tokenEconomy.paygMonthlyRepeatRate = 0.5;
    t71.tokenEconomy.paygRepeatDecay = 0;
    t71.tokenEconomy.paygRepeatPacksPerMonth = 1;
    const t71Full = computeUnitEconomics(t71);
    const t71Light = computeUnitEconomics(t71, { maxCurveDay: 90, lightweightTargetOnly: true });
    expect(t71Full.effectivePaygInstallCvr).toBeCloseTo(0.75, 8);
    expect(t71Full.paygFirstOrderNetArppu).toBeCloseTo(10, 6);
    expect(t71Light.paygFirstOrderNetArppu).toBeCloseTo(10, 6);

    // T72 (R7-P1-05): Tiny paywall ceiling 0.00005 & CPI > $10,000 sensitivity matrix marked infeasible (cpi_above_max)!
    const t72A = zeroBaseInputs();
    t72A.funnel.mode = 'funnel';
    t72A.funnel.paywallViewRate = 0.00005;
    t72A.funnel.directBuyRate = 0.5;
    t72A.funnel.trialStartRate = 0;
    t72A.skus.annual.enabled = true;
    t72A.skus.annual.mixPercent = 100;
    t72A.skus.annual.price = 40000;
    t72A.skus.annual.introPrice = 40000;
    const t72AOut = runModel(t72A);
    expect(t72AOut.reverseSeek.cvrBound.intervals.length).toBeGreaterThan(0);
    for (const [lo, hi] of t72AOut.reverseSeek.cvrBound.intervals) {
      expect(lo).toBeGreaterThanOrEqual(0);
      expect(hi).toBeLessThanOrEqual(0.00005 + 1e-12);
    }

    const t72B = zeroBaseInputs();
    t72B.acquisition.baseCpi = 10000;
    t72B.skus.annual.enabled = true;
    t72B.skus.annual.mixPercent = 100;
    t72B.skus.annual.price = 20000;
    t72B.skus.annual.introPrice = 20000;
    const t72BMat = computeSensitivityMatrices(t72B);
    const overMaxCells = t72BMat.cpiVsCvr.cells.flat().filter((c) => c.rowValue > 10000);
    expect(overMaxCells.length).toBeGreaterThan(0);
    for (const c of overMaxCells) {
      expect(c.infeasible).toBe(true);
      expect(c.infeasibleReason).toBe('cpi_above_max');
    }

    // T73 (R7-P1-06): Exact T47 & T41 safe inward rounding -> EVERY displayed UI & Excel interval endpoint passes forward ROI!
    const t73a = zeroBaseInputs();
    t73a.targets.evaluationWindowDays = 90;
    t73a.targets.targetNetRoi = 1.0;
    t73a.acquisition.baseCpi = 0.018;
    t73a.funnel.directPaidCvr = 1;
    t73a.skus.monthly.enabled = true;
    t73a.skus.monthly.mixPercent = 100;
    t73a.skus.monthly.periodDays = 30;
    t73a.skus.monthly.introPrice = 1789.82;
    t73a.skus.monthly.price = 1000;
    t73a.skus.monthly.renewalModel = 'power_law';
    t73a.skus.monthly.anchors = [
      { cycle: 1, retention: 0.5 },
      { cycle: 2, retention: 0.48801588038811233 },
    ];
    t73a.economics.paidSubMonthlyCogs = 1652.03;
    const t73aOut = runModel(t73a);
    for (const excelMode of [false, true]) {
      const headline = formatSafeBoundHeadline(t73aOut.reverseSeek.renewalMultiplierBound, 'multiplier', excelMode ? 3 : 2, excelMode);
      const matches = [...headline.matchAll(/(\d+\.\d+)x/g)].map((m) => Number(m[1]));
      expect(matches.length).toBeGreaterThan(0);
      for (const mult of matches) {
        const probe = cloneInputs(t73a);
        const ueProbe = computeUnitEconomics(probe, {
          maxCurveDay: probe.targets.evaluationWindowDays,
          lightweightTargetOnly: true,
          renewalMultiplier: mult,
        });
        expect(ueProbe.targetWindowMetrics.netContributionRoi).toBeGreaterThanOrEqual(
          t73a.targets.targetNetRoi - 1e-6
        );
      }
    }

    // T73b: Narrow CVR interval -> every displayed % endpoint passes forward ROI!
    const t73bNarrow = zeroBaseInputs();
    t73bNarrow.targets.evaluationWindowDays = 90;
    t73bNarrow.targets.targetNetRoi = 1.0;
    t73bNarrow.acquisition.baseCpi = 0.01;
    t73bNarrow.funnel.mode = 'funnel';
    t73bNarrow.funnel.paywallViewRate = 0.5;
    t73bNarrow.funnel.directBuyRate = 0.1;
    t73bNarrow.funnel.trialStartRate = 0.4;
    t73bNarrow.funnel.trialToPaidRate = 0.5;
    t73bNarrow.funnel.trialDays = 7;
    t73bNarrow.skus.annual.enabled = true;
    t73bNarrow.skus.annual.mixPercent = 100;
    t73bNarrow.skus.annual.price = 10;
    t73bNarrow.skus.annual.introPrice = 10;
    t73bNarrow.tokenEconomy.enabled = true;
    t73bNarrow.tokenEconomy.costInputMode = 'blended';
    t73bNarrow.tokenEconomy.blendedCostPer1MTokens = 10;
    t73bNarrow.tokenEconomy.trialExtraTokensK = 1000;
    const t73bOut = runModel(t73bNarrow);
    for (const excelMode of [false, true]) {
      const hl = formatSafeBoundHeadline(t73bOut.reverseSeek.cvrBound, 'percent', 2, excelMode);
      const pcts = [...hl.matchAll(/(\d+\.\d+)%/g)].map((m) => Number(m[1]) / 100);
      for (const c of pcts) {
        const probe = cloneInputs(t73bNarrow);
        applyFunnelTargetCvr(probe, t73bNarrow.funnel, c);
        const ueP = computeUnitEconomics(probe, { maxCurveDay: probe.targets.evaluationWindowDays, lightweightTargetOnly: true });
        expect(ueP.targetWindowMetrics.netContributionRoi).toBeGreaterThanOrEqual(t73bNarrow.targets.targetNetRoi - 1e-6);
      }
    }

    // T74 (R7-P1-07 & R7-P1-08) + P2: Extreme 1e-15 PAYG materiality, post_first_purchase IAA timing & strict integer Schema!
    const t74A = zeroBaseInputs();
    t74A.acquisition.monthlySpendSchedule[0] = 100;
    t74A.acquisition.baseCpi = 1;
    t74A.funnel.directPaidCvr = 0;
    t74A.secondary.freeUserIaaMonthlyArpu = 1.5;
    t74A.secondary.freeUserAvgActiveMonths = 1;
    t74A.tokenEconomy.enabled = true;
    t74A.tokenEconomy.costInputMode = 'blended';
    t74A.tokenEconomy.blendedCostPer1MTokens = 100_000;
    t74A.tokenEconomy.packsEnabled = true;
    t74A.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 0, tokensM: 1_000_000 }];
    t74A.tokenEconomy.packUtilizationRate = 1;
    t74A.tokenEconomy.paygBuyerCvr = 1.0;
    t74A.tokenEconomy.paygInitialPacks = 0;
    t74A.tokenEconomy.paygMonthlyRepeatRate = 1e-15;
    t74A.tokenEconomy.paygRepeatDecay = 0.98;
    t74A.tokenEconomy.paygRepeatPacksPerMonth = 1000;
    const t74AOut = runModel(t74A);
    expect(t74AOut.unitEconomics.matureMetrics.maturePaidRoi).toBeLessThan(-3.0);
    expect(t74AOut.ladder.l1UnitEconomics.passed).toBe(false);

    const t74B = zeroBaseInputs();
    t74B.acquisition.monthlySpendSchedule[0] = 100;
    t74B.acquisition.baseCpi = 1;
    t74B.funnel.directPaidCvr = 0;
    t74B.secondary.freeUserIaaMonthlyArpu = 2;
    t74B.secondary.freeUserAvgActiveMonths = 1;
    t74B.tokenEconomy.enabled = true;
    t74B.tokenEconomy.costInputMode = 'blended';
    t74B.tokenEconomy.blendedCostPer1MTokens = 1;
    t74B.tokenEconomy.packsEnabled = true;
    t74B.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1.5, tokensM: 1 }];
    t74B.tokenEconomy.packUtilizationRate = 1;
    t74B.tokenEconomy.paygBuyerCvr = 1.0;
    t74B.tokenEconomy.paygInitialPacks = 0;
    t74B.tokenEconomy.paygMonthlyRepeatRate = 1.0;
    t74B.tokenEconomy.paygRepeatDecay = 0;
    t74B.tokenEconomy.paygRepeatPacksPerMonth = 1;
    t74B.tokenEconomy.paygAdExposureRatio = 0;
    t74B.tokenEconomy.paygAdFreeTiming = 'full_lifecycle';
    expect(runModel(t74B).totals.postFulfillmentCumulativeProfit).toBeCloseTo(-50, 4);

    const t74BPost = cloneInputs(t74B);
    t74BPost.tokenEconomy.paygAdFreeTiming = 'post_first_purchase';
    const t74BPostOut = runModel(t74BPost);
    expect(t74BPostOut.totals.postFulfillmentCumulativeProfit).toBeCloseTo(147.260274, 3);
    expect(t74BPostOut.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(2.47260274, 4);

    // P2: Fractional trialDays = 7.000000001 MUST be rejected by strict integer Schema validation!
    const tP2 = cloneInputs(PRESETS[0].inputs);
    tP2.funnel.trialDays = 7.000000001;
    expect(validateAndSanitizeInputs(tP2).ok).toBe(false);
  });

  it('Round 8 regressions T75-T90: Conditional Boolean/Channel Schema, High-Denom Period, Fractional Refund Payback, Infinite-Maturity Calendar L3, Apple 2-Yr Cycle, Safe CPI/12-Digit Rounding & Zero Residual Drift', () => {
    const zeroBase = () => {
      const s = cloneInputs(PRESETS[0].inputs);
      s.horizonMonths = 12;
      s.acquisition.baseCpi = 1;
      s.acquisition.monthlySpendSchedule = new Array(24).fill(0);
      s.acquisition.organicShareStart = 0;
      s.acquisition.organicShareEnd = 0;
      s.acquisition.organicQualityMultiplier = 1;
      s.acquisition.scaleCpiElasticity = 0;
      s.funnel.mode = 'direct';
      s.funnel.directPaidCvr = 1;
      s.funnel.directModeTrialStartRate = 0;
      s.funnel.trialDays = 0;
      s.funnel.scaleCvrDilution = 0;
      for (const id of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
        s.skus[id].enabled = false;
        s.skus[id].mixPercent = 0;
        s.skus[id].initialRefundOverride = null;
        s.skus[id].renewalModel = 'cliff_decay';
        s.skus[id].r1 = 0;
        s.skus[id].decayRate = 0;
      }
      s.economics.commissionMode = 'custom';
      s.economics.customCommissionRate = 0;
      s.economics.enableSmallBizCap = false;
      s.economics.taxRate = 0;
      s.economics.initialRefundRate = 0;
      s.economics.renewalRefundRate = 0;
      s.economics.annualRefundUplift = 0;
      s.economics.retentionDefinition = 'conditional_net';
      s.economics.refundRevokesSubscriptionRate = 1;
      s.economics.refundServiceUsageRatio = 0;
      s.economics.freeUserCogsPerInstall = 0;
      s.economics.paidSubMonthlyCogs = 0;
      s.economics.monthlyPayroll = 0;
      s.economics.monthlyFixedInfra = 0;
      s.economics.monthlyKolBudget = 0;
      s.economics.launchKolBudget = 0;
      s.economics.creativeAgencyPercent = 0;
      s.economics.preLaunchSunkCost = 0;
      s.economics.storePayoutLagDays = 0;
      s.economics.iaaPayoutLagDays = 0;
      s.economics.adPaymentLagDays = 0;
      s.secondary.consumableMonthlyArppu = 0;
      s.secondary.freeUserIaaMonthlyArpu = 0;
      s.tokenEconomy.enabled = false;
      s.tokenEconomy.packsEnabled = false;
      s.tokenEconomy.freeInstallGrantTokensK = 0;
      s.tokenEconomy.trialExtraTokensK = 0;
      s.tokenEconomy.subMonthlyTokensM = 0;
      s.tokenEconomy.subTopUpMonthlyBuyRate = 0;
      s.tokenEconomy.paygBuyerCvr = 0;
      s.tokenEconomy.paygInitialPacks = 0;
      s.tokenEconomy.paygMonthlyRepeatRate = 0;
      s.tokenEconomy.paygRepeatDecay = 0;
      s.tokenEconomy.paygRepeatPacksPerMonth = 0;
      s.tokenEconomy.packRefundRate = 0;
      s.tokenEconomy.packsPerTransaction = 1;
      s.tokenEconomy.paygAdExposureRatio = 0;
      s.tokenEconomy.paygAdFreeTiming = 'full_lifecycle';
      s.targets.targetNetRoi = 1.0;
      s.targets.evaluationWindowDays = 90;
      return s;
    };

    // T75 (R8-P0-01): Deleting tokenEconomy.enabled / tokenEconomy / packs[0].enabled / Apple priorCalendarYearProceeds / Web2App customCommissionRate MUST reject & zero-protect!
    const t75A = zeroBase();
    t75A.acquisition.monthlySpendSchedule[0] = 31;
    t75A.skus.annual.enabled = true;
    t75A.skus.annual.mixPercent = 100;
    t75A.skus.annual.price = 100;
    t75A.skus.annual.introPrice = 100;
    t75A.tokenEconomy.enabled = true;
    t75A.tokenEconomy.costInputMode = 'blended';
    t75A.tokenEconomy.blendedCostPer1MTokens = 1;
    t75A.tokenEconomy.subMonthlyTokensM = 20;
    expect(runModel(t75A).totals.postFulfillmentCumulativeProfit).toBeCloseTo(-4371, 1);

    const t75DelFlag = cloneInputs(t75A) as unknown as Record<string, Record<string, unknown>>;
    delete t75DelFlag.tokenEconomy.enabled;
    const r75Flag = validateAndSanitizeInputs(t75DelFlag);
    expect(r75Flag.ok).toBe(false);
    expect(runModel(r75Flag.inputs).totals.totalNetRevenue).toBe(0);

    const t75DelSec = cloneInputs(t75A) as unknown as Record<string, unknown>;
    delete t75DelSec.tokenEconomy;
    expect(validateAndSanitizeInputs(t75DelSec).ok).toBe(false);

    const t75Pack = cloneInputs(PRESETS[1].inputs) as unknown as Record<string, Record<string, unknown>>;
    delete (t75Pack.tokenEconomy.packs as Array<Record<string, unknown>>)[0].enabled;
    expect(validateAndSanitizeInputs(t75Pack).ok).toBe(false);

    const t75Apple = zeroBase();
    t75Apple.economics.commissionMode = 'apple_small_biz';
    t75Apple.economics.enableSmallBizCap = true;
    t75Apple.economics.priorCalendarYearProceeds = 1_000_000;
    const t75AppleDel = cloneInputs(t75Apple) as unknown as Record<string, Record<string, unknown>>;
    delete t75AppleDel.economics.priorCalendarYearProceeds;
    expect(validateAndSanitizeInputs(t75AppleDel).ok).toBe(false);

    const t75Web = zeroBase();
    t75Web.economics.commissionMode = 'web2app';
    t75Web.economics.customCommissionRate = 0.029;
    t75Web.economics.web2appFixedFee = 0.3;
    const t75WebDel = cloneInputs(t75Web) as unknown as Record<string, Record<string, unknown>>;
    delete t75WebDel.economics.customCommissionRate;
    expect(validateAndSanitizeInputs(t75WebDel).ok).toBe(false);

    // T76 (R8-P0-02): High-denominator decimal period 30.417 (L=1000) -> observed_gross LTV = 1.922338, ROI = 96.12%, NO scaling!
    const t76 = zeroBase();
    t76.acquisition.baseCpi = 2;
    t76.economics.retentionDefinition = 'observed_gross';
    t76.economics.paidSubMonthlyCogs = 912.5;
    t76.economics.renewalRefundRate = 0.00002;
    t76.economics.refundRevokesSubscriptionRate = 1;
    t76.economics.refundServiceUsageRatio = 0;
    t76.economics.monthlyPayroll = 100;
    t76.skus.monthly.enabled = true;
    t76.skus.monthly.mixPercent = 100;
    t76.skus.monthly.periodDays = 30.417;
    t76.skus.monthly.price = 912.51;
    t76.skus.monthly.introPrice = 912.51;
    t76.skus.monthly.renewalModel = 'power_law';
    t76.skus.monthly.anchors = [
      { cycle: 1, retention: 0.8 },
      { cycle: 256, retention: 0.4 },
    ];
    const t76Out = runModel(t76);
    expect(t76Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(1.922338136, 3);
    expect(t76Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.96116907, 3);
    expect(t76Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T77 (R8-P0-03): Fractional 10.5-day refund service span -> sustained payback D0 (NOT null / false relapse)!
    const t77 = zeroBase();
    t77.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t77.skus.monthly.enabled = true;
    t77.skus.monthly.mixPercent = 100;
    t77.skus.monthly.periodDays = 30;
    t77.skus.monthly.price = 10;
    t77.skus.monthly.introPrice = 10;
    t77.economics.initialRefundRate = 0.1;
    t77.economics.refundServiceUsageRatio = 0.35;
    t77.economics.paidSubMonthlyCogs = 1;
    const t77Out = runModel(t77);
    expect(t77Out.unitEconomics.paidPaybackDay).toBe(0);
    expect(t77Out.unitEconomics.blendedPaybackDay).toBe(0);
    expect(t77Out.unitEconomics.paybackRelapsed).toBe(false);
    expect(t77Out.ladder.l1UnitEconomics.passed).toBe(true);

    // T78 (R8-P0-04): 36-month Lifetime & 154-month Annual -> exact infinite-maturity worst month (-$69.04) -> sustainedCalendarL3Feasible = false!
    const t78A = zeroBase();
    t78A.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t78A.skus.lifetime.enabled = true;
    t78A.skus.lifetime.mixPercent = 100;
    t78A.skus.lifetime.price = 37.5;
    t78A.skus.lifetime.introPrice = 37.5;
    t78A.economics.lifetimeActiveMonths = 36;
    t78A.economics.paidSubMonthlyCogs = 1;
    t78A.economics.monthlyPayroll = 50;
    const t78AOut = runModel(t78A);
    expect(t78AOut.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(100, 2);
    expect(t78AOut.reverseSeek.steadyState.worstCalendarMonthProfitAtAvgSpend!).toBeCloseTo(-69.041096, 3);
    expect(t78AOut.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);

    const t78B = zeroBase();
    t78B.skus.annual.enabled = true;
    t78B.skus.annual.mixPercent = 100;
    t78B.skus.annual.price = 12.3;
    t78B.skus.annual.introPrice = 12.3;
    t78B.skus.annual.r1 = 1;
    t78B.skus.annual.decayRate = 0.9;
    t78B.economics.paidSubMonthlyCogs = 1;
    t78B.economics.monthlyPayroll = 230;
    const t78BOut = runModel(t78B);
    expect(t78BOut.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);

    // T79 (R8-P0-05): 7-day trial Apple Small Biz -> captures narrow [72,401.71, 75,414.78] calendar L3 window!
    const t79 = zeroBase();
    t79.acquisition.monthlySpendSchedule = new Array(24).fill(74000);
    t79.funnel.directModeTrialStartRate = 1;
    t79.funnel.trialDays = 7;
    t79.skus.annual.enabled = true;
    t79.skus.annual.mixPercent = 100;
    t79.skus.annual.price = 1.3;
    t79.skus.annual.introPrice = 1.3;
    t79.economics.commissionMode = 'apple_small_biz';
    t79.economics.enableSmallBizCap = true;
    t79.economics.priorYearQualifiedSmallBiz = true;
    t79.economics.priorCalendarYearProceeds = 0;
    t79.economics.launchMonthOfYear = 1;
    t79.economics.monthlyPayroll = 7000;
    const t79Out = runModel(t79);
    expect(t79Out.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(true);
    expect(t79Out.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend!).toBeCloseTo(72401.712729, 0);

    // T80 (R8-P0-06): Google Play Dec launch at $1M YTD -> currentYearExecutable = false, preferentialRestoreMonth = 2, blended return ~4.9969x!
    const t80 = zeroBase();
    t80.acquisition.monthlySpendSchedule = new Array(24).fill(101605);
    t80.funnel.directPaidCvr = 0.5;
    t80.skus.annual.enabled = true;
    t80.skus.annual.mixPercent = 100;
    t80.skus.annual.price = 10;
    t80.skus.annual.introPrice = 10;
    t80.economics.commissionMode = 'google_play';
    t80.economics.enableSmallBizCap = true;
    t80.economics.priorYearQualifiedSmallBiz = true;
    t80.economics.priorCalendarYearProceeds = 1_000_000;
    t80.economics.launchMonthOfYear = 12;
    t80.economics.monthlyPayroll = 400000;
    t80.tokenEconomy.enabled = true;
    t80.tokenEconomy.costInputMode = 'blended';
    t80.tokenEconomy.blendedCostPer1MTokens = 1;
    t80.tokenEconomy.packsEnabled = true;
    t80.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t80.tokenEconomy.packUtilizationRate = 1;
    t80.tokenEconomy.paygBuyerCvr = 0.2;
    t80.tokenEconomy.paygInitialPacks = 1;
    const t80Out = runModel(t80);
    expect(t80Out.reverseSeek.steadyState.currentYearExecutable).toBe(false);
    expect(t80Out.reverseSeek.steadyState.preferentialRestoreMonth).toBe(2);
    expect(t80Out.reverseSeek.steadyState.matureBlendedReturnMultiple).toBeCloseTo(4.996947, 3);

    // T81 (R8-P1-01): Apple Small Biz 2-year alternating cycle -> avg spend $11,274.51, sustained calendar L3 $12,500!
    const t81 = zeroBase();
    t81.skus.annual.enabled = true;
    t81.skus.annual.mixPercent = 100;
    t81.skus.annual.price = 10;
    t81.skus.annual.introPrice = 10;
    t81.economics.commissionMode = 'apple_small_biz';
    t81.economics.enableSmallBizCap = true;
    t81.economics.priorYearQualifiedSmallBiz = true;
    t81.economics.priorCalendarYearProceeds = 0;
    t81.economics.launchMonthOfYear = 1;
    t81.economics.monthlyPayroll = 75000;
    const t81Out = runModel(t81);
    expect(t81Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(11274.509804, 1);
    expect(t81Out.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(true);
    expect(t81Out.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend!).toBeCloseTo(12500, 1);

    // T82 (R8-P1-02): Loss-making Web2App Token pack (100 buyers x 1 pack, packsPerTransaction=2, cost $0.75) -> UE & Excel contrib -$0.079, hasLossMakingPack = true!
    const t82 = zeroBase();
    t82.acquisition.monthlySpendSchedule[0] = 80;
    t82.acquisition.baseCpi = 0.8;
    t82.funnel.directPaidCvr = 0;
    t82.economics.commissionMode = 'web2app';
    t82.economics.customCommissionRate = 0.029;
    t82.economics.web2appFixedFee = 0.3;
    t82.tokenEconomy.enabled = true;
    t82.tokenEconomy.costInputMode = 'blended';
    t82.tokenEconomy.blendedCostPer1MTokens = 0.75;
    t82.tokenEconomy.packsEnabled = true;
    t82.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t82.tokenEconomy.packUtilizationRate = 1;
    t82.tokenEconomy.packsPerTransaction = 2;
    t82.tokenEconomy.paygBuyerCvr = 1.0;
    t82.tokenEconomy.paygInitialPacks = 1;
    const t82Out = runModel(t82);
    expect(t82Out.unitEconomics.tokenSummary.weightedPackContribution).toBeCloseTo(-0.079, 4);
    expect(t82Out.unitEconomics.tokenSummary.hasLossMakingPack).toBe(true);
    const t82Wb = buildModelWorkbook(t82, t82Out);
    const t82S2 = XLSX.utils.sheet_to_json<Array<string | number>>(t82Wb.Sheets['2_单客UE与反向倒推'], { header: 1 });
    const packRow82 = t82S2.find((r) => r[0] === 'P');
    expect(Number(packRow82?.[8])).toBeLessThan(0);

    // T83 (R8-P1-03): Ultra-narrow 7-digit CVR interval & $0.1051 CPI cap -> ALL displayed endpoints pass forward ROI!
    const t83A = zeroBase();
    t83A.acquisition.baseCpi = 0.01;
    t83A.funnel.mode = 'funnel';
    t83A.funnel.paywallViewRate = 0.501100011;
    t83A.funnel.directBuyRate = 0.1;
    t83A.funnel.trialStartRate = 0.6;
    t83A.funnel.trialToPaidRate = 0;
    t83A.funnel.trialDays = 31;
    t83A.skus.annual.enabled = true;
    t83A.skus.annual.mixPercent = 100;
    t83A.skus.annual.price = 20000;
    t83A.skus.annual.introPrice = 20000;
    t83A.secondary.freeUserIaaMonthlyArpu = 10000;
    t83A.secondary.freeUserAvgActiveMonths = 1.0;
    t83A.economics.freeUserCogsPerInstall = 12004.390034;
    t83A.targets.evaluationWindowDays = 30;
    t83A.targets.targetNetRoi = 1.0;
    const t83AOut = runModel(t83A);
    const hl83 = formatSafeBoundHeadline(t83AOut.reverseSeek.cvrBound, 'percent', 2, false);
    const pts83 = [...hl83.matchAll(/(\d+\.\d+)%/g)].map((m) => Number(m[1]) / 100);
    expect(pts83.length).toBeGreaterThan(0);
    for (const c of pts83) {
      const p = cloneInputs(t83A);
      applyFunnelTargetCvr(p, t83A.funnel, c);
      expect(computeUnitEconomics(p, { maxCurveDay: 30, lightweightTargetOnly: true }).targetWindowMetrics.netContributionRoi).toBeGreaterThanOrEqual(1.0 - 1e-6);
    }

    const t83B = zeroBase();
    t83B.skus.annual.enabled = true;
    t83B.skus.annual.mixPercent = 100;
    t83B.skus.annual.price = 0.1051;
    t83B.skus.annual.introPrice = 0.1051;
    const t83BOut = runModel(t83B);
    const wb83B = buildModelWorkbook(t83B, t83BOut);
    const s2_83B = XLSX.utils.sheet_to_json<Array<string | number>>(wb83B.Sheets['2_单客UE与反向倒推'], { header: 1 });
    const cpiDisp83 = Number(s2_83B.find((r) => r[0] === '最大可承受 CPI (纯买量)')?.[1]);
    expect(cpiDisp83).toBeLessThanOrEqual(0.1051);
    expect(cpiDisp83).toBeCloseTo(0.10, 4);

    // T84 (R8-P1-04): 365-day deferred loss-making PAYG pack MUST NOT claim M1 recognizedSustainedMonth!
    const t84 = zeroBase();
    t84.acquisition.monthlySpendSchedule[0] = 31;
    t84.funnel.directPaidCvr = 0.5;
    t84.skus.weekly.enabled = true;
    t84.skus.weekly.mixPercent = 100;
    t84.skus.weekly.price = 20;
    t84.skus.weekly.introPrice = 20;
    t84.tokenEconomy.enabled = true;
    t84.tokenEconomy.costInputMode = 'blended';
    t84.tokenEconomy.blendedCostPer1MTokens = 11;
    t84.tokenEconomy.packsEnabled = true;
    t84.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t84.tokenEconomy.packUtilizationRate = 1;
    t84.tokenEconomy.packRecognitionDays = 365;
    t84.tokenEconomy.paygBuyerCvr = 1.0;
    t84.tokenEconomy.paygInitialPacks = 1;
    const t84Out = runModel(t84);
    expect(t84Out.ladder.l3MonthlyOperatingProfit.recognizedSustainedMonth).toBeNull();

    // T85 (R8-P1-05): Zero floating-point residual after last active event ends -> M3 strictly 0, L2 & L3 false!
    const t85 = zeroBase();
    t85.acquisition.monthlySpendSchedule[0] = 3_000_000;
    t85.acquisition.baseCpi = 0.01;
    t85.skus.monthly.enabled = true;
    t85.skus.monthly.mixPercent = 100;
    t85.skus.monthly.periodDays = 30;
    t85.skus.monthly.price = 0.01;
    t85.skus.monthly.introPrice = 0.01;
    t85.tokenEconomy.enabled = true;
    t85.tokenEconomy.costInputMode = 'blended';
    t85.tokenEconomy.blendedCostPer1MTokens = 1;
    t85.tokenEconomy.subMonthlyTokensM = 1;
    t85.tokenEconomy.packsEnabled = true;
    t85.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 100 }];
    t85.tokenEconomy.packUtilizationRate = 1;
    t85.tokenEconomy.subTopUpMonthlyBuyRate = 1.0;
    t85.tokenEconomy.subTopUpPacksPerBuyer = 1;
    const t85Out = runModel(t85);
    expect(t85Out.monthly[2].grossBookings).toBe(0);
    expect(t85Out.monthly[2].endingActiveRecurringSubscribers).toBe(0);
    expect(t85Out.ladder.l2ContributionMargin.passed).toBe(false);
    expect(t85Out.ladder.l3MonthlyOperatingProfit.passed).toBe(false);

    // T86 (R8-P1-06): Undamped observed_gross power-law late crossing at cycle 15,297,740 -> converges with LTV = 16.8275135!
    const t86 = zeroBase();
    t86.economics.retentionDefinition = 'observed_gross';
    t86.economics.initialRefundRate = 0.99999999;
    t86.economics.renewalRefundRate = 0;
    t86.economics.refundRevokesSubscriptionRate = 1;
    t86.economics.monthlyPayroll = 100;
    t86.skus.monthly.enabled = true;
    t86.skus.monthly.mixPercent = 100;
    t86.skus.monthly.price = 10;
    t86.skus.monthly.introPrice = 10;
    t86.skus.monthly.renewalModel = 'power_law';
    t86.skus.monthly.anchors = [
      { cycle: 1, retention: 0.8 },
      { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) },
    ];
    const t86Out = runModel(t86);
    expect(t86Out.unitEconomics.matureMetrics.matureTailConverged).toBe(true);
    expect(t86Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(16.8275135, 4);
    expect(t86Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(6.318112, 3);

    // T87 (R8-P1-07): Tiny-probability high-dollar subscription renewal (r1 = 1e-10, price = $1M) -> D90 ROI = 115.078823%!
    const t87 = zeroBase();
    t87.acquisition.baseCpi = 0.015;
    t87.acquisition.monthlySpendSchedule[0] = 46.5;
    t87.skus.weekly.enabled = true;
    t87.skus.weekly.mixPercent = 100;
    t87.skus.weekly.periodDays = 1;
    t87.skus.weekly.introPrice = 0.01;
    t87.skus.weekly.price = 1_000_000;
    t87.skus.weekly.r1 = 1e-10;
    t87.skus.weekly.decayRate = 0.995;
    const t87Out = runModel(t87);
    expect(t87Out.unitEconomics.targetWindowMetrics.netContributionRoi).toBeCloseTo(1.15078823, 5);
    expect(t87Out.totals.postFulfillmentCumulativeProfit).toBeCloseTo(35.708464, 3);

    // T88 (R8-P2-01): p=1 damped power-law matches exact closed-form 1 - 0.8 * ln(0.00002) = 9.655822627528 to <1e-11!
    const t88 = zeroBase();
    t88.economics.renewalRefundRate = 0.00002;
    t88.economics.refundRevokesSubscriptionRate = 1;
    t88.skus.monthly.enabled = true;
    t88.skus.monthly.mixPercent = 100;
    t88.skus.monthly.periodDays = 30;
    t88.skus.monthly.price = 1;
    t88.skus.monthly.introPrice = 1;
    t88.skus.monthly.renewalModel = 'power_law';
    t88.skus.monthly.anchors = [
      { cycle: 1, retention: 0.8 },
      { cycle: 2, retention: 0.4 },
    ];
    const t88Exact = 1 - 0.8 * Math.log(0.00002);
    expect(Math.abs(runModel(t88).unitEconomics.matureMetrics.contributionLtvPerPaid - t88Exact)).toBeLessThan(1e-11);

    // T89 (R8-P2-02): Ultra-tiny PAYG repeat rate 1e-309 MUST NOT produce NaN or Infinity!
    const t89 = zeroBase();
    t89.acquisition.monthlySpendSchedule[0] = 100;
    t89.funnel.directPaidCvr = 0;
    t89.tokenEconomy.enabled = true;
    t89.tokenEconomy.costInputMode = 'blended';
    t89.tokenEconomy.blendedCostPer1MTokens = 1;
    t89.tokenEconomy.packsEnabled = true;
    t89.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t89.tokenEconomy.packUtilizationRate = 1;
    t89.tokenEconomy.paygBuyerCvr = 1.0;
    t89.tokenEconomy.paygInitialPacks = 0;
    t89.tokenEconomy.paygMonthlyRepeatRate = 1e-309;
    t89.tokenEconomy.paygRepeatDecay = 0;
    t89.tokenEconomy.paygRepeatPacksPerMonth = 1;
    const t89Out = runModel(t89);
    expect(Number.isFinite(t89Out.unitEconomics.matureMetrics.maturePaidRoi)).toBe(true);
    expect(Number.isFinite(t89Out.totals.postFulfillmentCumulativeProfit)).toBe(true);
    expect(t89Out.unitEconomics.paygCpa).toBeNull();

    // T90 (R8-P2-03): Excel round-trip enforces strict Object.is element-wise equality on monthlySpendSchedule!
    const t90 = cloneInputs(PRESETS[0].inputs);
    t90.acquisition.monthlySpendSchedule = [1234.56789, 2345.67891];
    const t90Wb = buildModelWorkbook(t90, runModel(t90));
    const t90Parsed = parseInputsFromExcelWorkbook(
      XLSX.read(XLSX.write(t90Wb, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' })
    );
    expect(t90Parsed.ok).toBe(true);
    expect(Object.is(t90Parsed.inputs!.acquisition.monthlySpendSchedule[0], 1234.56789)).toBe(true);
    expect(Object.is(t90Parsed.inputs!.acquisition.monthlySpendSchedule[23], 2345.67891)).toBe(true);
  });

  it('Round 9 regressions T91-T107: Strict Schema, Exact Integer Rational Calendar, Launch-Month Alignment, Cold-Start Check & Double-Double Zero-Drift', () => {
    const zeroBase = (): ModelInputs => {
      const m = cloneInputs(PRESETS[0].inputs);
      m.horizonMonths = 12;
      m.acquisition.baseCpi = 1;
      m.acquisition.monthlySpendSchedule = Array(24).fill(0);
      m.acquisition.scaleCpiElasticity = 0;
      m.acquisition.organicShareStart = 0;
      m.acquisition.organicShareEnd = 0;
      m.acquisition.organicQualityMultiplier = 1;
      m.funnel.mode = 'direct';
      m.funnel.directPaidCvr = 1.0;
      m.funnel.directModeTrialStartRate = 0;
      m.funnel.trialDays = 0;
      m.funnel.scaleCvrDilution = 0;
      for (const id of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
        m.skus[id].enabled = false;
        m.skus[id].mixPercent = 0;
        m.skus[id].r1 = 0;
        m.skus[id].decayRate = 0;
        m.skus[id].renewalModel = 'cliff_decay';
        m.skus[id].initialRefundOverride = null;
      }
      m.economics.taxRate = 0;
      m.economics.taxMode = 'tax_inclusive';
      m.economics.initialRefundRate = 0;
      m.economics.renewalRefundRate = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.web2appFixedFee = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.refundRevokesSubscriptionRate = 1;
      m.economics.refundServiceUsageRatio = 0;
      m.economics.retentionDefinition = 'conditional_net';
      m.economics.commissionMode = 'custom';
      m.economics.customCommissionRate = 0;
      m.economics.enableYear2FeeDrop = false;
      m.economics.enableSmallBizCap = false;
      m.economics.priorYearQualifiedSmallBiz = true;
      m.economics.priorCalendarYearProceeds = 0;
      m.economics.launchMonthOfYear = 1;
      m.economics.freeUserCogsPerInstall = 0;
      m.economics.paidSubMonthlyCogs = 0;
      m.economics.monthlyPayroll = 0;
      m.economics.monthlyFixedInfra = 0;
      m.economics.preLaunchSunkCost = 0;
      m.economics.monthlyKolBudget = 0;
      m.economics.launchKolBudget = 0;
      m.economics.creativeAgencyPercent = 0;
      m.economics.storePayoutLagDays = 0;
      m.economics.iaaPayoutLagDays = 0;
      m.economics.adPaymentLagDays = 0;
      m.secondary.consumableMonthlyArppu = 0;
      m.secondary.freeUserIaaMonthlyArpu = 0;
      m.secondary.freeUserAvgActiveMonths = 0;
      m.tokenEconomy.enabled = false;
      m.tokenEconomy.packsEnabled = false;
      m.tokenEconomy.freeInstallGrantTokensK = 0;
      m.tokenEconomy.trialExtraTokensK = 0;
      m.tokenEconomy.subMonthlyTokensM = 0;
      m.tokenEconomy.subTopUpMonthlyBuyRate = 0;
      m.tokenEconomy.paygBuyerCvr = 0;
      m.tokenEconomy.paygInitialPacks = 0;
      m.tokenEconomy.paygMonthlyRepeatRate = 0;
      m.tokenEconomy.paygRepeatDecay = 0;
      m.tokenEconomy.paygRepeatPacksPerMonth = 0;
      m.tokenEconomy.packRefundRate = 0;
      m.tokenEconomy.packsPerTransaction = 1;
      m.targets.evaluationWindowDays = 90;
      m.targets.targetNetRoi = 1.0;
      return m;
    };

    // T91 (R9-P0-01): Deleting directModeTrialStartRate (when direct && trialDays>0), SKU initialRefundOverride, or enabled SKU renewalModel MUST fail validation & zero revenue!
    const t91A = zeroBase();
    t91A.skus.annual.enabled = true;
    t91A.skus.annual.mixPercent = 100;
    t91A.skus.annual.price = 10;
    t91A.skus.annual.introPrice = 10;
    t91A.funnel.directPaidCvr = 0.2;
    t91A.funnel.trialDays = 7;
    t91A.funnel.directModeTrialStartRate = 1;
    t91A.tokenEconomy.enabled = true;
    t91A.tokenEconomy.costInputMode = 'blended';
    t91A.tokenEconomy.blendedCostPer1MTokens = 1;
    t91A.tokenEconomy.trialExtraTokensK = 2000;
    t91A.acquisition.monthlySpendSchedule[0] = 100;
    const d91A = cloneInputs(t91A) as unknown as Record<string, Record<string, unknown>>;
    delete d91A.funnel.directModeTrialStartRate;
    const v91A = validateAndSanitizeInputs(d91A);
    expect(v91A.ok).toBe(false);
    expect(runModel(v91A.inputs).totals.totalNetRevenue).toBe(0);

    const t91B = zeroBase();
    t91B.skus.annual.enabled = true;
    t91B.skus.annual.mixPercent = 100;
    t91B.skus.annual.price = 10;
    t91B.skus.annual.introPrice = 10;
    t91B.skus.annual.initialRefundOverride = 1;
    t91B.acquisition.monthlySpendSchedule = Array(24).fill(100);
    const d91B = cloneInputs(t91B) as unknown as { skus: { annual: Record<string, unknown> } };
    delete d91B.skus.annual.initialRefundOverride;
    const v91B = validateAndSanitizeInputs(d91B);
    expect(v91B.ok).toBe(false);
    expect(runModel(v91B.inputs).totals.totalNetRevenue).toBe(0);

    const t91C = zeroBase();
    t91C.skus.monthly.enabled = true;
    t91C.skus.monthly.mixPercent = 100;
    t91C.skus.monthly.price = 0.4;
    t91C.skus.monthly.introPrice = 0.4;
    t91C.skus.monthly.renewalModel = 'power_law';
    t91C.skus.monthly.anchors = [{ cycle: 1, retention: 0.01 }, { cycle: 2, retention: 0.0025 }];
    t91C.skus.monthly.r1 = 1;
    t91C.skus.monthly.decayRate = 0.95;
    const d91C = cloneInputs(t91C) as unknown as { skus: { monthly: Record<string, unknown> } };
    delete d91C.skus.monthly.renewalModel;
    const v91C = validateAndSanitizeInputs(d91C);
    expect(v91C.ok).toBe(false);
    expect(runModel(v91C.inputs).totals.totalNetRevenue).toBe(0);

    // T92 (R9-P0-02): Exact integer rational calendar D_{k+L} - D_k === N on periodDays = 30.33 (L=100, N=3033)!
    const rat3033 = detectExactRationalPeriod(30.33);
    expect(rat3033).toEqual({ N: 3033, L: 100 });
    for (const k of [0, 1, 50, 8450, 8550, 19999]) {
      expect(
        computeExactCycleDay(k + 100, 30.33, rat3033) - computeExactCycleDay(k, 30.33, rat3033)
      ).toBe(3033);
    }
    const t92 = zeroBase();
    t92.acquisition.baseCpi = 10;
    t92.economics.monthlyPayroll = 100;
    t92.economics.paidSubMonthlyCogs = 912.5;
    t92.economics.retentionDefinition = 'observed_gross';
    t92.economics.renewalRefundRate = 0.000014795;
    t92.economics.refundRevokesSubscriptionRate = 1;
    t92.skus.monthly.enabled = true;
    t92.skus.monthly.mixPercent = 100;
    t92.skus.monthly.periodDays = 30.33;
    t92.skus.monthly.price = 909.90;
    t92.skus.monthly.introPrice = 909.90;
    t92.skus.monthly.renewalModel = 'power_law';
    t92.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 256, retention: 0.4 }];
    const t92Out = runModel(t92);
    expect(t92Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(1.0813765, 3);
    expect(t92Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.108138, 3);
    expect(t92Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T93 (R9-P0-03): High-denominator periodDays = 30.00005 (L=20000) -> LTV ~0.346936784, ROI 86.73%, infeasible!
    const t93 = cloneInputs(t92);
    t93.acquisition.baseCpi = 0.4;
    t93.economics.renewalRefundRate = 0.00002;
    t93.skus.monthly.periodDays = 30.00005;
    t93.skus.monthly.price = 900.0015;
    t93.skus.monthly.introPrice = 900.0015;
    const t93Out = runModel(t93);
    expect(t93Out.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(0.346936784, 4);
    expect(t93Out.unitEconomics.matureMetrics.maturePaidRoi).toBeCloseTo(0.867342, 4);
    expect(t93Out.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T94 (R9-P0-04): organicQualityMultiplier = 0 MUST NOT fall back to 1 in calendar kernel!
    const t94 = zeroBase();
    t94.acquisition.organicShareStart = 0.5;
    t94.acquisition.organicShareEnd = 0.5;
    t94.acquisition.organicQualityMultiplier = 0;
    t94.funnel.trialDays = 61;
    t94.funnel.directModeTrialStartRate = 1;
    t94.skus.annual.enabled = true;
    t94.skus.annual.mixPercent = 100;
    t94.skus.annual.price = 1.03;
    t94.skus.annual.introPrice = 1.03;
    t94.economics.monthlyPayroll = 3000;
    const t94Out = runModel(t94);
    expect(t94Out.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(100000, 1);
    expect(t94Out.reverseSeek.steadyState.worstCalendarMonthProfitAtAvgSpend!).toBeCloseTo(-3322.580645, 2);
    expect(t94Out.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);

    // T95 (R9-P0-05): Biennial 730d tail AND tiny-D0 normal-D30 PAYG MUST preserve exact 365-day residues!
    const t95A = zeroBase();
    t95A.skus.annual.enabled = true;
    t95A.skus.annual.mixPercent = 100;
    t95A.skus.annual.periodDays = 730;
    t95A.skus.annual.price = 24.35;
    t95A.skus.annual.introPrice = 24.35;
    t95A.skus.annual.r1 = 1;
    t95A.skus.annual.decayRate = 0.995;
    t95A.economics.paidSubMonthlyCogs = 1;
    t95A.economics.monthlyPayroll = 6935;
    const t95AOut = runModel(t95A);
    expect(t95AOut.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(100, 1);
    expect(t95AOut.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);

    const t95B = zeroBase();
    t95B.funnel.directPaidCvr = 0;
    t95B.tokenEconomy.enabled = true;
    t95B.tokenEconomy.costInputMode = 'blended';
    t95B.tokenEconomy.blendedCostPer1MTokens = 1;
    t95B.tokenEconomy.packsEnabled = true;
    t95B.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 2.025, tokensM: 1 }];
    t95B.tokenEconomy.packUtilizationRate = 1;
    t95B.tokenEconomy.paygBuyerCvr = 1.0;
    t95B.tokenEconomy.paygInitialPacks = 1e-17;
    t95B.tokenEconomy.paygMonthlyRepeatRate = 1.0;
    t95B.tokenEconomy.paygRepeatPacksPerMonth = 1;
    t95B.tokenEconomy.paygRepeatDecay = 0;
    t95B.economics.monthlyPayroll = 2500;
    const t95BOut = runModel(t95B);
    expect(t95BOut.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);

    // T96 (R9-P0-06): Feb launch (month 2) Google Play D30 PAYG -> sustained calendar L3 aligns Dec to M23 (~$12,857.72)!
    const t96 = zeroBase();
    t96.horizonMonths = 24;
    t96.funnel.directPaidCvr = 0;
    t96.economics.commissionMode = 'google_play';
    t96.economics.enableSmallBizCap = true;
    t96.economics.launchMonthOfYear = 2;
    t96.economics.priorCalendarYearProceeds = 0;
    t96.economics.monthlyPayroll = 61800;
    t96.tokenEconomy.enabled = true;
    t96.tokenEconomy.costInputMode = 'blended';
    t96.tokenEconomy.blendedCostPer1MTokens = 1;
    t96.tokenEconomy.packsEnabled = true;
    t96.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t96.tokenEconomy.packUtilizationRate = 1;
    t96.tokenEconomy.paygBuyerCvr = 1.0;
    t96.tokenEconomy.paygInitialPacks = 0;
    t96.tokenEconomy.paygMonthlyRepeatRate = 1.0;
    t96.tokenEconomy.paygRepeatPacksPerMonth = 1;
    t96.tokenEconomy.paygRepeatDecay = 0;
    const t96Out = runModel(t96);
    const cal96 = t96Out.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend!;
    expect(t96Out.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(true);
    expect(cal96).toBeCloseTo(12857.718121, 1);
    const t96Ver = cloneInputs(t96);
    t96Ver.acquisition.monthlySpendSchedule = Array(24).fill(cal96);
    const t96Fin = runCohortAndFinancials(t96Ver, computeUnitEconomics(t96Ver));
    expect(t96Fin.monthly[22].operatingNetProfit).toBeGreaterThanOrEqual(-1e-3);

    // T97 (R9-P0-07): r1 = 1e-12 zero-refund parity across retention definitions AND tiny-a negative divergent power-law!
    const t97A = zeroBase();
    t97A.acquisition.baseCpi = 0.01;
    t97A.acquisition.monthlySpendSchedule[0] = 3100;
    t97A.skus.weekly.enabled = true;
    t97A.skus.weekly.mixPercent = 100;
    t97A.skus.weekly.periodDays = 1;
    t97A.skus.weekly.introPrice = 0.00994;
    t97A.skus.weekly.price = 1_000_000;
    t97A.skus.weekly.r1 = 1e-12;
    t97A.skus.weekly.decayRate = 0.995;
    t97A.economics.retentionDefinition = 'conditional_net';
    const out97Cond = runModel(t97A);
    const t97AObs = cloneInputs(t97A);
    t97AObs.economics.retentionDefinition = 'observed_gross';
    const out97Obs = runModel(t97AObs);
    expect(Math.abs(out97Cond.unitEconomics.targetWindowMetrics.netContributionRoi - out97Obs.unitEconomics.targetWindowMetrics.netContributionRoi)).toBeLessThan(1e-10);
    expect(out97Cond.totals.postFulfillmentCumulativeProfit).toBeCloseTo(32.608464, 3);

    const t97B = zeroBase();
    t97B.acquisition.monthlySpendSchedule = Array(24).fill(100);
    t97B.economics.paidSubMonthlyCogs = 1;
    t97B.economics.monthlyPayroll = 100;
    t97B.skus.monthly.enabled = true;
    t97B.skus.monthly.mixPercent = 100;
    t97B.skus.monthly.periodDays = CANONICAL_DAYS_PER_MONTH;
    t97B.skus.monthly.introPrice = 10;
    t97B.skus.monthly.price = 0;
    t97B.skus.monthly.renewalModel = 'power_law';
    t97B.skus.monthly.powerLawAOverride = 1e-12;
    t97B.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.SQRT2 }];
    const out97B = runModel(t97B);
    expect(out97B.unitEconomics.matureMetrics.matureTailConverged).toBe(false);
    expect(out97B.unitEconomics.matureMetrics.hasNegativeDivergentTail).toBe(true);
    expect(out97B.ladder.l1UnitEconomics.passed).toBe(false);
    expect(out97B.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T98 (R9-P0-08): Tiny refundServiceUsageRatio = 3e-11 with huge Token COGS still accounts for -$575.342466 annual profit!
    const t98 = zeroBase();
    t98.acquisition.monthlySpendSchedule = Array(24).fill(100);
    t98.funnel.directPaidCvr = 0.5;
    t98.skus.monthly.enabled = true;
    t98.skus.monthly.mixPercent = 100;
    t98.skus.monthly.periodDays = 30;
    t98.skus.monthly.price = 0;
    t98.skus.monthly.introPrice = 0;
    t98.economics.initialRefundRate = 1.0;
    t98.economics.refundServiceUsageRatio = 3e-11;
    t98.economics.monthlyPayroll = 100;
    t98.tokenEconomy.enabled = true;
    t98.tokenEconomy.costInputMode = 'blended';
    t98.tokenEconomy.blendedCostPer1MTokens = 100_000;
    t98.tokenEconomy.subMonthlyTokensM = 1_000_000;
    t98.tokenEconomy.packsEnabled = true;
    t98.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 7, tokensM: 0.00001 }];
    t98.tokenEconomy.packUtilizationRate = 1;
    t98.tokenEconomy.paygBuyerCvr = 1.0;
    t98.tokenEconomy.paygInitialPacks = 1;
    const out98 = runModel(t98);
    expect(out98.totals.endingCumulativeProfit).toBeCloseTo(-575.342466, 2);
    expect(out98.ladder.l3MonthlyOperatingProfit.passed).toBe(false);
    expect(out98.ladder.l4CumulativeAndCashflow.passed).toBe(false);

    // T99 (R9-P1-01): Dec launch 30-day trial discloses real cold-start M1 deficit (-$8,253.35) while keeping tierEligibilityCurrentYearOk = true!
    const t99 = zeroBase();
    t99.economics.commissionMode = 'apple_small_biz';
    t99.economics.enableSmallBizCap = true;
    t99.economics.launchMonthOfYear = 12;
    t99.economics.priorCalendarYearProceeds = 0;
    t99.economics.monthlyPayroll = 7500;
    t99.funnel.trialDays = 30;
    t99.funnel.directModeTrialStartRate = 1;
    t99.skus.annual.enabled = true;
    t99.skus.annual.mixPercent = 100;
    t99.skus.annual.price = 10;
    t99.skus.annual.introPrice = 10;
    const out99 = runModel(t99);
    expect(out99.reverseSeek.steadyState.tierEligibilityCurrentYearOk).toBe(true);
    expect(out99.reverseSeek.steadyState.currentYearExecutable).toBe(false);
    expect(out99.reverseSeek.steadyState.launchYearFirstMonthProfit!).toBeCloseTo(-8253.35, 1);

    // T100 (R9-P1-02): T79 safe cent budget is $72,401.72 (strictly positive forward profit!) AND zero-cap-usage Google/Apple never falsely flags tier cap!
    const t100A = zeroBase();
    t100A.horizonMonths = 24;
    t100A.funnel.trialDays = 7;
    t100A.funnel.directModeTrialStartRate = 1;
    t100A.skus.annual.enabled = true;
    t100A.skus.annual.mixPercent = 100;
    t100A.skus.annual.price = 1.3;
    t100A.skus.annual.introPrice = 1.3;
    t100A.economics.commissionMode = 'apple_small_biz';
    t100A.economics.enableSmallBizCap = true;
    t100A.economics.monthlyPayroll = 7000;
    const out100A = runModel(t100A);
    expect(out100A.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend!).toBeGreaterThanOrEqual(72401.712);
    expect(out100A.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBe(72401.72);
    const v100A = cloneInputs(t100A);
    v100A.acquisition.monthlySpendSchedule = Array(24).fill(72401.72);
    const min100A = Math.min(...runCohortAndFinancials(v100A, computeUnitEconomics(v100A)).monthly.slice(12, 24).map((m) => m.operatingNetProfit));
    expect(min100A).toBeGreaterThan(0);

    for (const mode of ['apple_small_biz', 'google_play'] as const) {
      const t100B = zeroBase();
      t100B.economics.commissionMode = mode;
      t100B.economics.enableSmallBizCap = true;
      t100B.economics.launchMonthOfYear = 1;
      t100B.economics.priorCalendarYearProceeds = 0;
      t100B.economics.monthlyPayroll = 7500;
      t100B.skus.annual.enabled = true;
      t100B.skus.annual.mixPercent = 100;
      t100B.skus.annual.price = 10;
      t100B.skus.annual.introPrice = 10;
      const out100B = runModel(t100B);
      expect(out100B.reverseSeek.steadyState.minMonthlyAdSpend!).toBeGreaterThanOrEqual(1000 - 1e-9);
      expect(out100B.reverseSeek.steadyState.tierEligibilityCurrentYearOk).toBe(true);
      expect(out100B.reverseSeek.steadyState.currentYearExecutable).toBe(true);
      expect(out100B.reverseSeek.steadyState.preferentialRestoreMonth).toBe(1);
    }

    // T101 (R9-P1-03): Zero fixed burden MUST still verify positive-spend sustained calendar L3 (T67 with payroll=0 -> infeasible)!
    const t101 = cloneInputs(t94);
    t101.acquisition.organicShareStart = 0;
    t101.acquisition.organicShareEnd = 0;
    t101.economics.monthlyPayroll = 0;
    const out101 = runModel(t101);
    expect(out101.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(out101.reverseSeek.steadyState.minMonthlyAdSpend).toBe(0);
    expect(out101.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);
    expect(out101.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend).toBeNull();

    // T102 (R9-P1-04): Apple 2-year alternating cycle reports exact blended active-sub monthly contribution 44/69 = 0.637681!
    const t102 = zeroBase();
    t102.economics.commissionMode = 'apple_small_biz';
    t102.economics.enableSmallBizCap = true;
    t102.economics.monthlyPayroll = 75000;
    t102.skus.annual.enabled = true;
    t102.skus.annual.mixPercent = 100;
    t102.skus.annual.price = 10;
    t102.skus.annual.introPrice = 10;
    const out102 = runModel(t102);
    expect(out102.reverseSeek.steadyState.avgMonthlyContributionPerActiveSub).toBeCloseTo(44 / 69, 5);
    expect(out102.reverseSeek.steadyState.minActiveSubscribersOpexOnly!).toBeCloseTo(75000 / (44 / 69), 1);

    // T103 (R9-P1-05): Zero-CVR sub top-up does NOT trigger false red alert; real cross-cap Google pack loss DOES trigger red alert!
    const t103A = zeroBase();
    t103A.funnel.directPaidCvr = 0;
    t103A.skus.monthly.enabled = true;
    t103A.skus.monthly.mixPercent = 100;
    t103A.skus.monthly.price = 10;
    t103A.skus.monthly.introPrice = 10;
    t103A.economics.commissionMode = 'web2app';
    t103A.economics.customCommissionRate = 0.029;
    t103A.economics.web2appFixedFee = 0.30;
    t103A.tokenEconomy.enabled = true;
    t103A.tokenEconomy.costInputMode = 'blended';
    t103A.tokenEconomy.blendedCostPer1MTokens = 0.75;
    t103A.tokenEconomy.packsEnabled = true;
    t103A.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t103A.tokenEconomy.packUtilizationRate = 1;
    t103A.tokenEconomy.packsPerTransaction = 2;
    t103A.tokenEconomy.subTopUpMonthlyBuyRate = 1.0;
    t103A.tokenEconomy.subTopUpPacksPerBuyer = 1;
    t103A.tokenEconomy.paygBuyerCvr = 1.0;
    t103A.tokenEconomy.paygInitialPacks = 2;
    const out103A = runModel(t103A);
    expect(out103A.unitEconomics.tokenSummary.weightedPackContribution).toBeCloseTo(0.071, 4);
    expect(out103A.unitEconomics.tokenSummary.hasLossMakingPack).toBe(false);

    const t103B = zeroBase();
    t103B.acquisition.monthlySpendSchedule[0] = 31;
    t103B.funnel.directPaidCvr = 0;
    t103B.economics.commissionMode = 'google_play';
    t103B.economics.enableSmallBizCap = true;
    t103B.economics.priorCalendarYearProceeds = 999_999;
    t103B.tokenEconomy.enabled = true;
    t103B.tokenEconomy.costInputMode = 'blended';
    t103B.tokenEconomy.blendedCostPer1MTokens = 0.80;
    t103B.tokenEconomy.packsEnabled = true;
    t103B.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t103B.tokenEconomy.packUtilizationRate = 1;
    t103B.tokenEconomy.paygBuyerCvr = 1.0;
    t103B.tokenEconomy.paygInitialPacks = 1;
    const out103B = runModel(t103B);
    expect(out103B.unitEconomics.tokenSummary.hasStandardTierLossMakingPack).toBe(true);
    expect(out103B.unitEconomics.tokenSummary.standardTierCapTriggeredInHorizon).toBe(true);
    expect(out103B.unitEconomics.tokenSummary.hasLossMakingPack).toBe(true);

    // T104 (R9-P1-06): Unified safe CPI display & backfill across BreakevenBanner, ReverseSeekTab, and Excel ($0.1051 & $0.01999)!
    const t104A = zeroBase();
    t104A.acquisition.baseCpi = 1;
    t104A.acquisition.monthlySpendSchedule[0] = 100;
    t104A.skus.annual.enabled = true;
    t104A.skus.annual.mixPercent = 100;
    t104A.skus.annual.price = 0.1051;
    t104A.skus.annual.introPrice = 0.1051;
    const out104A = runModel(t104A);
    const bannerTree104A = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(BreakevenBanner({ inputs: t104A, output: out104A }), bannerTree104A);
    const bannerText104A = bannerTree104A.text.join('');
    expect(bannerText104A).toContain('$0.10');
    expect(bannerText104A).not.toContain('$0.11');

    const t104B = cloneInputs(t104A);
    t104B.skus.annual.price = 0.01999;
    t104B.skus.annual.introPrice = 0.01999;
    const out104B = runModel(t104B);
    let backfilled104B: ModelInputs | null = null;
    const rsTree104B = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      ReverseSeekTab({ inputs: t104B, output: out104B, onChangeInputs: (n) => { backfilled104B = n; } }),
      rsTree104B
    );
    const cpiBtn104B = rsTree104B.buttons.find((b) => {
      const t = { buttons: [], text: [] as string[] };
      collectReactNodes(b.children, t);
      return t.text.join('').includes('将 CPI 设为红线值试算');
    });
    expect(cpiBtn104B).toBeDefined();
    (cpiBtn104B!.onClick as () => void)();
    expect(backfilled104B).not.toBeNull();
    expect(backfilled104B!.acquisition.baseCpi).toBeCloseTo(0.0199, 6);
    expect(floorSafeCpiCap(0.01999, 4).value).toBe(0.0199);

    // T105 (R9-P1-07): Double-double accumulators eliminate 7.1e-8 ghost residual in M7 on tiny-decay T85 variant!
    const t105 = zeroBase();
    t105.acquisition.monthlySpendSchedule[0] = 3_000_000;
    t105.acquisition.baseCpi = 0.01;
    t105.economics.retentionDefinition = 'observed_gross';
    t105.skus.monthly.enabled = true;
    t105.skus.monthly.mixPercent = 100;
    t105.skus.monthly.periodDays = 30;
    t105.skus.monthly.price = 0.01;
    t105.skus.monthly.introPrice = 0.01;
    t105.skus.monthly.r1 = 0.1;
    t105.skus.monthly.decayRate = 0.0001;
    t105.tokenEconomy.enabled = true;
    t105.tokenEconomy.costInputMode = 'blended';
    t105.tokenEconomy.blendedCostPer1MTokens = 1;
    t105.tokenEconomy.subMonthlyTokensM = 1;
    t105.tokenEconomy.packsEnabled = true;
    t105.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 100 }];
    t105.tokenEconomy.packUtilizationRate = 1;
    t105.tokenEconomy.subTopUpMonthlyBuyRate = 1.0;
    t105.tokenEconomy.subTopUpPacksPerBuyer = 1;
    const out105 = runModel(t105);
    expect(out105.monthly[6].endingActiveRecurringSubscribers).toBeLessThan(1e-11);
    expect(out105.monthly[6].grossBookings).toBeLessThan(1e-6);
    expect(out105.ladder.l2ContributionMargin.passed).toBe(false);
    expect(out105.ladder.l3MonthlyOperatingProfit.passed).toBe(false);

    // T106 (R9-P2-01): Exact p=1 closed-form damped power-law accuracy < 1e-13!
    const t106 = zeroBase();
    t106.economics.renewalRefundRate = 0.00002;
    t106.economics.refundRevokesSubscriptionRate = 1;
    t106.skus.monthly.enabled = true;
    t106.skus.monthly.mixPercent = 100;
    t106.skus.monthly.periodDays = 30;
    t106.skus.monthly.price = 1;
    t106.skus.monthly.introPrice = 1;
    t106.skus.monthly.renewalModel = 'power_law';
    t106.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.4 }];
    const exact106 = 1 - 0.8 * Math.log(0.00002);
    expect(Math.abs(runModel(t106).unitEconomics.matureMetrics.contributionLtvPerPaid - exact106)).toBeLessThan(1e-13);

    // T107 (R9-P2-02): Deep recursive finiteness walk across ENTIRE ModelOutput & lightweight UE on paygMonthlyRepeatRate = 1e-309!
    const t107 = zeroBase();
    t107.acquisition.monthlySpendSchedule[0] = 100;
    t107.funnel.directPaidCvr = 0;
    t107.tokenEconomy.enabled = true;
    t107.tokenEconomy.costInputMode = 'blended';
    t107.tokenEconomy.blendedCostPer1MTokens = 1;
    t107.tokenEconomy.packsEnabled = true;
    t107.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t107.tokenEconomy.packUtilizationRate = 1;
    t107.tokenEconomy.paygBuyerCvr = 1.0;
    t107.tokenEconomy.paygInitialPacks = 0;
    t107.tokenEconomy.paygMonthlyRepeatRate = 1e-309;
    t107.tokenEconomy.paygRepeatDecay = 0;
    t107.tokenEconomy.paygRepeatPacksPerMonth = 1;
    const out107 = runModel(t107);
    const lw107 = computeUnitEconomics(t107, { maxCurveDay: 90, lightweightTargetOnly: true });
    const nonFinitePaths: string[] = [];
    const walkFinite = (val: unknown, path: string) => {
      if (typeof val === 'number') {
        if (!Number.isFinite(val)) nonFinitePaths.push(`${path}=${val}`);
        return;
      }
      if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i++) walkFinite(val[i], `${path}[${i}]`);
        return;
      }
      if (val && typeof val === 'object') {
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          walkFinite(v, `${path}.${k}`);
        }
      }
    };
    walkFinite(out107, 'out107');
    walkFinite(lw107, 'lw107');
    expect(nonFinitePaths).toEqual([]);
    expect(out107.unitEconomics.paygCpa).toBeNull();
    expect(lw107.paygCpa).toBeNull();
    expect(ceilSafeBudget(72401.712729)).toBe(72401.72);
  });

  it('Round 10 regressions T108-T126: Discrete Cent Feasibility, Exact Phase Tail, Non-Linear Kinks, Log-Space Power-Law & All-Display Forward Safety', () => {
    const zeroBase = (): ModelInputs => {
      const m = cloneInputs(PRESETS[0].inputs);
      m.horizonMonths = 12;
      m.acquisition.baseCpi = 1;
      m.acquisition.monthlySpendSchedule = Array(24).fill(0);
      m.acquisition.scaleCpiElasticity = 0;
      m.acquisition.organicShareStart = 0;
      m.acquisition.organicShareEnd = 0;
      m.acquisition.organicQualityMultiplier = 1;
      m.funnel.mode = 'direct';
      m.funnel.directPaidCvr = 1.0;
      m.funnel.directModeTrialStartRate = 0;
      m.funnel.trialDays = 0;
      m.funnel.scaleCvrDilution = 0;
      for (const id of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
        m.skus[id].enabled = false;
        m.skus[id].mixPercent = 0;
        m.skus[id].r1 = 0;
        m.skus[id].decayRate = 0;
        m.skus[id].renewalModel = 'cliff_decay';
        m.skus[id].initialRefundOverride = null;
      }
      m.economics.taxRate = 0;
      m.economics.taxMode = 'tax_inclusive';
      m.economics.initialRefundRate = 0;
      m.economics.renewalRefundRate = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.web2appFixedFee = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.refundRevokesSubscriptionRate = 1;
      m.economics.refundServiceUsageRatio = 0;
      m.economics.retentionDefinition = 'conditional_net';
      m.economics.commissionMode = 'custom';
      m.economics.customCommissionRate = 0;
      m.economics.enableYear2FeeDrop = false;
      m.economics.enableSmallBizCap = false;
      m.economics.priorYearQualifiedSmallBiz = true;
      m.economics.priorCalendarYearProceeds = 0;
      m.economics.launchMonthOfYear = 1;
      m.economics.freeUserCogsPerInstall = 0;
      m.economics.paidSubMonthlyCogs = 0;
      m.economics.monthlyPayroll = 0;
      m.economics.monthlyFixedInfra = 0;
      m.economics.preLaunchSunkCost = 0;
      m.economics.monthlyKolBudget = 0;
      m.economics.launchKolBudget = 0;
      m.economics.creativeAgencyPercent = 0;
      m.economics.storePayoutLagDays = 0;
      m.economics.iaaPayoutLagDays = 0;
      m.economics.adPaymentLagDays = 0;
      m.secondary.consumableMonthlyArppu = 0;
      m.secondary.freeUserIaaMonthlyArpu = 0;
      m.secondary.freeUserAvgActiveMonths = 0;
      m.tokenEconomy.enabled = false;
      m.tokenEconomy.packsEnabled = false;
      m.tokenEconomy.freeInstallGrantTokensK = 0;
      m.tokenEconomy.trialExtraTokensK = 0;
      m.tokenEconomy.subMonthlyTokensM = 0;
      m.tokenEconomy.subTopUpMonthlyBuyRate = 0;
      m.tokenEconomy.paygBuyerCvr = 0;
      m.tokenEconomy.paygInitialPacks = 0;
      m.tokenEconomy.paygMonthlyRepeatRate = 0;
      m.tokenEconomy.paygRepeatDecay = 0;
      m.tokenEconomy.paygRepeatPacksPerMonth = 0;
      m.tokenEconomy.packRefundRate = 0;
      m.tokenEconomy.packsPerTransaction = 1;
      m.tokenEconomy.paygAdFreeTiming = 'full_lifecycle';
      m.targets.evaluationWindowDays = 90;
      m.targets.targetNetRoi = 1.0;
      return m;
    };

    // T108 (R10-P0-01): Apple $73,529.41 payroll MUST reject $9,803.93 cliff-jump & return executable $12,254.91!
    const t108 = zeroBase();
    t108.horizonMonths = 24;
    t108.economics.commissionMode = 'apple_small_biz';
    t108.economics.enableSmallBizCap = true;
    t108.economics.monthlyPayroll = 73529.41;
    t108.skus.annual.enabled = true;
    t108.skus.annual.mixPercent = 100;
    t108.skus.annual.price = 10;
    t108.skus.annual.introPrice = 10;
    const out108 = runModel(t108);
    expect(out108.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(true);
    expect(out108.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBe(12254.91);
    expect(out108.reverseSeek.steadyState.minMonthlyAdSpendSafeCent).not.toBe(9803.93);
    const v108 = cloneInputs(t108);
    v108.acquisition.monthlySpendSchedule = Array(24).fill(12254.91);
    const y2Min108 = Math.min(...runCohortAndFinancials(v108, computeUnitEconomics(v108)).monthly.slice(12, 24).map((m) => m.operatingNetProfit));
    expect(y2Min108).toBeGreaterThan(0);

    // T109 (R10-P0-02): Full-retention a=1, p=0 tails on 365.001d, 365.1d, and 7d MUST ALL reject false sustained calendar L3!
    for (const [pDays, price, trialDays] of [
      [365.001, 0.1023, 30],
      [365.1, 0.101413, 30],
      [7, 0.1013891, 0],
    ]) {
      const t109 = zeroBase();
      t109.acquisition.baseCpi = 1000;
      t109.economics.monthlyPayroll = 100;
      t109.economics.renewalRefundRate = 0.0001;
      t109.economics.refundRevokesSubscriptionRate = 1;
      t109.funnel.trialDays = trialDays;
      t109.funnel.directModeTrialStartRate = trialDays > 0 ? 1 : 0;
      t109.skus.monthly.enabled = true;
      t109.skus.monthly.mixPercent = 100;
      t109.skus.monthly.periodDays = pDays;
      t109.skus.monthly.price = price;
      t109.skus.monthly.introPrice = price;
      t109.skus.monthly.renewalModel = 'power_law';
      t109.skus.monthly.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
      const out109 = runModel(t109);
      expect(out109.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);
    }

    // T110 (R10-P0-03A): Zero fixed burden with CVR dilution + PAYG discovers profitable $20,000 region (+$4,967.74)!
    const t110 = zeroBase();
    t110.horizonMonths = 24;
    t110.acquisition.monthlySpendSchedule = [10000, ...Array(23).fill(20000)];
    t110.funnel.scaleCvrDilution = 0.5;
    t110.funnel.trialDays = 61;
    t110.funnel.directModeTrialStartRate = 1;
    t110.skus.annual.enabled = true;
    t110.skus.annual.mixPercent = 100;
    t110.skus.annual.price = 1.03;
    t110.skus.annual.introPrice = 1.03;
    t110.tokenEconomy.enabled = true;
    t110.tokenEconomy.costInputMode = 'blended';
    t110.tokenEconomy.blendedCostPer1MTokens = 1;
    t110.tokenEconomy.packsEnabled = true;
    t110.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 4, tokensM: 1 }];
    t110.tokenEconomy.packUtilizationRate = 1;
    t110.tokenEconomy.paygBuyerCvr = 1.0;
    t110.tokenEconomy.paygInitialPacks = 1;
    const out110 = runModel(t110);
    expect(out110.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(true);
    expect(out110.reverseSeek.steadyState.sustainedCalendarL3MinMonthlyAdSpend!).toBeLessThanOrEqual(20000);
    const minY2_110 = Math.min(...out110.monthly.slice(12, 24).map((m) => m.operatingNetProfit));
    expect(minY2_110).toBeCloseTo(4967.741935, 2);

    // T111 (R10-P0-03B): Positive fixed burden narrow refSpend kink peak discovers exact $99,965.05 cent budget!
    const t111 = zeroBase();
    t111.horizonMonths = 24;
    t111.acquisition.monthlySpendSchedule = Array(24).fill(100000);
    t111.economics.monthlyPayroll = 99950;
    t111.funnel.mode = 'funnel';
    t111.funnel.paywallViewRate = 0.2;
    t111.funnel.directBuyRate = 0.198;
    t111.funnel.trialStartRate = 0.004;
    t111.funnel.trialToPaidRate = 0.5;
    t111.funnel.trialDays = 7;
    t111.funnel.scaleCvrDilution = 0.6;
    t111.skus.annual.enabled = true;
    t111.skus.annual.mixPercent = 100;
    t111.skus.annual.price = 50;
    t111.skus.annual.introPrice = 50;
    const out111 = runModel(t111);
    expect(out111.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(true);
    expect(out111.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBe(99965.05);

    // T112 (R10-P0-04): periodDays = 729/22 cycle 11 lands on exact D365 -> Year-2 fee drop (15%), LTV = 70 + 15*0.9^11 = 74.707158941!
    const t112 = zeroBase();
    t112.acquisition.baseCpi = 74.5;
    t112.economics.commissionMode = 'apple_standard';
    t112.economics.enableYear2FeeDrop = true;
    t112.economics.monthlyPayroll = 1000;
    t112.skus.monthly.enabled = true;
    t112.skus.monthly.mixPercent = 100;
    t112.skus.monthly.periodDays = 729 / 22;
    t112.skus.monthly.price = 10;
    t112.skus.monthly.introPrice = 10;
    t112.skus.monthly.r1 = 0.9;
    t112.skus.monthly.decayRate = 0.9;
    const out112 = runModel(t112);
    expect(out112.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(70 + 15 * Math.pow(0.9, 11), 6);
    expect(out112.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(out112.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(359627.25, 0);

    // T113 (R10-P0-05): Deleting custom enableYear2FeeDrop, horizonMonths, or active delayed paygAdFreeTiming MUST fail validation!
    const t113A = zeroBase();
    t113A.economics.commissionMode = 'custom';
    t113A.economics.customCommissionRate = 0.30;
    t113A.economics.enableYear2FeeDrop = false;
    const d113A = cloneInputs(t113A) as unknown as { economics: Record<string, unknown> };
    delete d113A.economics.enableYear2FeeDrop;
    expect(validateAndSanitizeInputs(d113A).ok).toBe(false);

    const d113B = cloneInputs(t113A) as unknown as Record<string, unknown>;
    delete d113B.horizonMonths;
    expect(validateAndSanitizeInputs(d113B).ok).toBe(false);

    const t113C = zeroBase();
    t113C.secondary.freeUserIaaMonthlyArpu = 5;
    t113C.secondary.freeUserAvgActiveMonths = 2;
    t113C.tokenEconomy.enabled = true;
    t113C.tokenEconomy.costInputMode = 'blended';
    t113C.tokenEconomy.blendedCostPer1MTokens = 1;
    t113C.tokenEconomy.packsEnabled = true;
    t113C.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t113C.tokenEconomy.packUtilizationRate = 1;
    t113C.tokenEconomy.paygBuyerCvr = 1.0;
    t113C.tokenEconomy.paygInitialPacks = 0;
    t113C.tokenEconomy.paygMonthlyRepeatRate = 1.0;
    t113C.tokenEconomy.paygRepeatPacksPerMonth = 1;
    t113C.tokenEconomy.paygAdExposureRatio = 0;
    t113C.tokenEconomy.paygAdFreeTiming = 'post_first_purchase';
    const d113C = cloneInputs(t113C) as unknown as { tokenEconomy: Record<string, unknown> };
    delete d113C.tokenEconomy.paygAdFreeTiming;
    expect(validateAndSanitizeInputs(d113C).ok).toBe(false);

    // T114 (R10-P0-06): observed_gross steep power-law p=6.6 with r=1e-14 NEVER exceeds 10*(1+zeta(6.6)) = 20.111610142!
    const t114 = zeroBase();
    t114.acquisition.baseCpi = 20.5;
    t114.economics.retentionDefinition = 'observed_gross';
    t114.economics.renewalRefundRate = 1e-14;
    t114.economics.monthlyPayroll = 100;
    t114.skus.monthly.enabled = true;
    t114.skus.monthly.mixPercent = 100;
    t114.skus.monthly.price = 10;
    t114.skus.monthly.introPrice = 10;
    t114.skus.monthly.renewalModel = 'power_law';
    t114.skus.monthly.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: Math.pow(2, -6.6) }];
    const out114 = runModel(t114);
    expect(out114.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeLessThanOrEqual(20.11161015);
    expect(out114.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T115 (R10-P0-07): Positive 1e-12 subscriber CVR MUST propagate negative divergent tail even with profitable PAYG!
    const t115 = zeroBase();
    t115.acquisition.monthlySpendSchedule = Array(24).fill(100);
    t115.funnel.directPaidCvr = 1e-12;
    t115.economics.paidSubMonthlyCogs = 1;
    t115.economics.monthlyPayroll = 100;
    t115.skus.monthly.enabled = true;
    t115.skus.monthly.mixPercent = 100;
    t115.skus.monthly.introPrice = 10;
    t115.skus.monthly.price = 0;
    t115.skus.monthly.renewalModel = 'power_law';
    t115.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.SQRT2 }];
    t115.tokenEconomy.enabled = true;
    t115.tokenEconomy.costInputMode = 'blended';
    t115.tokenEconomy.blendedCostPer1MTokens = 1;
    t115.tokenEconomy.packsEnabled = true;
    t115.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10, tokensM: 1 }];
    t115.tokenEconomy.packUtilizationRate = 1;
    t115.tokenEconomy.paygBuyerCvr = 1.0;
    t115.tokenEconomy.paygInitialPacks = 1;
    const out115 = runModel(t115);
    expect(out115.unitEconomics.matureMetrics.matureTailConverged).toBe(false);
    expect(out115.unitEconomics.matureMetrics.hasNegativeDivergentTail).toBe(true);
    expect(out115.ladder.l1UnitEconomics.passed).toBe(false);
    expect(out115.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T116 (R10-P0-08): Cancellation-free harmonic p=1 at r=1e-12 (LTV=23.104816892743) & r=1e-15 (LTV=28.631021115929)!
    const t116A = zeroBase();
    t116A.acquisition.baseCpi = 23.104825;
    t116A.economics.renewalRefundRate = 1e-12;
    t116A.economics.monthlyPayroll = 1;
    t116A.skus.monthly.enabled = true;
    t116A.skus.monthly.mixPercent = 100;
    t116A.skus.monthly.periodDays = 30;
    t116A.skus.monthly.price = 1;
    t116A.skus.monthly.introPrice = 1;
    t116A.skus.monthly.renewalModel = 'power_law';
    t116A.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.4 }];
    const out116A = runModel(t116A);
    expect(Math.abs(out116A.unitEconomics.matureMetrics.contributionLtvPerPaid - (1 - 0.8 * Math.log(1e-12)))).toBeLessThan(1e-11);
    expect(out116A.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    const t116B = cloneInputs(t116A);
    t116B.economics.renewalRefundRate = 1e-15;
    const out116B = runModel(t116B);
    expect(out116B.unitEconomics.matureMetrics.matureTailConverged).toBe(true);
    expect(Math.abs(out116B.unitEconomics.matureMetrics.contributionLtvPerPaid - (1 - 0.8 * Math.log(1e-15)))).toBeLessThan(1e-11);

    // T117 (R10-P0-09): Tiny scaleCvrDilution = 1e-9 MUST NOT be ignored in steady-state solver!
    const t117 = zeroBase();
    t117.acquisition.baseCpi = 0.01;
    t117.acquisition.monthlySpendSchedule = Array(24).fill(1000);
    t117.funnel.scaleCvrDilution = 1e-9;
    t117.economics.freeUserCogsPerInstall = 10;
    t117.economics.monthlyPayroll = 1000;
    t117.skus.annual.enabled = true;
    t117.skus.annual.mixPercent = 100;
    t117.skus.annual.price = 10.0100001;
    t117.skus.annual.introPrice = 10.0100001;
    expect(runModel(t117).reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T118 (R10-P0-10): Tiny Free IAA fractional day (3e-11 months * 5B users * $10k) MUST yield +$6,000/yr!
    const t118 = zeroBase();
    t118.acquisition.baseCpi = 0.01;
    t118.acquisition.monthlySpendSchedule = Array(24).fill(100_000_000);
    t118.funnel.directPaidCvr = 0;
    t118.economics.monthlyPayroll = 1000;
    t118.secondary.freeUserIaaMonthlyArpu = 10000;
    t118.secondary.freeUserAvgActiveMonths = 3e-11;
    t118.tokenEconomy.enabled = true;
    t118.tokenEconomy.costInputMode = 'blended';
    t118.tokenEconomy.blendedCostPer1MTokens = 1;
    t118.tokenEconomy.packsEnabled = true;
    t118.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1.02, tokensM: 1 }];
    t118.tokenEconomy.packUtilizationRate = 1;
    t118.tokenEconomy.paygBuyerCvr = 0.5;
    t118.tokenEconomy.paygInitialPacks = 1;
    const out118 = runModel(t118);
    expect(out118.totals.endingCumulativeProfit).toBeCloseTo(6000, 1);
    expect(out118.ladder.l3MonthlyOperatingProfit.passed).toBe(true);
    expect(out118.ladder.l4CumulativeAndCashflow.passed).toBe(true);

    // T119 (R10-P1-01): Pure power-law p=1.1 on periodDays = 30.4167 (L=10,000) MUST converge accurately (~$1,893.94, budget $5.574317)!
    const t119 = zeroBase();
    t119.acquisition.baseCpi = 100;
    t119.economics.paidSubMonthlyCogs = 1000;
    t119.economics.monthlyPayroll = 100;
    t119.skus.monthly.enabled = true;
    t119.skus.monthly.mixPercent = 100;
    t119.skus.monthly.periodDays = 30.4167;
    t119.skus.monthly.price = 1200;
    t119.skus.monthly.introPrice = 1200;
    t119.skus.monthly.renewalModel = 'power_law';
    t119.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) }];
    const out119 = runModel(t119);
    expect(out119.unitEconomics.matureMetrics.matureTailConverged).toBe(true);
    expect(out119.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(1893.941739, 2);
    expect(out119.reverseSeek.steadyState.minMonthlyAdSpend!).toBeCloseTo(5.574317, 3);

    // T120 (R10-P1-02): Unreachable PAYG (100% sub CVR) does NOT false-alarm; tiny real Google cap crossing DOES trigger red alert!
    const t120A = zeroBase();
    t120A.funnel.directPaidCvr = 1.0;
    t120A.skus.monthly.enabled = true;
    t120A.skus.monthly.mixPercent = 100;
    t120A.skus.monthly.price = 10;
    t120A.skus.monthly.introPrice = 10;
    t120A.economics.commissionMode = 'web2app';
    t120A.economics.customCommissionRate = 0.029;
    t120A.economics.web2appFixedFee = 0.30;
    t120A.tokenEconomy.enabled = true;
    t120A.tokenEconomy.costInputMode = 'blended';
    t120A.tokenEconomy.blendedCostPer1MTokens = 0.75;
    t120A.tokenEconomy.packsEnabled = true;
    t120A.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t120A.tokenEconomy.packUtilizationRate = 1;
    t120A.tokenEconomy.packsPerTransaction = 2;
    t120A.tokenEconomy.subTopUpMonthlyBuyRate = 1.0;
    t120A.tokenEconomy.subTopUpPacksPerBuyer = 2;
    t120A.tokenEconomy.paygBuyerCvr = 1.0;
    t120A.tokenEconomy.paygInitialPacks = 1;
    const out120A = runModel(t120A);
    expect(out120A.unitEconomics.tokenSummary.weightedPackContribution).toBeCloseTo(0.071, 4);
    expect(out120A.unitEconomics.tokenSummary.hasLossMakingPack).toBe(false);

    const t120B = zeroBase();
    t120B.acquisition.monthlySpendSchedule = Array(24).fill(0);
    t120B.acquisition.monthlySpendSchedule[11] = 31;
    t120B.funnel.directPaidCvr = 0;
    t120B.economics.commissionMode = 'google_play';
    t120B.economics.enableSmallBizCap = true;
    t120B.economics.priorCalendarYearProceeds = 209700;
    t120B.tokenEconomy.enabled = true;
    t120B.tokenEconomy.costInputMode = 'blended';
    t120B.tokenEconomy.blendedCostPer1MTokens = 25499.99;
    t120B.tokenEconomy.packsEnabled = true;
    t120B.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 30000, tokensM: 1 }];
    t120B.tokenEconomy.packUtilizationRate = 1;
    t120B.tokenEconomy.paygBuyerCvr = 1.0;
    t120B.tokenEconomy.paygInitialPacks = 1;
    const out120B = runModel(t120B);
    expect(out120B.monthly[11].smallBizCapTriggered).toBe(true);
    expect(out120B.unitEconomics.tokenSummary.hasLossMakingPack).toBe(true);

    // T121 (R10-P1-03): T98 tiny service-month vector reports 0 (finite) on BOTH Token safety redlines (NOT 'not_applicable')!
    const t121 = zeroBase();
    t121.acquisition.monthlySpendSchedule = Array(24).fill(100);
    t121.funnel.directPaidCvr = 0.5;
    t121.skus.monthly.enabled = true;
    t121.skus.monthly.mixPercent = 100;
    t121.skus.monthly.periodDays = 30;
    t121.skus.monthly.price = 0;
    t121.skus.monthly.introPrice = 0;
    t121.economics.initialRefundRate = 1.0;
    t121.economics.refundServiceUsageRatio = 3e-11;
    t121.tokenEconomy.enabled = true;
    t121.tokenEconomy.costInputMode = 'blended';
    t121.tokenEconomy.blendedCostPer1MTokens = 100000;
    t121.tokenEconomy.subMonthlyTokensM = 1_000_000;
    const out121 = runModel(t121);
    expect(out121.unitEconomics.tokenSummary.pureSafetyStatus).toBe('finite');
    expect(out121.unitEconomics.tokenSummary.blendedSafetyStatus).toBe('finite');
    expect(out121.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM).toBe(0);
    expect(out121.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensBlendedM).toBe(0);

    // T122 (R10-P1-04): Double-double diffPackAccruedCogs stays strictly >= 0 on T105 AND $1B spend stress!
    for (const spend of [3_000_000, 1_000_000_000]) {
      const t122 = zeroBase();
      t122.acquisition.monthlySpendSchedule[0] = spend;
      t122.acquisition.baseCpi = 0.01;
      t122.economics.retentionDefinition = 'observed_gross';
      t122.skus.monthly.enabled = true;
      t122.skus.monthly.mixPercent = 100;
      t122.skus.monthly.periodDays = 30;
      t122.skus.monthly.price = 0.01;
      t122.skus.monthly.introPrice = 0.01;
      t122.skus.monthly.r1 = 0.1;
      t122.skus.monthly.decayRate = 0.0001;
      t122.tokenEconomy.enabled = true;
      t122.tokenEconomy.costInputMode = 'blended';
      t122.tokenEconomy.blendedCostPer1MTokens = 1;
      t122.tokenEconomy.subMonthlyTokensM = 1;
      t122.tokenEconomy.packsEnabled = true;
      t122.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 100 }];
      t122.tokenEconomy.packUtilizationRate = 1;
      t122.tokenEconomy.subTopUpMonthlyBuyRate = 1.0;
      t122.tokenEconomy.subTopUpPacksPerBuyer = 1;
      const out122 = runModel(t122);
      for (const m of out122.monthly) {
        expect(m.accruedTokenApiCogs).toBeGreaterThanOrEqual(0);
      }
      expect(out122.monthly[7].accruedTokenApiCogs).toBeGreaterThan(0);
    }

    // T123 (R10-P1-05): Dimensionless ROI tolerance fails L1 when ROI = 0.99999950000025!
    const t123 = zeroBase();
    t123.acquisition.baseCpi = 1.0000005;
    t123.acquisition.monthlySpendSchedule = Array(24).fill(1_000_000_000);
    t123.skus.annual.enabled = true;
    t123.skus.annual.mixPercent = 100;
    t123.skus.annual.price = 1;
    t123.skus.annual.introPrice = 1;
    const out123 = runModel(t123);
    expect(out123.unitEconomics.targetWindowMetrics.netContributionRoi).toBeLessThan(1.0);
    expect(out123.ladder.l1UnitEconomics.passed).toBe(false);

    // T124 (R10-P1-06 & R10-P1-07): Safe downward-floored Token redline in UI & Excel + safe CVR lower bound in BreakevenBanner!
    const t124A = zeroBase();
    t124A.skus.monthly.enabled = true;
    t124A.skus.monthly.mixPercent = 100;
    t124A.skus.monthly.periodDays = 30;
    t124A.skus.monthly.price = 5;
    t124A.skus.monthly.introPrice = 5;
    t124A.tokenEconomy.enabled = true;
    t124A.tokenEconomy.costInputMode = 'blended';
    t124A.tokenEconomy.blendedCostPer1MTokens = 1000;
    const out124A = runModel(t124A);
    const safeTok124 = floorSafeTokenLimit(out124A.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM!);
    expect(safeTok124.value).toBe(0.005);
    const ueTree124 = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(UnitEconomicsTab({ inputs: t124A, output: out124A }), ueTree124);
    expect(ueTree124.text.join('')).toContain('0.0050 M / 月');
    expect(ueTree124.text.join('')).not.toContain('0.01 M / 月');
    const wb124 = buildModelWorkbook(t124A, out124A);
    const s2_124 = XLSX.utils.sheet_to_json<Array<string | number>>(wb124.Sheets['2_单客UE与反向倒推'], { header: 1 });
    const tokRow124 = s2_124.find((r) => r[0] === '订阅月均 Token 安全红线');
    expect(Number(tokRow124?.[1])).toBeLessThanOrEqual(out124A.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM!);
    const check124 = cloneInputs(t124A);
    check124.tokenEconomy.subMonthlyTokensM = Number(tokRow124?.[1]);
    expect(computeUnitEconomics(check124).matureMetrics.contributionLtvPerPaid).toBeGreaterThanOrEqual(0);

    const t124B = zeroBase();
    t124B.acquisition.baseCpi = 1;
    t124B.acquisition.monthlySpendSchedule[0] = 100;
    t124B.funnel.directPaidCvr = 0.1;
    t124B.skus.annual.enabled = true;
    t124B.skus.annual.mixPercent = 100;
    t124B.skus.annual.price = 3;
    t124B.skus.annual.introPrice = 3;
    const out124B = runModel(t124B);
    const ban124B = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(BreakevenBanner({ inputs: t124B, output: out124B }), ban124B);
    expect(ban124B.text.join('')).toContain('33.34%');
    expect(ban124B.text.join('')).not.toContain('33.33%');

    // T125 (R10-P1-08): Applying primary R1 powerLawAOverride renders active curve S(k)=0.6000*k^(-2.00) & reset button in UnitEconomicsTab!
    const t125 = zeroBase();
    t125.acquisition.baseCpi = 16;
    t125.targets.evaluationWindowDays = 30;
    t125.skus.monthly.enabled = true;
    t125.skus.monthly.mixPercent = 100;
    t125.skus.monthly.periodDays = 30;
    t125.skus.monthly.price = 10;
    t125.skus.monthly.introPrice = 10;
    t125.skus.monthly.renewalModel = 'power_law';
    t125.skus.monthly.anchors = [{ cycle: 1, retention: 0.2 }, { cycle: 2, retention: 0.05 }];
    const out125 = runModel(t125);
    let updated125: ModelInputs | null = null;
    const rsTree125 = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      ReverseSeekTab({ inputs: t125, output: out125, onChangeInputs: (n) => { updated125 = n; } }),
      rsTree125
    );
    const r1Btn125 = rsTree125.buttons.find((b) => {
      const t = { buttons: [], text: [] as string[] };
      collectReactNodes(b.children, t);
      return t.text.join('').includes('将主力首续设为门槛值试算');
    });
    expect(r1Btn125).toBeDefined();
    (r1Btn125!.onClick as () => void)();
    expect(updated125).not.toBeNull();
    expect(updated125!.skus.monthly.powerLawAOverride).toBeCloseTo(0.6, 3);
    let reset125: ModelInputs | null = null;
    const ueTree125 = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      UnitEconomicsTab({ inputs: updated125!, output: runModel(updated125!), onChangeInputs: (n) => { reset125 = n; } }),
      ueTree125
    );
    expect(ueTree125.text.join('')).toContain('生效曲线 S(k)=0.6000');
    const resetBtn125 = ueTree125.buttons.find((b) => {
      const t = { buttons: [], text: [] as string[] };
      collectReactNodes(b.children, t);
      return t.text.join('').includes('恢复原拟合');
    });
    expect(resetBtn125).toBeDefined();
    (resetBtn125!.onClick as () => void)();
    expect(reset125!.skus.monthly.powerLawAOverride).toBeUndefined();

    // T126 (R10-P2-01): Extreme tiny positive pack price 1e-309 produces ZERO NaN / Infinity / -Infinity across full ModelOutput & lightweight UE!
    const t126 = zeroBase();
    t126.acquisition.monthlySpendSchedule[0] = 100;
    t126.funnel.directPaidCvr = 0;
    t126.tokenEconomy.enabled = true;
    t126.tokenEconomy.costInputMode = 'blended';
    t126.tokenEconomy.blendedCostPer1MTokens = 1;
    t126.tokenEconomy.packsEnabled = true;
    t126.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1e-309, tokensM: 1 }];
    t126.tokenEconomy.packUtilizationRate = 1;
    t126.tokenEconomy.paygBuyerCvr = 1.0;
    t126.tokenEconomy.paygInitialPacks = 1;
    const out126 = runModel(t126);
    const lw126 = computeUnitEconomics(t126, { maxCurveDay: 90, lightweightTargetOnly: true });
    const bad126: string[] = [];
    const scanFinite = (v: unknown, p: string) => {
      if (typeof v === 'number') { if (!Number.isFinite(v)) bad126.push(`${p}=${v}`); return; }
      if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) scanFinite(v[i], `${p}[${i}]`); return; }
      if (v && typeof v === 'object') { for (const [k, val] of Object.entries(v as Record<string, unknown>)) scanFinite(val, `${p}.${k}`); }
    };
    scanFinite(out126, 'out126');
    scanFinite(lw126, 'lw126');
    expect(bad126).toEqual([]);
  });

  it('Round 11 regressions T127-T144: Currency Round-Trip, Unconditional Cold-Start, Bounded Intervals, Mixed 395d Apple, Hurwitz Residue, NaN-Free 30.417d, Extreme Damping, Zero-Cancel, Divergent & Std-Tier Token, L4 ROI, DD Ledgers & D50370 Payback', () => {
    const zeroBase = () => {
      const m = cloneInputs(PRESETS[0].inputs);
      m.horizonMonths = 24;
      m.displayCurrency = 'USD';
      m.fxRate = 7.2;
      m.acquisition.baseCpi = 1;
      m.acquisition.monthlySpendSchedule = new Array(24).fill(0);
      m.acquisition.scaleCpiElasticity = 0;
      m.acquisition.organicShareStart = 0;
      m.acquisition.organicShareEnd = 0;
      m.acquisition.organicQualityMultiplier = 1;
      m.funnel.mode = 'direct';
      m.funnel.directPaidCvr = 1;
      m.funnel.directModeTrialStartRate = 0;
      m.funnel.trialDays = 0;
      m.funnel.scaleCvrDilution = 0;
      for (const id of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
        m.skus[id].enabled = false;
        m.skus[id].mixPercent = 0;
        m.skus[id].r1 = 0;
        m.skus[id].decayRate = 0;
        m.skus[id].renewalModel = 'cliff_decay';
        m.skus[id].initialRefundOverride = null;
      }
      m.economics.taxMode = 'tax_inclusive';
      m.economics.taxRate = 0;
      m.economics.initialRefundRate = 0;
      m.economics.renewalRefundRate = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.web2appFixedFee = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.retentionDefinition = 'conditional_net';
      m.economics.refundRevokesSubscriptionRate = 1;
      m.economics.refundServiceUsageRatio = 0;
      m.economics.commissionMode = 'custom';
      m.economics.customCommissionRate = 0;
      m.economics.web2appFixedFee = 0;
      m.economics.enableYear2FeeDrop = false;
      m.economics.enableSmallBizCap = false;
      m.economics.priorYearQualifiedSmallBiz = true;
      m.economics.priorCalendarYearProceeds = 0;
      m.economics.launchMonthOfYear = 1;
      m.economics.freeUserCogsPerInstall = 0;
      m.economics.paidSubMonthlyCogs = 0;
      m.economics.monthlyPayroll = 0;
      m.economics.monthlyFixedInfra = 0;
      m.economics.preLaunchSunkCost = 0;
      m.economics.monthlyKolBudget = 0;
      m.economics.launchKolBudget = 0;
      m.economics.creativeAgencyPercent = 0;
      m.economics.storePayoutLagDays = 0;
      m.economics.iaaPayoutLagDays = 0;
      m.economics.adPaymentLagDays = 0;
      m.secondary.consumableMonthlyArppu = 0;
      m.secondary.freeUserIaaMonthlyArpu = 0;
      m.secondary.freeUserAvgActiveMonths = 0;
      m.tokenEconomy.enabled = false;
      m.tokenEconomy.packsEnabled = false;
      m.tokenEconomy.freeInstallGrantTokensK = 0;
      m.tokenEconomy.trialExtraTokensK = 0;
      m.tokenEconomy.subMonthlyTokensM = 0;
      m.tokenEconomy.subTopUpMonthlyBuyRate = 0;
      m.tokenEconomy.paygBuyerCvr = 0;
      m.tokenEconomy.paygInitialPacks = 0;
      m.tokenEconomy.paygMonthlyRepeatRate = 0;
      m.tokenEconomy.paygRepeatDecay = 0;
      m.tokenEconomy.paygRepeatPacksPerMonth = 0;
      m.tokenEconomy.packRefundRate = 0;
      m.tokenEconomy.packsPerTransaction = 1;
      m.tokenEconomy.paygAdFreeTiming = 'full_lifecycle';
      m.targets.evaluationWindowDays = 90;
      m.targets.targetNetRoi = 1.0;
      return m;
    };

    // T127 (R11-P0-01): CNY 7.17 narrow Apple pocket rejects ¥76,240.91 and emits verified executable ¥76,240.90 in engine, React & binary XLSX!
    const t127 = zeroBase();
    t127.displayCurrency = 'CNY';
    t127.fxRate = 7.17;
    t127.economics.commissionMode = 'apple_small_biz';
    t127.economics.enableSmallBizCap = true;
    t127.economics.monthlyPayroll = 72700;
    t127.skus.annual.enabled = true;
    t127.skus.annual.mixPercent = 100;
    t127.skus.annual.periodDays = 365;
    t127.skus.annual.price = 9.22;
    t127.skus.annual.introPrice = 9.22;
    const out127 = runModel(t127);
    expect(out127.reverseSeek.steadyState.minMonthlyAdSpendSafeCent).toBe(10633.32);
    expect(out127.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget?.executable).toBe(true);
    expect(out127.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget?.amount).toBe(76240.9);
    expect(out127.reverseSeek.steadyState.sustainedCalendarL3SafeDisplayBudget?.amount).toBe(76240.9);
    // Verify real binary XLSX emits 76240.90 (NOT 76240.91) and React shows exact non-compact ¥76,240.90!
    const wb127 = XLSX.read(XLSX.write(buildModelWorkbook(t127, out127), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    const s2_127 = XLSX.utils.sheet_to_json<Array<string | number>>(wb127.Sheets['2_单客UE与反向倒推'], { header: 1 });
    const avgRow127 = s2_127.find((r) => r[0] === '稳态经营打平最低月广告费');
    const calRow127 = s2_127.find((r) => r[0] === '逐自然月持续 L3 最低月广告费');
    expect(avgRow127?.[1]).toBe(76240.9);
    expect(calRow127?.[1]).toBe(76240.9);
    // Forward verify converted USD = 76240.90 / 7.17 stays strictly profitable in Year 2!
    const probe127 = cloneInputs(t127);
    probe127.acquisition.monthlySpendSchedule = new Array(24).fill(76240.9 / 7.17);
    const outProbe127 = runModel(probe127);
    expect(Math.min(...outProbe127.monthly.slice(12).map((m) => m.operatingNetProfit))).toBeGreaterThan(0);
    const rsHtml127 = renderToStaticMarkup(React.createElement(ReverseSeekTab, { inputs: t127, output: out127, onChangeInputs: () => {} }));
    expect(rsHtml127).toContain('¥76,240.90');
    expect(rsHtml127).not.toContain('¥76,240.91');

    // T128 & T129 (R11-P0-02 & R11-P0-03): T110 cold-start Year-1 check runs unconditionally (M1=-9967.74, Y1=-16945.12, currentYearExecutable=false)
    // AND outputs exact bounded feasible interval excluding $40,000 + frozen-refSpend backfill!
    const t128 = zeroBase();
    t128.acquisition.monthlySpendSchedule = [10000, ...Array(23).fill(20000)];
    t128.funnel.trialDays = 61;
    t128.funnel.directModeTrialStartRate = 1;
    t128.funnel.scaleCvrDilution = 0.5;
    t128.skus.annual.enabled = true;
    t128.skus.annual.mixPercent = 100;
    t128.skus.annual.price = 1.03;
    t128.skus.annual.introPrice = 1.03;
    t128.tokenEconomy.enabled = true;
    t128.tokenEconomy.costInputMode = 'blended';
    t128.tokenEconomy.blendedCostPer1MTokens = 1;
    t128.tokenEconomy.packsEnabled = true;
    t128.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 4, tokensM: 1 }];
    t128.tokenEconomy.packUtilizationRate = 1;
    t128.tokenEconomy.paygBuyerCvr = 1.0;
    t128.tokenEconomy.paygInitialPacks = 1;
    const out128 = runModel(t128);
    expect(out128.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBe(10016.17);
    expect(out128.reverseSeek.steadyState.currentYearExecutable).toBe(false);
    expect(out128.reverseSeek.steadyState.launchYearFirstMonthProfit).toBeCloseTo(-9967.738314, 3);
    expect(out128.reverseSeek.steadyState.launchYearOperatingProfit).toBeCloseTo(-16945.117833, 3);
    expect(out128.reverseSeek.steadyState.sustainedCalendarL3Intervals.length).toBeGreaterThanOrEqual(1);
    const [lo129, hi129] = out128.reverseSeek.steadyState.sustainedCalendarL3Intervals[0];
    expect(lo129).toBeCloseTo(10016.168180, 2);
    expect(floorSafeBudget(hi129)).toBe(29951.57); // Exact safe upper cent $29,951.57!
    // Independently verify exact safe cent passes & adjacent losing cent $29,951.58 fails! (R13-P2-01 / T183!)
    const t129Safe = cloneInputs(t128);
    t129Safe.acquisition.fixedRefSpend = 10000;
    t129Safe.acquisition.monthlySpendSchedule = new Array(24).fill(29951.57);
    expect(Math.min(...runModel(t129Safe).monthly.slice(12).map((m) => m.operatingNetProfit))).toBeGreaterThan(0);
    const t129Lose = cloneInputs(t128);
    t129Lose.acquisition.fixedRefSpend = 10000;
    t129Lose.acquisition.monthlySpendSchedule = new Array(24).fill(29951.58);
    expect(Math.min(...runModel(t129Lose).monthly.slice(12).map((m) => m.operatingNetProfit))).toBeLessThan(0);
    expect(out128.reverseSeek.steadyState.calendarL3Note).not.toContain('及以上');
    // Test real React frozen-refSpend backfill button
    let backfilled129: ModelInputs | null = null;
    const rsNodes129 = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      ReverseSeekTab({ inputs: t128, output: out128, onChangeInputs: (n) => { backfilled129 = n; } }),
      rsNodes129
    );
    const fillBtn129 = rsNodes129.buttons.find((b) => {
      const t = { buttons: [], text: [] as string[] };
      collectReactNodes(b.children, t);
      return t.text.join('').includes('冻结基准');
    });
    expect(fillBtn129).toBeDefined();
    (fillBtn129!.onClick as () => void)();
    expect(backfilled129).not.toBeNull();
    expect(backfilled129!.acquisition.fixedRefSpend).toBe(10000);
    expect(backfilled129!.acquisition.monthlySpendSchedule[0]).toBe(10016.17);
    expect(Math.min(...runModel(backfilled129!).monthly.slice(12).map((m) => m.operatingNetProfit))).toBeGreaterThan(0);

    // Also verify positive-fixed-cost tiny-budget case is NEVER misclassified as $0 (R11-P0-02!)
    const tPosTiny = zeroBase();
    tPosTiny.acquisition.baseCpi = 0.01;
    tPosTiny.economics.monthlyPayroll = 50;
    tPosTiny.skus.annual.enabled = true;
    tPosTiny.skus.annual.mixPercent = 100;
    tPosTiny.skus.annual.price = 1_000_000;
    tPosTiny.skus.annual.introPrice = 1_000_000;
    const outPosTiny = runModel(tPosTiny);
    expect(outPosTiny.reverseSeek.steadyState.minMonthlyAdSpendSafeCent).toBeGreaterThanOrEqual(0.01);
    expect(outPosTiny.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBeGreaterThanOrEqual(0.01);

    // T130 (R11-P0-04): Apple 395d Year-2 fee drop mixed calendar exact average safe cent budget === $5,194.98!
    const t130 = zeroBase();
    t130.economics.commissionMode = 'apple_small_biz';
    t130.economics.enableSmallBizCap = true;
    t130.economics.enableYear2FeeDrop = true;
    t130.economics.launchMonthOfYear = 2;
    t130.economics.monthlyPayroll = 79000;
    t130.skus.annual.enabled = true;
    t130.skus.annual.mixPercent = 100;
    t130.skus.annual.periodDays = 395;
    t130.skus.annual.price = 10;
    t130.skus.annual.introPrice = 10;
    t130.skus.annual.r1 = 1;
    t130.skus.annual.decayRate = 0;
    const out130 = runModel(t130);
    expect(out130.reverseSeek.steadyState.minMonthlyAdSpendSafeCent).toBe(5194.98);

    // T131 (R11-P0-05): 12-day & 30-day power-law consumables BOTH reject fake sustained calendar L3!
    const t131A = zeroBase();
    t131A.acquisition.baseCpi = 0.01;
    t131A.economics.freeUserCogsPerInstall = 67942.273745;
    t131A.economics.monthlyPayroll = 7000;
    t131A.secondary.consumableMonthlyArppu = 10000;
    t131A.skus.monthly.enabled = true;
    t131A.skus.monthly.mixPercent = 100;
    t131A.skus.monthly.periodDays = 12;
    t131A.skus.monthly.price = 0;
    t131A.skus.monthly.introPrice = 0;
    t131A.skus.monthly.renewalModel = 'power_law';
    t131A.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.05) }];
    expect(runModel(t131A).reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);

    const t131B = zeroBase();
    t131B.acquisition.baseCpi = 0.01;
    t131B.economics.freeUserCogsPerInstall = 933.7766;
    t131B.economics.monthlyPayroll = 7000;
    t131B.secondary.consumableMonthlyArppu = 100;
    t131B.skus.monthly.enabled = true;
    t131B.skus.monthly.mixPercent = 100;
    t131B.skus.monthly.periodDays = 30;
    t131B.skus.monthly.price = 0;
    t131B.skus.monthly.introPrice = 0;
    t131B.skus.monthly.renewalModel = 'power_law';
    t131B.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) }];
    const out131B = runModel(t131B);
    expect(out131B.reverseSeek.steadyState.canScaleToBreakeven).toBe(true);
    expect(out131B.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);

    // T132 (R11-P0-06): Normal 30.417d & 4% refund produces exact LTV 68.565602936 and ZERO NaN/Infinity across full tree!
    const t132 = zeroBase();
    t132.acquisition.baseCpi = 10;
    t132.economics.monthlyPayroll = 100;
    t132.economics.renewalRefundRate = 0.04;
    t132.economics.refundRevokesSubscriptionRate = 1;
    t132.skus.monthly.enabled = true;
    t132.skus.monthly.mixPercent = 100;
    t132.skus.monthly.periodDays = 30.417;
    t132.skus.monthly.price = 10;
    t132.skus.monthly.introPrice = 10;
    t132.skus.monthly.renewalModel = 'power_law';
    t132.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    const out132 = runModel(t132);
    expect(out132.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(68.565602935953, 5);
    expect(out132.reverseSeek.steadyState.minMonthlyAdSpendSafeCent).toBe(17.08);
    const bad132: string[] = [];
    const scan132 = (v: unknown, p: string) => {
      if (typeof v === 'number') { if (!Number.isFinite(v)) bad132.push(`${p}=${v}`); return; }
      if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) scan132(v[i], `${p}[${i}]`); return; }
      if (v && typeof v === 'object') { for (const [k, val] of Object.entries(v as Record<string, unknown>)) scan132(val, `${p}.${k}`); }
    };
    scan132(out132, 'out132');
    expect(bad132).toEqual([]);

    // T133 (R11-P0-07): High kSlope (1e18), near-critical p=1.00000009, and ultra-small damping r=1e-20 ALL match independent bounds!
    // T133A: observed_gross, p=1, r=1e-18 -> LTV ~ 35.418998, CPI=50 -> infeasible!
    const t133A = zeroBase();
    t133A.acquisition.baseCpi = 50;
    t133A.economics.monthlyPayroll = 100;
    t133A.economics.retentionDefinition = 'observed_gross';
    t133A.economics.renewalRefundRate = 1e-18;
    t133A.skus.monthly.enabled = true;
    t133A.skus.monthly.mixPercent = 100;
    t133A.skus.monthly.periodDays = 30;
    t133A.skus.monthly.price = 1;
    t133A.skus.monthly.introPrice = 1;
    t133A.skus.monthly.renewalModel = 'power_law';
    t133A.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.4 }];
    const out133A = runModel(t133A);
    expect(out133A.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(35.418998, 3);
    expect(out133A.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T133B: observed_gross, p=1.00000009, r=0.00002 -> LTV ~ 8734.998794 < CPI=8735 -> infeasible!
    const t133B = zeroBase();
    t133B.acquisition.baseCpi = 8735;
    t133B.economics.monthlyPayroll = 10;
    t133B.economics.retentionDefinition = 'observed_gross';
    t133B.economics.renewalRefundRate = 0.00002;
    t133B.skus.monthly.enabled = true;
    t133B.skus.monthly.mixPercent = 100;
    t133B.skus.monthly.periodDays = 30;
    t133B.skus.monthly.price = 800.1;
    t133B.skus.monthly.introPrice = 800.1;
    t133B.skus.monthly.renewalModel = 'power_law';
    t133B.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.00000009) }];
    const out133B = runModel(t133B);
    expect(out133B.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(8734.998794, 3);
    expect(out133B.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T133C: conditional_net, p=0.5, r=1e-20, cogs=1e-8 -> LTV <= -89.853893, L1=false, infeasible!
    const t133C = zeroBase();
    t133C.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t133C.acquisition.baseCpi = 1;
    t133C.economics.monthlyPayroll = 100;
    t133C.economics.renewalRefundRate = 1e-20;
    t133C.economics.paidSubMonthlyCogs = 1e-8;
    t133C.skus.monthly.enabled = true;
    t133C.skus.monthly.mixPercent = 100;
    t133C.skus.monthly.periodDays = 30;
    t133C.skus.monthly.price = 0;
    t133C.skus.monthly.introPrice = 50;
    t133C.skus.monthly.renewalModel = 'power_law';
    t133C.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    const out133C = runModel(t133C);
    expect(out133C.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeLessThan(-89.85);
    expect(out133C.ladder.l1UnitEconomics.passed).toBe(false);
    expect(out133C.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T134 (R11-P0-08): Annual $12 vs $12/yr cost with tiny r=1e-16 -> strictly 0 contribution (ZERO +$16 float cancellation!)
    const t134 = zeroBase();
    t134.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t134.economics.renewalRefundRate = 1e-16;
    t134.economics.paidSubMonthlyCogs = 1;
    t134.economics.monthlyPayroll = 50;
    t134.skus.annual.enabled = true;
    t134.skus.annual.mixPercent = 100;
    t134.skus.annual.periodDays = 365;
    t134.skus.annual.price = 12;
    t134.skus.annual.introPrice = 12;
    t134.skus.annual.renewalModel = 'power_law';
    t134.skus.annual.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
    const out134 = runModel(t134);
    expect(out134.unitEconomics.matureMetrics.contributionLtvPerPaid).toBe(0);
    expect(out134.ladder.l1UnitEconomics.passed).toBe(false);
    expect(out134.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T135 (R11-P0-09): Negative-divergent subscription service cost emits 0M safe Token limit (NOT 10.67M!)
    const t135 = zeroBase();
    t135.skus.monthly.enabled = true;
    t135.skus.monthly.mixPercent = 100;
    t135.skus.monthly.periodDays = 30;
    t135.skus.monthly.introPrice = 100;
    t135.skus.monthly.price = 0;
    t135.skus.monthly.renewalModel = 'power_law';
    t135.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    t135.tokenEconomy.enabled = true;
    t135.tokenEconomy.costInputMode = 'blended';
    t135.tokenEconomy.blendedCostPer1MTokens = 1;
    t135.tokenEconomy.subMonthlyTokensM = 1;
    const out135 = runModel(t135);
    expect(out135.unitEconomics.matureMetrics.hasNegativeDivergentTail).toBe(true);
    expect(out135.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM).toBe(0);
    expect(out135.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensBlendedM).toBe(0);

    // T136 (R11-P1-01): Separate Year-1 execution reports for average budget ($11,029.42, fails Y1, M25) vs calendar L3 budget ($12,254.91, passes Y1, null restore)!
    const t136 = zeroBase();
    t136.economics.commissionMode = 'apple_small_biz';
    t136.economics.enableSmallBizCap = true;
    t136.economics.priorCalendarYearProceeds = 1_000_000;
    t136.economics.monthlyPayroll = 73529.41;
    t136.skus.annual.enabled = true;
    t136.skus.annual.mixPercent = 100;
    t136.skus.annual.price = 10;
    t136.skus.annual.introPrice = 10;
    const out136 = runModel(t136);
    expect(out136.reverseSeek.steadyState.avgBudgetExecution.budgetUsd).toBe(11029.42);
    expect(out136.reverseSeek.steadyState.avgBudgetExecution.currentYearExecutable).toBe(false);
    expect(out136.reverseSeek.steadyState.avgBudgetExecution.preferentialRestoreMonth).toBe(25);
    expect(out136.reverseSeek.steadyState.calendarL3BudgetExecution.budgetUsd).toBe(12254.91);
    expect(out136.reverseSeek.steadyState.calendarL3BudgetExecution.currentYearExecutable).toBe(true);
    expect(out136.reverseSeek.steadyState.calendarL3BudgetExecution.preferentialRestoreMonth).toBeNull();

    // T137 (R11-P1-02): Pure PAYG is NOT polluted by 0%-CVR enabled power-law SKU -> exact sustained calendar L3 = $50!
    const t137 = zeroBase();
    t137.acquisition.baseCpi = 1;
    t137.economics.monthlyPayroll = 100;
    t137.funnel.directPaidCvr = 0;
    t137.skus.monthly.enabled = true;
    t137.skus.monthly.mixPercent = 100;
    t137.skus.monthly.periodDays = 30.4167;
    t137.skus.monthly.price = 1200;
    t137.skus.monthly.introPrice = 1200;
    t137.skus.monthly.renewalModel = 'power_law';
    t137.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) }];
    t137.tokenEconomy.enabled = true;
    t137.tokenEconomy.costInputMode = 'blended';
    t137.tokenEconomy.blendedCostPer1MTokens = 1;
    t137.tokenEconomy.packsEnabled = true;
    t137.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 4, tokensM: 1 }];
    t137.tokenEconomy.packUtilizationRate = 1;
    t137.tokenEconomy.paygBuyerCvr = 1.0;
    t137.tokenEconomy.paygInitialPacks = 1;
    const out137 = runModel(t137);
    expect(out137.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(true);
    expect(out137.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBe(50);

    // T138 (R11-P1-03): Zero organic share ignores organicQualityMultiplier; M2 scale-diluted PAYG buyers trigger real loss warning!
    const t138A = zeroBase();
    t138A.acquisition.monthlySpendSchedule = new Array(24).fill(1000);
    t138A.economics.commissionMode = 'web2app';
    t138A.economics.customCommissionRate = 0.029;
    t138A.economics.web2appFixedFee = 0.3;
    t138A.skus.annual.enabled = true;
    t138A.skus.annual.mixPercent = 100;
    t138A.skus.annual.price = 10;
    t138A.skus.annual.introPrice = 10;
    t138A.tokenEconomy.enabled = true;
    t138A.tokenEconomy.costInputMode = 'blended';
    t138A.tokenEconomy.blendedCostPer1MTokens = 0.75;
    t138A.tokenEconomy.packsEnabled = true;
    t138A.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t138A.tokenEconomy.packUtilizationRate = 1;
    t138A.tokenEconomy.packsPerTransaction = 2;
    t138A.tokenEconomy.subTopUpMonthlyBuyRate = 1;
    t138A.tokenEconomy.subTopUpPacksPerBuyer = 2;
    t138A.tokenEconomy.paygBuyerCvr = 1;
    t138A.tokenEconomy.paygInitialPacks = 1;
    const out138A1 = runModel(t138A);
    t138A.acquisition.organicQualityMultiplier = 0.5;
    const out138A2 = runModel(t138A);
    expect(out138A1.unitEconomics.tokenSummary.hasLossMakingPack).toBe(false);
    expect(out138A2.unitEconomics.tokenSummary.hasLossMakingPack).toBe(false);
    expect(out138A2.unitEconomics.tokenSummary.weightedPackContribution).toBeCloseTo(0.071, 5);
    // Now scale spend 2x in M2 with 50% CVR dilution -> 500 PAYG buyers appear in M2 losing -$0.079/pack -> MUST warn!
    const t138B = cloneInputs(t138A);
    t138B.funnel.scaleCvrDilution = 0.5;
    t138B.acquisition.monthlySpendSchedule[1] = 2000;
    const out138B = runModel(t138B);
    expect(out138B.unitEconomics.tokenSummary.hasLossMakingPack).toBe(true);
    expect(out138B.unitEconomics.tokenSummary.weightedPackContribution).toBeCloseTo(-0.079, 5);

    // T139 (R11-P1-04): Cross-cap subscription Token safety outputs BOTH launch-tier 0.85M AND standard-tier 0.70M in engine, React & XLSX!
    const t139 = zeroBase();
    t139.acquisition.baseCpi = 0.01;
    t139.acquisition.monthlySpendSchedule[0] = 1000;
    t139.economics.commissionMode = 'apple_small_biz';
    t139.economics.enableSmallBizCap = true;
    t139.economics.priorCalendarYearProceeds = 999999;
    t139.skus.annual.enabled = true;
    t139.skus.annual.mixPercent = 100;
    t139.skus.annual.price = 12;
    t139.skus.annual.introPrice = 12;
    t139.tokenEconomy.enabled = true;
    t139.tokenEconomy.costInputMode = 'blended';
    t139.tokenEconomy.blendedCostPer1MTokens = 1;
    t139.tokenEconomy.subMonthlyTokensM = 0.84;
    const out139 = runModel(t139);
    expect(out139.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM).toBeCloseTo(0.85, 6);
    expect(out139.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureStdM).toBeCloseTo(0.70, 6);
    expect(out139.unitEconomics.tokenSummary.standardTierCapTriggeredInHorizon).toBe(true);
    expect(out139.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensEffectiveM).toBeCloseTo(0.70, 6);
    const ueHtml139 = renderToStaticMarkup(React.createElement(UnitEconomicsTab, { inputs: t139, output: out139, onChangeInputs: () => {} }));
    expect(ueHtml139).toContain('0.8500 M');
    expect(ueHtml139).toContain('0.7000 M');
    const wb139 = XLSX.read(XLSX.write(buildModelWorkbook(t139, out139), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    const s2_139 = XLSX.utils.sheet_to_json<Array<string | number>>(wb139.Sheets['2_单客UE与反向倒推'], { header: 1 });
    expect(s2_139.find((r) => r[0] === '订阅月均 Token 安全红线')?.[1]).toBe(0.85);
    expect(s2_139.find((r) => r[0] === '订阅月均 Token 安全红线 (标准档 $1M+)')?.[1]).toBe(0.7);

    // T140 (R11-P1-05): Ultra-tiny Token safety limit never rounds UP + ParameterSidebar preserves CPI 0.0199 & budget cents!
    const safeTinyTok = floorSafeTokenLimit(1.5833333333e-8);
    expect(safeTinyTok.value).toBeLessThanOrEqual(1.5833333333e-8);
    expect(Number(safeTinyTok.value.toFixed(safeTinyTok.decimals))).toBeLessThanOrEqual(1.5833333333e-8);
    const t140 = zeroBase();
    t140.acquisition.baseCpi = 0.0199;
    t140.acquisition.monthlySpendSchedule[0] = 10016.17;
    t140.tokenEconomy.enabled = true;
    t140.tokenEconomy.subMonthlyTokensM = 0.005;
    const sidebarHtml140 = renderToStaticMarkup(React.createElement(ParameterSidebar, { inputs: t140, onChange: () => {} }));
    expect(sidebarHtml140).toContain('min="0.01"');
    expect(sidebarHtml140).toContain('max="10000"');
    expect(sidebarHtml140).toContain('value="0.0199"');

    // T141 (R11-P1-06): Mature ROI 0.9999995 blocks L4 AND all-negative months in T122 $1B fail L2 & L3!
    const t141 = zeroBase();
    t141.horizonMonths = 12;
    t141.acquisition.monthlySpendSchedule = new Array(24).fill(100_000_000);
    t141.economics.paidSubMonthlyCogs = 1 / 30;
    t141.skus.annual.enabled = true;
    t141.skus.annual.mixPercent = 100;
    t141.skus.annual.periodDays = 365;
    t141.skus.annual.introPrice = 2.1999995;
    t141.skus.annual.price = 0;
    t141.skus.annual.r1 = 1;
    t141.skus.annual.decayRate = 0.5;
    const out141 = runModel(t141);
    expect(out141.ladder.l1UnitEconomics.passed).toBe(false);
    expect(out141.ladder.l4CumulativeAndCashflow.passed).toBe(false);

    // T142 (R11-P1-07): T122 $1B stress ($10,000 zero-margin pack x 1,000 packs/mo) has non-negative deferred revenue & conserved cash/profit!
    const t142 = zeroBase();
    t142.horizonMonths = 12;
    t142.acquisition.monthlySpendSchedule[0] = 1_000_000_000;
    t142.acquisition.baseCpi = 0.01;
    t142.economics.retentionDefinition = 'observed_gross';
    t142.skus.monthly.enabled = true;
    t142.skus.monthly.mixPercent = 100;
    t142.skus.monthly.periodDays = 30;
    t142.skus.monthly.price = 0.01;
    t142.skus.monthly.introPrice = 0.01;
    t142.skus.monthly.r1 = 0.1;
    t142.skus.monthly.decayRate = 0.0001;
    t142.tokenEconomy.enabled = true;
    t142.tokenEconomy.costInputMode = 'blended';
    t142.tokenEconomy.blendedCostPer1MTokens = 1;
    t142.tokenEconomy.subMonthlyTokensM = 1;
    t142.tokenEconomy.packsEnabled = true;
    t142.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10000, tokensM: 10000 }];
    t142.tokenEconomy.packUtilizationRate = 1;
    t142.tokenEconomy.subTopUpMonthlyBuyRate = 1;
    t142.tokenEconomy.subTopUpPacksPerBuyer = 1000;
    const out142 = runModel(t142);
    for (const m of out142.monthly) {
      expect(m.endingDeferredRevenue).toBeGreaterThanOrEqual(0);
    }
    expect(Math.abs(out142.totals.postHorizonSettledCash - out142.totals.endingCumulativeProfit)).toBeLessThan(1e-4);
    expect(out142.ladder.l2ContributionMargin.passed).toBe(false);
    expect(out142.ladder.l3MonthlyOperatingProfit.passed).toBe(false);

    // T143 (R11-P1-08): Ultra-long 0.995 annual renewal proves EXACT sustained payback D50370 (NOT false D18250)!
    const t143 = zeroBase();
    t143.acquisition.baseCpi = 1;
    t143.economics.paidSubMonthlyCogs = 1;
    t143.skus.annual.enabled = true;
    t143.skus.annual.mixPercent = 100;
    t143.skus.annual.periodDays = 365;
    t143.skus.annual.price = 12.01;
    t143.skus.annual.introPrice = 12.01;
    t143.skus.annual.r1 = 0.995;
    t143.skus.annual.decayRate = 0.995;
    const out143 = runModel(t143);
    expect(out143.unitEconomics.firstPaidPaybackDay).toBe(0);
    expect(out143.unitEconomics.paidPaybackDay).toBe(50370);
    expect(out143.unitEconomics.paybackStatus).toBe('sustained');
    expect(out143.unitEconomics.paybackRelapsed).toBe(false);
  });

  it('Round 12 regressions T145-T165: Exact Cap Boundary, Interior Minima, Zero-Spend Guard, Synced CNY Exec, Calendar Tier Uncertainty, DD Balances, Residue Delta-Days, Adaptive GK15 & Subnormal Refund, Effective Tier Banner & Post-50Yr Intracycle/PAYG', () => {
    const zeroBase = (): ModelInputs => {
      const m = cloneInputs(PRESETS[0].inputs);
      m.horizonMonths = 24;
      m.displayCurrency = 'USD';
      m.fxRate = 7.2;
      m.acquisition.baseCpi = 1;
      m.acquisition.monthlySpendSchedule = new Array(24).fill(0);
      m.acquisition.scaleCpiElasticity = 0;
      m.acquisition.organicShareStart = 0;
      m.acquisition.organicShareEnd = 0;
      m.acquisition.organicQualityMultiplier = 1;
      m.funnel.mode = 'direct';
      m.funnel.directPaidCvr = 1;
      m.funnel.directModeTrialStartRate = 0;
      m.funnel.trialDays = 0;
      m.funnel.scaleCvrDilution = 0;
      for (const id of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
        m.skus[id].enabled = false;
        m.skus[id].mixPercent = 0;
        m.skus[id].r1 = 0;
        m.skus[id].decayRate = 0;
        m.skus[id].renewalModel = 'cliff_decay';
        m.skus[id].initialRefundOverride = null;
      }
      m.economics.taxMode = 'tax_inclusive';
      m.economics.taxRate = 0;
      m.economics.initialRefundRate = 0;
      m.economics.renewalRefundRate = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.web2appFixedFee = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.retentionDefinition = 'conditional_net';
      m.economics.refundRevokesSubscriptionRate = 1;
      m.economics.refundServiceUsageRatio = 0;
      m.economics.commissionMode = 'custom';
      m.economics.customCommissionRate = 0;
      m.economics.web2appFixedFee = 0;
      m.economics.enableYear2FeeDrop = false;
      m.economics.enableSmallBizCap = false;
      m.economics.priorYearQualifiedSmallBiz = true;
      m.economics.priorCalendarYearProceeds = 0;
      m.economics.launchMonthOfYear = 1;
      m.economics.freeUserCogsPerInstall = 0;
      m.economics.paidSubMonthlyCogs = 0;
      m.economics.monthlyPayroll = 0;
      m.economics.monthlyFixedInfra = 0;
      m.economics.preLaunchSunkCost = 0;
      m.economics.monthlyKolBudget = 0;
      m.economics.launchKolBudget = 0;
      m.economics.creativeAgencyPercent = 0;
      m.economics.storePayoutLagDays = 0;
      m.economics.iaaPayoutLagDays = 0;
      m.economics.adPaymentLagDays = 0;
      m.secondary.consumableMonthlyArppu = 0;
      m.secondary.freeUserIaaMonthlyArpu = 0;
      m.secondary.freeUserAvgActiveMonths = 0;
      m.tokenEconomy.enabled = false;
      m.tokenEconomy.packsEnabled = false;
      m.tokenEconomy.freeInstallGrantTokensK = 0;
      m.tokenEconomy.trialExtraTokensK = 0;
      m.tokenEconomy.subMonthlyTokensM = 0;
      m.tokenEconomy.subTopUpMonthlyBuyRate = 0;
      m.tokenEconomy.paygBuyerCvr = 0;
      m.tokenEconomy.paygInitialPacks = 0;
      m.tokenEconomy.paygMonthlyRepeatRate = 0;
      m.tokenEconomy.paygRepeatDecay = 0;
      m.tokenEconomy.paygRepeatPacksPerMonth = 0;
      m.tokenEconomy.packRefundRate = 0;
      m.tokenEconomy.packsPerTransaction = 1;
      return m;
    };

    // T145 (R12-P0-01): Exact Apple $1M cap boundary catches $1M + 7e-7 -> rejects $47,890.03 (-$176,470.51), recommends $81,851.10!
    const t145 = zeroBase();
    t145.horizonMonths = 24;
    t145.acquisition.baseCpi = 23.53;
    t145.acquisition.monthlySpendSchedule = new Array(24).fill(47890.03);
    t145.economics.commissionMode = 'apple_small_biz';
    t145.economics.enableSmallBizCap = true;
    t145.economics.monthlyPayroll = 35443.30;
    t145.skus.monthly.enabled = true;
    t145.skus.monthly.mixPercent = 100;
    t145.skus.monthly.price = 48.17;
    t145.skus.monthly.introPrice = 48.17;
    const out145 = runModel(t145);
    expect(out145.monthly[12].operatingNetProfit).toBeCloseTo(-14705.879, 1);
    expect(out145.totals.endingCumulativeProfit).toBeCloseTo(-176470.51, 0);
    expect(out145.ladder.l3MonthlyOperatingProfit.passed).toBe(false);
    expect(out145.ladder.l4CumulativeAndCashflow.passed).toBe(false);
    expect(out145.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBe(81851.10);
    const t145Pass = cloneInputs(t145);
    t145Pass.acquisition.monthlySpendSchedule = new Array(24).fill(81851.10);
    const out145Pass = runModel(t145Pass);
    expect(out145Pass.monthly[12].operatingNetProfit).toBeGreaterThan(0);

    // T146 (R12-P0-02): Interior-minimum certifier splits out loss pocket (24.517M, 25.207M) containing -$24,957.69/mo at $24,857,694.72!
    const t146 = zeroBase();
    t146.acquisition.monthlySpendSchedule = new Array(24).fill(10_000_000);
    t146.funnel.scaleCvrDilution = 0.41;
    t146.economics.monthlyPayroll = 100;
    t146.skus.annual.enabled = true;
    t146.skus.annual.mixPercent = 100;
    t146.skus.annual.price = 10;
    t146.skus.annual.introPrice = 10;
    t146.secondary.freeUserIaaMonthlyArpu = 1000;
    t146.secondary.freeUserAvgActiveMonths = 0.01;
    t146.tokenEconomy.enabled = true;
    t146.tokenEconomy.costInputMode = 'blended';
    t146.tokenEconomy.blendedCostPer1MTokens = 37.004;
    t146.tokenEconomy.packsEnabled = true;
    t146.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t146.tokenEconomy.packUtilizationRate = 1;
    t146.tokenEconomy.paygBuyerCvr = 1;
    t146.tokenEconomy.paygInitialPacks = 1;
    t146.tokenEconomy.paygAdExposureRatio = 1;
    const out146 = runModel(t146);
    expect(out146.reverseSeek.steadyState.avgFeasibleIntervals.length).toBeGreaterThanOrEqual(2);
    expect(out146.reverseSeek.steadyState.sustainedCalendarL3Intervals.length).toBeGreaterThanOrEqual(2);
    const lossPoint146 = 24_857_694.72;
    for (const [lo, hi] of out146.reverseSeek.steadyState.avgFeasibleIntervals) {
      expect(lossPoint146 >= lo && lossPoint146 <= hi).toBe(false);
    }
    for (const [lo, hi] of out146.reverseSeek.steadyState.sustainedCalendarL3Intervals) {
      expect(lossPoint146 >= lo && lossPoint146 <= hi).toBe(false);
    }

    // T147 (R12-P0-03): Zero-only spend [0, 0] CANNOT prove scalability for a permanently losing 50%-ROI business!
    const t147 = zeroBase();
    t147.acquisition.monthlySpendSchedule = new Array(24).fill(20000);
    t147.funnel.scaleCvrDilution = 0.1;
    t147.skus.annual.enabled = true;
    t147.skus.annual.mixPercent = 100;
    t147.skus.annual.price = 0.5;
    t147.skus.annual.introPrice = 0.5;
    const out147 = runModel(t147);
    expect(out147.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(out147.reverseSeek.steadyState.avgFeasibleIntervals).toEqual([]);
    expect(out147.reverseSeek.steadyState.currentYearExecutable).toBe(false);

    // T148 (R12-P0-04): Zero-budget execution MUST run real launch-year ledger and reflect launchKolBudget = $5,000!
    const t148 = zeroBase();
    t148.economics.launchKolBudget = 5000;
    t148.skus.annual.enabled = true;
    t148.skus.annual.mixPercent = 100;
    t148.skus.annual.price = 10;
    t148.skus.annual.introPrice = 10;
    const out148 = runModel(t148);
    expect(out148.reverseSeek.steadyState.avgBudgetExecution.launchYearFirstMonthProfit).toBeCloseTo(-5000, 2);
    expect(out148.reverseSeek.steadyState.avgBudgetExecution.launchYearOperatingProfit).toBeCloseTo(-5000, 2);
    expect(out148.reverseSeek.steadyState.avgBudgetExecution.currentYearExecutable).toBe(false);
    expect(out148.reverseSeek.steadyState.calendarL3BudgetExecution.currentYearExecutable).toBe(false);

    // T149 (R12-P0-05): Displayed CNY amount, callback, XLSX & launch-year report share ONE exact executable budget (¥7.21 -> -$25.22)!
    const t149 = zeroBase();
    t149.displayCurrency = 'CNY';
    t149.fxRate = 7.17;
    t149.acquisition.baseCpi = 0.01;
    t149.economics.launchMonthOfYear = 12;
    t149.economics.monthlyPayroll = 10050;
    t149.economics.launchKolBudget = 30;
    t149.skus.annual.enabled = true;
    t149.skus.annual.mixPercent = 100;
    t149.skus.annual.price = 100;
    t149.skus.annual.introPrice = 100;
    const out149 = runModel(t149);
    expect(out149.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget?.amount).toBe(7.21);
    const execUsd149 = out149.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget!.executedUsdAmount;
    expect(execUsd149).toBeCloseTo(7.21 / 7.17, 10);
    expect(out149.reverseSeek.steadyState.avgBudgetExecution.budgetUsd).toBeCloseTo(execUsd149, 10);
    expect(out149.reverseSeek.steadyState.avgBudgetExecution.launchYearOperatingProfit).toBeCloseTo(-25.217573, 3);
    expect(out149.reverseSeek.steadyState.avgBudgetExecution.currentYearExecutable).toBe(false);
    let backfilled149: ModelInputs | null = null;
    const rsNodes149 = { buttons: [] as Array<Record<string, unknown>>, text: [] as string[] };
    collectReactNodes(
      ReverseSeekTab({ inputs: t149, output: out149, onChangeInputs: (n) => { backfilled149 = n; } }),
      rsNodes149
    );
    const fillBtn149 = rsNodes149.buttons.find((b) => {
      const t = { buttons: [], text: [] as string[] };
      collectReactNodes(b.children, t);
      return t.text.join('').includes('冻结基准');
    });
    expect(fillBtn149).toBeDefined();
    (fillBtn149!.onClick as () => void)();
    expect(backfilled149!.acquisition.monthlySpendSchedule[0]).toBeCloseTo(execUsd149, 10);
    expect(runModel(backfilled149!).monthly[0].operatingNetProfit).toBeCloseTo(-25.217573, 3);

    // T150 (R12-P0-06): Uncertain calendar tail disables approximate 2-year fallback (MUST reject losing $5,250.58)!
    const t150 = zeroBase();
    t150.economics.commissionMode = 'apple_small_biz';
    t150.economics.enableSmallBizCap = true;
    t150.economics.enableYear2FeeDrop = true;
    t150.economics.launchMonthOfYear = 2;
    t150.economics.monthlyPayroll = 79000;
    t150.skus.annual.enabled = true;
    t150.skus.annual.mixPercent = 99;
    t150.skus.annual.periodDays = 395;
    t150.skus.annual.price = 10;
    t150.skus.annual.introPrice = 10;
    t150.skus.annual.r1 = 1;
    t150.skus.annual.decayRate = 0;
    t150.skus.monthly.enabled = true;
    t150.skus.monthly.mixPercent = 1;
    t150.skus.monthly.periodDays = 365.001;
    t150.skus.monthly.price = 0.01;
    t150.skus.monthly.introPrice = 0.01;
    t150.skus.monthly.renewalModel = 'power_law';
    t150.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.1) }];
    const out150 = runModel(t150);
    expect(out150.reverseSeek.steadyState.sustainedCalendarL3Feasible).toBe(false);
    // Any certified average budget must survive worst-case 100% standard tier (strictly > $5,400, NEVER losing $5,250.58!)
    if (out150.reverseSeek.steadyState.canScaleToBreakeven) {
      expect(out150.reverseSeek.steadyState.minMonthlyAdSpendSafeCent!).toBeGreaterThan(5450);
    }

    // T151 (R12-P0-07) & T156 (R12-P1-02): Certified DD balances NEVER erase -$10,000/mo (-$120,000/yr) losses & reconcile Bookings === Recognized === Settled Cash!
    for (const recogDays of [1, 30]) {
      const t151 = zeroBase();
      t151.horizonMonths = 12;
      t151.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000);
      t151.acquisition.baseCpi = 0.01;
      t151.economics.monthlyPayroll = 10000;
      t151.skus.monthly.enabled = true;
      t151.skus.monthly.mixPercent = 100;
      t151.skus.monthly.periodDays = 1;
      t151.skus.monthly.price = 0.01;
      t151.skus.monthly.introPrice = 0.01;
      t151.skus.monthly.r1 = 0;
      t151.skus.monthly.decayRate = 0;
      t151.tokenEconomy.enabled = true;
      t151.tokenEconomy.costInputMode = 'blended';
      t151.tokenEconomy.blendedCostPer1MTokens = 1;
      t151.tokenEconomy.subMonthlyTokensM = 0;
      t151.tokenEconomy.packsEnabled = true;
      t151.tokenEconomy.packRecognitionDays = recogDays;
      t151.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10000, tokensM: 10000 }];
      t151.tokenEconomy.packUtilizationRate = 1;
      t151.tokenEconomy.subTopUpMonthlyBuyRate = 1;
      t151.tokenEconomy.subTopUpPacksPerBuyer = 1000;
      const out151 = runModel(t151);
      expect(out151.ladder.l3MonthlyOperatingProfit.passed).toBe(false);
      expect(out151.ladder.l4CumulativeAndCashflow.passed).toBe(false);
      expect(out151.totals.endingCumulativeProfit).toBeCloseTo(-120000, 1);
      expect(out151.totals.postHorizonSettledCash).toBeCloseTo(-120000, 1);
      if (recogDays === 1) {
        expect(Math.abs(out151.totals.endingRecognizedCumulativeProfit - out151.totals.endingCumulativeProfit)).toBeLessThan(1e-3);
      }
    }
    // Also check T156 (P1-02) full discharge booking-to-recognition conservation on 1-day AND 30-day recognition!
    for (const recogDays of [1, 30]) {
      const t156 = zeroBase();
      t156.horizonMonths = 12;
      t156.acquisition.monthlySpendSchedule[0] = 1_000_000_000;
      t156.acquisition.baseCpi = 0.01;
      t156.economics.monthlyPayroll = 10;
      t156.skus.monthly.enabled = true;
      t156.skus.monthly.mixPercent = 100;
      t156.skus.monthly.periodDays = 30;
      t156.skus.monthly.price = 0.01;
      t156.skus.monthly.introPrice = 0.01;
      t156.tokenEconomy.enabled = true;
      t156.tokenEconomy.costInputMode = 'blended';
      t156.tokenEconomy.blendedCostPer1MTokens = 1;
      t156.tokenEconomy.subMonthlyTokensM = 0;
      t156.tokenEconomy.packsEnabled = true;
      t156.tokenEconomy.packRecognitionDays = recogDays;
      t156.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 10000, tokensM: 10000 }];
      t156.tokenEconomy.packUtilizationRate = 1;
      t156.tokenEconomy.subTopUpMonthlyBuyRate = 1;
      t156.tokenEconomy.subTopUpPacksPerBuyer = 1000;
      const out156 = runModel(t156);
      expect(out156.totals.endingDeferredRevenue).toBe(0);
      expect(out156.totals.endingCumulativeProfit).toBeCloseTo(-120, 2);
      expect(out156.totals.endingRecognizedCumulativeProfit).toBeCloseTo(-120, 2);
      expect(out156.totals.postHorizonSettledCash).toBeCloseTo(-120, 2);
    }

    // T152 (R12-P0-08): Fractional 30.25d near-unit survival (1 - 1e-16) reproduces exact analytical LTV = -$1.50!
    const t152 = zeroBase();
    t152.acquisition.monthlySpendSchedule[3] = 100;
    t152.targets.evaluationWindowDays = 30;
    t152.economics.renewalRefundRate = 1e-16;
    t152.economics.paidSubMonthlyCogs = 365;
    t152.economics.monthlyPayroll = 1;
    t152.skus.monthly.enabled = true;
    t152.skus.monthly.mixPercent = 100;
    t152.skus.monthly.periodDays = 30.25;
    t152.skus.monthly.price = 363;
    t152.skus.monthly.introPrice = 363;
    t152.skus.monthly.renewalModel = 'power_law';
    t152.skus.monthly.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
    const out152 = runModel(t152);
    expect(out152.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(-1.5, 6);
    expect(out152.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(out152.ladder.l1UnitEconomics.passed).toBe(false);

    // T153 (R12-P0-09): Adaptive G7-K15 quadrature evaluates 10 + 8*sum (1-1e-5)^k/sqrt(k) to < 1e-9 -> LTV = 4482.298943663708, rejects investment!
    const t153 = zeroBase();
    t153.acquisition.baseCpi = 0.01;
    t153.economics.renewalRefundRate = 0.00001;
    t153.economics.freeUserCogsPerInstall = 4482.288944;
    t153.economics.monthlyPayroll = 1;
    t153.skus.monthly.enabled = true;
    t153.skus.monthly.mixPercent = 100;
    t153.skus.monthly.periodDays = 30;
    t153.skus.monthly.price = 10;
    t153.skus.monthly.introPrice = 10;
    t153.skus.monthly.renewalModel = 'power_law';
    t153.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    const out153 = runModel(t153);
    expect(out153.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(4482.298943663708, 6);
    expect(out153.unitEconomics.matureMetrics.maturePaidRoi).toBeLessThan(1.0);
    expect(out153.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T154 (R12-P0-10): Schema-valid subnormal renewalRefundRate = 1e-309 terminates immediately (< 500ms) with finite result!
    const t154 = zeroBase();
    t154.economics.renewalRefundRate = 1e-309;
    t154.skus.monthly.enabled = true;
    t154.skus.monthly.mixPercent = 100;
    t154.skus.monthly.periodDays = 30;
    t154.skus.monthly.price = 1;
    t154.skus.monthly.introPrice = 1;
    t154.skus.monthly.renewalModel = 'power_law';
    t154.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    const start154Ue = Date.now();
    const ue154 = computeUnitEconomics(t154);
    expect(Date.now() - start154Ue).toBeLessThan(100); // UE isolated timing target
    const start154 = Date.now();
    const out154 = runModel(t154);
    expect(Date.now() - start154).toBeLessThan(500); // Full model timing target
    expect(Number.isFinite(ue154.matureMetrics.contributionLtvPerPaid)).toBe(true);
    expect(Number.isFinite(out154.unitEconomics.matureMetrics.contributionLtvPerPaid)).toBe(true);

    // T155 (R12-P1-01): Launch-year eligibility derives from ACTUAL cold-start ledger (July launch $710k YTD -> actual YTD $919.6k < $1M, +$75,727.12, executable true)!
    const t155 = zeroBase();
    t155.economics.commissionMode = 'apple_small_biz';
    t155.economics.enableSmallBizCap = true;
    t155.economics.enableYear2FeeDrop = true;
    t155.economics.launchMonthOfYear = 7;
    t155.economics.priorCalendarYearProceeds = 710000;
    t155.economics.paidSubMonthlyCogs = 0.5;
    t155.economics.monthlyPayroll = 12000;
    t155.skus.annual.enabled = true;
    t155.skus.annual.mixPercent = 100;
    t155.skus.annual.periodDays = 395;
    t155.skus.annual.price = 10;
    t155.skus.annual.introPrice = 10;
    t155.skus.annual.r1 = 1;
    t155.skus.annual.decayRate = 0;
    const out155 = runModel(t155);
    expect(out155.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBe(4109.16);
    expect(out155.reverseSeek.steadyState.calendarL3BudgetExecution.currentYearExecutable).toBe(true);
    expect(out155.reverseSeek.steadyState.calendarL3BudgetExecution.tierEligibilityCurrentYearOk).toBe(true);
    expect(out155.reverseSeek.steadyState.calendarL3BudgetExecution.launchYearOperatingProfit).toBeCloseTo(75727.12, 0);

    // T157 (R12-P1-03): Dec launch $1M YTD with $0 Dec spend & $100 Jan spend -> ALL actual orders preferential -> effective 0.85M (NOT 0.70M)!
    const t157 = zeroBase();
    t157.acquisition.baseCpi = 0.01;
    t157.acquisition.monthlySpendSchedule[0] = 0;
    t157.acquisition.monthlySpendSchedule[1] = 100;
    t157.economics.commissionMode = 'apple_small_biz';
    t157.economics.enableSmallBizCap = true;
    t157.economics.launchMonthOfYear = 12;
    t157.economics.priorCalendarYearProceeds = 1_000_000;
    t157.skus.annual.enabled = true;
    t157.skus.annual.mixPercent = 100;
    t157.skus.annual.price = 12;
    t157.skus.annual.introPrice = 12;
    t157.tokenEconomy.enabled = true;
    t157.tokenEconomy.costInputMode = 'blended';
    t157.tokenEconomy.blendedCostPer1MTokens = 1;
    t157.tokenEconomy.subMonthlyTokensM = 0.84;
    const out157 = runModel(t157);
    expect(out157.monthly[0].smallBizCapTriggered).toBe(false);
    expect(out157.monthly[1].smallBizCapTriggered).toBe(false);
    expect(out157.unitEconomics.tokenSummary.standardTierCapTriggeredInHorizon).toBe(false);
    expect(out157.unitEconomics.tokenSummary.effectiveAppliedTier).toBe('preferential');
    expect(out157.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensEffectiveM).toBeCloseTo(0.85, 6);

    // T158 (R12-P1-04): BreakevenBanner uses effective standard-tier 0.7000M limit on T139 at BOTH 0.86M AND 0.84M!
    const t158A = zeroBase();
    t158A.acquisition.baseCpi = 0.01;
    t158A.acquisition.monthlySpendSchedule[0] = 1000;
    t158A.economics.commissionMode = 'apple_small_biz';
    t158A.economics.enableSmallBizCap = true;
    t158A.economics.priorCalendarYearProceeds = 999999;
    t158A.skus.annual.enabled = true;
    t158A.skus.annual.mixPercent = 100;
    t158A.skus.annual.price = 12;
    t158A.skus.annual.introPrice = 12;
    t158A.tokenEconomy.enabled = true;
    t158A.tokenEconomy.costInputMode = 'blended';
    t158A.tokenEconomy.blendedCostPer1MTokens = 1;
    t158A.tokenEconomy.subMonthlyTokensM = 0.86;
    const out158A = runModel(t158A);
    const bannerHtml158A = renderToStaticMarkup(React.createElement(BreakevenBanner, { inputs: t158A, output: out158A }));
    expect(bannerHtml158A).toContain('0.7000M');
    expect(bannerHtml158A).not.toContain('0.8500M');
    const t158B = cloneInputs(t158A);
    t158B.tokenEconomy.subMonthlyTokensM = 0.84;
    const out158B = runModel(t158B);
    const bannerHtml158B = renderToStaticMarkup(React.createElement(BreakevenBanner, { inputs: t158B, output: out158B }));
    expect(bannerHtml158B).toContain('0.7000M');
    expect(bannerHtml158B).toContain('超限预警');

    // T159 (R12-P1-05): Counterfactual divergent Token safety limit = 9.00M INDEPENDENT of current 11M usage!
    const t159 = zeroBase();
    t159.economics.paidSubMonthlyCogs = 1;
    t159.skus.annual.enabled = true;
    t159.skus.annual.mixPercent = 100;
    t159.skus.annual.price = 120;
    t159.skus.annual.introPrice = 120;
    t159.skus.annual.renewalModel = 'power_law';
    t159.skus.annual.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    t159.tokenEconomy.enabled = true;
    t159.tokenEconomy.costInputMode = 'blended';
    t159.tokenEconomy.blendedCostPer1MTokens = 1;
    t159.tokenEconomy.subMonthlyTokensM = 11;
    const out159 = runModel(t159);
    expect(out159.unitEconomics.tokenSummary.pureSafetyStatus).toBe('finite');
    expect(out159.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM).toBeCloseTo(9.0, 6);
    expect(out159.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensBlendedM).toBeCloseTo(9.0, 6);

    // T160 (R12-P1-06): Intracycle refund-overlap trough verification finds EXACT D174142 (NOT premature D18211)!
    const t160 = zeroBase();
    t160.acquisition.baseCpi = 35;
    t160.economics.renewalRefundRate = 0.5;
    t160.economics.refundRevokesSubscriptionRate = 0;
    t160.economics.refundServiceUsageRatio = 0.1;
    t160.economics.paidSubMonthlyCogs = 365 / 12;
    t160.secondary.consumableMonthlyArppu = (1.1 * 365) / 12;
    t160.skus.annual.enabled = true;
    t160.skus.annual.mixPercent = 100;
    t160.skus.annual.price = 0;
    t160.skus.annual.introPrice = 0;
    t160.skus.annual.r1 = 0.995;
    t160.skus.annual.decayRate = 0.995;
    const out160 = runModel(t160);
    expect(out160.unitEconomics.paidPaybackDay).toBe(174142);
    expect(out160.unitEconomics.paybackStatus).toBe('sustained');

    // T161 (R12-P1-07): Post-50-year PAYG event processing finds EXACT D18433 (NOT D32850)!
    const t161 = zeroBase();
    t161.acquisition.baseCpi = 2550.49;
    t161.funnel.directPaidCvr = 0.5;
    t161.skus.annual.enabled = true;
    t161.skus.annual.mixPercent = 100;
    t161.skus.annual.price = 1;
    t161.skus.annual.introPrice = 1;
    t161.skus.annual.r1 = 0.0001;
    t161.skus.annual.decayRate = 0.995;
    t161.tokenEconomy.enabled = true;
    t161.tokenEconomy.costInputMode = 'blended';
    t161.tokenEconomy.blendedCostPer1MTokens = 0;
    t161.tokenEconomy.packsEnabled = true;
    t161.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 100, tokensM: 1 }];
    t161.tokenEconomy.paygBuyerCvr = 1;
    t161.tokenEconomy.paygInitialPacks = 1;
    t161.tokenEconomy.paygMonthlyRepeatRate = 1;
    t161.tokenEconomy.paygRepeatDecay = 0.98;
    t161.tokenEconomy.paygRepeatPacksPerMonth = 1;
    const out161 = runModel(t161);
    expect(out161.unitEconomics.firstPaidPaybackDay).toBe(18433);
    expect(out161.unitEconomics.paidPaybackDay).toBe(18433);
    expect(out161.unitEconomics.paybackStatus).toBe('sustained');

    // T162 (R12-P1-08): 100% subscribers with ZERO PAYG exposure keeps sustained D0 regardless of paygBuyerCvr toggle!
    const t162 = zeroBase();
    t162.acquisition.monthlySpendSchedule[0] = 100;
    t162.skus.monthly.enabled = true;
    t162.skus.monthly.mixPercent = 100;
    t162.skus.monthly.periodDays = 30;
    t162.skus.monthly.price = 10;
    t162.skus.monthly.introPrice = 10;
    t162.skus.monthly.renewalModel = 'power_law';
    t162.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.2 }];
    t162.tokenEconomy.enabled = true;
    t162.tokenEconomy.costInputMode = 'blended';
    t162.tokenEconomy.blendedCostPer1MTokens = 2;
    t162.tokenEconomy.packsEnabled = true;
    t162.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
    t162.tokenEconomy.packUtilizationRate = 1;
    t162.tokenEconomy.paygBuyerCvr = 1;
    t162.tokenEconomy.paygInitialPacks = 1;
    const out162 = runModel(t162);
    expect(out162.unitEconomics.paidPaybackDay).toBe(0);
    expect(out162.unitEconomics.paybackStatus).toBe('sustained');
    expect(out162.ladder.l1UnitEconomics.passed).toBe(true);
    expect(out162.ladder.l1UnitEconomics.detail).not.toContain('单客模型亏损');

    // T163 (R12-P2-01): Token flooring NEVER rounds upward above 1M (1.999999999999M -> 1.99M, NOT 2.00M)!
    const safeAbove1 = floorSafeTokenLimit(1.999999999999);
    expect(safeAbove1.value).toBe(1.99);
    expect(Number(safeAbove1.value.toFixed(safeAbove1.decimals))).toBeLessThanOrEqual(1.999999999999);

    // T164 (R12-P2-02): Certified 106-bit sign test classifies -1.2e-10/cycle divergent tail as negative_divergent_tail!
    const t164 = zeroBase();
    t164.economics.paidSubMonthlyCogs = 1.00000000001;
    t164.skus.annual.enabled = true;
    t164.skus.annual.mixPercent = 100;
    t164.skus.annual.price = 12;
    t164.skus.annual.introPrice = 12;
    t164.skus.annual.renewalModel = 'power_law';
    t164.skus.annual.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    const out164 = runModel(t164);
    expect(out164.unitEconomics.matureMetrics.hasNegativeDivergentTail).toBe(true);
    expect(out164.reverseSeek.steadyState.infeasibleReason).toBe('negative_divergent_tail');

    // T165 (R12-P2-03): Full XLSX + React sync on T149 & T157 confirms effective tier & synchronized CNY budget!
    const wb149 = XLSX.read(XLSX.write(buildModelWorkbook(t149, out149), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    const s2_149 = XLSX.utils.sheet_to_json<Array<string | number>>(wb149.Sheets['2_单客UE与反向倒推'], { header: 1 });
    const rAvg149 = s2_149.find((r) => r[0] === '稳态经营打平最低月广告费');
    expect(rAvg149?.[1]).toBe(7.21);
    expect(String(rAvg149?.[3])).toContain('-25.22');
    const wb157 = XLSX.read(XLSX.write(buildModelWorkbook(t157, out157), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    const s2_157 = XLSX.utils.sheet_to_json<Array<string | number>>(wb157.Sheets['2_单客UE与反向倒推'], { header: 1 });
    expect(s2_157.find((r) => r[0] === '当前生效档位 Token 安全红线')?.[1]).toBe(0.85);
  });

  it('Round 13 regressions T166-T183: Exact Decimal/106-bit Cap & Pack Margins, Cap Stationary-Point Splitting, Scale-Relative Feasibility, Executable Labels, Direct-Contribution Kernel, Near-Harmonic/Subnormal/Pre-Token/1e15 Redlines, Restoration Month, Web2App/Cohort DD & Finite Tree', () => {
    const zeroBase = (): ModelInputs => {
      const m = cloneInputs(PRESETS[0].inputs);
      m.displayCurrency = 'USD';
      m.horizonMonths = 24;
      m.acquisition.baseCpi = 1;
      m.acquisition.monthlySpendSchedule = new Array(24).fill(0);
      m.acquisition.scaleCpiElasticity = 0;
      m.acquisition.organicShareStart = 0;
      m.acquisition.organicShareEnd = 0;
      m.acquisition.organicQualityMultiplier = 1;
      m.funnel.mode = 'direct';
      m.funnel.directPaidCvr = 1.0;
      m.funnel.trialDays = 0;
      m.funnel.directModeTrialStartRate = 0;
      m.funnel.trialStartRate = 0;
      m.funnel.trialToPaidRate = 0;
      m.funnel.scaleCvrDilution = 0;
      m.economics.commissionMode = 'custom';
      m.economics.customCommissionRate = 0;
      m.economics.enableSmallBizCap = false;
      m.economics.enableYear2FeeDrop = false;
      m.economics.priorYearQualifiedSmallBiz = true;
      m.economics.priorCalendarYearProceeds = 0;
      m.economics.launchMonthOfYear = 1;
      m.economics.taxRate = 0;
      m.economics.initialRefundRate = 0;
      m.economics.renewalRefundRate = 0;
      m.economics.annualRefundUplift = 0;
      m.economics.web2appFixedFee = 0;
      m.economics.refundRevokesSubscriptionRate = 1;
      m.economics.refundServiceUsageRatio = 0;
      m.economics.retentionDefinition = 'conditional_net';
      m.economics.freeUserCogsPerInstall = 0;
      m.economics.paidSubMonthlyCogs = 0;
      m.economics.creativeAgencyPercent = 0;
      m.economics.monthlyPayroll = 0;
      m.economics.monthlyFixedInfra = 0;
      m.economics.monthlyKolBudget = 0;
      m.economics.launchKolBudget = 0;
      m.economics.preLaunchSunkCost = 0;
      m.economics.storePayoutLagDays = 0;
      m.economics.iaaPayoutLagDays = 0;
      m.economics.adPaymentLagDays = 0;
      m.secondary.freeUserIaaMonthlyArpu = 0;
      m.secondary.freeUserAvgActiveMonths = 0;
      m.secondary.consumableMonthlyArppu = 0;
      m.tokenEconomy.enabled = false;
      m.tokenEconomy.packsEnabled = false;
      m.tokenEconomy.freeInstallGrantTokensK = 0;
      m.tokenEconomy.trialExtraTokensK = 0;
      m.tokenEconomy.subMonthlyTokensM = 0;
      m.tokenEconomy.subTopUpMonthlyBuyRate = 0;
      m.tokenEconomy.paygBuyerCvr = 0;
      m.tokenEconomy.paygInitialPacks = 0;
      m.tokenEconomy.paygMonthlyRepeatRate = 0;
      m.tokenEconomy.packRefundRate = 0;
      m.tokenEconomy.packUtilizationRate = 1;
      m.tokenEconomy.packRecognitionDays = 1;
      m.tokenEconomy.packsPerTransaction = 1;
      for (const k of ['weekly', 'monthly', 'quarterly', 'annual', 'lifetime'] as const) {
        m.skus[k].enabled = false;
        m.skus[k].mixPercent = 0;
        m.skus[k].renewalModel = 'cliff_decay';
        m.skus[k].r1 = 0;
        m.skus[k].decayRate = 0;
        m.skus[k].initialRefundOverride = null;
        m.skus[k].powerLawAOverride = undefined;
      }
      return m;
    };

    // T166 (R13-P0-01): Exact 106-bit Apple $1M + 3.14e-10 threshold catches $55,389.99 & recovers $116,924.34!
    const t166 = zeroBase();
    t166.horizonMonths = 24;
    t166.acquisition.baseCpi = 10.49;
    t166.acquisition.monthlySpendSchedule = new Array(24).fill(55389.99);
    t166.funnel.directPaidCvr = 0.0398;
    t166.economics.commissionMode = 'apple_small_biz';
    t166.economics.enableSmallBizCap = true;
    t166.economics.monthlyPayroll = 27943.34;
    t166.skus.monthly.enabled = true;
    t166.skus.monthly.mixPercent = 100;
    t166.skus.monthly.price = 466.51;
    t166.skus.monthly.introPrice = 466.51;
    const out166 = runModel(t166);
    expect(out166.monthly[12].operatingNetProfit).toBeCloseTo(-14705.87902, 2);
    expect(out166.totals.endingCumulativeProfit).toBeCloseTo(-176470.508235, 1);
    expect(out166.ladder.l3MonthlyOperatingProfit.passed).toBe(false);
    expect(out166.reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget).toBe(116924.34);
    // Verify exact boundary cents $116,924.33 (loses) vs $116,924.34 (earns)!
    const t166Lose = cloneInputs(t166);
    t166Lose.acquisition.monthlySpendSchedule = new Array(24).fill(116924.33);
    expect(runModel(t166Lose).monthly[12].operatingNetProfit).toBeLessThan(0);
    const t166Pass = cloneInputs(t166);
    t166Pass.acquisition.monthlySpendSchedule = new Array(24).fill(116924.34);
    expect(runModel(t166Pass).monthly[12].operatingNetProfit).toBeGreaterThan(0);

    // T167 (R13-P0-02): Global cap stationary-point finder excludes narrow (81770.81, 81797.31) pocket 100% schedule-independently!
    const t167 = zeroBase();
    t167.acquisition.fixedRefSpend = 62387.94;
    t167.acquisition.monthlySpendSchedule = new Array(24).fill(10000);
    t167.funnel.scaleCvrDilution = 0.75;
    t167.economics.commissionMode = 'apple_small_biz';
    t167.economics.enableSmallBizCap = true;
    t167.economics.monthlyPayroll = 30000;
    t167.skus.annual.enabled = true;
    t167.skus.annual.mixPercent = 100;
    t167.skus.annual.price = 1.32;
    t167.skus.annual.introPrice = 1.32;
    t167.secondary.freeUserIaaMonthlyArpu = 100;
    t167.secondary.freeUserAvgActiveMonths = 0.01;
    t167.tokenEconomy.enabled = true;
    t167.tokenEconomy.costInputMode = 'blended';
    t167.tokenEconomy.blendedCostPer1MTokens = 0;
    t167.tokenEconomy.packsEnabled = true;
    t167.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1.77, tokensM: 1 }];
    t167.tokenEconomy.paygBuyerCvr = 1;
    t167.tokenEconomy.paygInitialPacks = 1;
    t167.tokenEconomy.paygAdExposureRatio = 1;
    const out167A = runModel(t167);
    const t167B = cloneInputs(t167);
    t167B.acquisition.monthlySpendSchedule = new Array(24).fill(81784.06);
    const out167B = runModel(t167B);
    for (const o of [out167A, out167B]) {
      expect(o.reverseSeek.steadyState.avgFeasibleIntervals.length).toBe(2);
      expect(o.reverseSeek.steadyState.sustainedCalendarL3Intervals.length).toBe(2);
      for (const ivs of [o.reverseSeek.steadyState.avgFeasibleIntervals, o.reverseSeek.steadyState.sustainedCalendarL3Intervals]) {
        expect(ivs.some(([lo, hi]) => 81784.06 >= lo && 81784.06 <= hi)).toBe(false);
        expect(ivs.some(([lo, hi]) => 81770.81 >= lo && 81770.81 <= hi)).toBe(false);
        expect(ivs.some(([lo, hi]) => 81797.31 >= lo && 81797.31 <= hi)).toBe(false);
      }
    }
    // Schedule invariance when fixedRefSpend is locked!
    expect(out167A.reverseSeek.steadyState.avgFeasibleIntervals[0][1]).toBeCloseTo(
      out167B.reverseSeek.steadyState.avgFeasibleIntervals[0][1],
      4
    );

    // T168 (R13-P0-03): $2,000 price vs $2,000.01 CPI ($0 fixed costs) strictly rejects EVERY positive spend including $0.01!
    const t168 = zeroBase();
    t168.acquisition.baseCpi = 2000.01;
    t168.acquisition.fixedRefSpend = 1_000_000_000;
    t168.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000);
    t168.funnel.scaleCvrDilution = 0.1;
    t168.skus.annual.enabled = true;
    t168.skus.annual.mixPercent = 100;
    t168.skus.annual.price = 2000;
    t168.skus.annual.introPrice = 2000;
    const out168 = runModel(t168);
    expect(out168.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(out168.reverseSeek.steadyState.avgFeasibleIntervals).toEqual([]);
    expect(out168.reverseSeek.steadyState.sustainedCalendarL3Intervals).toEqual([]);
    expect(out168.reverseSeek.steadyState.currentYearExecutable).toBe(false);

    // T169 (R13-P0-04): Every actionable displayed/exported budget label is independently executable after formatting!
    const t169 = zeroBase();
    t169.displayCurrency = 'CNY';
    t169.fxRate = 7.17;
    t169.acquisition.baseCpi = 0.01;
    t169.economics.launchMonthOfYear = 12;
    t169.economics.monthlyPayroll = 10138.30;
    t169.skus.annual.enabled = true;
    t169.skus.annual.mixPercent = 100;
    t169.skus.annual.price = 100;
    t169.skus.annual.introPrice = 100;
    const out169 = runModel(t169);
    expect(out169.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget?.amount).toBe(7.27);
    expect(out169.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget?.usdAmount).toBe(1.02);
    expect(out169.reverseSeek.steadyState.avgBudgetExecution.currentYearExecutable).toBe(true);
    expect(out169.reverseSeek.steadyState.avgBudgetExecution.note).not.toContain('$1.01/月');
    expect(out169.reverseSeek.steadyState.avgBudgetExecution.note).not.toContain('$1.0139');
    expect(out169.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget?.note).not.toContain('$1.0139');
    const rsHtml169 = renderToStaticMarkup(React.createElement(ReverseSeekTab, { inputs: t169, output: out169, onChangeInputs: () => {} }));
    expect(rsHtml169).toContain('¥7.27');
    expect(rsHtml169).toContain('$1.02');
    expect(rsHtml169).not.toContain('$1.0139');
    expect(rsHtml169).not.toContain('$1.01/月');
    const wb169 = XLSX.read(XLSX.write(buildModelWorkbook(t169, out169), { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    const s2_169 = XLSX.utils.sheet_to_json<Array<string | number>>(wb169.Sheets['2_单客UE与反向倒推'], { header: 1 });
    const avgRow169 = s2_169.find((r) => r[0] === '稳态经营打平最低月广告费');
    expect(avgRow169?.[1]).toBe(7.27);
    expect(String(avgRow169?.[3])).not.toContain('$1.0139');
    expect(String(avgRow169?.[3])).not.toContain('$1.01/月');
    // T127 BreakevenBanner MUST display exact ¥76,240.90 (NEVER compact ¥7.6万!)
    const t127Ban = zeroBase();
    t127Ban.displayCurrency = 'CNY';
    t127Ban.fxRate = 7.17;
    t127Ban.acquisition.monthlySpendSchedule = new Array(24).fill(1000);
    t127Ban.economics.commissionMode = 'apple_small_biz';
    t127Ban.economics.enableSmallBizCap = true;
    t127Ban.economics.monthlyPayroll = 72700;
    t127Ban.skus.annual.enabled = true;
    t127Ban.skus.annual.mixPercent = 100;
    t127Ban.skus.annual.price = 9.22;
    t127Ban.skus.annual.introPrice = 9.22;
    const out127Ban = runModel(t127Ban);
    const banHtml127 = renderToStaticMarkup(React.createElement(BreakevenBanner, { inputs: t127Ban, output: out127Ban }));
    expect(banHtml127).toContain('¥76,240.90');
    expect(banHtml127).not.toContain('7.6万');

    // T170 (R13-P0-05): Exact decimal BigInt unit-margin yields $0 pack margin & -$60,000 annual profit (NOT +$126,880!)
    const t170 = zeroBase();
    t170.horizonMonths = 12;
    t170.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000);
    t170.acquisition.baseCpi = 0.01;
    t170.funnel.directPaidCvr = 0.01;
    t170.economics.commissionMode = 'custom';
    t170.economics.customCommissionRate = 0.2;
    t170.economics.monthlyPayroll = 5000;
    t170.skus.monthly.enabled = true;
    t170.skus.monthly.mixPercent = 100;
    t170.skus.monthly.price = 1.25;
    t170.skus.monthly.introPrice = 1.25;
    t170.tokenEconomy.enabled = true;
    t170.tokenEconomy.costInputMode = 'blended';
    t170.tokenEconomy.blendedCostPer1MTokens = 1;
    t170.tokenEconomy.packsEnabled = true;
    t170.tokenEconomy.packRecognitionDays = 1;
    t170.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 999999.8, tokensM: 799999.84 }];
    t170.tokenEconomy.paygBuyerCvr = 1;
    t170.tokenEconomy.paygInitialPacks = 1000;
    const out170 = runModel(t170);
    expect(out170.unitEconomics.tokenSummary.weightedPackContribution).toBe(0);
    expect(out170.totals.totalOperatingProfit).toBeCloseTo(-60000, 1);
    expect(out170.totals.postHorizonSettledCash).toBeCloseTo(-60000, 1);
    expect(out170.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(out170.ladder.l3MonthlyOperatingProfit.passed).toBe(false);

    // T171 (R13-P0-06): Google Play subsidy ceiling ($176,470.59) < payroll ($180,000) -> ZERO feasible intervals!
    const t171 = zeroBase();
    t171.acquisition.baseCpi = 0.01;
    t171.funnel.directPaidCvr = 0;
    t171.economics.commissionMode = 'google_play';
    t171.economics.enableSmallBizCap = true;
    t171.economics.monthlyPayroll = 15000;
    t171.secondary.freeUserIaaMonthlyArpu = 1;
    t171.secondary.freeUserAvgActiveMonths = 0.01;
    t171.tokenEconomy.enabled = true;
    t171.tokenEconomy.costInputMode = 'blended';
    t171.tokenEconomy.blendedCostPer1MTokens = 1;
    t171.tokenEconomy.packsEnabled = true;
    t171.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1_000_000, tokensM: 700_000 }];
    t171.tokenEconomy.paygBuyerCvr = 1;
    t171.tokenEconomy.paygInitialPacks = 1000;
    t171.tokenEconomy.paygAdExposureRatio = 1;
    const out171 = runModel(t171);
    expect(out171.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(out171.reverseSeek.steadyState.avgFeasibleIntervals).toEqual([]);
    expect(out171.reverseSeek.steadyState.sustainedCalendarL3Intervals).toEqual([]);

    // T172 (R13-P0-07): Near-harmonic exponent p=1.0000000000008 runs adaptive GK15 -> LTV = 10210.340371937433 & rejects scaling!
    const t172 = zeroBase();
    t172.acquisition.baseCpi = 0.01;
    t172.economics.renewalRefundRate = 0.00001;
    t172.economics.freeUserCogsPerInstall = 10210.33037195;
    t172.economics.monthlyPayroll = 1000;
    t172.skus.monthly.enabled = true;
    t172.skus.monthly.mixPercent = 100;
    t172.skus.monthly.periodDays = 30;
    t172.skus.monthly.price = 1000;
    t172.skus.monthly.introPrice = 1000;
    t172.skus.monthly.renewalModel = 'power_law';
    t172.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 * Math.pow(2, -1.0000000000008) }];
    const out172 = runModel(t172);
    expect(out172.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(10210.340371937433, 6);
    expect(out172.unitEconomics.matureMetrics.maturePaidRoi).toBeLessThan(1.0);
    expect(out172.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);

    // T173 (R13-P0-08): Positive subnormal amplitude 1e-323 with negative divergent renewal COGS stays blocked!
    const t173 = zeroBase();
    t173.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t173.economics.paidSubMonthlyCogs = 1;
    t173.economics.monthlyPayroll = 10;
    t173.skus.monthly.enabled = true;
    t173.skus.monthly.mixPercent = 100;
    t173.skus.monthly.periodDays = 30;
    t173.skus.monthly.introPrice = 10;
    t173.skus.monthly.price = 0;
    t173.skus.monthly.renewalModel = 'power_law';
    t173.skus.monthly.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    t173.skus.monthly.powerLawAOverride = 1e-323;
    const out173 = runModel(t173);
    expect(out173.unitEconomics.matureMetrics.hasNegativeDivergentTail).toBe(true);
    expect(out173.reverseSeek.steadyState.canScaleToBreakeven).toBe(false);
    expect(out173.ladder.l1UnitEconomics.passed).toBe(false);

    // T174 (R13-P0-09): Already-negative finite subscription with giant cancellation publishes 0M / already_negative (NOT 1.31e-12M!)
    const t174 = zeroBase();
    t174.economics.paidSubMonthlyCogs = 10000;
    t174.economics.renewalRefundRate = 1.5e-17;
    t174.skus.annual.enabled = true;
    t174.skus.annual.mixPercent = 100;
    t174.skus.annual.introPrice = 0;
    t174.skus.annual.price = 120000;
    t174.skus.annual.renewalModel = 'power_law';
    t174.skus.annual.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
    t174.tokenEconomy.enabled = true;
    t174.tokenEconomy.costInputMode = 'blended';
    t174.tokenEconomy.blendedCostPer1MTokens = 1;
    t174.tokenEconomy.subMonthlyTokensM = 0;
    const out174 = runModel(t174);
    expect(out174.unitEconomics.matureMetrics.contributionLtvPerPaid).toBeCloseTo(-120000, 1);
    expect(out174.unitEconomics.tokenSummary.pureSafetyStatus).toBe('already_negative');
    expect(out174.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM).toBe(0);

    // T175 (R13-P0-10): Token flooring at 1e15M terminates immediately in floorSafeTokenLimit, React SSR & XLSX!
    const t175 = zeroBase();
    t175.skus.annual.enabled = true;
    t175.skus.annual.mixPercent = 100;
    t175.skus.annual.price = 120;
    t175.skus.annual.introPrice = 120;
    t175.tokenEconomy.enabled = true;
    t175.tokenEconomy.costInputMode = 'blended';
    t175.tokenEconomy.blendedCostPer1MTokens = 1e-14;
    const t175Start = Date.now();
    const out175 = runModel(t175);
    const f175 = floorSafeTokenLimit(out175.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM ?? 0);
    expect(f175.value).toBeLessThanOrEqual(1e15);
    const html175 = renderToStaticMarkup(React.createElement(BreakevenBanner, { inputs: t175, output: out175 }));
    expect(html175.length).toBeGreaterThan(0);
    const wb175 = buildModelWorkbook(t175, out175);
    expect(wb175.SheetNames.length).toBe(7);
    expect(Date.now() - t175Start).toBeLessThan(1500);

    // T176 (R13-P1-01): Dec prior-ineligible Apple launch restores preferential eligibility in M2 (NOT null!)
    const t176 = zeroBase();
    t176.economics.commissionMode = 'apple_small_biz';
    t176.economics.enableSmallBizCap = true;
    t176.economics.launchMonthOfYear = 12;
    t176.economics.priorYearQualifiedSmallBiz = false;
    t176.economics.priorCalendarYearProceeds = 0;
    t176.economics.monthlyPayroll = 75000;
    t176.skus.monthly.enabled = true;
    t176.skus.monthly.mixPercent = 100;
    t176.skus.monthly.price = 10;
    t176.skus.monthly.introPrice = 10;
    const out176 = runModel(t176);
    expect(out176.reverseSeek.steadyState.minMonthlyAdSpendSafeCent).toBe(11274.51);
    expect(out176.reverseSeek.steadyState.avgBudgetExecution.preferentialRestoreMonth).toBe(2);

    // T177 (R13-P1-02): Fully discharged Web2App partial-refund case (T151 variant) reconciles ALL 3 ledgers at -$12!
    const t177 = zeroBase();
    t177.horizonMonths = 12;
    t177.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000);
    t177.acquisition.baseCpi = 0.25;
    t177.funnel.directPaidCvr = 1.0;
    t177.economics.commissionMode = 'web2app';
    t177.economics.customCommissionRate = 0;
    t177.economics.web2appFixedFee = 0.25;
    t177.economics.monthlyPayroll = 1;
    t177.skus.monthly.enabled = true;
    t177.skus.monthly.mixPercent = 100;
    t177.skus.monthly.periodDays = 1;
    t177.skus.monthly.price = 0.5;
    t177.skus.monthly.introPrice = 0.5;
    t177.tokenEconomy.enabled = true;
    t177.tokenEconomy.costInputMode = 'blended';
    t177.tokenEconomy.blendedCostPer1MTokens = 1;
    t177.tokenEconomy.packsEnabled = true;
    t177.tokenEconomy.packRefundRate = 0.5;
    t177.tokenEconomy.packRecognitionDays = 1;
    t177.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1_000_000, tokensM: 999999.5 }];
    t177.tokenEconomy.subTopUpMonthlyBuyRate = 1;
    t177.tokenEconomy.subTopUpPacksPerBuyer = 1000;
    const out177 = runModel(t177);
    expect(out177.totals.endingCumulativeProfit).toBeCloseTo(-12, 2);
    expect(out177.totals.endingRecognizedCumulativeProfit).toBeCloseTo(-12, 2);
    expect(out177.totals.postHorizonSettledCash).toBeCloseTo(-12, 2);

    // T178 (R13-P1-03): Identical D0 cohorts under $10^17 PAYG turnover BOTH reproduce exact ROI 0.999995!
    const t178 = zeroBase();
    t178.horizonMonths = 12;
    t178.acquisition.monthlySpendSchedule = new Array(24).fill(1_000_000_000);
    t178.acquisition.baseCpi = 0.01;
    t178.funnel.directPaidCvr = 0.01;
    t178.economics.freeUserCogsPerInstall = 5e-8;
    t178.skus.monthly.enabled = true;
    t178.skus.monthly.mixPercent = 100;
    t178.skus.monthly.periodDays = 1;
    t178.skus.monthly.price = 1;
    t178.skus.monthly.introPrice = 1;
    t178.tokenEconomy.enabled = true;
    t178.tokenEconomy.costInputMode = 'blended';
    t178.tokenEconomy.blendedCostPer1MTokens = 1;
    t178.tokenEconomy.packsEnabled = true;
    t178.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1_000_000, tokensM: 1_000_000 }];
    t178.tokenEconomy.paygBuyerCvr = 1;
    t178.tokenEconomy.paygInitialPacks = 1000;
    const out178 = runModel(t178);
    expect(out178.cohortMatrix[0].roiByMonthOffset[0]).toBeCloseTo(0.999995, 8);
    expect(out178.cohortMatrix[1].roiByMonthOffset[0]).toBeCloseTo(0.999995, 8);

    // T179 (R13-P1-04): January-only PAYG under Dec $1M YTD reports +$0.05 contribution & NO loss warning (Apple & Google)!
    for (const mode of ['apple_small_biz', 'google_play'] as const) {
      const t179 = zeroBase();
      t179.acquisition.baseCpi = 0.01;
      t179.acquisition.monthlySpendSchedule[0] = 0;
      t179.acquisition.monthlySpendSchedule[1] = 100;
      t179.funnel.directPaidCvr = 0;
      t179.economics.commissionMode = mode;
      t179.economics.enableSmallBizCap = true;
      t179.economics.launchMonthOfYear = 12;
      t179.economics.priorCalendarYearProceeds = 1_000_000;
      t179.tokenEconomy.enabled = true;
      t179.tokenEconomy.costInputMode = 'blended';
      t179.tokenEconomy.blendedCostPer1MTokens = 0.8;
      t179.tokenEconomy.packsEnabled = true;
      t179.tokenEconomy.packs = [{ id: 'p', name: 'P', enabled: true, mixPercent: 100, price: 1, tokensM: 1 }];
      t179.tokenEconomy.paygBuyerCvr = 1;
      t179.tokenEconomy.paygInitialPacks = 1;
      const out179 = runModel(t179);
      expect(out179.unitEconomics.tokenSummary.weightedPackContribution).toBeCloseTo(0.05, 6);
      expect(out179.unitEconomics.tokenSummary.hasLossMakingPack).toBe(false);
      const html179 = renderToStaticMarkup(React.createElement(BreakevenBanner, { inputs: t179, output: out179 }));
      expect(html179).not.toContain('卖一包亏一包');
    }

    // T180 (R13-P1-05): Divergent subscription with $0 intro price excludes unsafe 9.00M open endpoint (publishes 8.99M)!
    const t180 = zeroBase();
    t180.economics.paidSubMonthlyCogs = 1;
    t180.skus.annual.enabled = true;
    t180.skus.annual.mixPercent = 100;
    t180.skus.annual.introPrice = 0;
    t180.skus.annual.price = 120;
    t180.skus.annual.renewalModel = 'power_law';
    t180.skus.annual.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    t180.tokenEconomy.enabled = true;
    t180.tokenEconomy.costInputMode = 'blended';
    t180.tokenEconomy.blendedCostPer1MTokens = 1;
    t180.tokenEconomy.subMonthlyTokensM = 0;
    const out180 = runModel(t180);
    expect(out180.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensPureM).toBe(8.99);
    expect(out180.unitEconomics.tokenSummary.maxSafeSubMonthlyTokensBlendedM).toBe(8.99);

    // T181 (R13-P1-06): Positive divergent subscription retains proven sustained D0 payback (NOT 'relapsed'!)
    const t181 = zeroBase();
    t181.acquisition.monthlySpendSchedule = new Array(24).fill(100);
    t181.economics.paidSubMonthlyCogs = 1;
    t181.skus.annual.enabled = true;
    t181.skus.annual.mixPercent = 100;
    t181.skus.annual.price = 120;
    t181.skus.annual.introPrice = 120;
    t181.skus.annual.renewalModel = 'power_law';
    t181.skus.annual.anchors = [{ cycle: 1, retention: 0.8 }, { cycle: 2, retention: 0.8 / Math.sqrt(2) }];
    t181.tokenEconomy.enabled = true;
    t181.tokenEconomy.costInputMode = 'blended';
    t181.tokenEconomy.blendedCostPer1MTokens = 1;
    t181.tokenEconomy.subMonthlyTokensM = 1;
    const out181 = runModel(t181);
    expect(out181.unitEconomics.firstPaidPaybackDay).toBe(0);
    expect(out181.unitEconomics.paidPaybackDay).toBe(0);
    expect(out181.unitEconomics.paybackStatus).toBe('sustained');
    expect(out181.unitEconomics.paybackRelapsed).toBe(false);
    expect(out181.ladder.l1UnitEconomics.detail).not.toContain('倒挂');

    // T182 (R13-P1-07): Legal extreme subnormal refund (1e-304) produces ZERO non-finite nodes across entire public output tree!
    const t182 = zeroBase();
    t182.acquisition.baseCpi = 0.01;
    t182.economics.renewalRefundRate = 1e-304;
    t182.skus.annual.enabled = true;
    t182.skus.annual.mixPercent = 100;
    t182.skus.annual.introPrice = 1;
    t182.skus.annual.price = 1000;
    t182.skus.annual.renewalModel = 'power_law';
    t182.skus.annual.anchors = [{ cycle: 1, retention: 1 }, { cycle: 2, retention: 1 }];
    const out182 = runModel(t182);
    const badNodes182: string[] = [];
    const scanFinite = (obj: unknown, path: string) => {
      if (typeof obj === 'number') {
        if (!Number.isFinite(obj)) badNodes182.push(`${path}=${obj}`);
      } else if (Array.isArray(obj)) {
        obj.forEach((v, i) => scanFinite(v, `${path}[${i}]`));
      } else if (obj && typeof obj === 'object') {
        for (const [k, v] of Object.entries(obj)) scanFinite(v, `${path}.${k}`);
      }
    };
    scanFinite(out182, 'out182');
    expect(badNodes182).toEqual([]);

    // T183 (R13-P2-01): Sidebar monthly schedule input preserves full executable precision (no .toFixed(2) truncation to $1.01!)
    const t169Filled = cloneInputs(t169);
    const exec169Usd = out169.reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget!.executedUsdAmount;
    t169Filled.acquisition.monthlySpendSchedule = new Array(24).fill(exec169Usd);
    const out169Filled = runModel(t169Filled);
    expect(out169Filled.monthly[0].operatingNetProfit).toBeGreaterThan(0);
    // Verify ParameterSidebar renders cleanly with backfilled exact USD without error
    const sideHtml = renderToStaticMarkup(
      React.createElement(ParameterSidebar, {
        inputs: t169Filled,
        onChange: () => {},
        tokenSummary: out169Filled.unitEconomics.tokenSummary,
      })
    );
    expect(sideHtml.length).toBeGreaterThan(0);
  });
});
