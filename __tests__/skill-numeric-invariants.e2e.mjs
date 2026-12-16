import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import { DuckDBInstance } from '@duckdb/node-api';

import { analyze as trajectoryViews } from '../skills/ava/references/methods/trend/trajectories.mjs';
import { sum } from '../skills/ava/scripts/result.mjs';
import { analyze as transfer } from '../skills/ava/references/methods/scenario/reallocation.mjs';
import { auditScope } from '../skills/ava/scripts/facts.mjs';
import { methodSQL } from '../skills/ava/scripts/method.mjs';

let db, cx;
before(async () => {
  db = await DuckDBInstance.create(':memory:');
  cx = await db.connect();
});
after(() => {
  cx.closeSync();
  db.closeSync();
});
async function query(method, params) {
  const sql = await methodSQL(method, params);
  return (await cx.runAndReadAll(sql)).getRowObjectsJS();
}

test('SQL correlation excludes missing pairs and distinguishes constants from a linear trend', async () => {
  const data = Array.from({ length: 10 }, (_, id) => ({ id, x: 0.1, y: 0.2 }));
  for (const sample of [
    data,
    data.map((r) => ({ ...r, y: r.id })),
    data.map((r) => ({ ...r, x: r.id === 2 ? 0.9 : 0.1, y: r.id === 2 ? null : r.id })),
    data.map((r) => ({ ...r, x: r.id, y: r.id === 2 ? null : 2 - 0.2 * r.id })),
  ]) {
    const [row] = await query('association/correlation-matrix', {
      entity_id: 'i',
      feature: 'f',
      value: 'v::DOUBLE',
      target_feature: "'y'",
      minimum_pairs: 3,
      source_relation:
        '(VALUES ' +
        sample
          .flatMap(({ id, x, y }) => ['(' + id + ",'x'," + x + ')', '(' + id + ",'y'," + (y ?? 'NULL') + ')'])
          .join(',') +
        ') t(i,f,v)',
    });
    assert.equal(row.ok_pairs, true);
    const paired = sample.filter((r) => r.y !== null);
    assert.equal(Number(row.paired_n), paired.length);
    if (paired.every((r) => r.x === paired[0].x)) {
      assert.equal(row.status, 'constant_or_undefined');
      assert.equal(row.pearson_r, null);
    } else {
      assert.ok(Math.abs(row.pearson_r + 1) < 1e-12);
    }
  }
});

test('constant proportional movement has no correlation with a benchmark', () => {
  const data = Array.from({ length: 8 }, (_, i) => ({ year: String(2001 + i), x: 7 ** (7 - i), y: 2 * 7 ** (7 - i) }));
  const { metrics } = trajectoryViews({ data }, { period: 'year', measures: ['x', 'y'], benchmark: 'y' });
  for (const row of metrics) {
    assert.equal(row.volatilityPct, 0);
    assert.equal(row.correlation, null);
  }
});

test('SQL contribution preserves gross movement when equal changes cancel', async () => {
  const rows = await query('contribution/change-contribution', {
    event_date: 'd',
    segment: 'g',
    amount: 'v::DECIMAL(24,12)',
    baseline_start: "'2025-01-01'",
    baseline_end: "'2026-01-01'",
    current_start: "'2026-01-01'",
    current_end: "'2027-01-01'",
    source_relation:
      "(VALUES ('2025-01-01','A',0.1),('2025-01-01','B',0.2),('2026-01-01','A',0.3),('2026-01-01','B',0)) t(d,g,v)",
  });
  assert.ok(rows.every((r) => r.ok_balance && r.net_change === 0 && r.net_contribution_share === null));
  assert.deepEqual(
    rows.map((r) => r.delta).sort((a, b) => a - b),
    [-0.2, 0.2]
  );
  assert.deepEqual([rows[0].gross_gains, rows[0].gross_losses, rows[0].absolute_movement], [0.2, 0.2, 0.4]);
  // A rounded upstream total disagrees with the exact group offsets.
  const reference = ['A', 'B'].map((segment) => ({ segment, baseline_total: 0.1 + 0.2, ok_sum: true }));
  assert.throws(() => auditScope(rows, reference, { by: 'segment', totals: ['baseline_total'] }), /Reconciliation/);
});

test('decimal sums retain a small remainder in either order', () => {
  assert.equal(sum([1, 1e-20, -1]), 1e-20);
  assert.equal(sum([1, -1, 1e-20]), 1e-20);
});

test('SQL matched impact preserves cancelling decimal gaps', async () => {
  const [row] = await query('anomaly/anomaly-impact', {
    source_relation: "(VALUES (1,'A',0.1,0.3),(1,'B',0.2,0)) t(e,c,b,v)",
    episode_id: 'e',
    cell_id: 'c',
    expected: 'b',
    observed: 'v',
  });
  assert.ok(row.ok_unique && row.ok_balance);
  assert.deepEqual([row.net_gap, row.baseline_excess, row.baseline_shortfall], [0, 0.2, 0.2]);
});

test('SQL equal decimal gains produce zero change in consecutive increments', async () => {
  const [row] = await query('contribution/increment-change', {
    source_relation: "(VALUES (0,'A',0.1),(1,'A',0.2),(2,'A',0.3)) t(p,g,v)",
    period: 'p',
    segment: 'g',
    amount: 'v',
    start_period: 0,
    middle_period: 1,
    end_period: 2,
  });
  assert.ok(row.ok_balance);
  assert.deepEqual([row.earlier_gain, row.later_gain, row.contribution, row.gain_change], [0.1, 0.1, 0, 0]);
});

function discrete(counts) {
  const data = counts.map(([segment, n1, d1]) => ({ segment, n1, d1 }));
  return (target, capacity, raw = data) =>
    transfer({ data: raw }, { from: 'search', to: 'app', target, capacity, discrete: true });
}

test('whole visits require 217 transfers and a receiver capped at 41% can only accept 210', () => {
  const plan = discrete([
    ['search', 400, 800],
    ['app', 160, 200],
  ]);
  const limited = plan(0.625, 0.41);
  assert.deepEqual(
    [limited.availableUnits, limited.requiredUnits, limited.maxRatePct, limited.attainable],
    [210, null, 62.3, false]
  );
  assert.deepEqual(
    [limited.shiftPP, limited.requiredSharePct, limited.rateAtRequiredPct, limited.rateBeforeRequiredPct],
    [null, null, null, null]
  );
  const met = plan(0.625, 0.417);
  assert.deepEqual(
    [met.requiredUnits, met.availableUnits, met.attainable, met.rateBeforeRequiredPct, met.rateAtRequiredPct],
    [217, 217, true, 62.48, 62.51]
  );
  assert.deepEqual([met.requiredSharePct, met.shiftPP], [41.7, 21.7]);
  assert.equal(plan(0.625, 0.416999).attainable, false);
  assert.equal(plan(0.6248, 0.416).requiredUnits, 216);
  assert.equal(plan(0.56, 0.2).requiredUnits, 0);
  assert.equal(plan(0.56, 0.2).rateBeforeRequiredPct, null);
  assert.equal(plan(0.5600000000000002, 0.2).attainable, false);
});

test('whole-unit capacity rounds down, honors the donor and never forces an unfavorable move', () => {
  const plan = discrete([
    ['search', 0, 20],
    ['app', 10, 10],
    ['other', 20, 70],
  ]);
  assert.equal(plan(0.49, 0.29).requiredUnits, 19);
  assert.equal(plan(0.49, 0.29).availableUnits, 19);
  assert.equal(plan(0.491, 0.2999).attainable, false);
  assert.equal(plan(0.5, 1).availableUnits, 20);
  assert.equal(plan(0.5, 1).requiredUnits, 20);
  assert.equal(plan(0.51, 1).attainable, false);
  assert.throws(() => plan(0.3, 0.01), /capacity/);
  assert.throws(() => plan(0.3, 1, []), /nonempty/);
  assert.throws(
    () =>
      discrete([
        ['search', 1.5, 3],
        ['app', 1, 3],
      ])(0.4, 1),
    /integer/
  );
  for (const n of [1, 2]) {
    const noGain = discrete([
      ['search', n, 3],
      ['app', 1, 3],
    ]);
    assert.equal(noGain(0.75, 1).attainable, false);
    assert.equal(noGain(0.25, 1).requiredUnits, 0);
  }
});

test('whole-unit thresholds agree with independent enumeration over all small counts', () => {
  let comparisons = 0;
  for (let a = 1; a <= 4; a++)
    for (let b = 1; b <= 4; b++)
      for (let x = 0; x <= a; x++)
        for (let y = 0; y <= b; y++) {
          const plan = discrete([
            ['search', x, a],
            ['app', y, b],
          ]);
          for (const capacityPct of [90, 100]) {
            const moves = Array.from({ length: a + 1 }, (_, i) => i).filter(
              (k) => (b + k) * 100 <= (a + b) * capacityPct
            );
            for (const targetPct of [0, 10, 25, 50, 75, 90, 100]) {
              const expected = moves.find(
                (k) => 100 * ((a - k) * x * b + (b + k) * y * a) >= targetPct * (a + b) * a * b
              );
              const calc = plan(targetPct / 100, capacityPct / 100);
              assert.equal(calc.availableUnits, moves.at(-1));
              assert.equal(calc.requiredUnits, expected ?? null);
              assert.equal(calc.attainable, expected !== undefined);
              comparisons++;
            }
          }
        }
  assert.equal(comparisons, 2744);
});

test('continuous transfers can meet the target exactly when moving the last third', () => {
  const data = [
    { segment: 'A', n0: 0, d0: 1, n1: 0, d1: 1 },
    { segment: 'B', n0: 1, d0: 2, n1: 1, d1: 2 },
  ];
  const options = { from: 'A', to: 'B', target: 0.5 };
  assert.throws(() => transfer({ data: data.slice(0, 1) }, options), /distinct/);
  const plan = transfer({ data }, options);
  assert.deepEqual([plan.attainable, plan.maxRatePct, plan.requiredSharePct], [true, 50, 100]);
});

test('continuous shares keep the exact capacity threshold separate from whole visits', () => {
  const data = [
    { segment: 'A', d0: 10, n0: 10, d1: 10, n1: 10 },
    { segment: 'B', d0: 90, n0: 27, d1: 90, n1: 27 },
  ];
  const plan = (target, capacity, discrete = false) =>
    transfer({ data }, { from: 'B', to: 'A', target, capacity, discrete });
  assert.equal(plan(0.7900000000001, 0.7).attainable, false);
  assert.equal(plan(0.79, 0.7).attainable, true);
  assert.equal(plan(0.79, 0.6999999999999).attainable, false);
  assert.ok(plan(0.3700000000001, 0.7).shiftPP > 0);
  assert.equal(plan(0.7935, 0.705).attainable, true);
  assert.equal(plan(0.7935, 0.705, true).attainable, false);
  assert.equal(plan(0.7935, 0.705).maxRatePct, 79.35);
  assert.equal(plan(0.7935, 0.705, true).maxRatePct, 79);
});
