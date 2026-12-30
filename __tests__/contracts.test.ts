import { runInNewContext } from 'node:vm';

import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import { AVA, queryOutputSchema, sourceInputSchema } from '../src/index.browser';
import * as node from '../src';
import * as browser from '../src/index.browser';
import * as contracts from '../src/contracts';
import { sourceSchemas } from '../src/contracts/source';
import { startupSchema } from '../src/cli/session/protocol';
import { resultSchema as pythonResultSchema } from '../src/interpreter/python/util/schema';

import type { DataSourceConfig } from '../src/types';

const source = { type: 'json' as const, options: { data: [{ sales: 10 }] } };

describe('public source contracts', () => {
  it('validates explicit DingTalk options in the public contract and CLI worker', () => {
    const options: node.DingTalkSourceOptions = {
      baseId: 'base',
      sheetId: 'sheet',
      operatorId: 'operator',
      accessToken: 'test-only',
    };
    const source = { type: 'dingtalk-aitable', options };
    expect(node.sourceInputSchema.parse(source)).toEqual(source);
    expect(startupSchema.parse({ source, llm: { model: 'offline' } }).source).toEqual(source);
    for (const bad of [
      { accessToken: undefined },
      { operatorId: '' },
      { maxRetries: 6 },
      { pageSize: 101 },
      { endpoint: 'custom' },
      { method: 'POST' },
    ]) {
      const invalid = { ...source, options: { ...options, ...bad } };
      expect(sourceInputSchema.safeParse(invalid).success).toBe(false);
      expect(startupSchema.safeParse({ source: invalid, llm: { model: 'offline' } }).success).toBe(false);
    }
  });
  it.each([null, [], 1, 'row', new Date()])('rejects non-record JSON rows: %j', (row) => {
    expect(() => sourceInputSchema.parse({ type: 'json', options: { data: [row] } })).toThrow(z.ZodError);
  });

  it.each([
    { type: 'csv', options: { csv: 'value\n1', options: { header: 'true' } } },
    { type: 'csv-file', options: { path: 'sales.csv', options: { types: [1] } } },
    { type: 'json', options: { data: [], options: { records: true } } },
    { type: 'json-file', options: { path: 'sales.json', options: { format: 'csv' } } },
  ])('rejects malformed native reader options before loading: %j', (config) => {
    expect(() => sourceInputSchema.parse(config)).toThrow(z.ZodError);
    expect(() => startupSchema.parse({ source: config, llm: { model: 'unused' } })).toThrow(z.ZodError);
  });

  it('uses the same source contract in SDK and CLI without erasing the discriminant', async () => {
    const schema = z.toJSONSchema(sourceInputSchema, { io: 'input' });
    expect(schema.oneOf?.map((source) => source.properties?.type.const).sort()).toEqual(
      Object.keys(sourceSchemas).sort()
    );
    const json = schema.oneOf!.find((source) => source.properties?.type.const === 'json');
    expect(json?.properties?.options.properties?.data.items).toMatchObject({
      type: 'object',
      additionalProperties: {},
    });
    const parsed = sourceInputSchema.parse(source);
    if (parsed.type === 'json') expect(parsed.options.data).toEqual(source.options.data);
    expect(startupSchema.parse({ source, llm: { model: 'unused' } }).source).toEqual(parsed);
    const ava = new AVA({ llm: { model: 'unused' }, engine: { type: 'javascript' } });
    try {
      await ava.source(source);
      await expect(
        ava.source({ type: 'json', options: { data: null } } as unknown as DataSourceConfig)
      ).rejects.toThrow();
      await expect(
        ava.source({
          type: 'mysql',
          options: { host: 'db', database: 'sales', ssh: { host: 'bastion', user: 'reader' } },
        } as unknown as DataSourceConfig)
      ).rejects.toThrow(/hostKeyFingerprint/);
      await expect(
        ava.source({
          type: 'snowflake',
          options: { account: 'org-account', database: 42 },
        } as unknown as DataSourceConfig)
      ).rejects.toThrow();
      expect((await ava.query('const result = data;')).data).toEqual(source.options.data);
    } finally {
      await ava.dispose();
    }
  });
});

describe('public result contract', () => {
  it('preserves engine types, large integer strings and analysis metadata without coercion', () => {
    const result = {
      schema: [{ name: 'total', type: 'BIGINT' }],
      data: [{ total: '9007199254740993' }],
      rowCount: 1,
      query: 'Total?',
    };
    expect(queryOutputSchema.parse(result)).toEqual(result);
    expect(queryOutputSchema.parse({ schema: [], data: [1, null, [2]], rowCount: 3 }).data).toEqual([1, null, [2]]);
    expect(
      queryOutputSchema.parse({ schema: [], data: [], truncated: true, truncatedBy: 'maxResultBytes' })
    ).toMatchObject({ truncated: true });
  });

  it.each([
    { truncated: true },
    { truncatedBy: 'maxRows' },
    { rowCount: -1 },
    { rowCount: 1 },
    { truncated: true, truncatedBy: 'maxRows', rowCount: 0 },
  ])('rejects inconsistent result limits: %j', (limits) => {
    expect(() => queryOutputSchema.parse({ schema: [], data: [], ...limits })).toThrow();
    expect(() => pythonResultSchema.parse({ schema: [], data: [], ...limits })).toThrow();
  });
});

describe('source-to-chart contract flow', () => {
  it.each(['javascript', 'duckdb'])(
    'preserves prototype-like column names through %s and chart rendering',
    async (type) => {
      const data = JSON.parse('[{"__proto__":"A","constructor":"B","prototype":"C","value":10}]');
      const source = { type: 'json' as const, options: { data } };
      expect(sourceInputSchema.parse(source)).toEqual(source);
      expect(startupSchema.parse({ source, llm: { model: 'unused' } }).source).toEqual(source);
      const ava = new node.AVA({ llm: { model: 'unused' }, engine: { type } });
      try {
        await ava.source(source);
        const result = await ava.query(type === 'duckdb' ? 'SELECT * FROM data' : 'const result = data;');
        expect(Object.entries(result.data[0])).toEqual(Object.entries(data[0]));
        expect(Object.getPrototypeOf(result.data[0])).toBe(Object.prototype);
        const table = node.vizInputSchema.parse({ chartType: 'table', config: { data: result.data } });
        expect(table.config).toMatchObject({ data });
        const html = await ava.viz(table);
        expect(runInNewContext(`(${html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 }).data).toEqual(
          data
        );
        expect(Object.entries(data[0])).toEqual([
          ['__proto__', 'A'],
          ['constructor', 'B'],
          ['prototype', 'C'],
          ['value', 10],
        ]);
      } finally {
        await ava.dispose();
      }
    }
  );

  it('exports only API input/output schemas from Node and browser entry points', () => {
    const names = Object.keys(contracts)
      .filter((name) => /(Input|Output)Schema$/.test(name))
      .sort();
    expect(names).toHaveLength(21);
    expect(Object.keys(contracts).sort()).toEqual(names);
    for (const entry of [node, browser]) {
      expect(
        Object.keys(entry)
          .filter((name) => /Schemas?$/.test(name))
          .sort()
      ).toEqual(names);
    }
    for (const [name, schema] of Object.entries(contracts)) {
      if (name.endsWith('InputSchema') || name.endsWith('OutputSchema')) {
        expect(node).toHaveProperty(name, schema);
        expect(browser).toHaveProperty(name, schema);
      }
    }
    expect(contracts.schemaOutputSchema.parse({ models: [] })).toEqual({ models: [] });
    expect(contracts.profileOutputSchema.parse({ models: [] })).toEqual({ models: [] });
    expect(contracts.semanticOutputSchema.parse({ description: 'Sales' })).toEqual({ description: 'Sales' });
  });

  it('loads, queries and renders real SQL results through the public contracts', async () => {
    const ava = new node.AVA({ llm: { model: 'unused' } });
    const data = [
      { month: 'Jan', revenue: 10 },
      { month: 'Feb', revenue: 20 },
    ];
    const config = sourceInputSchema.parse({ type: 'json', options: { data } });
    try {
      await ava.source(config);
      const sql = 'SELECT month AS category, revenue AS value FROM data ORDER BY revenue';
      const result = queryOutputSchema.parse(await ava.query(sql));
      const before = JSON.stringify(result);
      const spec = node.vizInputSchema.parse({ chartType: 'column', config: { data: result.data } });
      const html = await ava.viz(spec);
      expect(runInNewContext(`(${html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 })).toEqual({
        type: 'column',
        data: [
          { category: 'Jan', value: 10 },
          { category: 'Feb', value: 20 },
        ],
      });
      expect(JSON.stringify(result)).toBe(before);
      expect(data).toEqual([
        { month: 'Jan', revenue: 10 },
        { month: 'Feb', revenue: 20 },
      ]);

      const partial = await ava.query(sql, { maxRows: 1 });
      expect(partial).toMatchObject({ truncated: true, truncatedBy: 'maxRows' });
      const partialSpec = node.vizInputSchema.parse({ chartType: 'column', config: { data: partial.data } });
      expect(partialSpec.config).toMatchObject({ data: [{ category: 'Jan', value: 10 }] });
      expect(partial.truncated).toBe(true);

      const strings = await ava.query('SELECT month AS category, CAST(revenue AS VARCHAR) AS value FROM data');
      expect(() => node.vizInputSchema.parse({ chartType: 'column', config: { data: strings.data } })).toThrow(
        z.ZodError
      );
    } finally {
      await ava.dispose();
    }
  });
});

describe('API input and output contracts', () => {
  it('describes serializable API arguments without transport-specific fields or limits', () => {
    expect(contracts.sourceInputSchema.parse(source)).toEqual(source);
    expect(contracts.schemaInputSchema.parse({})).toEqual({});
    expect(contracts.semanticInputSchema.parse({})).toEqual({});
    expect(contracts.profileInputSchema.parse({ metrics: ['row_count', { id: 'top_values', limit: 2 }] })).toEqual({
      metrics: ['row_count', { id: 'top_values', limit: 2 }],
    });
    // SDK execution budgets are normalized by the engines, independently of CLI caps.
    expect(contracts.queryInputSchema.parse({ dsl: 'SELECT 1', options: { maxRows: 20000.5 } })).toEqual({
      dsl: 'SELECT 1',
      options: { maxRows: 20000.5 },
    });
    expect(
      contracts.analyzeInputSchema.parse({
        query: 'Sales',
        config: {
          includeSummary: false,
          strategy: { type: 'loop', maxSteps: 0 },
        },
      })
    ).toEqual({ query: 'Sales', config: { includeSummary: false, strategy: { type: 'loop', maxSteps: 0 } } });
    expect(contracts.translateInputSchema.parse('Sales')).toBe('Sales');
    expect(contracts.suggestInputSchema.parse(3)).toBe(3);
    const analysis = { query: 'Sales', data: [], schema: [] };
    expect(contracts.recommendInputSchema.parse(analysis)).toEqual({ query: 'Sales', data: [] });
    expect(contracts.visualizeInputSchema).toBe(contracts.recommendInputSchema);
    expect(contracts.queryInputSchema.safeParse({ dsl: 'SELECT 1', dataset: 'session' }).success).toBe(false);
    expect(contracts.profileInputSchema.safeParse({ metrics: [{ limit: 2 }] }).success).toBe(false);
    expect(
      contracts.analyzeInputSchema.safeParse({ query: 'Sales', config: { strategy: { type: 'unknown' } } }).success
    ).toBe(false);
  });

  it('validates analysis metadata with the same bounded-result rules as query', () => {
    const output = { query: 'Sales', text: '', sql: 'SELECT 1', schema: [], data: [1], rowCount: 1 };
    expect(contracts.analyzeOutputSchema.parse(output)).toEqual(output);
    for (const invalid of [
      { ...output, rowCount: 2 },
      { ...output, truncated: true },
      { ...output, truncated: true, truncatedBy: 'maxRows' },
    ])
      expect(contracts.analyzeOutputSchema.safeParse(invalid).success).toBe(false);
    expect(
      contracts.analyzeOutputSchema.parse({ ...output, rowCount: undefined, truncated: true, truncatedBy: 'maxRows' })
    ).toMatchObject({ truncated: true });
  });

  it('preserves nullable chart results and requires HTML for visualizations', () => {
    const spec = { chartType: 'column', config: { data: [{ category: 'A', value: 1 }] } };
    const normalized = contracts.vizInputSchema.parse(spec);
    expect(normalized.config).toMatchObject({ type: 'column' });
    expect(contracts.recommendOutputSchema.parse(null)).toBeNull();
    expect(contracts.visualizeOutputSchema.parse(null)).toBeNull();
    expect(contracts.recommendOutputSchema.parse(spec)).toEqual(normalized);
    expect(contracts.visualizeOutputSchema.safeParse(spec).success).toBe(false);
    expect(contracts.visualizeOutputSchema.parse({ ...spec, html: '<html></html>' })).toEqual({
      ...normalized,
      html: '<html></html>',
    });
    expect(
      contracts.visualizeOutputSchema.parse({ chartType: 'summary', config: '# Sales', html: '<html></html>' })
    ).toMatchObject({ chartType: 'summary' });
    expect(
      contracts.visualizeOutputSchema.safeParse({
        chartType: 'dual-axes',
        config: {
          categories: ['A'],
          series: [{ type: 'line', data: [1, 2] }],
        },
        html: '',
      }).success
    ).toBe(false);
    expect(contracts.vizOutputSchema.parse('<html></html>')).toBe('<html></html>');
    expect(contracts.translateOutputSchema.parse('SELECT 1')).toBe('SELECT 1');
    expect(contracts.suggestOutputSchema.parse([{ query: 'Sales?', score: 1, reason: 'Trend' }])).toHaveLength(1);
    expect(contracts.suggestOutputSchema.safeParse([{ query: 'Sales?', score: 2, reason: 'Trend' }]).success).toBe(
      false
    );
  });

  it('exports JSON Schema in the corresponding input/output mode', () => {
    for (const [name, schema] of Object.entries(contracts)) {
      if (!name.endsWith('InputSchema') && !name.endsWith('OutputSchema')) continue;
      expect(z.toJSONSchema(schema, { io: name.endsWith('InputSchema') ? 'input' : 'output' })).toBeDefined();
    }
    const input = z.toJSONSchema(contracts.vizInputSchema, { io: 'input' });
    const output = z.toJSONSchema(contracts.recommendOutputSchema, { io: 'output' });
    const inputColumn = input.oneOf!.find((schema) => schema.properties?.chartType.const === 'column');
    const outputColumn = output.anyOf![0].oneOf!.find((schema) => schema.properties?.chartType.const === 'column');
    expect(inputColumn?.properties?.config.required).not.toContain('type');
    expect(outputColumn?.properties?.config.required).toContain('type');
  });

  it('validates gitlab source contract options strictly', () => {
    const valid = {
      type: 'gitlab',
      options: {
        project: 'gitlab-org/cli',
        baseUrl: 'https://gitlab.example.com',
        since: '2026-01-01',
        maxRecords: 500,
        timeoutMs: 30000,
      },
    };
    expect(sourceInputSchema.parse(valid)).toEqual(valid);
    expect(() => sourceInputSchema.parse({ type: 'gitlab', options: { project: '  ' } })).toThrow(z.ZodError);
    expect(() =>
      sourceInputSchema.parse({ type: 'gitlab', options: { project: 'gitlab-org/cli', extraField: true } })
    ).toThrow(z.ZodError);
  });

  it('validates huggingface source contract options strictly', () => {
    const valid = {
      type: 'huggingface',
      options: {
        author: 'inclusionAI',
        baseUrl: 'https://hf-mirror.com',
        maxRecords: 1000,
        timeoutMs: 30000,
      },
    };
    expect(sourceInputSchema.parse(valid)).toEqual(valid);
    expect(() => sourceInputSchema.parse({ type: 'huggingface', options: { author: '  ' } })).toThrow(z.ZodError);
    expect(() =>
      sourceInputSchema.parse({ type: 'huggingface', options: { author: 'inclusionAI', extraField: true } })
    ).toThrow(z.ZodError);
    expect(() =>
      sourceInputSchema.parse({ type: 'huggingface', options: { author: 'inclusionAI', maxRecords: 20001 } })
    ).toThrow(z.ZodError);
  });

  it('validates statuspage source contract options strictly', () => {
    const valid = {
      type: 'statuspage',
      options: {
        pageId: 'kctbh9vrtdwd',
        resources: ['incidents', 'components', 'scheduled_maintenances'],
        tablePrefix: 'gh_',
        maxIncidents: 50,
        maxMaintenances: 50,
        maxBytes: 16 * 1024 * 1024,
        timeoutMs: 15000,
        baseUrl: 'https://kctbh9vrtdwd.statuspage.io',
      },
    };
    expect(sourceInputSchema.parse(valid)).toEqual(valid);
    expect(startupSchema.parse({ source: valid, llm: { model: 'offline' } }).source).toEqual(valid);

    for (const badPageId of [
      '',
      'short',
      'a'.repeat(25),
      '.',
      '..',
      '%2e%2e1234',
      'kctbh9vr/tdwd',
      'kctbh9vr\\tdwd',
      'kctbh9vrtdwd\n',
      ' kctbh9vrtdwd',
      'kctbh9vrtdwd?x=1',
    ]) {
      expect(
        sourceInputSchema.safeParse({ type: 'statuspage', options: { pageId: badPageId } }).success,
        `expected pageId ${JSON.stringify(badPageId)} to fail`
      ).toBe(false);
    }

    for (const badOptions of [
      { pageId: 'kctbh9vrtdwd', extraField: true },
      { pageId: 'kctbh9vrtdwd', resources: [] },
      { pageId: 'kctbh9vrtdwd', resources: ['incidents', 'incidents'] },
      { pageId: 'kctbh9vrtdwd', resources: ['summary'] },
      { pageId: 'kctbh9vrtdwd', tablePrefix: '1bad' },
      { pageId: 'kctbh9vrtdwd', tablePrefix: 'BadPrefix' },
      { pageId: 'kctbh9vrtdwd', tablePrefix: 'gh;drop' },
      { pageId: 'kctbh9vrtdwd', maxIncidents: 0 },
      { pageId: 'kctbh9vrtdwd', maxIncidents: 101 },
      { pageId: 'kctbh9vrtdwd', maxMaintenances: 0 },
      { pageId: 'kctbh9vrtdwd', maxMaintenances: 101 },
      { pageId: 'kctbh9vrtdwd', maxBytes: 1023 },
      { pageId: 'kctbh9vrtdwd', timeoutMs: 999 },
      { pageId: 'kctbh9vrtdwd', timeoutMs: 110001 },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'http://kctbh9vrtdwd.statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://www.githubstatus.com' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://user:pass@kctbh9vrtdwd.statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://@kctbh9vrtdwd.statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://:@www.githubstatus.com' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd.statuspage.io:443' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://www.githubstatus.com:8443' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://otherpage1234.statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://127.0.0.1' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://169.254.169.254' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://0177.1' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://0x7f.1' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://127.1' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://0x7f000001' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://example.123' },
      { pageId: 'kctbh9vrtdwd', baseUrl: `https://${'a'.repeat(64)}.example.com` },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://[::1]' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://localhost' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://localhost.localdomain' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://metadata.google.internal' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd.statuspage.io///' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd.statuspage.io/api/%00/v2' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd.statuspage.io?token=abc' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd.statuspage.io/api/../v2' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd.statuspage.io/api/%2e%2e/v2' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd.statuspage.io.' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://.kctbh9vrtdwd.statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd..statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://-kctbh9vrtdwd.statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd%2estatuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://www.githubstatus%2ecom' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd\u3002statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd\uFF0Estatuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd\uFF61statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd.\uFF53tatuspage.io' },
    ]) {
      expect(
        sourceInputSchema.safeParse({ type: 'statuspage', options: badOptions }).success,
        `expected options ${JSON.stringify(badOptions)} to fail`
      ).toBe(false);
    }

    expect(
      sourceInputSchema.safeParse({
        type: 'statuspage',
        options: { pageId: 'kctbh9vrtdwd', baseUrl: 'https://KCTBH9VRTDWD.statuspage.io/api/v2/' },
      }).success
    ).toBe(true);
  });
});
