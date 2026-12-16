import assert from 'node:assert/strict';
import test from 'node:test';

import { vizInputSchema } from '../lib/contracts/visualize.js';
import { renderResolvedReport } from '../skills/ava/scripts/report/report.mjs';

const spec = { type: 'interval', x: 'id', y: 'v', low: 'a', high: 'b', adjusted: 'adj' };
const labels = { id: '对象', v: '估计（元）', a: '下界（元）', b: '上界（元）', adj: '调整后（元）' };
const sample = [
  { id: '对象乙', v: 8, a: 6, b: 10, adj: 12 },
  { id: '对象甲', v: 3, a: 2, b: 4, adj: 1 },
];

async function draw(rows, options = {}, titles = labels) {
  const visual = { source: 'sample', caption: '估计及区间', ...spec, ...options };
  const report = {
    title: '比较',
    sourceNote: '合成数据',
    claims: {},
    sections: [{ heading: '分组', blocks: [{ visual }] }],
  };
  const project = () => ({ data: rows, labels: titles, visual: {} });
  let config;
  const validate = (input) => {
    const chart = vizInputSchema.parse(input);
    config = chart.config;
    return chart;
  };
  const html = await renderResolvedReport(report, { claims: {}, project, audited: new Map() }, { validate });
  return { html, config };
}

test('GPT-Vis paths and points preserve order, zero reference and adjustments outside each interval', async () => {
  const { html, config } = await draw(sample);
  assert.equal(config.type, 'bar');
  assert.equal(config.label, false);
  assert.equal(config.style.mark.interval.fillOpacity, 0);
  assert.equal(config.axisYTitle, '估计（元）');
  const [zero, first, second, estimates, adjusted] = config.annotations;
  assert.deepEqual(zero.data, { value: 0 });
  assert.deepEqual([first.type, second.type, estimates.type, adjusted.type], ['path', 'path', 'point', 'point']);
  assert.deepEqual(first.data, [
    { category: '对象乙', value: 6 },
    { category: '对象乙', value: 10 },
  ]);
  assert.deepEqual(second.data, [
    { category: '对象甲', value: 2 },
    { category: '对象甲', value: 4 },
  ]);
  assert.deepEqual(
    estimates.data.map((p) => p.value),
    [8, 3]
  );
  assert.deepEqual(
    adjusted.data.map((p) => p.value),
    [12, 1]
  );
  assert.notEqual(estimates.style.fill, adjusted.style.fill);
  assert.deepEqual(
    config.data.map((p) => p.value),
    [8, 6, 10, 12, 3, 2, 4, 1]
  );
  assert.match(html, /GPTVis/);
  assert.doesNotMatch(html, /<svg|<details|<summary/);
});

test('dense plots use a column axis with one interval and estimate per object', async () => {
  const observations = Array.from({ length: 108 }, (_, i) => ({
    id: i + 1 + ' · ' + (500 - i) + '件',
    a: i - 71,
    v: i - 70,
    b: i - 69,
  }));
  const { config, html } = await draw(observations, { adjusted: undefined });
  assert.equal(config.type, 'column');
  const points = config.annotations.filter((a) => a.type === 'point');
  assert.equal(points.length, 1);
  assert.deepEqual(
    points[0].data,
    observations.map(({ id, v }) => ({ category: id, value: v }))
  );
  const paths = config.annotations.filter((a) => a.type === 'path' && Array.isArray(a.data));
  assert.deepEqual(
    paths.map((path) => path.data.map((p) => p.value)),
    observations.map((r) => [r.a, r.b])
  );
  assert.equal(html.match(/<tbody>.*?<\/tbody>/s)[0].match(/<tr>/g).length, observations.length);
  assert.doesNotMatch(html, /调整后/);
});

test('standalone intervals keep the named estimates and both bounds outside the chart fallback', async () => {
  const { html } = await draw(sample);
  assert.match(html, /<\/div><div class="scroll"[^>]*><table>/);
  assert.match(html, /<td>对象乙<\/td><td>8<\/td><td>6<\/td><td>10<\/td><td>12<\/td>/);
  assert.ok(html.indexOf('对象乙') < html.indexOf('对象甲'));
  assert.equal(html.match(/<table>/g).length, 1);
});

test('zero-width intervals, narrow bounds and untrusted text remain legible and inert', async () => {
  const allZero = await draw([{ id: 'A', a: 0, v: 0, b: 0, adj: 0 }]);
  assert.deepEqual(
    allZero.config.data.map((item) => item.value),
    [0, 0, 0, 0]
  );
  assert.doesNotMatch(allZero.html, /NaN|Infinity/);
  const { html } = await draw(
    [{ id: '"><script>bad()</script>', v: 1.11, a: 1.101, b: 1.119, adj: 0 }],
    { decimals: 1 },
    { ...labels, adj: '<img src=x>（元）' }
  );
  assert.match(html, /<td>1\.101<\/td><td>1\.119<\/td>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<img|<script>bad/);
});

test('intervals reject incomplete, unsafe, ambiguous or incomparable observations', async () => {
  await assert.rejects(draw([]));
  await assert.rejects(draw([sample[0], { ...sample[1], ok_bounds: false }]), /ok_bounds/);
  for (const invalid of [
    { a: 11 },
    { b: 7 },
    { v: null },
    { a: NaN },
    { b: Infinity },
    { adj: '10' },
    { id: ' ' },
    { id: ' 对象甲' },
  ]) {
    await assert.rejects(draw([{ ...sample[0], ...invalid }, sample[1]]));
  }
  for (const options of [
    { data: sample },
    { select: { by: 'id', key: '对象乙' } },
    { low: 'high' },
    { high: 'v' },
    { adjusted: '' },
    { unit: '%' },
    { decimals: 12 },
  ]) {
    await assert.rejects(draw(sample, options));
  }
  await assert.rejects(draw(sample, {}, { ...labels, b: '上界（%）' }));
  await assert.rejects(draw(sample, {}, { ...labels, adj: '调整值（万元）' }));
  const explicit = await draw(sample, { unit: '分钟' }, {});
  assert.equal(explicit.config.axisYTitle, 'v（分钟）');
  assert.match(explicit.html, /<th scope="col">a（分钟）<\/th>/);
});
