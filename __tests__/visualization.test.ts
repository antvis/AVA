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
const json = JSON.stringify({ type: 'column', encode: { category: 'city', value: 'revenue' } });
const ava = new AVA({ llm: { model: 'test' } });

beforeEach(() => vi.resetAllMocks());

function reply(text: string) {
  vi.mocked(generateText).mockResolvedValueOnce({ text } as never);
}

describe('chart recommendation', () => {
  it('generates a chart specification without rendering HTML', async () => {
    reply('column');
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
    reply(chartType);
    const encode = chartType === 'heatmap' ? { row: 'row', column: 'column', value: 'value' } : undefined;
    reply(JSON.stringify({ type: chartType, encode }));
    const data = Array.isArray(config.data) ? config.data : [config.data];
    const chart = await ava.visualize({ ...result, data });
    expect(chart).toMatchObject({ chartType, config: { ...config, type: chartType } });
    expect(chart?.html).toContain('https://cdn.jsdmirror.com/npm/@antv/gpt-vis@1.6.0/dist/umd/index.min.js');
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
    expect(contract.required).toContain('encode');
    expect(contract.properties).not.toHaveProperty('data');
    expect(contract.properties.encode.required).toEqual(expect.arrayContaining(['category', 'value']));
    expect(prompt).not.toContain('colorTextSecondary');
  });

  it.each(['none', 'invalid-chart', '建议使用柱形图'])('skips config generation for %s', async (chartType) => {
    reply(chartType);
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
      if (stage === 'generator') reply('column');
      vi.mocked(generateText).mockImplementationOnce(async () => {
        controller.abort(reason);
        return { text: stage === 'advisor' ? 'column' : json } as never;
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
    reply('summary');
    reply(JSON.stringify({ type: 'summary', encode: { text: 'report' } }));

    const visualization = await ava.visualize({ ...result, query, data: [{ report: summary }] });

    expect(visualization).toMatchObject({ chartType: 'summary', config: { type: 'summary', text: summary } });
    expect(vi.mocked(generateText).mock.calls[0][0].prompt).toContain('"summary"');
    expect(vi.mocked(generateText).mock.calls[1][0].prompt).toContain('"type":"string"');
    expect(
      runInNewContext(`(${visualization!.html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 })
    ).toEqual({ type: 'summary', text: summary });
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
