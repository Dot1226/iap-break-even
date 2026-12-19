import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { cases } from '../study/data.mjs';
import { project } from '../payback/model.mjs';
import { payback, summarizeCSV } from './index.mjs';

for (const { args } of cases) {
  const [installs, cpi, conversionPct, price, churnPct, feePct, service, overhead, upfront, lagMonths] = args;
  const model = {
    installs,
    cpi,
    conversionPct,
    price,
    churnPct,
    feePct,
    service,
    overhead,
    upfront,
    lagMonths,
  };
  for (const month of [6, 12, 18, 24]) {
    const { maxCpiCents: cap, passes } = payback(model, month);
    const meets = (cost) =>
      project([installs, cost, ...args.slice(2)])
        .rows.slice(month - 1)
        .every((r) => r.cash >= -1e-8);
    assert.equal(passes, meets(cpi));
    if (cap === null) assert.equal(meets(0), false);
    else {
      assert.ok(Number.isInteger(cap) && cap >= 0);
      assert.ok(meets(cap / 100));
      assert.ok(!meets((cap + 1) / 100));
    }
  }
}
const m = {
  installs: 500,
  cpi: 2,
  conversionPct: 6,
  price: 9.99,
  churnPct: 10,
  feePct: 15,
  service: 1,
  overhead: 200,
  upfront: 2000,
  lagMonths: 1,
};
assert.deepEqual(
  [6, 12, 18, 24].map((n) => payback(m, n).maxCpiCents),
  [null, 103, 172, 218],
);
assert.equal(payback({ ...m, price: 0, service: 0, upfront: 0, overhead: 0 }).maxCpiCents, 0);
for (const change of [{ installs: 0 }, { lagMonths: 1.5 }, { feePct: 101 }, { cpi: null }, { chrun: 3 }])
  assert.throws(() => payback({ ...m, ...change }));
for (const [deadline, status] of [
  [24, 0],
  [12, 1],
  [25, 2],
]) {
  const result = spawnSync(process.execPath, ['scripts/acquisition/guard.mjs'], {
    env: { SCENARIO: JSON.stringify(m), DEADLINE: String(deadline) },
  });
  assert.equal(result.status, status);
}
const csv = readFileSync(new URL('sample.csv', import.meta.url), 'utf8');
const result = { count: 2, gross: 20, net: 12.75, cents: 637, skipped: 3, duplicates: 1 };
assert.deepEqual(summarizeCSV(csv), result);
const [header, ...rows] = csv.trim().split(/\r?\n/);
assert.deepEqual(summarizeCSV('\ufeff' + [header, ...rows.toReversed()].join('\r\n')), result);
assert.deepEqual(summarizeCSV(csv.replace('demo-a', '"abc,""d\ne"')), result);
assert.equal(summarizeCSV(csv.replace('10,5,0', '10,0,0')).cents, 425);
assert.throws(() => summarizeCSV(csv.replace('renewal_number', 'missing')), /columns/);
assert.throws(() => summarizeCSV(csv.replace('06 01:', '07 01:')), /conflict/);
assert.throws(() => summarizeCSV(csv.replace('10,5,0', '10,12,0')), /data/);
assert.throws(() => summarizeCSV(csv + '""x'), /format/);
assert.throws(() => summarizeCSV(header), /empty/);
assert.throws(() => summarizeCSV(csv.replace('01-06', '02-30')), /data/);
console.log('Verified 4,000 CPI boundaries, import revisions, refunds and CI exit codes.');
