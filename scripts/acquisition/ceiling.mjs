import { project } from '../payback/model.mjs';

// Minimum sustainable acquisition ceiling across every month after the deadline.
export function calculate(n, vol, price, conv, churn, lag, fee, unit, fixed, build) {
  const a = [vol, 0, conv, price, churn, fee, unit, fixed, build, lag];
  const p = project(a);
  const raw = Math.min(...p.rows.slice(n - 1).map((r) => r.cash / (r.month * vol)));
  const passes = (c) =>
    project([vol, c / 100, ...a.slice(2)])
      .rows.slice(n - 1)
      .every((r) => r.cash >= -1e-8);
  let cents = Math.floor(raw * 100);
  if (passes(cents + 1)) cents++;
  if (cents >= 0 && !passes(cents)) cents--;
  return cents < 0 ? null : cents;
}
