// Rebind the real SQL, including detail queries, without copying any expected values into the methods.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { DuckDBInstance } from '@duckdb/node-api';

import { chartContext, methodSQL, projection } from '../skills/ava/scripts/method.mjs';

import groupA from './helpers/ava-methods-a.mjs';
import groupB from './helpers/ava-methods-b.mjs';

let db, cx;
before(async () => {
  db = await DuckDBInstance.create(':memory:');
  cx = await db.connect();
});
after(() => {
  cx.closeSync();
  db.closeSync();
});

async function query(method, params, detail = false) {
  const reader = await cx.runAndReadAll(await methodSQL(method, params, detail));
  const convert = (v) => (typeof v === 'bigint' ? Number(v) : v instanceof Date ? v.toISOString().slice(0, 10) : v);
  return reader.getRowObjectsJS().map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, convert(v)])));
}

test('all method templates survive reversed records and reordered, quoted, renamed columns', async () => {
  for (const { name, params, verify, detail } of [...groupA, ...groupB]) {
    const relation = params.source_relation;
    const schema = (await cx.runAndReadAll('DESCRIBE SELECT * FROM ' + relation)).getRowObjectsJS();
    const names = new Map(schema.map(({ column_name }, i) => [column_name, i === 0 ? '"order"' : '"观测 ' + i + '"']));
    const columns = [...names].reverse().map(([key, alias]) => '"' + key + '" AS ' + alias);
    const bindings = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, names.get(v) ?? v]));
    bindings.source_relation =
      '(SELECT ' + columns.join(', ') + ' FROM ' + relation + ' ORDER BY row_number() OVER () DESC) AS "导入批次"';
    for (const [useDetail, check] of [
      [false, verify],
      [true, detail],
    ]) {
      if (!check) continue;
      const data = await query(name, bindings, useDetail);
      for (const row of data) {
        const checks = Object.entries(row).filter(([k]) => k.startsWith('ok_'));
        assert.ok(checks.length && checks.every(([, ok]) => ok === true), name);
      }
      check(data);
    }
  }
});

test('two exposure roles keep the actual category keys even after reversal', async () => {
  const method = 'association/simpsons-paradox';
  const params = {
    source_relation: "(VALUES ('L',91,3,5), ('L',44,3,4), ('M',44,1,3),('M',91,1,5)) t(station,run,hit,samples)",
    stratum: 'station',
    exposure: 'run',
    successes: 'hit',
    eligible: 'samples',
  };
  for (const [a, b] of [
    [91, 44],
    [44, 91],
  ]) {
    const rows = await query(method, { ...params, exposure_a: a, exposure_b: b });
    for (const r of rows) assert.deepEqual([r.exposure_a, r.exposure_b], [a, b]);
    assert.equal(Math.sign(rows[0].overall_difference), Math.sign(a - b));
  }
});

test('equal amounts have the same concentration rank and profit sign across accounting scales', async () => {
  for (const scale of [1, 10, 10000]) {
    const amounts = {
      segment: 'sensor',
      amount: 'reading::DOUBLE',
      source_relation:
        "(VALUES ('Z'," + 0.1 * scale + "),('A'," + 0.3 * scale + "),('Z'," + 0.2 * scale + ')) t(sensor,reading)',
    };
    const concentration = await query('distribution/concentration', { ...amounts, top_n: 1 });
    const pareto = await query('distribution/pareto', amounts);
    assert.deepEqual(
      concentration.map((r) => r.segment),
      pareto.map((r) => r.segment)
    );
    const method = 'opportunity/input-output-efficiency';
    const costs = {
      source_relation: "(VALUES ('group'," + 0.1 * scale + ',' + 0.2 * scale + ',' + 0.3 * scale + ')) t(g,a,b,c)',
      segment: 'g',
      spend: 'a::DOUBLE',
      other_cost: 'b::DOUBLE',
      attributed_revenue: 'c::DOUBLE',
    };
    const rows = await query(method, costs);
    assert.deepEqual(
      [rows[0].ok_costs, rows[0].included_cost_profit, rows[0].included_cost_roi, rows[0].roas],
      [true, 0, 0, 3]
    );
    assert.equal(chartContext(await projection({ method }, rows)).note, undefined);
  }
});

test('time-window parameters never silently round to a different business period', async () => {
  const fixtures = [...groupA, ...groupB];
  for (const [method, param] of [
    ['trend/change-point', 'window_days'],
    ['anomaly/dynamic-baseline', 'history_weeks'],
    ['opportunity/funnel-bottleneck', 'followup_days'],
    ['segment/segment-stability', 'minimum_periods'],
  ]) {
    const { params } = fixtures.find((f) => f.name === method);
    const bad = await query(method, { ...params, [param]: Number(params[param]) - 0.01 });
    assert.ok(bad.length > 0);
    assert.ok(
      bad.every((row) => Object.entries(row).some(([k, v]) => k.startsWith('ok_') && v === false)),
      method
    );
  }
});

test('operational outcomes bind to their own measures rather than sales or head counts', async () => {
  const method = 'contribution/factor-decomposition';
  const data = await query(method, {
    source_relation: "(VALUES ('2034-05-01',70,42),('2034-06-01',80,52)) t(observed,requests,successful)",
    event_date: 'observed',
    units: 'requests',
    revenue: 'successful',
    baseline_start: "'2034-05-01'",
    baseline_end: "'2034-06-01'",
    current_start: "'2034-06-01'",
    current_end: "'2034-07-01'",
  });
  const { labels } = await projection({ method }, data);
  assert.equal(data[0].total_change, 10);
  assert.equal(data[0].quantity_effect, 6.25);
  assert.equal(data[0].ok_balance, true);
  assert.doesNotMatch(Object.values(labels).join(','), /销售|销量|金额/);
  for (const name of [
    'anomaly/multidimensional-anomaly',
    'contribution/multidimensional-contribution',
    'opportunity/funnel-bottleneck',
    'segment/subgroup-discovery',
    'segment/segment-stability',
  ]) {
    const { params } = [...groupA, ...groupB].find((f) => f.name === name);
    const projected = await projection({ method: name }, await query(name, params));
    assert.doesNotMatch(Object.values(projected.labels).join(','), /地区|渠道|人数/);
    if (projected.visual.columns?.includes('dimension_role')) {
      assert.equal(new Set(projected.data.map((r) => r.dimension_role)).size, 3);
      assert.ok(projected.data.every((r) => r.dimension_role));
    }
  }
});

test('profit still distinguishes real small gains and losses, and rejects non-representable costs', async () => {
  const rows = await query('opportunity/input-output-efficiency', {
    source_relation: "(VALUES ('loss', 0.299999999999),('gain', 0.300000000001),('invalid', 1e-30)) t(unit,v)",
    segment: 'unit',
    spend: '0.1::DOUBLE',
    other_cost: '0.2::DOUBLE',
    attributed_revenue: 'v::DOUBLE',
  });
  const lookup = Object.fromEntries(rows.map((r) => [r.segment, r]));
  assert.equal(lookup.loss.ok_costs, true);
  assert.equal(lookup.gain.ok_costs, true);
  assert.equal(lookup.loss.included_cost_profit, -1e-12);
  assert.equal(lookup.gain.included_cost_profit, 1e-12);
  assert.equal(lookup.invalid.ok_costs, false);
});
