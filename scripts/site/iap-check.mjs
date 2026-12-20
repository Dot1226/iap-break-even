import { strict as assert } from 'node:assert';
import { compare, inputs, crossover } from './iap-model.mjs';

const defaults = Object.fromEntries(inputs.map(([key, , , v]) => [key, v]));
const example = compare(defaults);
assert.deepEqual(
  example.rows.map((row) => row.balance.toFixed(2)),
  ['329.80', '225.50', '-60.00'],
);
assert.equal(example.target.toFixed(2), '228.73');
assert.equal(compare({ ...defaults, ecpm: 0 }).target, null);
assert.equal(compare({ ...defaults, churn: 0 }).months, 12);
assert.equal(compare({ ...defaults, churn: 100 }).months, 1);
assert.deepEqual(
  compare({ ...defaults, fee: 100 }).rows.map((r) => r.net),
  [0, 0, 1440],
);
assert.deepEqual(
  compare({ ...defaults, paid: 0, buyers: 0, views: 0 }).rows.map((r) => r.net),
  [0, 0, 0],
);

// Independently roll forward subscribers instead of summing powers.
for (const churn of [0, 0.1, 10, 50, 99.99, 100]) {
  for (const fee of [0, 15, 30, 100]) {
    const c = compare({ ...defaults, churn, fee });
    let subscribers = 60,
      receipts = 0;
    for (let m = 0; m < 12; m++) {
      receipts += (subscribers * 5 * (100 - fee)) / 100;
      subscribers -= (subscribers * churn) / 100;
    }
    assert.ok(Math.abs(c.rows[0].net - receipts) < 1e-8);
    const atTarget = compare({ ...defaults, churn, fee, views: c.target });
    assert.ok(Math.abs(atTarget.rows[2].net - Math.max(c.rows[0].net, c.rows[1].net)) < 1e-8);
  }
}

assert.equal(crossover(defaults).toFixed(2), '11.25');
assert.equal(compare({ ...defaults, churn: 12 }).rows[0].balance.toFixed(2), '166.70');
for (const patch of [{ price: 0 }, { paid: 0 }, { fee: 100 }, { unlock: 0 }, { buyers: 100 }]) {
  assert.equal(crossover({ ...defaults, ...patch }), null);
}
for (const [unlock, expected] of [
  [5, 100],
  [60, 0],
]) {
  assert.equal(crossover({ ...defaults, buyers: 6, unlock }), expected);
}
for (let unlock = 5; unlock <= 50; unlock++) {
  const x = { ...defaults, unlock };
  const churn = crossover(x);
  assert.ok(churn > 0 && churn < 100);
  const [s, b] = compare({ ...x, churn }).rows;
  assert.ok(Math.abs(s.net - b.net) < 1e-8);
}

console.log('IAP comparison verified, including 24 cohort checks and 46 crossover checks');
