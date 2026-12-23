import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';

import { AVA } from '../src/ava';
import annotationSupport from '../src/contracts/visualization-annotations.json';
import { declarationSchema } from '../src/contracts/visualization-declaration';
import { vizInputSchema } from '../src/contracts/visualize';
import { transformRows } from '../src/visualization/transform';
import { chartDefinitions } from '../src/visualization/vis';
import cases from '../evals/visualization/cases.json';
import { evaluateVisualization } from '../evals/visualization/evaluate.mjs';

vi.mock('ai', () => ({ generateText: vi.fn() }));
vi.mock('../src/util/model', async (original) => ({
  ...(await original<typeof import('../src/util/model')>()),
  languageModel: vi.fn(),
}));

const ava = new AVA({ llm: { model: 'test' } });
beforeEach(() => vi.resetAllMocks());

function recommend(data: Record<string, unknown>[], declaration: { type: string; [key: string]: unknown }) {
  for (const text of [declaration.type, JSON.stringify(declaration)]) {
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
  it('shares one structural summary of all rows without sending values to either request', async () => {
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
      .mockResolvedValueOnce({ text: 'bar' } as never)
      .mockResolvedValueOnce({ text: JSON.stringify(column) } as never);
    await expect(ava.recommend({ query: 'compare', data: rows })).rejects.toThrow(/type/);
  });

  it('rejects even a well-formed native array from the generator', async () => {
    await expect(recommend(rows, { type: 'column', data: [{ category: 'fake', value: 1 }] })).rejects.toThrow(/data/);
  });
});

function sample(id: string): Record<string, unknown>[] {
  return cases.find((item) => item.id === id)!.data;
}

describe('binding against the shared evaluation inputs', () => {
  it('folds in row and field order once, without leaking the declaration into replay', async () => {
    const data = sample('stacked-traffic');
    const before = structuredClone(data);
    const fields = ['app', 'web', 'phone'];
    const plan = {
      type: 'area',
      stack: true,
      transform: [{ type: 'fold', fields, as: ['channel', 'requests'] }],
      encode: { time: 'week', group: 'channel', value: 'requests' },
    };
    const spec = await recommend(data, plan);
    const points = data.flatMap((row) => fields.map((group) => ({ time: row.week, group, value: row[group] })));
    expect(points).toHaveLength(18);
    expect(spec?.config).toEqual({ type: 'area', stack: true, data: points });
    expect(await recommend(data, plan)).toEqual(spec);
    expect(data).toEqual(before);
    const extended = await recommend([...data, { week: 'W7', app: 1, web: 2, phone: 3 }], plan);
    expect(extended?.chartType === 'area' && extended.config.data).toHaveLength(21);
    const html = await ava.viz(spec!);
    expect(html).toEqual(await ava.viz(spec!));
    expect(html).not.toContain('transform');
    expect(generateText).toHaveBeenCalledTimes(6);
  });

  it('aligns both series to the same sorted, limited category axis', async () => {
    const data = sample('different-units');
    const before = structuredClone(data);
    const spec = await recommend(data, {
      type: 'dual-axes',
      encode: { category: 'week' },
      transform: [
        { type: 'sort', field: 'visits', order: 'desc' },
        { type: 'limit', count: 3 },
      ],
      series: [
        { type: 'column', encode: { value: 'visits' }, axisYTitle: '人次' },
        { type: 'line', encode: { value: 'aov_yuan' }, axisYTitle: '元' },
      ],
    });
    expect(spec?.config).toEqual({
      type: 'dual-axes',
      categories: ['W3', 'W4', 'W2'],
      series: [
        { type: 'column', axisYTitle: '人次', data: [62500, 62000, 53000] },
        { type: 'line', axisYTitle: '元', data: [44, 47, 48] },
      ],
    });
    expect(data).toEqual(before);
  });

  it('uses uniform business dividers across all displayed points', async () => {
    const data = sample('bubble-size');
    const plan = {
      type: 'scatter',
      encode: { x: 'conversion', y: 'repeat', size: 'users', group: 'channel' },
      annotations: [{ type: 'quadrant', encode: { x: 'conversion_floor', y: 'repeat_floor' }, highlight: 'topRight' }],
    };
    const spec = await recommend(data, plan);
    expect(spec?.config).toEqual({ type: 'scatter', ...cases.find((c) => c.id === 'bubble-size')!.referenceConfig });
    const item = cases.find((c) => c.id === 'bubble-size')!;
    expect(evaluateVisualization(spec, item.expected).targets).toEqual([
      { x: 8, y: 33, size: 1000, group: 'A' },
      { x: 7, y: 36, size: 120, group: 'B' },
    ]);
    await expect(recommend([...data, { ...data[0], conversion_floor: 7 }], plan)).rejects.toThrow(
      /annotations\[0\].encode.x/
    );
  });

  it('resolves topN from real heatmap cells, excluding missing reports and keeping zeros', async () => {
    const spec = await recommend(sample('missing-matrix'), {
      type: 'heatmap',
      encode: { row: 'city', column: 'channel', value: 'error' },
      annotations: [{ type: 'topN', n: 1 }],
    });
    if (spec?.chartType !== 'heatmap') throw new Error('Expected heatmap');
    const { data, annotations } = spec.config;
    const item = cases.find((c) => c.id === 'missing-matrix')!;
    expect(data).toEqual(item.referenceConfig!.data);
    expect(data.filter((d) => d.value === null)).toHaveLength(2);
    expect(data.filter((d) => d.value === 0)).toHaveLength(2);
    expect(annotations).toEqual([{ type: 'topN', n: 1 }]);
    expect(evaluateVisualization(spec, item.expected)).toMatchObject({
      checks: { selector: true },
      targets: [{ row: '上海', column: 'Web', value: 9 }],
    });
    const changed = data.map((d) => (d.value === 9 ? { ...d, value: 7 } : d));
    expect(
      evaluateVisualization({ ...spec, config: { data: changed, annotations } }, item.expected).checks.selector
    ).toBe(false);
  });

  it('reuses exactly one nested root with all directory paths', async () => {
    const rows = sample('directory-tree');
    const plan = { type: 'indented-tree' };
    expect((await recommend(rows, plan))?.config).toEqual({ ...plan, data: rows[0] });
    await expect(recommend([...rows, ...rows], plan)).rejects.toThrow(/data/);
  });

  it('updates a reference band without deleting observations or evaluating null bounds', async () => {
    const rows = sample('changing-bounds');
    const plan = {
      type: 'line',
      encode: { time: 'time', value: 'value' },
      annotations: [{ type: 'rangeOutside', encode: { lower: 'lower', upper: 'upper' } }],
    };
    const item = cases.find((c) => c.id === 'changing-bounds')!;
    for (const upper of [13, 15]) {
      const data = rows.map((row) => (row.time === 'Tue' ? { ...row, upper } : row));
      const spec = await recommend(data, plan);
      expect(spec?.config).toEqual({
        type: 'line',
        data: rows.map(({ time, value }) => ({ time, value })),
        annotations: [
          {
            type: 'rangeOutside',
            range: [
              ['Mon', 8, 12],
              ['Tue', 9, upper],
              ['Wed', 11, 16],
            ],
          },
        ],
      });
      expect(evaluateVisualization(spec, item.expected).targets).toEqual(
        upper === 13 ? [{ time: 'Tue', value: 14 }] : []
      );
    }
  });

  it('preserves native selectors, including lists of selectors and table row keys', async () => {
    const data = sample('ungrouped-highlight');
    for (const selector of [{ category: '出差' }, [{ category: '出差' }, { category: '餐饮' }]]) {
      const annotations = [{ type: 'highlight', data: selector }];
      const plan = { type: 'column', encode: { category: 'item', value: 'value' }, annotations };
      expect((await recommend(data, plan))?.config).toEqual({
        type: 'column',
        annotations,
        data: [
          { category: '出差', value: 300 },
          { category: '餐饮', value: 200 },
          { category: '设备', value: 400 },
        ],
      });
    }
    const annotations = [{ type: 'highlight', data: { row: { order: 'A45' }, column: 'amount' } }];
    expect((await recommend(sample('auditable-records'), { type: 'table', annotations }))?.config).toMatchObject({
      annotations,
    });
  });

  it('counts repeated coordinates, retaining first-seen order and total frequency', async () => {
    const spec = await recommend(sample('dense-observations'), {
      type: 'scatter',
      transform: [{ type: 'aggregate', groupBy: ['x', 'y'], op: 'count', as: 'frequency' }],
      encode: { x: 'x', y: 'y', size: 'frequency' },
    });
    if (spec?.chartType !== 'scatter') throw new Error('Expected scatter');
    const points = spec.config.data;
    expect(points.map((p) => [p.x, p.y, p.size])).toEqual([
      [1, 1, 3],
      [2, 1, 4],
      [1, 2, 2],
      [6, 7, 8],
      [7, 7, 11],
      [6, 8, 6],
      [7, 8, 4],
      [10, 1, 1],
    ]);
    expect(points.reduce((n, p) => n + p.size!, 0)).toBe(39);
  });
});

describe('ordered transforms and validation', () => {
  it('flattens then filters then aggregates before encoding', async () => {
    const data = sample('outlier-vs-typical');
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

describe('chart-specific selectors and exact targets', () => {
  const item = cases.find((c) => c.id === 'missing-matrix')!;
  const heatmap = { type: 'heatmap', encode: { row: 'city', column: 'channel', value: 'error' } };
  const cell = { row: '上海', column: 'Web' };

  const rank = { type: 'topN', n: 1 };
  const winner = { ...cell, value: 9 };

  const incompatible = [
    { type: 'thresholdY', threshold: 7 },
    { type: 'point', data: cell },
  ];

  it.each(incompatible)('rejects an unsupported heatmap $type after topN at its discriminator', async (mark) => {
    const annotations = [rank, mark];
    await expect(recommend(item.data, { ...heatmap, annotations })).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ path: ['annotations', 1, 'type'] })]),
    });
  });

  it.each(incompatible)('keeps native playback but fails archived heatmap evidence with $type', async (mark) => {
    const config = { ...item.referenceConfig!, annotations: [rank, mark] };
    const spec = vizInputSchema.parse({ chartType: 'heatmap', config });
    const html = await ava.viz(spec);
    const replay = JSON.parse(JSON.parse(html.match(/const visConfig = JSON\.parse\((.+)\);/)![1]));
    expect(replay.annotations).toEqual(config.annotations);
    expect(evaluateVisualization({ ...spec, config: replay }, item.expected)).toMatchObject({
      unverified: [{ index: 1, type: mark.type }],
      targets: [winner],
      selectorMatch: 'unverified',
      checks: { verified: false, targets: false, selector: false },
    });
  });

  it('offers only heatmap annotations and distinguishes extra cells from overlapping selections', async () => {
    for (const mark of [
      { type: 'highlight', data: cell },
      { type: 'thresholdHighlight', threshold: 7 },
    ]) {
      const annotations = [rank, mark];
      const spec = await recommend(item.data, { ...heatmap, annotations });
      expect(spec?.config).toMatchObject({ annotations });
      const prompt = String(vi.mocked(generateText).mock.calls.at(-1)![0].prompt);
      expect(prompt).toContain('thresholdHighlight');
      expect(prompt).not.toMatch(/thresholdY|\bpoint\b|pareto|quadrant/);
      const exact = mark.type === 'highlight';
      expect(evaluateVisualization(spec, item.expected)).toMatchObject({
        unverified: [],
        targets: exact ? [winner] : [winner, { row: '广州', column: 'App', value: 8 }],
        selectorMatch: exact ? 'exact' : 'multiple',
        checks: { verified: true, targets: exact, selector: exact },
      });
    }
  });

  it('allows thresholdY and point on a line, including the generation prompt and archive', async () => {
    const annotations = [
      { type: 'thresholdY', threshold: 7 },
      { type: 'point', data: { time: 'Mon' } },
    ];
    const data = [{ time: 'Mon', value: 9 }];
    const spec = await recommend(data, { type: 'line', encode: { time: 'time', value: 'value' }, annotations });
    expect(spec?.config).toMatchObject({ annotations });
    const prompt = String(vi.mocked(generateText).mock.calls.at(-1)![0].prompt);
    expect(prompt).toContain('thresholdY');
    expect(prompt).toContain('"point"');
    expect(prompt).not.toMatch(/quadrant|pareto/);
    expect(evaluateVisualization(spec, { chartTypes: ['line'], targets: data })).toMatchObject({
      targets: data,
      unverified: [],
      checks: { verified: true, targets: true },
    });
  });

  it('rejects a table row hidden in a heatmap selector list at the offending annotation', async () => {
    const annotations = [
      { type: 'highlight', data: cell },
      { type: 'highlight', data: [{ row: { city: '上海', error: 9 } }] },
    ];
    await expect(recommend(item.data, { ...heatmap, annotations })).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ path: ['annotations', 1, 'data'] })]),
    });
  });

  it('checks native role types and preserves both table and heatmap selector lists', async () => {
    for (const data of [{ row: 9 }, { column: null }, { value: '9' }]) {
      await expect(recommend(item.data, { ...heatmap, annotations: [{ type: 'highlight', data }] })).rejects.toThrow(
        /annotations[\s\S]*data/
      );
    }
    for (const [chart, data] of [
      [heatmap, cell],
      [heatmap, [cell, { row: '广州', column: 'App' }]],
      [{ type: 'table' }, [{ row: { city: '上海', error: 9 }, column: 'channel' }]],
    ] as const) {
      const annotations = [{ type: 'highlight', data }];
      expect((await recommend(item.data, { ...chart, annotations }))?.config).toMatchObject({ annotations });
    }
  });

  it('requires explicit coordinates even when only one Web cell is visible', () => {
    const cells = item.referenceConfig!.data!;
    const score = (annotation: object, data: unknown[] = cells) =>
      evaluateVisualization({ chartType: 'heatmap', config: { data, annotations: [annotation] } }, item.expected);
    const wholeColumn = { type: 'highlight', data: { column: 'Web' } };
    const many = score(wholeColumn);
    expect(many.selectorMatch).toBe('multiple');
    expect(many.checks.selector).toBe(false);
    // Four input records match Web. The native heatmap paints only the three numeric cells.
    expect(many.targets.map((row) => row.value)).toEqual([5, 9, 6]);
    expect(many.unpainted).toEqual([{ row: '广州', column: 'Web', value: null }]);
    expect([...many.targets, ...many.unpainted]).toHaveLength(4);
    expect(score(wholeColumn, [{ ...cell, value: 9 }]).checks.selector).toBe(false);
    expect(score({ type: 'highlight', data: cell }).checks.selector).toBe(true);
    expect(score({ type: 'highlight', data: { ...cell, value: 8 } })).toMatchObject({
      checks: { selector: false, verified: false },
      selectorMatch: 'unverified',
      targets: [],
    });
    expect(score({ type: 'topN', n: 2 })).toMatchObject({
      checks: { selector: false },
      selectorMatch: 'multiple',
      targets: [
        { ...cell, value: 9 },
        { row: '广州', column: 'App', value: 8 },
      ],
    });
    expect(score({ type: 'topN', n: 1 }, [{ ...cell, value: null }])).toMatchObject({
      checks: { selector: false },
      selectorMatch: 'empty',
      targets: [],
    });
  });
});

describe('mapped annotation fields and required parameters', () => {
  const release = cases.find((item) => item.id === 'event-anchor')!;
  const line = { type: 'line', encode: { time: 'date', value: 'error' } };
  const time = { time: '12-03' };
  const event = { type: 'event', axis: 'x', data: time };
  const points = sample(release.id).map(({ date, error }) => ({ time: date, value: error }));
  const score = (annotations: object[], data: object[] = points, chartType = 'line') =>
    evaluateVisualization({ chartType, config: { data, annotations } }, release.expected);

  it('rejects unknown coordinates but preserves actual missing cells in heatmap selectors', async () => {
    const item = cases.find((c) => c.id === 'missing-matrix')!;
    const encode = { row: 'city', column: 'channel', value: 'error' };
    const rank = { type: 'topN', n: 1 };
    const cell = { row: '上海', column: 'Web' };
    const labeled = { ...cell, label: '异常' };
    const data = item.data.map((row) => ({ ...row, note: '异常' }));
    const chart = (target: object, fields: Record<string, string> = encode) => ({
      type: 'heatmap',
      encode: fields,
      annotations: [rank, { type: 'highlight', data: target }],
    });
    const cells = item.referenceConfig!.data!;
    for (const [selector, path] of [
      [labeled, 'data.label'],
      [[cell, labeled], 'data[1].label'],
    ] as const) {
      const plan = chart(selector);
      await expect(recommend(data, plan)).rejects.toThrow('annotations[1].' + path);
      const archive = { chartType: 'heatmap', config: { data: cells, annotations: plan.annotations } };
      expect(evaluateVisualization(archive, item.expected)).toMatchObject({
        unverified: [{ index: 1, type: 'highlight' }],
        checks: { verified: false, targets: false },
      });
    }
    const mapped = await recommend(data, chart(labeled, { ...encode, label: 'note' }));
    expect(evaluateVisualization(mapped, item.expected)).toMatchObject({
      targets: [{ ...labeled, value: 9 }],
      selectorMatch: 'exact',
      checks: { verified: true },
    });
    const unknown = chart({ ...cell, row: '未知' });
    await expect(recommend(data, unknown)).rejects.toThrow('annotations[1].data');
    expect(
      evaluateVisualization(
        { chartType: 'heatmap', config: { data: cells, annotations: unknown.annotations } },
        item.expected
      ).checks.verified
    ).toBe(false);
    const target = { ...cell, row: '广州' };
    const spec = await recommend(data, chart(target));
    expect(evaluateVisualization(spec, item.expected)).toMatchObject({
      targets: [{ ...cell, value: 9 }],
      unverified: [],
      checks: { verified: true, targets: true },
      unpainted: [{ ...target, value: null }],
    });
  });

  it('checks every group name after mapping and slicing, including the series layout on bars', async () => {
    const input = release.data.map((r, i) => ({ ...r, channel: i ? 'B' : 'A' }));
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
    expect(evaluateVisualization(valid, release.expected)).toMatchObject({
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
    await expect(recommend(release.data, { ...line, annotations })).rejects.toThrow(/annotations/);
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
    const spec = await recommend(release.data, { ...line, type, annotations });
    expect(spec?.config).toMatchObject({ annotations });
    expect(evaluateVisualization(spec, release.expected)).toMatchObject({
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
    await expect(recommend(release.data, { ...line, annotations })).rejects.toThrow('annotations[1].data');
    expect(score(annotations).unverified).toEqual([{ index: 1, type: 'text' }]);
    const positioned = [event, { ...text, data: { ...time, value: 0 } }];
    const spec = await recommend(release.data, { ...line, annotations: positioned });
    expect(evaluateVisualization(spec, release.expected).checks.verified).toBe(true);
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

  it('verifies axis intervals and dynamic bands before accepting a separate Tue point', async () => {
    const item = cases.find((c) => c.id === 'changing-bounds')!;
    const data = sample(item.id).map(({ time, value }) => ({ time, value }));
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
      expect(evaluateVisualization(spec(options), item.expected)).toMatchObject({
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
      expect(evaluateVisualization(spec(options), item.expected)).toMatchObject({
        unverified: [],
        targets: [data[1]],
        checks: { verified: true, targets: true },
      });
    }
  });

  it('does not count a bare threshold as a verified reference in case 37', () => {
    const item = cases.find((c) => c.id === 'threshold-direction')!;
    const data = sample(item.id).map(({ day, actual }) => ({ time: day, value: actual }));
    const archive = (mark: object) =>
      evaluateVisualization({ chartType: 'line', config: { data, annotations: [mark] } }, item.expected);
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

  it.each(['neon-circuit', 'mono-signal', 'default'])(
    'keeps the explicit point and checks the first crossing separately under %s',
    async (theme) => {
      const annotations = [point, crossing];
      for (const values of [
        [-2, 0, 1],
        [-2, 0, 0, 1],
      ]) {
        for (const order of ['asc', 'desc']) {
          const spec = await recommend(series(values), {
            type,
            theme,
            encode: { time: 'time', value: 'value' },
            transform: [{ type: 'sort', field: 'time', order }],
            annotations,
          });
          const html = await ava.viz(spec!);
          const config = JSON.parse(JSON.parse(html.match(/const visConfig = JSON\.parse\((.+)\);/)![1]));
          expect(config).toMatchObject({
            theme,
            annotations,
            data: order === 'asc' ? series(values) : series(values).reverse(),
          });
          const result = evaluateVisualization({ chartType: type, config }, expected);
          const verified = order === 'asc' || theme === 'default';
          expect(result).toMatchObject({
            targets: [point.data],
            selectorMatch: verified ? 'exact' : 'unverified',
            unverified: verified ? [] : [{ index: 1, type: 'crossing' }],
            checks: { verified, targets: verified, selector: verified },
          });
          expect(Object.values(result.checks).every(Boolean)).toBe(verified);
          expect(score({ ...config, annotations: [crossing] }).targets).toEqual(verified ? [point.data] : []);
        }
      }
    }
  );

  it.each(['neon-circuit', 'mono-signal', 'default'])('preserves verified empty crossings under %s', (theme) => {
    for (const values of [[0], [-2, 0, -1], [1, 0, 0, 2], [0, 0, 1]]) {
      for (const data of [series(values), series(values).reverse()]) {
        expect(score({ theme, data, annotations: [crossing] })).toMatchObject({
          targets: [],
          unverified: [],
          checks: { verified: true },
        });
      }
    }
    const data = series([-2, 0, 1]).reverse();
    expect(score({ theme, data, annotations: [{ ...crossing, direction: 'down' }] })).toMatchObject({
      targets: [],
      unverified: [],
      checks: { verified: true },
    });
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

describe('table selectors after transforms', () => {
  it('reports an invalid row key or column at its own selector, including lists', async () => {
    const data = sample('auditable-records');
    const good = { row: { order: 'A45' }, column: 'amount' };
    const table = (selection: unknown) =>
      recommend(data, { type: 'table', annotations: [{ type: 'highlight', data: selection }] });
    await expect(table({ row: { orderr: 'A45' } })).rejects.toThrow('annotations[0].data.row.orderr');
    await expect(table([good, { ...good, column: 'amunt' }])).rejects.toThrow('annotations[0].data[1].column');
    await expect(table([good, { row: { constructor: 'A45' } }])).rejects.toThrow(
      'annotations[0].data[1].row.constructor'
    );
  });

  it('checks the columns that remain after aggregation and accepts valid lists', async () => {
    const table = (data: unknown) =>
      recommend(sample('auditable-records'), {
        type: 'table',
        transform: [{ type: 'aggregate', op: 'sum', field: 'amount', groupBy: ['order'], as: 'total' }],
        annotations: [{ type: 'highlight', data }],
      });
    const good = [
      { row: { order: 'A45' }, column: 'total' },
      { row: { total: 25 }, column: 'order' },
    ];
    expect((await table(good))?.config).toMatchObject({ annotations: [{ data: good }] });
    await expect(table({ row: { amount: 180 } })).rejects.toThrow('annotations[0].data.row.amount');
    await expect(table({ row: { order: 'A45' }, column: 'amount' })).rejects.toThrow('annotations[0].data.column');
  });
});

describe('GPT-Vis 1.6.0 table bindings', () => {
  const orders = sample('auditable-records');
  const highlight = (data: unknown) => ({ type: 'highlight', data });
  const table = (annotations: object[], data = orders, transform: object[] = []) =>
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
    const present = { row: { order: 'B11' } };
    await expect(
      table([highlight(present), highlight([present, { row: { order: 'A45' } }])], orders, transform)
    ).rejects.toThrow('annotations[1].data[1].row');
    await expect(table([highlight({ row: { amount: '180' } })])).rejects.toThrow('annotations[0].data.row');
    await expect(table([highlight({ row: { order: 'A45', amount: 25 } })])).rejects.toThrow('annotations[0].data.row');
  });

  it('accepts row, column and cell targets separately and in one list', async () => {
    const all = [{ row: { order: 'A45' } }, { column: 'amount' }, { row: { amount: 25 }, column: 'reason' }];
    for (const data of [...all, all]) {
      const annotations = [highlight(data)];
      expect((await table(annotations))?.config).toMatchObject({ annotations });
    }
    expect(vi.mocked(generateText).mock.calls.at(-1)![0].prompt).toMatch(/data\.field/);
    await expect(table([highlight({})])).rejects.toThrow(/annotations[\s\S]*data/);
    await expect(table([highlight({ row: {}, column: 'amount' })])).rejects.toThrow(/annotations[\s\S]*data/);
  });

  it('checks numeric table mappings and their optional candidate rows and target column', async () => {
    const data = { field: 'amount', row: [{ order: 'A45' }, { order: 'C18' }], column: 'reason' };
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
    await expect(rank({ ...data, row: [{ order: 'A45' }, { order: 'none' }] })).rejects.toThrow(
      'annotations[0].data.row[1]'
    );
    const sparse = [{ id: 1, amount: null }, { id: 2 }, { id: 3, amount: 0 }];
    const plan = [{ type: 'topN', n: 1, data: { field: 'amount' } }];
    expect((await table(plan, sparse))?.config).toStrictEqual({ type: 'table', annotations: plan, data: sparse });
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
      { type: 'point', data: { row: { order: 'A45' } } },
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

  it('deduplicates explicit and computed A45 hits without hiding a missing computed field', async () => {
    const item = cases.find((c) => c.id === 'auditable-records')!;
    const [a, b, c] = sample(item.id);
    const data = [b, { ...a, extra: true }, c];
    const explicit = { type: 'highlight', data: { row: { order: 'A45' }, column: 'amount' } };
    const annotations = [explicit, compute(rank)];
    const selected = await recommend(data, { type: 'table', annotations });
    const result = evaluateVisualization(selected, item.expected);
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
    const valid = evaluateVisualization(spec, item.expected);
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

  function score(id: string, annotations: object[]) {
    const item = cases.find((c) => c.id === id)!;
    const data = item.referenceConfig?.data ?? item.data;
    return evaluateVisualization(
      { chartType: item.expected.chartTypes[0], config: { data, annotations } },
      item.expected
    );
  }
  const rank = { type: 'topN', n: 1 };
  const correct = { type: 'highlight', data: { row: { order: 'A45' }, column: 'amount' } };

  it('counts both heatmap cells selected by topN and the above-threshold component', () => {
    const threshold = { type: 'thresholdHighlight', threshold: 7 };
    const result = score('missing-matrix', [rank, threshold]);
    expect(result.targets).toEqual([
      { row: '上海', column: 'Web', value: 9 },
      { row: '广州', column: 'App', value: 8 },
    ]);
    expect(result.selectorMatch).toBe('multiple');
    expect(result.checks.targets).toBe(false);
    expect(score('missing-matrix', [rank, { ...threshold, threshold: 8 }]).checks.targets).toBe(true);
    expect(score('missing-matrix', [rank, { ...threshold, threshold: 8, inclusive: true }]).checks.targets).toBe(false);
    expect(
      score('missing-matrix', [rank, { ...threshold, threshold: 1, direction: 'below' }]).targets.map((r) => r.value)
    ).toEqual([9, 0, 0]);
  });

  it('counts the union of highlighted table rows including column-only selectors', () => {
    const column = { column: 'amount' };
    for (const annotations of [
      [correct, { type: 'highlight', data: column }],
      [{ type: 'highlight', data: [correct.data, column] }],
    ]) {
      const result = score('auditable-records', annotations);
      expect(result.targets).toEqual(sample('auditable-records'));
      expect(result.selectorMatch).toBe('multiple');
      expect(result.checks.targets).toBe(false);
    }
    const data = { field: 'amount', column: 'reason', row: [{ order: 'B11' }, { order: 'C18' }] };
    expect(score('auditable-records', [correct, { ...rank, data }]).targets.map((row) => row.order)).toEqual([
      'A45',
      'C18',
    ]);
    expect(
      score('auditable-records', [correct, { type: 'thresholdHighlight', threshold: 100, data }]).checks.targets
    ).toBe(true);
  });

  it('reports unresolved selections separately from a verified empty result', () => {
    for (const annotation of [
      { type: 'unknownMark' },
      { type: 'outlier' },
      { type: 'thresholdHighlight', threshold: '7' },
      { type: 'thresholdHighlight', threshold: 7, data: [{ row: '上海' }, { row: '不存在' }] },
      { type: 'topN', n: 0 },
    ]) {
      const result = score('missing-matrix', [rank, annotation]);
      expect(result.unverified).toEqual([{ index: 1, type: annotation.type }]);
      expect(result.selectorMatch).toBe('unverified');
      expect(result.checks.verified).toBe(false);
    }
    for (const annotation of [
      rank,
      { type: 'highlight', data: { row: { order: 'missing' } } },
      { ...rank, data: { field: 'amount', row: [{ order: 'A45' }, { order: 'missing' }] } },
    ])
      expect(score('auditable-records', [correct, annotation]).checks.verified).toBe(false);
    const empty = score('missing-matrix', [rank, { type: 'thresholdHighlight', threshold: 9 }]);
    expect(empty.unverified).toEqual([]);
    expect(Object.values(empty.checks).every(Boolean)).toBe(true);
  });
});

describe('case-specific annotation evidence', () => {
  function passes(id: string, annotations: object[], data?: object[]) {
    const item = cases.find((c) => c.id === id)!;
    const config = { data: data ?? item.referenceConfig!.data, annotations };
    const result = evaluateVisualization({ chartType: item.expected.chartTypes[0], config }, item.expected);
    return Object.values(result.checks).every(Boolean);
  }

  it('rejects any extra cell or wrong number even alongside a correct highlight', () => {
    const cell = { row: '上海', column: 'Web' };
    const correct = { type: 'highlight', data: cell };
    const rank = { type: 'topN', n: 1 };
    expect(passes('missing-matrix', [rank, correct])).toBe(true);
    expect(passes('missing-matrix', [{ ...rank, n: 2 }, correct])).toBe(false);
    expect(passes('missing-matrix', [correct, { type: 'bottomN', n: 1 }])).toBe(false);
    expect(passes('missing-matrix', [correct, { type: 'contribution', data: { row: '广州', column: 'App' } }])).toBe(
      false
    );
    expect(passes('missing-matrix', [rank, { type: 'highlight', data: { row: '广州', column: 'App' } }])).toBe(false);
    expect(passes('missing-matrix', [rank], [{ ...cell, value: 90 }])).toBe(false);
  });

  it('requires both right-hand high performers with their actual sizes', () => {
    const quadrant = { type: 'quadrant', data: { x: 6, y: 30 }, highlight: 'topRight' };
    expect(passes('bubble-size', [quadrant])).toBe(true);
    expect(passes('bubble-size', [{ ...quadrant, highlight: 'bottomLeft' }])).toBe(false);
    expect(
      passes(
        'bubble-size',
        [quadrant],
        [
          { x: 8, y: 33, group: 'A', size: 1000 },
          { x: 7, y: 36, group: 'B', size: 999 },
        ]
      )
    ).toBe(false);
  });

  it('checks the Pareto threshold and the shares in the actual prefix', () => {
    const pareto = { type: 'pareto', threshold: 0.8 };
    expect(passes('cumulative-share', [pareto])).toBe(true);
    for (const threshold of [0.2, 0.81]) expect(passes('cumulative-share', [{ ...pareto, threshold }])).toBe(false);
    const changed = sample('cumulative-share')
      .map((row) => ({ category: row.category, value: row.share === 0.31 ? 0.3 : row.share }))
      .sort((a, b) => Number(b.value) - Number(a.value));
    expect(passes('cumulative-share', [pareto], changed)).toBe(false);
  });

  it('keeps an independent point alongside a correctly identified onset', () => {
    const annotations = ['12-04', '12-06'].map((time) => ({ type: 'point', data: { time } }));
    expect(passes('latency-onset', annotations)).toBe(true);
    expect(
      passes('latency-onset', annotations, [
        { time: '12-04', value: 2380 },
        { time: '12-06', value: 248 },
      ])
    ).toBe(false);
  });
});
