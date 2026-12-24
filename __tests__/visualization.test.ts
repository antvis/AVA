import { runInNewContext } from 'node:vm';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';

import { dependencies } from '../package.json';
import { AVA } from '../src/ava';

vi.mock('ai', () => ({ generateText: vi.fn() }));
vi.mock('../src/util/model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/util/model')>()),
  languageModel: vi.fn(),
}));

const result = {
  query: 'Compare revenue by city as a chart',
  text: '',
  schema: [{ name: 'city' }, { name: 'revenue' }],
  data: [{ city: 'Hangzhou', revenue: 100 }],
};
const config = { type: 'column' as const, data: [{ category: 'Hangzhou', value: 100 }] };
const columnPlan = JSON.stringify({ chart: 'column', description: '按城市比较收入。' });
const json = JSON.stringify({ type: 'column', encode: { category: 'city', value: 'revenue' } });
const ava = new AVA({ llm: { model: 'test' } });

beforeEach(() => vi.resetAllMocks());

function reply(text: string) {
  vi.mocked(generateText).mockResolvedValueOnce({ text } as never);
}

describe('chart recommendation', () => {
  it('generates a chart specification without rendering HTML', async () => {
    reply(columnPlan);
    reply(`\`\`\`json\n${json}\n\`\`\``);
    expect(await ava['recommend'](result)).toEqual({ chartType: 'column', config });
    expect(generateText).toHaveBeenCalledTimes(2);
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
    expect(prompt).toContain(result.query);
    expect(prompt).toContain('# Data Model');
    expect(prompt).toContain('Rows: 1');
    expect(prompt).not.toContain('Hangzhou');
    expect(prompt).toContain('- city (string)');
    expect(prompt).toContain('- revenue (number)');
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).not.toContain('Hangzhou');
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).toContain('"category"');
  });

  it.each([
    [
      'heatmap',
      {
        data: [
          { row: 'East', column: 'Jan', value: 12 },
          { row: 'East', column: 'Feb', value: null },
        ],
      },
    ],
    ['network-graph', { data: { nodes: [{ name: 'A' }, { name: 'B' }], edges: [{ source: 'A', target: 'B' }] } }],
    ['organization-chart', { data: { name: 'Product', children: [{ name: 'Design' }] } }],
  ])('recommends and renders a native %s specification', async (chartType, config) => {
    reply(JSON.stringify({ chart: chartType, description: '保留原有的维度、层级和关联。' }));
    const encode = chartType === 'heatmap' ? { row: 'row', column: 'column', value: 'value' } : undefined;
    reply(JSON.stringify({ type: chartType, encode }));
    const data = Array.isArray(config.data) ? config.data : [config.data];
    const chart = await ava.visualize({ ...result, data });
    expect(chart).toMatchObject({ chartType, config: { ...config, type: chartType } });
    expect(chart?.html).toContain('https://cdn.jsdmirror.com/npm/@antv/gpt-vis@1.6.0/dist/umd/index.min.js');
    expect(generateText).toHaveBeenCalledTimes(2);
  });

  it('skips empty data without calling the model', async () => {
    expect(await ava['recommend']({ ...result, data: [] })).toBeNull();
    expect(generateText).not.toHaveBeenCalled();
  });

  it('distinguishes nested samples from the number of records without exposing raw values', async () => {
    reply('none');
    const data = [{ samples: [12345, 67890] }, { samples: [3210] }];
    await ava.recommend({ query: 'Compare distributions', data });
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
    expect(prompt).toContain('Rows: 2');
    expect(prompt).toContain('"samples": 2 arrays, 3 items (number)');
    expect(prompt).not.toContain('12345');
  });

  it('recognizes exact display names from the chart catalog', async () => {
    reply(JSON.stringify({ chart: '柱形图', description: '按城市比较收入。' }));
    reply(json);
    expect(await ava.recommend(result)).toEqual({ chartType: 'column', config });
  });

  it('summarizes repeated labels, sparse values and high cardinality without sending raw records', async () => {
    reply('none');
    const data = Array.from({ length: 101 }, (_, id) => ({
      id,
      group: id % 2 ? 'private' : 'internal',
      value: id === 0 ? null : 0,
    }));
    await ava.recommend({ query: 'Compare groups', data });
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
    expect(prompt).toContain('id (number) 100+ distinct');
    expect(prompt).toContain('group (string) 2 distinct, max length 8');
    expect(prompt).toContain('value (number) 1 distinct, 1 null');
    expect(prompt).not.toContain('internal');
  });

  it('retains built-in themes and required fields in the compact generation contract', async () => {
    reply(columnPlan);
    reply(json);
    await ava.recommend(result);
    const prompt = String(vi.mocked(generateText).mock.calls[1][0].prompt);
    const contract = JSON.parse(prompt.split('\n').find((line) => line.startsWith('{'))!);
    expect(contract.properties.theme.enum).toContain('default');
    expect(contract.required).toContain('encode');
    expect(Object.keys(contract.properties.data.properties)).toEqual(['transform']);
    expect(contract.properties.data.additionalProperties).toBe(false);
    const operations = contract.properties.data.properties.transform.items.properties.type.enum;
    expect(operations).toEqual(
      expect.arrayContaining(['derive', 'fold', 'sortBy', 'aggregate', 'flatten', 'slice', 'filter', 'overlap'])
    );
    expect(new Set(operations).size).toBe(operations.length);
    expect(operations).not.toContain('stackY');
    expect(operations).not.toContain('dodgeX');
    expect(contract.properties.encode.required).toEqual(expect.arrayContaining(['x', 'y']));
    expect(contract.properties.encode.properties).toHaveProperty('color');
    expect(prompt).toContain('stackY');
    expect(prompt).toContain('dodgeX');
    expect(prompt).not.toContain('colorTextSecondary');
  });

  it('distinguishes paths, dotted keys, absent fields and nulls in both prompts', async () => {
    reply(JSON.stringify({ chart: 'column', description: '按项目比较费用，核对出差的金额。' }));
    reply(JSON.stringify({ type: 'column', encode: { x: 'item', y: ['cost', 'value'] } }));
    const rows = [
      { item: '出差', cost: { value: 12 }, 'cost.value': 19, note: null },
      { item: '秘密费用', cost: { value: 8 }, 'cost.value': 29 },
    ];
    const spec = await ava.recommend({ query: '核对出差费', data: rows });
    expect(spec?.config).toMatchObject({
      data: [
        { category: '出差', value: 12 },
        { category: '秘密费用', value: 8 },
      ],
    });
    for (const [call] of vi.mocked(generateText).mock.calls) {
      expect(call.prompt).toContain('- cost.value (number)');
      expect(call.prompt).toContain('- ["cost.value"] (number)');
      expect(call.prompt).toContain('1 null, 1 missing');
      expect(call.prompt).toContain('exact query terms ["出差"]');
      expect(call.prompt).not.toContain('秘密费用');
    }
  });

  it('keeps original order for an explicit empty data transform and rejects supplied rows', async () => {
    const plan = { type: 'line', encode: { x: 'city', y: 'revenue' } };
    for (const data of [{ transform: [] }, { value: result.data, transform: [] }, result.data]) {
      reply(JSON.stringify({ chart: 'line', description: '按原始顺序展示各城市的收入。' }));
      reply(JSON.stringify({ ...plan, data }));
      if ('transform' in data && !('value' in data)) {
        expect((await ava.recommend(result))?.config).toEqual({
          type: 'line',
          data: [{ time: 'Hangzhou', value: 100 }],
        });
      } else await expect(ava.recommend(result)).rejects.toThrow(/data/);
    }
  });

  it('skips config generation for an explicit none', async () => {
    reply('none');
    expect(await ava['recommend'](result)).toBeNull();
    expect(generateText).toHaveBeenCalledOnce();
  });

  it.each(['advisor', 'generator'])(
    'stops after cancellation in the %s and emits one terminal event',
    async (stage) => {
      const controller = new AbortController();
      const reason = new Error('stop');
      const onEnd = vi.fn();
      ava.on('visualizeend', onEnd);
      if (stage === 'generator') reply(columnPlan);
      vi.mocked(generateText).mockImplementationOnce(async () => {
        controller.abort(reason);
        return { text: stage === 'advisor' ? columnPlan : json } as never;
      });
      await expect(ava.visualize(result, controller.signal)).rejects.toBe(reason);
      ava.off('visualizeend', onEnd);
      expect(onEnd).toHaveBeenCalledExactlyOnceWith({
        type: 'visualizeend',
        data: { error: { name: 'Error', message: 'stop' } },
      });
      expect(generateText).toHaveBeenCalledTimes(stage === 'advisor' ? 1 : 2);
      for (const [call] of vi.mocked(generateText).mock.calls) expect(call.abortSignal).toBe(controller.signal);
    }
  );

  it('propagates recommendation errors', async () => {
    vi.mocked(generateText).mockRejectedValueOnce(new Error('Model unavailable'));
    await expect(ava['recommend'](result)).rejects.toThrow('Model unavailable');
  });

  it('generates and renders a requested GPT-Vis summary through visualize', async () => {
    const query = 'Create a visual summary of revenue by city';
    const summary = '# Revenue\nHangzhou earned [100](metric_value, origin=100).';
    reply(JSON.stringify({ chart: 'summary', description: '直接展示现有的收入简报。' }));
    reply(JSON.stringify({ type: 'summary', encode: { text: 'report' } }));

    const visualization = await ava.visualize({ ...result, query, data: [{ report: summary }] });

    expect(visualization).toMatchObject({ chartType: 'summary', config: { type: 'summary', text: summary } });
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(
      runInNewContext(`(${visualization!.html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 })
    ).toEqual({ type: 'summary', text: summary });
  });

  it('renders the recommended specification through visualize', async () => {
    const onEvent = vi.fn();
    ava.on('visualizestart', onEvent);
    ava.on('visualizeend', onEvent);
    reply(columnPlan);
    reply(json);
    const visualization = await ava.visualize(result);
    ava.off('visualizestart', onEvent);
    ava.off('visualizeend', onEvent);
    expect(onEvent.mock.calls.map(([event]) => event)).toEqual([
      { type: 'visualizestart', data: { query: result.query } },
      { type: 'visualizeend', data: {} },
    ]);
    expect(visualization).toMatchObject({ chartType: 'column', config });
    expect(visualization?.html).toContain('<!DOCTYPE html>');
    expect(
      runInNewContext(`(${visualization!.html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 })
    ).toEqual(config);
    expect(generateText).toHaveBeenCalledTimes(2);
    expect(await ava.viz(visualization!)).toBe(visualization!.html);
    expect(await ava.viz({ ...visualization!, html: 'stale HTML' })).toBe(visualization!.html);
    expect(generateText).toHaveBeenCalledTimes(2);
  });

  it('adds late table columns only to the renderer copy and preserves null and zero', async () => {
    const rows = [{ id: 'A' }, { id: 'B', cost: 300 }, { id: 'C', cost: null }, { id: 'D', cost: 0 }];
    const html = await ava.viz({ chartType: 'table', config: { type: 'table', data: rows } });
    const render = vi.fn();
    const script = html.match(/<script>([\s\S]+?)<\/script>/)![1];
    runInNewContext(
      script,
      {
        GPTVis: {
          GPTVis: class {
            render = render;
          },
        },
      },
      { timeout: 1000 }
    );
    const [config] = render.mock.calls[0];
    expect(Object.keys(config.data[0])).toEqual(['id', 'cost']);
    expect(config.data[0].cost).toBeUndefined();
    expect(config.data.slice(1)).toEqual(rows.slice(1));
    expect(Object.keys(rows[0])).toEqual(['id']);
    expect(JSON.parse(JSON.stringify(config.data))).toStrictEqual(rows);
  });

  it('renders a supplied specification deterministically without calling the model', async () => {
    const spec = { chartType: 'column' as const, config };
    const html = await ava['viz'](spec);
    expect(html).toContain('<!DOCTYPE html>');
    expect(runInNewContext(`(${html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 })).toEqual(config);
    expect(html).toContain('gptVis.render(visConfig)');
    expect(dependencies).not.toHaveProperty('@antv/gpt-vis');
    expect(await ava['viz'](spec)).toBe(html);
    const title = '</script><script>throw new Error("injected")</script>\u2028\u2029';
    const escaped = await ava.viz({ chartType: 'column', config: { ...config, type: 'column', title } });
    expect(escaped).not.toContain('</script><script>');
    expect(runInNewContext(`(${escaped.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 }).title).toBe(
      title
    );
    expect(generateText).not.toHaveBeenCalled();
  });
});
describe('shape-aware declaration prompts', () => {
  function generationPrompt() {
    return String(vi.mocked(generateText).mock.calls.at(-1)![0].prompt);
  }

  it('keeps repeated raw observations and omits unrelated multi-field operations', async () => {
    reply(JSON.stringify({ chart: 'histogram', description: '展示每条原始观测的时长分布。' }));
    reply(JSON.stringify({ type: 'histogram', encode: { x: 'HH:mm' } }));
    const spec = await ava.recommend({
      query: 'Distribution of raw intervals',
      data: [{ 'HH:mm': 17 }, { 'HH:mm': 17 }],
    });
    expect(spec?.config).toEqual({ type: 'histogram', data: [17, 17] });
    expect(generationPrompt()).not.toMatch(/"op":"(ratio|dateDiff)"|"type":"(fold|flatten|overlap)"/);
  });

  it('supports composing relative time and rate without manufacturing missing combinations', async () => {
    const data = [
      { vintage: '2025-11', reading: '2026-01', scrap: 3, made: 7 },
      { vintage: '2025-12', reading: '2025-12', scrap: 0, made: 11 },
    ];
    reply(JSON.stringify({ chart: 'heatmap', description: '按生产月份和经过月数展示报废率。' }));
    reply(
      JSON.stringify({
        type: 'heatmap',
        data: {
          transform: [
            { type: 'derive', op: 'dateDiff', fields: ['reading', 'vintage'], as: 'age', unit: 'month' },
            { type: 'derive', op: 'ratio', fields: ['scrap', 'made'], as: 'fraction' },
          ],
        },
        encode: { x: 'age', y: 'vintage', color: 'fraction' },
      })
    );
    const spec = await ava.recommend({ query: 'Scrap rate by production month and elapsed months', data });
    expect(spec?.config).toEqual({
      type: 'heatmap',
      data: [
        { row: '2025-11', column: '2', value: 3 / 7 },
        { row: '2025-12', column: '0', value: 0 },
      ],
    });
    expect(generationPrompt()).toContain('"op":"dateDiff"');
    expect(generationPrompt()).toContain('"op":"ratio"');
    expect(generationPrompt()).not.toMatch(/2025-11|2026-01|"type":"overlap"/);
  });

  it('only reorders or highlights categories when the declaration calls for it', async () => {
    const data = [
      { route: 'North', cost: 5 },
      { route: 'South', cost: 8 },
    ];
    const axes = { type: 'bar', encode: { x: 'route', y: 'cost' } };
    reply(JSON.stringify({ chart: 'bar', description: '按原顺序比较各路线的费用。' }));
    reply(JSON.stringify(axes));
    const original = await ava.recommend({ data, query: 'Compare route costs in input order' });
    expect(original?.config).toEqual({
      type: 'bar',
      data: [
        { category: 'North', value: 5 },
        { category: 'South', value: 8 },
      ],
    });
    reply(JSON.stringify({ chart: 'bar', description: '按费用降序排列路线，突出最贵的路线。' }));
    reply(
      JSON.stringify({
        ...axes,
        data: { transform: [{ type: 'sortBy', fields: [['cost', false]] }] },
        annotations: [{ type: 'topN', n: 1 }],
      })
    );
    const ranked = await ava.recommend({ data, query: 'Rank routes by expense' });
    expect(ranked?.config).toEqual({
      type: 'bar',
      data: [
        { category: 'South', value: 8 },
        { category: 'North', value: 5 },
      ],
      annotations: [{ type: 'topN', n: 1 }],
    });
    expect(generationPrompt()).toContain('"type":"sortBy"');
    expect(generationPrompt()).toContain('"type":"topN"');
    expect(generationPrompt()).not.toMatch(/North|South/);
    expect(data[0].route).toBe('North');
  });

  it('distinguishes multiple records with bounds from a single computed progress value', async () => {
    const data = [
      { sku: 'private-name', lo: -0.6, hi: 0.2, fit: -0.2 },
      { sku: 'private-other', lo: 0, hi: 0.6, fit: 0.4 },
    ];
    reply(JSON.stringify({ chart: 'table', description: '逐条展示估计值和区间边界。' }));
    reply('{"type":"table"}');
    expect((await ava.recommend({ query: 'Verify estimates and limits', data }))?.config).toEqual({
      type: 'table',
      data,
    });
    expect(generationPrompt()).not.toMatch(/private-name|private-other|"type":"overlap"/);
    reply(JSON.stringify({ chart: 'liquid', description: '用当前装载量和总容量计算装载比例。' }));
    reply(
      JSON.stringify({
        type: 'liquid',
        data: { transform: [{ type: 'derive', op: 'ratio', fields: ['loaded', 'capacity'], as: 'fill' }] },
        encode: { y: 'fill' },
      })
    );
    const tank = await ava.recommend({ query: 'How full is this tank?', data: [{ loaded: 9, capacity: 12 }] });
    expect(tank?.config).toEqual({ type: 'liquid', percent: 0.75 });
    expect(generationPrompt()).toContain('"op":"ratio"');
    expect(generationPrompt()).not.toContain('"type":"sortBy"');
  });
});

describe('data operation hints', () => {
  it('allows an explicit subset before binning a single measure', async () => {
    reply(JSON.stringify({ chart: 'histogram', description: '只展示 north 的数值分布。' }));
    reply(
      JSON.stringify({
        type: 'histogram',
        encode: { x: 'n' },
        data: { transform: [{ type: 'filter', field: 'kind', op: 'eq', value: 'north' }] },
      })
    );
    const chart = await ava.recommend({
      query: 'Distribution for north only',
      data: [
        { kind: 'north', n: 3 },
        { kind: 'south', n: 6 },
      ],
    });
    expect(chart?.config).toEqual({ type: 'histogram', data: [3] });
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).toContain('filter(');
  });

  it('can use interval operations on flattened nested objects', async () => {
    reply(JSON.stringify({ chart: 'table', description: '按房间列出重叠的预订及重叠分钟数。' }));
    reply(
      JSON.stringify({
        type: 'table',
        data: {
          transform: [
            { type: 'flatten', field: 'items', as: 'item' },
            {
              type: 'overlap',
              groupBy: ['room'],
              label: ['item', 'title'],
              start: ['item', 'from'],
              end: ['item', 'to'],
            },
          ],
        },
      })
    );
    const chart = await ava.recommend({
      query: 'Find booking conflicts',
      data: [
        {
          room: 'R',
          items: [
            { title: 'Alpha', from: '13:30', to: '14:20' },
            { title: 'Beta', from: '13:45', to: '15:00' },
          ],
        },
      ],
    });
    expect(chart?.config).toMatchObject({ data: [{ room: 'R', minutes: 35 }] });
    const prompt = String(vi.mocked(generateText).mock.calls[1][0].prompt);
    expect(prompt).toContain('"type":"overlap"');
    expect(prompt).toContain('"op":"dateDiff"');
    expect(prompt).not.toMatch(/Alpha|13:45/);
  });
});
