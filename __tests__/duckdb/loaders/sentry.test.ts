import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { readIssues } from '../../../src/duckdb/loaders/sentry/read';

import type { SentrySourceOptions } from '../../../src';

const options = { organization: 'ava-demo', projectId: '123', token: 'fake-token' };
const endpoint = 'https://sentry.io/api/0/organizations/ava-demo/issues/';
const issue = {
  id: '9007199254740993',
  shortId: 'APP-1',
  project: { id: '123' },
  level: 'error',
  status: 'unresolved',
  count: '3',
  userCount: 2,
  firstSeen: '2026-12-20T12:00:00.999123+08:00',
  lastSeen: '2026-12-20T05:00:00Z',
  title: 'private',
  assignedTo: { email: 'private' },
};
const next = '<?cursor=abc>; rel="next"; results="true"; cursor="abc"';
const end = '<?cursor=end>; rel="next"; results="false"';
const page = (rows: unknown[], link = end) => Response.json(rows, { headers: { link } });

describe('Sentry Cloud issues', () => {
  let ava: AVA;
  const fetchPage = vi.fn<typeof fetch>();

  beforeEach(() => {
    ava = new AVA({ llm: { model: 'offline' } });
    vi.stubGlobal('fetch', fetchPage);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    fetchPage.mockReset();
    await ava.dispose();
  });

  function load(overrides: Partial<SentrySourceOptions> = {}) {
    return ava.source({ type: 'sentry', options: { ...options, ...overrides } });
  }

  it('follows results across empty pages, preserving scope, precision and one row per issue', async () => {
    const link =
      '<' +
      endpoint +
      '?project=123&query=&limit=2&cursor=a%2Bb>; title="Issues, page 2; next"; rel=next; results=true';
    fetchPage
      .mockResolvedValueOnce(page([issue], link))
      .mockResolvedValueOnce(page([], next))
      .mockResolvedValueOnce(
        page(
          [
            { ...issue, count: '4' },
            { ...issue, id: '2', status: 'resolved', userCount: 0 },
          ],
          end
        )
      );
    await load({ pageSize: 2, maxRecords: 2 });
    expect(fetchPage).toHaveBeenCalledTimes(3);
    fetchPage.mock.calls.forEach(([input, init], i) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      expect(url.origin + url.pathname).toBe(endpoint);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        project: '123',
        query: '',
        limit: '2',
        ...(i ? { cursor: i === 1 ? 'a+b' : 'abc' } : {}),
      });
      expect(request.method).toBe('GET');
      expect(request.redirect).toBe('error');
      expect(request.headers.get('authorization')).toBe('Bearer fake-token');
      expect(init?.signal).toBe(fetchPage.mock.calls[0][1]?.signal);
    });
    const result = await ava.query(
      "SELECT issue_id, event_count, user_count, strftime(first_seen, '%H:%M:%S.%f') AS utc FROM issues ORDER BY issue_id"
    );
    expect(result.data).toEqual([
      { issue_id: '2', event_count: 3, user_count: 0, utc: '04:00:00.999123' },
      { issue_id: issue.id, event_count: 4, user_count: 2, utc: '04:00:00.999123' },
    ]);
  });

  it('keeps wide counts exact in SQL and distinguishes null from zero', async () => {
    fetchPage.mockResolvedValueOnce(
      page([
        { ...issue, count: '9223372036854775807', userCount: null },
        { ...issue, id: '2', count: null, userCount: 0 },
      ])
    );
    await load();
    expect(
      (
        await ava.query(
          'SELECT max(event_count)::VARCHAR AS n, count(event_count) AS known, avg(user_count) AS users, count(user_count) AS present FROM issues'
        )
      ).data
    ).toEqual([{ n: '9223372036854775807', known: 1, users: 0, present: 1 }]);
  });

  it('keeps a typed, minimal schema even when empty', async () => {
    fetchPage.mockResolvedValueOnce(page([]));
    await load();
    const { models } = await ava.schema();
    expect(models.map((m) => m.name)).toEqual(['issues']);
    expect(Object.fromEntries(models[0].columns.map((c) => [c.name, c.type]))).toEqual({
      issue_id: 'VARCHAR',
      short_id: 'VARCHAR',
      project_id: 'VARCHAR',
      status: 'VARCHAR',
      level: 'VARCHAR',
      event_count: 'BIGINT',
      user_count: 'BIGINT',
      first_seen: 'TIMESTAMP',
      last_seen: 'TIMESTAMP',
    });
    expect((await ava.query('SELECT count(*) AS n FROM issues')).data).toEqual([{ n: 0 }]);
  });

  it.each([
    { organization: 'https://example.org' },
    { projectId: '1.5' },
    { token: ' ' },
    { token: 'two parts' },
    { maxRecords: 50001 },
    { pageSize: 0 },
    { timeoutMs: 0 },
  ])('validates SDK options before requesting data %#', async (overrides) => {
    await expect(load(overrides)).rejects.toThrow();
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it.each([
    { count: '-1' },
    { count: '2.2' },
    { count: '9223372036854775808' },
    { userCount: false },
    { userCount: Number.MAX_SAFE_INTEGER + 1 },
    { lastSeen: '2026-02-30T12:00:00Z' },
    { level: 3 },
    { status: ' ' },
    { shortId: '\t' },
    { project: { id: '456' } },
  ])('rejects invalid or out-of-scope rows %#', async (patch) => {
    fetchPage.mockResolvedValueOnce(page([{ ...issue, ...patch }]));
    await expect(readIssues(options)).rejects.toThrow(/issue fields|unexpected project/);
  });

  it.each([
    '<>; rel=next; results=true',
    '<?cursor=x>; rel=next',
    '<?cursor=x>; rel=next; results=maybe',
    '<https://example.org/?cursor=x>; rel=next; results=true',
    '</other?cursor=x>; rel=next; results=true',
    '<?cursor=a&cursor=b>; rel=next; results=true',
    '<?cursor=a>; rel=next; results=true; cursor="b"',
    '<?cursor=a&project=123&project=123>; rel=next; results=true',
    '<?cursor=a&project=456>; rel=next; results=true',
    '<?cursor=a&query=is:resolved>; rel=next; results=true',
    '<?cursor=a&token=x>; rel=next; results=true',
    '<?cursor=a>; title="foo; rel=next"; rel=previous; results=true',
    next + ', ' + next,
  ])('refuses ambiguous pagination before another request %#', async (link) => {
    fetchPage.mockResolvedValueOnce(page([issue], link));
    await expect(readIssues(options)).rejects.toThrow(/pagination/);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2])('requires an explicit end marker with page size %i', async (pageSize) => {
    fetchPage.mockResolvedValueOnce(Response.json([issue]));
    await expect(load({ pageSize })).rejects.toThrow(/pagination link/);
  });

  it('rejects a broken continuation and can retry without exposing partial rows', async () => {
    fetchPage.mockResolvedValueOnce(page([issue], next)).mockResolvedValueOnce(Response.json([]));
    await expect(load()).rejects.toThrow(/pagination link/);
    fetchPage.mockResolvedValueOnce(page([{ ...issue, id: '2' }]));
    await load();
    expect((await ava.query('SELECT issue_id FROM issues')).data).toEqual([{ issue_id: '2' }]);
  });

  it('uses the explicit end marker even when the last page is full', async () => {
    fetchPage.mockResolvedValueOnce(page([issue], end));
    await load({ pageSize: 1 });
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('handles both relations in the same Sentry header and preserves encoded cursor values', async () => {
    const link =
      '<?cursor=0:0:1>; rel="previous"; results="false"; cursor="0:0:1", ' +
      '<?cursor=0%3A2%3A0>; rel="next"; results="true"; cursor="0:2:0"';
    fetchPage.mockResolvedValueOnce(page([issue], link)).mockResolvedValueOnce(page([], end));
    await load();
    expect(new URL(String(fetchPage.mock.calls[1][0])).searchParams.get('cursor')).toBe('0:2:0');
  });

  it('rejects malformed and oversized pages', async () => {
    fetchPage.mockResolvedValueOnce(new Response('not JSON')).mockResolvedValueOnce(page([issue, issue]));
    await expect(readIssues(options)).rejects.toThrow('invalid JSON');
    await expect(readIssues({ ...options, pageSize: 1 })).rejects.toThrow('invalid issues page');
  });

  it('fails the whole load on a repeated cursor', async () => {
    fetchPage.mockResolvedValueOnce(page([issue], next)).mockResolvedValueOnce(page([], next));
    await expect(load()).rejects.toThrow(/repeated/);
  });

  it('fails instead of silently truncating the snapshot', async () => {
    fetchPage.mockResolvedValueOnce(page([issue], next)).mockResolvedValueOnce(page([{ ...issue, id: '2' }], end));
    await expect(load({ maxRecords: 1 })).rejects.toThrow(/maxRecords/);
  });

  it.each([206, 302, 401, 403, 404, 429, 500])('reports HTTP %i without echoing response content', async (status) => {
    fetchPage.mockResolvedValueOnce(new Response('fake-token', { status, statusText: 'fake-token' }));
    const result = readIssues(options);
    await expect(result).rejects.toThrow('Sentry: HTTP ' + status + '.');
    await expect(result).rejects.not.toThrow('fake-token');
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('cancels a rate-limited response and shows only a numeric retry delay', async () => {
    const cancel = vi.fn();
    for (const retry of ['30', 'fake-token']) {
      const body = new ReadableStream({ cancel });
      fetchPage.mockResolvedValueOnce(new Response(body, { status: 429, headers: { 'retry-after': retry } }));
      await expect(readIssues(options)).rejects.toThrow(retry === '30' ? /Retry after 30s\.$/ : /Retry later\.$/);
    }
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('masks transport errors and does not return partial data', async () => {
    fetchPage.mockResolvedValueOnce(page([issue], next)).mockRejectedValueOnce(new Error(options.token));
    await expect(readIssues(options)).rejects.toThrow(
      'Sentry: could not read issues. Check network connectivity and response encoding.'
    );
  });

  it('aborts a stalled request', async () => {
    fetchPage.mockImplementationOnce(
      (_, init) =>
        new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    );
    await expect(readIssues({ ...options, timeoutMs: 10 })).rejects.toThrow(/timed out/);
  });

  it('applies the same deadline while streaming the body and releases the reader on abort', async () => {
    let body: ReadableStream | undefined;
    fetchPage.mockImplementationOnce(async (_, init) => {
      body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('['));
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
        },
      });
      return new Response(body);
    });
    await expect(readIssues({ ...options, timeoutMs: 10 })).rejects.toThrow(/timed out/);
    expect(body?.locked).toBe(false);
  });

  it('decodes split UTF-8 sequences and rejects invalid bytes without substitution', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify([{ ...issue, shortId: '支付-1' }]));
    const split = bytes.findIndex((b) => b >= 128) + 1;
    const body = new ReadableStream({
      start(c) {
        c.enqueue(bytes.slice(0, split));
        c.enqueue(bytes.slice(split));
        c.close();
      },
    });
    fetchPage.mockResolvedValueOnce(new Response(body, { headers: { link: end } }));
    expect((await readIssues(options))[0].short_id).toBe('支付-1');
    expect(body.locked).toBe(false);
    bytes[split] = 255;
    fetchPage.mockResolvedValueOnce(new Response(bytes, { headers: { link: end } }));
    await expect(readIssues(options)).rejects.toThrow(/encoding/);
  });

  it('enforces the cumulative byte limit even across empty pages', async () => {
    const bytes = new Uint8Array(16 * 1024 * 1024).fill(32);
    bytes.set([91, 93]); // [] padded with JSON whitespace
    const paddedPage = new Blob([bytes]);
    for (let i = 0; i < 4; i++) {
      const link = '<?cursor=' + i + '>; rel=next; results=true';
      fetchPage.mockResolvedValueOnce(new Response(paddedPage, { headers: { link } }));
    }
    fetchPage.mockResolvedValueOnce(page([]));
    await expect(readIssues(options)).rejects.toThrow(/64 MiB/);
    expect(fetchPage).toHaveBeenCalledTimes(5);
  });

  it('cancels oversized response streams', async () => {
    const cancel = vi.fn();
    fetchPage.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(16 * 1024 * 1024 + 1));
          },
          cancel,
        })
      )
    );
    await expect(readIssues(options)).rejects.toThrow(/16 MiB/);
    expect(cancel).toHaveBeenCalled();
  });
});
