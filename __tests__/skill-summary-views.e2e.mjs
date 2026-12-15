import assert from 'node:assert/strict';
import test from 'node:test';

import { DuckDBInstance } from '@duckdb/node-api';

import { vizInputSchema } from '../lib/contracts/visualize.js';
import { methodSQL, projection } from '../skills/ava/scripts/method.mjs';
import { renderResolvedReport } from '../skills/ava/scripts/report.mjs';
import { summaryChart } from '../skills/ava/scripts/summary-views.mjs';

import groupA from './helpers/ava-methods-a.mjs';
import groupB from './helpers/ava-methods-b.mjs';

async function measure(t, method, overrides = {}) {
  const fixture = [...groupA, ...groupB].find((f) => f.name === method);
  const db = await DuckDBInstance.create(':memory:');
  const cx = await db.connect();
  t.after(() => {
    cx.closeSync();
    db.closeSync();
  });
  const reader = await cx.runAndReadAll(await methodSQL(method, { ...fixture.params, ...overrides }));
  const convert = (v) => (typeof v === 'bigint' ? Number(v) : v instanceof Date ? v.toISOString().slice(0, 10) : v);
  const rows = reader
    .getRowObjectsJS()
    .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, convert(v)])));
  for (const row of rows) {
    const flags = Object.keys(row).filter((k) => k.startsWith('ok_'));
    assert.ok(flags.length && flags.every((k) => row[k] === true));
  }
  return projection({ method }, rows);
}

async function render(checked, options = {}) {
  const charts = [];
  const review = [];
  const visual = { source: 'checked', caption: '范围', ...options };
  const html = await renderResolvedReport(
    { title: '对照', claims: {}, sections: [{ heading: '结果', visual }], sourceNote: '样本' },
    { claims: {}, audited: new Map(), project: () => checked },
    {
      review,
      validate: (chart) => {
        const result = vizInputSchema.parse(chart);
        charts.push(result.config);
        return result;
      },
    }
  );
  return { html, charts, review };
}

test('a single event or target pair stays tabular, multiple comparisons keep signed values and exact support', async (t) => {
  const events = 'anomaly/persistent-anomaly';
  const pairs = 'association/correlation-matrix';
  for (const method of [events, pairs]) {
    const checked = await measure(t, method);
    assert.equal(summaryChart(checked), null);
    assert.deepEqual((await render(checked)).charts, []);
  }
  const episodes = await measure(t, events, { minimum_run: 1 });
  const { charts, html } = await render(episodes);
  assert.deepEqual(charts[0].data, [
    { category: '2026-01-01', value: 6 },
    { category: '2026-01-03', value: -5 },
  ]);
  assert.match(html, /日均偏差/);
  const correlation = await measure(t, pairs, {
    source_relation:
      "(VALUES (1,'z',2),(2,'z',3),(3,'z',4),(1,'y',9),(2,'y',7),(3,'y',5),(1,'w',6),(2,'w',4),(3,'w',2)) t(i,f,v)",
  });
  const matrix = await render(correlation);
  assert.equal(correlation.data.length, 3);
  assert.deepEqual(matrix.charts[0].data.map((d) => d.category).sort(), ['w / y', 'y / z']);
  assert.match(matrix.html, /含目标指标/);
  correlation.data[0].pearson_r = null;
  assert.equal(summaryChart(correlation), null);
});

test('summaries retain the full search table and use only supported projected percentage points', async (t) => {
  const checked = await measure(t, 'segment/subgroup-discovery');
  const snapshot = structuredClone(checked);
  const { charts, html } = await render(checked);
  const supported = checked.data.filter((r) => r.sufficient_screening_support);
  assert.deepEqual(
    charts[0].data.map((d) => d.value),
    supported.map((r) => r.rate_gap)
  );
  assert.equal(Math.max(...charts[0].data.map((d) => d.value)), 50);
  assert.match(html, /样本不足/);
  assert.match(html, /维度一 × 维度二/);
  assert.deepEqual((await render(checked, { type: 'table' })).charts, []);
  assert.deepEqual(checked, snapshot);
});

test('only one partition feeds the chart, ambiguous captions and missing coordinates keep the table', async (t) => {
  const checked = await measure(t, 'contribution/multidimensional-contribution');
  const { charts } = await render(checked);
  assert.deepEqual(charts[0].data, [
    { category: 'E / A', value: -6 },
    { category: 'E / B', value: 3 },
  ]);
  const [a, b] = checked.data.filter((r) => r.partition_name === 'region_channel');
  a.key1 = 'E / A';
  a.key2 = 'B';
  b.key2 = 'A / B';
  assert.equal(summaryChart(checked), null);
  const days = await measure(t, 'anomaly/multidimensional-anomaly');
  assert.deepEqual(
    (await render(days)).charts[0].data.map((d) => d.value),
    [-3, 1]
  );
  days.data[0].gap = null;
  assert.deepEqual((await render(days)).charts, []);
});

test('two-period comparisons exclude totals and preserve missing periods instead of plotting zeros', async (t) => {
  const checked = await measure(t, 'trend/significant-change');
  const { charts, html } = await render(checked);
  assert.equal(charts[0].group, true);
  assert.deepEqual(charts[0].data, [
    { category: 'A', value: 20, group: '基期' },
    { category: 'A', value: 28, group: '本期' },
  ]);
  assert.match(html, /overall/);
  const partial = await measure(t, 'trend/significant-change', {
    segment: "CASE WHEN d<'2026-01-03' THEN 'a' ELSE 'b' END",
  });
  const missing = await render(partial);
  assert.match(missing.html, /missing_period/);
  assert.deepEqual(missing.charts, []);
});

test('dense quantiles reuse the complete visible table instead of duplicating it', async (t) => {
  const checked = await measure(t, 'distribution/distribution-pattern');
  const { charts } = await render(checked);
  assert.equal(charts[0].group, true);
  assert.deepEqual(
    charts[0].data.map((d) => d.value),
    [-0.9, -0.5, -0.1, 5, 5, 5]
  );
  const dense = await measure(t, 'distribution/distribution-pattern', {
    source_relation: '(SELECT i AS id, i%20 AS g, i AS v FROM range(120) t(i)) src',
  });
  const table = await render(dense);
  assert.deepEqual(table.charts, []);
  assert.equal(table.html.match(/<table>/g).length, 1);
  assert.equal(table.html.match(/<tr>/g).length, 21);
  assert.ok(table.review.some((r) => r.display === 'table' && r.comparison === dense.visual.companions[0].caption));
});

test('crossing the grouped bar limit keeps all weights and rates in readable matrices', async (t) => {
  const strata = (n) =>
    measure(t, 'association/simpsons-paradox', {
      source_relation: `(SELECT 'S'||i AS s, g,
        CASE WHEN i%2=1 THEN visits_high ELSE visits_low END AS d,
        CASE WHEN i%2=1 THEN won_high ELSE won_low END AS n
        FROM range(1, ${n + 1}) t(i)
        CROSS JOIN (VALUES ('a',90,10,81,2), ('b',10,90,10,27)) v(g,visits_high,visits_low,won_high,won_low))`,
    });
  const small = await render(await strata(9));
  assert.deepEqual(
    small.charts.map((c) => c.type),
    ['bar', 'bar', 'column']
  );
  const checked = await strata(10);
  const { charts, html, review } = await render(checked, { mark: { x: '总体' } });
  assert.equal(charts.length, 1);
  assert.equal(charts[0].data.length, 11);
  const matrices = [...html.matchAll(/<aside>(.*?)<\/aside>/gs)].map(([, body]) => {
    assert.match(body, /分层 · %/);
    assert.match(body, /A 组<\/th><th scope="col">B 组/);
    return [...body.matchAll(/<tr><td>(.*?)<\/td><\/tr>/g)].map(([, row]) => row.split('</td><td>'));
  });
  assert.deepEqual(matrices, [
    checked.data.map(({ stratum, weight_a, weight_b }) => [stratum, String(weight_a), String(weight_b)]),
    checked.data.map(({ stratum, rate_a, rate_b }) => [stratum, String(rate_a), String(rate_b)]),
  ]);
  assert.deepEqual(
    review.filter((r) => r.display === 'table' && r.reason.includes('过密')).map((r) => r.comparison),
    checked.visual.companions.map((c) => c.caption)
  );
  const selected = await render(checked, { select: { by: 'stratum', key: 'S1' } });
  assert.doesNotMatch(selected.html, /<aside>|S10/);
  const large = await render(await strata(24));
  assert.deepEqual(large.charts, []);
  assert.equal(large.html.match(/<table>/g).length, 1);
  assert.match(large.html, /A 组内权重（%）/);
});

test('dense and long sector labels preserve the full composition without introducing extra slices', async (t) => {
  const checked = await measure(t, 'distribution/concentration', {
    source_relation: "(SELECT 'G'||i AS g, i AS v FROM range(1,8) t(i))",
  });
  const { charts, html, review } = await render(checked);
  assert.deepEqual(
    charts.map((c) => c.type),
    ['line']
  );
  const panel = html.match(/<aside>(.*?)<\/aside>/s)?.[1];
  assert.match(panel, /份额（%）/);
  assert.equal(panel.match(/<tr>/g).length, 8);
  assert.match(panel, /<td>G7<\/td><td>25<\/td>/);
  assert.ok(review.some((r) => r.type === 'pie' && r.display === 'table'));
  const zero = await measure(t, 'distribution/concentration', {
    source_relation: "(VALUES ('A',2),('B',1),('C',0)) t(g,v)",
  });
  assert.match((await render(zero)).html, /<aside>.*?<td>C<\/td><td>0<\/td>/s);
  const long = await measure(t, 'distribution/concentration', {
    source_relation: "(VALUES ('A',2),('long label',1)) t(g,v)",
  });
  assert.match((await render(long)).html, /<aside>.*?<td>long label<\/td>/s);
  checked.data[0].share = -10;
  assert.equal(summaryChart(checked), null);
  for (const row of checked.data) row.share = 0;
  assert.equal(summaryChart(checked), null);
});

test('aggregate and group coefficients retain scope, slopes are compared only when fully supported', async (t) => {
  const strata = await measure(t, 'association/stratified-association', {
    stratum: "CASE WHEN s='A' THEN '总体' ELSE s END",
  });
  const { charts } = await render(strata);
  const labels = charts[0].data.map((d) => d.category);
  assert.ok(labels.includes('总体') && labels.includes('分层 总体'));
  assert.equal(labels.length, 3);
  const trends = await measure(t, 'trend/trend-divergence');
  assert.deepEqual((await render(trends)).charts[0].data, [
    { category: 'all', value: 2 },
    { category: 'part', value: -1 },
  ]);
  const insufficient = await measure(t, 'trend/trend-divergence', { minimum_days: 5 });
  const noSlope = await render(insufficient);
  assert.deepEqual(noSlope.charts, []);
  assert.match(noSlope.html, /insufficient_support/);
});
