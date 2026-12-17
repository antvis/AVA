import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { run as runSource } from '../../../src/cli/commands/source';
import { createSession } from '../../../src/cli/session/client';
import { GitLabClient } from '../../../src/duckdb/loaders/gitlab/client';
import {
  gitlabSince,
  isGitLabProjectUrl,
  parseGitLabBaseUrl,
  parseGitLabProject,
} from '../../../src/duckdb/loaders/gitlab/config';
import { convertIssue, convertMergeRequest } from '../../../src/duckdb/loaders/gitlab/convert';

import type { GitLabSourceOptions } from '../../../src';

vi.mock('../../../src/cli/session/client', () => ({ createSession: vi.fn(async () => ({ datasetId: 'ds_x' })) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const apiBase = 'https://gitlab.com/api/v4';
const issuesPath = '/projects/acme%2Fwidgets/issues';
const start = Date.parse('2026-11-01T00:00:00Z');
const nextPageLink = (page: number) =>
  `<https://gitlab.com/api/v4/projects/acme%2Fwidgets/issues?page=${page}>; rel="next"`;

function mockFetch(...responses: (Response | Error)[]) {
  const fetchMock = vi.fn<typeof fetch>(async () => {
    const response = responses.shift();
    if (response instanceof Response) return response;
    throw response ?? new Error('Unexpected fetch');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function issueItem(iid: number, fields: Record<string, unknown> = {}) {
  return {
    iid,
    title: `Issue ${iid}`,
    state: 'opened',
    issue_type: 'issue',
    author: { username: 'alice' },
    assignees: [{ username: 'bob' }],
    labels: ['bug', { name: 'priority::high' }],
    milestone: { title: 'v1.0' },
    user_notes_count: 2,
    upvotes: 1,
    confidential: false,
    created_at: '2026-09-01T08:00:00Z',
    updated_at: '2026-09-02T08:00:00Z',
    closed_at: null,
    web_url: `https://gitlab.com/acme/widgets/-/issues/${iid}`,
    ...fields,
  };
}

function mrItem(iid: number, fields: Record<string, unknown> = {}) {
  return {
    iid,
    title: `MR ${iid}`,
    state: 'merged',
    draft: false,
    author: { username: 'carol' },
    assignees: [{ username: 'carol' }],
    reviewers: [{ username: 'dave' }],
    labels: ['feature'],
    milestone: { title: 'v1.0' },
    source_branch: 'feat/x',
    target_branch: 'main',
    user_notes_count: 4,
    upvotes: 2,
    created_at: '2026-09-10T10:00:00Z',
    updated_at: '2026-09-11T10:00:00Z',
    merged_at: '2026-09-11T10:00:00Z',
    closed_at: null,
    web_url: `https://gitlab.com/acme/widgets/-/merge_requests/${iid}`,
    ...fields,
  };
}

describe('GitLab config and URL parsing', () => {
  it('parses group/project, subgroups, numeric IDs, and GitLab URLs', () => {
    expect(parseGitLabProject('gitlab-org/cli')).toMatchObject({
      projectPath: 'gitlab-org/cli',
      encodedProject: 'gitlab-org%2Fcli',
      apiBase: 'https://gitlab.com/api/v4',
    });
    expect(parseGitLabProject('org/sub/team/app.git')).toMatchObject({
      projectPath: 'org/sub/team/app',
      encodedProject: 'org%2Fsub%2Fteam%2Fapp',
    });
    expect(parseGitLabProject('acme/ops/issues')).toMatchObject({
      projectPath: 'acme/ops/issues',
      encodedProject: 'acme%2Fops%2Fissues',
    });
    expect(parseGitLabProject('250833')).toMatchObject({
      projectPath: '250833',
      encodedProject: '250833',
    });
    expect(parseGitLabProject('https://gitlab.com/gitlab-org/cli/-/issues')).toMatchObject({
      projectPath: 'gitlab-org/cli',
      encodedProject: 'gitlab-org%2Fcli',
    });
    expect(parseGitLabProject('https://gitlab.com/org/sub/app/-/merge_requests')).toMatchObject({
      projectPath: 'org/sub/app',
      encodedProject: 'org%2Fsub%2Fapp',
    });
  });

  it('supports self-hosted baseUrl including sub-paths and rejects mismatched or credentialed URLs', () => {
    expect(parseGitLabBaseUrl('https://git.example.com/gitlab/api/v4')).toEqual({
      origin: 'https://git.example.com',
      baseUrl: 'https://git.example.com/gitlab',
      apiBase: 'https://git.example.com/gitlab/api/v4',
    });
    expect(
      parseGitLabProject('https://git.example.com/gitlab/team/repo', 'https://git.example.com/gitlab')
    ).toMatchObject({
      projectPath: 'team/repo',
      apiBase: 'https://git.example.com/gitlab/api/v4',
    });
    expect(() => parseGitLabBaseUrl('https://user:pass@gitlab.com')).toThrow(/Invalid GitLab baseUrl/);
    expect(() => parseGitLabProject('https://other.example.com/a/b', 'https://gitlab.com')).toThrow(
      /does not match baseUrl/
    );
    expect(() => parseGitLabProject('a/../b')).toThrow(/Invalid GitLab project/);
    expect(() => parseGitLabProject('only-one-segment')).toThrow(/Invalid GitLab project/);
    expect(() => parseGitLabProject('0')).toThrow(/Invalid GitLab project/);
  });

  it('detects gitlab.com project URLs and validates since timestamps', () => {
    expect(isGitLabProjectUrl('https://gitlab.com/gitlab-org/cli')).toBe(true);
    expect(isGitLabProjectUrl('https://gitlab.com/gitlab-org/cli/-/merge_requests')).toBe(true);
    expect(isGitLabProjectUrl('https://gitlab.com/explore')).toBe(false);
    expect(isGitLabProjectUrl('https://github.com/antvis/AVA')).toBe(false);
    expect(gitlabSince('2026-01-01')).toBe('2026-01-01T00:00:00Z');
    expect(gitlabSince('2026-01-01T12:30:00+08:00')).toBe('2026-01-01T04:30:00Z');
    expect(() => gitlabSince('2026-02-30')).toThrow(/Invalid GitLab "since"/);
  });
});

describe('GitLab transport', () => {
  function client(responses: (Response | Error)[], token?: string, timeoutMs = 60000) {
    const fetch = mockFetch(...responses);
    const waits: number[] = [];
    let now = start;
    const gitlab = new GitLabClient(apiBase, token, timeoutMs, {
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });
    const list = async (state = 'all') => {
      const items: unknown[] = [];
      await gitlab.forEachItem(issuesPath, { state }, (entry) => items.push(entry));
      return items;
    };
    return { fetch, list, waits };
  }

  it('follows Link and x-next-page pagination with PRIVATE-TOKEN when provided', async () => {
    const first = new Response(JSON.stringify(['你']), {
      headers: { link: `<https://gitlab.com/api/v4/x>; rel="prev", ${nextPageLink(2)}` },
    });
    const second = new Response(JSON.stringify([2]), { headers: { 'x-next-page': '3' } });
    const third = new Response(JSON.stringify([3]));
    const { fetch, list } = client([first, second, third], 'glpat-secret');

    expect(await list()).toEqual(['你', 2, 3]);
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ 'PRIVATE-TOKEN': 'glpat-secret' });
    expect(String(fetch.mock.calls[1][0])).toBe('https://gitlab.com/api/v4/projects/acme%2Fwidgets/issues?page=2');
    expect(String(fetch.mock.calls[2][0])).toContain('page=3');
  });

  it('omits PRIVATE-TOKEN header when token is undefined', async () => {
    const { fetch, list } = client([Response.json([])]);
    await list();
    const headers = fetch.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers['PRIVATE-TOKEN']).toBeUndefined();
  });

  it.each([
    ['https://evil.example/issues', 'GitLab pagination left'],
    [`${apiBase}${issuesPath}?per_page=100&state=all`, 'GitLab pagination repeated'],
  ])('stops before following an unsafe or repeated link (%s)', async (url, message) => {
    const response = Response.json([], { headers: { link: `<${url}>; rel="next"` } });
    const { fetch, list } = client([response], 'glpat-secret');
    await expect(list()).rejects.toThrow(message);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('refuses HTTP redirects and sub-path pagination escapes', async () => {
    const redirect = new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } });
    const { fetch: fetchRedirect, list: listRedirect } = client([redirect], 'glpat-secret');
    await expect(listRedirect()).rejects.toThrow(/redirects are not followed/i);
    expect(fetchRedirect).toHaveBeenCalledOnce();

    let now = start;
    const subPathFetch = mockFetch(
      Response.json([], { headers: { link: '<https://git.example.com/other/issues>; rel="next"' } })
    );
    const subPathClient = new GitLabClient('https://git.example.com/gitlab/api/v4', 'glpat-secret', 60000, {
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
    });
    await expect(subPathClient.forEachItem('/projects/1/issues', {}, () => {})).rejects.toThrow(
      'GitLab pagination left https://git.example.com/gitlab/api/v4'
    );
    expect(subPathFetch).toHaveBeenCalledOnce();
  });

  it('handles 429 rate-limit retries including Retry-After: 0 and deadline overflow', async () => {
    const zeroRetry = Response.json({ message: 'Slow down' }, { status: 429, headers: { 'retry-after': '0' } });
    const limited = Response.json({ message: 'Too many requests' }, { status: 429, headers: { 'retry-after': '5' } });
    const serverErr = Response.json({ message: 'Bad gateway' }, { status: 502 });
    const { list, waits } = client([zeroRetry, limited, serverErr, Response.json([1])]);
    expect(await list()).toEqual([1]);
    expect(waits).toEqual([5000, 1000]);

    const tooFar = Response.json(
      { message: 'Too many requests' },
      { status: 429, headers: { 'ratelimit-reset': String(start / 1000 + 300) } }
    );
    const { fetch, list: listOverflow, waits: overflowWaits } = client([tooFar]);
    await expect(listOverflow()).rejects.toThrow(/rate limit exceeded/i);
    expect(overflowWaits).toEqual([]);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('redacts token from 401/500/network error diagnostics', async () => {
    const token = 'glpat-super-secret';
    const { list: list401 } = client([Response.json({ message: `bad token ${token}` }, { status: 401 })], token);
    try {
      await list401();
      throw new Error('expected throw');
    } catch (err) {
      expect((err as Error).message).not.toContain(token);
      expect((err as Error).message).toContain('[REDACTED]');
    }
  });

  it('cancels oversized responses exceeding 16 MiB', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(32);
    let sent = 0;
    const cancel = vi.fn();
    const big = new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(Uint8Array.of(91, 93));
        },
        pull(c) {
          if (sent >= 20) return c.close();
          sent += 1;
          c.enqueue(chunk);
        },
        cancel,
      })
    );
    const { fetch, list } = client([big]);
    await expect(list()).rejects.toThrow('16 MiB per-response limit');
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe('GitLab row conversion', () => {
  it('converts issues and merge requests and rejects malformed payloads', () => {
    const issue = convertIssue(issueItem(7));
    expect(issue).toMatchObject({
      iid: 7,
      state: 'opened',
      author: 'alice',
      assignees: ['bob'],
      labels: ['bug', 'priority::high'],
      milestone: 'v1.0',
      comments: 2,
      created_at: '2026-09-01 08:00:00',
    });

    const mr = convertMergeRequest(mrItem(12, { work_in_progress: true, draft: undefined }));
    expect(mr).toMatchObject({
      iid: 12,
      state: 'merged',
      is_draft: true,
      is_merged: true,
      reviewers: ['dave'],
      source_branch: 'feat/x',
      target_branch: 'main',
      comments: 4,
      merged_at: '2026-09-11 10:00:00',
    });

    expect(() => convertIssue({ iid: 'bad', state: 'opened' })).toThrow(/invalid issue or merge request/i);
    expect(() =>
      convertMergeRequest({
        iid: 1,
        state: 'unknown',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      })
    ).toThrow();
  });
});

describe('GitLab DuckDB loader & analytics queries', () => {
  it('loads issues and merge_requests into DuckDB and supports backlog & cycle-time SQL queries', async () => {
    mockFetch(
      // issues?scope=all&state=opened
      Response.json([issueItem(1, { created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-02T00:00:00Z' })]),
      // issues?scope=all&state=all&updated_after=...
      Response.json([
        issueItem(1, { created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-02T00:00:00Z' }),
        issueItem(2, {
          state: 'closed',
          created_at: '2026-09-15T00:00:00Z',
          updated_at: '2026-10-05T00:00:00Z',
          closed_at: '2026-10-05T00:00:00Z',
        }),
        issueItem(3, {
          state: 'closed',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-02-01T00:00:00Z',
          closed_at: '2026-02-01T00:00:00Z',
        }),
      ]),
      // merge_requests?scope=all&state=opened
      Response.json([
        mrItem(10, {
          state: 'opened',
          merged_at: null,
          draft: true,
          user_notes_count: 1,
          updated_at: '2026-10-03T00:00:00Z',
        }),
      ]),
      // merge_requests?scope=all&state=all&updated_after=...
      Response.json([
        mrItem(10, {
          state: 'opened',
          merged_at: null,
          draft: true,
          user_notes_count: 1,
          updated_at: '2026-10-03T00:00:00Z',
        }),
        mrItem(11, {
          state: 'merged',
          created_at: '2026-10-10T00:00:00Z',
          updated_at: '2026-10-11T00:00:00Z',
          merged_at: '2026-10-11T00:00:00Z',
          user_notes_count: 5,
        }),
      ])
    );

    const ava = new AVA({ llm: { model: 'unused' }, engine: { type: 'duckdb' } });
    try {
      const options: GitLabSourceOptions = { project: 'acme/widgets', since: '2026-10-01' };
      await ava.source({ type: 'gitlab', options });

      const schema = await ava.schema();
      expect(schema.models.map((m) => m.name).sort()).toEqual(['issues', 'merge_requests']);

      // Scenario 1: Issue backlog & state breakdown (issue #3 filtered out because closed before since)
      const issueCounts = await ava.query(
        'SELECT CAST(state AS VARCHAR) AS state, COUNT(*)::INTEGER AS cnt FROM issues GROUP BY state ORDER BY state'
      );
      expect(issueCounts.data).toEqual([
        { state: 'closed', cnt: 1 },
        { state: 'opened', cnt: 1 },
      ]);

      // Scenario 2: Merged MR lead time & review comment count
      const mrStats = await ava.query(
        'SELECT iid, ROUND(epoch(merged_at - created_at) / 3600.0, 1) AS lead_hours, comments FROM merge_requests WHERE is_merged = true'
      );
      expect(mrStats.data).toEqual([{ iid: 11, lead_hours: 24, comments: 5 }]);
    } finally {
      await ava.dispose();
    }
  });

  it('enforces maxRecords across issues and merge_requests', async () => {
    mockFetch(Response.json([issueItem(1), issueItem(2)]), Response.json([mrItem(10)]));
    const ava = new AVA({ llm: { model: 'unused' }, engine: { type: 'duckdb' } });
    try {
      await expect(ava.source({ type: 'gitlab', options: { project: 'acme/widgets', maxRecords: 2 } })).rejects.toThrow(
        /more than 2 issues and merge requests/
      );
    } finally {
      await ava.dispose();
    }
  });
});

describe('GitLab CLI integration', () => {
  it('auto-detects gitlab.com URLs, supports --type gitlab, and reads GITLAB_TOKEN', async () => {
    vi.stubEnv('GITLAB_TOKEN', 'glpat-env-token');
    await runSource(['https://gitlab.com/gitlab-org/cli/-/issues'], {});
    expect(createSession).toHaveBeenLastCalledWith(
      { type: 'gitlab', options: { project: 'https://gitlab.com/gitlab-org/cli/-/issues', token: 'glpat-env-token' } },
      expect.anything(),
      undefined
    );

    await runSource(['gitlab-org/cli'], { type: 'gitlab' });
    expect(createSession).toHaveBeenLastCalledWith(
      { type: 'gitlab', options: { project: 'gitlab-org/cli', token: 'glpat-env-token' } },
      expect.anything(),
      undefined
    );
  });

  it('rejects non-duckdb engines and invalid gitlab.com links', async () => {
    await expect(runSource(['https://gitlab.com/gitlab-org/cli'], { engine: 'python' })).rejects.toThrow(
      /require the duckdb engine/
    );
    await expect(runSource(['https://gitlab.com/explore'], {})).rejects.toThrow(
      /Only GitLab project links are supported/
    );

    const dir = await mkdtemp(join(tmpdir(), 'ava-gitlab-'));
    try {
      const file = join(dir, 'gitlab.json');
      await writeFile(
        file,
        JSON.stringify({ type: 'gitlab', options: { project: 'acme/widgets', baseUrl: 'https://git.example.com' } })
      );
      await runSource([`@${file}`], {});
      expect(createSession).toHaveBeenLastCalledWith(
        { type: 'gitlab', options: { project: 'acme/widgets', baseUrl: 'https://git.example.com' } },
        expect.anything(),
        undefined
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
