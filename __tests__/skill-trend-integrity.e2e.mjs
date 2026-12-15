import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { DuckDBInstance } from '@duckdb/node-api';

import { scan } from '../skills/ava/scripts/discover.mjs';
import { methodSQL, projection } from '../skills/ava/scripts/method.mjs';
import { factText } from '../skills/ava/scripts/facts.mjs';

let db, cx;
before(async () => {
  db = await DuckDBInstance.create(':memory:');
  cx = await db.connect();
});
after(() => {
  cx.closeSync();
  db.closeSync();
});

async function execute(sql) {
  return (await cx.runAndReadAll(sql)).getRowObjectsJS();
}

const dates = {
  event_date: 'd',
  baseline_start: "'2026-01-01'",
  baseline_end: "'2026-01-02'",
  current_start: "'2026-01-02'",
  current_end: "'2026-01-03'",
};
const segment = 'g',
  amount = 'v::DOUBLE';
const period = { ...dates, segment, amount };

test('a rise of exactly ten cents qualifies for every starting balance in all supported monetary units', async () => {
  const source_relation = `(SELECT g, inc, d FROM range(1,10001) t(g)
    CROSS JOIN (VALUES ('2026-01-01',0),('2026-01-02',10)) s(d,inc))`;
  for (const [amount, minimum_amount_change] of [
    ['(g+inc)::DOUBLE/100', '0.1::DOUBLE'],
    ['CAST((g+inc)/100 AS DECIMAL(18,2))', '0.1'],
    ['g+inc', 10],
  ]) {
    const sql = await methodSQL('trend/significant-change', {
      ...period,
      source_relation,
      amount,
      minimum_amount_change,
    });
    const [r] = await execute(`SELECT count(*) AS groups_checked, countif(ok_measure AND ok_periods AND
      material_change_flag AND absolute_change = ${minimum_amount_change}) AS qualified
      FROM (${sql.replace(/;$/, '')}) WHERE scope='segment'`);
    assert.deepEqual(r, { groups_checked: 10000n, qualified: 10000n });
  }
});

async function change(a, b, minimum_amount_change = 0.1) {
  const source_relation = `(VALUES ('2026-01-01','a',${a}),('2026-01-02','a',${b})) t(d,g,v)`;
  const [row] = await execute(
    await methodSQL('trend/significant-change', { ...period, source_relation, minimum_amount_change })
  );
  return row;
}

async function trend(values, options = {}) {
  const source_relation =
    "(SELECT DATE '2026-01-01' + i AS d, v FROM (VALUES " +
    values.map((v, i) => '(' + i + ',' + v + ')').join(',') +
    ') t(i,v))';
  const params = {
    source_relation,
    day: 'd',
    value: 'v::DOUBLE',
    display_start: "'2026-01-03'",
    display_end: "'2026-01-04'",
    minimum_run: 2,
    window_days: 1,
    minimum_gap: 0.1,
    ...options,
  };
  const [row] = await execute(await methodSQL('trend/sustained-trend', params));
  return row;
}

test('both signs, exact equality and real differences near a threshold survive aggregation', async () => {
  for (const [a, b, c, gap] of [
    [53.1, 53.2, 53.3, 0.1],
    [5310, 5320, 5330, 10],
    [53.3, 53.2, 53.1, 0.1],
    [-53.1, -53.2, -53.3, 0.1],
  ]) {
    const r = await trend([a, b, c], { minimum_gap: gap });
    assert.deepEqual(
      [r.ok_daily_grain, r.ok_window, r.window_gap, r.direction, r.sustained_flag],
      [true, true, gap * Math.sign(c - a), Math.sign(c - a), true]
    );
    const d = await change(b, c, gap);
    assert.deepEqual([d.ok_measure, d.material_change_flag, d.absolute_change], [true, true, r.window_gap]);
  }
  for (const [x, qualified] of [
    ['0.1999999999999999', false],
    ['0.2000000000000001', true],
  ]) {
    assert.equal((await change('0.1', x)).material_change_flag, qualified);
    assert.equal((await trend(['0', '0.1', x])).sustained_flag, qualified);
  }
  assert.equal((await change(1, 1, 0)).material_change_flag, false);
});

test('rolling means compare exact sums and gaps interrupt a run', async () => {
  const options = { window_days: 2, display_start: "'2026-01-05'", display_end: "'2026-01-06'" };
  const r = await trend([53.1, 53.15, 53.2, 53.25, 53.3], options);
  assert.deepEqual([r.window_gap, r.run_days, r.sustained_flag], [0.1, 2n, true]);
  const missing = await trend([53.1, 'NULL', 53.2, 53.25, 53.3], options);
  assert.deepEqual([missing.ok_daily_grain, missing.window_gap, missing.sustained_flag], [true, null, null]);
});

test('unsupported input precision, nonfinite data and fractional day counts do not pass the checks', async () => {
  for (const bad of ["'Infinity'::DOUBLE", "'NaN'::DOUBLE", '1e-22']) {
    assert.equal((await change(1, bad)).ok_measure, false);
    assert.equal((await trend([1, 2, bad])).ok_daily_grain, false);
    assert.equal((await change(1, 2, bad)).ok_measure, false);
    assert.equal((await trend([1, 2, 3], { minimum_gap: bad })).ok_window, false);
  }
  assert.equal((await trend([1, 2, 3], { window_days: '1.25' })).ok_window, false);
});

test('endpoint facts require the requested dates even if intermediate observations exist', async () => {
  const method = 'trend/trend-divergence';
  const source_relation = `(SELECT DATE '2026-01-01'+i::INT d, 'all' s, true o, 100+i v FROM range(4) t(i)
      UNION ALL SELECT DATE '2026-01-01'+i,s,false,v FROM (VALUES
      (0,'nulls',NULL),(1,'nulls',20),(2,'nulls',40),(3,'nulls',NULL),
      (1,'late',10),(2,'late',20),(3,'late',30),
      (0,'early',10),(2,'early',30),
      (0,'gap',10),(3,'gap',20)) u(i,s,v))`;
  const params = {
    source_relation,
    day: 'd',
    series: 's',
    value: 'v::DOUBLE',
    is_overall: 'o',
    start_date: "'2026-01-01'",
    end_date: "'2026-01-05'",
    minimum_days: 3,
    minimum_slope: 0.5,
  };
  const rows = await execute(await methodSQL(method, params));
  const { data, labels, changes } = await projection({ method }, rows);
  const fact = (key) =>
    factText(
      data,
      { op: 'change', by: 'series', key, before: 'first_value', field: 'last_value' },
      {},
      labels,
      changes
    );
  for (const [key, start, end] of [
    ['nulls', null, null],
    ['late', null, 30],
    ['early', 10, null],
    ['gap', 10, 20],
  ]) {
    const row = rows.find((r) => r.series === key);
    assert.deepEqual(
      [row.ok_series, row.first_value, row.last_value, row.daily_slope, row.complete_calendar],
      [true, start, end, null, false]
    );
    assert.equal(row.first_day.toISOString().slice(0, 10), '2026-01-01');
    assert.equal(row.last_day.toISOString().slice(0, 10), '2026-01-04');
    if (start === null || end === null) assert.throws(() => fact(key), /finite/);
    else assert.match(fact(key), /10.*20/);
  }
  const detail = await execute(await methodSQL(method, params, true));
  assert.ok(detail.filter((r) => r.series !== 'all').every((r) => r.ok_index === false));
});

const contributionCases = [
  ['change-contribution', { ...dates, segment, amount }, 'net_change'],
  ['multidimensional-contribution', { ...dates, region: "'R'", channel: segment, amount }, 'partition_net_change'],
  [
    'recursive-drilldown',
    {
      ...dates,
      region: "'R'",
      product: segment,
      selected_region: "'R'",
      min_parent_net_for_share: '0.1::DOUBLE',
      amount,
    },
    'parent_delta',
  ],
  [
    'entry-exit-decomposition',
    {
      period: 'd',
      baseline_period: dates.baseline_start,
      current_period: dates.current_start,
      entity_id: segment,
      amount,
    },
    'net_change',
  ],
  ['factor-decomposition', { ...dates, units: '1', revenue: amount }, 'total_change'],
];

async function contribution(name, params, values) {
  const source_relation = `(VALUES ('2026-01-01','A',${values[0]}),('2026-01-01','B',${values[1]}),
    ('2026-01-02','A',${values[2]}),('2026-01-02','B',${values[3]})) t(d,g,v)`;
  return execute(await methodSQL('contribution/' + name, { ...params, source_relation }));
}

for (const [name, params, net] of contributionCases) {
  test(name + ' preserves exact offsets and a real small net change in the same data', async () => {
    for (const [values, expected] of [
      [[0.1, 0.2, 0.3, 0], 0],
      [[10, 20, 30, 0], 0],
      [[0.1, 0.2, '0.3000000000000001', 0], 1e-16],
    ]) {
      const rows = await contribution(name, params, values);
      assert.ok(rows.length);
      for (const r of rows) {
        assert.equal(r[net], expected);
        const checks = Object.keys(r).filter((k) => k.startsWith('ok_'));
        assert.ok(checks.length && checks.every((k) => r[k] === true));
        if ('net_contribution_share' in r && !expected) assert.equal(r.net_contribution_share, null);
        if ('parent_net_share' in r) assert.equal(r.parent_net_share, null);
      }
    }
    for (const invalid of ['1e-22', 'NULL', "'Infinity'::DOUBLE"]) {
      const rows = await contribution(name, params, [0.1, 0.2, 0.3, invalid]);
      assert.ok(rows.some((r) => Object.entries(r).some(([k, v]) => k.startsWith('ok_') && v !== true)));
    }
  });
}

test('discovery and the SQL decomposition agree on gross movement, cancellation and an exact tie', async () => {
  const values = [0.1, 0.2, 0.3, 0];
  const data = values.map((v, i) => ({ d: i < 2 ? '2026-01-01' : '2026-01-02', g: i % 2 ? 'B' : 'A', v }));
  const result = scan({ data }, { mode: 'amount', period: 'd', group: 'g', value: 'v' });
  const item = result.candidates.find((c) => c.kind === 'contribution');
  const [name, params] = contributionCases[0];
  const [a, b] = await contribution(name, params, values);
  assert.deepEqual(
    [item.net, item.gains, item.losses, item.tiedLargest],
    [a.net_change, a.gross_gains, a.gross_losses, 2]
  );
  assert.equal(a.delta, -b.delta);
  assert.equal(item.largest.segment, a.segment);
});

test('an exact parent share threshold accepts equality and rejects the next lower amount', async () => {
  const [name, params] = contributionCases[2];
  for (const [value, expected] of [
    ['53.30', 1],
    ['53.2999', null],
  ]) {
    const rows = await contribution(name, params, [53.2, 0, value, 0]);
    assert.equal(rows.find((r) => r.product === 'A').parent_net_share, expected);
  }
});
