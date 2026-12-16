import assert from 'node:assert/strict';
import test from 'node:test';

import { vizInputSchema } from '../lib/contracts/visualize.js';
import { renderResolvedReport } from '../skills/ava/scripts/report/report.mjs';

async function render(data, overrides) {
  const visual = { type: 'line', source: 'timeline', x: 't', y: 'v', caption: '观测值', ...overrides };
  const spec = {
    title: '覆盖范围',
    sourceNote: '测试数据',
    claims: {},
    sections: [{ heading: '全期对照', blocks: [{ visual }] }],
  };
  const project = () => ({ data, labels: {}, visual: {} });
  const review = [],
    charts = [];
  const validate = (chart) => {
    charts.push(chart.config);
    return vizInputSchema.parse(chart);
  };
  const html = await renderResolvedReport(spec, { claims: {}, project, audited: new Map() }, { review, validate });
  return { charts, review, figure: html.match(/<figure>(.*?)<\/figure>/su)[1] };
}

const samples = (...dates) => dates.map((t, i) => ({ t, v: i + 1, ok_value: true }));

test('a period absent from every series stays visible as a gap, never a connecting segment or invented zero', async () => {
  const data = samples('2026-01-03', '2026-01-01').flatMap((row) => ['A', 'B'].map((g) => ({ ...row, g })));
  for (const type of ['line', 'area']) {
    const { charts, review, figure } = await render(data, {
      type,
      group: 'g',
      calendar: { unit: 'day' },
      mark: { x: '2026-01-03', group: 'B' },
    });
    assert.deepEqual(charts, []);
    assert.match(figure, /2026-01-02/);
    assert.ok(review.some((r) => r.display === 'table' && r.reason.includes('2026-01-02')));
    assert.equal(figure.match(/<tr>/g).length, 5);
    assert.ok(figure.indexOf('<td>2026-01-01') < figure.indexOf('<td>2026-01-03'));
    assert.match(figure, /<mark>1<\/mark>/);
    assert.doesNotMatch(figure, /<td>0<\/td>/);
  }
  // A session-based comparison can explicitly omit a non-trading date.
  assert.equal((await render(data, { group: 'g' })).charts[0].data.length, 4);
});

test('a missing group or a null observation identifies the affected date without hiding true zeroes', async () => {
  const rows = samples('2026-05-01', '2026-05-02').flatMap((row) => ['A', 'B'].map((g) => ({ ...row, g })));
  rows[0].v = 0;
  rows[3].v = null;
  for (const data of [rows, rows.slice(0, 3)]) {
    const { charts, figure } = await render(data, { group: 'g', calendar: { unit: 'day' } });
    assert.deepEqual(charts, []);
    assert.match(figure, /<p>2026-05-02 [^<]*缺/);
    assert.match(figure, /<td>0<\/td>/);
  }
});

test('declared calendars sort wide series without changing evidence rows or moving the anchor', async () => {
  const data = samples('2024-03-01', '2024-02-28', '2024-02-29').map((r) => Object.freeze({ ...r, w: 8 + r.v }));
  const { charts } = await render(Object.freeze(data), {
    calendar: { unit: 'day' },
    series: ['v', 'w'],
    mark: { x: '2024-02-29', group: 'w' },
  });
  assert.deepEqual(
    charts[0].data.filter((r) => r.group === 'w').map((r) => [r.time, r.value]),
    [
      ['2024-02-28', 10],
      ['2024-02-29', 11],
      ['2024-03-01', 9],
    ]
  );
  assert.deepEqual(charts[0].annotations[0].data, { time: '2024-02-29', group: 'w' });
});

test('calendar bounds reveal missing edges without enumerating a long range', async () => {
  for (const [unit, observed, bounds, gap] of [
    ['month', ['2025-12', '2026-01'], { start: '2025-11' }, '2025-11'],
    ['month', ['2025-12'], { end: '2026-01' }, '2026-01'],
    ['year', [2023, 2025], {}, '2024'],
    ['week', ['2026-03-01', '2026-03-15'], {}, '2026-03-08'],
    ['day', ['0001-01-01', '9999-12-31'], {}, '0001-01-02'],
  ]) {
    const { charts, figure } = await render(samples(...observed), { calendar: { unit, ...bounds } });
    assert.deepEqual(charts, []);
    assert.ok(figure.includes(gap));
    assert.equal(figure.match(/<tr>/g).length, observed.length + 1);
  }
  const weekly = samples('2026-03-01', '2026-03-08', '2026-03-15');
  assert.equal((await render(weekly, { type: 'area', calendar: { unit: 'week' } })).charts[0].data.length, 3);
});

test('calendar checks reject malformed or misaligned periods and out-of-window data', async () => {
  for (const [calendar, dates] of [
    [{ unit: 'day' }, ['2025-02-29']],
    [{ unit: 'month' }, ['2025-01-01']],
    [{ unit: 'week' }, ['2026-02-01', '2026-02-09']],
    [{ unit: 'week', end: '2026-02-10' }, ['2026-02-01']],
    [{ unit: 'year', start: 2025 }, [2024, 2025]],
    [{ unit: 'year', end: [2025] }, [2024]],
    [{ unit: 'day', end: '2026-02-01' }, ['2026-02-01', '2026-02-02']],
    [{ unit: 'trading' }, ['2026-02-01']],
    [{ unit: 'day', from: '2026-01-01' }, ['2026-02-01']],
  ]) {
    await assert.rejects(render(samples(...dates), { calendar }), /calendar/i);
  }
  await assert.rejects(render(samples(2025), { type: 'bar', calendar: { unit: 'year' } }), /calendar/i);
});

test('long time columns preserve every signed value only on a declared complete calendar', async () => {
  const data = Array.from({ length: 65 }, (_, i) => ({ t: 2025 - i, v: 31 - i, ok_month: true }));
  const column = { type: 'column', calendar: { unit: 'year' } };
  const { charts, figure } = await render(data, column);
  assert.equal(charts[0].label, false);
  assert.equal(charts[0].style.startAtZero, true);
  assert.deepEqual(
    charts[0].data,
    data.toReversed().map((row) => ({ category: String(row.t), value: row.v }))
  );
  assert.equal(figure.match(/<tr>/g).length, 66);
  const incomplete = await render(
    data.filter((r) => r.t !== 1999),
    column
  );
  assert.deepEqual(incomplete.charts, []);
  assert.match(incomplete.figure, /1999 没有记录/);
  assert.deepEqual((await render(data, { type: 'column' })).charts, []);
  assert.deepEqual((await render(samples(...Array.from({ length: 121 }, (_, i) => 1900 + i)), column)).charts, []);
});

test('stacked bars count actual bars, preserve all segments, and suppress dense labels', async () => {
  const data = Array.from({ length: 7 }, (_, t) =>
    [10, 14, 8, 16, 18, 20, 14].map((v, i) => ({ t: 2000 + t, g: 'G' + i, v, ok_grid: true }))
  ).flat();
  for (const type of ['column', 'bar']) {
    const request = { type, group: 'g', stack: 'percent', unit: '%' };
    const { charts } = await render(data, request);
    const [chart] = charts;
    assert.equal(chart.label, false);
    assert.equal(chart.stack, true);
    assert.equal(chart.group, undefined);
    assert.equal(new Set(chart.style.palette).size, 7);
    assert.deepEqual(
      chart.data,
      data.map((r) => ({ category: String(r.t), group: r.g, value: r.v }))
    );
    const signed = data.map((r) => ({ ...r, v: r.v - 10 }));
    const amount = await render(signed, { type, group: 'g', stack: 'amount' });
    assert.equal(amount.charts[0].data[2].value, -2);
    assert.deepEqual(amount.charts[0].style.palette, chart.style.palette);
    await assert.rejects(render(signed, request), /Invalid stack value/);
    await assert.rejects(render(data.slice(1), request), /Incomplete stack/);
    assert.deepEqual((await render(data, { type, group: 'g' })).charts, []);
  }
});

test('shared reference lines use measured units, preserve original data and carry the threshold to the fallback', async () => {
  const data = samples('2021', '2022', '2023').map((row) => ({
    ...row,
    '时长（秒）': row.v,
    '目标（秒）': 2,
    '金额（元）': 2,
  }));
  const spec = { y: '时长（秒）', reference: '目标（秒）', mark: [{ x: '2021' }, { x: '2023', note: '末期' }] };
  const { charts, figure } = await render(data, spec);
  assert.deepEqual(charts[0].annotations[0], { type: 'thresholdY', threshold: 2, label: '目标 2 秒' });
  assert.equal(charts[0].annotations.length, 3);
  assert.equal(charts[0].data.length, 3);
  assert.match(figure, /目标 2 秒/);
  await assert.rejects(render(data, { ...spec, reference: '金额（元）' }), /unit/);
  data[1]['目标（秒）'] = 1;
  await assert.rejects(render(data, spec), /explicit total/);
});
