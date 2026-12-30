import { describe, expect, it } from 'vitest';

import { declarationSchema } from '../src/contracts/visualization-declaration';
import { fieldRef, transform } from '../src/contracts/visualization-transform';
import { bindVisualization } from '../src/visualization/binding';
import { read, transformRows } from '../src/visualization/transform';

import type { Transform } from '../src/contracts/visualization-transform';

describe('G2-style row transforms', () => {
  it('folds with key/value defaults or aliases, preserving order and the original columns', () => {
    const row = { week: 1, app: 0, web: 8 };
    const fold = { type: 'fold' as const, fields: ['web', 'app'] };
    expect(transformRows([row], [transform.parse(fold)])).toEqual([
      { ...row, key: 'web', value: 8 },
      { ...row, key: 'app', value: 0 },
    ]);
    const mapped = transform.parse({ ...fold, key: 'channel', value: 'requests' });
    expect(transformRows([row], [mapped])).toEqual(transformRows([row], [{ ...fold, as: ['channel', 'requests'] }]));
    expect(transform.safeParse({ ...fold, key: 'k', as: ['k', 'v'] }).success).toBe(false);
    expect(() => transformRows([row], [{ ...fold, value: 'key' }])).toThrow('transform[0].value');
    expect(() => transformRows([row, { ...row, key: 0 }], [fold])).toThrow('transform[0].key');
    expect(() => transformRows([row], [{ ...fold, value: 'week' }])).toThrow('transform[0].value');
  });

  it('combines descending and ascending keys, retaining input order for ties, then slices by index', () => {
    const rows = [
      { metric: 2, city: 'B', id: 1 },
      { metric: 2, city: 'A', id: 2 },
      { metric: 2, city: 'A', id: 3 },
      { metric: 3, city: 'B', id: 4 },
      { metric: 1, city: 'A', id: 5 },
    ];
    const sort = transform.parse({ type: 'sortBy', fields: [['metric', false], 'city'] });
    expect(transformRows(rows, [sort]).map((d) => d.id)).toEqual([4, 2, 3, 1, 5]);
    expect(transformRows(rows, [sort, { type: 'slice', start: 1, end: 3 }])).toEqual([rows[1], rows[2]]);
    expect(transformRows(rows, [sort, { type: 'slice', start: -1 }])).toEqual([rows[4]]);
    expect(
      transformRows(rows, [
        { type: 'sortBy', fields: [['metric', true]] },
        { type: 'slice', end: 1 },
      ])
    ).toEqual([rows[4]]);
    expect(rows.map((d) => d.id)).toEqual([1, 2, 3, 4, 5]);
    expect(() => transformRows(rows, [sort, { type: 'slice', end: 0 }], 'data.transform')).toThrow('data.transform[1]');
    expect(() => transformRows([{ metric: 1 }], [sort])).toThrow('transform[0].fields[1]');
    expect(() => transformRows([rows[0], { metric: '3', city: 'A' }], [sort])).toThrow('transform[0].fields[0]');
  });

  it('distinguishes literal keys and explicit object paths, including after flatten', () => {
    const original = [{ store: 'A', items: [{ price: null }, { price: 0 }, { price: 5 }], 'item.price': 19 }];
    const flatten = transform.parse({ type: 'flatten', field: 'items', as: 'item' });
    const price = fieldRef.parse(['item', 'price']);
    const steps = [
      flatten,
      transform.parse({ type: 'filter', field: price, op: 'ne', value: null }),
      transform.parse({ type: 'sort', field: price, order: 'desc' }),
    ];
    const result = transformRows(original, steps);
    expect(result.map((row) => read(row, price, 'encode.y'))).toEqual([5, 0]);
    expect(result.map((row) => read(row, 'item.price', 'encode.y'))).toEqual([19, 19]);
    expect(
      transformRows(result, [{ type: 'aggregate', groupBy: ['store'], op: 'mean', field: price, as: 'v' }])
    ).toEqual([{ store: 'A', v: 2.5 }]);
    for (const item of [null, {}, Object.create({ price: 1 }), []]) {
      expect(() => read({ item, 'item.price': 19 }, price, 'encode.y')).toThrow('encode.y: missing field');
    }
    expect(() => read({ item: { price: 2 } }, 'item.price', 'encode.y')).toThrow('encode.y: missing field');
    expect(fieldRef.safeParse([]).success).toBe(false);
  });

  it('derives progress, a signed difference and a total flag from local fields without overwriting source data', () => {
    const data = [{ detail: { done: 3800 }, target: 5000, role: 'total' }];
    const steps = [
      { type: 'derive', op: 'ratio', fields: [['detail', 'done'], 'target'], as: 'rate' },
      { type: 'derive', op: 'difference', fields: [['detail', 'done'], 'target'], as: 'delta' },
      { type: 'derive', op: 'eq', field: 'role', value: 'total', as: 'isTotal' },
    ].map((step) => transform.parse(step));
    expect(transformRows(data, steps)).toEqual([{ ...data[0], rate: 0.76, delta: -1200, isTotal: true }]);
    expect(data[0]).not.toHaveProperty('rate');
    expect(() => transformRows([...data, { ...data[0], rate: 0 }], steps)).toThrow('transform[0].as');
    for (const target of [null, undefined, 0, '10', Infinity]) {
      expect(() => transformRows([{ ...data[0], target }], steps)).toThrow('transform[0].fields[1]');
    }
    expect(() => transformRows([{ ...data[0], role: 1 }], steps)).toThrow('transform[2].value');
    expect(() => transformRows([{ ...data[0], target: Number.MIN_VALUE }], steps)).toThrow('finite number');
  });

  it('keeps typed comparisons exact across numeric, string, null and boolean inputs', () => {
    const rows = [{ n: 0 }, { n: 1 }, { n: 2 }];
    for (const [op, expected] of [
      ['eq', [1]],
      ['ne', [0, 2]],
      ['gt', [2]],
      ['lt', [0]],
      ['gte', [1, 2]],
      ['lte', [0, 1]],
    ] as const) {
      const filter: Transform = { type: 'filter', field: 'n', op, value: 1 };
      expect(transformRows(rows, [filter]).map((row) => row.n)).toEqual(expected);
    }
    expect(
      transformRows([{ a: false }, { a: true }], [{ type: 'filter', field: 'a', op: 'eq', value: false }])
    ).toEqual([{ a: false }]);
    for (const a of [true, null, '2']) {
      expect(() => transformRows([{ a }], [{ type: 'filter', field: 'a', op: 'gt', value: 1 }])).toThrow(
        'transform[0].value'
      );
    }
  });

  it.each([
    { type: 'filter', field: 'n', op: 'eq', value: 1, callback: 'return true' },
    { type: 'sortBy', fields: [['n', 'descending']] },
    { type: 'sortBy', fields: [] },
    { type: 'slice', start: 0.5 },
    { type: 'derive', op: 'ratio', fields: ['done'], as: 'rate' },
    { type: 'derive', op: 'eq', field: 'role', value: [], as: 'isTotal' },
    { type: 'derive', op: 'eval', callback: 'x => x' },
    { type: 'map', callback: 'x => x' },
  ])('rejects malformed or executable transform options: %j', (step) => {
    expect(transform.safeParse(step).success).toBe(false);
  });
});

describe('literal column names in local rows and selectors', () => {
  const key = '__proto__';
  it('keeps own fields through expansion, derivation, aggregation and aliases', () => {
    const original = { [key]: 'A', n: 3, items: [2, 1] };
    const steps: Transform[] = [
      { type: 'fold', fields: ['n'] },
      { type: 'flatten', field: 'items', as: 'part' },
      { type: 'derive', op: 'difference', fields: ['value', 'part'], as: 'delta' },
      { type: 'aggregate', field: 'delta', groupBy: [key], op: 'sum', as: 'total' },
    ];
    const result = transformRows([original], steps);
    expect(result).toStrictEqual([{ [key]: 'A', total: 3 }]);
    const item = { label: 'sample' };
    for (const step of [
      { type: 'fold', fields: ['item'], value: key },
      { type: 'flatten', field: 'items', as: key },
      { type: 'derive', op: 'eq', field: 'id', value: 2, as: key },
      { type: 'aggregate', op: 'count', groupBy: [], as: key },
    ] satisfies Transform[]) {
      const [row] = transformRows([{ id: 2, item, items: [item] }], [step]);
      expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
      expect(Object.keys(row)).toContain(key);
      expect(read(row, key, 'encode.x')).toEqual(step.type === 'aggregate' ? 1 : step.type === 'derive' ? true : item);
      expect(row.label).toBeUndefined();
    }
  });

  it('keeps all selector keys and rejects non-scalar or unmatched literal fields', () => {
    const rows = [
      { id: 'same', [key]: 1 },
      { id: 'same', [key]: 2 },
    ];
    const bind = (value: unknown) => {
      const annotations = [{ type: 'highlight', data: { row: { id: 'same', [key]: value } } }];
      return bindVisualization(rows, declarationSchema('table').parse({ type: 'table', annotations }));
    };
    const spec = bind(1);
    expect(spec.config).toStrictEqual({
      type: 'table',
      data: rows,
      annotations: [{ type: 'highlight', data: { row: rows[0] } }],
    });
    expect(() => bind(3)).toThrow('selector matches no rows');
    expect(() => bind({ label: 'invalid' })).toThrow(/annotations/);
  });
});
