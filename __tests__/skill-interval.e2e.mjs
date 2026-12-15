import assert from 'node:assert/strict';
import test from 'node:test';

import { displayNumber } from '../skills/ava/scripts/analyze.mjs';
import { intervalChart, intervalCSS } from '../skills/ava/scripts/interval.mjs';

const spec = { type: 'interval', x: 'id', y: 'v', low: 'a', high: 'b', adjusted: 'adj' };
const labels = { id: '对象', v: '估计（元）', a: '下界（元）', b: '上界（元）', adj: '调整后（元）' };
const sample = [
  { id: '对象乙', v: 8, a: 6, b: 10, adj: 12 },
  { id: '对象甲', v: 3, a: 2, b: 4, adj: 1 },
];
const draw = (rows, options = {}, titles = labels) =>
  intervalChart({ ...spec, ...options }, rows, {
    cell: (row, k) => row[k],
    name: (k) => titles[k] ?? k,
    escape: (s) =>
      String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    numeric: displayNumber,
  });

test('named rows show intervals in input order and the scale includes zero and adjusted values', () => {
  const html = draw(sample);
  assert.match(html, /<svg .*aria-label="区间图 对象 · 2 项 · 元"/);
  assert.match(html, /<title>对象乙，估计 8元，下界 6元，上界 10元，调整后 12元<\/title>/);
  assert.ok(html.indexOf('对象乙') < html.indexOf('对象甲'));
  assert.match(html, />0<\/text>/);
  assert.ok([...html.matchAll(/>(\d+)<\/text>/g)].some(([, n]) => +n >= 12));
  const points = [...html.matchAll(/<circle cx="([\d.]+)%" cy="([\d.]+)"/g)];
  assert.equal(points.length, 2);
  assert.ok(+points[0][1] > +points[1][1] && +points[0][2] < +points[1][2]);
  assert.equal(html.match(/<rect /g).length, 2);
  assert.doesNotMatch(html, /<script|<details|<summary|GPTVis/);
});

test('the dense plot keeps every object, labels both ends and avoids page-wide scrolling', () => {
  const observations = Array.from({ length: 108 }, (_, i) => ({
    id: i + 1 + ' · ' + (500 - i) + '件',
    a: i - 71,
    v: i - 70,
    b: i - 69,
  }));
  const html = draw(observations, { adjusted: undefined });
  assert.match(html, /<svg [^>]*width="100%"/);
  assert.doesNotMatch(html, /min-width:|…/);
  assert.match(html, />1 · 500件<\/text>/);
  assert.match(html, />108 · 393件<\/text>/);
  assert.match(html, /class="iv-middle">55 · 446件/);
  assert.equal(html.match(/<title>/g).length, observations.length);
  const points = [...html.matchAll(/<circle cx="([\d.]+)%" cy="([\d.]+)"/g)];
  assert.equal(points.length, observations.length);
  assert.ok(points.slice(1).every((p, i) => +p[1] > +points[i][1] && +p[2] < +points[i][2]));
  assert.ok(+points[0][1] > 0 && +points.at(-1)[1] < 100);
  assert.doesNotMatch(html, /<rect |调整后/);
});

test('five comparisons keep row names and both bounds when labels move above the marks', () => {
  const observations = Array.from({ length: 5 }, (_, i) => ({
    id: '第' + (i + 1) + '期 · ' + (2000 - i) + '件',
    a: -i,
    v: i,
    b: 2 * i,
  }));
  const html = draw(observations, { adjusted: undefined });
  assert.match(intervalCSS, /@container/);
  assert.match(html, /<svg [^>]*width="100%"/);
  assert.doesNotMatch(html, /min-width:|…/);
  assert.equal(html.match(/class="iv-id"/g).length, 5);
  assert.equal(html.match(/class="iv-range"/g).length, 5);
  assert.match(html, />第5期 · 1996件<\/text>/);
  assert.match(html, /class="iv-range"> \[-4, 8\]/);
});

test('zero-width intervals, narrow bounds and untrusted text remain legible and inert', () => {
  const allZero = draw([{ id: 'A', a: 0, v: 0, b: 0, adj: 0 }]);
  assert.doesNotMatch(allZero, /NaN|Infinity/);
  const html = draw(
    [{ id: '"><script>bad()</script>', v: 1.11, a: 1.101, b: 1.119, adj: 0 }],
    { decimals: 1 },
    { ...labels, adj: '<img src=x>（元）' }
  );
  assert.match(html, /1\.101元.*1\.119元/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<img|<script/);
});

test('intervals reject incomplete, unsafe, ambiguous or incomparable observations', () => {
  assert.throws(() => draw([]));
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
    assert.throws(() => draw([{ ...sample[0], ...invalid }, sample[1]]));
  }
  for (const options of [
    { data: sample },
    { select: {} },
    { low: 'high' },
    { high: 'v' },
    { adjusted: '' },
    { unit: '%' },
    { decimals: 12 },
  ]) {
    assert.throws(() => draw(sample, options));
  }
  assert.throws(() => draw(sample, {}, { ...labels, b: '上界（%）' }));
  assert.throws(() => draw(sample, {}, { ...labels, adj: '调整值（万元）' }));
  assert.match(draw(sample, { unit: '分钟' }, {}), /分钟/);
});
