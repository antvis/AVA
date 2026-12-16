// After npm run build:cjs, run node --test __tests__/skill-*.e2e.mjs
import assert from 'node:assert/strict';
import test, { before, after } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, readdir, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { DuckDBInstance } from '@duckdb/node-api';

import { rows } from '../skills/ava/scripts/result.mjs';
import { verify as verifyStructure } from '../skills/ava/references/methods/contribution/structural-effect.mjs';
import { recordQuery } from '../skills/ava/scripts/evidence.mjs';
import { checkReport } from '../skills/ava/scripts/report/report.mjs';
import { auditScope, resolveFact } from '../skills/ava/scripts/facts.mjs';
import { methodSQL } from '../skills/ava/scripts/method.mjs';

const root = fileURLToPath(new URL('../skills/ava', import.meta.url));
const result = (...data) => ({ data, rowCount: data.length });
const close = (actual, expected) =>
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8, actual + ' vs ' + expected);
const cli = fileURLToPath(new URL('../lib/cli/index.js', import.meta.url));
const ava = (args, input) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' }));

function openDataset(t, file) {
  const { datasetId } = ava(['source', file]);
  t.after(() => assert.equal(ava(['dispose', datasetId]).disposed, true));
  return datasetId;
}

test('all local reference links resolve from the document that contains them', async () => {
  const files = await readdir(root, { recursive: true });
  for (const file of files.filter((f) => f.endsWith('.md'))) {
    const path = join(root, file);
    const content = await readFile(path, 'utf8');
    for (const [, link] of content.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
      if (!/^https?:/.test(link)) await access(join(dirname(path), link));
    }
  }
});

let db, cx;
before(async () => {
  db = await DuckDBInstance.create(':memory:');
  cx = await db.connect();
});
after(() => {
  cx.closeSync();
  db.closeSync();
});
async function queryMethod(method, params) {
  return (await cx.runAndReadAll(await methodSQL(method, params))).getRowObjectsJS();
}

const contributions = (values) =>
  queryMethod('contribution/change-contribution', {
    event_date: 'd',
    segment: 'g',
    amount: 'v',
    source_relation: '(VALUES ' + values + ') t(d,g,v)',
    baseline_start: "'2026-01-01'",
    baseline_end: "'2026-02-01'",
    current_start: "'2026-02-01'",
    current_end: "'2026-03-01'",
  });

test('net contributions keep offsets over 100% and reconcile both levels, including zero net', async () => {
  const measure = (site) =>
    contributions(`('2026-01-01','store',370), ('2026-02-01','store',305),
      ('2026-01-01','site',170), ('2026-02-01','site',${site}),
      ('2026-01-01','partner',100), ('2026-02-01','partner',100)`);
  const data = await measure(255);
  const [r] = data;
  assert.ok(data.every((row) => row.ok_balance));
  assert.deepEqual([r.baseline_total, r.current_total, r.net_change], [640, 660, 20]);
  assert.deepEqual([r.gross_gains, r.gross_losses, r.absolute_movement], [85, 65, 150]);
  assert.deepEqual(
    data.map((p) => p.net_contribution_share),
    [4.25, -3.25, 0]
  );
  assert.ok((await measure(235)).every((p) => p.net_change === 0 && p.net_contribution_share === null));
});

test('structural effect checks the actual SQL output against counts and rejects altered measures', async () => {
  const data = await queryMethod('contribution/structural-effect', {
    source_relation:
      "(values ('advice',0,660,750),('advice',1,297,330),('aftercare',0,120,250),('aftercare',1,385,770)) t(g,p,n,d)",
    segment: 'g',
    period: 'p',
    baseline_period: 0,
    current_period: 1,
    successes: 'n',
    eligible: 'd',
  });
  const [a, b] = data.map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]))
  );
  verifyStructure([a, b]);
  close(a.overall_rate_change, -0.16);
  close(a.total_within_effect, 0.02);
  close(a.total_mix_effect, -0.18);
  assert.throws(() => verifyStructure([a]), /differs/);
  assert.throws(() => verifyStructure([a, a]), /Duplicate/);
  assert.throws(() => verifyStructure([{ ...a, n0: null }, b]), /Missing/);
  assert.throws(() => verifyStructure([{ ...a, d0: 2 ** 54 }, b]), /unsafe/);
  assert.throws(() => verifyStructure([{ ...a, n1: 331 }, b]), /Invalid/);
  assert.throws(() => verifyStructure([a, { ...b, n1: 0, d1: 0 }]), /common support/);
  assert.throws(() => verifyStructure([a, { ...b, total_mix_effect: 0 }]), /differs/);
});

test('period changes respect each calendar, missing neighbors and nonpositive bases', async () => {
  const params = {
    source_relation:
      "(VALUES ('a',1,3),('a',3,0),('a',4,-1),('a',5,4),('b',1,8),('b',2,10),('b',3,NULL),('b',4,17)) t(g,p,v)",
    series: 'g',
    period: 'p',
    value: 'v',
    start_period: 1,
    end_period: 5,
  };
  const values = await queryMethod('trend/period-change', params);
  assert.equal(values.length, 10);
  assert.ok(values.every((r) => r.ok_cell && r.ok_calendar));
  const byGroup = (id) =>
    values.filter((r) => r.entity === id).map((r) => [Number(r.records), r.increment, r.growth_pct]);
  assert.deepEqual(byGroup('a'), [
    [1, null, null],
    [0, null, null],
    [1, null, null],
    [1, -1, null],
    [1, 5, null],
  ]);
  assert.deepEqual(byGroup('b'), [
    [1, null, null],
    [1, 2, 25],
    [1, null, null],
    [1, null, null],
    [0, null, null],
  ]);
  const invalid = await queryMethod('trend/period-change', { ...params, period: 'p/2' });
  assert.ok(invalid.length && invalid.every((r) => !r.ok_calendar));
});

const episodeImpact = (values) =>
  queryMethod('anomaly/anomaly-impact', {
    episode_id: 'e',
    cell_id: 'c',
    observed: 'v',
    expected: 'b',
    source_relation: '(VALUES ' + values + ') t(e,c,v,b)',
  });

test('matched excess preserves missing cells and does not assume zero for an empty comparison', async () => {
  const pairs = '(1,1,19,12),(1,2,21,10),(1,3,6,8),(1,4,10,9),(1,5,4,6)';
  const [full] = await episodeImpact(pairs);
  assert.deepEqual([full.net_gap, full.baseline_excess, full.baseline_shortfall], [15n, 19n, 4n]);
  const [partial] = await episodeImpact(pairs + ',(1,6,NULL,8)');
  assert.deepEqual(
    [partial.cells, partial.matched_cells, partial.observed_net_gap, partial.net_gap],
    [6n, 5n, 15n, null]
  );
  const [empty] = await episodeImpact('(1,1,1,NULL::INTEGER)');
  assert.equal(empty.observed_net_gap, null);
});

test('query results reject truncation, incomplete counts and failed checks', () => {
  const table = result({ segment: 'A', baseline: 1, current: 2 });
  assert.throws(() => rows({ ...table, truncated: true }), /Truncated/);
  assert.throws(() => rows({ ...table, truncatedBy: 'bytes' }), /Truncated/);
  assert.throws(() => rows({ ...table, rowCount: 2 }), /Incomplete/);
  assert.throws(() => rows(result({ ...table.data[0], ok_group: false })), /ok_group/);
});

test('checks are optional, but supplied checks must be true even on unselected rows', () => {
  const fact = { op: 'value', by: 'name', key: 'A', field: 'delta' };
  const data = [
    { name: 'A', delta: 26 },
    { name: 'B', delta: 9 },
  ];
  assert.match(resolveFact(data, fact).text, /26/);
  auditScope(
    data,
    data.map(({ name }) => ({ name })),
    { by: 'name' }
  );
  for (const ok_sum of [false, null, 1, 'true']) {
    const invalid = [data[0], { ...data[1], ok_sum }];
    assert.throws(() => resolveFact(invalid, fact), /ok_sum/);
    assert.throws(() => auditScope(data, invalid, { by: 'name' }), /ok_sum/);
  }
});

test('AVA CLI queries supply verified text and evidence for the final static report', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ava-claims-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'late orders.csv'),
    sql = join(dir, 'check.sql');
  const evidence = join(dir, 'evidence'),
    spec = join(dir, 'spec.json'),
    html = join(dir, 'report.html');
  await writeFile(file, 'day,actual,expected\n21,16,4\n22,18,4\n23,,4\n');
  const datasetId = openDataset(t, file);
  assert.equal(ava(['schema', datasetId]).models[0].name, 'data');
  const record = () => recordQuery({ datasetId, dsl: sql, evidence, source: 'orders' }, ava);
  await writeFile(
    sql,
    'SELECT sum(actual-expected) AS delta, sum(actual-expected)=sum(actual)-sum(expected) AND count(*)=2 AS ok_total FROM data WHERE actual IS NOT NULL AND expected IS NOT NULL'
  );
  const { queryId } = await record();
  const config = {
    sources: { orders: { queryId, labels: { delta: '净增（笔）' } } },
    claims: { summary: { source: 'orders', fact: { op: 'value', field: 'delta' } } },
  };
  await writeFile(sql, 'SELECT sum(actual) AS delta, count(actual)=count(*) AS ok_coverage FROM data');
  const incomplete = await record();
  await writeFile(spec, JSON.stringify({ ...config, sources: { orders: { queryId: incomplete.queryId } } }));
  await assert.rejects(checkReport({ evidence, spec }), /ok_coverage/);
  await writeFile(spec, JSON.stringify(config));
  const checked = JSON.parse(
    execFileSync(process.execPath, [
      join(root, 'scripts/report/report.mjs'),
      'check',
      '--evidence',
      evidence,
      '--spec',
      spec,
    ])
  );
  assert.equal(checked.claims.summary, '净增为 26 笔。');
  assert.equal(checked.queryCount, 1);
  await writeFile(html, '<body>净增为 26 笔。</body>');
  assert.equal((await checkReport({ evidence, spec, custom: html })).checks.artifact, 'quoted-text-only');
  await writeFile(html, '<body>净增为 22 笔。</body>');
  await assert.rejects(checkReport({ evidence, spec, custom: html }), /missing or changed/);
  const filePath = join(evidence, queryId + '.json');
  const altered = JSON.parse(await readFile(filePath, 'utf8'));
  altered.result.data[0].delta = 22;
  await writeFile(filePath, JSON.stringify(altered));
  await assert.rejects(checkReport({ evidence, spec, html }), /changed or is invalid/);
});

test('execute the actual DuckDB templates with gaps, zero denominators and duplicate cells', async () => {
  const contribution = (extra) =>
    contributions("('2026-01-01','A',2),('2026-02-01','A',4),('2026-01-01','B',1)" + extra);
  assert.equal((await contribution(",('2026-02-01','B',0)"))[0].net_change, 1);
  for (const extra of ['', ",('2026-02-01','B',NULL)"]) {
    const r = await contribution(extra);
    assert.equal(r.find((p) => p.segment === 'B').delta, null);
    assert.equal(r[0].net_change, null);
  }
  const rate = (extra) =>
    queryMethod('contribution/structural-effect', {
      period: 'p',
      segment: 'g',
      successes: 'n',
      eligible: 'd',
      baseline_period: '0',
      current_period: '1',
      source_relation: "(values (0,'A',72,90),(0,'B',2,10),(1,'A',9,10),(1,'B',27,90)" + extra + ') t(p,g,n,d)',
    });
  const [r] = await rate('');
  close(r.total_within_effect, 0.1);
  close(r.total_mix_effect, -0.48);
  close(r.overall_rate_change, -0.38);
  assert.equal((await rate(",(1,'C',1,10)"))[0].total_mix_effect, null);
  assert.equal((await rate(",(1,'C',12,10)"))[0].current_overall_rate, null);
  assert.equal((await rate(",(1,'A',12,10)"))[0].current_overall_rate, null);
  const cells = (extra) => episodeImpact('(1,1,16,4),(1,2,18,4)' + extra);
  assert.equal((await cells(''))[0].net_gap, 26n);
  const [g] = await cells(',(1,3,NULL,4)');
  assert.equal(g.observed_net_gap, 26n);
  assert.equal(g.net_gap, null);
  const [duplicate] = await cells(',(1,2,18,4)');
  assert.deepEqual([duplicate.ok_unique, duplicate.observed_net_gap, duplicate.net_gap], [false, null, null]);
});

const incrementsByGroup = (values, end = 2) =>
  queryMethod('contribution/increment-change', {
    source_relation: '(VALUES ' + values + ') t(p,g,v)',
    segment: 'g',
    period: 'p',
    amount: 'v',
    start_period: 0,
    middle_period: 1,
    end_period: end,
  });

test('increment changes require one snapshot per group at three equally spaced endpoints', async () => {
  for (const [last, middle] of [
    [2, ''],
    [2, ",(1,'B',4),(1,'B',4)"],
    [3, ",(1,'B',4)"],
  ]) {
    const rows = await incrementsByGroup(
      `(0,'A',1),(1,'A',2),(${last},'A',4),(0,'B',3),(${last},'B',6)${middle}`,
      last
    );
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.ok_balance === false && row.gain_change === null && row.contribution === null));
  }
});

test('signed contributions reconcile against all three independently measured endpoints', async () => {
  const data = await incrementsByGroup(
    "(0,'Direct',60),(1,'Direct',85),(2,'Direct',95),(0,'Partner',40),(1,'Partner',45),(2,'Partner',55)"
  );
  const expected = [
    { segment: 'Direct', first_value: 60, mid_value: 85, last_value: 95, ok_input: true },
    { segment: 'Partner', first_value: 40, mid_value: 45, last_value: 55, ok_input: true },
  ];
  const scope = { by: 'segment', totals: ['first_value', 'mid_value', 'last_value'] };
  auditScope(data, expected, scope);
  assert.throws(() => auditScope(data.slice(0, 1), expected, scope), /Population size/);
  assert.equal(data[0].gain_change, -10);
  assert.deepEqual(
    data.map((r) => [r.contribution, r.contribution / r.gain_change]),
    [
      [-15, 1.5],
      [5, -0.5],
    ]
  );
});

// Pair on the actual period, so a missing observation cannot turn into a multi-period gain.
const periodChanges = (source) => `WITH observations(p,v) AS (${source})
  SELECT a.p, a.v-b.v AS delta, CASE WHEN b.v>0 THEN (a.v-b.v)/b.v END AS rate,
    count(*) OVER (PARTITION BY a.p)=1 AS ok_period
  FROM observations a LEFT JOIN observations b ON a.p=b.p+1 ORDER BY a.p`;

test('period snapshots keep increments from the full timeline and leave gaps undefined', async () => {
  const sql = periodChanges('VALUES (2021,115),(2019,100),(2024,130),(2020,104),(2022,112)');
  const data = (await cx.runAndReadAll(sql)).getRowObjectsJS();
  const snapshots = data.filter(({ p }) => p === 2021 || p === 2024);
  assert.deepEqual(
    snapshots.map((r) => r.delta),
    [11, null]
  );
  const pairs = data.filter((r) => r.rate !== null);
  const peak = (op) => pairs[resolveFact(pairs, { op, by: 'p', field: 'rate' }).rowIndex].p;
  assert.equal(peak('argmax'), 2021);
  assert.equal(peak('argmin'), 2022);
  assert.equal(data.at(-1).rate, null);
});

test('the population fixture distinguishes peak growth rates from peak gains and reconciles seven regions', async (t) => {
  const file = fileURLToPath(
    new URL('../harbor-terminus/datasets/11-global-population/environment/input/population.csv', import.meta.url)
  );
  const datasetId = openDataset(t, file);
  const query = (statement) => ava(['query', datasetId, '--dsl', '-'], statement);
  const periods = rows(query(periodChanges(`SELECT "Year", "Value" FROM data WHERE "Country Code" = 'WLD'`)));
  assert.equal(periods.length, 65);
  const peak = (field) => {
    const pairs = periods.filter((r) => r[field] !== null);
    assert.equal(pairs.length, 64);
    const { rowIndex } = resolveFact(pairs, { op: 'argmax', by: 'p', field, decimals: 8 });
    return pairs[rowIndex];
  };
  const fastest = peak('rate'),
    largest = peak('delta');
  assert.equal(fastest.p, 1963);
  close(fastest.rate, 0.0213932947365);
  assert.deepEqual([largest.p, largest.delta], [1990, 91591891]);
  const regions = "'EAS','ECS','LCN','MEA','NAC','SAS','SSF'";
  const endpoints = rows(
    query(`SELECT "Country Code" AS segment,
    max("Value") FILTER ("Year"=2004) AS first_value,
    max("Value") FILTER ("Year"=2014) AS mid_value,
    max("Value") FILTER ("Year"=2024) AS last_value,
    count(*)=3 AND count(DISTINCT "Year")=3 AS ok_endpoints
    FROM data WHERE "Country Code" IN (${regions},'WLD') AND "Year" IN (2004,2014,2024) GROUP BY 1`)
  );
  const groups = endpoints.filter((r) => r.segment !== 'WLD');
  const world = endpoints.find((r) => r.segment === 'WLD');
  const totals = ['first_value', 'mid_value', 'last_value'];
  for (const key of totals)
    assert.equal(
      groups.reduce((n, r) => n + r[key], 0),
      world[key]
    );
  const measured = query(
    await methodSQL('contribution/increment-change', {
      source_relation: `(SELECT * FROM data WHERE "Country Code" IN (${regions}))`,
      segment: '"Country Code"',
      period: '"Year"',
      amount: '"Value"',
      start_period: 2004,
      middle_period: 2014,
      end_period: 2024,
    })
  );
  const data = rows(measured);
  auditScope(data, groups, { by: 'segment', totals });
  assert.equal(data.length, 7);
  for (const row of data) {
    assert.equal(row.contribution, row.last_value - 2 * row.mid_value + row.first_value);
    assert.deepEqual([row.earlier_total, row.later_total, row.gain_change], [861298215, 787740915, -73557300]);
  }
  assert.deepEqual(
    data.slice(0, 2).map((p) => [p.segment, p.contribution]),
    [
      ['EAS', -61703705],
      ['SSF', 53776034],
    ]
  );
});

test('tied peaks are retained, missing periods and zero bases do not create growth observations', async () => {
  const sql = periodChanges('VALUES (0,0),(1,2),(2,4),(3,NULL),(4,8),(5,10),(7,11)');
  const data = (await cx.runAndReadAll(sql)).getRowObjectsJS();
  assert.deepEqual(
    data.map((r) => r.delta),
    [null, 2, 2, null, null, 2, null]
  );
  assert.deepEqual(
    data.map((r) => r.rate),
    [null, null, 1, null, null, 0.25, null]
  );
  const peak = (field) =>
    resolveFact(
      data.filter((r) => r[field] !== null),
      { op: 'argmax', by: 'p', field }
    );
  assert.match(peak('delta').text, /1、2、5.*并列/);
  assert.equal(peak('rate').rowIndex, 0);
});
