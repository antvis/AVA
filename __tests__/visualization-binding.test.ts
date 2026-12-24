import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';

import { AVA } from '../src/ava';
import annotationSupport from '../src/contracts/visualization-annotations.json';
import { declarationSchema } from '../src/contracts/visualization-declaration';
import { vizInputSchema } from '../src/contracts/visualize';
import { transformRows } from '../src/visualization/transform';
import { chartDefinitions } from '../src/visualization/vis';
import { evaluateVisualization } from '../evals/visualization/evaluate.mjs';

vi.mock('ai', () => ({ generateText: vi.fn() }));
vi.mock('../src/util/model', async (original) => ({
  ...(await original<typeof import('../src/util/model')>()),
  languageModel: vi.fn(),
}));

const ava = new AVA({ llm: { model: 'test' } });
beforeEach(() => vi.resetAllMocks());

function recommend(data: Record<string, unknown>[], declaration: { type: string; [key: string]: unknown }) {
  const plan = { chart: declaration.type, description: '比较各组的观测值，保留未报告项。' };
  for (const text of [JSON.stringify(plan), JSON.stringify(declaration)]) {
    vi.mocked(generateText).mockResolvedValueOnce({ text } as never);
  }
  return ava.recommend({ query: 'compare', data });
}

const column = { type: 'column', encode: { category: 'city', value: 'sales' } };
const rows = [
  { city: 'FIRST_SECRET', sales: 81723651 },
  { city: 'LAST_SECRET', sales: 92831476, late: { details: [{ nested: 'INNER_SECRET' }] } },
];

describe('model boundary', () => {
  it('describes all rows without sending values to either request', async () => {
    const spec = await recommend(rows, column);
    expect(generateText).toHaveBeenCalledTimes(2);
    for (const [request] of vi.mocked(generateText).mock.calls) {
      expect(JSON.stringify(request)).not.toMatch(/FIRST_SECRET|LAST_SECRET|INNER_SECRET|81723651|92831476/);
      expect(request.prompt).toContain('late.details[].nested (string)');
      expect(request.prompt).toContain('Rows: 2');
    }
    expect(spec?.config).toEqual({
      type: 'column',
      data: rows.map(({ city, sales }) => ({ category: city, value: sales })),
    });
  });

  it('rejects a different chart type even if the roles coincide', async () => {
    vi.mocked(generateText)
      .mockResolvedValueOnce({ text: JSON.stringify({ chart: 'bar', description: '按城市比较销售额。' }) } as never)
      .mockResolvedValueOnce({ text: JSON.stringify(column) } as never);
    await expect(ava.recommend({ query: 'compare', data: rows })).rejects.toThrow(/type/);
  });

  it('rejects even a well-formed native array from the generator', async () => {
    await expect(recommend(rows, { type: 'column', data: [{ category: 'fake', value: 1 }] })).rejects.toThrow(/data/);
  });
});

describe('binding after transforms', () => {
  it('aligns both series to the same sorted, limited category axis', async () => {
    const data = [
      { week: 'W1', visits: 1, cost: 6 },
      { week: 'W2', visits: 5, cost: 3 },
      { week: 'W3', visits: 9, cost: 4 },
    ];
    const before = structuredClone(data);
    const spec = await recommend(data, {
      type: 'dual-axes',
      encode: { category: 'week' },
      transform: [
        { type: 'sort', field: 'visits', order: 'desc' },
        { type: 'limit', count: 2 },
      ],
      series: [
        { type: 'column', encode: { value: 'visits' }, axisYTitle: '人次' },
        { type: 'line', encode: { value: 'cost' }, axisYTitle: '元' },
      ],
    });
    expect(spec?.config).toEqual({
      type: 'dual-axes',
      categories: ['W3', 'W2'],
      series: [
        { type: 'column', axisYTitle: '人次', data: [9, 5] },
        { type: 'line', axisYTitle: '元', data: [4, 3] },
      ],
    });
    expect(data).toEqual(before);
  });

  it('uses uniform business dividers across all displayed points', async () => {
    const data = [
      { x: 3, y: 4, count: 8, a: 2, b: 3 },
      { x: 1, y: 5, count: 4, a: 2, b: 3 },
    ];
    const plan = {
      type: 'scatter',
      encode: { x: 'x', y: 'y', size: 'count' },
      annotations: [{ type: 'quadrant', encode: { x: 'a', y: 'b' }, highlight: 'topRight' }],
    };
    const spec = await recommend(data, plan);
    const target = { x: 3, y: 4, size: 8 };
    const expected = { chartTypes: ['scatter'], targets: [target] };
    expect(evaluateVisualization(spec, expected).targets).toEqual([target]);
    await expect(recommend([...data, { ...data[0], a: 7 }], plan)).rejects.toThrow(/annotations\[0\].encode.x/);
  });

  it('preserves native selectors and selector lists', async () => {
    const data = [
      { item: 'A', value: 0 },
      { item: 'B', value: 12 },
    ];
    for (const selector of [{ category: 'A' }, [{ category: 'A' }, { category: 'B' }]]) {
      const annotations = [{ type: 'highlight', data: selector }];
      const plan = { type: 'column', encode: { category: 'item', value: 'value' }, annotations };
      expect((await recommend(data, plan))?.config).toMatchObject({ annotations });
    }
  });

  it('counts repeated coordinates without merging points that only share one axis', async () => {
    const data = [
      { x: 2, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 2, y: 3 },
    ];
    const chart = await recommend(data, {
      type: 'scatter',
      transform: [{ type: 'aggregate', groupBy: ['x', 'y'], op: 'count', as: 'n' }],
      encode: { x: 'x', y: 'y', size: 'n' },
    });
    expect(chart?.config).toMatchObject({
      data: [
        { x: 2, y: 1, size: 2 },
        { x: 1, y: 1, size: 1 },
        { x: 2, y: 3, size: 1 },
      ],
    });
  });

  it('flattens then filters then aggregates before encoding', async () => {
    const data = [
      { team: 'A', hours: [3, 4, 21] },
      { team: 'B', hours: [2, 10, 12] },
    ];
    const before = structuredClone(data);
    const spec = await recommend(data, {
      type: 'bar',
      transform: [
        { type: 'flatten', field: 'hours', as: 'hour' },
        { type: 'filter', field: 'hour', op: 'gte', value: 4 },
        { type: 'aggregate', op: 'sum', field: 'hour', groupBy: ['team'], as: 'total' },
      ],
      encode: { category: 'team', value: 'total' },
    });
    expect(spec?.config).toMatchObject({
      data: [
        { category: 'A', value: 25 },
        { category: 'B', value: 22 },
      ],
    });
    expect(data).toEqual(before);
  });

  it('uses transformed rows and mapped time for both observations and bounds', async () => {
    const plan = {
      type: 'line',
      encode: { time: 'day', value: 'sales' },
      transform: [
        { type: 'sort', field: 'sales', order: 'desc' },
        { type: 'limit', count: 2 },
      ],
      annotations: [{ type: 'rangeOutside', encode: { lower: 'lo', upper: 'hi' } }],
    };
    const data = [
      { day: 'A', sales: 1, lo: 0, hi: 2 },
      { day: 'B', sales: 2, lo: 1, hi: 3 },
      { day: 'C', sales: 3, lo: 1, hi: 2 },
    ];
    expect((await recommend(data, plan))?.config).toEqual({
      type: 'line',
      data: [
        { time: 'C', value: 3 },
        { time: 'B', value: 2 },
      ],
      annotations: [
        {
          type: 'rangeOutside',
          range: [
            ['C', 1, 2],
            ['B', 1, 3],
          ],
        },
      ],
    });
    await expect(recommend([...data, { day: 'C', sales: 5, lo: 1, hi: 4 }], plan)).rejects.toThrow(
      /annotations\[0\].encode/
    );
    await expect(recommend([...data, { day: 'D', sales: 5, lo: 1, hi: '4' }], plan)).rejects.toThrow(
      /annotations\[0\].encode.upper/
    );
  });

  it.each([
    ['min', 2],
    ['mean', 3],
    ['max', 4],
  ])('computes %s without merging unlike keys', async (op, expected) => {
    const data = [
      { k: 1, n: 2 },
      { k: '1', n: 0 },
      { k: 1, n: 4 },
    ];
    const spec = await recommend(data, {
      type: 'table',
      transform: [{ type: 'aggregate', groupBy: ['k'], field: 'n', op, as: 'v' }],
    });
    expect(spec?.config).toEqual({
      type: 'table',
      data: [
        { k: 1, v: expected },
        { k: '1', v: 0 },
      ],
    });
  });

  it.each([
    [{ ...column, data: [] }, /data/],
    [{ ...column, categories: [] }, /categories/],
    [
      {
        type: 'dual-axes',
        encode: { category: 'city' },
        series: [{ type: 'line', encode: { value: 'sales' }, data: [100] }],
      },
      /series[\s\S]*data/,
    ],
    [
      {
        type: 'line',
        encode: { time: 'city', value: 'sales' },
        annotations: [{ type: 'range', range: [['A', 1, 2]] }],
      },
      /annotations[\s\S]*range/,
    ],
    [{ ...column, annotations: [{ type: 'topN', n: 1, data: [{ value: 1 }] }] }, /annotations[\s\S]*data/],
    [{ ...column, annotations: [{ type: 'highlight', data: [{ city: 'A', sales: 1 }] }] }, /annotations[\s\S]*data/],
    [{ ...column, annotations: [{ type: 'highlight', data: { category: ['A'] } }] }, /annotations[\s\S]*data/],
    [{ ...column, transform: [{ type: 'filter', field: 'city', op: 'eq', value: 'unmatched' }] }, /transform\[0\]/],
    [
      { ...column, transform: [{ type: 'fold', fields: ['sales', 'missing'], as: ['k', 'v'] }] },
      /transform\[0\].fields\[1\]/,
    ],
    [{ ...column, transform: [{ type: 'aggregate', op: 'sum', groupBy: [], as: 'v' }] }, /transform[\s\S]*field/],
    [
      { type: 'dual-axes', encode: { category: 'city' }, series: [{ type: 'line', encode: { value: 'city' } }] },
      /series\[0\].encode.value/,
    ],
    [{ ...column, transform: [{ type: 'script' }] }, /transform[\s\S]*0[\s\S]*type/],
    [{ ...column, transform: [{ type: 'sort', field: 'absent', order: 'asc' }] }, /transform\[0\].field/],
    [{ ...column, transform: [{ type: 'flatten', field: 'sales', as: 'n' }] }, /transform\[0\].field/],
    [{ ...column, transform: [{ type: 'filter', field: 'sales', op: 'gt', value: '0' }] }, /transform\[0\].value/],
    [{ ...column, transform: [{ type: 'limit', count: -1 }] }, /transform[\s\S]*0[\s\S]*count/],
    [{ ...column, encode: { category: 'city', value: 'absent' } }, /encode.value/],
    [{ ...column, encode: { category: 'city', value: 'city' } }, /encode.value/],
    [{ ...column, encode: { category: 'constructor', value: 'sales' } }, /encode.category/],
    [{ type: 'liquid', encode: { percent: 'sales' } }, /data/],
  ])('rejects invalid or unbound declarations at their path: %j', async (plan, path) => {
    await expect(recommend(rows, plan)).rejects.toThrow(path);
    expect(generateText).toHaveBeenCalledTimes(2);
  });
});

const cell = { row: 'A', column: 'Web' };
const cells = [
  { ...cell, value: 9 },
  { row: 'A', column: 'App', value: null },
  { row: 'B', column: 'Web', value: null },
  { row: 'B', column: 'App', value: 8 },
  { row: 'C', column: 'Web', value: 5 },
  { row: 'C', column: 'App', value: 0 },
];
const matrix = cells.map(({ row, column, value }) => ({ city: row, channel: column, error: value }));
const heatmapExpected = { chartTypes: ['heatmap'], selector: cell, targets: [cells[0]] };

describe('chart-specific selectors and exact targets', () => {
  const heatmap = { type: 'heatmap', encode: { row: 'city', column: 'channel', value: 'error' } };

  const rank = { type: 'topN', n: 1 };
  const winner = { ...cell, value: 9 };

  const incompatible = [
    { type: 'thresholdY', threshold: 7 },
    { type: 'point', data: cell },
  ];

  it.each(incompatible)('rejects an unsupported heatmap $type after topN at its discriminator', async (mark) => {
    const annotations = [rank, mark];
    await expect(recommend(matrix, { ...heatmap, annotations })).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ path: ['annotations', 1, 'type'] })]),
    });
  });

  it.each(incompatible)('keeps native playback but fails archived heatmap evidence with $type', async (mark) => {
    const config = { data: cells, annotations: [rank, mark] };
    const spec = vizInputSchema.parse({ chartType: 'heatmap', config });
    const html = await ava.viz(spec);
    const replay = JSON.parse(JSON.parse(html.match(/const visConfig = JSON\.parse\((.+)\);/)![1]));
    expect(replay.annotations).toEqual(config.annotations);
    expect(evaluateVisualization({ ...spec, config: replay }, heatmapExpected)).toMatchObject({
      unverified: [{ index: 1, type: mark.type }],
      targets: [winner],
      selectorMatch: 'unverified',
      checks: { verified: false, targets: false, selector: false },
    });
  });

  it('distinguishes extra cells from overlapping selections', async () => {
    for (const mark of [
      { type: 'highlight', data: cell },
      { type: 'thresholdHighlight', threshold: 7 },
    ]) {
      const annotations = [rank, mark];
      const spec = await recommend(matrix, { ...heatmap, annotations });
      expect(spec?.config).toMatchObject({ annotations });
      const exact = mark.type === 'highlight';
      expect(evaluateVisualization(spec, heatmapExpected)).toMatchObject({
        unverified: [],
        targets: exact ? [winner] : [winner, { row: 'B', column: 'App', value: 8 }],
        selectorMatch: exact ? 'exact' : 'multiple',
        checks: { verified: true, targets: exact, selector: exact },
      });
    }
  });

  it('rejects a table row hidden in a heatmap selector list at the offending annotation', async () => {
    const annotations = [
      { type: 'highlight', data: cell },
      { type: 'highlight', data: [{ row: { city: 'A', error: 9 } }] },
    ];
    await expect(recommend(matrix, { ...heatmap, annotations })).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ path: ['annotations', 1, 'data'] })]),
    });
  });

  it('checks native role types and preserves both table and heatmap selector lists', async () => {
    for (const data of [{ row: 9 }, { column: null }, { value: '9' }]) {
      await expect(recommend(matrix, { ...heatmap, annotations: [{ type: 'highlight', data }] })).rejects.toThrow(
        /annotations[\s\S]*data/
      );
    }
    for (const [chart, data] of [
      [heatmap, cell],
      [heatmap, [cell, { row: 'B', column: 'App' }]],
      [{ type: 'table' }, [{ row: { city: 'A', error: 9 }, column: 'channel' }]],
    ] as const) {
      const annotations = [{ type: 'highlight', data }];
      expect((await recommend(matrix, { ...chart, annotations }))?.config).toMatchObject({ annotations });
    }
  });

  it('requires explicit coordinates even when only one Web cell is visible', () => {
    const score = (annotation: object, data: unknown[] = cells) =>
      evaluateVisualization({ chartType: 'heatmap', config: { data, annotations: [annotation] } }, heatmapExpected);
    const wholeColumn = { type: 'highlight', data: { column: 'Web' } };
    const many = score(wholeColumn);
    expect(many.selectorMatch).toBe('multiple');
    expect(many.checks.selector).toBe(false);
    expect(many.targets.map((row) => row.value)).toEqual([9, 5]);
    expect(many.unpainted).toEqual([{ row: 'B', column: 'Web', value: null }]);
    expect(score(wholeColumn, [{ ...cell, value: 9 }]).checks.selector).toBe(false);
    expect(score({ type: 'highlight', data: cell }).checks.selector).toBe(true);
    expect(score({ type: 'highlight', data: { ...cell, value: 8 } })).toMatchObject({
      checks: { selector: false, verified: false },
      selectorMatch: 'unverified',
      targets: [],
    });
    expect(score({ type: 'topN', n: 1 }, [{ ...cell, value: null }])).toMatchObject({
      checks: { selector: false },
      selectorMatch: 'empty',
      targets: [],
    });
  });
});

describe('mapped annotation fields and required parameters', () => {
  const readings = [1, 1, 7, 4, 1].map((error, i) => ({ date: 'T' + i, error }));
  const line = { type: 'line', encode: { time: 'date', value: 'error' } };
  const time = { time: 'T2' };
  const event = { type: 'event', axis: 'x', data: time };
  const points = readings.map(({ date, error }) => ({ time: date, value: error }));
  const eventExpected = { chartTypes: ['line', 'area'], selector: time, targets: [points[2]] };
  const score = (annotations: object[], data: object[] = points, chartType = 'line') =>
    evaluateVisualization({ chartType, config: { data, annotations } }, eventExpected);

  it('rejects unknown coordinates but preserves actual missing cells in heatmap selectors', async () => {
    const encode = { row: 'city', column: 'channel', value: 'error' };
    const rank = { type: 'topN', n: 1 };
    const labeled = { ...cell, label: '异常' };
    const data = matrix.map((row) => ({ ...row, note: '异常' }));
    const chart = (target: object, fields: Record<string, string> = encode) => ({
      type: 'heatmap',
      encode: fields,
      annotations: [rank, { type: 'highlight', data: target }],
    });
    for (const [selector, path] of [
      [labeled, 'data.label'],
      [[cell, labeled], 'data[1].label'],
    ] as const) {
      const plan = chart(selector);
      await expect(recommend(data, plan)).rejects.toThrow('annotations[1].' + path);
      const archive = { chartType: 'heatmap', config: { data: cells, annotations: plan.annotations } };
      expect(evaluateVisualization(archive, heatmapExpected)).toMatchObject({
        unverified: [{ index: 1, type: 'highlight' }],
        checks: { verified: false, targets: false },
      });
    }
    const mapped = await recommend(data, chart(labeled, { ...encode, label: 'note' }));
    expect(evaluateVisualization(mapped, heatmapExpected)).toMatchObject({
      targets: [{ ...labeled, value: 9 }],
      selectorMatch: 'exact',
      checks: { verified: true },
    });
    const unknown = chart({ ...cell, row: '未知' });
    await expect(recommend(data, unknown)).rejects.toThrow('annotations[1].data');
    expect(
      evaluateVisualization(
        { chartType: 'heatmap', config: { data: cells, annotations: unknown.annotations } },
        heatmapExpected
      ).checks.verified
    ).toBe(false);
    const target = { ...cell, row: 'B' };
    const spec = await recommend(data, chart(target));
    expect(evaluateVisualization(spec, heatmapExpected)).toMatchObject({
      targets: [{ ...cell, value: 9 }],
      unverified: [],
      checks: { verified: true, targets: true },
      unpainted: [{ ...target, value: null }],
    });
  });

  it('checks every group name after mapping and slicing, including the series layout on bars', async () => {
    const input = readings.map((r, i) => ({ ...r, channel: i ? 'B' : 'A' }));
    const data = points.map((p, i) => ({ ...p, group: input[i].channel }));
    const encode = { ...line.encode, group: 'channel' };
    const group = { type: 'group', data: { group: 'A' } };
    const annotations = [event, group];
    await expect(recommend(input, { ...line, annotations })).rejects.toThrow('annotations[1].data.group');
    expect(score(annotations).unverified).toEqual([{ index: 1, type: 'group' }]);
    expect(score(annotations, [points[0], ...data], 'line').checks.verified).toBe(false);
    const both = [event, { ...group, data: [group.data, { group: 'B' }] }];
    const plan = { ...line, encode, annotations: both };
    const transform = [{ type: 'limit', count: 1 }];
    // The original event no longer exists. Keep a valid event to isolate the missing group.
    await expect(recommend(input, { ...plan, transform })).rejects.toThrow('annotations[0].data');
    const sliced = [{ ...event, data: { time: points[0].time } }, both[1]];
    await expect(recommend(input, { ...plan, annotations: sliced, transform })).rejects.toThrow(
      'annotations[1].data[1].group'
    );
    expect(score(sliced, data.slice(0, 1)).unverified).toEqual([{ index: 1, type: 'group' }]);
    const valid = await recommend(input, plan);
    expect(evaluateVisualization(valid, eventExpected)).toMatchObject({
      targets: [data[2], data[0], data[1], data[3], data[4]],
      unverified: [],
      selectorMatch: 'multiple',
      checks: { verified: true, targets: false },
    });
    const bar = { chartType: 'bar', config: { data: [{ category: 'X', value: 1, group: 'A' }], annotations: [group] } };
    expect(evaluateVisualization(bar, { chartTypes: ['bar'] }).checks.verified).toBe(false);
    expect(
      evaluateVisualization({ ...bar, config: { ...bar.config, stack: true } }, { chartTypes: ['bar'] }).checks.verified
    ).toBe(true);
  });

  it.each([
    { type: 'crossing' },
    { type: 'crossing', threshold: '0' },
    { type: 'crossing', threshold: 0, data: { series: [{ group: 'A' }, { group: 'B' }] } },
    { type: 'target', data: time },
    { type: 'target', target: 7, data: time },
    { type: 'target', target: null },
    { type: 'text', data: time },
    { type: 'text', data: [time], label: '发布' },
    { type: 'text', data: time, label: '' },
  ])('rejects incomplete or conflicting %j even after valid event evidence', async (mark) => {
    const annotations = [event, mark];
    await expect(recommend(readings, { ...line, annotations })).rejects.toThrow(/annotations/);
    expect(score(annotations)).toMatchObject({
      unverified: [{ index: 1, type: mark.type }],
      selectorMatch: 'unverified',
      checks: { verified: false },
    });
  });

  it.each(['line', 'area'])('preserves zero thresholds, fixed targets and standalone text on %s', async (type) => {
    const annotations = [
      event,
      { type: 'target', target: 0 },
      { type: 'crossing', threshold: 0 },
      { type: 'text', data: time, label: '发布' },
    ];
    const spec = await recommend(readings, { ...line, type, annotations });
    expect(spec?.config).toMatchObject({ annotations });
    expect(evaluateVisualization(spec, eventExpected)).toMatchObject({
      unverified: [],
      targets: [points[2]],
      checks: { verified: true, targets: true },
    });
    const crossed = score([event, { type: 'crossing', threshold: 6 }, { type: 'target', target: 7 }], points, type);
    expect(crossed).toMatchObject({ targets: [points[2], points[3]], selectorMatch: 'multiple', unverified: [] });
  });

  it('requires a unique text anchor unless both axis coordinates are supplied', async () => {
    const text = { type: 'text', label: '发布', data: { value: 1 } };
    const annotations = [event, text];
    await expect(recommend(readings, { ...line, annotations })).rejects.toThrow('annotations[1].data');
    expect(score(annotations).unverified).toEqual([{ index: 1, type: 'text' }]);
    const positioned = [event, { ...text, data: { ...time, value: 0 } }];
    const spec = await recommend(readings, { ...line, annotations: positioned });
    expect(evaluateVisualization(spec, eventExpected).checks.verified).toBe(true);
  });

  it('requires one ordered series for crossing and retains the first touch before a sign change', async () => {
    const annotations = [{ type: 'crossing', threshold: 0 }];
    const one = [-2, 0, 0, 1].map((value, i) => ({ time: i, value, group: 'A' }));
    const plan = { type: 'line', encode: { time: 'time', value: 'value', group: 'group' }, annotations };
    const spec = await recommend(one, plan);
    expect(evaluateVisualization(spec, { chartTypes: ['line'] })).toMatchObject({ targets: [one[1]], unverified: [] });
    for (const input of [
      [one[0], one[0]],
      [one[0], one[2], one[1]],
      [one[0], { ...one[1], time: '1' }],
      [one[0], { ...one[1], group: 'B' }],
    ]) {
      await expect(recommend(input, plan)).rejects.toThrow('annotations[0].type');
      expect(score(annotations, input).unverified).toEqual([{ index: 0, type: 'crossing' }]);
    }
    await expect(recommend(one, { ...plan, type: 'area', stack: true })).rejects.toThrow('annotations[0].type');
    expect(score(annotations, [one[0], one[3]]).checks.verified).toBe(false);
  });

  it('verifies axis intervals and dynamic bands even with a valid point', async () => {
    const data = [3, 14, 12].map((value, i) => ({ time: ['Mon', 'Tue', 'Wed'][i], value }));
    const point = { type: 'point', data: { time: 'Tue' } };
    const spec = (options: object) => ({
      chartType: 'line',
      config: { data, annotations: [point, { type: 'range', ...options }] },
    });
    expect(await ava.viz(vizInputSchema.parse(spec({})))).toContain('gptVis.render');
    for (const options of [
      {},
      { data: {} },
      { data: { group: [1, 2] } },
      { data: { time: ['Mon', 2] } },
      { data: { value: [2, 1] } },
      { range: [1, 2] },
      { range: [['Tue', 9]] },
      {
        range: [
          ['Tue', 9, 13],
          ['Tue', 9, 15],
        ],
      },
      { range: [['Mon', 9, 13]], data: { value: [1, 2] } },
    ]) {
      expect(evaluateVisualization(spec(options), { chartTypes: ['line'], targets: [data[1]] })).toMatchObject({
        unverified: [{ index: 1, type: 'range' }],
        checks: { verified: false, targets: false },
      });
    }
    for (const options of [
      { data: { time: ['Mon', 'Wed'], value: [0, 13] } },
      {
        range: [
          ['Mon', 0, 12],
          ['Tue', 9, 13],
        ],
      },
    ]) {
      expect(evaluateVisualization(spec(options), { chartTypes: ['line'], targets: [data[1]] })).toMatchObject({
        unverified: [],
        targets: [data[1]],
        checks: { verified: true, targets: true },
      });
    }
  });

  it('requires a typed threshold even when zero is valid', () => {
    const archive = (mark: object) => score([mark]);
    for (const mark of [
      { type: 'thresholdY' },
      { type: 'thresholdX' },
      { type: 'thresholdX', threshold: '' },
      { type: 'thresholdY', threshold: '2' },
      { type: 'thresholdY', threshold: 0, span: [1] },
    ]) {
      expect(archive(mark)).toMatchObject({ unverified: [{ index: 0, type: mark.type }], checks: { verified: false } });
    }
    for (const mark of [
      { type: 'thresholdY', threshold: 0 },
      { type: 'thresholdX', threshold: 'Tue' },
      { type: 'thresholdX', threshold: 0 },
      { type: 'target', target: 0 },
    ]) {
      expect(archive(mark)).toMatchObject({ unverified: [], checks: { verified: true } });
    }
  });
});

describe.each(['line', 'area'])('%s crossing paths', (type) => {
  const crossing = { type: 'crossing', threshold: 0 };
  const point = { type: 'point', data: { time: 1, value: 0 } };
  const expected = { chartTypes: [type], annotationsAnyOf: ['point'], selector: point.data, targets: [point.data] };
  const series = (values: number[]) => values.map((value, time) => ({ time, value }));
  const score = (config: object) => evaluateVisualization({ chartType: type, config }, { chartTypes: [type] });

  it.each([
    ['default', 'desc', true],
    ['neon-circuit', 'asc', true],
    ['mono-signal', 'desc', false],
  ] as const)(
    'checks the first crossing independently of an explicit point (%s, %s)',
    async (theme, order, verified) => {
      const annotations = [point, crossing];
      const rows = series([-2, 0, 0, 1]);
      const spec = await recommend(rows, {
        type,
        theme,
        encode: { time: 'time', value: 'value' },
        transform: [{ type: 'sort', field: 'time', order }],
        annotations,
      });
      const config = spec!.config;
      expect(config).toMatchObject({ theme, annotations, data: order === 'asc' ? rows : [...rows].reverse() });
      expect(evaluateVisualization({ chartType: type, config }, expected)).toMatchObject({
        targets: [point.data],
        unverified: verified ? [] : [{ index: 1, type: 'crossing' }],
        checks: { verified, targets: verified, selector: verified },
      });
      expect(score({ ...config, annotations: [crossing] }).targets).toEqual(verified ? [point.data] : []);
    }
  );

  it('distinguishes touching, starting on or crossing in the wrong direction from an unresolved crossing', () => {
    for (const values of [[0], [-2, 0, -1], [0, 0, 1], [-2, 0, 1]]) {
      expect(score({ data: series(values), annotations: [{ ...crossing, direction: 'down' }] })).toMatchObject({
        targets: [],
        unverified: [],
        checks: { verified: true },
      });
    }
  });

  it('uses the effective line shape and leaves categorical crossings in input order', () => {
    const data = series([-2, 0, 1]);
    const style = (shape: string) => ({ mark: { line: { shape } } });
    const custom = { id: 'test', label: 'Test', style: style('line'), charts: { [type]: { style: style('hv') } } };
    const check = (options: object, rows = [...data].reverse()) =>
      score({ ...options, data: rows, annotations: [crossing] });
    expect(check({ theme: custom }).unverified).toEqual([{ index: 0, type: 'crossing' }]);
    expect(check({ theme: 'mono-signal', style: style('line') }).targets).toEqual([point.data]);
    expect(check({ theme: custom, style: style('vh') }).targets).toEqual([point.data]);
    expect(check({ style: style('vh') }, data).checks.verified).toBe(false);
    expect(check({ style: style('hvh') }).checks.verified).toBe(false);
    expect(check({ theme: 'neon-circuit' }, series([-2, 1])).checks.verified).toBe(false);
    const categories = data.map((row) => ({ ...row, time: String(row.time) })).reverse();
    expect(score({ theme: 'neon-circuit', data: categories, annotations: [crossing] }).targets).toEqual([
      categories[1],
    ]);
  });
});

describe('bounded expansion', () => {
  const flatten = { type: 'flatten', field: 'samples', as: 'sample' } as const;

  it('consumes the source array without changing input or discarding other columns', async () => {
    const data = [{ id: 'A', samples: [1, 2], labels: ['a', 'b'] }];
    const before = structuredClone(data);
    const spec = await recommend(data, { type: 'table', transform: [flatten] });
    expect(spec?.config).toEqual({
      type: 'table',
      data: [
        { id: 'A', sample: 1, labels: ['a', 'b'] },
        { id: 'A', sample: 2, labels: ['a', 'b'] },
      ],
    });
    expect(data).toEqual(before);
    expect(() => transformRows(data, [flatten, flatten])).toThrow(/transform\[1\].field/);
    expect(transformRows(data, [flatten, { type: 'flatten', field: 'labels', as: 'label' }])).toEqual([
      { id: 'A', sample: 1, label: 'a' },
      { id: 'A', sample: 1, label: 'b' },
      { id: 'A', sample: 2, label: 'a' },
      { id: 'A', sample: 2, label: 'b' },
    ]);
  });

  it('rejects the full expansion before reading even the first element or applying a later limit', () => {
    const samples = Array(1000);
    Object.defineProperty(samples, 0, {
      get() {
        throw new Error('already expanding');
      },
    });
    const rows = Array(101).fill({ samples });
    // Exactly at the cap the first getter is reached. One more input row must fail before it runs.
    expect(() => transformRows(rows.slice(1), [flatten])).toThrow('already expanding');
    expect(() => transformRows(rows, [{ type: 'limit', count: 101 }, flatten, { type: 'limit', count: 1 }])).toThrow(
      /transform\[1\].*100000/
    );
    const fields = Array.from({ length: 1000 }, (_, i) => 'col' + i);
    expect(() => transformRows(rows, [{ type: 'fold', fields, as: ['k', 'v'] }])).toThrow(/transform\[0\].*100000/);
  });

  it('bounds wide folds even when the row count alone would fit', () => {
    const row = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ['c' + i, i]));
    expect(() => transformRows([row], [{ type: 'fold', fields: Object.keys(row), as: ['key', 'value'] }])).toThrow(
      /transform\[0\].*1000000 fields/
    );
  });

  it('checks the product of separate arrays before a second expansion', () => {
    const labels = Array(317);
    Object.defineProperty(labels, 0, {
      get() {
        throw new Error('already expanding');
      },
    });
    const rows = [{ samples: Array(317).fill(1), labels }];
    expect(() => transformRows(rows, [flatten, { type: 'flatten', field: 'labels', as: 'label' }])).toThrow(
      /transform\[1\].*100000/
    );
  });
});

describe('expanded row content and aliases', () => {
  const flatten = { type: 'flatten', field: 'samples', as: 'value' } as const;
  it('charges nested retained arrays for every copy before allocating output', () => {
    const a = Array(4096).fill(0);
    const b = Array(4096).fill('abc');
    const row = { samples: a, b };
    expect(() => transformRows([row], [flatten])).toThrow(/transform\[0\].*bytes/);
    expect(() => transformRows([{ samples: a, metadata: { nested: [{ b }] } }], [flatten])).toThrow(
      /transform\[0\].*bytes/
    );
    const small = transformRows([{ samples: a.slice(0, 2), b: ['x', 'y'] }], [flatten]);
    expect(small).toEqual([
      { value: 0, b: ['x', 'y'] },
      { value: 0, b: ['x', 'y'] },
    ]);
    const large = transformRows([{ samples: Array(10000).fill(1), tag: 'ok' }], [flatten]);
    expect(large).toHaveLength(10000);
    expect(large.at(-1)).toEqual({ tag: 'ok', value: 1 });
  });

  it('budgets repeated text in both expansion types', () => {
    const long = '记录'.repeat(65536);
    const fields = Array.from({ length: 128 }, (_, i) => String(i));
    const wide = Object.fromEntries(fields.map((field) => [field, 1]));
    expect(() => transformRows([{ ...wide, long }], [{ type: 'fold', fields, as: ['metric', 'value'] }])).toThrow(
      /transform\[0\].*bytes/
    );
    expect(() =>
      transformRows([{ samples: Array(128).fill(1), long }], [{ type: 'limit', count: 1 }, flatten])
    ).toThrow(/transform\[1\].*bytes/);
  });

  it('rejects an alias collision on a later row instead of changing the reference band', async () => {
    const data = [
      { time: 'Mon', samples: [10], lower: 8, upper: 12 },
      { time: 'Tue', samples: [14], lower: 9, upper: 13 },
    ];
    const plan = {
      type: 'line',
      transform: [flatten],
      encode: { time: 'time', value: 'value' },
      annotations: [{ type: 'rangeOutside', encode: { lower: 'lower', upper: 'upper' } }],
    };
    await expect(
      recommend(data, { ...plan, transform: [{ ...flatten, as: 'upper' }], encode: { time: 'time', value: 'upper' } })
    ).rejects.toThrow(/transform\[0\].as/);
    const spec = await recommend(data, plan);
    expect(spec?.config).toMatchObject({
      annotations: [
        {
          range: [
            ['Mon', 8, 12],
            ['Tue', 9, 13],
          ],
        },
      ],
    });
    expect(evaluateVisualization(spec, { chartTypes: ['line'] }).targets).toEqual([{ time: 'Tue', value: 14 }]);
    expect(data[1].upper).toBe(13);
    const sparse = [
      { samples: [1], a: 1 },
      { samples: [2], a: 2, existing: 0 },
    ];
    expect(() => transformRows(sparse, [{ ...flatten, as: 'existing' }])).toThrow(/transform\[0\].as/);
    for (const index of [0, 1]) {
      const as: [string, string] = ['metric', 'value'];
      as[index] = 'existing';
      expect(() => transformRows(sparse, [{ type: 'fold', fields: ['a'], as }])).toThrow(
        'transform[0].as[' + index + ']'
      );
    }
    expect(transformRows([{ samples: [14] }], [{ ...flatten, as: 'samples' }])).toEqual([{ samples: 14 }]);
  });
});

const orders = [
  { order: 'A', amount: 180, reason: 'first' },
  { order: 'B', amount: 25, reason: 'second' },
  { order: 'C', amount: 90, reason: 'third' },
];
const tableExpected = { chartTypes: ['table'], targets: [orders[0]] };

describe('table selectors after transforms', () => {
  it('reports an invalid row key or column at its own selector, including lists', async () => {
    const good = { row: { order: 'A' }, column: 'amount' };
    const table = (selection: unknown) =>
      recommend(orders, { type: 'table', annotations: [{ type: 'highlight', data: selection }] });
    await expect(table({ row: { orderr: 'A' } })).rejects.toThrow('annotations[0].data.row.orderr');
    await expect(table([good, { ...good, column: 'amunt' }])).rejects.toThrow('annotations[0].data[1].column');
    await expect(table([good, { row: { constructor: 'A' } }])).rejects.toThrow(
      'annotations[0].data[1].row.constructor'
    );
  });

  it('checks the columns that remain after aggregation and accepts valid lists', async () => {
    const table = (data: unknown) =>
      recommend(orders, {
        type: 'table',
        transform: [{ type: 'aggregate', op: 'sum', field: 'amount', groupBy: ['order'], as: 'total' }],
        annotations: [{ type: 'highlight', data }],
      });
    const good = [
      { row: { order: 'A' }, column: 'total' },
      { row: { total: 25 }, column: 'order' },
    ];
    expect((await table(good))?.config).toMatchObject({ annotations: [{ data: good }] });
    await expect(table({ row: { amount: 180 } })).rejects.toThrow('annotations[0].data.row.amount');
    await expect(table({ row: { order: 'A' }, column: 'amount' })).rejects.toThrow('annotations[0].data.column');
  });
});

describe('GPT-Vis 1.6.0 table bindings', () => {
  const highlight = (data: unknown) => ({ type: 'highlight', data });
  const table = (annotations: object[], data: Record<string, unknown>[] = orders, transform: object[] = []) =>
    recommend(data, { type: 'table', annotations, transform });

  it('checks the visible columns after sorting without inventing values for missing cells', async () => {
    const sparse = [{ id: 1 }, { id: 2, cost: 10 }, { id: 3, cost: null }];
    const original = structuredClone(sparse);
    const cell = { row: { id: 2 }, column: 'cost' };
    const targets = [highlight(cell), highlight([{ row: { id: 1 } }, { row: { cost: 10 } }])];
    expect((await table(targets, sparse))?.config).toStrictEqual({
      type: 'table',
      data: original,
      annotations: targets,
    });
    // Slicing out the only records with a cost removes that column from the display.
    const first = [{ type: 'limit', count: 1 }];
    await expect(table([targets[0]], sparse, first)).rejects.toThrow('annotations[0].data.column');
    await expect(table([targets[1]], sparse, first)).rejects.toThrow('annotations[0].data[1].row.cost');
    const sorted = [{ type: 'sort', field: 'id', order: 'desc' }];
    expect((await table([highlight(cell)], sparse, sorted))?.config).toStrictEqual({
      type: 'table',
      annotations: [highlight(cell)],
      data: [...original].reverse(),
    });
    await expect(table([highlight({ row: { id: 1, cost: null } })], sparse, sorted)).rejects.toThrow(
      'annotations[0].data.row'
    );
    expect(sparse).toStrictEqual(original);
  });

  it('checks each row selector in the final slice and compares values without coercion', async () => {
    const transform = [
      { type: 'sort', field: 'amount', order: 'asc' },
      { type: 'limit', count: 1 },
    ];
    const present = { row: { order: 'B' } };
    await expect(
      table([highlight(present), highlight([present, { row: { order: 'A' } }])], orders, transform)
    ).rejects.toThrow('annotations[1].data[1].row');
    await expect(table([highlight({ row: { amount: '180' } })])).rejects.toThrow('annotations[0].data.row');
    await expect(table([highlight({ row: { order: 'A', amount: 25 } })])).rejects.toThrow('annotations[0].data.row');
  });

  it('accepts row, column and cell targets separately and in one list', async () => {
    const all = [{ row: { order: 'A' } }, { column: 'amount' }, { row: { amount: 25 }, column: 'reason' }];
    for (const data of [...all, all]) {
      const annotations = [highlight(data)];
      expect((await table(annotations))?.config).toMatchObject({ annotations });
    }
    await expect(table([highlight({})])).rejects.toThrow(/annotations[\s\S]*data/);
    await expect(table([highlight({ row: {}, column: 'amount' })])).rejects.toThrow(/annotations[\s\S]*data/);
  });

  it('checks numeric table mappings and their optional candidate rows and target column', async () => {
    const data = { field: 'amount', row: [{ order: 'A' }, { order: 'C' }], column: 'reason' };
    const annotations = [
      { type: 'topN', n: 1, data },
      { type: 'bottomN', n: 1, data },
      { type: 'thresholdHighlight', threshold: 90, direction: 'below', inclusive: true, data },
      { type: 'rangeOutside', range: [20, 120], data },
      { type: 'rangeInside', range: [20, 120], data },
      { type: 'outlier', data },
      { type: 'contribution', data },
    ];
    expect((await table(annotations))?.config).toMatchObject({ annotations });
    const rank = (mapping: object) => table([{ type: 'topN', n: 1, data: mapping }]);
    await expect(rank({ ...data, field: 'missing' })).rejects.toThrow('annotations[0].data.field');
    await expect(rank({ ...data, field: 'reason' })).rejects.toThrow('annotations[0].data.field');
    await expect(rank({ ...data, column: 'missing' })).rejects.toThrow('annotations[0].data.column');
    await expect(rank({ ...data, row: [{ order: 'A' }, { order: 'none' }] })).rejects.toThrow(
      'annotations[0].data.row[1]'
    );
    const plan = [{ type: 'topN', n: 1, data: { field: 'amount' } }];
    const late = [{ id: 1 }, { id: 2, amount: 0, extra: true }];
    expect((await table(plan, late))?.config).toStrictEqual({ type: 'table', annotations: plan, data: late });
    await expect(table(plan, late, [{ type: 'limit', count: 1 }])).rejects.toThrow('annotations[0].data.field');
    await expect(table(plan, [{ id: 1 }, { id: 2, amount: '0' }])).rejects.toThrow('annotations[0].data.field');
  });

  it('rejects incomplete or unsupported table declarations without tightening native replay', async () => {
    for (const annotation of [
      { type: 'topN', n: 1 },
      { type: 'bottomN', n: 1, data: {} },
      { type: 'outlier' },
      { type: 'thresholdHighlight', threshold: 0 },
      { type: 'contribution', data: { field: 'amount' } },
      { type: 'point', data: { row: { order: 'A' } } },
      { type: 'thresholdY', threshold: 1 },
      { type: 'rangeInside', data: { field: 'amount' }, range: [2, 1] },
    ])
      await expect(table([annotation])).rejects.toThrow(/annotations/);
    const config = {
      type: 'table' as const,
      data: orders,
      annotations: [{ type: 'highlight', data: { column: 'amount' }, style: { fill: 'blue' } }],
    };
    expect(await ava.viz({ chartType: 'table', config })).toContain('blue');
  });
});

describe('computed table highlights on sparse rows', () => {
  const rank = { type: 'topN', n: 1 };
  const bottom = { type: 'bottomN', n: 1 };
  const compute = (mark: object, row?: object[]) => ({ ...mark, data: { field: 'amount', row } });
  const sparse = (first: unknown, second: unknown) => [
    { id: 1, amount: first },
    { id: 2, amount: second, extra: true },
  ];
  const score = (data: object[], annotations: object[]) =>
    evaluateVisualization({ chartType: 'table', config: { data, annotations } }, { chartTypes: ['table'] });

  it.each([
    [rank, 10, 1],
    [bottom, 1, 10],
    [{ type: 'thresholdHighlight', threshold: 1 }, 10, 1],
    [{ type: 'thresholdHighlight', threshold: 1, direction: 'below', inclusive: true }, 1, 10],
    [{ type: 'rangeInside', range: [2, 10] }, 10, 1],
    [{ type: 'rangeOutside', range: [1, 2] }, 10, 1],
  ] as const)('checks %j with the extra field on either selected or unselected rows', async (mark, a, b) => {
    const annotations = [compute(mark)];
    for (const [index, rows] of [sparse(a, b), sparse(b, a)].entries()) {
      const spec = await recommend(rows, { type: 'table', annotations });
      expect(spec?.config).toMatchObject({ data: rows });
      expect(score(rows, annotations)).toMatchObject({ targets: [rows[index]], checks: { verified: true } });
    }
    const projected = { type: 'table', encode: { columns: ['id', 'extra'] }, annotations };
    await expect(recommend(sparse(a, b), projected)).rejects.toThrow('annotations[0].data.field');
  });

  it.each([rank, bottom])(
    'preserves transformed table order for tied %j candidates in either selector order',
    async (mark) => {
      const rows = sparse(10, 10);
      const transform = [{ type: 'sort', field: 'id', order: 'asc' }];
      for (const row of [
        [{ id: 1 }, { id: 2 }],
        [{ id: 2 }, { id: 1 }],
        [{ id: 2 }, { amount: 10 }, { id: 1 }],
      ]) {
        const annotations = [compute(mark, row)];
        const input = [...rows].reverse();
        const spec = await recommend(input, { type: 'table', transform, annotations });
        expect(spec?.config).toMatchObject({ data: rows, annotations });
        expect(input).toEqual([rows[1], rows[0]]);
        expect(score(rows, annotations)).toMatchObject({ targets: [rows[0]], checks: { verified: true } });
      }
      // Overlapping selectors must not consume both ranking slots with the same row.
      const both = [compute({ ...mark, n: 2 }, [{ id: 1 }, { amount: 10 }])];
      expect((await recommend(rows, { type: 'table', annotations: both }))?.config).toMatchObject({ data: rows });
      expect(score(rows, both)).toMatchObject({ targets: rows, checks: { verified: true } });
      // Exclude the first row. A tie still resolves in displayed order, including the later key.
      const tie = [...rows, { id: 3, amount: 10 }];
      const reversed = [compute(mark, [{ id: 3 }, { id: 2 }])];
      expect((await recommend(tie, { type: 'table', annotations: reversed }))?.config).toMatchObject({ data: tie });
      expect(score(tie, reversed)).toMatchObject({ targets: [rows[1]], checks: { verified: true } });
    }
  );

  it('validates every candidate value before ranking and skips missing values without dropping zero', async () => {
    const annotations = [compute(rank)];
    const invalid = sparse(10, '1');
    await expect(recommend(invalid, { type: 'table', annotations })).rejects.toThrow('annotations[0].data.field');
    expect(score(invalid, annotations).checks.verified).toBe(false);
    const data = sparse(0, null);
    expect((await recommend(data, { type: 'table', annotations }))?.config).toMatchObject({ data });
    expect(score(data, annotations).targets).toEqual([data[0]]);
    const subset = [compute(rank, [{ id: 1 }])];
    expect((await recommend(invalid, { type: 'table', annotations: subset }))?.config).toMatchObject({ data: invalid });
    expect(score(invalid, subset).targets).toEqual([invalid[0]]);
  });

  it('accepts verified empty results including zero contributions and insufficient outlier samples', async () => {
    const data = sparse(0, 0);
    const annotations = [
      compute({ type: 'contribution' }, [{ id: 2 }]),
      compute({ type: 'outlier' }),
      compute({ type: 'thresholdHighlight', threshold: 0 }),
      compute({ type: 'rangeOutside', range: [0, 0] }),
    ];
    expect((await recommend(data, { type: 'table', annotations }))?.config).toMatchObject({ data });
    expect(score(data, annotations)).toMatchObject({ targets: [], unverified: [], checks: { verified: true } });
    const positive = sparse(10, 0);
    const contribution = [annotations[0]];
    expect((await recommend(positive, { type: 'table', annotations: contribution }))?.config).toMatchObject({
      data: positive,
    });
    expect(score(positive, contribution)).toMatchObject({ targets: [positive[1]], checks: { verified: true } });
    await expect(recommend(sparse(-1, 1), { type: 'table', annotations: contribution })).rejects.toThrow(
      'annotations[0].data.field'
    );
  });

  it('selects outliers even when a column appears only after the first record', async () => {
    const annotations = [compute({ type: 'outlier' })];
    const tail = [
      { id: 3, amount: 1 },
      { id: 4, amount: 1 },
    ];
    for (const [index, rows] of [sparse(100, 1), sparse(1, 100)].entries()) {
      const data = [...rows, ...tail];
      expect((await recommend(data, { type: 'table', annotations }))?.config).toMatchObject({ data });
      expect(score(data, annotations)).toMatchObject({ targets: [data[index]], checks: { verified: true } });
    }
  });

  it('deduplicates explicit and computed hits without hiding a missing computed field', async () => {
    const [a, b, c] = orders;
    const data = [b, { ...a, extra: true }, c];
    const explicit = { type: 'highlight', data: { row: { order: 'A' }, column: 'amount' } };
    const annotations = [explicit, compute(rank)];
    const selected = await recommend(data, { type: 'table', annotations });
    const result = evaluateVisualization(selected, tableExpected);
    expect(result).toMatchObject({
      targets: [data[1]],
      unverified: [],
      checks: { verified: true, targets: true },
    });
    const invalid = [explicit, { ...rank, data: { field: 'missing' } }];
    await expect(recommend(data, { type: 'table', annotations: invalid })).rejects.toThrow('annotations[1].data.field');
    expect(score(data, invalid)).toMatchObject({
      selectorMatch: 'unverified',
      unverified: [{ index: 1, type: 'topN' }],
      checks: { verified: false, targets: false },
    });
    const empty = [explicit, compute({ type: 'thresholdHighlight', threshold: 180 })];
    const spec = await recommend(data, { type: 'table', annotations: empty });
    const valid = evaluateVisualization(spec, tableExpected);
    expect(valid.targets).toEqual([data[1]]);
    expect(Object.values(valid.checks).every(Boolean)).toBe(true);
  });
});

describe('annotation component parity', () => {
  it('rejects unregistered pairs at the type field before binding or scoring any chart', () => {
    expect(Object.keys(annotationSupport).sort()).toEqual(chartDefinitions.map((c) => c.type).sort());
    const types = new Set(Object.values(annotationSupport).flat());
    for (const { type: chartType } of chartDefinitions) {
      const contract = declarationSchema(chartType).shape.annotations;
      const allowed: string[] = annotationSupport[chartType];
      for (const type of types) {
        if (allowed.includes(type)) continue;
        const annotations = [{ type, data: { value: 8 }, threshold: 7, n: 1 }];
        const parsed = contract.safeParse(annotations);
        expect(parsed.error?.issues[0].path, `${chartType} / ${type}`).toEqual([0, 'type']);
        const config = { data: [{ value: 8 }], annotations };
        const score = evaluateVisualization({ chartType, config }, { chartTypes: [chartType] });
        expect(score.unverified).toEqual([{ index: 0, type }]);
        expect(score.checks.verified).toBe(false);
      }
    }
  });

  const scoreHeatmap = (annotations: object[]) =>
    evaluateVisualization({ chartType: 'heatmap', config: { data: cells, annotations } }, heatmapExpected);
  const scoreTable = (annotations: object[]) =>
    evaluateVisualization({ chartType: 'table', config: { data: orders, annotations } }, tableExpected);
  const rank = { type: 'topN', n: 1 };
  const correct = { type: 'highlight', data: { row: { order: 'A' }, column: 'amount' } };

  it('respects equality and direction when combining heatmap thresholds and ranking', () => {
    const threshold = { type: 'thresholdHighlight', threshold: 8 };
    expect(scoreHeatmap([rank, threshold]).checks.targets).toBe(true);
    expect(scoreHeatmap([rank, { ...threshold, inclusive: true }]).checks.targets).toBe(false);
    expect(
      scoreHeatmap([rank, { ...threshold, threshold: 1, direction: 'below' }]).targets.map((r) => r.value)
    ).toEqual([9, 0]);
  });

  it('counts the union of highlighted table rows including column-only selectors', () => {
    const column = { column: 'amount' };
    for (const annotations of [
      [correct, { type: 'highlight', data: column }],
      [{ type: 'highlight', data: [correct.data, column] }],
    ]) {
      const result = scoreTable(annotations);
      expect(result.targets).toEqual(orders);
      expect(result.selectorMatch).toBe('multiple');
      expect(result.checks.targets).toBe(false);
    }
    const data = { field: 'amount', column: 'reason', row: [{ order: 'B' }, { order: 'C' }] };
    expect(scoreTable([correct, { ...rank, data }]).targets.map((row) => row.order)).toEqual(['A', 'C']);
    expect(scoreTable([correct, { type: 'thresholdHighlight', threshold: 100, data }]).checks.targets).toBe(true);
  });

  it('reports unresolved selections separately from a verified empty result', () => {
    for (const annotation of [
      { type: 'unknownMark' },
      { type: 'outlier' },
      { type: 'thresholdHighlight', threshold: '7' },
      { type: 'thresholdHighlight', threshold: 7, data: [{ row: 'A' }, { row: '不存在' }] },
      { type: 'topN', n: 0 },
    ]) {
      const result = scoreHeatmap([rank, annotation]);
      expect(result.unverified).toEqual([{ index: 1, type: annotation.type }]);
      expect(result.selectorMatch).toBe('unverified');
      expect(result.checks.verified).toBe(false);
    }
    for (const annotation of [
      rank,
      { type: 'highlight', data: { row: { order: 'missing' } } },
      { ...rank, data: { field: 'amount', row: [{ order: 'A' }, { order: 'missing' }] } },
    ])
      expect(scoreTable([correct, annotation]).checks.verified).toBe(false);
    const empty = scoreHeatmap([rank, { type: 'thresholdHighlight', threshold: 9 }]);
    expect(empty.unverified).toEqual([]);
    expect(Object.values(empty.checks).every(Boolean)).toBe(true);
  });
});
