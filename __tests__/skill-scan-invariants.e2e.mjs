import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import { DuckDBInstance } from '@duckdb/node-api';

import { scan } from '../skills/ava/scripts/discover.mjs';
import { change, impact, series, increments, sum, mix, transfer } from '../skills/ava/scripts/analyze.mjs';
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

const association = (data) =>
  scan({ data }, { mode: 'level', value: 'x', group: 'id', compare: 'y' }).candidates.find(
    (v) => v.kind === 'association'
  );
test('scan agrees with the SQL matrix on constant columns, missing pairs and a genuine trend', async () => {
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
    const found = association(sample);
    assert.deepEqual(association([...sample].reverse()), found);
    if (row.status === 'constant_or_undefined') {
      assert.equal(row.pearson_r, null);
      assert.equal(found, undefined);
    } else {
      assert.equal(found.count, Number(row.paired_n));
      assert.ok(Math.abs(row.pearson_r - found.r) < 1e-12);
    }
  }
});

test('correlation preserves genuine small variation even when multiplying unscaled variances would underflow', () => {
  for (const delta of [1e-14, 1e-155]) {
    const base = delta === 1e-14 ? 0.1 : 0;
    const data = [0, 1, 2, 3, 4, 5].map((id) => ({ id, x: base + id * delta, y: -(base + id * delta) }));
    assert.equal(association(data).r, -1);
  }
});

test('constant proportional movement has no correlation with a benchmark', () => {
  const data = Array.from({ length: 8 }, (_, i) => ({ year: String(2001 + i), x: 7 ** (7 - i), y: 2 * 7 ** (7 - i) }));
  const { metrics } = scan({ data }, { mode: 'trajectories', period: 'year', measures: ['x', 'y'], benchmark: 'y' });
  for (const row of metrics) {
    assert.equal(row.volatilityPct, 0);
    assert.equal(row.correlation, null);
  }
});

function panel(values) {
  const data = values.flatMap(([segment, baseline, current]) => [
    { g: segment, t: '2025', x: baseline },
    { g: segment, t: '2026', x: current },
  ]);
  const run = (rows) => scan({ data: rows }, { mode: 'amount', group: 'g', period: 't', value: 'x' }).candidates;
  const candidates = run(data);
  assert.deepEqual(candidates, run([...data].reverse()));
  return candidates;
}

test('true offsets and ties match the decimal contribution query across units and row orders', async () => {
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
  for (const unit of [1, 100]) {
    const candidates = panel(rows.map((r) => [r.segment, r.baseline_value * unit, r.current_value * unit]));
    const x = candidates.find((r) => r.kind === 'contribution');
    assert.equal(x.net, rows[0].net_change);
    assert.equal(x.tiedLargest, 2);
    assert.equal(x.largest.delta, rows[0].delta * unit);
    assert.deepEqual(x.withoutOneGroup.reversals, []);
    assert.equal(
      candidates.some((r) => r.kind === 'level-change'),
      false
    );
  }
});

test('a tiny actual change remains meaningful, and exact reversals survive leaving one group out', () => {
  for (const offset of [-1, 1]) {
    const [change] = panel([
      ['A', 0.1, offset > 0 ? 0.3000000000001 : 0.2999999999999],
      ['B', 0.2, 0],
    ]);
    assert.equal(change.net, offset * 1e-13);
    assert.equal(change.tiedLargest, 1);
    assert.deepEqual(change.withoutOneGroup.reversals, [offset > 0 ? 'A' : 'B']);
  }
  assert.equal(sum([1, 1e-20, -1]), 1e-20);
  assert.equal(sum([1, -1, 1e-20]), 1e-20);
});

test('direct change, matched impact and series operators use the same decimal differences', () => {
  const table = {
    data: [
      { segment: 'A', baseline: 0.1, current: 0.3 },
      { segment: 'B', baseline: 0.2, current: 0 },
    ],
  };
  const contributions = change(table, { data: [{ baseline: 0.3, current: 0.3 }] });
  assert.deepEqual([contributions.net, contributions.gains, contributions.losses], [0, 0.2, 0.2]);
  assert.equal(impact(table, 2).fullNet, 0);
  // A rounded upstream total disagrees with the exact group offsets. No net shares are defensible.
  assert.throws(() => change(table, { data: [{ baseline: 0.1 + 0.2, current: 0.3 }] }), /reconcile net/);
  const values = [0.1, 0.2, 0.3];
  const timeline = series({ data: values.map((value, index) => ({ index, key: index, value })) }, values.length);
  assert.deepEqual(
    timeline.highDelta.map((r) => r.key),
    [1, 2]
  );
  const points = { start: 0.1, middle: 0.2, end: 0.3 };
  assert.equal(increments({ data: [{ segment: 'A', ...points }] }, { data: [points] }).difference, 0);
});

function discrete(counts) {
  const data = counts.map(([segment, n1, d1]) => ({ segment, n0: n1, d0: d1, n1, d1 }));
  const total = Object.fromEntries(['n0', 'd0', 'n1', 'd1'].map((f) => [f, data.reduce((s, r) => s + r[f], 0)]));
  const result = mix({ data }, { data: [total] });
  return (target, capacity, raw = data) =>
    transfer(result, { from: 'search', to: 'app', target, capacity, discrete: true }, raw);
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
  assert.throws(() => plan(0.3, 1, []), /counts/);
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

test('unchanged exposures produce no event changes and integer rate gaps share a scale', () => {
  const run = (p0, p1) => {
    const data = ['a', 'b'].flatMap((g) => [
      { g, t: '2025', events: p0, eligible: 100 },
      { g, t: '2026', events: p1, eligible: 100 },
    ]);
    return scan({ data }, { mode: 'rate', period: 't', group: 'g', numerator: 'events', denominator: 'eligible' })
      .candidates;
  };
  const stable = run(29, 29).find((c) => c.kind === 'rate-standardization');
  assert.deepEqual(
    [stable.volumeEffect, stable.mixEffect, stable.performanceEffect, stable.exposureEffect],
    [0, 0, 0, 0]
  );
  assert.deepEqual(
    [stable.expectedAtBaselineRates, stable.currentRatesAtBaselineWeightsPct, stable.baselineRatesAtCurrentWeightsPct],
    [58, 29, 29]
  );
  const lifted = run(17, 22);
  const gap = lifted.find((c) => c.kind === 'rate-mix'),
    sensitivity = lifted.find((c) => c.kind === 'rate-standardization').withoutOneGroup;
  assert.deepEqual([gap.deltaPP, gap.withinPP, gap.mixPP, sensitivity.minimum, sensitivity.maximum], [5, 5, 0, 5, 5]);
  assert.equal(gap.deltaPP, lifted.find((c) => c.kind === 'level-change').delta);
});

test('continuous shares keep the exact capacity threshold separate from whole visits', () => {
  const data = [
    { segment: 'A', d0: 10, n0: 10, d1: 10, n1: 10 },
    { segment: 'B', d0: 90, n0: 27, d1: 90, n1: 27 },
  ];
  const result = mix({ data }, { data: [{ d0: 100, n0: 37, d1: 100, n1: 37 }] });
  const plan = (target, capacity, discrete = false) =>
    transfer(result, { from: 'B', to: 'A', target, capacity, discrete }, data);
  assert.equal(plan(0.7900000000001, 0.7).attainable, false);
  assert.equal(plan(0.79, 0.7).attainable, true);
  assert.equal(plan(0.79, 0.6999999999999).attainable, false);
  assert.ok(plan(0.3700000000001, 0.7).shiftPP > 0);
  assert.equal(plan(0.7935, 0.705).attainable, true);
  assert.equal(plan(0.7935, 0.705, true).attainable, false);
  assert.equal(plan(0.7935, 0.705).maxRatePct, 79.35);
  assert.equal(plan(0.7935, 0.705, true).maxRatePct, 79);
});
