import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { compareInvestment } from './model.mjs';
import { payback } from '../acquisition/index.mjs';
const base = JSON.parse(readFileSync('docs/examples/upgrade.json', 'utf8'));
const sample = compareInvestment(base);
assert.deepEqual([sample.peak, sample.month, sample.delta], [3200, 9, 1200]);
assert.equal(compareInvestment({ ...base, newReceipts: 2400 }).delta, -1000);
assert.equal(compareInvestment({ ...base, newReceipts: 2400 }).month, null);
for (const delay of [0, 1, 9, 12, 60])
  for (const months of [1, 6, 12, 60])
    for (const net of [800, 2000, 2500.25, 6000]) {
      const r = compareInvestment({ ...base, months, delay, newReceipts: net });
      let gap = -3000,
        peak = 3000,
        lastLoss = 0;
      for (let m = 1; m <= months; m++) {
        gap += (m > delay ? net - 2000 : 0) - 200;
        if (gap < 0) lastLoss = m;
        peak = Math.max(peak, -gap);
        assert.equal(r.rows[m].delta, gap);
        assert.equal(r.rows[m].keep + gap, r.rows[m].build);
      }
      assert.equal(r.peak, peak);
      assert.equal(r.month, lastLoss === months ? null : lastLoss + 1);
    }
assert.equal(compareInvestment({ ...base, upgrade: 0, delay: 0 }).month, 0);
assert.equal(compareInvestment({ ...base, upgrade: 0, newReceipts: 1500 }).month, null);
for (const bad of [
  { months: 0 },
  { delay: 0.1 },
  { newCosts: -1 },
  { upgrade: 1.123 },
  { newReceipts: NaN },
  { months: 61 },
]) {
  assert.throws(() => compareInvestment({ ...base, ...bad }), RangeError);
}
const plan = {
  installs: 500,
  cpi: 1,
  conversionPct: 6,
  price: 9.99,
  churnPct: 10,
  feePct: 15,
  service: 1,
  overhead: 200,
  upfront: 2000,
  lagMonths: 1,
};
for (const [service, cpi, month, cap, status] of [
  [1, 1, 12, 103, 0],
  [1.25, 1, 13, 96, 1],
  [1.25, 0.96, 12, 96, 0],
]) {
  const scenario = { ...plan, service, cpi };
  const r = payback(scenario, 12);
  assert.deepEqual([r.cashMonth, r.maxCpiCents], [month, cap]);
  const result = spawnSync(process.execPath, ['scripts/acquisition/guard.mjs'], {
    env: { DEADLINE: '12', SCENARIO: JSON.stringify(scenario) },
  });
  assert.equal(result.status, status);
}
const cmd = spawnSync(process.execPath, [
  'skills/iap-break-even/scripts/iap.mjs',
  'invest',
  'docs/examples/upgrade.json',
]);
assert.deepEqual(JSON.parse(cmd.stdout), sample);
console.log('80 investment paths, CLI parity, boundary cases and pass/miss/recovery checks verified.');
const mcp = spawnSync(process.execPath, ['skills/iap-break-even/scripts/iap.mjs', 'mcp'], {
  input:
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'iap_invest', arguments: base },
    }) + '\n',
});
assert.deepEqual(JSON.parse(JSON.parse(mcp.stdout).result.content[0].text), sample);
