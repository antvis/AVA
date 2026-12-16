import assert from 'node:assert/strict';
import test from 'node:test';

import { sum } from '../skills/ava/scripts/result.mjs';
import { analyze as transfer } from '../skills/ava/references/methods/scenario/reallocation.mjs';
import { auditScope } from '../skills/ava/scripts/facts.mjs';
import { verify as verifyStructure } from '../skills/ava/references/methods/contribution/structural-effect.mjs';
import { analyze as trajectoryViews } from '../skills/ava/references/methods/trend/trajectories.mjs';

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
    const counts = { n0: unit, d0: 2 * unit, n1: unit, d1: unit };
    const row = { segment: 'Ω', ...counts };
    const scope = { by: 'segment', totals: Object.keys(counts) };
    auditScope([row], [row], scope);
    assert.throws(() => auditScope([row], [{ ...row, d1: 100000 * unit }], scope), /Reconciliation.*d1/);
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
  const { metrics, annual } = trajectoryViews(
    { data: [...data].reverse() },
    { period: 'day', measures, benchmark: measures[1] }
  );
  for (const r of metrics) {
    assert.equal(r.volatilityPct, 0);
    assert.equal(r.correlation, null);
    assert.equal(r.totalPct, 2600);
    const changes = annual.filter((row) => row.entity === r.entity).map((row) => row.changePct);
    assert.deepEqual(changes, [null, 200, 200, 200]);
  }
});

test('a recent change is only defined over an explicit, observed window', () => {
  const data = [1, 2, 4, 8, 16, 32].map((x, i) => ({ year: 2010 + i, x, y: 1 }));
  for (const [window, start, pct] of [
    [undefined, null, null],
    [6, null, null],
    [2, '2013', 300],
  ]) {
    const { coverage, metrics } = trajectoryViews({ data }, { period: 'year', measures: ['x', 'y'], window });
    assert.deepEqual([coverage.recentStart, metrics[0].recentPct], [start, pct]);
  }
});

test('continuous reallocations give identical limits for counts and scaled exposures', () => {
  const run = (exponent, target) => {
    const scale = (n) => Number(n + 'e' + exponent);
    const data = [
      { segment: 'p', d0: scale(3), n0: scale(1), d1: scale(1), n1: 0 },
      { segment: 'q', d0: scale(3), n0: scale(2), d1: scale(5), n1: scale(3) },
    ];
    const common = {
      baseline_overall_rate: 0.5,
      current_overall_rate: 0.5,
      overall_rate_change: 0,
      total_mix_effect: 7 / 45,
      total_within_effect: -7 / 45,
      reconciliation_residual: 0,
      fixed_weight_rate: 0.3,
    };
    const observed = [
      { ...data[0], ...common, r0: 1 / 3, r1: 0, w0: 0.5, w1: 1 / 6, within_effect: -1 / 9, mix_effect: -1 / 18 },
      { ...data[1], ...common, r0: 2 / 3, r1: 0.6, w0: 0.5, w1: 5 / 6, within_effect: -2 / 45, mix_effect: 19 / 90 },
    ];
    verifyStructure(observed);
    assert.throws(
      () => verifyStructure([{ ...observed[0], fixed_weight_rate: 0.31 }, observed[1]]),
      /fixed_weight_rate/
    );
    return transfer({ data }, { from: 'p', to: 'q', capacity: 0.9, target });
  };
  for (const t of [0.54, 0.5400000000000001, 0.5399999999999999]) {
    const reference = run(0, t);
    assert.equal(reference.attainable, t <= 0.54);
    for (const e of [-1, -4, -200, 8]) assert.deepEqual(run(e, t), reference);
  }
});
