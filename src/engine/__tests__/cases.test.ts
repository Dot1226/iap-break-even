import { expect, it } from 'vitest';
import { cases, loadCase } from '../../cases';
import { runModel, validateAndSanitizeInputs } from '..';

// Public scenario reference points in USD. Keep the input value explicit
// so reordering comparison buttons cannot silently change the example.
const points: [string, number, number, number, number, number, number | null][] = [
  // case, choice, ROI %, cumulative bookings, after fulfillment, funding peak, full payback month
  ['cpi', 2.45, 102.05, -1507176, -2168738, 2327201, null],
  ['cpi', 2, 125.01, -872342, -1682755, 1876872, null],
  ['cpi', 1.5, 166.68, 279765, -800785, 1463078, null],
  ['cpi', 1.1, 227.29, 1955557, 482079, 1210621, 12],
  ['usage', 1.6, 102.05, -1507176, -2168738, 2327201, null],
  ['usage', 2.4, 83.74, -1960785, -2923105, 2923105, null],
  ['usage', 3.2, 65.42, -2414394, -3677473, 3677473, null],
  ['packs', 60, 112.60, -1234972, -1896534, 2054997, null],
  ['packs', 80, 102.05, -1507176, -2168738, 2327201, null],
  ['packs', 100, 91.50, -1779380, -2440941, 2599404, null],
  ['trial', 34, 99.15, -907484, -1081798, 1427612, null],
  ['trial', 44, 124.88, 858222, 636625, 729956, 22],
  ['trial', 50, 140.32, 1917647, 1667679, 549117, 17],
  ['refund', 4.5, 99.15, -907484, -1081798, 1427612, null],
  ['refund', 10, 93.42, -1303729, -1468813, 1656270, null],
  ['refund', 15, 88.21, -1663952, -1820645, 1962398, null],
  ['cash', 7, 99.15, -907484, -1081798, 1094822, null],
  ['cash', 35, 99.15, -907484, -1081798, 1427612, null],
  ['cash', 60, 99.15, -907484, -1081798, 1718458, null],
  ['renewal', 62, 133.62, 992502, 856752, 1279382, 22],
  ['renewal', 72, 146.43, 1956713, 1820878, 1190100, 17],
  ['renewal', 82, 159.24, 2920924, 2785003, 1122143, 14],
  ['scale', 3000, 148.73, 383737, 283938, 420075, 22],
  ['scale', 6000, 148.73, 1534035, 1350993, 459147, 16],
  ['scale', 9000, 148.73, 2503398, 2241928, 511639, 14],
  ['scale', 12000, 148.73, 3362647, 3025668, 576468, 14],
  ['web', 0, 72.28, -3002385, -3009390, 3009390, null],
  ['web', 0.3, 70.35, -3175850, -3182855, 3182855, null],
  ['web', 0.6, 68.41, -3349315, -3356320, 3356320, null],
];

it.each(points)('reproduces %s at %s', (id, v, roi, booked, fulfilled, peak, month) => {
  const example = loadCase('?case=' + id + '&v=' + v)!;
  expect(example.value).toBe(v);
  const x = example.inputs;
  expect(validateAndSanitizeInputs(structuredClone(x)).ok).toBe(true);
  const {ladder, totals} = runModel(x);
  expect(+(ladder.l1UnitEconomics.roiAtTarget * 100).toFixed(2)).toBe(roi);
  expect(Math.round(totals.endingCumulativeProfit)).toBe(booked);
  expect(Math.round(totals.postFulfillmentCumulativeProfit)).toBe(fulfilled);
  expect(Math.round(totals.fullObligationPeakCashBurn)).toBe(peak);
  expect(ladder.l4CumulativeAndCashflow.passed).toBe(month !== null);
  expect(ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth).toBe(month);
});

it('only loads documented variants and isolates each scenario', () => {
  expect(loadCase('?case=unknown')).toBeNull();
  expect(cases.flatMap(c => c.choices.map(v => c.id + ':' + v)).sort())
    .toEqual(points.map(([id,v]) => id + ':' + v).sort());
  loadCase('?case=cpi')!.inputs.acquisition.baseCpi = 900;
  expect(loadCase('?case=cpi&v=900')!.inputs.acquisition.baseCpi).toBe(2.45);
});
