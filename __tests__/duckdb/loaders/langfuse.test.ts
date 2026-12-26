import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';

import type { LangfuseSourceOptions } from '../../../src';

const base = 'https://us.cloud.langfuse.com';
const project = 'test-project';
const secret = 'test-secret';
const credentials = { baseUrl: base, projectId: project, secretKey: secret };
const fromStartTime = '2026-11-01T00:00:00.000Z';
const toStartTime = '2026-11-08T00:00:00.000Z';
const generation = {
  id: 'a',
  traceId: 'trace-1',
  projectId: project,
  type: 'GENERATION',
  startTime: '2026-11-03T00:00:00.000Z',
  endTime: '2026-11-03T00:00:01.000Z',
  model: 'demo-a',
  level: 'DEFAULT',
  usageDetails: { total: 120 },
  input: 'private prompt',
  output: 'private response',
  metadata: { user: 'private user' },
};

function page(data: unknown[], cursor?: string) {
  return Response.json({ data, meta: { cursor } });
}

describe('Langfuse Cloud source', () => {
  let ava: AVA;
  const requests: Request[] = [];
  const responses: Response[] = [];

  beforeEach(() => {
    ava = new AVA({ llm: { model: 'offline' } });
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (url, init) => {
        requests.push(new Request(url, init));
        const response = responses.shift();
        if (!response) throw new Error('Unexpected fetch');
        return response;
      })
    );
  });

  afterEach(async () => {
    requests.length = 0;
    responses.length = 0;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await ava.dispose();
  });

  function load(options: Partial<LangfuseSourceOptions> = {}) {
    return ava.source({ type: 'langfuse', options: { ...credentials, fromStartTime, toStartTime, ...options } });
  }

  it('reads one fixed seven-day window across short and empty pages, keeping only the requested columns', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(toStartTime));
    responses.push(
      page([{ ...generation, usageDetails: null }], 'a+/='),
      page([], 'next'),
      page([generation, { ...generation, traceId: 'trace-2' }])
    );
    await ava.source({ type: 'langfuse', options: { ...credentials, pageSize: 2, maxRecords: 2 } });

    expect(requests).toHaveLength(3);
    requests.forEach((request, index) => {
      const url = new URL(request.url);
      expect(url.origin + url.pathname).toBe(base + '/api/public/v2/observations');
      expect(request.method).toBe('GET');
      expect(request.redirect).not.toBe('follow');
      expect(request.headers.get('authorization')).toBe('Bearer ' + secret);
      expect(request.headers.get('langfuse-project-id')).toBe(project);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        fromStartTime,
        toStartTime,
        type: 'GENERATION',
        fields: 'core,basic,model,usage',
        limit: '2',
        ...(index ? { cursor: index === 1 ? 'a+/=' : 'next' } : {}),
      });
    });
    const { models } = await ava.schema();
    expect(models.map((table) => table.name)).toEqual(['generations']);
    expect(models[0].columns.map((column) => column.name).sort()).toEqual([
      'end_time',
      'level',
      'model',
      'start_time',
      'total_tokens',
    ]);
    const result = await ava.query(`SELECT count(*) AS calls, sum(total_tokens) AS tokens,
      min(strftime(start_time, '%Y-%m-%d %H:%M:%S')) AS first_start,
      max(strftime(end_time, '%Y-%m-%d %H:%M:%S')) AS last_end FROM generations`);
    expect(result.data).toEqual([
      { calls: 2, tokens: 240, first_start: '2026-11-03 00:00:00', last_end: '2026-11-03 00:00:01' },
    ]);
  });

  it('isolates two generations tables in their named source schemas', async () => {
    responses.push(page([generation]), page([{ ...generation, model: 'demo-b' }]));
    const options = { ...credentials, fromStartTime, toStartTime };
    await ava.source([
      { name: 'prod', type: 'langfuse', options },
      { name: 'test run', type: 'langfuse', options },
    ]);
    expect((await ava.schema()).models.map((table) => table.name)).toEqual([
      'prod.generations',
      'test run.generations',
    ]);
    const result = await ava.query(`SELECT a.model AS deployed, b.model AS candidate
      FROM prod.generations a CROSS JOIN "test run".generations b`);
    expect(result.data).toEqual([{ deployed: 'demo-a', candidate: 'demo-b' }]);
  });

  it('distinguishes zero from missing usage and excludes unknown levels from the error-rate denominator', async () => {
    responses.push(
      page([
        generation,
        { ...generation, id: 'b', level: 'ERROR', usageDetails: {} },
        { ...generation, id: 'c', level: null, usageDetails: { total: 0 } },
        { ...generation, id: 'd', model: "model's name", level: null, endTime: null, usageDetails: null },
      ])
    );
    await load();
    const result =
      await ava.query(`SELECT model, sum(total_tokens) AS tokens, count(*) - count(total_tokens) AS missing,
      count(*) AS calls, count(*) FILTER (WHERE level = 'ERROR') AS errors, count(*) - count(level) AS unknown_levels,
      100.0 * count(*) FILTER (WHERE level = 'ERROR') / nullif(count(level), 0) AS error_pct
      FROM generations GROUP BY model ORDER BY model`);
    expect(result.data).toEqual([
      { model: 'demo-a', tokens: 120, missing: 1, calls: 3, errors: 1, unknown_levels: 1, error_pct: 50 },
      { model: "model's name", tokens: null, missing: 1, calls: 1, errors: 0, unknown_levels: 1, error_pct: null },
    ]);
  });

  it('uses the reported token total without adding or inferring it from usage details', async () => {
    responses.push(
      page([
        { ...generation, usageDetails: { input: 20, output: 7, total: 27 } },
        { ...generation, id: 'b', usageDetails: { input: 10, output: 5 } },
      ])
    );
    await load();
    const result = await ava.query('SELECT total_tokens FROM generations ORDER BY total_tokens NULLS LAST');
    expect(result.data).toEqual([{ total_tokens: 27 }, { total_tokens: null }]);
  });

  it('keeps empty model names separate from null and omitted names when grouping', async () => {
    responses.push(
      page([
        { ...generation, model: '', usageDetails: { total: 10 } },
        { ...generation, id: 'b', model: null, usageDetails: { total: 20 } },
        { ...generation, id: 'c', model: undefined, usageDetails: {} },
      ])
    );
    await load();
    const result = await ava.query(`SELECT model, count(*) AS calls, sum(total_tokens) AS tokens
      FROM generations GROUP BY model ORDER BY model NULLS LAST`);
    expect(result.data).toEqual([
      { model: '', calls: 1, tokens: 10 },
      { model: null, calls: 2, tokens: 20 },
    ]);
  });

  it('normalizes timezone offsets and retains the inclusive start boundary', async () => {
    const since = '2026-11-01T08:00:00+08:00';
    responses.push(page([{ ...generation, startTime: since, endTime: null, model: null }]));
    await load({ fromStartTime: since });
    expect(new URL(requests[0].url).searchParams.get('fromStartTime')).toBe(fromStartTime);
    expect(
      (await ava.query("SELECT strftime(start_time, '%Y-%m-%d %H:%M:%S') AS ts, end_time, model FROM generations")).data
    ).toEqual([{ ts: '2026-11-01 00:00:00', end_time: null, model: null }]);
  });

  it('creates a queryable typed table even for an empty project', async () => {
    responses.push(page([]));
    await load();
    expect((await ava.query('SELECT count(*) AS calls, sum(total_tokens) AS tokens FROM generations')).data).toEqual([
      { calls: 0, tokens: null },
    ]);
  });

  it.each(['projectId', 'secretKey', 'baseUrl'])('requires %s before fetching', async (name) => {
    await expect(load({ [name]: undefined })).rejects.toThrow(name);
    expect(requests).toHaveLength(0);
  });

  it.each([base + '.example.org', base + '@example.org', 'http://cloud.langfuse.com', base + '/other'])(
    'does not send credentials to %s',
    async (baseUrl) => {
      await expect(load({ baseUrl })).rejects.toThrow();
      expect(requests).toHaveLength(0);
    }
  );

  it('does not round a sub-millisecond window boundary down', async () => {
    await expect(load({ fromStartTime: '2026-11-01T00:00:00.0009Z' })).rejects.toThrow(/millisecond/);
    expect(requests).toHaveLength(0);
  });

  it('rejects a reversed time range before fetching', async () => {
    await expect(load({ fromStartTime: toStartTime, toStartTime: fromStartTime })).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });

  it.each([302, 401, 403, 429])(
    'reports HTTP %i without leaking upstream content or following redirects',
    async (status) => {
      responses.push(
        new Response(secret, { status, headers: { Location: 'https://example.org', 'Retry-After': '120' } })
      );
      const task = load();
      await expect(task).rejects.toThrow(String(status));
      await expect(task).rejects.not.toThrow(secret);
      if (status === 429) await expect(task).rejects.toThrow('120s');
      expect(requests).toHaveLength(1);
    }
  );

  it('does not surface credentials from a network exception', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Authorization: Bearer ' + secret)));
    const task = load();
    await expect(task).rejects.toThrow(/network/i);
    await expect(task).rejects.not.toThrow(secret);
  });

  it('cancels an oversized stream before parsing an unbounded body', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(16 * 1024 * 1024 + 1));
      },
      cancel,
    });
    responses.push(new Response(stream));
    await expect(load()).rejects.toThrow(/16 MiB/);
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });

  it('counts response bytes across pages against the 64 MiB load budget', async () => {
    const pad = 'x'.repeat(13 * 1024 * 1024);
    for (let i = 0; i < 5; i++) {
      responses.push(Response.json({ data: [], meta: { cursor: `page-${i}` }, pad }));
    }
    await expect(load()).rejects.toThrow(/64 MiB/);
    expect(requests).toHaveLength(5);
  });

  it('stops after 1000 pages', async () => {
    for (let i = 0; i < 1000; i++) responses.push(page([], `cursor-${i}`));
    await expect(load()).rejects.toThrow(/1000 pages/);
    expect(requests).toHaveLength(1000);
  });

  it('preserves a model name split across UTF-8 chunks', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ data: [{ ...generation, model: '百灵' }], meta: {} }));
    const split = bytes.findIndex((byte) => byte >= 0x80) + 1;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, split));
        controller.enqueue(bytes.subarray(split));
        controller.close();
      },
    });
    responses.push(new Response(stream));
    await load();
    expect((await ava.query('SELECT model FROM generations')).data).toEqual([{ model: '百灵' }]);
    expect(stream.locked).toBe(false);
  });

  it('attempts cancellation on invalid UTF-8 and preserves the decode error if cancellation rejects', async () => {
    const cancel = vi.fn().mockRejectedValue(new Error(secret));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(0xff));
      },
      cancel,
    });
    responses.push(page([generation], 'next'), new Response(stream));
    const task = load();
    await expect(task).rejects.toThrow(/Invalid UTF-8/);
    await expect(task).rejects.not.toThrow(secret);
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    await expect(ava.schema()).rejects.toThrow('No data loaded');
  });

  it('rejects a truncated UTF-8 sequence at the end of the response', async () => {
    responses.push(new Response(Uint8Array.of(0xe2, 0x82)));
    await expect(load()).rejects.toThrow(/Invalid UTF-8/);
  });

  it('does not publish a partial result when a cursor repeats', async () => {
    responses.push(page([generation], 'a'), page([], 'a'));
    await expect(load()).rejects.toThrow(/cursor/i);
    expect(requests).toHaveLength(2);
    await expect(ava.schema()).rejects.toThrow('No data loaded');
  });

  it('rejects a page larger than requested even when the total is under maxRecords', async () => {
    responses.push(page([generation, { ...generation, id: 'b' }]));
    await expect(load({ pageSize: 1, maxRecords: 10 })).rejects.toThrow(/pageSize/);
    await expect(ava.schema()).rejects.toThrow('No data loaded');
  });

  it('fails instead of truncating a snapshot over maxRecords', async () => {
    responses.push(page([generation], 'a'), page([{ ...generation, id: 'b' }]));
    await expect(load({ maxRecords: 1 })).rejects.toThrow(/maxRecords/i);
  });

  it.each([
    { data: [generation] },
    { data: null, meta: {} },
    { data: [], meta: { cursor: 7 } },
    { data: [{ ...generation, type: 'SPAN' }], meta: {} },
    { data: [{ ...generation, startTime: toStartTime, endTime: null }], meta: {} },
    { data: [{ ...generation, projectId: 'other' }], meta: {} },
    { data: [{ ...generation, usageDetails: { total: -1 } }], meta: {} },
  ])('rejects invalid pages and out-of-scope observations (case %#)', async (body) => {
    responses.push(Response.json(body));
    await expect(load()).rejects.toThrow();
    expect(requests).toHaveLength(1);
  });

  it('aborts an in-flight request at the load deadline', async () => {
    vi.stubGlobal(
      'fetch',
      (_url: URL, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    );
    await expect(load({ timeoutMs: 20 })).rejects.toThrow(/timeout|timed out/i);
  });
});
