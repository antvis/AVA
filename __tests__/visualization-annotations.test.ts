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
  const { config } = bindVisualization(rows, declarationSchema(type).parse({ type, ...options }));
  if (typeof config === 'string') throw new Error('Expected an object for annotation binding');
  return config;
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
  it('selects connected cells locally without changing the grid or highlighting isolated cells', () => {
    const rows = [
      { i: 0, j: 0, risk: 0.8 },
      { i: 1, j: 0, risk: 0.9 },
      { i: 2, j: 1, risk: 0.9 }, // diagonal to the component
      { i: 5, j: 3, risk: 0.9 }, // isolated
      { i: 2, j: 0, risk: null },
      { i: 1, j: 1, risk: 0.5 }, // exactly the threshold
    ];
    const encode = { x: 'i', y: 'j', color: 'risk' };
    const selection = { type: 'connected', threshold: 0.5 };
    const draw = (extra: object = {}, input = rows) =>
      bind('heatmap', input, { encode, annotations: [{ type: 'highlight', select: { ...selection, ...extra } }] });
    const original = draw();
    expect(original).toMatchObject({
      data: rows.map(({ i, j, risk }) => ({ column: String(i), row: String(j), value: risk })),
      annotations: [
        {
          type: 'highlight',
          data: [
            { column: '0', row: '0' },
            { column: '1', row: '0' },
          ],
        },
      ],
    });
    expect(draw({ neighbors: 8 }).annotations).toEqual([
      {
        type: 'highlight',
        data: [
          { column: '0', row: '0' },
          { column: '1', row: '0' },
          { column: '2', row: '1' },
        ],
      },
    ]);
    expect(draw({ inclusive: true, minSize: 4 }).annotations?.[0]).toMatchObject({
      type: 'highlight',
      data: expect.arrayContaining([
        { column: '1', row: '1' },
        { column: '2', row: '1' },
      ]),
    });
    expect(draw({ minSize: 5 }).annotations).toEqual([]);
    expect(() => draw({}, [...rows, rows[0]])).toThrow('unique grid cells');
    expect(() => draw({}, [{ ...rows[0], i: 0.5 }])).toThrow('integer grid coordinates');
  });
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

describe('local annotation selection', () => {
  const summaryRows = cases.find((c) => c.id === 'management-brief')!.data;
  const brief = { title: 'metric', fields: ['change_pct', 'before_pct', 'now_pct', 'next'] };
  const change = { from: 'before_pct', to: 'now_pct', unit: '%' };
  const highlight = { type: 'highlight', select: { field: 'next', op: 'present' } };

  it('binds a sparse summary row to the exact visible change, keeping all source facts and the action', () => {
    const config = bind('summary', summaryRows, { encode: { ...brief, change }, annotations: [highlight] });
    expect(config).toMatchObject({
      text: '## 请求量\n\nchange_pct = 9\n\n## 平均时延\n\nchange_pct = -4\n\n## 超时率\n\n超时率 1% → 3% · before_pct = 1 · now_pct = 3 · next = 排查长请求',
      annotations: [{ type: 'highlight', data: { text: '超时率 1% → 3%' } }],
    });
    expect(JSON.stringify(config)).not.toContain('"select"');
  });

  it('binds a full visible row by exact value when no change phrase is available', () => {
    expect(
      bind('summary', summaryRows, {
        encode: { ...brief, change },
        annotations: [{ type: 'highlight', select: { field: 'change_pct', op: 'eq', value: -4 } }],
      })
    ).toMatchObject({
      annotations: [{ type: 'highlight', data: { text: '平均时延\nchange_pct = -4' } }],
    });
  });

  it.each([0, false])('keeps %s present while ignoring absent, blank and null values', (next) => {
    const rows = [{ id: 'a' }, { id: 'b', next: null }, { id: 'c', next: '  ' }, { id: 'd', next, start: 0, end: -1 }];
    expect(
      bind('summary', rows, {
        encode: { title: 'id', fields: ['next'], change: { from: 'start', to: 'end' } },
        annotations: [highlight],
      })
    ).toMatchObject({
      annotations: [{ type: 'highlight', data: { text: 'd 0 → -1' } }],
    });
  });

  it('rejects unknown, missing or ambiguous summary targets and invalid change fields', () => {
    const run = (rows: Record<string, unknown>[]) =>
      bind('summary', rows, { encode: { title: 'id', fields: ['v'] }, annotations: [highlight] });
    expect(() => run([{ id: 'a', v: 1 }])).toThrow('annotations[0].select.field');
    expect(() => run([{ id: 'a', v: 1, next: null }])).toThrow('annotations[0].select');
    expect(() =>
      run([
        { id: 'a', v: 1, next: 1 },
        { id: 'b', v: 2, next: 2 },
      ])
    ).toThrow('annotations[0].select');
    expect(() =>
      run([
        { id: 'a', v: 1, next: 1 },
        { id: 'a', v: 1 },
      ])
    ).toThrow('annotations[0].data.text');
    expect(() => bind('summary', [{ next: 'a' }], { encode: { text: 'next' }, annotations: [highlight] })).toThrow(
      'encode.title'
    );
    expect(() => bind('summary', summaryRows, { encode: { ...brief, change: { ...change, to: 'missing' } } })).toThrow(
      'encode.change.to'
    );
    expect(() => bind('summary', summaryRows, { encode: { ...brief, change: { ...change, from: 'next' } } })).toThrow(
      'encode.change.from'
    );
    expect(() => bind('summary', summaryRows, { encode: { ...brief, change: { ...change, unit: '$' } } })).toThrow();
  });

  const limits = cases.find((c) => c.id === 'threshold-direction')!.data;
  const encode = { x: 'day', y: 'actual' };
  const threshold = { type: 'thresholdY', encode: { threshold: 'ceiling' } };
  const select = { field: 'actual', op: 'gt', otherField: 'ceiling', pick: 'first' };
  const point = { type: 'point', select };
  it('binds the actual threshold and the first strictly exceeding mark, skipping equality', () => {
    const config = bind('line', limits, { encode, annotations: [threshold, point] });
    expect(config.annotations).toEqual([
      { type: 'thresholdY', threshold: 2 },
      { type: 'point', data: { time: 'Wed', value: 3.1 } },
    ]);
    expect(
      bind('column', limits, { encode, annotations: [{ type: 'point', select: { ...select, op: 'gte' } }] })
    ).toMatchObject({ annotations: [{ type: 'point', data: { category: 'Tue', value: 2 } }] });
  });

  it('uses the final transformed row order and never fabricates a missing match', () => {
    const rows = [
      { day: 'b', actual: 1, ceiling: 0 },
      { day: 'a', actual: 3, ceiling: 0 },
    ];
    const data = { transform: [{ type: 'sort', field: 'day', order: 'asc' }] };
    const annotations = [
      threshold,
      point,
      { type: 'point', select: { ...select, pick: 'last' } },
      { type: 'point', select: { ...select, op: 'lt' } },
    ];
    expect(bind('line', rows, { encode, data, annotations }).annotations).toEqual([
      { type: 'thresholdY', threshold: 0 },
      { type: 'point', data: { time: 'a', value: 3 } },
      { type: 'point', data: { time: 'b', value: 1 } },
    ]);
    expect(() =>
      bind('line', rows, { encode, annotations: [{ type: 'point', select: { ...select, pick: undefined } }] })
    ).toThrow('annotations[0].select');
  });

  it('compares only observed pairs and keeps gaps in the source series and range', () => {
    const data = [
      { phase: 'a', reading: 9, low: null, high: null },
      { phase: 'b', reading: 0, low: -1, high: 0 },
      { phase: 'c', reading: 2, low: -1, high: 0 },
      { phase: 'd', reading: 3, low: -1, high: 1 },
      { phase: 'e', reading: 7, low: 0, high: null },
    ];
    const above = { ...point, select: { ...select, field: 'reading', otherField: 'high' } };
    const annotations = [
      { type: 'rangeOutside', encode: { lower: 'low', upper: 'high' } },
      above,
      { ...above, select: { ...above.select, pick: 'last' } },
      { ...above, select: { ...above.select, op: 'lt', otherField: 'low' } },
    ];
    const options = { encode: { x: 'phase', y: 'reading' }, annotations };
    expect(bind('line', data, options)).toEqual({
      type: 'line',
      data: data.map(({ phase, reading }) => ({ time: phase, value: reading })),
      annotations: [
        {
          type: 'rangeOutside',
          range: [
            ['b', -1, 0],
            ['c', -1, 0],
            ['d', -1, 1],
          ],
        },
        { type: 'point', data: { time: 'c', value: 2 } },
        { type: 'point', data: { time: 'd', value: 3 } },
      ],
    });
    expect(bind('line', data.slice(0, 1), options).annotations).toEqual([]);
  });

  it('keeps null distinct from zero on either side of a nested comparison', () => {
    const data = [
      { day: 'x', actual: 1, limits: { left: null, right: -1 } },
      { day: 'y', actual: 2, limits: { left: 0, right: 0 } },
      { day: 'z', actual: 3, limits: { left: 1, right: null } },
    ];
    const comparison = { field: ['limits', 'left'], op: 'gte', otherField: ['limits', 'right'] };
    const options = { encode, annotations: [{ type: 'point', select: comparison }] };
    expect(bind('line', data, options).annotations).toEqual([{ type: 'point', data: { time: 'y', value: 2 } }]);
    for (const limits of [
      { left: null },
      { left: null, right: '0' },
      { left: Infinity, right: null },
      { left: NaN, right: 1 },
    ]) {
      expect(() => bind('line', [{ day: 'x', actual: 1, limits }], options)).toThrow('annotations[0].select.');
    }
  });

  it('requires a finite constant threshold across all final rows and unambiguous declaration sources', () => {
    for (const ceiling of [3, null, '2', undefined]) {
      expect(() =>
        bind('line', [...limits, { day: 'Fri', actual: 2, ceiling }], { encode, annotations: [threshold] })
      ).toThrow('annotations[0].encode.threshold');
    }
    for (const annotation of [
      { ...threshold, threshold: 0 },
      { ...point, data: { time: 'Wed' } },
      { type: 'thresholdY' },
      { type: 'point' },
      { type: 'highlight', select: highlight.select },
    ]) {
      expect(() => bind('line', limits, { encode, annotations: [annotation] })).toThrow();
    }
    expect(() =>
      bind('summary', summaryRows, { encode: brief, annotations: [{ ...highlight, data: { text: '超时率' } }] })
    ).toThrow();
  });

  const delta = { type: 'point', select: { type: 'maxDelta', minRun: 2 } };
  it('anchors the largest sustained adjacent change candidate at the step, not the later peak', () => {
    const rows = cases.find((c) => c.id === 'latency-onset')!.data;
    expect(bind('line', rows, { encode: { x: 'date', y: 'p95_ms' }, annotations: [delta] }).annotations).toEqual([
      { type: 'point', data: { time: '12-04', value: 238 } },
    ]);
    expect(
      bind(
        'area',
        [
          { day: 0, actual: 10 },
          { day: 1, actual: 2 },
          { day: 2, actual: 1 },
        ],
        { encode, annotations: [delta] }
      ).annotations
    ).toEqual([{ type: 'point', data: { time: 1, value: 2 } }]);
  });

  it('does not resolve ties, flat data, transient jumps or steps with too few observations', () => {
    for (const values of [[1], [1, 1, 1], [0, 5, 6, 11, 12], [1, 9, 1, 2], [1, 2, 9]]) {
      const rows = values.map((actual, day) => ({ actual, day }));
      expect(bind('line', rows, { encode, annotations: [delta] }).annotations).toEqual([]);
    }
    const rows = [
      { day: 1, actual: 0, key: 'a' },
      { day: 3, actual: 5, key: 'b' },
      { day: 2, actual: 4, key: 'a' },
    ];
    expect(() => bind('line', rows, { encode, annotations: [delta] })).toThrow('monotone');
    expect(() => bind('line', rows, { encode: { ...encode, color: 'key' }, annotations: [delta] })).toThrow(
      'single unstacked series'
    );
    expect(() => bind('column', limits, { encode, annotations: [delta] })).toThrow();
  });
});

describe('heatmap dimensions', () => {
  it('maps each finite numeric axis to categorical labels while retaining zero and missing values', () => {
    const rows = [
      { x: 0, y: 3, v: null },
      { x: 1, y: 4.5, v: 0 },
    ];
    const encode = { x: 'x', y: 'y', color: 'v' };
    const annotations = [{ type: 'highlight', data: { row: '4.5', column: '1' } }];
    expect(bind('heatmap', rows, { encode, annotations })).toMatchObject({
      data: [
        { column: '0', row: '3', value: null },
        { column: '1', row: '4.5', value: 0 },
      ],
      annotations,
    });
    expect(rows[0]).toEqual({ x: 0, y: 3, v: null });
    for (const [key, axis] of [
      ['x', 'column'],
      ['y', 'row'],
    ]) {
      expect(() => bind('heatmap', [rows[0], { ...rows[1], [key]: '0' }], { encode })).toThrow('encode.' + axis);
    }
  });
});

describe('optional cell labels', () => {
  it.each(['heatmap', 'venn'] as const)(
    'projects finite numbers as text in %s without rewriting the measure',
    (type) => {
      const dimensions = type === 'heatmap' ? { x: 'a', y: 'b' } : { sets: 'a' };
      const encode = { ...dimensions, value: 'amount', label: 'note' };
      const rows = [0, 1.5, null, 'zero'].map((note, i) => ({ a: String(i), b: 'Y', amount: i, note }));
      const config = bind(type, rows, { encode });
      expect(config).toMatchObject({
        data: [{ value: 0, label: '0' }, { value: 1, label: '1.5' }, { value: 2 }, { value: 3, label: 'zero' }],
      });
      expect((config as { data: object[] }).data[2]).not.toHaveProperty('label');
      expect(rows.map((r) => r.note)).toEqual([0, 1.5, null, 'zero']);
      for (const note of [[], {}, false, Infinity]) {
        expect(() => bind(type, [{ ...rows[0], note }], { encode })).toThrow();
      }
    }
  );
});
