import { getAnnotationSupport } from '@antv/gpt-vis/dist/esm/annotation/registry';
import { describe, expect, it } from 'vitest';

import support from '../src/contracts/visualization-annotations.json';
import { declarationSchema } from '../src/contracts/visualization-declaration';
import { bindVisualization } from '../src/visualization/binding';
import { wrapConfigInHTML } from '../src/visualization/html';
import cases from '../evals/visualization/cases.json';

import { annotationExample } from './fixtures/visualization-annotations';

import type { ChartType } from '../src/types';

const charts = Object.keys(support) as ChartType[];

function bind(type: ChartType, rows: Record<string, unknown>[], options: object) {
  return bindVisualization(rows, declarationSchema(type).parse({ type, ...options })).config;
}

describe('registered GPT-Vis annotations', () => {
  const pairs = charts.flatMap((chart) => support[chart].map((type) => ({ chart, type })));
  it('includes every pair in the pinned 1.6.0 registry', () => {
    const actual = getAnnotationSupport();
    for (const chart of charts) {
      const registered = actual.filter(({ charts }) => charts.some((name) => name === chart)).map(({ type }) => type);
      expect(support[chart], chart).toEqual(registered);
    }
    expect(new Set(pairs.map(({ chart, type }) => chart + '/' + type)).size).toBe(181);
  });
  it.each(pairs)('binds and serializes $chart / $type', ({ chart, type }) => {
    const { data, plan } = annotationExample(chart, type);
    const before = structuredClone(data);
    const config = bind(chart, data, plan);
    expect(data).toEqual(before);
    expect(config).toMatchObject({ type: chart, annotations: [{ type }] });
    const html = wrapConfigInHTML(config);
    const replay = JSON.parse(JSON.parse(html.match(/const visConfig = JSON\.parse\((.+)\);/)![1]));
    expect(replay).toEqual(config);
    expect(replay.annotations[0]).not.toHaveProperty('encode');
  });
});

describe('derived annotation inputs', () => {
  it('checks every share before finding the Pareto cutoff, even if the prefix already reaches it', () => {
    const rows = cases.find((c) => c.id === 'cumulative-share')!.data;
    const sort = { type: 'sort', field: 'share', order: 'desc' };
    const pareto = { type: 'pareto', threshold: 0.8 };
    const options = { encode: { x: 'category', y: 'share' }, data: { transform: [sort] }, annotations: [pareto] };
    expect(bind('column', rows, options)).toMatchObject({ annotations: [pareto] });
    expect(() =>
      bind('column', rows, { ...options, data: { transform: [sort, { type: 'limit', count: 5 }] } })
    ).toThrow('annotations[0].type');
    expect(() => bind('column', rows, { ...options, annotations: [pareto, pareto] })).toThrow('annotations[1].type');
    expect(() => bind('column', rows, { ...options, group: true })).toThrow('annotations[0].type');
    expect(() => bind('column', rows, { ...options, data: undefined })).toThrow('descending');
    expect(() =>
      bind(
        'column',
        rows.map((r) => ({ ...r, category: 'A' })),
        options
      )
    ).toThrow('unique');
  });

  it('rejects negative contributions outside the selected subset', () => {
    const options = { encode: { x: 'id', y: 'v' }, annotations: [{ type: 'contribution', data: { category: 'A' } }] };
    expect(() =>
      bind(
        'column',
        [
          { id: 'A', v: 20 },
          { id: 'B', v: -10 },
        ],
        options
      )
    ).toThrow('annotations[0].data');
  });

  it('resolves nested fields in dynamic bands and quadrant dividers', () => {
    const rows = [{ day: 'Monday', v: 5, limits: { lo: 1, hi: 4 } }];
    const lower = ['limits', 'lo'];
    const upper = ['limits', 'hi'];
    expect(
      bind('line', rows, {
        encode: { x: 'day', y: 'v' },
        annotations: [{ type: 'rangeInside', encode: { lower, upper } }],
      })
    ).toMatchObject({
      annotations: [{ type: 'rangeInside', range: [['Monday', 1, 4]] }],
    });
    expect(
      bind('scatter', rows, {
        encode: { x: lower, y: 'v' },
        annotations: [{ type: 'quadrant', encode: { x: lower, y: upper } }],
      })
    ).toMatchObject({
      annotations: [{ type: 'quadrant', data: { x: 1, y: 4 } }],
    });
  });

  it('matches the visible T8 text instead of the hidden entity metadata', () => {
    const rows = [{ brief: '# **收入**\n本周[100](metric_value, origin=100)。' }];
    const run = (text: string) =>
      bind('summary', rows, { encode: { text: 'brief' }, annotations: [{ type: 'highlight', data: { text } }] });
    expect(() => run('本周100')).not.toThrow();
    expect(() => run('100')).not.toThrow();
    expect(() => run('origin=100')).toThrow('annotations[0].data.text');
    expect(() => run('**收入**')).toThrow('annotations[0].data.text');
  });

  it('rejects missing and repeated summary marks before serialization', () => {
    const options = { encode: { text: 'brief' }, annotations: [{ type: 'highlight', data: { text: '收入' } }] };
    for (const brief of ['本周负债增长10%。', '本周收入增长10%，上周收入增长4%。']) {
      expect(() => bind('summary', [{ brief }], options)).toThrow('annotations[0].data.text');
    }
  });
});

describe('axis and selector validation on transformed rows', () => {
  const rows = [
    { day: 'Mon', amount: 1 },
    { day: 'Tue', amount: 1 },
  ];
  const line = (mark: object) => bind('line', rows, { encode: { x: 'day', y: 'amount' }, annotations: [mark] });

  it.each([
    [{ type: 'point', data: { value: 1 } }, 'data'],
    [{ type: 'event', data: { time: 'Mon', group: 'A' } }, 'data.group'],
    [{ type: 'highlight', data: { time: 'Wed' } }, 'data'],
    [{ type: 'connector', data: [{ time: 'Tue' }, { time: 'Wed' }] }, 'data[1]'],
    [{ type: 'path', data: [{ time: 'Mon' }, { value: 1 }] }, 'data[1]'],
    [{ type: 'thresholdX', threshold: 'Wed' }, 'threshold'],
    [{ type: 'rangeX', range: ['Tue', 'Wed'] }, 'range[1]'],
    [{ type: 'range', data: { time: ['Mon', 'Wed'] } }, 'data.time[1]'],
    [{ type: 'maxX' }, 'type'],
    [{ type: 'mean', axis: 'x' }, 'axis'],
  ] as const)('rejects an unusable %j', (annotation, path) => {
    expect(() => line(annotation)).toThrow('annotations[0].' + path);
  });

  it('accepts a common event position and a multi-hit highlight', () => {
    expect(() => line({ type: 'event', axis: 'y', data: { value: 1 } })).not.toThrow();
    expect(() => line({ type: 'highlight', data: { value: 1 } })).not.toThrow();
  });

  it.each([
    { type: 'quantile', p: 1.01 },
    { type: 'quantile' },
    { type: 'rangeY', range: [4, 2] },
    { type: 'connector', data: [{ time: 'Mon' }] },
    { type: 'path', data: [{ time: 'Tue' }] },
    { type: 'range', data: {} },
    { type: 'rangeInside', range: [1, 4], encode: { lower: 'a', upper: 'b' } },
    { type: 'rangeOutside', range: [['Mon', 1, 4]] },
    { type: 'median', data: [{ time: 'Mon', value: 100 }] },
  ])('rejects a malformed declaration %j', (mark) => {
    expect(() => line(mark)).toThrow(/annotations/);
  });

  it('requires nonnegative centroid weights with at least one positive observation', () => {
    const run = (x: number, weight: string) =>
      bind('scatter', [{ x, y: 1 }], {
        encode: { x: 'x', y: 'y' },
        annotations: [{ type: 'centroid', weight }],
      });
    expect(() => run(-1, 'x')).toThrow('annotations[0].weight');
    expect(() => run(0, 'x')).toThrow('annotations[0].weight');
    expect(() => run(1, 'size')).toThrow('annotations[0].weight');
    expect(() => run(1, 'x')).not.toThrow();
  });
});
