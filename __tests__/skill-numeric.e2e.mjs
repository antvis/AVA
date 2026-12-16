// Exercise the actual DuckDB templates, including changes that must not alter a decision.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { DuckDBInstance } from '@duckdb/node-api';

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

async function query(name, params, valid = true) {
  const result = await cx.runAndReadAll(await methodSQL(name, params));
  const rows = result.getRowObjectsJS();
  assert.ok(rows.length);
  const checks = rows.flatMap((row) => Object.entries(row).filter(([k]) => k.startsWith('ok_')));
  assert.ok(checks.length);
  assert.equal(
    checks.every(([, v]) => v === true),
    valid
  );
  return rows;
}

function distribution(values, head = 'NULL', valid = true) {
  return query(
    'distribution/pareto',
    {
      segment: 'g',
      amount: 'v::DOUBLE',
      source_relation: '(VALUES ' + values + ') t(g,v)',
      head_share: head,
    },
    valid
  );
}

test('Long-tail and Pareto agree on the inclusive cutoff across unit and row-order changes', async () => {
  for (const data of ["('A',4.12), ('B',1.03)", "('B',103), ('A',412)", "('A',0.12), ('B',1.03), ('A',4)"]) {
    const rows = await distribution(data, '0.8');
    assert.deepEqual(
      rows.map((r) => [r.segment, r.bucket, r.bucket_amount_share]),
      [
        ['A', 'head', 0.8],
        ['B', 'tail', 0.2],
      ]
    );
    const pareto = await distribution(data);
    assert.equal(pareto[0].cumulative_share, 0.8);
    assert.ok(
      pareto.every((r) =>
        [r.head_share, r.bucket, r.bucket_amount, r.bucket_segments, r.bucket_amount_share].every((v) => v === null)
      )
    );
    assert.deepEqual(
      pareto.map((r) => r.cumulative_share),
      rows.map((r) => r.cumulative_share)
    );
  }
});

test('A genuine change near the head cutoff still matters, equal amounts use stable keys', async () => {
  for (const [a, bucket] of [
    ['4.11999999', 'head'],
    ['4.12000001', 'tail'],
  ]) {
    assert.equal((await distribution("('A'," + a + "), ('B',1.03)", 0.8))[1].bucket, bucket);
  }
  for (const input of ["('Z',0.1),('Z',0.2),('A',0.3)", "('A',0.3),('Z',0.2),('Z',0.1)"]) {
    const tail = await distribution(input, 0.5);
    assert.deepEqual(
      tail.map((r) => [r.segment, r.bucket]),
      [
        ['A', 'head'],
        ['Z', 'tail'],
      ]
    );
    assert.deepEqual(
      (await distribution(input)).map((r) => r.segment),
      ['A', 'Z']
    );
  }
  await distribution("('A',4.12e16), ('B',1.03e16)", 0.8, false);
  for (const invalid of ['0.800000000000001', 0, 1, 1.2, -0.2]) await distribution("('A',4), ('B',1)", invalid, false);
  const full = await distribution("('A',4), ('B',1)", 0.9);
  assert.ok(full.every((r) => r.bucket === 'head' && r.bucket_amount_share === 1));
  const large = await distribution("('A',4.12e16), ('B',1.03e16)");
  assert.equal(large[0].cumulative_share, 0.8);
  for (const head of [0.8, undefined]) {
    for (const input of ["('A',NULL),('B',1)", "('A',0),('B',0)", "('A',1e-20),('B',1)"])
      await distribution(input, head, false);
  }
});

function daily(v, filter = '', valid = true) {
  return query(
    'anomaly/dynamic-baseline',
    {
      day: 'd',
      value: 'v',
      display_start: "'2026-01-22'",
      display_end: "'2026-01-25'",
      history_weeks: 3,
      screening_threshold: 3,
      source_relation:
        "(SELECT DATE '2026-01-01' + i::INT AS d, (" + v + ')::DOUBLE AS v FROM range(24) t(i) ' + filter + ') t',
    },
    valid
  );
}

test('Constant history stays constant, distinct readings are not rounded away', async () => {
  const flat = await daily('0.1');
  assert.equal(flat.length, 3);
  for (const r of flat) {
    assert.equal(r.baseline, r.value);
    assert.equal(r.absolute_gap, 0);
    assert.equal(r.screening_flag, false);
    assert.equal(r.screening_status, 'constant_baseline_unchanged');
  }
  const [up] = await daily('CASE WHEN i=21 THEN 0.1000000000000001 ELSE 0.1 END');
  assert.equal(up.screening_flag, true);
  assert.equal(up.screening_status, 'constant_baseline_departure');
});

test('Missing history or observation remains unknown, non-finite inputs fail validation', async () => {
  const [history, missing, covered] = await daily('0.1', 'WHERE i NOT IN (0,22)');
  assert.deepEqual(
    [history.screening_status, missing.screening_status],
    ['insufficient_history', 'missing_observation']
  );
  assert.deepEqual([history.screening_flag, missing.screening_flag, covered.screening_flag], [null, null, false]);
  await daily("CASE WHEN i = 0 THEN 'Infinity'::DOUBLE ELSE 0.1 END", '', false);
});

const months = {
  period_start: 'd',
  segment: 'g',
  successes: 's::DOUBLE',
  eligible: 'n::DOUBLE',
  start_month: "'2026-01-01'",
  end_month: "'2026-03-01'",
  minimum_support: 50,
  minimum_periods: 2,
  minimum_gap: 0.1,
};
function stability(a, b, n = 100, overrides = {}, valid = true) {
  return query(
    'segment/segment-stability',
    {
      ...months,
      source_relation:
        "(SELECT d,g,s,n FROM (VALUES ('2026-01-01'),('2026-02-01')) t(d) CROSS JOIN (VALUES ('A'," +
        a +
        ',' +
        n +
        "),('B'," +
        b +
        ',' +
        n +
        ')) r(g,s,n)) t',
      ...overrides,
    },
    valid
  );
}

test('Equal rate gaps get the same inclusive decision, regardless of levels or population scale', async () => {
  for (const base of [0, 20, 30, 56, 90]) {
    for (const k of [1, 10000000]) {
      const rows = await stability((base + 10) * k, base * k, 100 * k);
      assert.deepEqual(
        rows.map((r) => r.stability_status),
        ['consistently_above', 'consistently_above', 'consistently_below', 'consistently_below']
      );
      assert.deepEqual(
        rows.map((r) => r.rate_gap),
        [0.1, 0.1, -0.1, -0.1]
      );
    }
  }
});

test('Insufficient support, a tie and either side of the gap threshold are distinct', async () => {
  for (const [a, status] of [
    [299999999, 'varies_or_small'],
    [300000001, 'consistently_above'],
  ]) {
    assert.equal((await stability(a, 200000000, 1000000000))[0].stability_status, status);
  }
  for (const r of await stability(30, 30, 100, { minimum_gap: 0 })) assert.equal(r.stability_status, 'varies_or_small');
  for (const r of await stability(30, 20, 100, { minimum_support: 101 }))
    assert.equal(r.stability_status, 'insufficient_support');
  await stability(30.25, 20, 100, {}, false);
  await stability(30, 20, 100, { minimum_gap: '0.100000000000001' }, false);
  const missing = await stability(30, 20, 100, {
    source_relation:
      "(VALUES ('2026-01-01','A',30,100),('2026-01-01','B',20,100),('2026-02-01','A',30,100)) t(d,g,s,n)",
  });
  assert.ok(missing.every((r) => r.stability_status === 'insufficient_support'));
});
