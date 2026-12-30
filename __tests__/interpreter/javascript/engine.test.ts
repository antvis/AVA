/**
 * Unit tests for src/interpreter/javascript/engine.ts
 */

import * as fs from 'fs';
import * as path from 'path';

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

  it('discovers columns introduced after the first row in both source and query results', async () => {
    engine = new JavaScriptEngine(getLLMConfig());
    const data = [
      { name: 'A', score: null },
      { score: 0, active: false },
      { name: 'C', score: 4 },
    ];
    await engine.load({ type: 'json', options: { data } });
    const columns = [
      { name: 'name', type: 'string' },
      { name: 'score', type: 'number' },
      { name: 'active', type: 'boolean' },
    ];
    const schema = await engine.schema();
    expect(schema.models[0].columns).toEqual(columns);
    const profile = await engine.profile(schema, { metrics: ['null_count'] });
    expect(profile.models[0].columns[2].metrics).toEqual({ null_count: 2 });
    const result = await engine.execute('const result = data;');
    expect(result.schema).toEqual(columns);
    expect(result.data).toEqual(data);
  });

  it('ignores whitespace-only cells when inferring types for profiling', async () => {
    engine = new JavaScriptEngine(getLLMConfig());
    const data = [
      { active: true, day: '2025-01-01', label: 'east', empty: ' ' },
      { active: '  ', day: '\t', label: ' ', empty: '\t' },
      { active: false, day: '2025-01-03', label: 'west', empty: '' },
    ];
    await engine.load({ type: 'json', options: { data } });

    const schema = await engine.schema();
    expect(schema.models[0].columns).toEqual([
      { name: 'active', type: 'boolean' },
      { name: 'day', type: 'date' },
      { name: 'label', type: 'string' },
      { name: 'empty', type: 'string' },
    ]);
    const profile = await engine.profile(schema, { metrics: ['null_count'] });
    expect(profile.models[0].columns.map((column) => column.metrics.null_count)).toEqual([1, 1, 0, 0]);
    expect(engine.getData()).toEqual(data);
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
      expect(empty.columns[1].metrics).toMatchObject({ min_length: null, max_length: null });
      const lengths = memoryProfile([{ s: '😀a' }, { s: 'e\u0301👩‍💻' }, { s: '\ud800z' }, { s: null }], local, {
        metrics: [{ id: 'max_length' }, { id: 'min_length' }],
      });
      expect(lengths.models[0].columns[1].metrics).toEqual({ min_length: 2, max_length: 5 });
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

    it('treats blank strings as missing in non-string columns while preserving them in string and unknown columns', () => {
      const local: Schema = {
        models: [
          {
            name: 'data',
            columns: [
              { name: 'n', type: 'number' },
              { name: 'flag', type: 'boolean' },
              { name: 'day', type: 'date' },
              { name: 'label', type: 'string' },
              { name: 'extra', type: 'unknown' },
              { name: 'allBlank', type: 'number' },
            ],
            tableReference: { table: 'data' },
          },
        ],
      };

      const rows = [
        { n: '', flag: '', day: '', label: '', extra: '', allBlank: '' },
        { n: '   ', flag: '  ', day: ' \t ', label: '  ', extra: { k: 1 }, allBlank: '   ' },
        { n: 0, flag: true, day: '2025-01-01', label: '  ', extra: '', allBlank: null },
        { n: '10', flag: 'true', day: '2025-01-03', label: '', extra: null, allBlank: undefined },
      ];
      const byName = Object.fromEntries(
        memoryProfile(rows, local, { metrics }).models[0].columns.map((column) => [column.name, column.metrics])
      );

      expect(byName.n).toEqual({
        null_count: 2,
        distinct_count: 2,
        duplicate_count: 0,
        min: 0,
        max: 10,
        sum: 10,
        median: 5,
        mean: 5,
        stddev: expect.closeTo(Math.sqrt(50), 10),
      });
      expect(byName.flag).toEqual({
        null_count: 2,
        distinct_count: 1,
        duplicate_count: 1,
        top_values: [{ value: true, count: 2 }],
      });
      expect(byName.day).toEqual({
        null_count: 2,
        distinct_count: 2,
        duplicate_count: 0,
        min: Date.UTC(2025, 0, 1),
        max: Date.UTC(2025, 0, 3),
      });
      expect(byName.label).toEqual({
        null_count: 0,
        distinct_count: 2,
        duplicate_count: 2,
        min_length: 0,
        max_length: 2,
        top_values: [
          { value: '', count: 2 },
          { value: '  ', count: 2 },
        ],
      });
      expect(byName.extra).toEqual({
        null_count: 1,
        duplicate_count: 1,
      });
      expect(byName.allBlank).toEqual({
        null_count: 4,
        distinct_count: 0,
        duplicate_count: 0,
        min: null,
        max: null,
        sum: null,
        median: null,
        mean: null,
        stddev: null,
      });

      const falsySchema: Schema = {
        models: [
          {
            name: 'data',
            columns: [
              { name: 'n', type: 'number' },
              { name: 'flag', type: 'boolean' },
            ],
            tableReference: { table: 'data' },
          },
        ],
      };
      const falsy = memoryProfile(
        [
          { n: '0', flag: false },
          { n: 0, flag: 'false' },
          { n: '', flag: '' },
        ],
        falsySchema,
        { metrics }
      ).models[0];
      expect(falsy.columns[0].metrics).toEqual({
        null_count: 1,
        distinct_count: 1,
        duplicate_count: 1,
        min: 0,
        max: 0,
        sum: 0,
        median: 0,
        mean: 0,
        stddev: 0,
      });
      expect(falsy.columns[1].metrics).toEqual({
        null_count: 1,
        distinct_count: 1,
        duplicate_count: 1,
        top_values: [{ value: false, count: 2 }],
      });
    });

    it('matches DuckDB profiling on empty cells in inline CSV and JSON datasets', async () => {
      const ava = new AVA({ llm: getLLMConfig(), engine: { type: 'javascript' } });
      try {
        const csv = fs.readFileSync(path.join(__dirname, '../../datasets/sales.csv'), 'utf8');
        await ava.source({ type: 'csv', options: { csv } });
        const csvProfile = await ava.profile({ metrics });
        const quantity = csvProfile.models[0].columns.find((column) => column.name === 'quantity');
        expect(quantity).toEqual({
          name: 'quantity',
          properties: { logicalType: 'numeric' },
          metrics: {
            null_count: 1,
            distinct_count: 15,
            duplicate_count: 224,
            min: 1,
            max: 15,
            sum: 1814,
            median: 7,
            mean: expect.closeTo(1814 / 239, 10),
            stddev: expect.closeTo(Math.sqrt((18380 - 1814 ** 2 / 239) / 238), 10),
          },
        });

        await ava.source({
          type: 'json',
          options: {
            data: [
              { amount: '', active: '', day: '' },
              { amount: 10, active: true, day: '2025-01-01' },
              { amount: 20, active: true, day: '2025-01-02' },
            ],
          },
        });
        const jsonColumns = Object.fromEntries(
          (await ava.profile({ metrics })).models[0].columns.map((column) => [column.name, column.metrics])
        );
        expect(jsonColumns.amount).toMatchObject({ null_count: 1, distinct_count: 2, min: 10, max: 20, mean: 15 });
        expect(jsonColumns.active).toEqual({
          null_count: 1,
          distinct_count: 1,
          duplicate_count: 1,
          top_values: [{ value: true, count: 2 }],
        });
        expect(jsonColumns.day).toEqual({
          null_count: 1,
          distinct_count: 2,
          duplicate_count: 0,
          min: Date.UTC(2025, 0, 1),
          max: Date.UTC(2025, 0, 2),
        });
      } finally {
        await ava.dispose();
      }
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
