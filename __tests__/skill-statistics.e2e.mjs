import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DuckDBInstance } from '@duckdb/node-api';

import { analyze as statistics } from '../skills/ava/references/methods/statistics/binary-rates.mjs';
import { methodSQL } from '../skills/ava/scripts/method.mjs';

const root = fileURLToPath(new URL('../skills/ava', import.meta.url));
const close = (got, want, eps = 1e-10) =>
  assert.ok(Number.isFinite(got) && Math.abs(got - want) < eps, got + ' vs ' + want);
const pair = (segment, successes, eligible, reference_successes, reference_eligible) => ({
  segment,
  successes,
  eligible,
  reference_successes,
  reference_eligible,
  ok_members: true,
});
const run = (...data) => statistics({ data }, { mode: 'independent', familySize: data.length }).data;

test('Wilson score limits invert the binomial score, including 0 and n successes', () => {
  const data = [
    pair('sample', 300, 500),
    pair('none', 0, 10),
    pair('all', 10, 10),
    pair('empty', 0, 0),
    { ...pair('small', 1, 1), sufficient_screening_support: false },
  ];
  const out = statistics({ data }, { mode: 'rate' });
  const [sample, none, all, empty, small] = out.data;
  close(sample.lowPct, 55.64541227024271);
  close(sample.highPct, 64.20210092052623);
  for (const row of [sample, none, all]) {
    for (const p of [row.lowPct / 100, row.highPct / 100]) {
      if (p > 0 && p < 1)
        close((row.successes - row.eligible * p) ** 2 / (row.eligible * p * (1 - p)), 3.841458820694124);
    }
  }
  assert.equal(none.lowPct, 0);
  assert.equal(all.highPct, 100);
  close(none.highPct, 100 - all.lowPct);
  assert.deepEqual([empty.ratePct, empty.lowPct, empty.highPct, empty.status], [null, null, null, 'no_denominator']);
  assert.deepEqual(
    [small.ratePct, small.lowPct, small.highPct, small.status],
    [100, null, null, 'insufficient_support']
  );
});

test('Newcombe difference, Fisher test and business threshold answer different questions', () => {
  const query = { data: [pair('target', 300, 500, 250, 500)] };
  const contrast = (min) => statistics(query, { mode: 'independent', familySize: 1, minimumPP: min }).data[0];
  const r = contrast(5);
  assert.deepEqual([r.ratePct, r.referenceRatePct, r.differencePP], [60, 50, 10]);
  close(r.lowPP, 3.833697586881313);
  close(r.highPP, 16.059579465620374);
  close(r.fisherP, 0.0018270076470658027, 1e-14);
  assert.equal(r.fisherP, r.holmP);
  assert.deepEqual(
    [3, 5, r.lowPP, r.highPP, 17, undefined].map((x) => contrast(x).intervalVsMinimum),
    ['above', 'overlaps', 'overlaps', 'overlaps', 'below', null]
  );
  const [other] = run(pair('reverse', 250, 500, 300, 500));
  close(other.lowPP, -r.highPP);
  close(other.highPP, -r.lowPP);
  close(other.fisherP, r.fisherP);
  const [unbalanced] = run(pair('small', 6, 8, 1, 5));
  close(unbalanced.lowPP, 0.569853672697429);
  close(unbalanced.highPP, 79.22647602786026);
  close(unbalanced.fisherP, 4 / 39);
});

// Enumerate all small tables with integer coefficients, independently of the recurrence in the operator.
test('two-sided Fisher probabilities agree with direct enumeration including tied tables', () => {
  function choose(n, k) {
    let c = 1;
    for (let i = 1; i <= k; i++) c = (c * (n - i + 1)) / i;
    return c;
  }
  for (let n = 1; n <= 8; n++)
    for (let m = 1; m <= 8; m++)
      for (let x = 0; x <= n; x++)
        for (let y = 0; y <= m; y++) {
          const weight = (k) => choose(n, k) * choose(m, x + y - k);
          let numerator = 0;
          for (let i = Math.max(0, x + y - m); i <= Math.min(n, x + y); i++)
            if (weight(i) <= weight(x)) numerator += weight(i);
          const [r] = run(pair('pair', x, n, y, m));
          close(r.fisherP, numerator / choose(n + m, x + y), 1e-14);
          assert.ok(-100 <= r.lowPP && r.lowPP <= r.differencePP && r.differencePP <= r.highPP && r.highPP <= 100);
        }
});

test('Holm keeps planned comparisons, ties, non-estimable members and the original order', () => {
  const data = [
    pair('west', 3, 10, 250, 500),
    pair('east', 300, 500, 250, 500),
    pair('south', 300, 500, 250, 500),
    pair('missing', 0, 0, 30, 100),
    { ...pair('tiny', 1, 1, 10, 100), sufficient_screening_support: false },
  ];
  const out = run(...data);
  assert.deepEqual(
    out.map((r) => r.segment),
    data.map((r) => r.segment)
  );
  close(out[1].holmP, 5 * out[1].fisherP);
  close(out[2].holmP, out[1].holmP);
  close(out[0].holmP, 1);
  assert.equal(out[3].status, 'no_denominator');
  assert.equal(out[4].status, 'insufficient_support');
  assert.equal(out[4].differencePP, 90);
  for (const r of out.slice(3)) assert.deepEqual([r.lowPP, r.highPP, r.fisherP, r.holmP], [null, null, null, null]);
  assert.deepEqual(run(...data.reverse()).reverse(), out);
  const [extreme] = run(pair('all', 5000, 5000, 0, 5000));
  assert.equal(extreme.status, 'test_unavailable');
  assert.equal(extreme.holmP, null);
  assert.ok(extreme.lowPP > 99);
});

test('statistics refuse biased handoffs, duplicate contrasts, invalid counts and unsafe sizes', () => {
  const row = pair('one', 3, 10, 4, 10);
  for (const problem of [{ truncated: true }, { truncatedBy: 'rows' }, { rowCount: 2 }]) {
    assert.throws(
      () => statistics({ data: [row], ...problem }, { mode: 'independent', familySize: 1 }),
      /Truncated|Incomplete/
    );
  }
  for (const change of [
    { ok_members: false },
    { successes: 1.5 },
    { eligible: -1 },
    { reference_eligible: null },
    { reference_successes: 11 },
    { sufficient_screening_support: 'false' },
    { segment: '' },
    { eligible: Number.MAX_SAFE_INTEGER },
  ]) {
    assert.throws(() => run({ ...row, ...change }));
  }
  const { ok_members, ...plain } = row;
  assert.deepEqual(run(plain), run(row));
  assert.throws(() => run({ ...plain, ok_check: null }), /ok_check/);
  assert.throws(() => run(row, row), /duplicate/);
  assert.throws(() => statistics({ data: [row] }, { mode: 'independent', familySize: 2 }), /planned/);
  assert.throws(
    () => statistics({ data: [row] }, { mode: 'independent', familySize: 1, minimumPP: -110 }),
    /threshold/
  );
  assert.throws(() => statistics({ data: [row] }, { mode: 'paired', familySize: 1 }), /statistics/);
});

async function execute(t, sql) {
  const db = await DuckDBInstance.create(':memory:');
  const cx = await db.connect();
  t.after(() => {
    cx.closeSync();
    db.closeSync();
  });
  const result = await cx.runAndReadAll(sql);
  return result
    .getRowObjectsJS()
    .map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])));
}

test('segment-lift actual SQL with insufficient support remains descriptive, no implicit exclusions', async (t) => {
  const sql = await methodSQL('segment/segment-lift', {
    source_relation:
      "(SELECT i, CASE WHEN i=0 THEN 'A' WHEN i<=50 THEN 'B' ELSE 'C' END AS g, i%10=0 AS won FROM range(101) t(i)) t",
    segment: 'g',
    entity_id: 'i',
    success: 'won',
    minimum_support: 10,
  });
  const data = await execute(t, sql);
  const result = statistics({ data }, { mode: 'lift', familySize: 3, minimumPP: 5 });
  const r = result.data.find((x) => x.segment === 'A');
  assert.deepEqual([r.successes, r.eligible, r.referenceSuccesses, r.referenceEligible], [1, 1, 10, 100]);
  assert.deepEqual([r.differencePP, r.status, r.intervalVsMinimum, r.holmP], [90, 'insufficient_support', null, null]);
  assert.throws(() => statistics({ data: data.slice(0, 2) }, { mode: 'lift', familySize: 2 }), /population/);
  const corrupted = structuredClone(data);
  corrupted[0].population_successes++;
  assert.throws(() => statistics({ data: corrupted }, { mode: 'lift', familySize: 3 }), /population/);
});

test('published example checks the full comparison family', async (t) => {
  const doc = await readFile(join(root, 'references/methods/statistics/binary-rates.md'), 'utf8');
  const sql = doc.split('```sql\n')[1].split('\n```')[0];
  const data = await execute(t, sql);
  const query = { data };
  const result = statistics(query, { mode: 'independent', familySize: 2, minimumPP: 5 });
  assert.equal(result.data[0].intervalVsMinimum, 'overlaps');
  assert.equal(result.data[1].status, 'insufficient_support');
  close(result.data[0].holmP, 0.0036540152941316054);
  assert.throws(() => statistics(query, { mode: 'independent', familySize: 2, minimumPP: '' }), /threshold/);
  assert.throws(() => statistics(query, { mode: 'independent', familySize: 1, minimumPP: 5 }), /planned/);
  assert.throws(() => statistics(query, { mode: 'rate', familySize: 2 }), /familySize/);
});

test('bounds use fixed assignment counts, handle equality and never assume missing at random', () => {
  const row = { ...pair('x', 40, 100, 36, 100), pending: 10, reference_pending: 6 };
  const at = (minimum, extra = {}) =>
    statistics({ data: [{ ...row, ...extra }] }, { mode: 'bounds', familySize: 1, minimumPP: minimum }).data[0];
  const r = at(8);
  assert.deepEqual([r.lowerPP, r.upperPP, r.requiredIfNone, r.requiredIfAll, r.status], [-2, 14, 4, 10, 'unresolved']);
  assert.equal(at(-2).status, 'guaranteed');
  assert.equal(at(14).status, 'unresolved');
  assert.equal(at(14.01).status, 'impossible');
  assert.equal(at(4, { pending: 0, reference_pending: 0 }).status, 'guaranteed');
  assert.equal(r.holmP, undefined);
  assert.throws(() => at(4, { pending: 61 }), /pending/);
  assert.throws(() => at(4, { reference_pending: null }), /pending/);
  assert.throws(() => run(row), /pending/);
  assert.throws(() => at(4, { eligible: 0, successes: 0, pending: 0 }), /denominator/);
  for (let n = 1; n <= 6; n++)
    for (let m = 1; m <= 6; m++)
      for (let x = 0; x <= n; x++)
        for (let y = 0; y <= m; y++) {
          const values = [];
          for (let a = x; a <= n; a++) for (let b = y; b <= m; b++) values.push((100 * (a * m - b * n)) / (m * n));
          const actual = at(20, {
            eligible: n,
            successes: x,
            pending: n - x,
            reference_eligible: m,
            reference_successes: y,
            reference_pending: m - y,
          });
          close(actual.lowerPP, Math.min(...values));
          close(actual.upperPP, Math.max(...values));
          assert.equal(
            actual.status,
            values.every((v) => v >= 20) ? 'guaranteed' : values.every((v) => v < 20) ? 'impossible' : 'unresolved'
          );
        }
});

test('frozen rules are evaluated intact on new subjects, retaining reversals, thin support and missing groups', async (t) => {
  const doc = await readFile(join(root, 'references/statistics.md'), 'utf8');
  const template = doc.split('## 冻结名单复验')[1].split('```sql\n')[1].split('\n```')[0];
  const query = (extra = '', rules = '') =>
    execute(
      t,
      `
    CREATE TABLE frozen AS SELECT * FROM (VALUES ('a', 2), ('b', 2), ('c', 2) ${rules}) t(segment,minimum_support);
    CREATE TABLE units AS SELECT * FROM (VALUES
      (1,false,'a',true),(2,false,'a',true),(3,false,'b',false),(4,false,'c',false),
      (5,true,'a',false),(6,true,'a',false),(7,true,'b',true),(8,true,'other',true) ${extra}
    ) t(unit_id,held_out,group_key,success);
    ${template}`
    );
  const rows = await query();
  assert.equal(rows.length, 3);
  assert.equal(rows[0].discovery_gap_pp, 100);
  const [a, b, c] = run(...rows);
  assert.equal(a.differencePP, -100);
  assert.equal(a.referenceEligible, 2);
  assert.equal(b.status, 'insufficient_support');
  assert.equal(c.status, 'no_denominator');
  assert.equal(c.referenceEligible, 4);
  assert.equal(c.differencePP, null);
  for (const [extra, rules] of [
    [",(1,true,'a',true)"],
    [",(9,null,'b',true)"],
    [',(9,true,null,true)'],
    [",(9,false,'c',null)"],
    ['', ",('a',1)"],
  ]) {
    const invalid = await query(extra, rules);
    assert.throws(() => run(...invalid), /ok_split/);
  }
  for (const [segment, held, success] of [
    ["'01'", 2, 'true'],
    ["'01'", 'true', -1],
    [1, 'true', 'true'],
  ]) {
    const invalid = await execute(
      t,
      `
      CREATE TABLE frozen AS SELECT ${segment} AS segment, 1 AS minimum_support;
      CREATE TABLE units AS SELECT * FROM (VALUES (1,false,'01',true),(2,false,'02',false),
        (3,${held},'01',${success}),(4,true,'02',false)) t(unit_id,held_out,group_key,success);
      ${template}`
    );
    assert.equal(invalid[0].ok_split, false);
  }
});
