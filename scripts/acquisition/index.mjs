import { project } from '../payback/model.mjs';
import { calculate } from './ceiling.mjs';
export { compareInvestment } from '../invest/model.mjs';
export { summarizeCSV } from './revenuecat.mjs';

const schema = {
  installs: [1, 1e6, true],
  cpi: [0, 1e6],
  conversionPct: [0, 100],
  price: [0, 10000],
  churnPct: [0, 100],
  feePct: [0, 100],
  service: [0, 10000],
  overhead: [0, 1e7],
  upfront: [0, 1e7],
  lagMonths: [0, 24, true],
};

export function payback(input, deadline = 12) {
  if (!Number.isInteger(deadline) || deadline < 1 || deadline > 24)
    throw RangeError('Expected a deadline of 1–24 months');
  if (!input || Object.keys(input).some((k) => !Object.hasOwn(schema, k)))
    throw TypeError('Check scenario fields');
  const args = Object.entries(schema).map(([key, [min, max, integer]]) => {
    const n = input[key];
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n)))
      throw RangeError('Invalid or missing ' + key);
    return n;
  });
  const [vol, , conv, price, churnPct, feePct, unit, overhead, upfront, lagMonths] = args;
  const result = project(args);
  const month = result.milestones[2];
  const maxCpiCents = calculate(
    deadline,
    vol,
    price,
    conv,
    churnPct,
    lagMonths,
    feePct,
    unit,
    overhead,
    upfront,
  );
  return { ...result, maxCpiCents, cashMonth: month, passes: month !== null && month <= deadline };
}
