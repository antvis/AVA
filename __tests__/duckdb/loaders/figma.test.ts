import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { FigmaClient } from '../../../src/duckdb/loaders/figma/client';
import { isFigmaFileUrl, parseFigmaFile } from '../../../src/duckdb/loaders/figma/config';
import { convertComments, convertFile, convertVersions } from '../../../src/duckdb/loaders/figma/convert';
import { readFigmaSnapshot } from '../../../src/duckdb/loaders/figma/read';
import { mockFetch } from '../../fixtures/fetch';
import sample from '../../fixtures/figma.json';
import { sourceCLI } from '../../fixtures/source-cli';

import type { FigmaRow } from '../../../src/duckdb/loaders/figma/convert';

const key = sample.key;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function mockFigmaFetch(fixture: typeof sample) {
  const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/comments')) return Response.json(fixture.comments);
    if (url.pathname.endsWith('/versions')) {
      return Response.json(url.searchParams.has('before') ? fixture.versions[1] : fixture.versions[0]);
    }
    if (url.pathname === `/v1/files/${fixture.key}`) return Response.json(fixture.file);
    throw new Error(`Unexpected Figma request: ${url.pathname}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('Figma CLI', () => {
  const url = `https://www.figma.com/design/${key}/Checkout`;
  it('detects file links, accepts keys and preserves explicit access tokens', async () => {
    vi.stubEnv('FIGMA_TOKEN', undefined);
    expect(await sourceCLI([key], { type: 'figma' })).toEqual([{ type: 'figma', options: { file: key } }]);
    vi.stubEnv('FIGMA_TOKEN', 'ambient');
    const config = { type: 'figma', options: { file: key, token: 'explicit' } };
    expect(await sourceCLI([url, '@file'], {}, config)).toEqual([
      { type: 'figma', options: { file: url, token: 'ambient' } },
      config,
    ]);
  });
  it('rejects incompatible arguments', async () => {
    await expect(sourceCLI([url], { engine: 'python' })).rejects.toThrow(/duckdb/);
    await expect(sourceCLI([url], { type: 'figma' })).rejects.toThrow(/cannot be combined/);
  });
  it.each([{ file: key, maxNodes: 0 }, { file: key, timeoutMs: 120000 }, { file: key, endpoint: 'other' }, {}])(
    'rejects invalid options %j',
    async (options) => {
      await expect(sourceCLI(['-'], {}, { type: 'figma', options })).rejects.toThrow();
    }
  );
});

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
    const fetch = mockFetch(
      Response.json({ ok: true }),
      Response.json({ comments: [] }),
      Response.json({ versions: [] })
    );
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
    const fetch = mockFetch(
      Response.json({ ok: true }),
      Response.json({ comments: [] }),
      Response.json({ versions: [] })
    );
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
    mockFetch(
      Response.json({ err: 'bad gateway' }, { status: 502 }),
      new TypeError('fetch failed'),
      Response.json({ ok: true })
    );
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
function by(rows: FigmaRow[], column: string, value: unknown): FigmaRow {
  const row = rows.find((entry) => entry[column] === value);
  if (!row) throw new Error(`Missing row where ${column}=${String(value)}`);
  return row;
}

describe('Figma conversion', () => {
  it('flattens pages, nodes, components, component sets, and styles', () => {
    const fixture = structuredClone(sample);
    const data = convertFile(fixture.file, fixture.key);
    expect(data.pages).toHaveLength(3);
    expect(data.nodes).toHaveLength(22);
    expect(data.pages.map((page) => [page.page_id, page.name, page.page_index])).toEqual([
      ['0:1', 'Components', 0],
      ['0:2', 'Checkout', 1],
      ['0:3', 'Profile', 2],
    ]);

    const primary = by(data.nodes, 'node_id', '2:2');
    expect(primary).toMatchObject({
      page_name: 'Checkout',
      frame_name: 'Checkout Screen',
      node_type: 'INSTANCE',
      component_id: '1:1',
      component_name: 'Button/Primary',
      component_set_id: '1:50',
      component_set_name: 'Button',
      in_component_definition: false,
    });

    const nestedIcon = by(data.nodes, 'node_id', '1:2');
    expect(nestedIcon).toMatchObject({
      node_type: 'INSTANCE',
      component_id: '9:9',
      component_name: 'Icon',
      in_component_definition: true,
    });

    const nestedPrimary = by(data.nodes, 'node_id', '1:31');
    expect(nestedPrimary).toMatchObject({ component_name: 'Button/Primary', in_component_definition: true });

    const hidden = by(data.nodes, 'node_id', '2:20');
    expect(hidden).toMatchObject({ visible: false, locked: true, node_type: 'FRAME' });

    const title = by(data.nodes, 'node_id', '2:8');
    expect(title).toMatchObject({
      characters: 'Checkout',
      font_family: 'Inter',
      font_size: 24,
      font_weight: 700,
      text_style_id: '5:2',
    });

    expect(data.components).toHaveLength(6);
    expect(by(data.components, 'node_id', '1:40')).toMatchObject({
      name: 'Badge',
      remote: false,
      page_name: 'Components',
    });
    expect(by(data.components, 'node_id', '9:9')).toMatchObject({
      name: 'Icon',
      remote: true,
      page_id: null,
    });
    expect(by(data.components, 'node_id', '1:1')).toMatchObject({ component_set_name: 'Button' });

    expect(data.componentSets).toHaveLength(1);
    expect(data.componentSets[0]).toMatchObject({ node_id: '1:50', set_key: 'k-button', name: 'Button' });

    expect(data.styles.map((style) => [style.style_id, style.style_type])).toEqual([
      ['5:1', 'FILL'],
      ['5:2', 'TEXT'],
      ['5:3', 'EFFECT'],
      ['5:4', 'GRID'],
    ]);
  });

  it('resolves comment threads, resolution duration, and node pages', () => {
    const fixture = structuredClone(sample);
    const data = convertFile(fixture.file, fixture.key);
    const comments = convertComments(fixture.comments, data.nodeById);
    const roots = comments.filter((comment) => !comment.is_reply);
    expect(roots).toHaveLength(6);
    expect(comments).toHaveLength(8);

    const solved = by(comments, 'comment_id', 'c1');
    expect(solved).toMatchObject({
      is_reply: false,
      thread_id: 'c1',
      is_resolved: true,
      resolution_hours: 12,
      node_name: 'Checkout Screen',
      page_name: 'Checkout',
      x: 10,
      y: 20,
      reactions: 1,
    });

    const reply = by(comments, 'comment_id', 'c7');
    expect(reply).toMatchObject({ is_reply: true, thread_id: 'c1', resolution_hours: null });

    const unresolved = by(comments, 'comment_id', 'c3');
    expect(unresolved).toMatchObject({
      is_resolved: false,
      resolution_hours: null,
      node_name: 'Profile Screen',
      page_name: 'Profile',
    });
  });

  it('converts paginated version history pages', () => {
    const fixture = structuredClone(sample);
    const first = convertVersions(fixture.versions[0]);
    const second = convertVersions(fixture.versions[1]);
    expect(first.versions).toHaveLength(2);
    expect(first.nextPage).toContain('before=v2');
    expect(first.versions[0]).toMatchObject({
      version_id: 'v3',
      author_handle: 'Alice',
      created_at: '2026-03-01 00:00:00',
    });
    expect(second.versions).toHaveLength(1);
    expect(second.nextPage).toBeNull();
  });

  it('fails closed on unsupported editors, duplicate ids, and malformed responses', async () => {
    const fixture = structuredClone(sample);
    expect(() => convertFile({ ...fixture.file, editorType: 'slides' }, fixture.key)).toThrow(
      'only Figma Design and FigJam files are supported'
    );

    const duplicate = structuredClone(fixture.file);
    const page = (duplicate.document as { children: { children: { id: string }[] }[] }).children[1];
    page.children.push({ id: '2:2', name: 'Duplicate', type: 'FRAME', children: [] });
    expect(() => convertFile(duplicate, fixture.key)).toThrow('Duplicate node id');

    expect(() => convertComments({ comments: [{}] }, new Map())).toThrow('non-empty string');

    expect(() => convertVersions({ versions: [{ id: 'v', created_at: 'yesterday', user: {} }] })).toThrow(
      'expected an ISO 8601 time'
    );
  });
});

describe('Figma snapshot reader', () => {
  it('reads the file, comments, and paginated versions', async () => {
    const fixture = structuredClone(sample);
    const fetch = mockFigmaFetch(fixture);
    const snapshot = await readFigmaSnapshot({ file: fixture.key, token: 'test-token' });
    expect(snapshot.pages).toHaveLength(3);
    expect(snapshot.nodes).toHaveLength(22);
    expect(snapshot.comments).toHaveLength(8);
    expect(snapshot.versions).toHaveLength(3);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('reads a branch URL with the branch key in requests and file_info', async () => {
    const fixture = structuredClone(sample);
    const fetch = mockFigmaFetch({ ...fixture, key: 'BranchFile456' });
    const snapshot = await readFigmaSnapshot({
      file: 'https://www.figma.com/design/MainFile123/branch/BranchFile456/Review',
      token: 'test-token',
    });
    expect(snapshot.fileInfo.file_key).toBe('BranchFile456');
    expect(new URL(String(fetch.mock.calls[0][0])).pathname).toBe('/v1/files/BranchFile456');
    expect(String(fetch.mock.calls[1][0])).toContain('/v1/files/BranchFile456/comments');
  });

  it('uses FIGMA_TOKEN when options.token is omitted', async () => {
    const fixture = structuredClone(sample);
    mockFigmaFetch(fixture);
    vi.stubEnv('FIGMA_TOKEN', 'env-token');
    const snapshot = await readFigmaSnapshot({ file: fixture.key });
    expect(snapshot.nodes).toHaveLength(22);
  });

  it('requires a token before fetching', async () => {
    const fixture = structuredClone(sample);
    const fetch = mockFigmaFetch(fixture);
    vi.stubEnv('FIGMA_TOKEN', '');
    await expect(readFigmaSnapshot({ file: fixture.key })).rejects.toThrow('Set a valid Figma access token');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('skips comments and versions when disabled', async () => {
    const fixture = structuredClone(sample);
    const fetch = mockFigmaFetch(fixture);
    const snapshot = await readFigmaSnapshot({
      file: fixture.key,
      token: 'test-token',
      includeComments: false,
      includeVersions: false,
    });
    expect(snapshot.comments).toEqual([]);
    expect(snapshot.versions).toEqual([]);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('fails closed on node, comment, and version limits', async () => {
    const fixture = structuredClone(sample);
    mockFigmaFetch(fixture);
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't', maxNodes: 1 })).rejects.toThrow('maxNodes (1)');
    mockFigmaFetch(fixture);
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't', maxComments: 1 })).rejects.toThrow(
      'maxComments (1)'
    );
    mockFigmaFetch(fixture);
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't', maxVersions: 1 })).rejects.toThrow(
      'maxVersions (1)'
    );
  });

  it('rejects malformed comment responses and repeated version pages', async () => {
    const fixture = structuredClone(sample);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/comments')) return Response.json({ comments: null });
        if (url.pathname.endsWith('/versions')) {
          return Response.json({
            versions: fixture.versions[0].versions,
            pagination: { next_page: 'https://api.figma.com/v1/files/FIXTUREfigma0000000000/versions?before=x' },
          });
        }
        return Response.json(fixture.file);
      })
    );
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't' })).rejects.toThrow('Invalid comments response');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/comments')) return Response.json(fixture.comments);
        if (url.pathname.endsWith('/versions')) {
          return Response.json({
            versions: fixture.versions[0].versions,
            pagination: { next_page: 'https://api.figma.com/v1/files/FIXTUREfigma0000000000/versions?before=x' },
          });
        }
        return Response.json(fixture.file);
      })
    );
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't' })).rejects.toThrow(
      'Version pagination did not advance consistently'
    );
  });
});

describe('Figma source integration (offline)', { timeout: 20000 }, () => {
  const componentUsage = `SELECT c.node_id AS component_id, c.name AS component, count(n.node_id) AS instances
      FROM components c
      LEFT JOIN nodes n
        ON n.node_type = 'INSTANCE'
       AND n.component_id = c.node_id
       AND NOT n.in_component_definition
      GROUP BY c.node_id, c.name
      ORDER BY instances DESC, component, component_id`;
  let ava: AVA;

  beforeEach(() => {
    ava = new AVA({ llm: { model: 'offline-test' } });
  });

  afterEach(async () => {
    await ava.dispose();
  });

  async function load(includeComments = true, includeVersions = true) {
    const fixture = structuredClone(sample);
    mockFigmaFetch(fixture);
    await ava.source({
      type: 'figma',
      options: {
        file: fixture.key,
        token: 'test-token',
        includeComments,
        includeVersions,
      },
    });
    return fixture;
  }

  it('creates eight typed tables and verifies component usage', async () => {
    const fixture = await load();
    const schema = await ava.schema();
    expect(schema.models.map((model) => model.name).sort()).toEqual([...fixture.expected.tables].sort());
    expect(schema.models.find((model) => model.name === 'nodes')?.primaryKey).toBe('node_id');
    expect(schema.models.find((model) => model.name === 'comments')?.primaryKey).toBe('comment_id');
    expect(
      schema.models.find((model) => model.name === 'nodes')?.columns.find((entry) => entry.name === 'node_type')?.type
    ).toContain('ENUM(');

    const usage = await ava.query(componentUsage);
    expect(usage.data).toEqual(fixture.expected.componentUsage);
  });

  it('keeps same-named components separate by node id', async () => {
    const fixture = structuredClone(sample);
    const components = fixture.file.components;
    for (const component of Object.values(components)) component.name = 'Shared';
    mockFigmaFetch(fixture);
    await ava.source({ type: 'figma', options: { file: fixture.key, token: 'test-token' } });

    const usage = await ava.query(componentUsage);
    expect(usage.data).toEqual([
      { component_id: '1:1', component: 'Shared', instances: 4 },
      { component_id: '1:20', component: 'Shared', instances: 2 },
      { component_id: '1:30', component: 'Shared', instances: 2 },
      { component_id: '1:10', component: 'Shared', instances: 0 },
      { component_id: '1:40', component: 'Shared', instances: 0 },
      { component_id: '9:9', component: 'Shared', instances: 0 },
    ]);
  });

  it('verifies comment resolution and author distribution', async () => {
    const fixture = await load();
    const health = await ava.query(`SELECT count(*) AS total_comments,
        count(*) FILTER (WHERE is_resolved) AS resolved_comments,
        round(100.0 * count(*) FILTER (WHERE is_resolved) / nullif(count(*), 0), 1) AS resolved_pct,
        round(avg(resolution_hours), 1) AS avg_resolution_hours
      FROM comments
      WHERE NOT is_reply`);
    expect(health.data).toEqual([fixture.expected.commentHealth]);

    const authors = await ava.query(`SELECT author_handle, count(*) AS comments
      FROM comments
      WHERE NOT is_reply
      GROUP BY author_handle
      ORDER BY comments DESC, author_handle`);
    expect(authors.data).toEqual(fixture.expected.commentAuthors);
  });

  it('verifies paginated version months', async () => {
    const fixture = await load();
    const months = await ava.query(`SELECT strftime(created_at, '%Y-%m') AS month, count(*) AS versions
      FROM versions
      GROUP BY month
      ORDER BY month`);
    expect(months.data).toEqual(fixture.expected.versionMonths);
  });

  it('skips comments and versions while preserving the empty table schema', async () => {
    await load(false, false);
    const result = await ava.query(
      'SELECT (SELECT count(*) FROM comments) AS comments, (SELECT count(*) FROM versions) AS versions'
    );
    expect(result.data).toEqual([{ comments: 0, versions: 0 }]);
    expect((await ava.schema()).models).toHaveLength(8);
    expect((await ava.schema()).models.find((model) => model.name === 'comments')?.columns).not.toHaveLength(0);
  });

  it('releases the failed engine without exposing a partial dataset', async () => {
    const fixture = structuredClone(sample);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ...fixture.file, editorType: 'slides' }))
    );
    await expect(ava.source({ type: 'figma', options: { file: fixture.key, token: 'test-token' } })).rejects.toThrow(
      'only Figma Design and FigJam files are supported'
    );
    expect(ava.engine).toBeNull();
  });
});
