import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { run } from '../../../src/cli/commands/source';
import { createSession } from '../../../src/cli/session/client';
import { sourceInputSchema } from '../../../src/contracts';
import { loadDingTalk } from '../../../src/duckdb/loaders/dingtalk-aitable';

vi.mock('../../../src/cli/session/client', () => ({ createSession: vi.fn() }));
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

describe('DingTalk AI Table', () => {
  it('uses only the two read endpoints and reconciles partial payments across three pages', async () => {
    const csv = readFileSync(join(__dirname, '../../../examples/dingtalk-aitable/orders.csv'), 'utf8');
    const orders = csv
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((line) => {
        const [OrderId, Region, Billed, Paid, Period, Product] = line.split(',');
        return record(OrderId, { OrderId, Region, Period, Product, fBilled: Number(Billed), Paid });
      });
    const mock = serve(
      { value: columns },
      page(orders.slice(0, 2), 'p2'),
      page(orders.slice(2, 4), 'p3'),
      page(orders.slice(4))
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
      expect(
        (
          await ava.query(
            'SELECT OrderId AS invoice, Billed-Paid AS balance FROM data WHERE Billed>Paid ORDER BY balance DESC LIMIT 2'
          )
        ).data
      ).toEqual([
        { invoice: 'AVA-002', balance: 650 },
        { invoice: 'AVA-003', balance: 600 },
      ]);
    } finally {
      await ava.dispose();
    }
  });

  it.each([true, false])('preserves nullable types, literal names and structured values (empty=%s)', async (empty) => {
    const fields = [field('备注"栏'), field('ok', 'checkbox'), field('total', 'number'), field('tags', 'multiSelect')];
    serve({ value: fields }, page(empty ? [] : [record('one', { '备注"栏': '001', ok: false, tags: ['a', 'b'] })]));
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
    serve(fields, page([record('row1', { when_at: 0, owner: [{ uid: 'u1' }], state: 'Open' })]));
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'dingtalk-aitable', options });
      expect((await ava.query('SELECT * FROM data')).data).toEqual([
        { _record_id: 'row1', when_at: '1970-01-01T00:00:00.000Z', owner: '[{"uid":"u1"}]', state: 'Open' },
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
    const error = await loadDingTalk(options).catch((e) => e);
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
      { baseId: '..' },
      { sheetId: '' },
      { url: 'unrecognized' },
      { operatorId: ' ' },
    ])
      expect(sourceInputSchema.safeParse({ type: 'dingtalk-aitable', options: { ...options, ...bad } }).success).toBe(
        false
      );
    await expect(loadDingTalk({ ...options, accessToken: undefined })).rejects.toThrow(/token/);
    expect(mock).not.toHaveBeenCalled();
  });
  it('reads the CLI token from the environment and rejects non-DuckDB sessions', async () => {
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', 'test-env');
    const input = '@' + join(__dirname, '../../../examples/dingtalk-aitable/source.json');
    await expect(run([input], { engine: 'python' })).rejects.toThrow(/duckdb/);
    await run([input], { engine: 'duckdb' });
    expect(vi.mocked(createSession).mock.calls[0][0].options).toMatchObject({ accessToken: 'test-env' });
  });
});
