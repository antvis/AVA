import { afterEach, describe, expect, it, vi } from 'vitest';

import { FigmaClient } from '../../../src/duckdb/loaders/figma/client';
import { isFigmaFileUrl, parseFigmaFile } from '../../../src/duckdb/loaders/figma/config';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const key = 'FIXTUREfigma0000000000';

function mockFetch(...responses: (Response | Error)[]) {
  const fetchMock = vi.fn<typeof fetch>(async () => {
    const response = responses.shift();
    if (response instanceof Response) return response;
    throw response ?? new Error('Unexpected fetch');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('Figma URL parsing', () => {
  it.each([
    [`https://www.figma.com/design/${key}/Checkout?node-id=2-1`, key],
    [`https://figma.com/file/${key}/Checkout`, key],
    [`https://www.figma.com/proto/${key}/Checkout`, key],
    [`https://www.figma.com/board/${key}/Flow`, key],
    ['https://www.figma.com/design/MainFile123/branch/BranchFile456/Review', 'BranchFile456'],
    ['https://figma.com/file/MainFile123/branch/BranchFile456', 'BranchFile456'],
    [key, key],
  ])('parses %s', (input, expected) => {
    expect(parseFigmaFile(input)).toBe(expected);
  });

  it.each([
    'https://www.figma.com/slides/abc123/Deck',
    'https://www.figma.com/make/abc123/App',
    'https://example.com/design/abc123/File',
    'not a key!',
  ])('rejects %s', (input) => {
    expect(() => parseFigmaFile(input)).toThrow();
    expect(isFigmaFileUrl(input)).toBe(false);
  });

  it('detects only Figma URLs for CLI auto-detection', () => {
    expect(isFigmaFileUrl(`https://www.figma.com/design/${key}/Checkout`)).toBe(true);
    expect(isFigmaFileUrl(key)).toBe(false);
  });
});

describe('Figma client', () => {
  it('uses the branch key for file, comment, and version requests', async () => {
    const branchKey = parseFigmaFile('https://www.figma.com/design/MainFile123/branch/BranchFile456/Review');
    const fetch = mockFetch(Response.json({ ok: true }), Response.json({ comments: [] }), Response.json({ versions: [] }));
    const client = new FigmaClient('secret', 60_000, 0);
    await client.getFile(branchKey);
    await client.getComments(branchKey);
    await client.getVersions(branchKey);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      'https://api.figma.com/v1/files/BranchFile456',
      'https://api.figma.com/v1/files/BranchFile456/comments',
      'https://api.figma.com/v1/files/BranchFile456/versions?page_size=50',
    ]);
  });

  it('sends the token header and fixed API paths', async () => {
    const fetch = mockFetch(Response.json({ ok: true }), Response.json({ comments: [] }), Response.json({ versions: [] }));
    const client = new FigmaClient('secret', 60_000, 0);
    await client.getFile(key);
    await client.getComments(key);
    await client.getVersions(key);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      `https://api.figma.com/v1/files/${key}`,
      `https://api.figma.com/v1/files/${key}/comments`,
      `https://api.figma.com/v1/files/${key}/versions?page_size=50`,
    ]);
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ 'X-Figma-Token': 'secret' });
    expect(fetch.mock.calls[0][1]?.redirect).toBe('manual');
  });

  it.each([400, 401, 403, 404])('does not retry HTTP %i', async (status) => {
    const fetch = mockFetch(Response.json({ err: `failure ${status}` }, { status }));
    const client = new FigmaClient('secret', 60_000, 3);
    await expect(client.getFile(key)).rejects.toMatchObject({ name: 'FigmaError', status });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('redacts the configured token from diagnostics', async () => {
    const fetch = mockFetch(Response.json({ err: 'bad token secret-value' }, { status: 403 }));
    const client = new FigmaClient('secret-value', 60_000, 0);
    await expect(client.getFile(key)).rejects.toThrow('bad token [REDACTED]');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('waits for Retry-After and retries a rate limit', async () => {
    const limited = Response.json(
      { err: 'rate limited' },
      { status: 429, headers: { 'retry-after': '1', 'x-figma-plan-tier': 'pro' } }
    );
    mockFetch(limited, Response.json({ ok: true }));
    const waits: number[] = [];
    let now = 0;
    const client = new FigmaClient('secret', 60_000, 2, {
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });
    expect(await client.getFile(key)).toEqual({ ok: true });
    expect(waits).toEqual([1000]);
  });

  it('fails a rate limit whose wait exceeds the deadline', async () => {
    mockFetch(Response.json({ err: 'rate limited' }, { status: 429, headers: { 'retry-after': '30' } }));
    const waits: number[] = [];
    const client = new FigmaClient('secret', 1000, 2, {
      now: () => 0,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    await expect(client.getFile(key)).rejects.toThrow('rate limit');
    expect(waits).toEqual([]);
  });

  it('backs off after server and network failures', async () => {
    mockFetch(Response.json({ err: 'bad gateway' }, { status: 502 }), new TypeError('fetch failed'), Response.json({ ok: true }));
    const waits: number[] = [];
    let now = 0;
    const client = new FigmaClient('secret', 60_000, 2, {
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });
    expect(await client.getFile(key)).toEqual({ ok: true });
    expect(waits).toEqual([500, 1000]);
  });

  it('rejects a redirect without following it', async () => {
    mockFetch(new Response(null, { status: 302, headers: { location: 'https://example.com/' } }));
    const client = new FigmaClient('secret', 60_000, 3);
    await expect(client.getFile(key)).rejects.toThrow('redirects are not followed');
  });

  it('rejects a next page outside the Figma API', async () => {
    const client = new FigmaClient('secret', 60_000, 0);
    expect(() => client.getVersions(key, 'https://example.com/v1/files/x/versions')).toThrow(
      'Version pagination left the Figma API'
    );
  });

  it('aborts at the load deadline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
      )
    );
    const client = new FigmaClient('secret', 20, 0);
    await expect(client.getFile(key)).rejects.toThrow('Loading exceeded timeoutMs');
  });
});