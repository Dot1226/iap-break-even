import assert from 'node:assert/strict';
import { table } from './data.mjs';
import { schema, rowScript, summary } from './evidence.mjs';
import { project } from '../payback/model.mjs';

const rows = table
  .trim()
  .split('\n')
  .slice(1)
  .map((r) => r.split(','));
const ids = new Set();
for (const zh of [false, true]) {
  const dataset = JSON.parse(schema(zh).split('>')[1].split('<')[0]);
  assert.equal(dataset.distribution.contentUrl, summary.csv);
  assert.equal(dataset.url, summary.report + (zh ? 'zh/' : ''));
  const resolve = Function(rowScript(zh) + ';return publicRow')();
  for (const invalid of ['#G0000-0-1', '#G1001-0-1', '#G0034-5-1', '#G0034-2-3', '#G0034-2-1&cost=101']) {
    assert.equal(resolve(invalid), null);
  }
  for (const values of rows) {
    const hash = '#' + values[0] + '-' + values[12] + '-' + values[2];
    const row = resolve(hash);
    assert.equal(row.id, values[0]);
    assert.ok(row.profile);
    assert.deepEqual(row.args, values.slice(3, 13).map(Number));
    if (!zh) {
      ids.add(hash);
      const result = project(row.args);
      assert.deepEqual(
        result.milestones,
        values.slice(13, 16).map((s) => (s ? Number(s) : null)),
      );
      assert.equal(result.rows.at(-1).cash.toFixed(2), values[17]);
      assert.equal(result.funding.toFixed(2), values[16]);
    }
  }
}
assert.equal(ids.size, 10000);
assert.deepEqual(summary.cells[2], {
  factor: 1,
  lag: 2,
  monthly: 920,
  cumulative: 712,
  recovered: 583,
  waiting: 129,
  unrecoveredCosts: 208,
});
console.log(
  'Verified both language variants of 10,000 case links, cash results, funding and report metadata.',
);
