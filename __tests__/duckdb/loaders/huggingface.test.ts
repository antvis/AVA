import { afterEach, describe, expect, it, vi } from 'vitest';

import { DuckDBEngine } from '../../../src/duckdb';
import {
  isHuggingFaceAuthorUrl,
  isTrustedHuggingFaceTarget,
  parseHuggingFaceAuthor,
  parseHuggingFaceBaseUrl,
} from '../../../src/duckdb/loaders/huggingface/config';
import { HuggingFaceClient, HuggingFaceError } from '../../../src/duckdb/loaders/huggingface/client';
import { convertDataset, convertModel, utc } from '../../../src/duckdb/loaders/huggingface/convert';
import { loadHuggingFace } from '../../../src/duckdb/loaders/huggingface';
import { mockFetch } from '../../fixtures/fetch';
import { sourceCLI } from '../../fixtures/source-cli';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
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

describe('Hugging Face CLI', () => {
  it('scopes credentials to the Hub and supports a fallback token', async () => {
    vi.stubEnv('HF_TOKEN', 'fixture');
    vi.stubEnv('HUGGINGFACE_HUB_TOKEN', 'fallback');
    const author = 'inclusionAI';
    const url = 'https://huggingface.co/' + author;
    const mirror = { author, baseUrl: 'https://mirror.example.org' };
    const sources = await sourceCLI([url, '@mirror'], {}, { type: 'huggingface', options: { ...mirror } });
    expect(sources.map((source) => source.options)).toEqual([{ author: url, token: 'fixture' }, mirror]);
    vi.stubEnv('HF_TOKEN', undefined);
    expect(await sourceCLI([author], { type: 'huggingface' })).toEqual([
      { type: 'huggingface', options: { author, token: 'fallback' } },
    ]);
  });
  it.each([{ author: ' ' }, { author: 'a', extra: true }, { author: 'a', maxRecords: 20001 }])(
    'rejects invalid options %j',
    async (options) => {
      await expect(sourceCLI(['-'], {}, { type: 'huggingface', options })).rejects.toThrow();
    }
  );
});

describe('Hugging Face config', () => {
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
});

describe('Hugging Face client', () => {
  const api = 'https://huggingface.co/api';
  async function read() {
    const client = new HuggingFaceClient(api, 'hf_secret', 500);
    const items: unknown[] = [];
    await client.forEachItem('/models', 'inclusionAI', (item) => items.push(item));
    return items;
  }
  it.each(['?cursor=c1', `${api}/models?author=inclusionAI&limit=100&full=true&cursor=c1&extra=ignored`])(
    'follows %s with only the initial filters and cursor',
    async (target) => {
      const fetch = mockFetch(Response.json([1], { headers: { link: `<${target}>; rel=next` } }), Response.json([2]));
      expect(await read()).toEqual([1, 2]);
      const [url, init] = fetch.mock.calls[1];
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer hf_secret' });
      const next = new URL(String(url));
      expect(next.pathname).toBe('/api/models');
      expect(Object.fromEntries(next.searchParams)).toEqual({
        author: 'inclusionAI',
        limit: '100',
        full: 'true',
        cursor: 'c1',
      });
    }
  );

  it.each([
    '',
    '   ',
    'https://user:pass@huggingface.co/api/models?cursor=c1',
    '?cursor=c1&token=hf_leak',
    '?cursor=c1&api%5Fkey=hf_leak',
    'https://evil.example/api/models?cursor=c1',
    '/api/datasets?cursor=c1',
    '?author=other&cursor=c1',
    '?full=true',
    '?cursor=a&cursor=b',
    '?cursor=',
    '?cursor=x&limit=1',
  ])('rejects an invalid next link "%s" before following it', async (target) => {
    const fetch = mockFetch(Response.json([1], { headers: { link: `<${target}>; rel=next` } }));
    await expect(read()).rejects.toThrow(HuggingFaceError);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('stops at a repeated cursor', async () => {
    const page = () => Response.json([1], { headers: { link: '<?cursor=same>; rel=next' } });
    const fetch = mockFetch(page(), page());
    await expect(read()).rejects.toThrow(/repeated a cursor/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([302, 401, 403, 404, 500, 0])('keeps the bearer token out of failures (%i)', async (status) => {
    const message = 'hf_secret https://huggingface.co/api/models?token=hf_secret';
    mockFetch(status ? Response.json({ error: message }, { status }) : new Error(message));
    const request = read();
    await expect(request).rejects.toThrow(HuggingFaceError);
    await expect(request).rejects.not.toThrow(/hf_secret|token=/);
  });
});

describe('Hugging Face conversion & DuckDB integration', () => {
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

  it('keeps zero, null, and timestamp precision across models and datasets', async () => {
    mockFetch(
      Response.json([
        modelItem({ id: 'inclusionAI/m1', downloads: 0, likes: 10 }),
        modelItem({ id: 'inclusionAI/m2', downloads: null, likes: null }),
      ]),
      Response.json([datasetItem({ downloads: 400 })])
    );
    const engine = new DuckDBEngine({ model: 'offline' });
    try {
      await engine.load({ type: 'huggingface', options: { author: 'inclusionAI', maxRecords: 3 } });
      expect((await engine.schema()).models.map((m) => m.name).sort()).toEqual(['datasets', 'models']);
      const result =
        await engine.execute(`SELECT AVG(likes) AS avg_likes, MIN(downloads) AS min_dl, COUNT(downloads) AS dl_non_null,
       MIN(epoch_ms(last_modified)) AS ms, (SELECT SUM(downloads) FROM datasets) AS dataset_dl FROM models`);
      expect(result.data).toEqual([
        { avg_likes: 10, min_dl: 0, dl_non_null: 1, ms: Date.parse('2026-12-01T12:00:00.900Z'), dataset_dl: 400 },
      ]);
    } finally {
      await engine.dispose();
    }
  });

  it('enforces maxRecords across both resources', async () => {
    mockFetch(Response.json([modelItem()]), Response.json([datasetItem()]));
    await expect(loadHuggingFace({ author: 'inclusionAI', maxRecords: 1 })).rejects.toThrow(/more than 1/);
  });
});
