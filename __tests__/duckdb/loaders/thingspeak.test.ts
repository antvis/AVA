import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AVA, sourceInputSchema } from '../../../src';
import { sourceCLI } from '../../fixtures/source-cli';

const feed = { entry_id: 1, created_at: '2026-12-01T00:00:00Z', field2: '0' };
const fixture = {
  channel: { id: 9, field2: 'Temperature' },
  feeds: [{ ...feed, entry_id: 2, created_at: '2026-12-01T00:00:00.123Z', field2: '2' }, feed],
};

describe('ThingSpeak CLI', () => {
  const config = (options: object = {}) => ({ type: 'thingspeak', options: { channelId: 9, ...options } });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('only reads a key when explicitly selected', async () => {
    vi.stubEnv('THINGSPEAK_READ_API_KEY', 'fixture');
    expect(await sourceCLI(['@source.json'], {}, config())).toEqual([config()]);
    expect(await sourceCLI(['-'], {}, config({ readApiKeyEnv: 'THINGSPEAK_READ_API_KEY' }))).toEqual([
      config({ readApiKey: 'fixture' }),
    ]);
  });
  it('rejects unrelated or missing secrets, inline keys and incompatible engines', async () => {
    vi.stubEnv('UNRELATED_API_KEY', 'fixture');
    vi.stubEnv('THINGSPEAK_TEST_KEY', undefined);
    await expect(sourceCLI(['-'], {}, config({ readApiKeyEnv: 'UNRELATED_API_KEY' }))).rejects.toThrow(/readApiKeyEnv/);
    await expect(sourceCLI(['-'], {}, config({ readApiKeyEnv: 'THINGSPEAK_TEST_KEY' }))).rejects.toThrow(/empty/);
    await expect(sourceCLI(['-'], {}, config({ readApiKey: 'fixture' }))).rejects.toThrow(/readApiKey/);
    await expect(sourceCLI(['-'], { engine: 'python' }, config())).rejects.toThrow(/duckdb/);
  });
});

describe('ThingSpeak snapshot', () => {
  let ava: AVA;
  const http = vi.fn<typeof fetch>();
  beforeEach(() => {
    ava = new AVA({ llm: { model: 'offline' } });
    vi.stubGlobal('fetch', http);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    http.mockReset();
    await ava.dispose();
  });
  const load = (options = {}) => ava.source({ type: 'thingspeak', options: { channelId: 9, ...options } });

  it('sorts readings by time without losing milliseconds or zero values', async () => {
    http.mockResolvedValue(Response.json(fixture));
    await load();
    const [[url, init]] = http.mock.calls;
    expect(String(url)).toBe('https://api.thingspeak.com/channels/9/feeds.json?results=100');
    expect(new Request(url, init).method).toBe('GET');
    expect(init?.redirect).toBe('error');

    const rows = await ava.query('SELECT entry_id, millisecond(created_at) AS ms, field2 FROM thingspeak_feeds');
    expect(rows.data).toEqual([
      { entry_id: 1, ms: 0, field2: 0 },
      { entry_id: 2, ms: 123, field2: 2 },
    ]);
    expect(http).toHaveBeenCalledTimes(1);
  });

  it('retains empty schemas and channel labels', async () => {
    const label = "Sensor's label; DROP TABLE thingspeak_feeds";
    http.mockResolvedValue(Response.json({ channel: { id: 9, field2: label }, feeds: [] }));
    await load({ readApiKey: 'fixture-only' });
    expect(new URL(String(http.mock.calls[0][0])).searchParams.get('api_key')).toBe('fixture-only');
    expect((await ava.query('SELECT * FROM thingspeak_fields')).data).toEqual([{ field: 'field2', label }]);
    const feeds = await ava.query('SELECT * FROM thingspeak_feeds');
    expect(feeds.schema).toHaveLength(11);
    expect(feeds.data).toEqual([]);
  });

  it('normalizes offsets and preserves negative decimals, nulls and tied timestamps', async () => {
    http.mockResolvedValue(
      Response.json({
        ...fixture,
        feeds: [
          {
            ...feed,
            entry_id: 2,
            created_at: '2026-12-01T02:00:00+02:00',
            field1: ' ',
            field2: '-1.25',
            field3: '1e999',
          },
          feed,
        ],
      })
    );
    await load();
    expect(
      (await ava.query('SELECT entry_id,field1,field2,field3 FROM thingspeak_feeds ORDER BY created_at,entry_id')).data
    ).toEqual([
      { entry_id: 1, field1: null, field2: 0, field3: null },
      { entry_id: 2, field1: null, field2: -1.25, field3: null },
    ]);

    expect((await ava.query('SELECT count(DISTINCT created_at) AS n FROM thingspeak_feeds')).data).toEqual([{ n: 1 }]);
  });

  it.each([
    { channelId: 0 },
    { channelId: 1.5 },
    { channelId: 2 ** 53 },
    { results: 0 },
    { results: 8001 },
    { results: 1.1 },
    { url: 'https://example.com' },
  ])('rejects invalid options before HTTP (case %#)', async (options) => {
    await expect(load(options)).rejects.toThrow();
    expect(http).not.toHaveBeenCalled();
  });
  it.each([1, 8000])('accepts results=%i', (results) => {
    expect(sourceInputSchema.parse({ type: 'thingspeak', options: { channelId: 1, results } }).options).toMatchObject({
      results,
    });
  });

  it.each([
    [206, 'Incomplete channel response'],
    [401, 'Access denied'],
    [403, 'Access denied'],
    [404, 'not found'],
    [429, 'Rate limit'],
    [503, 'Service request failed'],
  ] as const)('handles HTTP %i, cancels the body and discards error details', async (status, message) => {
    const cancel = vi.fn();
    http.mockResolvedValue(new Response(new ReadableStream({ cancel }), { status, statusText: 'fixture-only' }));
    const task = load({ readApiKey: 'fixture-only' });
    await expect(task).rejects.toThrow(message);
    await expect(task).rejects.not.toThrow('fixture-only');
    expect(cancel).toHaveBeenCalledOnce();
    await expect(ava.schema()).rejects.toThrow(/No data loaded/);
  });

  it.each([
    [{}, /channel or feeds/],
    [{ ...fixture, channel: { id: 8 } }, /mismatch/],
    [{ ...fixture, feeds: [feed, feed] }, /Duplicate/],
    [{ ...fixture, feeds: [{ ...feed, created_at: '2026-02-30T00:00:00Z' }] }, /created_at/],
    [{ ...fixture, feeds: [{ ...feed, created_at: '2026-12-01T00:00:00.0001Z' }] }, /created_at/],
    [{ ...fixture, feeds: [{ ...feed, entry_id: 0 }] }, /entry_id/],
  ] as const)('discards a malformed snapshot (case %#)', async (body, message) => {
    http.mockResolvedValue(Response.json(body));
    await expect(load()).rejects.toThrow(message);
    await expect(ava.schema()).rejects.toThrow(/No data loaded/);
  });

  it('distinguishes invalid JSON and network failure, then accepts a clean retry', async () => {
    http
      .mockResolvedValueOnce(new Response('{'))
      .mockRejectedValueOnce(new Error('fixture-only'))
      .mockResolvedValueOnce(Response.json(fixture));
    await expect(load()).rejects.toThrow('Invalid ThingSpeak JSON');
    await expect(load({ readApiKey: 'fixture-only' })).rejects.toThrow('Could not reach ThingSpeak.');
    await load();
    expect((await ava.query('SELECT count(*) AS n FROM thingspeak_feeds')).data).toEqual([{ n: 2 }]);
  });

  it('rejects excess entries and cancels oversized bodies before decoding', async () => {
    http.mockResolvedValueOnce(Response.json(fixture));
    await expect(load({ results: 1 })).rejects.toThrow(/more feeds/);
    const cancel = vi.fn();
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel,
    });
    http.mockResolvedValueOnce(new Response(stream));
    await expect(load()).rejects.toThrow(/32 MiB/);
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });

  it('applies the request deadline while reading the body', async () => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    http.mockImplementation(
      async (_url, init) =>
        new Response(
          new ReadableStream({
            start(stream) {
              init?.signal?.addEventListener('abort', () => stream.error(new Error('private URL')));
              setTimeout(() => controller.abort(), 5);
            },
          })
        )
    );
    await expect(load()).rejects.toThrow('timed out');
    await expect(ava.schema()).rejects.toThrow(/No data loaded/);
  });
});
