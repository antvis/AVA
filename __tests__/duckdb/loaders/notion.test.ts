import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { NotionClient } from '../../../src/duckdb/loaders/notion/client';
import {
  NOTION_DATE_RANGE_SQL_TYPE,
  columnTypes,
  convertPage,
  supportedFields,
} from '../../../src/duckdb/loaders/notion/convert';
import * as notion from '../../../src/duckdb/loaders/notion/read';
import { mockFetch } from '../../fixtures/fetch';
import { sourceCLI } from '../../fixtures/source-cli';

const { readPages, readNotionTable } = notion;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Notion CLI', () => {
  it('accepts a database ID without embedding the environment token in the session', async () => {
    vi.stubEnv('NOTION_TOKEN', 'ambient');
    const config = { type: 'notion', options: { databaseId: 'db-id' } };
    expect(await sourceCLI(['@notion.json'], {}, config)).toEqual([config]);
    await expect(sourceCLI(['-'], { engine: 'python' }, config)).rejects.toThrow(/duckdb/);
  });
  it.each([{}, { databaseId: 'db', endpoint: 'other' }])('rejects invalid options %j', async (options) => {
    await expect(sourceCLI(['-'], {}, { type: 'notion', options })).rejects.toThrow();
  });
});

describe('Notion HTTP', { timeout: 20000 }, () => {
  it.each([undefined, 'explicit'])('uses the configured token or the environment (%s)', async (token) => {
    vi.stubEnv('NOTION_TOKEN', 'ambient');
    const db = () =>
      Response.json({
        properties: { Amount: { id: 'amount', name: 'Amount', type: 'number', number: { format: 'number' } } },
      });
    const fetch = mockFetch(
      db(),
      Response.json({ object: 'list', results: [], has_more: false, next_cursor: null }),
      db()
    );
    await readNotionTable({ databaseId: 'db-id', token, pageSize: 2 });
    const url = 'https://api.notion.com/v1/databases/db-id';
    expect(fetch.mock.calls.map(([path, init]) => [String(path), init?.method])).toEqual([
      [url, 'GET'],
      [url + '/query', 'POST'],
      [url, 'GET'],
    ]);
    expect(fetch.mock.calls[1][1]?.body).toBe('{"page_size":2}');
    for (const [, init] of fetch.mock.calls)
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer ' + (token ?? 'ambient'),
        'Notion-Version': '2022-06-28',
      });
  });
  it('surfaces upstream status/code and redacts the token from diagnostics', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ code: 'unauthorized', message: 'bad token secret-token' }, { status: 401 }))
    );
    const client = new NotionClient(new AbortController().signal, 'secret-token', '2022-06-28', 0);
    await expect(client.retrieveDatabase('db-id')).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    await expect(client.retrieveDatabase('db-id')).rejects.toThrow(/\[REDACTED\]/);
  });

  it('retries transient failures up to the configured retry count', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ object: 'database', id: 'db-id', properties: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new NotionClient(new AbortController().signal, 'token', '2022-06-28', 2);
    await client.retrieveDatabase('db-id');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries a connection reset while reading a successful response body', async () => {
    const interruptedBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"object":"database"'));
        controller.error(new Error('socket reset'));
      },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(interruptedBody, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ object: 'database', id: 'db-id', properties: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new NotionClient(new AbortController().signal, 'token', '2022-06-28', 1);
    await expect(client.retrieveDatabase('db-id')).resolves.toMatchObject({ id: 'db-id' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('aborts a stalled request within the whole-load deadline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (input, init) =>
          new Promise((_resolve, reject) => {
            if (init.signal.aborted) reject(new Error('aborted'));
            else init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          })
      )
    );
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await expect(
        ava.source({
          type: 'notion',
          options: { databaseId: 'db', token: 'fake-token', timeoutMs: 50 },
        })
      ).rejects.toThrow('deadline exceeded');
      expect(ava.engine).toBeNull();
    } finally {
      await ava.dispose();
    }
  });

  it('retrieves page property items with their own cursor and page size', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input) => {
        const url = String(input);
        calls.push(url);
        return Response.json({
          object: 'list',
          type: 'property_item',
          results: [],
          has_more: false,
          next_cursor: null,
          property_item: { id: 'owner/id', type: 'people', people: {}, next_url: null },
        });
      })
    );
    const client = new NotionClient(new AbortController().signal, 'secret-token', '2022-06-28', 0);
    await client.retrievePropertyItem('page/id', 'owner/id');
    await client.retrievePropertyItem('page/id', 'owner/id', 'cursor/value');
    expect(calls).toEqual([
      'https://api.notion.com/v1/pages/page%2Fid/properties/owner%2Fid?page_size=100',
      'https://api.notion.com/v1/pages/page%2Fid/properties/owner%2Fid?page_size=100&start_cursor=cursor%2Fvalue',
    ]);
  });

  it('loads paginated pages and complete computed properties into real DuckDB', async () => {
    const range = { start: '2026-01-01T09:00:00', end: '2026-01-02T10:30:00', time_zone: 'Asia/Shanghai' };
    const formula = (id: string, type: string, value: unknown) => ({
      object: 'property_item',
      id,
      type: 'formula',
      formula: { type, [type]: value },
    });
    const page = (id: string, amount: number, tags: { name: string }[]) => ({
      object: 'page',
      id,
      properties: {
        Amount: { id: 'amount', type: 'number', number: amount },
        Total: { id: 'total', type: 'formula', formula: { type: 'number', number: null } },
        Window: {
          id: 'window',
          type: 'formula',
          formula: { type: 'date', date: null },
        },
        Tags: { id: 'tags', type: 'multi_select', multi_select: tags },
      },
    });
    const fetchMock = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.includes('/properties/')) {
        const pageId = url.includes('/pages/r1/') ? 'r1' : 'r2';
        if (url.includes('/properties/total?')) {
          return Response.json(formula('total', 'number', pageId === 'r1' ? 8 : null));
        }
        return Response.json(formula('window', 'date', pageId === 'r1' ? range : null));
      }
      if (url.endsWith('/query')) {
        const body = JSON.parse(String(init?.body));
        return Response.json(
          body.start_cursor
            ? {
                object: 'list',
                results: [page('r2', 0, [{ name: 'a' }, { name: 'b' }])],
                has_more: false,
                next_cursor: null,
              }
            : {
                object: 'list',
                results: [page('r1', 42, [{ name: 'a, b' }])],
                has_more: true,
                next_cursor: 'c1',
              }
        );
      }
      return Response.json({
        object: 'database',
        id: 'db-id',
        properties: {
          Amount: { id: 'amount', name: 'Amount', type: 'number', number: { format: 'number' } },
          Total: { id: 'total', name: 'Total', type: 'formula', formula: { expression: '1 + 1' } },
          Window: { id: 'window', name: 'Window', type: 'formula', formula: { expression: 'now()' } },
          Tags: { id: 'tags', name: 'Tags', type: 'multi_select', multi_select: { options: [] } },
        },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'notion', options: { databaseId: 'db-id', token: 'fake-token', pageSize: 1 } });
      expect(
        (await ava.query('SELECT sum(Amount) AS amount, sum(Total) AS total, count(Total) AS populated FROM data')).data
      ).toEqual([{ amount: 42, total: 8, populated: 1 }]);
      expect((await ava.query('SELECT "Window" AS window, "Tags" AS tags FROM data ORDER BY _id')).data).toEqual([
        { window: range, tags: ['a, b'] },
        { window: null, tags: ['a', 'b'] },
      ]);
      expect((await ava.profile({ metrics: ['row_count'] })).models[0].metrics).toEqual({ row_count: 2 });
      const queryCalls = fetchMock.mock.calls.filter(([input]) => String(input).includes('/query'));
      expect(queryCalls).toHaveLength(2);
      expect(queryCalls.map((c) => JSON.parse(String(c[1].body)).start_cursor)).toEqual([undefined, 'c1']);
      const propertyCalls = fetchMock.mock.calls.filter(([input]) => String(input).includes('/properties/'));
      expect(propertyCalls).toHaveLength(4);
      expect(propertyCalls.every(([input]) => String(input).includes('page_size=100'))).toBe(true);
    } finally {
      await ava.dispose();
    }
  });
});

describe('Notion pagination integrity', () => {
  const page = (id: string) => ({ object: 'page', id, properties: {} });

  function read(pages: unknown[], maximum = 100) {
    const queryDatabase = vi.fn();
    pages.forEach((p) => queryDatabase.mockResolvedValueOnce(p));
    return { queryDatabase, result: readPages({ queryDatabase }, 'db123', 2, maximum, () => {}) };
  }

  it('consumes validated pages before fetching the next without retaining raw pages', async () => {
    const consume = vi.fn();
    const queryDatabase = vi
      .fn()
      .mockResolvedValueOnce({ object: 'list', results: [page('r1')], has_more: true, next_cursor: 'c1' })
      .mockImplementationOnce(async () => {
        expect(consume).toHaveBeenCalledExactlyOnceWith(page('r1'));
        return { object: 'list', results: [page('r2')], has_more: false, next_cursor: null };
      });
    await readPages({ queryDatabase }, 'db123', 2, 100, consume);
    expect(consume.mock.calls.map((c) => c[0])).toEqual([page('r1'), page('r2')]);
    expect(queryDatabase.mock.calls.map((c) => c[1].start_cursor)).toEqual([undefined, 'c1']);
  });

  it.each([
    [{ object: 'list', results: [], has_more: true, next_cursor: 'c' }],
    [{ object: 'list', results: [page('a')], has_more: true, next_cursor: null }],
    [{ object: 'list', results: [page('a')], has_more: false, next_cursor: 'c' }],
    [{ object: 'list', results: [page('a'), page('a')], has_more: false, next_cursor: null }],
    [{ object: 'list', results: [page('a')], has_more: 'false', next_cursor: null }],
    [{ results: [], has_more: false }],
    [{ object: 'not_list', results: [page('a')], has_more: false, next_cursor: null }],
    [
      { object: 'list', results: [page('a')], has_more: true, next_cursor: 'c' },
      { object: 'list', results: [page('a')], has_more: false, next_cursor: null },
    ],
    [
      { object: 'list', results: [page('a')], has_more: true, next_cursor: 'c' },
      { object: 'list', results: [page('b')], has_more: true, next_cursor: 'c2' },
      { object: 'list', results: [], has_more: true, next_cursor: 'c3' },
    ],
  ])('rejects incomplete, repeated or inconsistent pages', async (...pages) => {
    await expect(read(pages).result).rejects.toThrow('Notion');
  });

  it('rejects oversized snapshots before fetching more pages', async () => {
    const { result, queryDatabase } = read(
      [{ object: 'list', results: [page('a')], has_more: true, next_cursor: 'c' }],
      0
    );
    await expect(result).rejects.toThrow('read limit');
    expect(queryDatabase).toHaveBeenCalledTimes(1);
  });
});

describe('Notion field conversion', () => {
  const field = (name: string, type: string, id = name) => ({
    id,
    name,
    type,
    ...(type === 'number'
      ? { number: { format: 'number' } }
      : type === 'select' || type === 'multi_select' || type === 'status'
      ? { [type]: { options: [] } }
      : type === 'formula'
      ? { formula: { expression: 'prop("Amount")' } }
      : { [type]: {} }),
  });
  const page = (properties: Record<string, unknown>) => ({ id: 'p1', properties });

  it('maps supported properties to explicit DuckDB types and excludes complex ones', () => {
    const fields = supportedFields([
      field('Name', 'title'),
      field('Amount', 'number'),
      field('Done', 'checkbox'),
      field('Due', 'date'),
      field('Region', 'select'),
      field('Tags', 'multi_select'),
      field('Status', 'status'),
      field('Link', 'url'),
      field('Email', 'email'),
      field('Phone', 'phone_number'),
      field('Owner', 'people'),
      field('Parent', 'relation'),
    ]);
    expect(fields).toHaveLength(11);
    expect(columnTypes(fields)).toEqual({
      _id: 'VARCHAR',
      Name: 'VARCHAR',
      Amount: 'DOUBLE',
      Done: 'BOOLEAN',
      Due: 'TIMESTAMPTZ',
      Region: 'VARCHAR',
      Tags: 'VARCHAR[]',
      Status: 'VARCHAR',
      Link: 'VARCHAR',
      Email: 'VARCHAR',
      Phone: 'VARCHAR',
      Owner: 'VARCHAR[]',
    });
  });

  it('excludes unsupported property types entirely but keeps supported ones', () => {
    const fields = supportedFields([
      field('Name', 'title'),
      field('Files', 'files'),
      field('Rel', 'relation'),
      field('Btn', 'button'),
    ]);
    expect(fields.map((f) => f.type)).toEqual(['title']);
    expect(() => supportedFields([field('OnlyFiles', 'files')])).toThrow('no supported properties');
  });

  it('converts a page preserving zero, false, whitespace, empty and null distinctly', () => {
    const fields = supportedFields([
      field('Title', 'title'),
      field('Amount', 'number'),
      field('Done', 'checkbox'),
      field('Due', 'date'),
    ]);
    const row = convertPage(fields, {
      id: 'p1',
      properties: {
        Title: { type: 'title', title: [{ type: 'text', text: { content: '' }, plain_text: '  hello' }] },
        Amount: { type: 'number', number: 0 },
        Done: { type: 'checkbox', checkbox: false },
        Due: { type: 'date', date: { start: '2026-09-15', end: null, time_zone: null } },
      },
    });
    expect(row).toEqual({
      _id: 'p1',
      Title: '  hello',
      Amount: 0,
      Done: false,
      Due: '2026-09-15',
    });
  });

  it('concatenates rich text, preserves select lists and normalizes local dates to UTC', () => {
    const fields = supportedFields([
      field('Summary', 'rich_text'),
      field('Tags', 'multi_select'),
      field('Region', 'select'),
      field('Due', 'date'),
    ]);
    const row = convertPage(fields, {
      id: 'p1',
      properties: {
        Summary: {
          type: 'rich_text',
          rich_text: [
            { type: 'text', plain_text: 'a' },
            { type: 'text', plain_text: 'b' },
          ],
        },
        Tags: {
          type: 'multi_select',
          multi_select: [{ name: 'urgent' }, { name: 'bug' }],
        },
        Region: { type: 'select', select: null },
        Due: { type: 'date', date: { start: '2026-09-15T14:30:00', end: null, time_zone: null } },
      },
    });
    expect(row).toEqual({
      _id: 'p1',
      Summary: 'ab',
      Tags: ['urgent', 'bug'],
      Region: null,
      Due: '2026-09-15T14:30:00.000Z',
    });
  });

  it.each([
    { options: [{ name: 'a, b' }], expected: ['a, b'] },
    { options: [{ name: 'a' }, { name: 'b' }], expected: ['a', 'b'] },
    { options: [], expected: [] },
  ])('keeps multi-value boundaries and empty lists', ({ options, expected }) => {
    const fields = supportedFields([field('Tags', 'multi_select')]);
    const row = convertPage(fields, page({ Tags: { type: 'multi_select', multi_select: options } }));
    expect(row.Tags).toEqual(expected);
  });

  it('treats hostile names as data, not object prototypes', () => {
    const fields = supportedFields([field('__proto__', 'rich_text')]);
    const props: Record<string, unknown> = {};
    Object.defineProperty(props, '__proto__', {
      value: { type: 'rich_text', rich_text: [{ plain_text: 'safe' }] },
      enumerable: true,
      configurable: true,
    });
    const row = convertPage(fields, page(props));
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(Object.hasOwn(row, '__proto__')).toBe(true);
    expect(row['__proto__']).toBe('safe');
  });

  it.each([
    {
      propertyType: 'formula',
      result: { type: 'number', number: 8 },
      sqlType: 'DOUBLE',
      value: 8,
    },
    {
      propertyType: 'formula',
      result: {
        type: 'date',
        date: { start: '2026-01-01T09:00:00', end: '2026-01-02T10:30:00', time_zone: 'Asia/Shanghai' },
      },
      sqlType: NOTION_DATE_RANGE_SQL_TYPE,
      value: { start: '2026-01-01T09:00:00', end: '2026-01-02T10:30:00', time_zone: 'Asia/Shanghai' },
    },
    {
      propertyType: 'formula',
      result: { type: 'string', string: null },
      sqlType: 'VARCHAR',
      value: null,
    },
    {
      propertyType: 'formula',
      result: { type: 'boolean', boolean: null },
      sqlType: 'BOOLEAN',
      value: null,
    },
    {
      propertyType: 'rollup',
      result: { type: 'number', number: null, function: 'sum' },
      sqlType: 'DOUBLE',
      value: null,
    },
  ])('derives computed SQL types and preserves typed values', ({ propertyType, result, sqlType, value }) => {
    const fields = supportedFields([field('Computed', propertyType)]);
    const row = convertPage(fields, page({ Computed: { type: propertyType, [propertyType]: result } }));
    expect(row).toEqual({ _id: 'p1', Computed: value });
    expect(columnTypes(fields)).toEqual({ _id: 'VARCHAR', Computed: sqlType });
  });

  it('uses user ids or a placeholder when Notion omits user names', () => {
    const fields = supportedFields([
      field('Creator', 'created_by'),
      field('Editor', 'last_edited_by'),
      field('Owners', 'people'),
    ]);
    const row = convertPage(
      fields,
      page({
        Creator: { type: 'created_by', created_by: { object: 'user', id: 'user-1' } },
        Editor: { type: 'last_edited_by', last_edited_by: { object: 'user', id: 'user-2', name: null } },
        Owners: {
          type: 'people',
          people: [{ object: 'user', id: 'user-3' }, { object: 'user' }],
        },
      })
    );
    expect(row).toEqual({ _id: 'p1', Creator: 'user-1', Editor: 'user-2', Owners: ['user-3', 'Unknown user'] });
  });

  it('converts a complete people property at the 25-user page-response boundary', () => {
    const f = field('Owners', 'people');
    const people = Array.from({ length: 25 }, (_, index) => ({ object: 'user', id: `user-${index}` }));
    const row = convertPage([f], page({ Owners: { type: 'people', people } }));
    expect(row.Owners).toHaveLength(25);
  });

  it.each([
    [{ id: 'f', name: 'Amount', type: 'number', number: { format: 'number' } }, 'amount', 'number'],
    [{ id: 'f', name: 'Amount', type: 'number', number: { format: 'number' } }, 'AMOUNT', 'checkbox'],
    [{ id: 'f', name: '_id', type: 'rich_text', rich_text: {} }],
    [
      { id: 'f', name: 'Amount', type: 'number', number: { format: 'number' } },
      { id: 'f', name: 'Other', type: 'rich_text', rich_text: {} },
    ],
  ])('rejects ambiguous or duplicate metadata', (...items) => {
    expect(() => supportedFields(items)).toThrow();
  });

  it.each([
    [field('Amount', 'number'), { type: 'number', number: 'bad' }],
    [field('Done', 'checkbox'), { type: 'checkbox', checkbox: 'yes' }],
    [field('Due', 'date'), { type: 'date', date: { start: 42, end: null, time_zone: null } }],
    [field('Region', 'select'), { type: 'select', select: { name: 42 } }],
    [field('Summary', 'rich_text'), { type: 'rich_text', rich_text: [{ plain_text: 42 }] }],
  ])('rejects malformed supported cells without echoing their contents', (f, property) => {
    expect(() => convertPage([f], page({ [f.name]: property }))).toThrow('Invalid value');
    try {
      convertPage([f], page({ [f.name]: property }));
    } catch (error) {
      expect(String(error)).not.toContain('bad');
    }
  });

  it('rejects malformed pages without a properties map', () => {
    const f = field('Amount', 'number');
    expect(() => convertPage([f], { id: 'p1' })).toThrow('Invalid page');
  });
});

describe('Notion read orchestration', () => {
  function mockClient() {
    return {
      retrieveDatabase: vi.spyOn(NotionClient.prototype, 'retrieveDatabase'),
      queryDatabase: vi.spyOn(NotionClient.prototype, 'queryDatabase'),
      retrievePropertyItem: vi
        .spyOn(NotionClient.prototype, 'retrievePropertyItem')
        .mockRejectedValue(new Error('Unexpected property request')),
    };
  }
  let mock: ReturnType<typeof mockClient>;
  const properties = {
    Amount: { id: 'amount', name: 'Amount', type: 'number', number: { format: 'number' } },
    Region: { id: 'region', name: 'Region', type: 'select', select: { options: [] } },
  };
  const page = (id: string, amount: number) => ({
    id,
    object: 'page',
    properties: {
      Amount: { id: 'amount', type: 'number', number: amount },
      Region: { id: 'region', type: 'select', select: { name: 'East' } },
    },
  });
  const options = { databaseId: 'db123', token: 'test-secret' };

  beforeEach(() => {
    mock = mockClient();
    vi.stubEnv('NOTION_TOKEN', undefined);
    mock.retrieveDatabase.mockResolvedValue({ properties });
    mock.queryDatabase.mockResolvedValue({
      object: 'list',
      results: [page('r1', 42)],
      has_more: false,
      next_cursor: null,
    });
  });

  it('reads the schema, queries pages and rechecks metadata', async () => {
    expect(await readNotionTable(options)).toEqual({
      fields: [
        { id: 'amount', name: 'Amount', type: 'number', sqlType: 'DOUBLE' },
        { id: 'region', name: 'Region', type: 'select', sqlType: 'VARCHAR' },
      ],
      rows: [{ _id: 'r1', Amount: 42, Region: 'East' }],
    });
    expect(mock.retrieveDatabase).toHaveBeenCalledTimes(2);
    expect(mock.queryDatabase).toHaveBeenCalledWith('db123', { page_size: 100 });
  });

  it.each([
    { databaseId: 'db' },
    { ...options, token: 'line\nbreak' },
    { ...options, pageSize: 101 },
    { ...options, pageSize: 0 },
    { ...options, maxRecords: 0 },
    { ...options, maxRetries: 6 },
    { ...options, version: '2025-09-03' },
    { ...options, timeoutMs: Infinity },
    { ...options, databaseId: '' },
  ])('validates credentials and bounds before connecting', async (config) => {
    await expect(readNotionTable(config)).rejects.toThrow();
    expect(mock.retrieveDatabase).not.toHaveBeenCalled();
  });

  it('rejects metadata changes between the first and last schema read', async () => {
    mock.retrieveDatabase.mockResolvedValueOnce({ properties }).mockResolvedValueOnce({
      properties: { Amount: { id: 'amount', name: 'Renamed', type: 'number', number: { format: 'number' } } },
    });
    await expect(readNotionTable(options)).rejects.toThrow('metadata changed');
  });

  it('clears the deadline even when loading fails', async () => {
    vi.useFakeTimers();
    mock.retrieveDatabase.mockRejectedValue(new Error('authentication failed'));
    await expect(readNotionTable(options)).rejects.toThrow('authentication failed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the complete formula property item and infers a numeric column', async () => {
    const formulaProperties = {
      Formula: { id: 'formula', name: 'Formula', type: 'formula', formula: { expression: '1 + 1' } },
    };
    mock.retrieveDatabase.mockResolvedValue({ properties: formulaProperties });
    mock.queryDatabase.mockResolvedValue({
      object: 'list',
      results: [
        {
          id: 'r1',
          properties: { Formula: { id: 'formula', type: 'formula', formula: { type: 'number', number: 1 } } },
        },
      ],
      has_more: false,
      next_cursor: null,
    });
    mock.retrievePropertyItem.mockResolvedValue({
      object: 'property_item',
      id: 'formula',
      type: 'formula',
      formula: { type: 'number', number: 8 },
    });
    const result = await readNotionTable(options);
    expect(result.rows).toEqual([{ _id: 'r1', Formula: 8 }]);
    expect(result.fields[0]).toMatchObject({ resultType: 'number', sqlType: 'DOUBLE' });
    expect(mock.retrievePropertyItem).toHaveBeenCalledWith('r1', 'formula', undefined);
  });

  it('reads every people property-item page instead of accepting a truncated page array', async () => {
    const peopleProperties = { Owners: { id: 'owners', name: 'Owners', type: 'people', people: {} } };
    const people = Array.from({ length: 25 }, (_, index) => ({ object: 'user', id: `user-${index}` }));
    mock.retrieveDatabase.mockResolvedValue({ properties: peopleProperties });
    mock.queryDatabase.mockResolvedValue({
      object: 'list',
      results: [{ id: 'r1', properties: { Owners: { id: 'owners', type: 'people', people } } }],
      has_more: false,
      next_cursor: null,
    });
    const item = (user: unknown) => ({ object: 'property_item', id: 'owners', type: 'people', people: user });
    mock.retrievePropertyItem
      .mockResolvedValueOnce({
        object: 'list',
        type: 'property_item',
        results: people.map(item),
        has_more: true,
        next_cursor: 'people-cursor',
        property_item: { id: 'owners', type: 'people', people: {}, next_url: 'next' },
      })
      .mockResolvedValueOnce({
        object: 'list',
        type: 'property_item',
        results: [item({ object: 'user', id: 'user-25' })],
        has_more: false,
        next_cursor: null,
        property_item: { id: 'owners', type: 'people', people: {}, next_url: null },
      });
    const result = await readNotionTable(options);
    expect(result.rows[0].Owners).toHaveLength(26);
    expect(result.rows[0].Owners).toContain('user-25');
    expect(result.fields[0].sqlType).toBe('VARCHAR[]');
    expect(mock.retrievePropertyItem.mock.calls.map((call) => call[2])).toEqual([undefined, 'people-cursor']);
  });

  it('uses a rollup result only after its final property-item page', async () => {
    const rollupProperties = {
      Total: { id: 'roll', name: 'Total', type: 'rollup', rollup: { function: 'sum' } },
    };
    mock.retrieveDatabase.mockResolvedValue({ properties: rollupProperties });
    mock.queryDatabase.mockResolvedValue({
      object: 'list',
      results: [
        {
          id: 'r1',
          properties: {
            Total: { id: 'roll', type: 'rollup', rollup: { type: 'number', number: 1, function: 'sum' } },
          },
        },
      ],
      has_more: false,
      next_cursor: null,
    });
    const relation = { object: 'property_item', id: 'rel', type: 'relation', relation: { id: 'related' } };
    mock.retrievePropertyItem
      .mockResolvedValueOnce({
        object: 'list',
        type: 'property_item',
        results: [relation],
        has_more: true,
        next_cursor: 'roll-cursor',
        property_item: {
          id: 'roll',
          type: 'rollup',
          next_url: 'next',
          rollup: { type: 'incomplete', incomplete: {}, function: 'sum' },
        },
      })
      .mockResolvedValueOnce({
        object: 'list',
        type: 'property_item',
        results: [relation],
        has_more: false,
        next_cursor: null,
        property_item: {
          id: 'roll',
          type: 'rollup',
          next_url: null,
          rollup: { type: 'number', number: 8, function: 'sum' },
        },
      });
    const result = await readNotionTable(options);
    expect(result.rows).toEqual([{ _id: 'r1', Total: 8 }]);
    expect(result.fields[0]).toMatchObject({ resultType: 'number', sqlType: 'DOUBLE' });
    expect(mock.retrievePropertyItem).toHaveBeenCalledTimes(2);
  });
});

describe('Notion DuckDB', { timeout: 20000 }, () => {
  const fields = supportedFields([
    { id: 't', name: '名称', type: 'title', title: {} },
    { id: 'n', name: '金额', type: 'number', number: { format: 'number' } },
    { id: 's', name: '状态', type: 'status', status: { options: [] } },
    { id: 'd', name: '日期', type: 'date', date: {} },
  ]);

  function task(id: string, 名称: string, 金额: number, 状态: string, 日期: string) {
    return {
      id,
      properties: {
        名称: { id: 't', type: 'title', title: [{ type: 'text', plain_text: 名称 }] },
        金额: { id: 'n', type: 'number', number: 金额 },
        状态: { id: 's', type: 'status', status: { name: 状态 } },
        日期: { id: 'd', type: 'date', date: { start: 日期, end: null, time_zone: null } },
      },
    };
  }

  const rows = [task('r1', '任务A', 120, '已完成', '2026-01-10'), task('r2', '任务B', 80, '进行中', '2026-01-20')].map(
    (p) => convertPage(fields, p)
  );

  let ava: AVA;
  beforeEach(() => {
    ava = new AVA({ llm: { model: 'offline-test' } });
    vi.spyOn(notion, 'readNotionTable').mockResolvedValue({ fields, rows });
  });
  afterEach(async () => {
    await ava.dispose();
    vi.clearAllMocks();
  });

  const options = { databaseId: 'db', token: 'test-token' };

  it('preserves non-ASCII column names, amounts and UTC dates', async () => {
    await ava.source({ type: 'notion', options });
    const schema = await ava.schema();
    expect(schema.models[0].columns.map((column) => [column.name, column.type])).toEqual([
      ['_id', 'VARCHAR'],
      ['名称', 'VARCHAR'],
      ['金额', 'DOUBLE'],
      ['状态', 'VARCHAR'],
      ['日期', 'TIMESTAMP WITH TIME ZONE'],
    ]);

    const byStatus = await ava.query(
      'SELECT "状态" AS status, count(*) AS tasks, sum("金额") AS total FROM data GROUP BY status ORDER BY total DESC'
    );
    expect(byStatus.data).toEqual([
      { status: '已完成', tasks: 1, total: 120 },
      { status: '进行中', tasks: 1, total: 80 },
    ]);

    const byMonth = await ava.query(
      'SELECT strftime("日期" AT TIME ZONE \'UTC\', \'%Y-%m\') AS month, count(*) AS tasks, sum("金额") AS total FROM data GROUP BY month ORDER BY month'
    );
    expect(byMonth.data).toEqual([{ month: '2026-01', tasks: 2, total: 200 }]);
  });

  it('isolates identical table names when joining two snapshots', async () => {
    await ava.source([
      { name: 'first', type: 'notion', options },
      { name: 'second', type: 'notion', options },
    ]);
    expect((await ava.schema()).models.map(({ name }) => name)).toEqual(['first.data', 'second.data']);
    const result = await ava.query('SELECT COUNT(*) AS n FROM first.data JOIN second.data USING (_id)');
    expect(result.data).toEqual([{ n: 2 }]);
  });

  it('retains empty pages and explicitly typed all-null columns', async () => {
    vi.mocked(notion.readNotionTable).mockResolvedValue({
      fields,
      rows: [convertPage(fields, { id: 'empty', properties: {} })],
    });
    await ava.source({ type: 'notion', options });
    const result = await ava.query('SELECT *, typeof("金额") AS amount_type FROM data');
    expect(result.data).toEqual([
      { _id: 'empty', 名称: null, 金额: null, 状态: null, 日期: null, amount_type: 'DOUBLE' },
    ]);
  });

  it('preserves schema for a zero-page database', async () => {
    vi.mocked(notion.readNotionTable).mockResolvedValue({ fields, rows: [] });
    await ava.source({ type: 'notion', options });
    expect((await ava.query('SELECT * FROM data')).data).toEqual([]);
    expect((await ava.schema()).models[0].columns).toHaveLength(5);
  });
});
