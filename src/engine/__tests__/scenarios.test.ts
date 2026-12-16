import { expect, it } from 'vitest';
import { cloneInputs, computeUnitEconomics, PRESETS, runModel } from '..';

// Rebuild monthly cash and profit from their separate flows. Include both
// observably unprofitable and profitable cohorts, and validate CPI in the
// full forward model, independent of the lightweight inverse-search path.
for (const preset of PRESETS) {
  for (const horizon of [12, 18, 24] as const) {
    for (const multiplier of [0.6, 1, 1.4]) {
      it(`${preset.id}: ${horizon} months, CPI × ${multiplier}`, () => {
        const inputs = cloneInputs(preset.inputs);
        inputs.acquisition.baseCpi *= multiplier;
        inputs.horizonMonths = horizon;
        const { monthly, reverseSeek } = runModel(inputs);
        expect(monthly).toHaveLength(horizon);
        let cash = -inputs.economics.preLaunchSunkCost;
        let profit = cash;
        for (const m of monthly) {
          cash += m.cashInflow - m.cashOutflow;
          profit += m.netRevenue - m.variableCogs - m.totalMarketingSpend - m.fixedOpex;
          expect(m.cumulativeCashBalance).toBeCloseTo(cash, 5);
          expect(m.cumulativeNetProfit).toBeCloseTo(profit, 5);
        }
        const cap = reverseSeek.maxAllowableCpiPaid;
        if (cap !== null && cap >= 0.01 && cap <= 10000) {
          inputs.acquisition.baseCpi = cap;
          const forward = computeUnitEconomics(inputs);
          expect(forward.targetWindowMetrics.netContributionRoi).toBeCloseTo(inputs.targets.targetNetRoi, 8);
        }
      });
    }
  }
}
