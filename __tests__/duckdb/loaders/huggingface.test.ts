import { describe, expect, it, vi } from 'vitest';

import { DuckDBEngine } from '../../../src/duckdb';
import {
  isHuggingFaceAuthorUrl,
  isTrustedHuggingFaceTarget,
  parseHuggingFaceAuthor,
  parseHuggingFaceBaseUrl,
  redactHuggingFaceText,
} from '../../../src/duckdb/loaders/huggingface/config';
import { HuggingFaceClient, HuggingFaceError, nextLink } from '../../../src/duckdb/loaders/huggingface/client';
import { convertDataset, convertModel, utc } from '../../../src/duckdb/loaders/huggingface/convert';
import { loadHuggingFace } from '../../../src/duckdb/loaders/huggingface';

const jsonResponse = (body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) =>
  new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });

const modelItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'inclusionAI/demo-model',
  author: 'inclusionAI',
  pipeline_tag: 'text-generation',
  library_name: 'transformers',
  downloads: 1200,
  likes: 45,
  trendingScore: 3.5,
  gated: false,
  private: false,
  disabled: false,
  tags: ['transformers', 'safetensors', 'license:mit'],
  sha: 'abc123',
  createdAt: '2026-11-01T10:20:30.456Z',
  lastModified: '2026-12-01T12:00:00.900Z',
  ...overrides,
});

const datasetItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'inclusionAI/demo-dataset',
  author: 'inclusionAI',
  downloads: 500,
  likes: 12,
  trendingScore: 1,
  gated: 'auto',
  private: false,
  disabled: false,
  tags: ['license:cc-by-4.0', 'size_categories:1K<n<10K', 'format:parquet'],
  sha: 'def456',
  createdAt: '2026-11-05T08:00:00.123Z',
  lastModified: '2026-12-05T09:30:45.789Z',
  ...overrides,
});

describe('huggingface config', () => {
  it('parses bare handles, profile URLs, organization URLs, and custom HTTPS mirrors', () => {
    expect(parseHuggingFaceAuthor('inclusionAI')).toEqual({
      author: 'inclusionAI',
      baseUrl: 'https://huggingface.co',
      apiBase: 'https://huggingface.co/api',
    });
    expect(parseHuggingFaceAuthor('https://huggingface.co/inclusionAI')).toEqual({
      author: 'inclusionAI',
      baseUrl: 'https://huggingface.co',
      apiBase: 'https://huggingface.co/api',
    });
    expect(parseHuggingFaceAuthor('https://huggingface.co/organizations/Qwen')).toEqual({
      author: 'Qwen',
      baseUrl: 'https://huggingface.co',
      apiBase: 'https://huggingface.co/api',
    });
    expect(parseHuggingFaceAuthor('inclusionAI', 'https://hf-mirror.com/')).toEqual({
      author: 'inclusionAI',
      baseUrl: 'https://hf-mirror.com',
      apiBase: 'https://hf-mirror.com/api',
    });
  });

  it('rejects reserved root paths, HTTP, credentials, dot segments, and control characters', () => {
    for (const bad of [
      '',
      '   ',
      '.',
      '..',
      'models',
      'datasets',
      'api',
      'a/b',
      'a\\b',
      'https://huggingface.co/models',
      'https://huggingface.co/organizations',
      'https://huggingface.co/a/b',
      'http://huggingface.co/inclusionAI',
      'https://user:pass@huggingface.co/inclusionAI',
      'https://huggingface.co/foo/../inclusionAI',
      'https://huggingface.co/foo/%2e%2e/inclusionAI',
      'https://huggingface.co/foo/.\t./inclusionAI',
      'https://huggingface.co/foo/.\r./inclusionAI',
      'https://huggingface.co/foo/.\n./inclusionAI',
    ]) {
      expect(() => parseHuggingFaceAuthor(bad), `expected ${JSON.stringify(bad)} to throw`).toThrow();
    }
    for (const badBase of [
      'http://hf-mirror.com',
      'https://user:pass@hf-mirror.com',
      'https://hf-mirror.com?token=hf_secret',
      'https://hf-mirror.com#frag',
      'https://hf-mirror.com/foo/../bar',
    ]) {
      expect(() => parseHuggingFaceBaseUrl(badBase), `expected ${JSON.stringify(badBase)} to throw`).toThrow(
        /Invalid Hugging Face baseUrl/
      );
      try {
        parseHuggingFaceBaseUrl(badBase);
      } catch (error) {
        expect(String(error)).not.toContain('hf_secret');
        expect(String(error)).not.toContain('pass');
      }
    }
  });

  it('detects Hugging Face URLs and scopes ambient env tokens strictly to trusted HTTPS hosts', () => {
    expect(isHuggingFaceAuthorUrl('https://huggingface.co/inclusionAI')).toBe(true);
    expect(isHuggingFaceAuthorUrl('https://huggingface.co/organizations/inclusionAI')).toBe(true);
    expect(isHuggingFaceAuthorUrl('https://huggingface.co/models')).toBe(false);
    expect(isHuggingFaceAuthorUrl('http://huggingface.co/inclusionAI')).toBe(false);

    expect(isTrustedHuggingFaceTarget('inclusionAI')).toBe(true);
    expect(isTrustedHuggingFaceTarget('https://huggingface.co/inclusionAI')).toBe(true);
    expect(isTrustedHuggingFaceTarget('inclusionAI', 'https://hf-mirror.com')).toBe(false);
    expect(isTrustedHuggingFaceTarget('inclusionAI', 'http://huggingface.co')).toBe(false);
    expect(isTrustedHuggingFaceTarget('inclusionAI', 'https://huggingface.co:8443')).toBe(false);
  });

  it('redacts tokens and query strings from diagnostic text', () => {
    const out = redactHuggingFaceText(
      'GET https://huggingface.co/api/models?author=a&token=hf_fake123 failed with hf_fake123',
      'hf_fake123'
    );
    expect(out).not.toContain('hf_fake123');
    expect(out).not.toContain('?author=');
    expect(out).toContain('[REDACTED]');
  });
});

describe('huggingface Link parsing & client security', () => {
  it('parses RFC 8288 rel=next outside quotes and angle brackets', () => {
    expect(nextLink('<https://huggingface.co/api/models?cursor=abc>; rel="next"')).toEqual({
      target: 'https://huggingface.co/api/models?cursor=abc',
    });
    expect(nextLink('<https://huggingface.co/api/models?cursor=abc>; title="Models, page 2"; rel=next')).toEqual({
      target: 'https://huggingface.co/api/models?cursor=abc',
    });
    expect(nextLink('<?cursor=c1>; rel=next')).toEqual({ target: '?cursor=c1' });
    expect(nextLink('<>; rel="next"')).toEqual({ target: '' });
    expect(nextLink('<https://huggingface.co/api/models?cursor=x>; title="mentions; rel=next, fake"; rel="prev"')).toBe(
      undefined
    );
    expect(nextLink('<https://huggingface.co/api/models?cursor=abc>; rel="prev next"')).toEqual({
      target: 'https://huggingface.co/api/models?cursor=abc',
    });
  });

  it('rejects empty rel=next targets and follows relative cursor references on the same endpoint', async () => {
    for (const link of ['<>; rel="next"', '<   >; rel=next']) {
      const fetchMock = vi.fn(async () => jsonResponse([modelItem({ id: 'inclusionAI/A' })], { headers: { link } }));
      vi.stubGlobal('fetch', fetchMock);
      try {
        await expect(loadHuggingFace({ author: 'inclusionAI' })).rejects.toThrow(/target is empty/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        vi.unstubAllGlobals();
      }
    }

    const seenUrls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('/api/models') && seenUrls.length === 1) {
        return jsonResponse([modelItem({ id: 'inclusionAI/A' })], {
          headers: { link: '<?cursor=c1>; rel="next"' },
        });
      }
      if (url.includes('/api/models') && url.includes('cursor=c1')) {
        return jsonResponse([modelItem({ id: 'inclusionAI/B' })]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = new HuggingFaceClient('https://huggingface.co/api', undefined, 10000);
      const ids: string[] = [];
      await client.forEachItem('/models', 'inclusionAI', (item) => ids.push((item as { id: string }).id));
      expect(ids).toEqual(['inclusionAI/A', 'inclusionAI/B']);
      expect(seenUrls).toHaveLength(2);
      const second = new URL(seenUrls[1]);
      expect(second.pathname).toBe('/api/models');
      expect(second.searchParams.get('author')).toBe('inclusionAI');
      expect(second.searchParams.get('limit')).toBe('100');
      expect(second.searchParams.get('full')).toBe('true');
      expect(second.searchParams.get('cursor')).toBe('c1');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('follows valid cursor pagination and rebuilds URLs strictly from initial params', async () => {
    const seenUrls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      seenUrls.push(url);
      if (seenUrls.length === 1) {
        return jsonResponse([modelItem({ id: 'inclusionAI/m1' })], {
          headers: {
            link: '<https://huggingface.co/api/models?author=inclusionAI&limit=100&full=true&cursor=c1&extra=ignored>; rel="next"',
          },
        });
      }
      return jsonResponse([modelItem({ id: 'inclusionAI/m2' })]);
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const client = new HuggingFaceClient('https://huggingface.co/api', 'hf_test_token', 10000);
      const ids: string[] = [];
      await client.forEachItem('/models', 'inclusionAI', (item) => ids.push((item as { id: string }).id));
      expect(ids).toEqual(['inclusionAI/m1', 'inclusionAI/m2']);
      expect(seenUrls).toHaveLength(2);
      expect(seenUrls[1]).toContain('cursor=c1');
      expect(seenUrls[1]).not.toContain('extra=ignored');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects pagination links with credentials, wrong endpoint, wrong filter, or repeated cursor', async () => {
    const badLinks = [
      '<https://user:pass@huggingface.co/api/models?cursor=c1>; rel="next"',
      '<https://huggingface.co/api/models?cursor=c1&token=hf_leak>; rel="next"',
      '<https://huggingface.co/api/models?cursor=c1&api%5Fkey=hf_leak>; rel="next"',
      '<https://evil.example/api/models?cursor=c1>; rel="next"',
      '<https://huggingface.co/api/datasets?cursor=c1>; rel="next"',
      '<https://huggingface.co/api/models?author=other&cursor=c1>; rel="next"',
      '<https://huggingface.co/api/models?full=true>; rel="next"',
    ];
    for (const link of badLinks) {
      const fetchMock = vi.fn(async () => jsonResponse([modelItem()], { headers: { link } }));
      vi.stubGlobal('fetch', fetchMock);
      try {
        const client = new HuggingFaceClient('https://huggingface.co/api', 'hf_secret', 10000);
        await expect(client.forEachItem('/models', 'inclusionAI', () => {})).rejects.toThrow(HuggingFaceError);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        vi.unstubAllGlobals();
      }
    }

    // Repeated cursor
    const loopFetch = vi.fn(async () =>
      jsonResponse([modelItem()], {
        headers: { link: '<https://huggingface.co/api/models?cursor=same>; rel="next"' },
      })
    );
    vi.stubGlobal('fetch', loopFetch);
    try {
      const client = new HuggingFaceClient('https://huggingface.co/api', undefined, 10000);
      await expect(client.forEachItem('/models', 'inclusionAI', () => {})).rejects.toThrow(/repeated a cursor/);
      expect(loopFetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects redirects and redacts tokens on HTTP and network errors before retry wait', async () => {
    for (const status of [302, 401, 403, 404, 500]) {
      const fetchMock = vi.fn(async () =>
        jsonResponse({ error: 'boom hf_secret https://huggingface.co/api/models?token=hf_secret' }, { status })
      );
      vi.stubGlobal('fetch', fetchMock);
      try {
        let now = 0;
        const clock = {
          now: () => now,
          sleep: async (ms: number) => {
            now += ms;
          },
        };
        const client = new HuggingFaceClient('https://huggingface.co/api', 'hf_secret', 500, clock);
        await expect(client.forEachItem('/models', 'inclusionAI', () => {})).rejects.toThrow(HuggingFaceError);
        try {
          await client.forEachItem('/models', 'inclusionAI', () => {});
        } catch (error) {
          expect(String(error)).not.toContain('hf_secret');
          expect(String(error)).not.toContain('?token=');
        }
      } finally {
        vi.unstubAllGlobals();
      }
    }

    // Network failure exceeding deadline must stay wrapped and redacted
    const netFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED https://huggingface.co/api/models?token=hf_secret hf_secret');
    });
    vi.stubGlobal('fetch', netFetch);
    try {
      const clock = {
        now: () => 0,
        sleep: async () => {
          throw new Error('should not sleep');
        },
      };
      const client = new HuggingFaceClient('https://huggingface.co/api', 'hf_secret', 100, clock);
      try {
        await client.forEachItem('/models', 'inclusionAI', () => {});
        expect.unreachable('should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(HuggingFaceError);
        expect(String(error)).not.toContain('hf_secret');
        expect(String(error)).not.toContain('?token=');
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('huggingface conversion & DuckDB integration', () => {
  it('preserves UTC millisecond precision, tags array, license, size_category, and gated enum', () => {
    expect(utc('2026-12-01T12:00:00.900Z')).toBe('2026-12-01 12:00:00.900');
    const model = convertModel(modelItem());
    expect(model.license).toBe('mit');
    expect(model.gated).toBe('false');
    expect(model.is_private).toBe(false);
    expect(model.is_disabled).toBe(false);
    expect(model.tags).toEqual(['transformers', 'safetensors', 'license:mit']);
    expect(model.last_modified).toBe('2026-12-01 12:00:00.900');

    const dataset = convertDataset(datasetItem());
    expect(dataset.license).toBe('cc-by-4.0');
    expect(dataset.size_category).toBe('1K<n<10K');
    expect(dataset.gated).toBe('auto');

    // Missing counts & booleans stay null; real zeros stay 0.
    const sparse = convertModel({
      id: 'inclusionAI/sparse',
      downloads: 0,
      likes: null,
      private: undefined,
      disabled: null,
      gated: undefined,
    });
    expect(sparse.downloads).toBe(0);
    expect(sparse.likes).toBeNull();
    expect(sparse.is_private).toBeNull();
    expect(sparse.is_disabled).toBeNull();
    expect(sparse.gated).toBeNull();
  });

  it('rejects invalid counts, string booleans, and unrecognized gated states instead of coercing them', () => {
    for (const bad of [-1, 1.5, '10', Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => convertModel(modelItem({ downloads: bad }))).toThrow(HuggingFaceError);
      expect(() => convertModel(modelItem({ likes: bad }))).toThrow(HuggingFaceError);
    }
    expect(() => convertModel(modelItem({ trendingScore: 'hot' }))).toThrow(HuggingFaceError);
    expect(() => convertModel(modelItem({ private: 'false' }))).toThrow(HuggingFaceError);
    expect(() => convertModel(modelItem({ disabled: 'false' }))).toThrow(HuggingFaceError);
    expect(() => convertDataset(datasetItem({ private: 'true' }))).toThrow(HuggingFaceError);
    for (const badGated of ['pending', 'false', 'true', 1, {}]) {
      expect(() => convertModel(modelItem({ gated: badGated }))).toThrow(HuggingFaceError);
    }
  });

  it('preserves NULL likes so AVG(likes) on [10, null] equals 10 and keeps real zeros as 0', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/models') {
        return jsonResponse([
          modelItem({ id: 'inclusionAI/m1', downloads: 0, likes: 10 }),
          modelItem({ id: 'inclusionAI/m2', downloads: null, likes: null }),
        ]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal('fetch', fetchMock);
    const engine = new DuckDBEngine({ model: 'offline' });
    try {
      await engine.load({ type: 'huggingface', options: { author: 'inclusionAI' } });
      const res = await engine.execute(
        'SELECT AVG(likes) AS avg_likes, MIN(downloads)::INTEGER AS min_dl, COUNT(downloads)::INTEGER AS dl_non_null FROM models'
      );
      expect(res.data).toEqual([{ avg_likes: 10, min_dl: 0, dl_non_null: 1 }]);
    } finally {
      await engine.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('loads models and datasets into DuckDB and supports SQL aggregation and schema discovery', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/models') {
        return jsonResponse([
          modelItem({ id: 'inclusionAI/m1', pipeline_tag: 'text-generation', downloads: 1000, likes: 50 }),
          modelItem({ id: 'inclusionAI/m2', pipeline_tag: 'text-to-image', downloads: 2000, likes: 150 }),
        ]);
      }
      if (url.pathname === '/api/datasets') {
        return jsonResponse([datasetItem({ id: 'inclusionAI/d1', downloads: 400, likes: 20 })]);
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const engine = new DuckDBEngine({ model: 'offline' });
    try {
      await engine.load({ type: 'huggingface', options: { author: 'inclusionAI' } });
      const schema = await engine.schema();
      expect(schema.models.map((m) => m.name).sort()).toEqual(['datasets', 'models']);
      const res = await engine.execute(
        `SELECT 'models' AS tbl, COUNT(*)::INTEGER AS cnt, SUM(downloads)::INTEGER AS dl FROM models
         UNION ALL
         SELECT 'datasets' AS tbl, COUNT(*)::INTEGER AS cnt, SUM(downloads)::INTEGER AS dl FROM datasets
         ORDER BY tbl`
      );
      expect(res.data).toEqual([
        { tbl: 'datasets', cnt: 1, dl: 400 },
        { tbl: 'models', cnt: 2, dl: 3000 },
      ]);
      const ms = await engine.execute(
        'SELECT epoch_ms(last_modified)::BIGINT AS ms FROM models WHERE id = \'inclusionAI/m1\''
      );
      expect(Number(ms.data[0].ms)).toBe(Date.parse('2026-12-01T12:00:00.900Z'));
    } finally {
      await engine.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('enforces maxRecords across models and datasets combined', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/models') {
        return jsonResponse([modelItem({ id: 'inclusionAI/m1' })]);
      }
      return jsonResponse([datasetItem({ id: 'inclusionAI/d1' })]);
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      await expect(loadHuggingFace({ author: 'inclusionAI', maxRecords: 1 })).rejects.toThrow(/more than 1/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
