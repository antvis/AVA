import { runInNewContext } from 'node:vm';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';

import { dependencies } from '../package.json';
import { AVA } from '../src/ava';

import { charts } from './fixtures/charts';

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
const config = { type: 'column', data: [{ category: 'Hangzhou', value: 100 }] };
const json = JSON.stringify(config);
const ava = new AVA({ llm: { model: 'test' } });

beforeEach(() => vi.resetAllMocks());

function reply(text: string) {
  vi.mocked(generateText).mockResolvedValueOnce({ text } as never);
}

describe('chart recommendation', () => {
  it('generates a chart specification without rendering HTML', async () => {
    reply('column');
    reply(`\`\`\`json\n${JSON.stringify({ data: config.data })}\n\`\`\``);
    expect(await ava['recommend'](result)).toEqual({ chartType: 'column', config });
    expect(generateText).toHaveBeenCalledTimes(2);
    const prompt = vi.mocked(generateText).mock.calls[0][0].prompt;
    expect(prompt).toContain(result.query);
    expect(prompt).toContain('# Data Model');
    expect(prompt).toContain('Rows: 1');
    expect(prompt).not.toContain('Hangzhou');
    expect(prompt).toContain('- city (string)');
    expect(prompt).toContain('- revenue (number)');
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).toContain('Hangzhou');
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
    reply(chartType);
    reply(JSON.stringify(config));
    const chart = await ava.visualize(result);
    expect(chart).toMatchObject({ chartType, config: { ...config, type: chartType } });
    expect(chart?.html).toContain('https://cdn.jsdmirror.com/npm/@antv/gpt-vis@1.6.2/dist/umd/index.min.js');
    expect(vi.mocked(generateText).mock.calls[0][0].prompt).toContain(`"${chartType}"`);
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).toContain('"required"');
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
    reply('柱形图');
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
    reply('column');
    reply(json);
    await ava.recommend(result);
    const prompt = String(vi.mocked(generateText).mock.calls[1][0].prompt);
    const contract = JSON.parse(prompt.split('\n').find((line) => line.startsWith('{'))!);
    expect(contract.properties.theme.enum).toContain('default');
    expect(contract.required).toContain('data');
    expect(contract.properties.data.items.required).toEqual(expect.arrayContaining(['category', 'value']));
    expect(prompt).not.toContain('colorTextSecondary');
  });

  it.each(['concat', 'facet'] as const)('exposes row contracts by child type for %s', async (type) => {
    reply(type);
    reply(JSON.stringify(charts[type]));
    const chart = await ava.visualize(result);
    expect(chart?.config).toEqual({ type, ...charts[type] });

    const prompt = String(vi.mocked(generateText).mock.calls[1][0].prompt);
    const schema = JSON.parse(prompt.split('\n').find((line) => line.startsWith('{'))!);
    const panel = type === 'concat' ? schema.properties.charts.items : schema;
    const fields: Record<string, string[]> = {};
    for (const { properties } of panel.oneOf) {
      const child = type === 'concat' ? properties : properties.chart.properties;
      const row = properties.data.items;
      fields[child.type.const] = row.required;
      if (child.type.const === 'scatter') {
        expect(row.properties).toMatchObject({ x: { type: 'number' }, y: { type: 'number' } });
      }
    }
    expect(fields).toEqual({
      bar: ['category', 'value'],
      column: ['category', 'value'],
      line: ['time', 'value'],
      area: ['time', 'value'],
      scatter: ['x', 'y'],
      ...(type === 'concat' ? { pie: ['category', 'value'] } : {}),
    });
    expect(prompt).toContain(type === 'concat' ? '"shareScales":["value"]' : '"includeOverall":true');
  });

  it.each(['none', 'invalid-chart', '建议使用柱形图'])('skips config generation for %s', async (chartType) => {
    reply(chartType);
    expect(await ava['recommend'](result)).toBeNull();
    expect(generateText).toHaveBeenCalledOnce();
  });

  it('propagates recommendation errors', async () => {
    vi.mocked(generateText).mockRejectedValueOnce(new Error('Model unavailable'));
    await expect(ava['recommend'](result)).rejects.toThrow('Model unavailable');
  });

  it('generates and renders a requested GPT-Vis summary through visualize', async () => {
    const query = 'Create a visual summary of revenue by city';
    const summary = '# Revenue\nHangzhou earned [100](metric_value, origin=100).';
    reply('summary');
    reply(JSON.stringify(summary));

    const visualization = await ava.visualize({ ...result, query });

    expect(visualization).toMatchObject({ chartType: 'summary', config: summary });
    expect(vi.mocked(generateText).mock.calls[0][0].prompt).toContain('"summary"');
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).toContain('"type":"string"');
    expect(
      runInNewContext(`(${visualization!.html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 })
    ).toBe(summary);
  });

  it('renders the recommended specification through visualize', async () => {
    const onEvent = vi.fn();
    ava.on('visualizestart', onEvent);
    ava.on('visualizeend', onEvent);
    reply('column');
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
