import assert from 'node:assert/strict';
import test from 'node:test';

import { change, series, sum } from '../skills/ava/scripts/analyze.mjs';
import { trajectoryViews } from '../skills/ava/scripts/trajectories.mjs';

test('checked integer sums depend on the result, not on intermediate row ordering', () => {
  const m = Number.MAX_SAFE_INTEGER;
  for (const values of [
    [m, 3, -3],
    [m, -3, 3],
    [-3, 3, m],
  ])
    assert.equal(sum(values), m);
  assert.throws(() => sum([m, 3, -2]), /unsafe/);
});

test('a unit change cannot turn a disagreement with independent totals into a match', () => {
  for (const unit of [1, 1e-21]) {
    const rows = { data: [{ segment: 'Ω', baseline: unit, current: 2 * unit }] };
    assert.equal(change(rows, { data: [{ baseline: unit, current: 2 * unit }] }).net, unit);
    assert.throws(() => change(rows, { data: [{ baseline: 100000 * unit, current: 200000 * unit }] }), /reconcile/);
  }
});

test('proportional decimal series retain ties, zero volatility and undefined correlation', () => {
  const data = [1, 3, 9, 27].map((x, i) => ({
    day: String(1998 + i),
    原数: x,
    'kWh / 10': x / 10,
    μ: Number(x + 'e-200'),
  }));
  const measures = ['原数', 'kWh / 10', 'μ'];
  const { metrics } = trajectoryViews(
    { data: [...data].reverse() },
    { period: 'day', measures, benchmark: measures[1] }
  );
  for (const r of metrics) {
    assert.equal(r.volatilityPct, 0);
    assert.equal(r.correlation, null);
    assert.equal(r.totalPct, 2600);
    const timeline = data.map((p, index) => ({ index, key: p.day, value: p[r.entity] }));
    assert.equal(series({ data: timeline }, timeline.length).highRate.length, 3);
  }
});

test('continuous reallocations give identical limits for counts and scaled exposures', async () => {
  const { mix, transfer } = await import('../skills/ava/scripts/analyze.mjs');
  const run = (exponent, target) => {
    const scale = (n) => Number(n + 'e' + exponent);
    const data = [
      { segment: 'p', d0: scale(3), n0: scale(1), d1: scale(1), n1: 0 },
      { segment: 'q', d0: scale(3), n0: scale(2), d1: scale(5), n1: scale(3) },
    ];
    const result = mix({ data }, { data: [{ n0: scale(3), n1: scale(3), d0: scale(6), d1: scale(6) }] });
    const adjustment = transfer(result, { from: 'p', to: 'q', capacity: 0.9, target }, data);
    return [adjustment, result.fixedWeightRate];
  };
  for (const t of [0.54, 0.5400000000000001, 0.5399999999999999]) {
    const reference = run(0, t);
    assert.equal(reference[0].attainable, t <= 0.54);
    assert.equal(reference[1], 0.3);
    for (const e of [-1, -4, -200, 8]) assert.deepEqual(run(e, t), reference);
  }
});
