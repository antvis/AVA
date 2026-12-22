import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AVA, sourceInputSchema } from '../../../src';
import fixture from '../../../examples/thingspeak/fixture.json';
import { hourlySQL, continuitySQL, summarize } from '../../../examples/thingspeak/reference.mjs';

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
  const feed = fixture.feeds[0];

  it('checks both analytic results from shuffled feeds through AVA and DuckDB', async () => {
    http.mockResolvedValue(Response.json({ ...fixture, feeds: [...fixture.feeds].reverse() }));
    await load();
    const [[url, init]] = http.mock.calls;
    expect(String(url)).toBe('https://api.thingspeak.com/channels/9/feeds.json?results=100');
    expect(new Request(url, init).method).toBe('GET');
    expect(init?.redirect).toBe('error');
    expect((await ava.query(hourlySQL)).data).toEqual([
      { hour: '2026-12-01T00', reports: 3, valid: 2, minimum: 0, maximum: 2, mean: 1, is_peak: false },
      { hour: '2026-12-01T01', reports: 3, valid: 2, minimum: 4, maximum: 8, mean: 6, is_peak: true },
    ]);
    expect((await ava.query(continuitySQL)).data).toEqual([
      { median_seconds: 300, max_seconds: 3000, over_900: 1, start_id: 3, end_id: 4 },
    ]);
    expect(http).toHaveBeenCalledTimes(1);
  });

  it.each([
    { offsets: [0, 899999, 1799999, 2700000], median: 900, max: 900.001, count: 1, start: 3 },
    { offsets: [0, 900800, 1801600], median: 900.8, max: 900.8, count: 2, start: 1 },
    { offsets: [0, 1, 3], median: 0.0015, max: 0.002, count: 0, start: 2 },
  ])('preserves millisecond gaps and resolves ties (case %#)', async ({ offsets, median, max, count, start }) => {
    const feeds = offsets
      .map((ms, index) => ({
        entry_id: index + 1,
        created_at: new Date(Date.parse('2026-12-01T23:59:59.100Z') + ms).toISOString(),
      }))
      .reverse();
    http.mockResolvedValue(Response.json({ ...fixture, feeds }));
    await load();
    const expected = { median_seconds: median, max_seconds: max, over_900: count, start_id: start, end_id: start + 1 };
    expect(summarize(feeds).continuity).toEqual(expected);
    expect((await ava.query(continuitySQL)).data).toEqual([expected]);
  });

  it('retains empty schemas, channel labels and the absence of intervals', async () => {
    const label = "Sensor's label; DROP TABLE thingspeak_feeds";
    http.mockResolvedValue(Response.json({ channel: { id: 9, field2: label }, feeds: [] }));
    await load({ readApiKey: 'fixture-only' });
    expect(new URL(String(http.mock.calls[0][0])).searchParams.get('api_key')).toBe('fixture-only');
    expect((await ava.query('SELECT * FROM thingspeak_fields')).data).toEqual([{ field: 'field2', label }]);
    const feeds = await ava.query('SELECT * FROM thingspeak_feeds');
    expect(feeds.schema).toHaveLength(11);
    expect(feeds.data).toEqual([]);
    expect((await ava.query(continuitySQL)).data).toEqual([
      { median_seconds: null, max_seconds: null, over_900: 0, start_id: null, end_id: null },
    ]);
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
    expect((await ava.query(continuitySQL)).data[0]).toMatchObject({ max_seconds: 0, start_id: 1, end_id: 2 });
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
    expect((await ava.query('SELECT count(*) AS n FROM thingspeak_feeds')).data).toEqual([{ n: 6 }]);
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

  it('has no predecessor for a single invalid reading and excludes empty hours from peak comparison', async () => {
    http.mockResolvedValueOnce(Response.json({ ...fixture, feeds: [{ ...feed, field2: '' }] }));
    await load();
    expect((await ava.query(hourlySQL)).data[0]).toMatchObject({ reports: 1, valid: 0, mean: null, is_peak: false });
    expect((await ava.query(continuitySQL)).data[0]).toMatchObject({ median_seconds: null, end_id: null, over_900: 0 });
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
