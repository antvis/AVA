// After npm run build:cjs, run node --test __tests__/skill-*.e2e.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, readdir, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { DuckDBInstance } from '@duckdb/node-api';

import { answer, change, impact, mix, series } from '../skills/ava/scripts/analyze.mjs';
import { scan } from '../skills/ava/scripts/discover.mjs';
import { checkEvidence } from '../skills/ava/scripts/evidence.mjs';

const root = fileURLToPath(new URL('../skills/ava', import.meta.url));
const result = (...data) => ({ data, rowCount: data.length });
const close = (actual, expected) =>
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8, actual + ' vs ' + expected);
const command = (script, ...args) =>
  execFileSync(process.execPath, [join(root, 'scripts', script + '.mjs'), ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();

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

test('net contributions keep offsets over 100% and reconcile both levels, including zero net', () => {
  const a = { segment: 'store', baseline: 370, current: 305 },
    b = { segment: 'site', baseline: 170, current: 255 },
    c = { segment: 'partner', baseline: 100, current: 100 };
  const totals = result({ baseline: 640, current: 660 });
  const r = change(result(a, b, c), totals);
  assert.deepEqual([r.net, r.gains, r.losses, r.movement], [20, 85, 65, 150]);
  assert.deepEqual(
    r.parts.map((p) => p.netShare),
    [4.25, -3.25, 0]
  );
  assert.throws(() => change(result(a, b), totals), /reconcile/);
  assert.throws(() => change(result(a, a), totals), /Duplicate/);
  assert.throws(() => change(result({ ...a, current: null }, b, c), totals), /Missing/);
  assert.throws(() => change(result({ ...a, current: 2 ** 54 }, b, c), totals), /unsafe/);
  const flat = change(result(a, { ...b, current: 235 }), result({ baseline: 540, current: 540 }));
  assert.deepEqual(
    flat.parts.map((r) => r.netShare),
    [null, null]
  );
});

test('pooled rate distinguishes within-group gains from mix and rejects invalid counts', () => {
  const a = { segment: 'advice', n0: 660, d0: 750, n1: 297, d1: 330 },
    b = { segment: 'aftercare', n0: 120, d0: 250, n1: 385, d1: 770 };
  const totals = result({ n0: 780, d0: 1000, n1: 682, d1: 1100 });
  const r = mix(result(a, b), totals);
  close(r.deltaPP, -16);
  close(r.withinPP, 2);
  close(r.mixPP, -18);
  assert.throws(() => mix(result({ ...a, n1: 331 }, b), result({ ...totals.data[0], n1: 716 })), /Invalid/);
  const z = mix(result(a, { ...b, n1: 0, d1: 0 }), result({ ...totals.data[0], n1: 297, d1: 330 }));
  assert.deepEqual(z.unsupported, ['aftercare']);
  assert.equal(z.mixPP, null);
  close(z.current, 0.9);
});

test('matched excess preserves missing cells and does not assume zero for an empty comparison', () => {
  const pairs = result(
    ...[
      [12, 19],
      [10, 21],
      [8, null],
      [8, 6],
      [9, 10],
      [6, 4],
    ].map(([baseline, current], i) => ({ segment: String(i), baseline, current }))
  );
  const r = impact(pairs, 6);
  assert.deepEqual([r.matched, r.observedNet, r.fullNet, r.excess, r.shortfall], [5, 15, null, 19, 4]);
  assert.throws(() => impact(pairs, 7), /expected cell count/);
  assert.equal(impact(result({ segment: 'A', baseline: null, current: 1 }), 1).observedNet, null);
});

test('candidate discovery catches hidden movement and requires complete, unique input', () => {
  const input = { metric: 'orders', period: 'month', group: 'shop', mode: 'amount', value: 'n' };
  const table = result(
    ...[100, 90, 80, 70].flatMap((a, i) =>
      ['A', 'B'].map((shop) => ({ month: '2026-0' + (i + 1), shop, n: shop === 'A' ? a : 170 - a }))
    )
  );
  const r = scan(table, input);
  assert.ok(r.candidates.some((f) => f.kind === 'crossing' && f.firstObservedAhead === '2026-03'));
  assert.throws(() => scan({ ...table, truncated: true }, input), /Truncated/);
  assert.throws(() => scan(result(...table.data, table.data[0]), input), /duplicate/);
  assert.throws(() => scan({ ...table, rowCount: 10 }, input), /Incomplete/);
});

test('checked answer rejects hand-written digits, missing fields, false and unknown checks', () => {
  const row = { delta: 26, ok_sum: true };
  assert.equal(answer(result(row), '多 {{delta}} 笔'), '多 26 笔');
  for (const text of ['多 22 笔', '多 ２２ 笔', '多 {{typo}} 笔', '多 {{delta} 笔'])
    assert.throws(() => answer(result(row), text));
  for (const ok_sum of [false, 0, 'true', null])
    assert.throws(() => answer(result({ delta: 26, ok_sum }), '{{delta}}'), /Check failed/);
  assert.throws(() => answer(result({ delta: 26 }), '{{delta}}'), /Boolean/);
  assert.throws(() => answer(result(row, row), '{{delta}}'), /exactly one/);
});

test('AVA SDK to verified text and internal evidence checks the final static report', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ava-claims-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'late orders.csv'),
    sql = join(dir, 'check.sql'),
    results = join(dir, 'out.json');
  const evidence = join(dir, 'evidence'),
    spec = join(dir, 'spec.json'),
    html = join(dir, 'report.html');
  await writeFile(file, 'day,actual,expected\n21,16,4\n22,18,4\n23,,4\n');
  assert.equal(JSON.parse(command('local', file)).models[0].name, 'data');
  await writeFile(
    sql,
    'SELECT sum(actual-expected) AS delta, sum(actual-expected)=sum(actual)-sum(expected) AND count(*)=2 AS ok_total FROM data WHERE actual IS NOT NULL AND expected IS NOT NULL'
  );
  const saved = command('local', file, sql, evidence);
  await writeFile(results, saved);
  assert.equal(command('analyze', 'answer', results, '净增 {{delta}} 笔'), '净增 26 笔');
  const { queryId } = JSON.parse(saved);
  const config = {
    summary: { queryId, text: '净增 {{delta}} 笔' },
    east: { queryId, text: '可配对增量为 {{delta}} 笔' },
  };
  for (const change of [
    { summary: { queryId, text: '净增 22 笔' } },
    { summary: { queryId, text: '净增 {{missing}} 笔' } },
    { east: { queryId, text: '增量为 22 笔' } },
    { east: { queryId, text: '增长' } },
  ]) {
    await writeFile(spec, JSON.stringify({ ...config, ...change }));
    await assert.rejects(checkEvidence({ evidence, spec }));
  }
  await writeFile(sql, 'SELECT sum(actual) AS delta, count(actual)=count(*) AS ok_coverage FROM data');
  const incomplete = JSON.parse(command('local', file, sql, evidence));
  await writeFile(spec, JSON.stringify({ ...config, east: { ...config.east, queryId: incomplete.queryId } }));
  await assert.rejects(checkEvidence({ evidence, spec }), /ok_coverage/);
  await writeFile(spec, JSON.stringify(config));
  const checked = JSON.parse(command('evidence', 'check', '--evidence', evidence, '--spec', spec));
  assert.equal(checked.claims.summary, '净增 26 笔');
  assert.equal(checked.queryCount, 1);
  await writeFile(html, '<body>净增 26 笔<p>可配对增量为 26 笔</p></body>');
  assert.equal((await checkEvidence({ evidence, spec, html })).verified, true);
  await writeFile(html, '<body>净增 22 笔<p>可配对增量为 26 笔</p></body>');
  await assert.rejects(checkEvidence({ evidence, spec, html }), /missing or changed/);
  const filePath = join(evidence, queryId + '.json');
  const altered = JSON.parse(await readFile(filePath, 'utf8'));
  altered.result.data[0].delta = 22;
  await writeFile(filePath, JSON.stringify(altered));
  await assert.rejects(checkEvidence({ evidence, spec, html }), /changed or is invalid/);
});

test('execute the actual DuckDB templates with gaps, zero denominators and duplicate cells', async (t) => {
  const db = await DuckDBInstance.create(':memory:'),
    cx = await db.connect();
  t.after(() => {
    cx.closeSync();
    db.closeSync();
  });
  async function query(method, params) {
    const doc = await readFile(join(root, 'references/methods', method + '.md'), 'utf8');
    const sql = doc
      .split('```sql')[1]
      .split('```')[0]
      .replace(/\{\{(\w+)\}\}/g, (_, key) => {
        assert.ok(key in params, key);
        return params[key];
      });
    return (await cx.runAndReadAll(sql)).getRowObjects();
  }
  const contribution = (extra) =>
    query('contribution/change-contribution', {
      event_date: 'd',
      segment: 'g',
      amount: 'v',
      source_relation:
        "(values ('2026-01-01','A',2), ('2026-02-01','A',4), ('2026-01-01','B',1)" + extra + ') t(d,g,v)',
      baseline_start: "'2026-01-01'",
      baseline_end: "'2026-02-01'",
      current_start: "'2026-02-01'",
      current_end: "'2026-03-01'",
    });
  assert.equal(Number((await contribution(",('2026-02-01','B',0)"))[0].net_change), 1);
  for (const extra of ['', ",('2026-02-01','B',NULL)"]) {
    const r = await contribution(extra);
    assert.equal(r.find((p) => p.segment === 'B').delta, null);
    assert.equal(r[0].net_change, null);
  }
  const rate = (extra) =>
    query('contribution/structural-effect', {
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
  const cells = (extra) =>
    query('anomaly/anomaly-impact', {
      episode_id: 'e',
      cell_id: 'c',
      observed: 'v',
      expected: 'b',
      source_relation: '(values (1,1,16,4),(1,2,18,4)' + extra + ') t(e,c,v,b)',
    });
  assert.equal(Number((await cells(''))[0].net_gap), 26);
  const [g] = await cells(',(1,3,NULL,4)');
  assert.equal(Number(g.observed_net_gap), 26);
  assert.equal(g.net_gap, null);
  const [duplicate] = await cells(',(1,2,18,4)');
  assert.deepEqual([duplicate.ok_unique, duplicate.observed_net_gap, duplicate.net_gap], [false, null, null]);
});

test('the population fixture distinguishes peak growth rates from peak gains and reconciles seven regions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ava-period-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = fileURLToPath(
    new URL('../harbor-terminus/datasets/11-global-population/environment/input/population.csv', import.meta.url)
  );
  const sql = join(dir, 'population.sql');
  const query = async (name, statement) => {
    const path = join(dir, name + '.json');
    await writeFile(sql, statement);
    await writeFile(path, command('local', file, sql));
    return path;
  };
  const periods = await query(
    'periods',
    'SELECT "Year" AS "key", "Year" AS "index", "Value" AS "value" FROM data WHERE "Country Code" = \'WLD\''
  );
  const trend = JSON.parse(command('analyze', 'series', periods, '65'));
  assert.deepEqual([trend.expectedPairs, trend.deltaPairs, trend.ratePairs], [64, 64, 64]);
  assert.deepEqual(
    trend.highRate.map((r) => r.key),
    [1963]
  );
  close(trend.highRate[0].rate, 0.0213932947365);
  assert.deepEqual(
    trend.highDelta.map((r) => [r.key, r.delta]),
    [[1990, 91591891]]
  );
  const endpoints = (codes) => `SELECT "Country Code" AS segment,
    max("Value") FILTER ("Year"=2004) AS "start",
    max("Value") FILTER ("Year"=2014) AS middle,
    max("Value") FILTER ("Year"=2024) AS "end",
    count(*)=3 AND count(DISTINCT "Year")=3 AS ok_endpoints
    FROM data WHERE "Country Code" IN (${codes}) AND "Year" IN (2004,2014,2024) GROUP BY 1`;
  const groups = await query('groups', endpoints("'EAS','ECS','LCN','MEA','NAC','SAS','SSF'"));
  const totals = await query('totals', endpoints("'WLD'"));
  const r = JSON.parse(command('analyze', 'increments', groups, totals));
  assert.deepEqual([r.before, r.after, r.difference], [861298215, 787740915, -73557300]);
  assert.deepEqual(
    r.contributions.slice(0, 2).map((p) => [p.name, p.difference]),
    [
      ['EAS', -61703705],
      ['SSF', 53776034],
    ]
  );
});

test('tied peaks are retained, missing periods and zero bases do not create growth observations', () => {
  const calendar = [0, 2, 4, null, 8, 10].map((value, index) => ({ key: 'p' + index, index, value }));
  const r = series(result(...calendar), 6);
  assert.deepEqual([r.expectedPairs, r.deltaPairs, r.ratePairs], [5, 3, 2]);
  assert.deepEqual(
    r.highDelta.map((row) => row.key),
    ['p1', 'p2', 'p5']
  );
  assert.deepEqual(
    r.highRate.map((row) => row.key),
    ['p2']
  );
  assert.throws(() => series(result(...calendar), 7), /expected number/);
  assert.throws(() => series(result(...calendar.slice(1, 3), ...calendar.slice(4)), 4), /Nonconsecutive/);
});
