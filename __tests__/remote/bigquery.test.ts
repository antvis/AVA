import { BigQuery } from '@google-cloud/bigquery';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { AVA } from '../../src';
import { BigQueryEngine } from '../../src/remote/bigquery';
import { validateReadOnlyBigQuery } from '../../src/query/bigquery';
import { BigQueryConnector } from '../../src/remote/bigquery/connector';
import { profileTables as bigQueryProfile } from '../../src/remote/bigquery/profile';

import type { Schema } from '../../src/types';

const source = {
  type: 'bigquery' as const,
  options: { projectId: 'demo-project', dataset: 'sales' },
};

type Field = { name: string; type: string };

function resultPage(rows: Record<string, unknown>[], fields: Field[], pageToken?: string, totalRows = rows.length) {
  return [
    rows,
    pageToken ? { pageToken } : null,
    {
      jobComplete: true,
      schema: { fields },
      totalRows: String(totalRows),
      ...(pageToken ? { pageToken } : {}),
    },
  ];
}

function jobWithPages(pages: unknown[]) {
  const getQueryResults = vi.fn();
  for (const page of pages) getQueryResults.mockResolvedValueOnce(page);
  return {
    getQueryResults,
    getMetadata: vi.fn(async () => [{ statistics: { query: {} } }]),
    cancel: vi.fn(async () => ({ status: { state: 'DONE' } })),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('validateReadOnlyBigQuery', () => {
  it.each([
    'SELECT * FROM orders',
    'WITH x AS (SELECT 1 AS a) SELECT * FROM x',
    'SELECT * FROM orders; -- trailing comment',
    "SELECT * FROM orders WHERE note = 'INSERT INTO x'",
    'SELECT `orders`.`order_id` FROM orders',
  ])('accepts %s', (sql) => {
    expect(() => validateReadOnlyBigQuery(sql)).not.toThrow();
  });

  it.each([
    'DELETE FROM orders',
    'UPDATE orders SET region = 1',
    'INSERT INTO orders VALUES (1)',
    'DROP TABLE orders',
    'CREATE TABLE t (id int)',
    'EXPORT DATA OPTIONS(uri="") AS SELECT 1',
    'CALL my_dataset.my_procedure()',
    'SELECT 1; DROP TABLE orders',
    'SELECT * FROM (SELECT 1) x; DELETE FROM t',
    'TRUNCATE TABLE orders',
  ])('rejects %s', (sql) => {
    expect(() => validateReadOnlyBigQuery(sql)).toThrow();
  });
});

describe('BigQueryEngine', () => {
  it('rejects an unloaded engine and incompatible sources', async () => {
    const engine = new BigQueryEngine({ model: 'offline' });
    onTestFinished(() => engine.dispose());
    await expect(engine.schema()).rejects.toThrow('No data loaded');
    await expect(engine.execute('SELECT 1')).rejects.toThrow('No data loaded');
    await expect(engine.load({ type: 'csv-file', options: { path: 'unused' } })).rejects.toThrow(
      "only supports 'bigquery'"
    );
    await expect(engine.load([])).rejects.toThrow('exactly one data source');
    await expect(engine.load([source, source])).rejects.toThrow('exactly one data source');
    await expect(engine.schema()).rejects.toThrow('No data loaded');
  });
});

describe('BigQueryEngine profile', () => {
  const schema: Schema = {
    models: [
      {
        name: 'orders',
        tableReference: { catalog: 'sales', table: 'orders' },
        columns: [
          { name: 'units', type: 'INT64', notNull: true },
          { name: 'region', type: 'STRING', notNull: false },
        ],
      },
    ],
  };

  it('computes numeric metrics from a single aggregate query', async () => {
    const run = vi
      .fn<(sql: string) => Promise<Record<string, unknown>[]>>()
      .mockResolvedValue([{ m0: '6', m1: '12.5' }]);
    const result = await bigQueryProfile(run, schema, { metrics: [{ id: 'row_count' }, { id: 'mean' }] });
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.models[0].metrics.row_count).toBe(6);
    expect(result.models[0].columns[0].metrics.mean).toBe(12.5);
    const query = run.mock.calls[0][0];
    expect(query).toContain('AVG(CAST(`units` AS FLOAT64))');
    expect(query).not.toContain('CREATE');
  });

  it('propagates query failures', async () => {
    await expect(
      bigQueryProfile(
        async () => {
          throw new Error('profile query failed');
        },
        schema,
        { metrics: [{ id: 'row_count' }] }
      )
    ).rejects.toThrow('profile query failed');
  });

  it('rejects malformed top-values and throws on unknown metrics', async () => {
    const bad = vi.fn<any>().mockResolvedValue([{ m0: 'not-json' }]);
    await expect(bigQueryProfile(bad, schema, { metrics: [{ id: 'top_values' }] })).rejects.toThrow(
      'Invalid BigQuery top_values'
    );

    const run = vi.fn<any>().mockResolvedValue([{}]);
    await expect(bigQueryProfile(run, schema, { metrics: [{ id: 'missing' }] })).rejects.toThrow('Unknown metric');
    expect(run).not.toHaveBeenCalled();
  });

  it('generates duplicate-scale metrics only for columns whose type supports them', async () => {
    const jsonSchema: Schema = {
      models: [
        {
          name: 'orders',
          tableReference: { catalog: 'demo-project', schema: 'sales', table: 'orders' },
          columns: [
            { name: 'payload', type: 'JSON', notNull: false },
            { name: 'region', type: 'STRING', notNull: false },
          ],
        },
      ],
    };
    // m0: table row_count; m1/m2: region duplicate/distinct counts. The JSON
    // column has no pending metrics, so nothing is requested for it.
    const run = vi
      .fn<(sql: string) => Promise<Record<string, unknown>[]>>()
      .mockResolvedValue([{ m0: '6', m1: '0', m2: '3' }]);
    const result = await bigQueryProfile(run, jsonSchema, {
      metrics: [{ id: 'row_count' }, { id: 'duplicate_count' }, { id: 'distinct_count' }],
    });
    const payload = result.models[0].columns.find((column) => column.name === 'payload')!;
    expect(payload.metrics).toEqual({});
    const region = result.models[0].columns.find((column) => column.name === 'region')!;
    expect(region.metrics.duplicate_count).toBe(0);
    expect(region.metrics.distinct_count).toBe(3);
    expect(run).toHaveBeenCalledTimes(1);
    const query = run.mock.calls[0][0];
    expect(query).not.toContain('`payload`');
    expect(query).toContain('`region`');
  });
});

describe('BigQuery connector', () => {
  /** Stub the SDK request/response surface, including manual result pages. */
  function stubClient(options: {
    dryRunBytes?: string;
    rows?: Record<string, unknown>[];
    responseSchema?: { fields?: Field[] };
    pages?: unknown[];
  }) {
    const { dryRunBytes = '0', rows = [], responseSchema, pages } = options;
    const defaultPage = [
      rows,
      null,
      { jobComplete: true, totalRows: String(rows.length), ...(responseSchema ? { schema: responseSchema } : {}) },
    ];
    const job = jobWithPages(pages ?? [defaultPage]);
    const createQueryJob = vi.fn(async (queryOptions: Record<string, unknown>) => {
      if ('dryRun' in queryOptions) {
        return [job, { statistics: { query: { totalBytesProcessed: dryRunBytes } } }];
      }
      return [job, {}];
    });
    return { job, createQueryJob };
  }

  async function connect(
    options: ConstructorParameters<typeof BigQueryConnector>[0],
    stub: ReturnType<typeof stubClient>
  ): Promise<BigQueryConnector> {
    const connector = new BigQueryConnector(options);
    vi.spyOn(BigQuery.prototype, 'createQueryJob').mockImplementation(stub.createQueryJob as never);
    onTestFinished(() => connector.close());
    await connector.connect();
    return connector;
  }

  it('rejects writes before calling the SDK even when the connector is used directly', async () => {
    const stub = stubClient({});
    const connector = await connect(source.options, stub);
    await expect(connector.query('DELETE FROM orders')).rejects.toThrow('read-only');
    expect(stub.createQueryJob).not.toHaveBeenCalled();
  });

  it('applies the row bound at the result-read interface, not the job config', async () => {
    const stub = stubClient({
      rows: [{ n: 1 }],
      responseSchema: { fields: [{ name: 'n', type: 'INT64' }] },
    });
    const connector = await connect({ projectId: 'demo-project', defaultRowLimit: 5, timeoutMs: 1000 }, stub);
    const result = await connector.query('SELECT n FROM t');
    const jobOptions = stub.createQueryJob.mock.calls[0][0];
    expect(stub.createQueryJob).toHaveBeenCalledOnce();
    expect(jobOptions).not.toHaveProperty('dryRun');
    expect(jobOptions.useLegacySql).toBe(false);
    expect('maxResults' in jobOptions).toBe(false);
    expect(stub.job.getQueryResults).toHaveBeenCalledWith(
      expect.objectContaining({ maxResults: 5, wrapIntegers: true, autoPaginate: false })
    );
    // Column names and types come from the driver schema, untouched.
    expect(result.columns).toEqual([{ name: 'n', type: 'INT64' }]);
  });

  it('decodes values losslessly (BigInt/INT64 digits, temporal strings, numeric, bytes)', async () => {
    const stub = stubClient({
      rows: [
        {
          id: { value: '9007199254740993' },
          day: { value: '2023-01-02' },
          at: { value: '2023-01-02T10:00:00.000Z' },
          amount: {
            s: 1,
            e: 0,
            c: [9007199254740993, 25],
            toString() {
              return '9007199254740993.25';
            },
          },
          blob: Buffer.from('hello'),
        },
      ],
      responseSchema: {
        fields: [
          { name: 'id', type: 'INT64' },
          { name: 'day', type: 'DATE' },
          { name: 'at', type: 'TIMESTAMP' },
          { name: 'amount', type: 'NUMERIC' },
          { name: 'blob', type: 'BYTES' },
        ],
      },
    });
    const connector = await connect(source.options, stub);
    const result = await connector.query('SELECT id FROM t');
    expect(BigInt(result.rows[0]!.id as string)).toBe(9007199254740993n);
    expect(result.rows[0]).toEqual({
      id: '9007199254740993',
      day: '2023-01-02',
      at: '2023-01-02T10:00:00.000Z',
      amount: '9007199254740993.25',
      blob: 'aGVsbG8=',
    });
  });

  it.each([{ rows: [] }, { rows: [{ n: { value: '1' } }] }])(
    'requires a result schema even for empty pages (%#)',
    async ({ rows }) => {
      const stub = stubClient({ rows });
      const connector = await connect(source.options, stub);
      await expect(connector.query('SELECT n FROM t')).rejects.toThrow('jobs.getQueryResults');
      expect(stub.job.getMetadata).not.toHaveBeenCalled();
    }
  );

  it.each(['', '-1', 'invalid'])('rejects an invalid dry run estimate "%s" before billing', async (dryRunBytes) => {
    const stub = stubClient({ dryRunBytes });
    const connector = await connect({ ...source.options, maxBytesBilled: 1000 }, stub);
    await expect(connector.query('SELECT 1')).rejects.toThrow('invalid totalBytesProcessed');
    expect(stub.createQueryJob).toHaveBeenCalledTimes(1);
  });

  it('rejects a dry-run estimate above the maximumBytesBilled budget before starting a job', async () => {
    const stub = stubClient({ dryRunBytes: '900719925474099300' });
    const connector = await connect({ projectId: 'demo-project', maxBytesBilled: 10000000 }, stub);
    await expect(connector.query('SELECT * FROM big_table')).rejects.toThrow(/maximumBytesBilled/);
    expect(stub.createQueryJob).toHaveBeenCalledTimes(1);
    expect(stub.createQueryJob.mock.calls[0][0]).toEqual(expect.objectContaining({ dryRun: true }));
    expect(stub.job.getQueryResults).not.toHaveBeenCalled();
  });

  it('starts the real job with a server-side maximumBytesBilled when within budget', async () => {
    const stub = stubClient({
      dryRunBytes: '42',
      rows: [{ n: 1 }],
      responseSchema: { fields: [{ name: 'n', type: 'INT64' }] },
    });
    const connector = await connect({ projectId: 'demo-project', maxBytesBilled: 10000000 }, stub);
    await connector.query('SELECT n FROM t');
    const jobOptions = stub.createQueryJob.mock.calls[1][0];
    expect('dryRun' in jobOptions).toBe(false);
    expect(jobOptions.maximumBytesBilled).toBe('10000000');
    expect(jobOptions.useLegacySql).toBe(false);
    expect(stub.job.getQueryResults).toHaveBeenCalledTimes(1);
  });

  it('polls an incomplete job without enabling automatic result pagination', async () => {
    const stub = stubClient({
      pages: [
        [[], { location: 'US' }, { jobComplete: false }],
        resultPage([{ n: { value: '1' } }], [{ name: 'n', type: 'INT64' }]),
      ],
    });
    const connector = await connect({ projectId: 'demo-project', defaultRowLimit: 1 }, stub);
    const result = await connector.query('SELECT n FROM t');
    expect(result.rows).toEqual([{ n: '1' }]);
    expect(stub.job.getQueryResults).toHaveBeenCalledTimes(2);
    expect(stub.job.getQueryResults).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxResults: 1, autoPaginate: false, wrapIntegers: true })
    );
  });

  it('exhausts result pages in order when no output budget is supplied', async () => {
    const fields = [{ name: 'n', type: 'INT64' }];
    const stub = stubClient({
      pages: [
        resultPage([{ n: { value: '1' } }], fields, 'page-2', 2),
        resultPage([{ n: { value: '2' } }], fields, undefined, 2),
      ],
    });
    const connector = await connect({ projectId: 'demo-project', defaultRowLimit: 1 }, stub);
    const result = await connector.query('SELECT n FROM t ORDER BY n');
    expect(result.rows).toEqual([{ n: '1' }, { n: '2' }]);
    expect(result.truncatedBy).toBeUndefined();
    expect(stub.job.getQueryResults).toHaveBeenCalledTimes(2);
    expect(stub.job.getQueryResults).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: 'page-2' }));
  });

  it('rejects repeated page tokens before returning duplicate rows', async () => {
    const page = resultPage([{ n: 1 }], [{ name: 'n', type: 'INT64' }], 'again', 4);
    const stub = stubClient({ pages: [page, page] });
    const connector = await connect(source.options, stub);
    await expect(connector.query('SELECT n FROM t')).rejects.toThrow('repeated page token');
    expect(stub.job.getQueryResults).toHaveBeenCalledTimes(2);
  });

  it('cancels an in-flight job on close and rejects its pending query', async () => {
    const stub = stubClient({});
    let resolveResults: ((value: unknown) => void) | undefined;
    stub.job.getQueryResults = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveResults = resolve;
        })
    );
    const connector = await connect(source.options, stub);
    const pending = connector.query('SELECT n FROM t');
    const rejection = expect(pending).rejects.toThrow('connector was closed');
    await vi.waitFor(() => expect(stub.job.getQueryResults).toHaveBeenCalledTimes(1));

    await connector.close();
    expect(stub.job.cancel).toHaveBeenCalledTimes(1);
    resolveResults!([[{ n: { value: '1' } }], null, { schema: { fields: [{ name: 'n', type: 'INT64' }] } }]);
    await rejection;
  });

  it.each([
    { configured: 25, expected: 25 },
    { configured: undefined, expected: 60000 },
  ])('enforces the $expected ms query deadline and requests job cancellation', async ({ configured, expected }) => {
    vi.useFakeTimers();
    const stub = stubClient({});
    stub.job.getQueryResults = vi.fn(() => new Promise<never>(() => undefined));
    const connector = await connect(
      { projectId: 'demo-project', ...(configured === undefined ? {} : { timeoutMs: configured }) },
      stub
    );

    const pending = connector.query('SELECT 1');
    const rejection = expect(pending).rejects.toThrow(
      `BigQuery query timed out after ${expected}ms; job cancellation was requested`
    );
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(expected);
    await rejection;

    expect(stub.job.getQueryResults).toHaveBeenCalledTimes(1);
    expect(stub.job.cancel).toHaveBeenCalledTimes(1);
  });
});

describe('BigQuery public API', () => {
  let ava: AVA;
  beforeEach(() => {
    ava = new AVA({ llm: { model: 'offline' }, engine: { type: 'bigquery' } });
  });
  afterEach(() => ava.dispose());

  function stubProductionPages(pages: unknown[]) {
    const job = jobWithPages(pages);
    const createQueryJob = vi
      .spyOn(BigQuery.prototype, 'createQueryJob')
      .mockImplementation(async () => [job, {}] as never);
    return { job, createQueryJob };
  }

  it('returns native result column types through ava.query()', async () => {
    const fields = [
      { name: 'id', type: 'INT64' },
      { name: 'at', type: 'TIMESTAMP' },
    ];
    stubProductionPages([
      resultPage([{ id: { value: '9007199254740993' }, at: { value: '2023-01-02T10:00:00.000Z' } }], fields),
    ]);
    await ava.source([source]);
    const result = await ava.query('SELECT id, at FROM events');
    expect(result.schema).toEqual(fields);
    expect(result.data).toEqual([{ id: '9007199254740993', at: '2023-01-02T10:00:00.000Z' }]);
  });

  it('preserves the native schema for an empty public query result', async () => {
    const fields = [{ name: 'n', type: 'INT64' }];
    const { job } = stubProductionPages([resultPage([], fields)]);
    await ava.source(source);
    const result = await ava.query('SELECT n FROM t WHERE FALSE');
    expect(result).toMatchObject({ data: [], schema: fields, rowCount: 0 });
    expect(job.getMetadata).not.toHaveBeenCalled();
  });

  it('paginates in server order, preserves the original ORDER BY, and reports maxRows truncation', async () => {
    const fields = [{ name: 'n', type: 'INT64' }];
    const { job, createQueryJob } = stubProductionPages([
      resultPage([{ n: { value: '1' } }], fields, 'page-2', 3),
      resultPage([{ n: { value: '2' } }], fields, 'page-3', 3),
      resultPage([{ n: { value: '3' } }], fields, undefined, 3),
    ]);
    const sql = 'SELECT n FROM t ORDER BY n';
    await ava.source({
      ...source,
      options: { ...source.options, defaultRowLimit: 1 },
    });
    const result = await ava.query(sql, { maxRows: 2 });
    expect(result.data).toEqual([{ n: '1' }, { n: '2' }]);
    expect(result.schema).toEqual(fields);
    expect(result).toMatchObject({ truncated: true, truncatedBy: 'maxRows' });
    expect(result.rowCount).toBeUndefined();
    expect(createQueryJob.mock.calls[0][0]).toEqual(expect.objectContaining({ query: sql }));
    expect(job.getQueryResults).toHaveBeenCalledTimes(2);
    expect(job.getQueryResults).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ maxResults: 1, autoPaginate: false })
    );
    expect(job.getQueryResults).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ maxResults: 1, pageToken: 'page-2', autoPaginate: false })
    );
  });

  it('stops reading pages when the decoded output byte budget is exhausted', async () => {
    const fields = [{ name: 'n', type: 'INT64' }];
    const { job } = stubProductionPages([
      resultPage([{ n: { value: '1' } }], fields, 'page-2', 3),
      resultPage([{ n: { value: '2' } }], fields, 'page-3', 3),
      resultPage([{ n: { value: '3' } }], fields, undefined, 3),
    ]);
    const oneRowBytes = Buffer.byteLength(JSON.stringify({ n: '1' }), 'utf8');
    await ava.source({
      ...source,
      options: { ...source.options, defaultRowLimit: 1 },
    });
    const result = await ava.query('SELECT n FROM t ORDER BY n', {
      maxRows: 10,
      maxResultBytes: oneRowBytes + 1,
    });
    expect(result.data).toEqual([{ n: '1' }]);
    expect(result).toMatchObject({ truncated: true, truncatedBy: 'maxResultBytes' });
    expect(job.getQueryResults).toHaveBeenCalledTimes(2);
  });

  it('does not report truncation when a complete result exactly matches both output budgets', async () => {
    const fields = [{ name: 'n', type: 'INT64' }];
    const rows = [{ n: { value: '1' } }, { n: { value: '2' } }];
    const { job } = stubProductionPages([resultPage(rows, fields)]);
    const exactBytes = rows.reduce(
      (total, row) => total + Buffer.byteLength(JSON.stringify({ n: (row.n as { value: string }).value }), 'utf8'),
      0
    );
    await ava.source(source);
    const result = await ava.query('SELECT n FROM t ORDER BY n', {
      maxRows: rows.length,
      maxResultBytes: exactBytes,
    });
    expect(result.data).toEqual([{ n: '1' }, { n: '2' }]);
    expect(result).toMatchObject({ rowCount: 2 });
    expect(result.truncated).toBeUndefined();
    expect(result.truncatedBy).toBeUndefined();
    expect(job.getQueryResults).toHaveBeenCalledTimes(1);
  });

  it('omits the crossing row within a page without requesting another page', async () => {
    const fields = [{ name: 'n', type: 'INT64' }];
    const { job } = stubProductionPages([resultPage([{ n: { value: '1' } }, { n: { value: '2' } }], fields)]);
    const oneRowBytes = Buffer.byteLength(JSON.stringify({ n: '1' }), 'utf8');
    await ava.source(source);
    const result = await ava.query('SELECT n FROM t ORDER BY n', {
      maxRows: 10,
      maxResultBytes: oneRowBytes,
    });
    expect(result.data).toEqual([{ n: '1' }]);
    expect(result).toMatchObject({ truncated: true, truncatedBy: 'maxResultBytes' });
    expect(job.getQueryResults).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed credential JSON during ava.source() before any query job', async () => {
    const createQueryJob = vi.spyOn(BigQuery.prototype, 'createQueryJob');
    await expect(
      ava.source({
        ...source,
        options: { ...source.options, credentials: '{not-json' },
      })
    ).rejects.toThrow('BigQuery credentials must be a valid service-account JSON object string');
    expect(createQueryJob).not.toHaveBeenCalled();
  });

  it('exhausts production profile pages beyond the public default row budget', async () => {
    const fields = [{ name: 'm0', type: 'INT64' }];
    // Synthetic multiple aggregate rows make an accidental public maxRows=200
    // limit observable; profiling still consumes only the first decoded row.
    const pages = Array.from({ length: 201 }, (_, index) =>
      resultPage([{ m0: { value: String(index + 1) } }], fields, index < 200 ? `profile-${index + 2}` : undefined, 201)
    );
    const { job } = stubProductionPages(pages);
    const engine = new BigQueryEngine({ model: 'offline' });
    const profileSchema: Schema = {
      models: [
        {
          name: 'events',
          tableReference: { catalog: 'demo-project', schema: 'sales', table: 'events' },
          columns: [],
        },
      ],
    };
    onTestFinished(() => engine.dispose());
    await engine.load(source);
    const profile = await engine.profile(profileSchema, { metrics: [{ id: 'row_count' }] });
    expect(profile.models[0].metrics.row_count).toBe(1);
    expect(job.getQueryResults).toHaveBeenCalledTimes(201);
    expect(job.getQueryResults).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: 'profile-201' }));
  });

  const tableFields: Field[] = [
    { name: 'table_catalog', type: 'STRING' },
    { name: 'table_schema', type: 'STRING' },
    { name: 'table_name', type: 'STRING' },
  ];
  const columnFields: Field[] = [
    { name: 'table_catalog', type: 'STRING' },
    { name: 'table_schema', type: 'STRING' },
    { name: 'table_name', type: 'STRING' },
    { name: 'column_name', type: 'STRING' },
    { name: 'ordinal_position', type: 'INT64' },
    { name: 'is_nullable', type: 'STRING' },
    { name: 'data_type', type: 'STRING' },
  ];

  function stubSchema(columnPages: unknown[]) {
    const tables = jobWithPages([
      resultPage([{ table_catalog: 'demo-project', table_schema: 'sales', table_name: 'events' }], tableFields),
    ]);
    const columns = jobWithPages(columnPages);
    const keys = jobWithPages([
      resultPage(
        ['at', 'id'].map((column_name, i) => ({
          table_name: 'events',
          column_name,
          constraint_name: 'pk',
          ordinal_position: String(2 - i),
        })),
        ['table_name', 'column_name', 'constraint_name', 'ordinal_position'].map((name) => ({
          name,
          type: name === 'ordinal_position' ? 'INT64' : 'STRING',
        }))
      ),
    ]);
    const constraints = jobWithPages([
      resultPage(
        [{ table_name: 'events', constraint_name: 'pk', constraint_type: 'PRIMARY KEY' }],
        ['table_name', 'constraint_name', 'constraint_type'].map((name) => ({ name, type: 'STRING' }))
      ),
    ]);
    const createQueryJob = vi.spyOn(BigQuery.prototype, 'createQueryJob').mockImplementation(async (options) => {
      const sql = options.query ?? '';
      if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) return [columns, {}] as never;
      if (sql.includes('INFORMATION_SCHEMA.KEY_COLUMN_USAGE')) return [keys, {}] as never;
      if (sql.includes('INFORMATION_SCHEMA.TABLE_CONSTRAINTS')) return [constraints, {}] as never;
      return [tables, {}] as never;
    });
    return { tables, columns, keys, constraints, createQueryJob };
  }

  function columnRow(name: string, position: number, type: string) {
    return {
      table_catalog: 'demo-project',
      table_schema: 'sales',
      table_name: 'events',
      column_name: name,
      ordinal_position: { value: String(position) },
      is_nullable: 'YES',
      data_type: type,
    };
  }

  it('reads every INFORMATION_SCHEMA page instead of applying the public row budget', async () => {
    const { tables, columns } = stubSchema([
      resultPage([columnRow('id', 1, 'INT64')], columnFields, 'columns-2', 2),
      resultPage([columnRow('at', 2, 'TIMESTAMP')], columnFields, undefined, 2),
    ]);
    await ava.source({
      ...source,
      options: { ...source.options, defaultRowLimit: 1 },
    });
    const schema = await ava.schema();
    expect(schema.models[0].columns).toEqual([
      { name: 'id', type: 'INT64', notNull: false },
      { name: 'at', type: 'TIMESTAMP', notNull: false },
    ]);
    expect(schema.models[0].primaryKey).toEqual(['id', 'at']);
    expect(tables.getQueryResults).toHaveBeenCalledTimes(1);
    expect(columns.getQueryResults).toHaveBeenCalledTimes(2);
  });

  it('fails schema discovery rather than returning partial columns when a later page fails', async () => {
    const { columns } = stubSchema([resultPage([columnRow('id', 1, 'INT64')], columnFields, 'columns-2', 2)]);
    columns.getQueryResults.mockRejectedValueOnce(new Error('column page 2 failed'));
    await ava.source({
      ...source,
      options: { ...source.options, defaultRowLimit: 1 },
    });
    await expect(ava.schema()).rejects.toThrow('column page 2 failed');
    expect(columns.getQueryResults).toHaveBeenCalledTimes(2);
  });
});
