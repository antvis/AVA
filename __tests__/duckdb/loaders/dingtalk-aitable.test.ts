import { afterEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { sourceInputSchema } from '../../../src/contracts';
import { loadDingTalk } from '../../../src/duckdb/loaders/dingtalk-aitable';
import { sourceCLI } from '../../fixtures/source-cli';

const options = { baseId: 'base', sheetId: '销售/订单', operatorId: 'u+1', accessToken: 'test-only', pageSize: 2 };
const field = (name: string, type = 'text', id = 'f' + name) => ({ id, name, type });
const columns = [
  field('OrderId'),
  field('Region'),
  field('Billed', 'number'),
  field('Paid', 'number'),
  field('Period'),
  field('Product'),
];
const record = (id: string, fields: Record<string, unknown> = {}) => ({ id, fields });
const page = (records: unknown[], nextToken?: string) => ({ records, hasMore: !!nextToken, nextToken });
function serve(...responses: unknown[]) {
  const mock = vi.fn<typeof fetch>(async () => {
    const response = responses.shift();
    return response instanceof Response ? response : Response.json(response);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('DingTalk AI Table CLI', () => {
  const ids = { baseId: 'base', sheetId: 'sheet', operatorId: 'user' };
  const load = (options: object, engine = 'duckdb') =>
    sourceCLI(['@sheet.json'], { engine }, { type: 'dingtalk-aitable', options });
  it('uses environment defaults only for missing fields', async () => {
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', 'ambient');
    vi.stubEnv('DINGTALK_UNION_ID', 'u');
    vi.stubEnv('DINGTALK_BASE_ID', 'b');
    vi.stubEnv('DINGTALK_SHEET_ID', 's');
    expect((await load({}))[0].options).toEqual({ baseId: 'b', sheetId: 's', operatorId: 'u', accessToken: 'ambient' });
    expect((await load(ids))[0].options).toEqual({ ...ids, accessToken: 'ambient' });
    const explicit = { ...ids, accessToken: 'explicit' };
    expect((await load(explicit))[0].options).toEqual(explicit);
  });
  it('requires a token and DuckDB', async () => {
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', undefined);
    await expect(load(ids)).rejects.toThrow(/accessToken/);
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', 'ambient');
    await expect(load(ids, 'python')).rejects.toThrow(/duckdb/);
    await expect(load(ids, 'javascript')).rejects.toThrow(/duckdb/);
  });
});

describe('DingTalk AI Table', () => {
  it('uses only the two read endpoints and reconciles partial payments across three pages', async () => {
    const orders = [
      record('1', { Region: 'East', fBilled: 1200, Paid: '1200' }),
      record('2', { Region: 'West', fBilled: 950, Paid: '300' }),
      record('3', { Region: 'East', fBilled: 800, Paid: '200' }),
      record('4', { Region: 'West', fBilled: 450, Paid: '450' }),
      record('5', { Region: 'East', fBilled: 100, Paid: '0' }),
      record('6', { Region: 'West', fBilled: 500, Paid: '250' }),
    ];
    const mock = serve(
      { value: columns },
      page(orders.slice(0, 2), 'p2'),
      page(orders.slice(2, 4), 'p3'),
      page(orders.slice(4)),
      { value: columns }
    );
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options: { ...options, maxRecords: 6 } });
      const root = 'https://api.dingtalk.com/v1.0/notable/bases/base/sheets/' + encodeURIComponent(options.sheetId);
      expect(
        mock.mock.calls.map(([url, init]) => [url, init?.method, init?.body && JSON.parse(String(init?.body))])
      ).toEqual([
        [root + '/fields?operatorId=u%2B1', 'GET', undefined],
        ...[undefined, 'p2', 'p3'].map((nextToken) => [
          root + '/records/list?operatorId=u%2B1',
          'POST',
          { maxResults: 2, nextToken },
        ]),
        [root + '/fields?operatorId=u%2B1', 'GET', undefined],
      ]);
      for (const [, init] of mock.mock.calls) {
        expect(init?.redirect).toBe('error');
        expect(init?.headers).toMatchObject({ 'x-acs-dingtalk-access-token': options.accessToken });
      }
      expect(
        (
          await ava.query(
            'SELECT Region AS area, SUM(Billed) AS billed_total, SUM(Billed-Paid) AS balance FROM data GROUP BY Region ORDER BY balance DESC'
          )
        ).data
      ).toEqual([
        { area: 'West', billed_total: 1900, balance: 900 },
        { area: 'East', billed_total: 2100, balance: 700 },
      ]);
    } finally {
      await ava.dispose();
    }
  });

  it('preserves zero amounts and maps numeric strings by name on the final page', async () => {
    const fields = [field('Paid', 'number'), field('OrderId'), field('Billed', 'number')];
    const mock = serve(
      { value: fields },
      {
        records: [record('row5', { OrderId: 'AVA-005', Billed: '100', Paid: '0' })],
        nextToken: '',
        hasMore: false,
      },
      { value: fields }
    );
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect((await ava.query('SELECT OrderId, Paid, Billed, Billed - Paid AS balance FROM data')).data).toEqual([
        { OrderId: 'AVA-005', Paid: 0, Billed: 100, balance: 100 },
      ]);
      expect(mock).toHaveBeenCalledTimes(3);
    } finally {
      await ava.dispose();
    }
  });

  it.each([true, false])('preserves nullable types, literal names and structured values (empty=%s)', async (empty) => {
    const fields = [field('备注"栏'), field('ok', 'checkbox'), field('total', 'number'), field('tags', 'multiSelect')];
    serve({ value: fields }, page(empty ? [] : [record('one', { '备注"栏': '001', ok: false, tags: ['a', 'b'] })]), {
      value: fields,
    });
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect((await ava.query('SELECT *, total + 1 AS plus_one FROM data')).data).toEqual(
        empty
          ? []
          : [{ _record_id: 'one', '备注"栏': '001', ok: false, total: null, tags: '["a","b"]', plus_one: null }]
      );
    } finally {
      await ava.dispose();
    }
  });
  it('normalizes epoch dates to UTC and keeps structured people and select values intact', async () => {
    const fields = [field('when_at', 'date'), field('owner', 'user'), field('state', 'singleSelect')];
    serve(fields, page([record('row1', { when_at: 0, owner: [{ uid: 'u1' }], state: 'Open' })]), fields);
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect((await ava.query('SELECT _record_id, epoch_ms(when_at) AS stamp, owner, state FROM data')).data).toEqual([
        { _record_id: 'row1', stamp: 0, owner: '[{"uid":"u1"}]', state: 'Open' },
      ]);
    } finally {
      await ava.dispose();
    }
  });
  it('enforces the size limit before decoding oversized JSON', async () => {
    serve(new Response('x'.repeat(16 * 1024 * 1024 + 1)));
    await expect(loadDingTalk(options)).rejects.toThrow(/16 MiB/);
  });
  it('keeps request details out of network failure messages', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('sensitive upstream details')));
    await expect(loadDingTalk(options)).rejects.toThrow(/^DingTalk request failed\.$/);
  });
  it.each([401, 403, 429, 500])('reports HTTP %i without upstream bodies or credentials', async (status) => {
    serve(new Response('private details ' + options.accessToken, { status }));
    const error = await loadDingTalk({ ...options, maxRetries: 0 }).catch((e) => e);
    expect(error.message).toContain('HTTP ' + status);
    expect(error.message).not.toMatch(/private details|test-only/);
  });
  it.each([
    ['empty field list', [{ value: [] }], /field list/],
    ['reserved column', [{ value: [field('_Record_Id')] }], /Ambiguous/],
    ['case collision', [{ value: [field('A'), field('a')] }], /Ambiguous/],
    ['changed schema', [{ value: columns }, page([record('r', { unknown: 1 })])], /Unexpected/],
    ['invalid amount', [{ value: columns }, page([record('r', { Billed: 'unknown' })])], /invalid numeric/],
    ['duplicate row', [{ value: columns }, page([record('r')], 'p'), page([record('r')])], /Duplicate/],
    ['missing cursor', [{ value: columns }, { records: [record('1')], hasMore: true }], /advance/],
    ['empty nonfinal page', [{ value: columns }, page([], 'p')], /advance/],
    ['repeated cursor', [{ value: columns }, page([record('1')], 'p'), page([record('2')], 'p')], /advance/],
    ['invalid json', [new Response('not JSON')], /Invalid DingTalk JSON/],
    ['unknown page', [{ value: columns }, { records: [] }], /record page/],
  ] as const)('rejects %s', async (_label, responses, pattern) => {
    serve(...responses);
    await expect(loadDingTalk(options)).rejects.toThrow(pattern);
  });
  it('stops at maxRecords instead of silently returning partial totals', async () => {
    const mock = serve({ value: columns }, page([record('1')], 'p'));
    await expect(loadDingTalk({ ...options, maxRecords: 1 })).rejects.toThrow(/limit/);
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it('validates the config and requires a credential before network I/O', async () => {
    const mock = serve();
    for (const bad of [
      { pageSize: 0 },
      { pageSize: 101 },
      { maxRetries: 6 },
      { method: 'POST' },
      { endpoint: 'custom' },
      { baseId: '..' },
      { sheetId: '' },
      { url: 'unrecognized' },
      { operatorId: ' ' },
    ])
      expect(sourceInputSchema.safeParse({ type: 'dingtalk-aitable', options: { ...options, ...bad } }).success).toBe(
        false
      );
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', 'should-not-be-used');
    await expect(loadDingTalk({ ...options, accessToken: undefined } as unknown as typeof options)).rejects.toThrow(
      /accessToken/
    );
    expect(mock).not.toHaveBeenCalled();
  });

  it('rejects a renamed or removed field even if all of its values are blank', async () => {
    serve(columns, page([record('one')]), columns.slice(1));
    await expect(loadDingTalk(options)).rejects.toThrow(/field list changed/);
  });
  it.each([429, 503])('retries HTTP %i without skipping or duplicating records', async (status) => {
    const mock = serve(
      columns,
      page([record('a')], 'p2'),
      new Response(null, { status, headers: { 'Retry-After': '0' } }),
      page([record('b')]),
      columns
    );
    await loadDingTalk({ ...options, maxRetries: 1 });
    expect(mock).toHaveBeenCalledTimes(5);
    expect(mock.mock.calls[2]).toEqual(mock.mock.calls[3]);
  });
  it('does not wait beyond the total deadline', async () => {
    const mock = serve(new Response(null, { status: 429, headers: { 'Retry-After': '600' } }));
    await expect(loadDingTalk({ ...options, timeoutMs: 100 })).rejects.toThrow(/HTTP 429/);
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it('limits retries and never retries permission failures', async () => {
    const denied = serve(new Response(null, { status: 403 }));
    await expect(loadDingTalk(options)).rejects.toThrow(/403/);
    expect(denied).toHaveBeenCalledTimes(1);
    const busy = () => new Response(null, { status: 429, headers: { 'Retry-After': '0' } });
    const limited = serve(busy(), busy());
    await expect(loadDingTalk({ ...options, maxRetries: 1 })).rejects.toThrow(/429/);
    expect(limited).toHaveBeenCalledTimes(2);
  });
  it('bounds an interrupted body by the load deadline', async () => {
    const cancel = vi.fn();
    serve(new Response(new ReadableStream({ cancel })));
    await expect(loadDingTalk({ ...options, timeoutMs: 50 })).rejects.toThrow(/timed out/);
    expect(cancel).toHaveBeenCalledOnce();
  });
  it.each([true, false])('keeps declared types on an empty or all-null sheet (empty=%s)', async (empty) => {
    const fields = [field('due', 'date'), field('amount', 'currency'), field('done', 'checkbox')];
    serve(fields, page(empty ? [] : [record('blank')]), fields);
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect(
        (
          await ava.query(
            'SELECT typeof(max(due)) AS dt,typeof(sum(amount)) AS money_type,typeof(bool_or(done)) AS flag FROM data'
          )
        ).data
      ).toEqual([{ dt: 'TIMESTAMP WITH TIME ZONE', money_type: 'DECIMAL(38,6)', flag: 'BOOLEAN' }]);
    } finally {
      await ava.dispose();
    }
  });
  it('rejects impossible dates', async () => {
    serve([field('day', 'date')], page([record('bad', { day: '2026-02-30' })]));
    await expect(loadDingTalk(options)).rejects.toThrow(/Invalid DingTalk date/);
  });

  it('preserves exact high-precision decimal strings and rejects out-of-precision values', async () => {
    const fields = [field('amount', 'currency'), field('qty', 'number')];
    serve(
      fields,
      page([
        record('r1', { amount: '100000000000000.01', qty: '100000000000000.01' }),
        record('r2', { amount: '100000000000000.02', qty: '100000000000000.02' }),
      ]),
      fields
    );
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect((await ava.query('SELECT _record_id, amount, qty FROM data ORDER BY _record_id')).data).toEqual([
        { _record_id: 'r1', amount: '100000000000000.010000', qty: '100000000000000.010000' },
        { _record_id: 'r2', amount: 100000000000000.02, qty: 100000000000000.02 },
      ]);
      expect(
        (
          await ava.query(
            'SELECT MAX(amount) - MIN(amount) AS diff, COUNT(DISTINCT amount) AS n, CAST(MIN(amount) AS DECIMAL(24,2)) AS min_dec FROM data'
          )
        ).data
      ).toEqual([{ diff: 0.01, n: 2, min_dec: '100000000000000.01' }]);
    } finally {
      await ava.dispose();
    }

    for (const bad of ['1.1234567', '1' + '0'.repeat(32)]) {
      serve([field('amount', 'currency')], page([record('r', { amount: bad })]));
      await expect(loadDingTalk(options)).rejects.toThrow(/DECIMAL\(38,6\)/);
    }
  });

  it('preserves unquoted high-precision JSON numbers without float64 rounding', async () => {
    const fields = [field('amount', 'currency'), field('qty', 'number')];
    const body =
      '{"records":[{"id":"r1","fields":{"amount":9007199254740992,"qty":100000000000000.01}},{"id":"r2","fields":{"amount":9007199254740993,"qty":100000000000000.02}}],"hasMore":false}';
    serve(fields, new Response(body, { headers: { 'content-type': 'application/json' } }), fields);
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect(
        (
          await ava.query(
            'SELECT COUNT(DISTINCT amount) AS n, MAX(amount) - MIN(amount) AS diff, COUNT(DISTINCT qty) AS qn, MAX(qty) - MIN(qty) AS qdiff FROM data'
          )
        ).data
      ).toEqual([{ n: 2, diff: 1, qn: 2, qdiff: 0.01 }]);
    } finally {
      await ava.dispose();
    }
  });

  it('handles unquoted scientific notation without losing numeric equality, precision, or nested JSON types', async () => {
    const fields = [field('amount', 'currency'), field('meta', 'text'), field('ts', 'date')];
    const body =
      '{"records":[{"id":"r1","fields":{"amount":1e3,"meta":{"v":1e3},"ts":1.7e12}},{"id":"r2","fields":{"amount":1000,"meta":{"v":"1e3"},"ts":1700000000000}},{"id":"r3","fields":{"amount":1e-6,"meta":{"v":0}}}],"hasMore":false}';
    serve(fields, new Response(body, { headers: { 'content-type': 'application/json' } }), fields);
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options: { ...options, pageSize: 3 } });
      expect(
        (
          await ava.query(
            "SELECT COUNT(DISTINCT amount) FILTER (WHERE _record_id IN ('r1','r2')) AS eq_n, MIN(amount) FILTER (WHERE _record_id = 'r3') AS tiny, COUNT(DISTINCT meta) AS meta_groups FROM data"
          )
        ).data
      ).toEqual([{ eq_n: 1, tiny: 0.000001, meta_groups: 3 }]);
      expect(
        (await ava.query("SELECT meta FROM data WHERE _record_id IN ('r1','r2') ORDER BY _record_id")).data
      ).toEqual([{ meta: '{"v":1e3}' }, { meta: '{"v":"1e3"}' }]);
      expect(
        (
          await ava.query(
            "SELECT _record_id, epoch_ms(ts) AS ms FROM data WHERE _record_id IN ('r1','r2') ORDER BY _record_id"
          )
        ).data
      ).toEqual([
        { _record_id: 'r1', ms: 1700000000000 },
        { _record_id: 'r2', ms: 1700000000000 },
      ]);
    } finally {
      await ava.dispose();
    }

    const tooFine = '{"records":[{"id":"r1","fields":{"amount":1e-7}}],"hasMore":false}';
    serve([field('amount', 'currency')], new Response(tooFine, { headers: { 'content-type': 'application/json' } }));
    await expect(loadDingTalk(options)).rejects.toThrow(/DECIMAL\(38,6\)/);

    const subMsTs = '{"records":[{"id":"r1","fields":{"ts":1700000000000.5}}],"hasMore":false}';
    serve([field('ts', 'date')], new Response(subMsTs, { headers: { 'content-type': 'application/json' } }));
    await expect(loadDingTalk(options)).rejects.toThrow(/milliseconds/);

    const tooBigTs = '{"records":[{"id":"r1","fields":{"ts":1e40}}],"hasMore":false}';
    serve([field('ts', 'date')], new Response(tooBigTs, { headers: { 'content-type': 'application/json' } }));
    await expect(loadDingTalk(options)).rejects.toThrow(/Invalid DingTalk date/);
  });

  it('does not collide when a real field name matches the internal raw-number marker (escaped or unescaped)', async () => {
    const fields = [field('amount', 'currency'), field('__avaRawNum__', 'text', 'f_marker')];
    for (const keyToken of ['\\u005f_avaRawNum__', '__avaRawNum__']) {
      const body = `{"records":[{"id":"r1","fields":{"amount":1e3}},{"id":"r2","fields":{"${keyToken}":"West"}}],"hasMore":false}`;
      serve(fields, new Response(body, { headers: { 'content-type': 'application/json' } }), fields);
      const ava = new AVA({ llm: { model: 'offline' } });
      try {
        await ava.source({ type: 'dingtalk-aitable', options });
        expect(
          (await ava.query('SELECT _record_id, amount, "__avaRawNum__" AS label FROM data ORDER BY _record_id')).data
        ).toEqual([
          { _record_id: 'r1', amount: 1000, label: null },
          { _record_id: 'r2', amount: null, label: 'West' },
        ]);
      } finally {
        await ava.dispose();
      }
    }
  });

  it('rejects non-zero sub-millisecond timestamps while accepting exact millisecond values', async () => {
    for (const bad of ['2026-12-01T10:00:00.123199Z', '2026-12-01T10:00:00.123456Z']) {
      serve([field('ts', 'date')], page([record('r', { ts: bad })]));
      await expect(loadDingTalk(options)).rejects.toThrow(/milliseconds/);
    }
    const fields = [field('ts', 'date')];
    serve(fields, page([record('r', { ts: '2026-12-01T10:00:00.123000Z' })]), fields);
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect((await ava.query('SELECT epoch_ms(ts) AS ms FROM data')).data).toEqual([
        { ms: Date.parse('2026-12-01T10:00:00.123Z') },
      ]);
    } finally {
      await ava.dispose();
    }
  });

  it('preserves a __proto__ column identically whether keyed by field ID or field name', async () => {
    const fields = [field('__proto__', 'text', 'f_proto')];
    const body =
      '{"records":[{"id":"by_name","fields":{"__proto__":"from-name"}},{"id":"by_id","fields":{"f_proto":"from-id"}}],"hasMore":false}';
    serve(fields, new Response(body, { headers: { 'content-type': 'application/json' } }), fields);
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect((await ava.query('SELECT _record_id, "__proto__" FROM data ORDER BY _record_id')).data).toEqual([
        Object.fromEntries([
          ['_record_id', 'by_id'],
          ['__proto__', 'from-id'],
        ]),
        Object.fromEntries([
          ['_record_id', 'by_name'],
          ['__proto__', 'from-name'],
        ]),
      ]);
    } finally {
      await ava.dispose();
    }
  });
});
