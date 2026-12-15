// Inspect the values a reader actually sees, including the no-JS table.
import assert from 'node:assert/strict';
import test from 'node:test';

import { DuckDBInstance } from '@duckdb/node-api';

import { vizInputSchema } from '../lib/contracts/visualize.js';
import { methodSQL, projection } from '../skills/ava/scripts/method.mjs';
import { renderResolvedReport } from '../skills/ava/scripts/report.mjs';

import groupA from './helpers/ava-methods-a.mjs';
import groupB from './helpers/ava-methods-b.mjs';

async function run(t, method, source_relation, detail = false) {
  const fixture = [...groupA, ...groupB].find((f) => f.name === method);
  const params = { ...fixture.params, ...(source_relation && { source_relation }) };
  if (method === 'segment/segment-lift') params.minimum_support = 10;
  const db = await DuckDBInstance.create(':memory:');
  const cx = await db.connect();
  t.after(() => {
    cx.closeSync();
    db.closeSync();
  });
  const result = await cx.runAndReadAll(await methodSQL(method, params, detail));
  const rows = result
    .getRowObjectsJS()
    .map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === 'bigint' ? Number(value) : value instanceof Date ? value.toISOString().slice(0, 10) : value,
        ])
      )
    );
  for (const r of rows) {
    const checks = Object.keys(r).filter((k) => k.startsWith('ok_'));
    assert.ok(checks.length && checks.every((k) => r[k] === true));
  }
  const projected = await projection({ method, detail }, rows);
  return async (override = {}) => {
    const charts = [],
      review = [];
    const visual = { source: 'checked', caption: '结果', ...override };
    const html = await renderResolvedReport(
      { title: '对照', sourceNote: '样本', claims: {}, sections: [{ heading: '结果', visual }] },
      { claims: {}, project: () => projected, audited: new Map() },
      {
        review,
        validate: (chart) => {
          const config = vizInputSchema.parse(chart);
          charts.push(config.config);
          return config;
        },
      }
    );
    const figure = html.match(/<figure>(.*?)<\/figure>/su)[1];
    // Separate the main evidence from each companion's own no-script table.
    const primary = figure.replace(/<aside>.*?<\/aside>/gs, '');
    const table = [...primary.matchAll(/<tr>(.*?)<\/tr>/gs)].map(([, row]) =>
      [...row.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gs)].map(([, v]) => v.replace(/<[^>]*>/g, ''))
    );
    return { charts, review, table, note: figure.split('<div class="plot"')[0], figure };
  };
}

test('Lift shows both denominators and calls out a misleading 1/1 before the chart', async (t) => {
  const view = await run(
    t,
    'segment/segment-lift',
    `(SELECT i AS id, CASE WHEN i=0 THEN 'A' WHEN i<=50 THEN 'B' ELSE 'C' END AS g,
          i=0 OR (i-1)%50<5 AS won FROM range(101) t(i)) src`
  );
  const { charts, review, table, note, figure } = await view({ mark: { x: 'A' } });
  const unmarked = await view();
  assert.equal(charts.length, 2);
  assert.deepEqual(charts[0].data, unmarked.charts[0].data);
  assert.deepEqual(charts[1], unmarked.charts[1]);
  assert.equal(charts[0].axisXTitle, '群体');
  assert.equal(charts[0].axisYTitle, '相对对照组的差距（个百分点）');
  assert.equal(charts[0].data.find((d) => d.category === 'A').value, 90);
  assert.match(note, /A.*样本不足|样本不足.*A/);
  assert.match(note, /1.*100/);
  assert.ok(review.some((r) => r.reason?.includes('样本不足')));
  assert.deepEqual(
    table.find((r) => r[0] === 'A'),
    ['A', '90', '1', '100', '否', '100', '10', '10']
  );
  assert.match(figure, /<mark>90<\/mark>/);
  const compact = await view({ type: 'table', columns: ['segment', 'group_rate'] });
  assert.deepEqual(
    compact.table.find((r) => r[0] === 'A'),
    ['A', '100']
  );
  assert.ok(compact.review.some((r) => r.reason?.includes('样本')));
});

test('Simpson reversal charts the observed overall gap once and keeps the strata, rates, support and weights', async (t) => {
  const render = await run(t, 'association/simpsons-paradox');
  const { charts, table, note, figure } = await render();
  assert.deepEqual(
    charts[0].data.map((d) => [d.category, d.value]),
    [
      ['总体', -46],
      ['X', 10],
      ['Y', 10],
    ]
  );
  assert.deepEqual(table.slice(1), [
    ['总体', '-46', '83', '37', '100', '100', '100', '100'],
    ['X', '10', '90', '100', '90', '10', '90', '10'],
    ['Y', '10', '20', '30', '10', '90', '10', '90'],
  ]);
  assert.doesNotMatch(note, /标准化/);
  assert.match(figure, /chart-2-values.*81\/90.*10\/10.*标准化.*各占一半.*55%.*65%/s);
  // The aggregate is a valid anchor on the main chart only. Both comparisons
  // still show the underlying strata, where the sign of the difference flips.
  const marked = await render({ mark: { x: '总体' } });
  assert.equal(marked.charts.length, 3);
  assert.deepEqual(marked.charts[0].annotations[0].data, charts[0].data[0]);
  assert.deepEqual(marked.charts[0].data, charts[0].data);
  assert.deepEqual(marked.charts.slice(1), charts.slice(1));
  const single = await render({ select: { by: 'stratum', key: 'X' } });
  assert.equal(single.charts.length, 1);
  assert.deepEqual(
    single.charts[0].data.map((d) => d.category),
    ['X']
  );
  assert.doesNotMatch(single.figure, /标准化|81\/90/);
  assert.equal((await render()).charts[0].data.length, 3);
});

test('An observed stratum named 总体 cannot overwrite the aggregate, even with unequal sample sizes', async (t) => {
  const render = await run(
    t,
    'association/simpsons-paradox',
    "(VALUES ('总体','a',1,2),('总体','b',1,2),('Y','a',1,3),('Y','b',3,6)) t(s,g,n,d)"
  );
  const { charts, table } = await render();
  assert.equal(new Set(charts[0].data.map((d) => d.category)).size, 3);
  assert.deepEqual(table[1].slice(1), ['10', '40', '50', '5', '8', '100', '100']);
});

test('ROAS keeps the profit reversal visible and preserves the cost basis and zeros', async (t) => {
  const render = await run(t, 'opportunity/input-output-efficiency');
  const { charts, table, note, review } = await render();
  assert.deepEqual(
    charts[0].data.map((d) => d.value),
    [5, 6]
  );
  assert.match(note, /亏损.*B.*-3|B.*-3.*亏损/);
  assert.ok(review.some((r) => r.reason?.includes('亏损')));
  assert.deepEqual(table[1], ['A', '5', '2', '25', '2', '10', '6']);
  assert.deepEqual(table[2], ['B', '6', '-3', '-33.33', '1', '6', '8']);
  const alternative = await render({ y: 'included_cost_profit' });
  assert.deepEqual(
    alternative.charts[0].data.map((d) => d.value),
    [2, -3]
  );
  const zero = await run(t, 'opportunity/input-output-efficiency', "(VALUES ('C',0,0,10)) t(g,s,c,v)");
  const limits = await zero();
  assert.equal(limits.charts.length, 0);
  assert.deepEqual(limits.table[1], ['C', '—', '10', '—', '0', '10', '0']);
  assert.doesNotMatch(limits.note, /亏损/);
});

test('multi-line evidence keeps one row per day, including the exact marked series and flags', async (t) => {
  const render = await run(t, 'anomaly/dynamic-baseline');
  const { charts, table, figure } = await render({ mark: { x: '2026-01-15', group: '历史基准' } });
  assert.equal(charts[0].data.length, 8);
  assert.deepEqual(charts[0].data, (await render()).charts[0].data);
  assert.equal(charts[0].annotations[0].type, 'point');
  assert.deepEqual(charts[0].annotations[0].data, { time: '2026-01-15', group: '历史基准' });
  assert.equal(table.length, 3);
  assert.deepEqual(table[1].slice(0, 3), ['2026-01-15', '20', '10']);
  assert.deepEqual(table[2].slice(-3), ['2', '是', 'constant_baseline_departure']);
  assert.match(figure, /<mark>10<\/mark>/);
  const differentSeries = await render({ series: ['value', 'baseline'] });
  assert.equal(differentSeries.table.length, 5);
  assert.doesNotMatch(differentSeries.figure, /筛查状态/);
  const sustained = await (await run(t, 'trend/sustained-trend'))();
  assert.deepEqual(
    sustained.table.slice(1).map((r) => r.slice(-2)),
    [
      ['1', '否'],
      ['2', '是'],
      ['0', '否'],
    ]
  );
});

test('all four detail projections keep original support, actual or baseline values aligned with each point', async (t) => {
  const detail = async (method) => (await run(t, method, undefined, true))();
  const days = await detail('anomaly/persistent-anomaly');
  assert.equal(days.table.length, 5);
  assert.deepEqual(days.table[1].slice(1), ['12', '10', '2', '是']);
  const points = await detail('association/stratified-association');
  assert.ok(points.table.slice(1).every((r) => r.at(-1) === '3'));
  const histogram = await detail('distribution/distribution-pattern');
  assert.ok(
    histogram.table
      .slice(1)
      .filter((r) => r[1] === 'A')
      .every((r) => r.at(-1) === '1')
  );
  const trends = await detail('trend/trend-divergence');
  assert.deepEqual(trends.table.find((r) => r[1] === 'part' && r[0] === '2026-01-03').slice(-2), ['80', '8']);
});

test('a partially covered episode keeps only paired evidence and never fills a missing waterfall step', async (t) => {
  const render = await run(t, 'anomaly/anomaly-impact', '(VALUES (1,1,7,10),(1,2,NULL,10)) t(e,c,v,b)');
  const { charts, table, review } = await render();
  assert.deepEqual(charts, []);
  assert.deepEqual(table[1], ['1', '1', '2', '1', '-3']);
  assert.ok(review.some((r) => r.display === 'table' && r.reason.includes('配对')));
});

test('waterfalls keep counts separately from effects, and selecting an episode retains just its own support', async (t) => {
  const render = await run(t, 'contribution/structural-effect');
  const structure = await render();
  const [waterfall, weights, rates] = structure.charts;
  assert.equal(waterfall.type, 'waterfall');
  assert.equal(weights.type, 'bar');
  assert.equal(rates.type, 'column');
  assert.deepEqual(weights.style.palette, rates.style.palette);
  assert.deepEqual(
    weights.data.map((d) => d.value),
    [90, 10, 10, 90]
  );
  assert.deepEqual(
    rates.data.map((d) => d.value),
    [90, 100, 20, 30]
  );
  const single = await render({ type: 'waterfall' });
  assert.deepEqual(single.charts, [waterfall]);
  const paired = await render({
    type: 'column',
    x: 'segment',
    y: 'r0',
    series: ['r0', 'r1'],
    mark: { x: 'B', group: '本期' },
  });
  assert.equal(paired.charts.length, 1);
  assert.deepEqual(paired.charts[0].data, rates.data);
  assert.match(paired.figure, /<mark>30<\/mark>/);
  assert.doesNotMatch(paired.figure, /基期权重|本期权重/);
  assert.deepEqual(
    structure.table.find((r) => r[0] === 'A'),
    ['A', '90', '10', '90', '100', '90', '10']
  );
  assert.deepEqual(
    structure.table.find((r) => r[0] === 'B'),
    ['B', '10', '90', '20', '30', '10', '90']
  );
  const episodes = await run(t, 'anomaly/anomaly-impact', '(VALUES (1,1,7,10),(2,1,4,10),(2,2,12,10)) t(e,c,v,b)');
  const all = await episodes();
  assert.equal(all.charts.length, 0);
  assert.ok(all.table[0].includes('可配对格数'));
  const selected = await episodes({ select: { by: 'episode_id', key: 2 } });
  assert.equal(selected.charts[0].type, 'waterfall');
  assert.deepEqual(selected.table.at(-1), ['2', '2', '2']);
});

test('funnel drop-offs remain distinguishable from downstream opportunity and gap estimates keep denominators', async (t) => {
  const funnel = await (await run(t, 'opportunity/funnel-bottleneck'))({ decimals: 3 });
  assert.deepEqual(funnel.table[2], ['signup', '2', '1', '66.667', '66.667', '0.375']);
  assert.deepEqual(funnel.table[3], ['pay', '1', '1', '50', '33.333', '0.5']);
  const gap = await (await run(t, 'opportunity/benchmark-gap'))();
  assert.deepEqual(gap.table[1], ['A', '8', '80', '50', '60', '10']);
  assert.deepEqual(gap.table[2], ['B', '0', '20', '80', '60', '-20']);
});

test('screening decisions, missing observations and cumulative thresholds survive default presentation', async (t) => {
  const rows = async (method) => (await (await run(t, method))()).table.slice(1);
  const cells = await rows('anomaly/multidimensional-anomaly');
  assert.deepEqual(
    cells.map((r) => r.slice(-3)),
    [
      ['4', '是', '0'],
      ['4', '否', '0'],
    ]
  );
  const shifts = await rows('trend/change-point');
  assert.deepEqual(shifts[1].slice(-5), ['2', '2', '2', '6', 'retrospective_candidate']);
  const change = await rows('trend/significant-change');
  assert.ok(change.length && change.every((r) => r.at(-1) === '是'));
  const diverging = await rows('trend/trend-divergence');
  assert.deepEqual(diverging.find((r) => r[0] === 'part').slice(-3), ['opposite_direction', '否', '是']);
  const stability = await rows('segment/segment-stability');
  assert.deepEqual(stability.find((r) => r[1] === 'A').slice(-3), ['10', '10', 'consistently_above']);
  const distribution = await rows('distribution/distribution-pattern');
  assert.deepEqual(distribution[0], ['A', '2', '1', '-0.9', '-0.5', '-0.1', '50']);
  const tail = await rows('distribution/long-tail');
  assert.deepEqual(tail.at(-1).slice(-3), ['C', 'tail', '10']);
  const pareto = await rows('distribution/pareto');
  assert.deepEqual(
    pareto.map((row) => row.at(-1)),
    ['60', '90', '100']
  );
});
