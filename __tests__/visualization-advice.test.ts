import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';

import { AVA } from '../src/ava';
import { describeData } from '../src/visualization/summary';

vi.mock('ai', () => ({ generateText: vi.fn() }));
vi.mock('../src/util/model', async (original) => ({
  ...(await original<typeof import('../src/util/model')>()),
  languageModel: vi.fn(),
}));

const sdk = new AVA({ llm: { model: 'test' } });
const input = {
  data: [
    { phase: 'private-b', volume: 0 },
    { phase: 'private-a', volume: 19 },
  ],
  query: '绘制单系列折线图',
};
const plan = { type: 'line', encode: { x: 'phase', y: 'volume' } };
function reply(value: unknown) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  vi.mocked(generateText).mockResolvedValueOnce({ text } as never);
}

beforeEach(() => vi.resetAllMocks());

describe('single request for simple direct chart encodings', () => {
  it.each(['bar', 'column', 'line', 'area'])(
    'uses the same native binding for %s and preserves order',
    async (type) => {
      reply({ ...plan, type });
      const chart = await sdk.visualize({ ...input, query: `Use a ${type} chart in source order` });
      expect(generateText).toHaveBeenCalledOnce();
      const x = type === 'line' || type === 'area' ? 'time' : 'category';
      expect(chart?.config).toEqual({
        type,
        data: input.data.map(({ phase, volume }) => ({ [x]: phase, value: volume })),
      });
      expect(await sdk.viz(chart!)).toBe(chart!.html);
      expect(vi.mocked(generateText).mock.calls[0][0].prompt).not.toContain('private-b');
    }
  );

  it('accepts a direct histogram and a fully numeric scatter', async () => {
    const data = [
      { wind: 8, gust: 12 },
      { wind: 8, gust: 14 },
    ];
    reply({ type: 'histogram', encode: { x: 'wind' } });
    expect((await sdk.recommend({ query: '绘制直方图', data }))?.config).toMatchObject({ data: [8, 8] });
    reply({ type: 'scatter', encode: { x: 'wind', y: 'gust' } });
    expect((await sdk.recommend({ query: 'Make a scatterplot', data }))?.config).toMatchObject({
      data: [
        { x: 8, y: 12 },
        { x: 8, y: 14 },
      ],
    });
    expect(generateText).toHaveBeenCalledTimes(2);
  });

  it.each([
    { ...plan, encode: { x: 'phase', y: 'invented' } },
    { ...plan, encode: { x: 'phase', y: 'phase' } },
    { ...plan, data: [{ time: 'fake', value: 1000 }] },
    { ...plan, annotations: [{ type: 'mean' }] },
    { ...plan, data: { transform: [{ type: 'slice', end: 1 }] } },
    { ...plan, encode: { x: 'phase', y: { type: 'constant', value: 23 } } },
    { ...plan, encode: { x: 'phase', y: 'volume', color: 'other' } },
  ])('falls back to the chart contract for an unsuitable hint %#', async (hint) => {
    reply(hint);
    reply(plan);
    const chart = await sdk.recommend(input);
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(chart?.config).toEqual({
      type: 'line',
      data: [
        { time: 'private-b', value: 0 },
        { time: 'private-a', value: 19 },
      ],
    });
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).not.toMatch(/private-b|invented|fake/);
  });

  it.each(['Which reading changed the most?', 'Compare line items', '条形图和折线图哪个合适？', '用柱形图展示'])(
    'keeps the detailed contract when a simple mark is absent, ambiguous or mismatched (%s)',
    async (query) => {
      reply(plan);
      reply({ ...plan, annotations: [{ type: 'topN', n: 1 }] });
      const chart = await sdk.recommend({ ...input, query });
      expect(generateText).toHaveBeenCalledTimes(2);
      expect(chart?.config).toMatchObject({ annotations: [{ type: 'topN', n: 1 }] });
    }
  );

  it.each([
    ['按厂区比较建筑面积', 'area'],
    ['折线图还是饼图合适？', 'line'],
    ['bar chart or pie chart?', 'bar'],
  ])('does not take the shortcut for ordinary words or competing chart types (%s)', async (query, type) => {
    reply({ ...plan, type });
    reply({ ...plan, type });
    await sdk.recommend({ ...input, query });
    expect(generateText).toHaveBeenCalledTimes(2);
  });

  it('recognizes an explicit column chart synonym', async () => {
    reply({ ...plan, type: 'column' });
    expect((await sdk.recommend({ ...input, query: '按原序做成柱状图' }))?.chartType).toBe('column');
    expect(generateText).toHaveBeenCalledOnce();
  });

  it('does not bind a candidate returned after cancellation', async () => {
    const controller = new AbortController();
    vi.mocked(generateText).mockImplementationOnce(async () => {
      controller.abort(new Error('cancelled'));
      return { text: JSON.stringify(plan) } as never;
    });
    await expect(sdk.recommend(input, controller.signal)).rejects.toThrow('cancelled');
    expect(generateText).toHaveBeenCalledOnce();
  });
});

describe('structural context for chart selection', () => {
  it('checks the sum over observations without sending values or assuming a complete population', () => {
    const describe = (values: number[]) => describeData(values.map((portion) => ({ portion })));
    expect(describe([0.425, 0.425, 0.15, 0])).toContain('sum = 1');
    expect(describe([0.425, 0.425, 0.15])).not.toMatch(/0\.425|0\.15|complete|population/);
    expect(describe([0.425, 0.15])).toContain('sum ≠ 1');
    expect(describe([0.425, 0.15])).not.toMatch(/0\.575|0\.425|0\.15/);
    expect(describe(Array.from({ length: 200 }, () => 0.005))).toContain('sum = 1');
    expect(describe([0.5, 0.5 + 1e-13])).toContain('sum = 1');
    expect(describe([0.5, 0.5 + 1e-8])).toContain('sum ≠ 1');
  });

  it('makes no sum claim for sparse, mixed, nested or out-of-domain fields', () => {
    for (const row of [{}, ...[null, undefined, '0.2', NaN, Infinity, -0.2, 2].map((portion) => ({ portion }))]) {
      expect(describeData([{ portion: 0.8 }, row])).not.toContain('sum ');
    }
    expect(describeData([{ portion: 1 }])).not.toContain('sum ');
    expect(describeData([{ parts: [{ portion: 0.6 }, { portion: 0.4 }] }])).not.toContain('sum ');
  });

  it('does not override a refusal or fabricate a reference when only relative comparisons are possible', async () => {
    const data = [
      { batch: 'private-x', yield: 38 },
      { batch: 'private-y', yield: 52 },
    ];
    reply('none');
    expect(await sdk.recommend({ query: 'Does every batch meet an unspecified quota?', data })).toBeNull();
    expect(generateText).toHaveBeenCalledOnce();
    reply('bar');
    reply({ type: 'bar', encode: { x: 'batch', y: 'yield' }, annotations: [{ type: 'topN', n: 1 }] });
    const chart = await sdk.recommend({ query: 'Which batch yielded more? No quota was set.', data });
    expect(chart?.config).toEqual({
      type: 'bar',
      data: data.map((r) => ({ category: r.batch, value: r.yield })),
      annotations: [{ type: 'topN', n: 1 }],
    });
    const prompt = vi.mocked(generateText).mock.calls[1][0].prompt;
    expect(prompt).toMatch(/实测值.*省略参考线.*达标.*none/);
    expect(prompt).not.toMatch(/private-|同组区间/);
  });

  it('offers interval evidence even when no field is numeric', async () => {
    const data = [
      { lane: 'private-y', opened: '05:20', closed: '06:10' },
      { lane: 'private-y', opened: '05:50', closed: '06:40' },
    ];
    reply('table');
    reply({ type: 'table' });
    await sdk.recommend({ query: '核对每条跑道的开放时段', data });
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
    expect(prompt).toMatch(/table.*同组区间.*交集/);
    expect(prompt).not.toMatch(/private-|05:20|06:10/);
  });

  it('distinguishes a complete grid, repeated coordinates and incomplete dimensions without sending values', () => {
    const grid = ['secret-a', 'secret-b'].flatMap((shelf) =>
      ['secret-x', 'secret-y'].map((bin, i) => ({ shelf, bin, stock: i ? null : 0 }))
    );
    expect(describeData(grid)).toContain('4 distinct pairs, full grid');
    expect(describeData(grid)).not.toContain('secret-');
    expect(describeData([...grid.slice(1), grid[1]])).toContain('3 distinct pairs');
    expect(describeData([...grid.slice(1), grid[1]])).not.toContain('full grid');
    expect(describeData([...grid.slice(1), { bin: 'secret-y' }])).not.toContain('full grid');
    expect(
      describeData([
        { a: 0, b: 1 },
        { a: 1, b: 2 },
        { a: 0, b: 1 },
      ])
    ).toContain('2 distinct pairs');
  });

  it('reports only observed label associations, independently of field order and repeat counts', () => {
    const rows = [
      { room: 'private-1', wing: 'private-A' },
      { room: 'private-2', wing: 'private-A' },
      { room: 'private-3', wing: 'private-B' },
    ];
    const fact = 'Observed one-to-many ["wing","room"]';
    expect(describeData(rows)).toContain(fact);
    expect(describeData([...rows, rows[1]].map(({ room, wing }) => ({ wing, room })))).toContain(fact);
    expect(describeData(rows)).not.toContain('private-');
    const ambiguous = [...rows, { room: 'private-2', wing: 'private-B' }];
    for (const other of [
      ambiguous,
      rows.slice(1),
      [...rows, { wing: 'private-C' }],
      rows.map((_, i) => ({ a: i, b: i % 2 })),
      Array.from({ length: 100 }, (_, i) => ({ a: String(i), b: String(i % 2) })),
    ]) {
      expect(describeData(other)).not.toContain('one-to-many');
    }
  });

  it('describes the shape of temporal columns without samples or assumed dates', () => {
    const report = describeData([{ starts: '03:19', ends: '23:11', bucket: '2022-04', code: '13' }]);
    expect(report).toMatch(/starts .*HH:mm/);
    expect(report).toMatch(/bucket .*month-compatible/);
    expect(report).not.toMatch(/03:19|23:11|2022-04|code .*month-compatible/);
  });

  it('includes the purpose of charts that have the same structural requirements', async () => {
    reply('none');
    await sdk.recommend(input);
    const prompt = String(vi.mocked(generateText).mock.calls[0][0].prompt);
    expect(prompt).toMatch(/"fishbone-diagram".*原因假设/);
    expect(prompt).toMatch(/"indented-tree".*目录/);
    expect(prompt).toMatch(/"heatmap".*交叉/);
    expect(prompt).toMatch(/"column".*分类/);
  });

  it('distinguishes one raw sample series from grouped observations and keeps repeated values', async () => {
    const data = [2, 2, 5, 8].map((mass) => ({ mass }));
    const histogram = { type: 'histogram', encode: { x: 'mass' } };
    reply(histogram);
    reply(histogram);
    const chart = await sdk.recommend({ query: '重量是怎样分布的？', data });
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(vi.mocked(generateText).mock.calls[0][0].prompt).toMatch(/单组.*histogram.*多组.*boxplot.*violin/);
    expect(chart?.config).toEqual({ type: 'histogram', data: [2, 2, 5, 8] });
  });

  it('keeps both category levels in flat rows without inventing child nodes', async () => {
    const data = [
      { hall: 'East', room: 'A', seats: 10 },
      { hall: 'West', room: 'A', seats: 12 },
      { hall: 'East', room: 'B', seats: 5 },
    ];
    reply('bar');
    reply({ type: 'bar', encode: { x: 'room', color: 'hall', y: 'seats' }, transform: [{ type: 'dodgeX' }] });
    const chart = await sdk.recommend({ query: '按场馆比较各个房间的座位数', data });
    expect(vi.mocked(generateText).mock.calls[0][0].prompt).toMatch(/平表.*bar.*嵌套.*treemap/);
    expect(chart?.config).toMatchObject({
      group: true,
      data: data.map(({ hall, room, seats }) => ({ category: room, group: hall, value: seats })),
    });
  });

  it('supports a derived ratio on one row while allowing a lookup to skip generation', async () => {
    const data = [{ occupied: 17, capacity: 20 }];
    reply('none');
    expect(await sdk.recommend({ query: '只告诉我已占用多少座位', data })).toBeNull();
    expect(generateText).toHaveBeenCalledOnce();
    reply('liquid');
    reply({
      type: 'liquid',
      data: { transform: [{ type: 'derive', op: 'ratio', fields: ['occupied', 'capacity'], as: 'rate' }] },
      encode: { y: 'rate' },
    });
    const chart = await sdk.recommend({ query: '显示场馆上座率', data });
    const prompt = vi.mocked(generateText).mock.calls[1][0].prompt;
    expect(prompt).toMatch(/现成值.*none/);
    expect(prompt).toMatch(/进度.*liquid.*一行/);
    expect(chart?.config).toEqual({ type: 'liquid', percent: 0.85 });
  });

  it('keeps independent estimates and their bounds together without implying a time series', async () => {
    const data = [
      { crop: 'rye', estimate: -1, lower: -3, upper: 0 },
      { crop: 'rice', estimate: 1, lower: -2, upper: 3 },
    ];
    reply('table');
    reply({ type: 'table' });
    const chart = await sdk.recommend({ query: '逐项核对不同作物的估计值及置信区间', data });
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
    expect(prompt).toMatch(/独立类别.*置信区间.*table/);
    expect(prompt).toMatch(/时间.*上下界.*line/);
    expect(chart?.config).toEqual({ type: 'table', data });
  });
});

describe('native hierarchy replay', () => {
  const tree = {
    name: 'private-root',
    children: [{ name: 'private-branch', children: [{ name: 'private-tip', description: 'unpublished' }] }],
  };
  const query = 'Show the existing hierarchy';

  it.each(['mindmap', 'organization-chart', 'indented-tree', 'fishbone-diagram'])(
    'binds an explicit native %s plan once',
    async (type) => {
      reply({ type });
      const result = await sdk.recommend({ query, data: [tree] });
      expect(result).toEqual({ chartType: type, config: { type, data: tree } });
      expect(generateText).toHaveBeenCalledOnce();
      const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
      expect(prompt).toContain('原生树');
      expect(prompt).not.toMatch(/private-|unpublished/);
    }
  );

  it.each(['mindmap', { type: 'mindmap', direction: 'LR' }, { type: 'mindmap', data: [{ name: 'invented' }] }])(
    'requires full generation for extra properties and plain advice %#',
    async (hint) => {
      reply(hint);
      reply({ type: 'mindmap', direction: 'RL' });
      const spec = await sdk.recommend({ query: 'Open the branches towards the left', data: [tree] });
      expect(generateText).toHaveBeenCalledTimes(2);
      expect(spec?.config).toEqual({ type: 'mindmap', direction: 'RL', data: tree });
      expect(vi.mocked(generateText).mock.calls[1][0].prompt).not.toMatch(/invented|private-|unpublished/);
    }
  );

  it.each([
    [tree, tree],
    [{ name: 'alone' }],
    [{ name: 'top', children: [{ name: 'kid', extra: 'private' }] }],
    [{ name: 'a', children: [null] }],
    [{ name: 'top', children: [{ title: 'new' }] }],
  ])('keeps the normal contract for non-native trees %#', async (...data) => {
    reply({ type: 'mindmap' });
    reply({ type: 'invalid' });
    await expect(sdk.recommend({ query, data })).rejects.toThrow();
    expect(vi.mocked(generateText).mock.calls[0][0].prompt).not.toContain('原生树');
    expect(generateText).toHaveBeenCalledTimes(2);
  });

  it('accepts empty leaf arrays but does not assume a single empty root requires a tree', async () => {
    const leaf = { name: 'leaf', children: [] };
    const root = { name: 'root', children: [leaf] };
    reply({ type: 'mindmap' });
    expect((await sdk.recommend({ query, data: [root] }))?.config).toEqual({ type: 'mindmap', data: root });
    expect(generateText).toHaveBeenCalledOnce();
    reply('none');
    await sdk.recommend({ query, data: [leaf] });
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).not.toContain('原生树');
  });

  it('falls back when a candidate fails the renderer contract', async () => {
    reply({ type: 'mindmap' });
    reply({ type: 'mindmap', encode: { name: 'description', children: 'children' } });
    const data = [{ name: '', description: 'top', children: [{ name: '', description: 'leaf' }] }];
    const result = await sdk.recommend({ query, data });
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(result?.config).toMatchObject({ data: { name: 'top', children: [{ name: 'leaf' }] } });
  });
});

describe('mapping evidence to roles', () => {
  it.each(['flow-diagram', 'network-graph'])(
    'preserves directed %s relationships, optional labels and their source rows',
    async (type) => {
      const data = [
        { to: 'S2', from: 'S1', rule: null },
        { to: 'S3', from: 'S2', rule: 'ready' },
        { to: 'S4', from: 'S2' },
      ];
      const before = structuredClone(data);
      reply(type);
      reply({ type, encode: { source: 'from', target: 'to', name: 'rule' } });
      const result = await sdk.recommend({ query: 'What leads to each destination?', data });
      expect(result?.config).toEqual({
        type,
        data: {
          nodes: ['S1', 'S2', 'S3', 'S4'].map((name) => ({ name })),
          edges: [
            { source: 'S1', target: 'S2' },
            { source: 'S2', target: 'S3', name: 'ready' },
            { source: 'S2', target: 'S4' },
          ],
        },
      });
      expect(data).toEqual(before);
      expect(vi.mocked(generateText).mock.calls[0][0].prompt).toMatch(/flow-diagram.*network-graph.*无数值权重/);
      const prompt = vi.mocked(generateText).mock.calls[1][0].prompt;
      expect(prompt).not.toMatch(/"type":"(aggregate|sortBy)"/);
      if (type === 'network-graph') expect(prompt).toMatch(/source.*依赖方.*target.*被依赖方.*入边/);
      else {
        expect(prompt).toMatch(/source.*起点.*target.*下一步/);
        expect(prompt).not.toContain('依赖方');
      }
    }
  );

  it.each([false, true])('respects explicit endpoint roles regardless of key order (reverse=%s)', async (reverse) => {
    const data = [
      { lens: 'L1', camera: 'C1' },
      { camera: 'C2', lens: 'L1' },
      { camera: 'C1', lens: 'L1' },
    ];
    const encode = reverse ? { source: 'lens', target: 'camera' } : { source: 'camera', target: 'lens' };
    reply('network-graph');
    reply({ type: 'network-graph', encode });
    const query = reverse
      ? 'Draw the reverse links from lenses to cameras'
      : 'Which lenses are used by multiple cameras?';
    const chart = await sdk.recommend({ query, data });
    expect(chart?.config).toMatchObject({
      data: {
        edges: data.map(({ camera, lens }) =>
          reverse ? { source: lens, target: camera } : { source: camera, target: lens }
        ),
      },
    });
    expect(generateText).toHaveBeenCalledTimes(2);
  });

  it('still rejects non-text labels and absent endpoints', async () => {
    for (const bad of [
      { from: 'Q', to: 'R', rule: 0 },
      { from: null, to: 'R', rule: null },
    ]) {
      reply('flow-diagram');
      reply({ type: 'flow-diagram', encode: { source: 'from', target: 'to', name: 'rule' } });
      await expect(sdk.recommend({ query: 'Display the transitions', data: [bad] })).rejects.toThrow();
    }
  });

  it('advertises literal keys for flat rows and paths for nested fields with the same spelling', async () => {
    for (const nested of [false, true]) {
      const field = nested ? ['mass', 'net'] : 'mass.net';
      const data = [
        { kind: 'A', ...(nested ? { mass: { net: 22 } } : { 'mass.net': 22 }) },
        { kind: 'B', ...(nested ? { mass: { net: 12 } } : { 'mass.net': 12 }) },
      ];
      reply('pie');
      reply({ type: 'pie', encode: { color: 'kind', y: field } });
      const result = await sdk.recommend({ query: 'Show shares of total mass', data });
      expect(result?.config).toEqual({
        type: 'pie',
        data: [
          { category: 'A', value: 22 },
          { category: 'B', value: 12 },
        ],
      });
      const prompt = String(vi.mocked(generateText).mock.calls.at(-1)![0].prompt);
      const schema = JSON.parse(prompt.split('\n').find((line) => line.startsWith('{'))!);
      const role = schema.properties.encode.properties.y;
      if (nested) expect(role.anyOf).toContainEqual(expect.objectContaining({ type: 'array' }));
      else expect(role).toEqual({ type: 'string', minLength: 1 });
      expect(prompt).toContain('原量');
    }
  });
});
