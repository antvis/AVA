/**
 * Unit tests for src/interpreter/javascript/engine.ts
 */

import { describe, it, expect, afterEach, vi } from 'vitest';

import { AVA } from '../../../src';
import { BUILTIN_METRICS, profileTables as memoryProfile } from '../../../src/interpreter/javascript/profile';
import { JavaScriptEngine } from '../../../src/interpreter/javascript/engine';
import { getLLMConfig } from '../../test-utils';

import type { Schema } from '../../../src/types';

describe('interpreter/javascript/engine', () => {
  it('requires a loaded source for schema discovery', async () => {
    const engine = new JavaScriptEngine(getLLMConfig());
    try {
      await expect(engine.schema()).rejects.toThrow('No data loaded');
    } finally {
      await engine.dispose();
    }
  });

  let engine: JavaScriptEngine | null = null;

  afterEach(async () => {
    await engine?.dispose();
    engine = null;
  });

  it('loads data and executes JavaScript with bounded results', async () => {
    engine = new JavaScriptEngine(getLLMConfig());
    await expect(engine.execute('const result = 1;')).rejects.toThrow('No data loaded');
    await engine.load({ type: 'json', options: { data: [{ value: 10 }, { value: 20 }] } });
    const schema = await engine.schema();
    expect(schema.models[0].columns).toEqual([{ name: 'value', type: 'number' }]);
    expect((await engine.execute('const result = stat.sum(data, "value");')).data).toEqual([{ value: 30 }]);
    await expect(engine.execute('const result = (')).rejects.toThrow('Failed to execute data code');
    const result = await engine.execute('const result = data;', { maxRows: 1 });
    expect(result.data).toEqual([{ value: 10 }]);
    expect(result.truncated).toBe(true);
  });

  it('isolates source data from query mutations, errors, and returned results', async () => {
    engine = new JavaScriptEngine(getLLMConfig());
    const data = [{ value: 2, nested: { tags: ['original'] } }];
    await engine.load({ type: 'json', options: { data } });
    const before = structuredClone(data);
    const mutation = 'data[0].nested.tags.push("changed"); data[0].value = 99;';
    const result = await engine.execute(`${mutation} const result = data;`);
    expect(result.data[0].value).toBe(99);
    expect(engine.getData()).toEqual(before);
    await expect(engine.execute(`${mutation} throw new Error("failed");`)).rejects.toThrow('failed');
    const rows = await engine.execute('const result = data;');
    expect(rows.data).toEqual(before);
    rows.data[0].value = 100;
    expect(engine.getData()).toEqual(before);
    expect(data).toEqual(before);
  });

  it('keeps named sources separate for schemas, profiles and cross-table queries', async () => {
    engine = new JavaScriptEngine(getLLMConfig());
    await engine.load([
      {
        type: 'json',
        name: '订单',
        options: {
          data: [
            { customer: 'A', amount: 12.5 },
            { customer: 'B', amount: 7 },
          ],
        },
      },
      { type: 'json', name: '客户', options: { data: [{ id: 'A', city: '上海' }] } },
    ]);
    const schema = await engine.schema();
    expect(schema.models.map(({ name, tableReference, columns }) => ({ name, tableReference, columns }))).toEqual([
      {
        name: '订单',
        tableReference: { table: '订单' },
        columns: [
          { name: 'customer', type: 'string' },
          { name: 'amount', type: 'number' },
        ],
      },
      {
        name: '客户',
        tableReference: { table: '客户' },
        columns: [
          { name: 'id', type: 'string' },
          { name: 'city', type: 'string' },
        ],
      },
    ]);
    const profile = await engine.profile(schema, { metrics: ['row_count', 'sum'] });
    expect(profile.models.map(({ name, metrics }) => ({ name, metrics }))).toEqual([
      { name: '订单', metrics: { row_count: 2 } },
      { name: '客户', metrics: { row_count: 1 } },
    ]);
    expect(profile.models[0].columns[1].metrics.sum).toBe(19.5);
    expect(
      (
        await engine.execute(
          "const result = tables['订单'].filter(row => tables['客户'].some(c => c.id === row.customer));"
        )
      ).data
    ).toEqual([{ customer: 'A', amount: 12.5 }]);
    expect((await engine.execute('const result = typeof data;')).data).toEqual([{ value: 'undefined' }]);
    expect(() => engine!.getData()).toThrow('multiple sources');
    await engine.execute("tables['订单'][0].amount = 999; const result = tables['订单'];");
    await expect(engine.execute("tables['客户'].pop(); throw new Error('failed');")).rejects.toThrow('failed');
    expect(
      (await engine.execute("const result = stat.sum(tables['订单'], 'amount') + tables['客户'].length;")).data
    ).toEqual([{ value: 20.5 }]);
    expect(engine.dialect.rules).toContain("tables['source name']");
  });

  it('normalizes names consistently and preserves the single-source data alias', async () => {
    engine = new JavaScriptEngine(getLLMConfig());
    const source = { type: 'json' as const, options: { data: [{ n: 2 }] } };
    await engine.load([{ ...source, name: ' Sales ' }, { ...source, name: 'sales' }, source]);
    expect((await engine.schema()).models.map(({ name }) => name)).toEqual(['Sales', 'data1', 'data2']);
    await engine.load({ ...source, name: '__proto__' });
    expect((await engine.schema()).models[0].name).toBe('data');
    expect((await engine.execute("const result = data === tables['__proto__'] && data[0].n === 2;")).data).toEqual([
      { value: true },
    ]);
    expect(engine.getData()).toEqual([{ n: 2 }]);
  });

  it('exposes a named single source under its legacy schema name as well', async () => {
    engine = new JavaScriptEngine(getLLMConfig());
    await engine.load({ type: 'json', name: 'Sales', options: { data: [{ amount: 12 }] } });
    const model = (await engine.schema()).models[0].name;
    expect(model).toBe('data');
    expect((await engine.execute(`const result = tables[${JSON.stringify(model)}];`)).data).toEqual([{ amount: 12 }]);
    expect((await engine.execute('const result = data === tables.data && data === tables.Sales;')).data).toEqual([
      { value: true },
    ]);
  });

  it('clears all loaded sources on empty, invalid or partially failed replacement loads', async () => {
    engine = new JavaScriptEngine(getLLMConfig());
    const source = { type: 'json' as const, options: { data: [{ n: 2 }] } };
    for (const invalid of [
      [],
      [source, { type: 'csv-file' as const, options: { path: 'unused' } }],
      [source, { type: 'json' as const, options: { data: [null] } }],
    ]) {
      await engine.load(source);
      await expect(engine.load(invalid)).rejects.toThrow();
      expect(engine.getData()).toBeNull();
      await expect(engine.schema()).rejects.toThrow('No data loaded');
      await expect(engine.execute('const result = 1;')).rejects.toThrow('No data loaded');
    }
  });

  describe('profile', () => {
    const metrics = BUILTIN_METRICS.map(({ id }) => ({ id }));

    it('computes a complete profile through AVA without changing schema or rows', async () => {
      const ava = new AVA({ llm: getLLMConfig(), engine: { type: 'javascript' } });
      const data = [
        { n: 1, category: 'B', flag: true, day: '2024-01-01' },
        { n: 3, category: 'A', flag: false, day: '2024-01-03' },
        { n: 3, category: 'A', flag: false, day: null },
        { n: null, category: null, flag: null, day: null },
      ];
      try {
        await ava.source({ type: 'json', options: { data } });
        const loaded = await ava.schema();
        const before = structuredClone({ loaded, data });
        const result = await ava.profile({ metrics });
        expect(result).toEqual({
          models: [
            {
              name: 'data',
              metrics: { row_count: 4 },
              columns: [
                {
                  name: 'n',
                  properties: { logicalType: 'numeric' },
                  metrics: {
                    null_count: 1,
                    distinct_count: 2,
                    duplicate_count: 1,
                    min: 1,
                    max: 3,
                    sum: 7,
                    median: 3,
                    mean: expect.closeTo(7 / 3, 10),
                    stddev: expect.closeTo(Math.sqrt(4 / 3), 10),
                  },
                },
                {
                  name: 'category',
                  properties: { logicalType: 'string' },
                  metrics: {
                    null_count: 1,
                    distinct_count: 2,
                    duplicate_count: 1,
                    min_length: 1,
                    max_length: 1,
                    top_values: [
                      { value: 'A', count: 2 },
                      { value: 'B', count: 1 },
                    ],
                  },
                },
                {
                  name: 'flag',
                  properties: { logicalType: 'boolean' },
                  metrics: {
                    null_count: 1,
                    distinct_count: 2,
                    duplicate_count: 1,
                    top_values: [
                      { value: false, count: 2 },
                      { value: true, count: 1 },
                    ],
                  },
                },
                {
                  name: 'day',
                  properties: { logicalType: 'date' },
                  metrics: {
                    null_count: 2,
                    distinct_count: 2,
                    duplicate_count: 0,
                    min: Date.UTC(2024, 0, 1),
                    max: Date.UTC(2024, 0, 3),
                  },
                },
              ],
            },
          ],
        });
        expect({ loaded, data }).toEqual(before);
        expect((await ava.profile()).models[0].columns[0].metrics).not.toHaveProperty('sum');
        expect(
          (await ava.profile({ metrics: [] })).models[0].columns.every((field) => !Object.keys(field.metrics).length)
        ).toBe(true);
        expect(
          (await ava.profile({ metrics: [{ id: 'top_values', limit: 0 }] })).models[0].columns[1].metrics.top_values
        ).toEqual([]);
        expect(
          (await ava.profile({ metrics: [{ id: 'top_values', maxDistinctRatio: 0 }] })).models[0].columns[1].metrics
        ).toEqual({});
      } finally {
        await ava.dispose();
      }
    });

    it('handles empty, non-finite, singleton and Unicode values', () => {
      const local: Schema = {
        models: [
          {
            name: 'data',
            columns: [
              { name: 'n', type: 'number' },
              { name: 's', type: 'string' },
            ],
            tableReference: { table: 'data' },
          },
        ],
      };
      const empty = memoryProfile([], local, { metrics }).models[0];
      expect(empty.metrics.row_count).toBe(0);
      expect(empty.columns[0].metrics).toMatchObject({
        null_count: 0,
        distinct_count: 0,
        sum: null,
        median: null,
        stddev: null,
      });
      expect(empty.columns[1].metrics.top_values).toEqual([]);
      const result = memoryProfile(
        [
          { n: Infinity, s: '😀' },
          { n: NaN, s: '😀' },
          { n: 2, s: null },
        ],
        local,
        { metrics }
      ).models[0];
      expect(result.columns[0].metrics).toMatchObject({ null_count: 0, min: 2, max: 2, mean: 2, stddev: null });
      expect(result.columns[1].metrics).toMatchObject({ min_length: 1, max_length: 1 });
      expect(memoryProfile([{ s: 2 }, { s: '2' }], local, { metrics }).models[0].columns[1].metrics.top_values).toEqual(
        [{ value: '2', count: 2 }]
      );
      expect(memoryProfile([{ n: 2 }, { n: 4 }], local, { metrics }).models[0].columns[0].metrics.median).toBe(3);
    });

    it('builds only the intermediates requested by metrics and reuses them within a field', () => {
      const local: Schema = {
        models: [{ name: 'data', columns: [{ name: 'n', type: 'number' }], tableReference: { table: 'data' } }],
      };
      let reads = 0;
      const data = [1, 3].map((n) => ({
        get n() {
          reads += 1;
          return n;
        },
      }));
      const set = vi.spyOn(Map.prototype, 'set');
      try {
        const result = memoryProfile(data, local, { metrics: ['min', 'max', 'mean'].map((id) => ({ id })) });
        expect(result.models[0].columns[0].metrics).toEqual({ min: 1, max: 3, mean: 2 });
        expect(reads).toBe(2);
        expect(set).not.toHaveBeenCalled();
        const counts = memoryProfile(data, local, {
          metrics: ['distinct_count', 'duplicate_count'].map((id) => ({ id })),
        });
        expect(counts.models[0].columns[0].metrics).toEqual({ distinct_count: 2, duplicate_count: 0 });
        expect(reads).toBe(4);
        expect(set).toHaveBeenCalledTimes(2);
      } finally {
        set.mockRestore();
      }

      const circular: Record<string, unknown> = {};
      circular.self = circular;
      local.models[0].columns[0].type = 'unknown';
      expect(
        memoryProfile([{ n: circular }, { n: null }], local, { metrics: [{ id: 'null_count' }] }).models[0].columns[0]
          .metrics
      ).toEqual({ null_count: 1 });
    });

    it('rejects unloaded/disposed/failed loads and invalid options', async () => {
      engine = new JavaScriptEngine(getLLMConfig());
      const config = { type: 'json' as const, options: { data: [] } };
      await expect(engine.profile({ models: [] })).rejects.toThrow('No data loaded');
      await engine.load(config);
      for (const limit of [NaN, -1]) {
        await expect(engine.profile(await engine.schema(), { metrics: [{ id: 'top_values', limit }] })).rejects.toThrow(
          'top_values.limit'
        );
      }
      await expect(engine.profile(await engine.schema(), { metrics: ['missing'] })).rejects.toThrow('Unknown metric');
      await expect(engine.profile(await engine.schema(), { metrics: [{ id: 'row_count', limit: 2 }] })).rejects.toThrow(
        'Unknown option'
      );
      await engine.dispose();
      await expect(engine.profile({ models: [] })).rejects.toThrow('No data loaded');
      await engine.load(config);
      await expect(engine.load({ type: 'csv-file', options: { path: 'unused' } })).rejects.toThrow('only supports');
      await expect(engine.profile({ models: [] })).rejects.toThrow('No data loaded');
    });
  });
});
