import { describe, expect, it } from 'vitest';

import cases from '../evals/visualization/cases.json';
import { channelsFor, declarationSchema } from '../src/contracts/visualization-declaration';
import { AVA } from '../src/index.browser';
import { bindVisualization } from '../src/visualization/binding';

import { charts } from './fixtures/charts';
import { channels, encodeFixtures, encodeSample } from './fixtures/visualization-encode';

import type { ChartType } from '../src/types';
import type { Row } from '../src/visualization/transform';

const fixtures = encodeFixtures(charts);

function bind(type: ChartType, rows: Row[], options: Row) {
  return bindVisualization(rows, declarationSchema(type).parse({ type, ...options }));
}

describe('declaration to native chart replay', () => {
  const ava = new AVA({ llm: { model: 'unused' } });
  it.each(Object.keys(fixtures) as ChartType[])(
    'binds explicit %s channels and replays the exact native payload',
    async (type) => {
      expect(channelsFor(type)).toMatchObject(channels[type]);
      const { rows, plan } = encodeSample(type, fixtures);
      const before = structuredClone(rows);
      const spec = bind(type, rows, plan);
      expect(rows).toEqual(before);
      expect(spec).toEqual({ chartType: type, config: { ...fixtures[type], type } });
      const html = await ava.viz(spec);
      const serialized = html.match(/const visConfig = JSON\.parse\((.+)\);/)![1];
      expect(JSON.parse(JSON.parse(serialized))).toEqual(spec.config);
    }
  );

  it('maps field objects, nested paths, literal dots, and series after flattening', () => {
    const rows = [{ period: 'Jan', items: [{ sales: 3, channel: 'web' }], 'point.sales': 21 }];
    const plan = {
      data: { transform: [{ type: 'flatten', field: 'items', as: 'point' }] },
      encode: {
        x: { type: 'field', value: 'period' },
        y: { type: 'field', value: ['point', 'sales'] },
        series: ['point', 'channel'],
      },
    };
    expect(bind('line', rows, plan).config).toEqual({ type: 'line', data: [{ time: 'Jan', value: 3, group: 'web' }] });
    expect(bind('line', rows, { ...plan, encode: { ...plan.encode, y: 'point.sales' } }).config).toMatchObject({
      data: [{ value: 21 }],
    });
  });

  it('executes row transforms before mark layout and replays legacy aliases once', async () => {
    const rows = [
      { period: 'Jan', app: 4, web: 2 },
      { period: 'Feb', app: 5, web: 0 },
    ];
    const fold = { type: 'fold', fields: ['app', 'web'] };
    const current = bind('area', rows, {
      data: { transform: [{ ...fold, key: 'source', value: 'n' }] },
      encode: { x: 'period', y: 'n', color: 'source' },
      transform: [{ type: 'stackY' }],
    });
    const legacy = bind('area', rows, {
      transform: [{ ...fold, as: ['source', 'n'] }],
      encode: { time: 'period', value: 'n', group: 'source' },
      stack: true,
    });
    expect(current).toEqual(legacy);
    expect(current.config).toEqual({
      type: 'area',
      stack: true,
      data: [
        { time: 'Jan', value: 4, group: 'app' },
        { time: 'Jan', value: 2, group: 'web' },
        { time: 'Feb', value: 5, group: 'app' },
        { time: 'Feb', value: 0, group: 'web' },
      ],
    });
    expect(await ava.viz(current)).toEqual(await ava.viz(legacy));
    const grouped = bind('column', rows, {
      data: { transform: [{ ...fold, key: 'source', value: 'n' }] },
      encode: { x: 'period', y: 'n', color: 'source' },
      transform: [{ type: 'dodgeX' }],
    });
    expect(grouped.config).toMatchObject({
      group: true,
      data: [
        { category: 'Jan', group: 'app', value: 4 },
        { category: 'Jan', group: 'web', value: 2 },
        { category: 'Feb', group: 'app', value: 5 },
        { category: 'Feb', group: 'web', value: 0 },
      ],
    });
  });

  it('requires an explicitly mapped sparse role to resolve on at least one edge, child or total', () => {
    const data = [{ key: 'Root', kids: [{ key: 'Leaf', detail: 'Info' }] }];
    const encode = { name: 'key', children: 'kids', description: 'detail' };
    expect(bind('mindmap', data, { encode }).config).toMatchObject({
      data: { name: 'Root', children: [{ name: 'Leaf', description: 'Info' }] },
    });
    expect(() => bind('mindmap', data, { encode: { ...encode, children: 'kidz' } })).toThrow(/encode.children/);
    expect(() =>
      bind('flow-diagram', [{ a: 'A', b: 'B' }], {
        encode: { source: 'a', target: 'b', name: 'unknown' },
      })
    ).toThrow(/encode.name/);
    const rows = [
      { item: 'start', amount: 100 },
      { item: 'change', amount: 30 },
      { item: 'end', amount: 130, total: true },
    ];
    const waterfall = (isTotal: string) => bind('waterfall', rows, { encode: { x: 'item', y: 'amount', isTotal } });
    expect(() => waterfall('totla')).toThrow(/encode.isTotal/);
    expect(waterfall('total').config).toMatchObject({ data: [{ value: 100 }, { value: 30 }, { isTotal: true }] });
  });

  it('accepts the same field objects for primary and annotation channels', () => {
    const rows = [{ day: 'A', n: 12, band: { low: 3, high: 8 } }];
    const field = (value: string | string[]) => ({ type: 'field', value });
    const spec = bind('line', rows, {
      encode: { x: field('day'), y: field('n') },
      annotations: [
        { type: 'rangeOutside', encode: { lower: field(['band', 'low']), upper: field(['band', 'high']) } },
      ],
    });
    expect(spec.config).toMatchObject({ annotations: [{ type: 'rangeOutside', range: [['A', 3, 8]] }] });
  });

  it('rejects conflicting channels, non-field sources and invalid transform placement', () => {
    const rows = [{ period: 'Jan', sales: 5, source: 'web' }];
    const encode = { x: 'period', y: 'sales', color: 'source' };
    const stack = { type: 'stackY' };
    const slice = { type: 'slice', end: 1 };
    for (const extra of [{ category: 'period' }, { value: 'sales' }, { series: 'source' }, { group: 'source' }]) {
      expect(() => bind('column', rows, { encode: { ...encode, ...extra } })).toThrow(/Duplicate channel/);
    }
    for (const type of ['constant', 'transform', 'column']) {
      expect(() => bind('column', rows, { encode: { ...encode, y: { type, value: 'sales' } } })).toThrow(/encode/);
    }
    expect(() => bind('column', rows, { encode, data: { transform: [stack] } })).toThrow(/transform/);
    expect(() => bind('column', rows, { encode, data: { transform: [slice] }, transform: [slice] })).toThrow(
      /transform/
    );
    expect(() => bind('column', rows, { encode, transform: [stack, slice] })).toThrow(/transform/);
    expect(() => bind('column', rows, { encode, transform: [stack, { type: 'dodgeX' }] })).toThrow(/transform/);
    expect(() => bind('column', rows, { encode, stack: true, transform: [stack] })).toThrow(/transform/);
    expect(() => bind('line', rows, { encode, transform: [stack] })).toThrow(/transform/);
    expect(() => bind('area', rows, { encode: { x: 'period', y: 'sales' }, transform: [stack] })).toThrow(/transform/);
  });
});

describe('mapping on evaluation inputs', () => {
  function rows(id: string): Row[] {
    return cases.find((item) => item.id === id)!.data;
  }

  it('keeps conditional edges and all dependencies without duplicating nodes', () => {
    const pipeline = bind('flow-diagram', rows('pipeline-order'), {
      encode: { source: 'source', target: 'target', name: 'condition' },
    });
    expect(pipeline.config).toMatchObject({
      data: {
        edges: [
          { source: '入队', target: '校验' },
          { source: '校验', target: '计费', name: '成功' },
          { source: '校验', target: '人工复核', name: '失败' },
          { source: '计费', target: '生成账单' },
        ],
      },
    });

    const source = rows('shared-owners');
    const network = bind('network-graph', source, { encode: { source: 'service', target: 'table' } });
    if (network.chartType !== 'network-graph') throw new Error('Expected network-graph');
    const { nodes, edges } = network.config.data;
    expect(nodes).toHaveLength(9);
    expect(edges).toHaveLength(11);
    expect(edges).toEqual(source.map(({ service, table }) => ({ source: service, target: table })));
    expect(edges.filter((edge) => edge.target === 'orders')).toHaveLength(4);
    expect(edges.filter((edge) => edge.target === 'events')).toHaveLength(3);
  });

  it('updates the completion rate on a changed input and marks the waterfall total exactly once', () => {
    const plan = {
      data: { transform: [{ type: 'derive', op: 'ratio', fields: ['done', 'target'], as: 'rate' }] },
      encode: { y: 'rate' },
    };
    expect(bind('liquid', rows('single-progress'), plan).config).toEqual({ type: 'liquid', percent: 0.76 });
    expect(bind('liquid', [{ done: 0, target: 5000 }], plan).config).toMatchObject({ percent: 0 });
    const result = bind('waterfall', rows('revenue-bridge'), {
      data: { transform: [{ type: 'derive', op: 'eq', field: 'role', value: 'total', as: 'balance' }] },
      encode: { x: 'factor', y: 'value', isTotal: 'balance' },
    });
    if (result.chartType !== 'waterfall') throw new Error('Expected waterfall');
    const { data } = result.config;
    expect(data.filter((d) => d.isTotal)).toEqual([{ category: '期末', value: 1130, isTotal: true }]);
    expect(data.filter((d) => !d.isTotal).reduce((sum, d) => sum + d.value!, 0)).toBe(1130);
  });

  it('keeps late fields in the local brief and never invents missing entries', () => {
    const input = rows('management-brief');
    const result = bind('summary', input, {
      encode: { title: 'metric', fields: ['change_pct', 'before_pct', 'now_pct', 'next'] },
    });
    if (result.chartType !== 'summary' || typeof result.config === 'string') throw new Error('Expected summary');
    for (const text of ['请求量', '9', '平均时延', '-4', '超时率', '1', '3', '排查长请求']) {
      expect(result.config.text).toContain(text);
    }
    expect(result.config.text).not.toContain('undefined');
    expect(() => bind('summary', input, { encode: { title: 'metric', fields: ['missing'] } })).toThrow(/encode/);
  });
});
