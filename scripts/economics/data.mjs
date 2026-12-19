import { cases } from '../study/data.mjs';
import { project } from '../payback/model.mjs';
import assert from 'node:assert/strict';

// Cross five settlement periods with two servicing costs. Overwrite the source lag.
export const cells = [];
const csv = [
  'case_id,profile,cost_multiplier,monthly_installs,cpi,paid_pct,monthly_price,churn_pct,fee_pct,service_per_active,monthly_fixed,upfront,payout_months,monthly_profit_month,profit_payback_month,cash_payback_month,peak_funding,cash_m24',
];
for (const factor of [1, 2]) {
  for (let lag = 0; lag <= 4; lag++) {
    const cell = { factor, lag, monthly: 0, twelve: 0, recovered: 0, gap: 0 };
    for (const c of cases) {
      const args = [...c.args];
      args[6] *= factor;
      args[9] = lag;
      const { rows, milestones, funding } = project(args);
      const [n, cpi, paid, price, churn, fee, cost, fixed, initial] = args;
      // Independent cohort sum, including costs of serving unpaid store receivables.
      const months = (t) =>
        Array.from(
          { length: Math.max(0, t) },
          (_, age) => (((t - age) * n * paid) / 100) * (1 - churn / 100) ** age,
        ).reduce((a, b) => a + b, 0);
      let peak = initial,
        recovery = 1;
      for (const { month: t, cash } of rows) {
        const check =
          months(t - lag) * price * (1 - fee / 100) - initial - t * (fixed + n * cpi) - months(t) * cost;
        assert.ok(Math.abs(cash - check) < 1e-6);
        peak = Math.max(peak, -check);
        if (check < -1e-8) recovery = t + 1;
      }
      assert.ok(Math.abs(peak - funding) < 1e-6);
      assert.equal(milestones[2], recovery > 24 ? null : recovery);
      if (milestones[0]) cell.monthly++;
      if (recovery <= 12) cell.twelve++;
      if (recovery <= 24) cell.recovered++;
      else if (milestones[0]) cell.gap++;
      csv.push(
        [c.id, c.name, factor, ...args, ...milestones, funding.toFixed(2), rows.at(-1).cash.toFixed(2)].join(
          ',',
        ),
      );
    }
    cells.push(cell);
  }
}
assert.equal(csv.length, 10001);
export const table = csv.join('\n') + '\n';
if (process.argv[1]?.endsWith('/economics/data.mjs')) console.table(cells);
