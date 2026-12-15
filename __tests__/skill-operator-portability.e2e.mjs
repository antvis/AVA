import assert from 'node:assert/strict';
import test from 'node:test';

import { change, series, sum } from '../skills/ava/scripts/analyze.mjs';
import { scan } from '../skills/ava/scripts/discover.mjs';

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
  const { metrics } = scan(
    { data: [...data].reverse() },
    { mode: 'trajectories', period: 'day', measures, benchmark: measures[1] }
  );
  for (const r of metrics) {
    assert.equal(r.volatilityPct, 0);
    assert.equal(r.correlation, null);
    assert.equal(r.totalPct, 2600);
    const timeline = data.map((p, index) => ({ index, key: p.day, value: p[r.entity] }));
    assert.equal(series({ data: timeline }, timeline.length).highRate.length, 3);
  }
});

test('two directions are compared by sign even at scales where their product underflows', () => {
  for (const unit of [1, 1e-200]) {
    const rows = [1, 2, 1].map((x, i) => ({ t: String(i + 2001), v: x * unit }));
    const options = { mode: 'level', value: 'v', period: 't' };
    const reversal = scan({ data: rows }, options).candidates.find((r) => r.kind === 'window-reversal');
    assert.equal(reversal.before, unit);
    assert.equal(reversal.after, -unit);
    const pair = rows.slice(1).flatMap((r) => [
      { ...r, id: 'one' },
      { ...r, id: 'two', v: -r.v },
    ]);
    assert.equal(
      scan({ data: pair }, { ...options, group: 'id', scenarios: ['one', 'two'] }).candidates[0].opposite,
      true
    );
  }
});

test('frequency matrices distinguish true independence from a one-unit cross-product difference', () => {
  const run = (m, offset) =>
    scan(
      {
        data: [
          { label: 'ü', a: m, b: m - 1 },
          { label: '语', a: m + offset, b: m - 1 + offset },
        ],
      },
      { mode: 'matrix', group: 'label', measures: ['b', 'a'] }
    ).candidates;
  for (const m of [10, 1e7, 1e12]) {
    assert.deepEqual(
      run(m, 0).map((r) => r.kind),
      ['concentration']
    );
    const shifted = run(m, 1);
    assert.ok(shifted.find((r) => r.kind === 'composition-gap')?.distance > 0);
    const cell = shifted.find((r) => r.kind === 'cross-cell');
    assert.ok(cell && Math.abs(cell.residual) > 0);
    const exact = 1 / (4 * m * Math.sqrt(cell.expectedCount));
    assert.ok(Math.abs(Math.abs(cell.residual) / exact - 1) < 1e-12);
  }
});

test('sensitivity to one discrete outcome is evaluated on counts, never fractional weights', () => {
  const options = { mode: 'rate', group: 'key', numerator: 'n', denominator: 'd' };
  const lead = (pairs) =>
    scan({ data: pairs.map(([n, d], key) => ({ key, n, d })) }, options).candidates.find((c) => c.kind === 'leader');
  const m = 1_000_000_000;
  assert.equal(
    lead([
      [m + 1, 2 * m - 1],
      [m + 1, 2 * m + 1],
    ]).sensitive,
    false
  );
  assert.equal(
    lead([
      [m + 1, 2 * m],
      [m + 1, 2 * m + 1],
    ]).sensitive,
    true
  );
  assert.equal(
    lead([
      [0.1, 0.3],
      [0.3, 0.9],
    ]),
    undefined
  );
  const weighted = lead([
    [0.2, 0.3],
    [0.3, 0.9],
  ]);
  assert.equal(weighted.sensitive, null);
  assert.equal(weighted.warning, undefined);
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

test('removing a group cannot reverse a constant residual rate after changing the measurement unit', () => {
  for (const factor of [1, 10, 1000]) {
    const data = [
      ['f', 0, 10, 1, 10],
      ['g', 2, 3, 2, 3],
    ].flatMap(([key, a, b, c, d]) => [
      { key, epoch: '2011', n: a / factor, d: b / factor },
      { key, epoch: '2012', n: c / factor, d: d / factor },
    ]);
    const out = scan({ data }, { mode: 'rate', group: 'key', period: 'epoch', numerator: 'n', denominator: 'd' });
    const result = out.candidates.find((r) => r.kind === 'rate-standardization').withoutOneGroup;
    assert.deepEqual(result.reversals, []);
    assert.equal(result.minimum, 0);
  }
});
