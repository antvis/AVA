import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';

import { AVA } from '../src/ava';
import { adviseChart } from '../src/visualization/advisor';
import { GPTVisAgent } from '../src/visualization/gpt-vis-agent';
import { describeData, summarizeData } from '../src/visualization/summary';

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
const summary = summarizeData(input.data, input.query);
const plan = { chart: '折线图', description: '按原始顺序展示各阶段 phase 的数量 volume。' };
const declaration = { type: 'line', encode: { x: 'phase', y: 'volume' } };
function reply(value: unknown) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  vi.mocked(generateText).mockResolvedValueOnce({ text } as never);
}

beforeEach(() => vi.resetAllMocks());

describe('visualization plans and GPT-Vis generation', () => {
  it('returns a natural-language plan without generating a spec', async () => {
    reply(plan);
    expect(await adviseChart(input.query, summary, { model: 'test' })).toEqual(plan);
    expect(generateText).toHaveBeenCalledOnce();
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
    expect(prompt).toContain(input.query);
    expect(prompt).toContain('volume');
    expect(prompt).not.toMatch(/GPT-Vis|encode|transform|annotations|private-/i);
  });

  it('leaves support for a proposed chart to the selected renderer', async () => {
    const proposal = { chart: '弦图', description: '按来源和去向展示双向流量。' };
    reply(proposal);
    expect(await adviseChart(input.query, summary, { model: 'test' })).toEqual(proposal);
    const agent = new GPTVisAgent({ model: 'test' });
    await expect(agent.generate({ plan: proposal, summary, data: input.data })).rejects.toThrow(/Unsupported chart/);
    expect(generateText).toHaveBeenCalledOnce();
  });

  it('generates a spec independently from a plan and the local data', async () => {
    const agent = new GPTVisAgent({ model: 'test' });
    reply(declaration);
    const spec = await agent.generate({ plan, summary, data: input.data });
    expect(generateText).toHaveBeenCalledOnce();
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
    expect(prompt).toContain(plan.description);
    expect(prompt).toContain('phase (string)');
    expect(prompt).not.toContain('private-');
    expect(spec).toEqual({
      chartType: 'line',
      config: { type: 'line', data: input.data.map(({ phase, volume }) => ({ time: phase, value: volume })) },
    });
  });

  it('keeps planning separate even for an explicitly named simple chart', async () => {
    reply(plan);
    reply(declaration);
    const chart = await sdk.visualize(input);
    expect(generateText).toHaveBeenCalledTimes(2);
    const prompt = vi.mocked(generateText).mock.calls[1][0].prompt;
    expect(prompt).toContain(plan.description);
    expect(prompt).not.toContain(input.query);
    expect(chart?.chartType).toBe('line');
    expect(await sdk.viz(chart!)).toBe(chart!.html);
  });

  it.each(['line', '{"chart":', { ...plan, description: '  ' }, { ...plan, encode: declaration.encode }])(
    'rejects malformed plans before declaration generation (%#)',
    async (invalid) => {
      reply(invalid);
      await expect(sdk.recommend(input)).rejects.toThrow();
      expect(generateText).toHaveBeenCalledOnce();
    }
  );

  it('keeps malformed model output out of parser errors', async () => {
    reply('private content outside JSON');
    await expect(sdk.visualize(input)).rejects.toThrow(new SyntaxError('Expected a JSON visualization response'));
  });

  it('does not request a spec for an empty input or an explicit none', async () => {
    expect(await sdk.recommend({ ...input, data: [] })).toBeNull();
    expect(generateText).not.toHaveBeenCalled();
    reply('none');
    expect(await sdk.recommend(input)).toBeNull();
    expect(generateText).toHaveBeenCalledOnce();
  });
});

describe('structural context for chart selection', () => {
  it('recognizes a coordinate grid with additional measures without exposing values', () => {
    const grid = [
      { a: 0, b: 0, metric: 81, label: 'private-a' },
      { a: 1, b: 0, metric: 72, label: 'private-b' },
      { a: 0, b: 1, metric: 65, label: 'private-c' },
      { a: 1, b: 1, metric: 54, label: 'private-d' },
    ];
    const summary = describeData(grid);
    expect(summary).toContain('Pair ["a","b"]: 4 distinct pairs, full grid');
    expect(summary).not.toMatch(/private-|81|72/);
    expect(describeData([...grid.slice(1), grid[1]])).not.toContain('full grid');
    expect(describeData(grid.map((r, i) => ({ ...r, ambiguous: i % 2 })))).not.toContain('full grid');
  });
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
    reply({ chart: 'bar', description: '比较各批次的产量，标出产量最高的批次。' });
    reply({ type: 'bar', encode: { x: 'batch', y: 'yield' }, annotations: [{ type: 'topN', n: 1 }] });
    const chart = await sdk.recommend({ query: 'Which batch yielded more? No quota was set.', data });
    expect(chart?.config).toEqual({
      type: 'bar',
      data: data.map((r) => ({ category: r.batch, value: r.yield })),
      annotations: [{ type: 'topN', n: 1 }],
    });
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

  it('supports a derived ratio on one row while allowing a lookup to skip generation', async () => {
    const data = [{ occupied: 17, capacity: 20 }];
    reply('none');
    expect(await sdk.recommend({ query: '只告诉我已占用多少座位', data })).toBeNull();
    expect(generateText).toHaveBeenCalledOnce();
    reply({ chart: 'liquid', description: '用已占座位数除以容量展示上座率。' });
    reply({
      type: 'liquid',
      data: { transform: [{ type: 'derive', op: 'ratio', fields: ['occupied', 'capacity'], as: 'rate' }] },
      encode: { y: 'rate' },
    });
    const chart = await sdk.recommend({ query: '显示场馆上座率', data });
    expect(chart?.config).toEqual({ type: 'liquid', percent: 0.85 });
  });
});

describe('native hierarchy replay', () => {
  it('passes a native tree through planning and generation without revealing its contents', async () => {
    const tree = {
      name: 'private-root',
      children: [{ name: 'private-branch', children: [{ name: 'private-tip', description: 'unpublished' }] }],
    };
    reply({ chart: 'mindmap', description: '原样展示现有的父子层级。' });
    reply({ type: 'mindmap' });
    const result = await sdk.recommend({ query: 'Show the existing hierarchy', data: [tree] });
    expect(result).toEqual({ chartType: 'mindmap', config: { type: 'mindmap', data: tree } });
    expect(generateText).toHaveBeenCalledTimes(2);
    for (const [call] of vi.mocked(generateText).mock.calls) {
      expect(call.prompt).not.toMatch(/private-|unpublished/);
    }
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
      reply({ chart: type, description: '从起点连到终点，保留已知的条件标签。' });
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
    }
  );

  it.each([false, true])('respects explicit endpoint roles regardless of key order (reverse=%s)', async (reverse) => {
    const data = [
      { lens: 'L1', camera: 'C1' },
      { camera: 'C2', lens: 'L1' },
      { camera: 'C1', lens: 'L1' },
    ];
    const encode = reverse ? { source: 'lens', target: 'camera' } : { source: 'camera', target: 'lens' };
    reply({ chart: 'network-graph', description: reverse ? '从镜头连到相机。' : '从相机连到镜头。' });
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
      reply({ chart: 'flow-diagram', description: '按条件展示每条流程的起点和终点。' });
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
      reply({ chart: 'pie', description: '展示各类别的净重占比。' });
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
    }
  });
});
