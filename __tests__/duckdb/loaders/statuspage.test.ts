import { describe, expect, it, vi } from 'vitest';

import { hasUnsafeStatuspageRawUrl } from '../../../src/contracts/source/statuspage';
import { DuckDBEngine } from '../../../src/duckdb';
import { loadStatuspage } from '../../../src/duckdb/loaders/statuspage';
import { StatuspageClient, StatuspageError } from '../../../src/duckdb/loaders/statuspage/client';
import {
  isStatuspageHostUrl,
  isStatuspageUrl,
  parseStatuspageBaseUrl,
  parseStatuspagePageId,
  parseStatuspageTablePrefix,
  parseStatuspageTarget,
  parseStatuspageUrl,
  redactStatuspageText,
} from '../../../src/duckdb/loaders/statuspage/config';
import {
  convertComponent,
  convertIncident,
  convertScheduledMaintenance,
  utc,
} from '../../../src/duckdb/loaders/statuspage/convert';

const PAGE_ID = 'kctbh9vrtdwd';

const pageMeta = (id = PAGE_ID) => ({
  id,
  name: 'GitHub',
  url: 'https://www.githubstatus.com',
  time_zone: 'Etc/UTC',
  updated_at: '2026-12-30T07:00:00.000Z',
});

const jsonResponse = (body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) =>
  new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(init.headers ?? {}) },
  });

const incidentItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'inc_001',
  name: 'API elevated error rate',
  status: 'resolved',
  impact: 'critical',
  created_at: '2026-12-22T16:30:56.522Z',
  updated_at: '2026-12-22T16:43:37.480Z',
  started_at: '2026-12-22T16:30:56.515Z',
  resolved_at: '2026-12-22T16:43:37.452Z',
  shortlink: 'https://stspg.io/demo1',
  page_id: PAGE_ID,
  incident_updates: [{ id: 'u1' }, { id: 'u2' }],
  components: [{ id: 'c1' }],
  ...overrides,
});

const componentItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'comp_001',
  name: 'Git Operations',
  status: 'operational',
  position: 1,
  group: false,
  group_id: null,
  only_show_if_degraded: false,
  created_at: '2017-01-31T20:05:05.370Z',
  updated_at: '2026-11-25T16:25:34.166Z',
  page_id: PAGE_ID,
  ...overrides,
});

const maintenanceItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'maint_001',
  name: 'Codespaces Scheduled Maintenance',
  status: 'completed',
  impact: 'maintenance',
  scheduled_for: '2025-05-29T21:30:00.000Z',
  scheduled_until: '2025-05-31T04:30:00.000Z',
  created_at: '2025-05-29T21:01:34.877Z',
  updated_at: '2025-05-31T04:30:21.150Z',
  resolved_at: '2025-05-31T04:30:21.135Z',
  shortlink: 'https://stspg.io/m1',
  page_id: PAGE_ID,
  incident_updates: [{ id: 'mu1' }, { id: 'mu2' }, { id: 'mu3' }],
  ...overrides,
});

const stubAllThree = (
  incidents: unknown[] = [incidentItem()],
  components: unknown[] = [componentItem()],
  maintenances: unknown[] = [maintenanceItem()],
  pageId = PAGE_ID
) => {
  const fetchMock = vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v2/incidents.json') {
      return jsonResponse({ page: pageMeta(pageId), incidents });
    }
    if (url.pathname === '/api/v2/components.json') {
      return jsonResponse({ page: pageMeta(pageId), components });
    }
    if (url.pathname === '/api/v2/scheduled-maintenances.json') {
      return jsonResponse({ page: pageMeta(pageId), scheduled_maintenances: maintenances });
    }
    return jsonResponse({ error: 'not found' }, { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('statuspage config & URL security', () => {
  it('validates and normalizes pageId, baseUrl, and tablePrefix', () => {
    expect(parseStatuspageTarget('KCTBH9VRTDWD')).toEqual({
      pageId: 'kctbh9vrtdwd',
      baseUrl: 'https://kctbh9vrtdwd.statuspage.io',
      apiBase: 'https://kctbh9vrtdwd.statuspage.io/api/v2',
    });
    expect(parseStatuspageTarget(PAGE_ID, 'https://kctbh9vrtdwd.statuspage.io/api/v2/')).toEqual({
      pageId: PAGE_ID,
      baseUrl: 'https://kctbh9vrtdwd.statuspage.io',
      apiBase: 'https://kctbh9vrtdwd.statuspage.io/api/v2',
    });
    expect(parseStatuspageTablePrefix(undefined)).toBe('');
    expect(parseStatuspageTablePrefix('gh_')).toBe('gh_');
  });

  it('rejects traversal, dot segments, backslashes, control chars, and invalid lengths in pageId before URL creation', () => {
    for (const bad of [
      '',
      'short12',
      'a'.repeat(25),
      '.',
      '..',
      '%2e%2e123456',
      'kctbh9vr.tdwd',
      'kctbh9vr/tdwd',
      'kctbh9vr\\tdwd',
      'kctbh9vr\ttdwd',
      'kctbh9vr\rtdwd',
      'kctbh9vr\ntdwd',
      'kctbh9vr\x00tdwd',
      ' kctbh9vrtdwd',
      'kctbh9vrtdwd?secret=1',
    ]) {
      expect(() => parseStatuspagePageId(bad), `expected ${JSON.stringify(bad)} to throw`).toThrow(
        /Invalid Statuspage pageId/
      );
      try {
        parseStatuspagePageId(bad);
      } catch (error) {
        expect(String(error)).not.toContain('secret=1');
      }
    }
  });

  it('rejects non-HTTPS, credentials, query, hash, path traversal, trailing dot, and mismatched statuspage.io baseUrl', () => {
    for (const badBase of [
      'http://kctbh9vrtdwd.statuspage.io',
      'https://user:secretpass@kctbh9vrtdwd.statuspage.io',
      'https://@kctbh9vrtdwd.statuspage.io',
      'https://:@www.githubstatus.com',
      'https://kctbh9vrtdwd.statuspage.io?api_key=leak123',
      'https://kctbh9vrtdwd.statuspage.io#frag',
      'https://kctbh9vrtdwd.statuspage.io/api/../v2',
      'https://kctbh9vrtdwd.statuspage.io/api/%2e%2e/v2',
      'https://kctbh9vrtdwd.statuspage.io/api/%00/v2',
      'https://kctbh9vrtdwd.statuspage.io/api/.\t./v2',
      'https://kctbh9vrtdwd.statuspage.io/api\\v2',
      'https://kctbh9vrtdwd.statuspage.io///',
      'https://kctbh9vrtdwd.statuspage.io/other',
      'https://kctbh9vrtdwd.statuspage.io.',
      'https://.kctbh9vrtdwd.statuspage.io',
      'https://kctbh9vrtdwd..statuspage.io',
      'https://-bad.statuspage.io',
      'https://bad-.example.com',
      'https://kctbh9vrtdwd%2estatuspage.io',
      'https://www.githubstatus%2ecom',
      'https://kctbh9vrtdwd\u3002statuspage.io',
      'https://kctbh9vrtdwd\uFF0Estatuspage.io',
      'https://kctbh9vrtdwd\uFF61statuspage.io',
      'https://kctbh9vrtdwd.\uFF53tatuspage.io',
      'https://otherpage1234.statuspage.io',
      'https://statuspage.io',
      'https://kctbh9vrtdwd.statuspage.io:443',
      'https://kctbh9vrtdwd.statuspage.io:8443',
      'https://www.githubstatus.com:8443',
      'https://127.0.0.1',
      'https://169.254.169.254',
      'https://0177.1',
      'https://0x7f.1',
      'https://127.1',
      'https://0177.0.0.1',
      'https://0x7f.0x000001',
      'https://0x7f000001',
      'https://example.123',
      `https://${'a'.repeat(64)}.example.com`,
      'https://[::1]',
      'https://localhost',
      'https://localhost.localdomain',
      'https://foo.localdomain',
      'https://metadata.google.internal',
    ]) {
      expect(() => parseStatuspageBaseUrl(PAGE_ID, badBase), `expected ${JSON.stringify(badBase)} to throw`).toThrow();
      try {
        parseStatuspageBaseUrl(PAGE_ID, badBase);
      } catch (error) {
        expect(String(error)).not.toContain('secretpass');
        expect(String(error)).not.toContain('leak123');
      }
    }
    // Numeric/octal/hex IPv4 forms and numeric TLDs fail before new URL()
    for (const preUrlBlocked of ['https://127.0.0.1', 'https://0177.1', 'https://0x7f.1', 'https://example.123']) {
      expect(hasUnsafeStatuspageRawUrl(preUrlBlocked)).toBe(true);
    }
  });

  it('refuses custom domains and private destinations before fetch, and loads only the canonical page', async () => {
    const fetchMock = stubAllThree();
    try {
      for (const baseUrl of [
        'https://www.githubstatus.com',
        'https://status.example.com/api/v2',
        'https://kctbh9vrtdwd.statuspage.io.example.com',
        'https://10.0.0.1',
        'https://127.0.0.1',
        'https://[::1]',
      ]) {
        expect(() => parseStatuspageBaseUrl(PAGE_ID, baseUrl)).toThrow(/baseUrl/);
        await expect(loadStatuspage({ pageId: PAGE_ID, baseUrl })).rejects.toThrow(/baseUrl/);
        await expect(new StatuspageClient(baseUrl).getJson('/incidents.json')).rejects.toThrow(/canonical/);
      }
      expect(fetchMock).not.toHaveBeenCalled();

      await loadStatuspage({
        pageId: PAGE_ID,
        baseUrl: 'https://KCTBH9VRTDWD.statuspage.io/api/v2/',
        resources: ['incidents'],
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toBe('https://kctbh9vrtdwd.statuspage.io/api/v2/incidents.json');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('parses canonical HTTPS statuspage.io CLI URLs and rejects unsafe variants', () => {
    expect(isStatuspageUrl('https://kctbh9vrtdwd.statuspage.io')).toBe(true);
    expect(isStatuspageUrl('https://KCTBH9VRTDWD.statuspage.io/')).toBe(true);
    expect(parseStatuspageUrl('https://KCTBH9VRTDWD.statuspage.io')).toBe(PAGE_ID);

    for (const badUrl of [
      'http://kctbh9vrtdwd.statuspage.io',
      'https://kctbh9vrtdwd.statuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io?foo=bar',
      'https://kctbh9vrtdwd.statuspage.io#top',
      'https://user:pass@kctbh9vrtdwd.statuspage.io',
      'https://@kctbh9vrtdwd.statuspage.io',
      'https://kctbh9vrtdwd.statuspage.io:443',
      'https://short.statuspage.io',
      'https://kctbh9vrtdwd.statuspage.io/../other',
      'https://kctbh9vrtdwd%2estatuspage.io',
      'https://kctbh9vrtdwd\u3002statuspage.io',
      'https://kctbh9vrtdwd\uFF0Estatuspage.io',
      'https://kctbh9vrtdwd\uFF61statuspage.io',
      'https://kctbh9vrtdwd..statuspage.io',
      'https://.kctbh9vrtdwd.statuspage.io',
      'https://kctbh9vrtdwd.statuspage.io.',
    ]) {
      expect(isStatuspageUrl(badUrl), `expected ${JSON.stringify(badUrl)} to be rejected`).toBe(false);
    }

    for (const statuspageHost of [
      'https://kctbh9vrtdwd.statuspage.io:8443/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io./api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io\\incidents.json',
      'https://kctbh9vrtdwd.statuspage.io:443',
      'https://@kctbh9vrtdwd.statuspage.io',
      'https://statuspage.io/incidents.json',
      'https://kctbh9vrtdwd%2estatuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd%2Estatuspage%2Eio/api/v2/incidents.json',
      'https://kctbh9vrtdwd\u3002statuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd\uFF0Estatuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd\uFF61statuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd%e3%80%82statuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd.\uFF53tatuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd%2estatuspage.io:99999/api/v2/incidents.json',
      'https://kctbh9vrtdwd%ZZ%2estatuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd%ZZ.\uFF53tatuspage.io/api/v2/incidents.json',
      'https://kctbh9vrtdwd.\uFF33TATUSPAGE.io:99999/api/v2/incidents.json',
      'https://kctbh9vrtdwd.\uFF53tatuspage%2eio%ZZ/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage%EF%BC%8Eio%ZZ/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io%3a8443/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io\uFF1A8443/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io%20/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io%2f/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io%23evil.com/data.json',
      'https://kctbh9vrtdwd.statuspage.io%3fquery=1/data.json',
      'https://kctbh9vrtdwd.statuspage.io%00/api/v2/incidents.json',
      'https://kctbh9vrtdwd.statuspage.io\u3002/api/v2/incidents.json',
      'https://[::1]@kctbh9vrtdwd.statuspage.io/api/v2/incidents.json',
      'ht\x00tps://kctbh9vrtdwd.statuspage.io/api/v2/incidents.json',
      'https://statuspage%2eio/api/v2/incidents.json',
    ]) {
      expect(isStatuspageHostUrl(statuspageHost), `expected ${statuspageHost} to match statuspage.io`).toBe(true);
    }
    for (const unrelatedHost of [
      'https://mystatuspage.io/data.json',
      'https://mystatuspage%2eio/data.json',
      'https://mystatuspage\uFF0Eio/data.json',
      'https://evil-statuspage.io/report.csv',
      'https://www.githubstatus.com/api/v2/incidents.json',
      'https://statuspage.io@evil.com/data.json',
      'https://statuspage.io%40evil.com/data.json',
      'https://statuspage.io@[::1]/data.json',
      'https://[fe80::1]/data.json',
      'https://evil.com%2f.statuspage.io/data.json',
    ]) {
      expect(isStatuspageHostUrl(unrelatedHost), `expected ${unrelatedHost} not to match statuspage.io`).toBe(false);
    }
  });

  it('redacts query strings, userinfo, credentials, headers, JSON secrets, and control characters from diagnostic text', () => {
    const out = redactStatuspageText(
      'GET https://alice:p@ss123@kctbh9vrtdwd.statuspage.io/api/v2/incidents.json?token=tok_abc&x=1\nBearer secret_hdr Basic dXNlcjpwYXNz api_key=key_xyz'
    );
    expect(out).not.toContain('p@ss123');
    expect(out).not.toContain('ss123');
    expect(out).not.toContain('tok_abc');
    expect(out).not.toContain('?token=');
    expect(out).not.toContain('secret_hdr');
    expect(out).not.toContain('dXNlcjpwYXNz');
    expect(out).not.toContain('key_xyz');
    expect(out).not.toContain('\n');
    expect(out).toContain('[REDACTED]');

    const headerAndJson = redactStatuspageText(
      'x-api-key: hdr_sec1 token: tok_sec2 cookie: session=ck_sec3 {"api_key":"json_sec4"}'
    );
    expect(headerAndJson).not.toContain('hdr_sec1');
    expect(headerAndJson).not.toContain('tok_sec2');
    expect(headerAndJson).not.toContain('ck_sec3');
    expect(headerAndJson).not.toContain('json_sec4');
    expect(redactStatuspageText('HTTP 503 Service Unavailable')).toBe('HTTP 503 Service Unavailable');
  });
});

describe('statuspage HTTP client security & resilience', () => {
  it('passes redirect: manual and rejects 3xx redirects explicitly', async () => {
    for (const status of [301, 302, 307, 308]) {
      const fetchMock = vi.fn(
        async () => new Response(null, { status, headers: { location: 'https://evil.example/steal' } })
      );
      vi.stubGlobal('fetch', fetchMock);
      try {
        const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000);
        await expect(client.getJson('/incidents.json')).rejects.toThrow(/redirects are not followed/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'manual' });
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it('enforces maxBytes via Content-Length, streaming body, and cumulatively without silent truncation', async () => {
    // 1. Oversized Content-Length header (including overflowing numeric values rejected before streaming)
    for (const contentLength of ['2048', String(Number.MAX_SAFE_INTEGER + 1), '9'.repeat(40), '9'.repeat(400)]) {
      let bodyPulled = false;
      let bodyCanceled = false;
      const headerFetch = vi.fn(
        async () =>
          new Response(
            new ReadableStream(
              {
                pull(controller) {
                  bodyPulled = true;
                  controller.enqueue(new TextEncoder().encode('{}'));
                  controller.close();
                },
                cancel() {
                  bodyCanceled = true;
                },
              },
              { highWaterMark: 0 }
            ),
            { status: 200, headers: { 'content-length': contentLength } }
          )
      );
      vi.stubGlobal('fetch', headerFetch);
      try {
        const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000, 1024);
        await expect(client.getJson('/incidents.json')).rejects.toThrow(/exceeds the 1024-byte limit/);
        expect(bodyPulled).toBe(false);
        expect(bodyCanceled).toBe(true);
      } finally {
        vi.unstubAllGlobals();
      }
    }

    // 2. Streaming chunked response exceeding maxBytes (no Content-Length)
    const bigBody = JSON.stringify({ page: pageMeta(), incidents: [{ pad: 'x'.repeat(1500) }] });
    const streamFetch = vi.fn(async () => new Response(bigBody, { status: 200 }));
    vi.stubGlobal('fetch', streamFetch);
    try {
      const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000, 1024);
      await expect(client.getJson('/incidents.json')).rejects.toThrow(/exceeds the 1024-byte limit/);
      expect(streamFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }

    // 3. Cumulative maxBytes across multiple endpoints
    const partBody = JSON.stringify({ page: pageMeta(), incidents: [], pad: 'a'.repeat(600) });
    const multiFetch = vi.fn(async () => new Response(partBody, { status: 200 }));
    vi.stubGlobal('fetch', multiFetch);
    try {
      const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000, 1024);
      await expect(client.getJson('/incidents.json')).resolves.toBeDefined();
      await expect(client.getJson('/components.json')).rejects.toThrow(/exceeds the 1024-byte limit/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('accepts a complete body at the exact limit and refuses further requests', async () => {
    const fetchMock = vi.fn(async () => new Response('{}'.padEnd(1024), { headers: { 'content-length': '1024' } }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000, 1024);
      await expect(client.getJson('/incidents.json')).resolves.toEqual({});
      await expect(client.getJson('/components.json')).rejects.toThrow(/exceeds the 1024-byte limit/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('retries 429 with Retry-After and 5xx with backoff, and stops on deadline overflow', async () => {
    let calls = 0;
    const waits: number[] = [];
    let now = 0;
    const clock = {
      now: () => now,
      sleep: async (ms: number) => {
        waits.push(ms);
        now += ms;
      },
    };
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('rate limited', { status: 429, headers: { 'retry-after': '1' } });
      }
      if (calls === 2) {
        return jsonResponse({ error: 'upstream 503' }, { status: 503 });
      }
      return jsonResponse({ page: pageMeta(), incidents: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 10_000, 1024 * 1024, clock);
      const data = await client.getJson('/incidents.json');
      expect(data).toEqual({ page: pageMeta(), incidents: [] });
      expect(calls).toBe(3);
      expect(waits).toEqual([1000, 500]);
    } finally {
      vi.unstubAllGlobals();
    }

    // Retry-After exceeding remaining deadline (or overflowing numeric value) fails immediately without sleeping
    for (const retryAfter of ['60', '9'.repeat(400)]) {
      const longRetryFetch = vi.fn(
        async () => new Response('slow down', { status: 429, headers: { 'retry-after': retryAfter } })
      );
      vi.stubGlobal('fetch', longRetryFetch);
      try {
        const sleep = vi.fn(async () => {});
        const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000, 1024 * 1024, {
          now: () => 0,
          sleep,
        });
        await expect(client.getJson('/incidents.json')).rejects.toThrow(/HTTP 429/);
        expect(longRetryFetch).toHaveBeenCalledTimes(1);
        expect(sleep).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    }

    // Bare signed Retry-After values ("-5", "+5") must fall back to the default wait rather than parsing via Date.parse into 0ms
    for (const signedRetryAfter of ['-5', '+5']) {
      let attempt = 0;
      const signedWaits: number[] = [];
      let signedNow = 0;
      const signedFetch = vi.fn(async () => {
        attempt += 1;
        if (attempt === 1) {
          return new Response('slow down', { status: 429, headers: { 'retry-after': signedRetryAfter } });
        }
        return jsonResponse({ page: pageMeta(), incidents: [] });
      });
      vi.stubGlobal('fetch', signedFetch);
      try {
        const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 10_000, 1024 * 1024, {
          now: () => signedNow,
          sleep: async (ms: number) => {
            signedWaits.push(ms);
            signedNow += ms;
          },
        });
        await expect(client.getJson('/incidents.json')).resolves.toEqual({ page: pageMeta(), incidents: [] });
        expect(signedWaits).toEqual([2000]);
      } finally {
        vi.unstubAllGlobals();
      }
    }

    // Retry-After: 0 must not bypass an already-elapsed deadline
    {
      let zeroNow = 0;
      const zeroFetch = vi.fn(async () => {
        zeroNow = 5000;
        return new Response('slow down', { status: 429, headers: { 'retry-after': '0' } });
      });
      vi.stubGlobal('fetch', zeroFetch);
      try {
        const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000, 1024 * 1024, {
          now: () => zeroNow,
          sleep: async () => {},
        });
        await expect(client.getJson('/incidents.json')).rejects.toThrow(/HTTP 429/);
        expect(zeroFetch).toHaveBeenCalledTimes(1);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it.each([324, 325, 500])('counts 700 interrupted bytes plus a %i-byte retry before registration', async (size) => {
    let sent = false;
    const interrupted = new ReadableStream(
      {
        pull(controller) {
          if (sent) return controller.error(new Error('socket reset'));
          sent = true;
          controller.enqueue(new TextEncoder().encode('é'.repeat(350)));
        },
      },
      { highWaterMark: 0 }
    );
    const body = JSON.stringify({ page: { id: PAGE_ID }, incidents: [] }).padEnd(size);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(interrupted))
      .mockResolvedValueOnce(new Response(body));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const load = loadStatuspage({ pageId: PAGE_ID, resources: ['incidents'], maxBytes: 1024 });
      if (size === 324) {
        await expect(load).resolves.toHaveProperty('register');
      } else {
        await expect(load).rejects.toThrow(/exceeds the 1024-byte limit/);
      }
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([324, 325])('counts a 700-byte HTTP error summary and a %i-byte retry together', async (size) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"error":"unavailable"}'.padEnd(700), { status: 503 }))
      .mockResolvedValueOnce(new Response('{}'.padEnd(size)));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000, 1024, {
        now: () => 0,
        sleep: async () => {},
      });
      const result = client.getJson('/incidents.json');
      if (size === 324) {
        await expect(result).resolves.toEqual({});
      } else {
        await expect(result).rejects.toThrow(/exceeds the 1024-byte limit/);
      }
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([1024, 1025])('stops without waiting or retrying when a %i-byte error body exhausts the budget', async (size) => {
    const fetchMock = vi.fn(async () => new Response('x'.repeat(size), { status: 503 }));
    const sleep = vi.fn(async () => {});
    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000, 1024, {
        now: () => 0,
        sleep,
      });
      await expect(client.getJson('/incidents.json')).rejects.toThrow(/exceeds the 1024-byte limit/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('redacts query strings and credentials on HTTP and network errors and rejects 206/invalid UTF-8/invalid JSON', async () => {
    const netFetch = vi.fn(async () => {
      throw new Error('ECONNRESET https://kctbh9vrtdwd.statuspage.io/api/v2/incidents.json?token=secret123 Bearer leak');
    });
    vi.stubGlobal('fetch', netFetch);
    try {
      const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 100, 1024 * 1024, {
        now: () => 0,
        sleep: async () => {
          throw new Error('should not sleep');
        },
      });
      try {
        await client.getJson('/incidents.json');
        expect.unreachable('should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(StatuspageError);
        expect(String(error)).not.toContain('secret123');
        expect(String(error)).not.toContain('?token=');
        expect(String(error)).not.toContain('Bearer leak');
      }
    } finally {
      vi.unstubAllGlobals();
    }

    // Abort while reading a hanging 503 error body throws timeout rather than HTTP 503
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: { signal?: AbortSignal }) => {
        const stream = new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
          },
        });
        return new Response(stream, { status: 503 });
      })
    );
    try {
      const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 30);
      await expect(client.getJson('/incidents.json')).rejects.toThrow(/timed out/);
    } finally {
      vi.unstubAllGlobals();
    }

    for (const badResponse of [
      () => new Response('partial', { status: 206 }),
      () => new Response('{not json', { status: 200 }),
      () => new Response(new Uint8Array([0xff, 0xfe]), { status: 200 }),
      () => new Response(null, { status: 200 }),
      () => new Response('', { status: 400, statusText: 'Bad token=leak456' }),
      () => jsonResponse({ error: 'secret ?api_key=leak456' }, { status: 404 }),
    ]) {
      vi.stubGlobal('fetch', vi.fn(async () => badResponse()));
      try {
        const client = new StatuspageClient(`https://${PAGE_ID}.statuspage.io/api/v2`, 5000);
        try {
          await client.getJson('/incidents.json');
          expect.unreachable('should have thrown');
        } catch (error) {
          expect(error).toBeInstanceOf(StatuspageError);
          expect(String(error)).not.toContain('leak456');
        }
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });
});

describe('statuspage strict conversion (NULL vs 0, booleans, enums, ms timestamps)', () => {
  it.each(['investigating', 'identified', 'monitoring'])('excludes %s incidents even with a later resolved_at', (status) => {
    const row = convertIncident(incidentItem({ status }), PAGE_ID);
    expect(row.resolved_at).toBe('2026-12-22 16:43:37.452');
    expect(row.duration_minutes).toBeNull();
  });

  it('preserves valid durations for postmortem incidents', () => {
    const row = convertIncident(incidentItem({ status: 'postmortem' }), PAGE_ID);
    expect(row.duration_minutes).toBeCloseTo(760_937 / 60_000, 12);
  });

  it('preserves UTC millisecond precision, NULL unresolved/backdated durations, and real zeros', () => {
    expect(utc('2026-12-22T16:30:56.522Z')).toBe('2026-12-22 16:30:56.522');
    expect(utc('2026-12-22T18:30:56.522+02:00')).toBe('2026-12-22 16:30:56.522');
    expect(utc(null)).toBeNull();

    const resolved = convertIncident(incidentItem(), PAGE_ID);
    expect(resolved.created_at).toBe('2026-12-22 16:30:56.522');
    expect(resolved.started_at).toBe('2026-12-22 16:30:56.515');
    expect(resolved.resolved_at).toBe('2026-12-22 16:43:37.452');
    expect(resolved.duration_minutes).toBeCloseTo((760_937) / 60_000, 12);
    expect(resolved.update_count).toBe(2);
    expect(resolved.affected_component_count).toBe(1);

    // Unresolved incident -> resolved_at & duration_minutes MUST be NULL (never 0)
    const unresolved = convertIncident(incidentItem({ status: 'investigating', resolved_at: null }), PAGE_ID);
    expect(unresolved.resolved_at).toBeNull();
    expect(unresolved.duration_minutes).toBeNull();

    // Backdated incident (resolved_at < started_at) -> duration_minutes MUST be NULL (never negative or 0)
    const backdated = convertIncident(
      incidentItem({
        started_at: '2026-12-18T20:39:28.778Z',
        resolved_at: '2026-12-18T20:30:00.000Z',
      }),
      PAGE_ID
    );
    expect(backdated.duration_minutes).toBeNull();

    // Instantaneous resolution (resolved_at === started_at) -> legitimate 0
    const instant = convertIncident(
      incidentItem({
        started_at: '2026-12-17T16:00:00.000Z',
        resolved_at: '2026-12-17T16:00:00.000Z',
      }),
      PAGE_ID
    );
    expect(instant.duration_minutes).toBe(0);

    // Fallback to created_at when started_at is null
    const fallbackStart = convertIncident(
      incidentItem({
        started_at: null,
        created_at: '2026-12-22T16:00:00.000Z',
        resolved_at: '2026-12-22T16:30:00.000Z',
      }),
      PAGE_ID
    );
    expect(fallbackStart.duration_minutes).toBe(30);

    // Component position: null stays null, 0 stays 0
    expect(convertComponent(componentItem({ position: null }), PAGE_ID).position).toBeNull();
    expect(convertComponent(componentItem({ position: undefined }), PAGE_ID).position).toBeNull();
    expect(convertComponent(componentItem({ position: 0 }), PAGE_ID).position).toBe(0);

    // Maintenance planned_duration_minutes: missing scheduled_until stays null
    expect(
      convertScheduledMaintenance(maintenanceItem({ scheduled_until: null }), PAGE_ID).planned_duration_minutes
    ).toBeNull();
    expect(convertScheduledMaintenance(maintenanceItem(), PAGE_ID).planned_duration_minutes).toBe(1860);
  });

  it('rejects string/numeric/null booleans (no Boolean(val)), unknown enums, bad timestamps, and page_id mismatches', () => {
    for (const badBool of ['false', 'true', 0, 1, null, undefined, {}]) {
      expect(() => convertComponent(componentItem({ group: badBool }), PAGE_ID)).toThrow(StatuspageError);
      expect(() => convertComponent(componentItem({ only_show_if_degraded: badBool }), PAGE_ID)).toThrow(
        StatuspageError
      );
    }

    expect(() => convertIncident(incidentItem({ status: 'closed' }), PAGE_ID)).toThrow(StatuspageError);
    expect(() => convertIncident(incidentItem({ impact: 'severe' }), PAGE_ID)).toThrow(StatuspageError);
    expect(() => convertComponent(componentItem({ status: 'down' }), PAGE_ID)).toThrow(StatuspageError);
    expect(() => convertScheduledMaintenance(maintenanceItem({ status: 'resolved' }), PAGE_ID)).toThrow(
      StatuspageError
    );
    expect(() => convertScheduledMaintenance(maintenanceItem({ impact: 'urgent' }), PAGE_ID)).toThrow(StatuspageError);

    for (const badPosition of [-1, 1.5, '1', Number.MAX_SAFE_INTEGER]) {
      expect(() => convertComponent(componentItem({ position: badPosition }), PAGE_ID)).toThrow(StatuspageError);
    }

    for (const badTs of [
      '',
      '2026-12-22 16:30:56',
      '2026-12-22T16:30:56',
      '2026-02-30T00:00:00.000Z',
      '0050-02-29T00:00:00.000Z',
      '9999-12-31T23:59:59.999-01:00',
      '0000-01-01T00:00:00.000+01:00',
      '2026-12-22T16:30:56.1234Z',
      1700000000000,
    ]) {
      expect(() => convertIncident(incidentItem({ created_at: badTs }), PAGE_ID)).toThrow(StatuspageError);
    }
    expect(utc('0050-02-28T00:00:00.000Z')).toBe('0050-02-28 00:00:00.000');

    expect(() => convertIncident(incidentItem({ incident_updates: null }), PAGE_ID)).toThrow(StatuspageError);
    expect(() => convertIncident(incidentItem({ components: 'none' }), PAGE_ID)).toThrow(StatuspageError);
    expect(() => convertIncident(incidentItem({ page_id: 'otherpage123' }), PAGE_ID)).toThrow(StatuspageError);
  });
});

describe('statuspage DuckDB integration', () => {
  it('loads all 3 tables into DuckDB, preserves NULL vs 0 in AVG, and keeps millisecond precision', async () => {
    stubAllThree(
      [
        incidentItem({
          id: 'i1',
          started_at: '2026-12-22T10:00:00.000Z',
          resolved_at: '2026-12-22T11:00:00.000Z',
        }),
        incidentItem({
          id: 'i2',
          status: 'investigating',
          started_at: '2026-12-22T12:00:00.000Z',
          resolved_at: null,
        }),
        incidentItem({
          id: 'i3',
          started_at: '2026-12-22T13:00:00.500Z',
          resolved_at: '2026-12-22T13:00:00.500Z',
        }),
      ],
      [
        componentItem({ id: 'c1', position: 0 }),
        componentItem({ id: 'c2', position: null }),
      ],
      [maintenanceItem({ id: 'm1' })]
    );
    const engine = new DuckDBEngine({ model: 'offline' });
    try {
      await engine.load({ type: 'statuspage', options: { pageId: PAGE_ID } });
      const schema = await engine.schema();
      expect(schema.models.map((m) => m.name).sort()).toEqual(['components', 'incidents', 'scheduled_maintenances']);

      // AVG over [60, NULL, 0] MUST be 30 (NULL ignored, real 0 included)
      const agg = await engine.execute(
        'SELECT COUNT(*)::INTEGER AS total, COUNT(duration_minutes)::INTEGER AS non_null_dur, AVG(duration_minutes) AS avg_dur FROM incidents'
      );
      expect(agg.data).toEqual([{ total: 3, non_null_dur: 2, avg_dur: 30 }]);

      // Component position NULL vs 0 preserved
      const comp = await engine.execute(
        'SELECT COUNT(*)::INTEGER AS total, COUNT(position)::INTEGER AS non_null_pos, MIN(position)::INTEGER AS min_pos FROM components'
      );
      expect(comp.data).toEqual([{ total: 2, non_null_pos: 1, min_pos: 0 }]);

      // Millisecond precision preserved
      const ms = await engine.execute("SELECT epoch_ms(started_at)::BIGINT AS ms FROM incidents WHERE id = 'i3'");
      expect(Number(ms.data[0].ms)).toBe(Date.parse('2026-12-22T13:00:00.500Z'));
    } finally {
      await engine.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('supports empty tables, resources subset, and tablePrefix', async () => {
    const fetchMock = stubAllThree([], [], []);
    const engine = new DuckDBEngine({ model: 'offline' });
    try {
      await engine.load({
        type: 'statuspage',
        options: {
          pageId: PAGE_ID,
          resources: ['incidents', 'components'],
          tablePrefix: 'gh_',
        },
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const schema = await engine.schema();
      expect(schema.models.map((m) => m.name).sort()).toEqual(['gh_components', 'gh_incidents']);
      const res = await engine.execute('SELECT COUNT(*)::INTEGER AS cnt FROM gh_incidents');
      expect(res.data).toEqual([{ cnt: 0 }]);
    } finally {
      await engine.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('fails closed on maxIncidents/maxMaintenances overflow, duplicate IDs, and envelope page.id mismatch', async () => {
    stubAllThree([incidentItem({ id: 'i1' }), incidentItem({ id: 'i2' })], [], []);
    try {
      await expect(loadStatuspage({ pageId: PAGE_ID, maxIncidents: 1 })).rejects.toThrow(/exceeding maxIncidents/);
    } finally {
      vi.unstubAllGlobals();
    }

    stubAllThree([], [], [maintenanceItem({ id: 'm1' }), maintenanceItem({ id: 'm2' })]);
    try {
      await expect(loadStatuspage({ pageId: PAGE_ID, maxMaintenances: 1 })).rejects.toThrow(
        /exceeding maxMaintenances/
      );
    } finally {
      vi.unstubAllGlobals();
    }

    const id = 'remote-id\nhttps://example.com/path?token=synthetic-secret' + 'x'.repeat(1024);
    stubAllThree([incidentItem({ id }), incidentItem({ id })], [], []);
    try {
      await expect(loadStatuspage({ pageId: PAGE_ID })).rejects.toMatchObject({
        name: 'StatuspageError',
        message: 'Statuspage returned duplicate incidents id at row 2. Nothing was loaded.',
      });
    } finally {
      vi.unstubAllGlobals();
    }

    stubAllThree([incidentItem({ page_id: 'otherpage123' })], [], [], 'otherpage123');
    try {
      await expect(loadStatuspage({ pageId: PAGE_ID })).rejects.toThrow(/page\.id does not match/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
