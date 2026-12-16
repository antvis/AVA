import assert from 'node:assert/strict';
import test from 'node:test';

import { vizInputSchema } from '../lib/contracts/visualize.js';
import { composition } from '../skills/ava/scripts/report/composition.mjs';
import { renderResolvedReport } from '../skills/ava/scripts/report/report.mjs';

const pie = { type: 'pie', x: 'key', y: 'amount' };
const partition = (...pairs) => pairs.map(([key, amount]) => ({ key, amount, ok_partition: true }));
const input = partition(['A', 1.25], [2, 3.75]);

async function draw(data, ...specs) {
  const charts = [],
    review = [];
  const blocks = specs.map((s) => ({ visual: { source: 'sample', caption: '各组构成', ...pie, ...s } }));
  const html = await renderResolvedReport(
    { title: '构成', sourceNote: '合成数据', claims: {}, sections: [{ heading: '分组', blocks }] },
    {
      claims: {},
      audited: new Map(),
      project: () => ({ data, labels: { key: '组别', amount: '总额（元）' }, visual: {} }),
    },
    {
      review,
      validate(chart) {
        const checked = vizInputSchema.parse(chart);
        charts.push(checked.config);
        return checked;
      },
    }
  );
  return { html, charts, review };
}

test('pie, ring and flat treemap bind checked amounts and match the rendered order of category colors', async () => {
  const {
    html,
    charts: [disk, ring, tree],
  } = await draw(input, {}, { innerRadius: 0.6 }, { type: 'treemap' });
  assert.deepEqual(disk.data, [
    { category: 'A', value: 1.25 },
    { category: '2', value: 3.75 },
  ]);
  assert.equal(disk.innerRadius, undefined);
  assert.deepEqual(ring.data, disk.data);
  assert.equal(ring.innerRadius, 0.6);
  assert.deepEqual(tree.data, [
    { name: '2', value: 3.75 },
    { name: 'A', value: 1.25 },
  ]);
  assert.deepEqual(tree.style.palette, [...disk.style.palette].reverse());
  assert.equal(input[0].key, 'A');
  assert.match(html, /总额（元）/);
  assert.doesNotMatch(html, /<details|<summary|查看图表数据/);
});

test('an unreadably small pie share remains a nonzero table entry', async () => {
  const { html, charts, review } = await draw(partition(['small', 0.0001], ['other', 1]), {});
  assert.equal(charts.length, 0);
  assert.match(html, /<td>0\.0001<\/td>/);
  assert.ok(review.some((r) => r.display === 'table'));
});

test('reject changing a partition, inserting sample data or supplying an invalid radius', () => {
  const cell = (row, k) => row[k];
  for (const invalid of [
    { group: 'key' },
    { select: { by: 'key', key: 'A' } },
    { data: input },
    { children: [] },
    { type: 'treemap', innerRadius: 0 },
    { y: 'key' },
    { innerRadius: 1 },
    { innerRadius: -0.1 },
    { innerRadius: '0.6' },
  ]) {
    assert.throws(() => composition({ ...pie, ...invalid }, input, cell));
  }
  for (const [key, amount] of [
    [1, 1],
    [' 1 ', 1],
    [null, 1],
    [' ', 1],
    ['B', null],
    ['B', -1],
    ['B', '2'],
    ['B', Number.MAX_SAFE_INTEGER],
  ]) {
    assert.throws(() => composition(pie, partition(['1', 1], [key, amount]), cell));
  }
  assert.throws(() => composition(pie, partition(['A', 0], ['B', 0]), cell));
  assert.throws(() => composition(pie, partition(['A', 1]), cell));
  assert.equal(composition(pie, partition(['A', 0], ['B', 1]), cell).data[0].value, 0);
});
