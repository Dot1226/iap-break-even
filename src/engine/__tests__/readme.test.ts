import example from '../../../docs/examples/ai-subscription.json';
import { expect, it } from 'vitest';
import { runModel, validateAndSanitizeInputs } from '..';

it.each([
  [2.45, 102.0, null, -1507176, -2168738],
  [2.00, 125.0, 9, -872342, -1682755],
  [1.50, 166.7, 6, 279765, -800785],
])('reproduces the public AI example at CPI %s', (cpi, roi, month, profit, fulfilled) => {
  const input = validateAndSanitizeInputs(structuredClone(example));
  if (!input.ok) throw Error(input.errors.join(', '));
  input.inputs.acquisition.baseCpi = cpi;
  const { ladder, totals } = runModel(input.inputs);
  expect(Number((ladder.l1UnitEconomics.roiAtTarget * 100).toFixed(1))).toBe(roi);
  expect(ladder.l3MonthlyOperatingProfit.sustainedMonth).toBe(month);
  expect(Math.round(totals.endingCumulativeProfit)).toBe(profit);
  expect(Math.round(totals.postFulfillmentCumulativeProfit)).toBe(fulfilled);
  expect(ladder.l4CumulativeAndCashflow.passed).toBe(false);
});
