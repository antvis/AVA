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
});
