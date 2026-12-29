import assert from 'node:assert/strict';
import { fields, evaluateCohort } from './model.mjs';
import { rewarded } from './build.mjs';
const x = Object.fromEntries(fields.map(([k, v]) => [k, v]));
const r = evaluateCohort(x);
assert.deepEqual([r.target, r.observed, r.pack], [60, 6, 0.06]);
assert.deepEqual(
  r.scenarios.map((s) => (1000 * s.ads).toFixed(2)),
  ['16.57', '37.78', '46.03', '60.58'],
);
assert.equal(evaluateCohort({ ...x, ecpm: 0 }).target, null);
assert.equal(evaluateCohort({ ...x, yieldPct: 0 }).target, null);
assert.equal(evaluateCohort({ ...x, fee: 100 }).target, 0);
assert.ok(Math.abs(evaluateCohort({ ...x, fee: 15 }).target - 51) < 1e-10);
assert.equal(evaluateCohort({ ...x, days2: 0 }).selected.days, x.days1);
for (const k of [0, 0.01, 2, 7]) {
  for (const halfLife of [0.01, 1, 4, 12, 16, 26, 52, 520]) {
    const a = evaluateCohort({ ...x, days2: k, halfLife });
    let expected = x.days1 + k;
    for (let day = 15; day <= 365; day++)
      expected += (k / 7) * Math.pow(0.5, Math.ceil((day - 14) / 7) / halfLife);
    assert.ok(Math.abs(expected - a.selected.days) < 1e-9);
    assert.ok(a.selected.days <= a.flat + 1e-9);
    assert.ok(a.selected.days >= a.observed);
  }
}
for (const bad of [
  { days1: 8 },
  { days2: -1 },
  { halfLife: 0 },
  { buyers: 101 },
  { price: NaN },
  { ecpm: Infinity },
])
  assert.throws(() => evaluateCohort({ ...x, ...bad }), RangeError);
for (const zh of [true, false]) {
  const html = rewarded(zh);
  assert.ok(html.includes(zh ? '60 天' : '60 days'));
  assert.ok(html.includes('$60.58'));
  const code = html.match(/<script>\(\(\)=>\{const fields=([\s\S]*?)<\/script>/);
  assert.ok(code);
  new Function('(()=>{const fields=' + code[1]);
}
console.log('Verified 32 daily cohort paths, edge cases and both language builds.');
