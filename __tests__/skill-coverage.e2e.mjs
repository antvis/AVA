import test from 'node:test';
import assert from 'node:assert/strict';

import { plan } from '../skills/ava/scripts/plan.mjs';
import { scan } from '../skills/ava/scripts/discover.mjs';

function panel(rows, extra = []) {
  const columns = [
    { name: 'period', type: 'VARCHAR' },
    { name: 'store', type: 'VARCHAR' },
    { name: 'sales', type: 'DOUBLE' },
    ...extra,
  ];
  return plan({ models: [{ name: 'data', columns, sampleRows: rows }] })[0];
}
test('sample coverage is explicit about the inspected prefix, missing cells and ambiguous date roles', () => {
  const rows = [
    { period: '2025-01', store: 'A123', sales: 50 },
    { period: '2025-03', store: 'A123', sales: 10 },
    { period: '2025-01', store: 'B123', sales: 9 },
  ];
  const p = panel(rows);
  assert.equal(p.sample.grid.observed, 3);
  assert.equal(p.sample.grid.combinations, 4);
  assert.equal(p.sample.grid.absentFromSample, 1);
  assert.equal(p.sample.calendar.unobservedInterior, 1);
  assert.equal(JSON.stringify(p.sample).includes('A123'), false);
  assert.equal(panel(Array(105).fill(rows[0])).sample.omittedRows, 5);
  assert.equal(panel(rows, [{ name: 'ship_date', type: 'DATE' }]).mapping, undefined);
  assert.equal(panel([{ ...rows[0], period: '2026-02-29' }]).mapping, undefined);
  assert.equal(panel(rows.map((r) => ({ ...r, sales: 'not parsed' }))).mapping, undefined);
});
test('the scan splits volume and mix, then tests how conclusions change without each group', () => {
  const data = [
    ['甲', 50, 1000, 108, 1200],
    ['乙', 60, 400, 144, 1200],
    ['丙', 200, 2000, 50, 200],
  ].flatMap(([g, x, n, y, m]) => [
    { g, t: '2026-01', x, n },
    { g, t: '2026-02', x: y, n: m },
  ]);
  const map = { mode: 'rate', period: 't', group: 'g', numerator: 'x', denominator: 'n' };
  const get = (items) => scan({ data: items }, map).candidates.find((r) => r.kind === 'rate-standardization');
  const f = get(data);
  assert.deepEqual(f, get([...data].reverse()));
  assert.ok(Math.abs(f.volumeEffect + 72.94117647) < 1e-7);
  assert.ok(Math.abs(f.mixEffect - 22.94117647) < 1e-7);
  assert.ok(Math.abs(f.volumeEffect + f.mixEffect + f.performanceEffect + 8) < 1e-7);
  assert.deepEqual(f.withoutOneGroup.reversals, []);
  const reversed = [
    ['A', 81, 90, 10, 10],
    ['B', 2, 10, 27, 90],
  ].flatMap(([g, x, n, y, m]) => [
    { g, t: '2026-01', x, n },
    { g, t: '2026-02', x: y, n: m },
  ]);
  assert.deepEqual(get(reversed).withoutOneGroup.reversals, ['A', 'B']);
  assert.equal(f.withoutOneGroup.compared, 3);
});
test('sensitivity distinguishes a genuine reversal from a tie and excludes unsupported panels', () => {
  const map = { mode: 'amount', period: 't', group: 'g', value: 'x' };
  const data = [
    ['a', 100, 150],
    ['b', 100, 80],
    ['c', 100, 80],
  ].flatMap(([g, x, y]) => [
    { g, t: '2026-01', x },
    { g, t: '2026-02', x: y },
  ]);
  const get = (items) => scan({ data: items }, map).candidates.find((r) => r.kind === 'contribution');
  assert.deepEqual(get(data).withoutOneGroup.reversals, ['a']);
  assert.equal(get(data).withoutOneGroup.minimum, -40);
  assert.equal(get(data).withoutOneGroup.maximum, 30);
  assert.equal(get(data.slice(1)), undefined);
});
