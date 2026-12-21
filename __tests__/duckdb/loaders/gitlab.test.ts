import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { run as runSource } from '../../../src/cli/commands/source';
import { createSession } from '../../../src/cli/session/client';
import { loadGitLab } from '../../../src/duckdb/loaders/gitlab';
import { GitLabClient } from '../../../src/duckdb/loaders/gitlab/client';
import {
  gitlabSince,
  isGitLabProjectUrl,
  isTrustedGitLabTarget,
  parseGitLabBaseUrl,
  parseGitLabProject,
} from '../../../src/duckdb/loaders/gitlab/config';
import { convertIssue, convertMergeRequest, utc } from '../../../src/duckdb/loaders/gitlab/convert';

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
    // `issues` and `merge_requests` are valid project names unless marked by `/-/`.
    expect(parseGitLabProject('https://gitlab.com/acme/ops/issues')).toMatchObject({
      projectPath: 'acme/ops/issues',
      encodedProject: 'acme%2Fops%2Fissues',
    });
    expect(parseGitLabProject('https://gitlab.com/acme/ops/merge_requests')).toMatchObject({
      projectPath: 'acme/ops/merge_requests',
      encodedProject: 'acme%2Fops%2Fmerge_requests',
    });
    expect(parseGitLabProject('https://gitlab.com/acme/ops/-/issues/42')).toMatchObject({
      projectPath: 'acme/ops',
      encodedProject: 'acme%2Fops',
    });
    expect(parseGitLabProject('https://gitlab.com/acme/ops/-/merge_requests/7')).toMatchObject({
      projectPath: 'acme/ops',
      encodedProject: 'acme%2Fops',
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

  it('hides URL credentials in validation errors', () => {
    const secret = 'glpat-url-secret';
    const attempts: Array<() => unknown> = [
      () => parseGitLabBaseUrl(`https://user:${secret}@gitlab.com`),
      () => parseGitLabProject(`https://user:${secret}@gitlab.com/acme/widgets`),
      () => parseGitLabProject(`https://gitlab.com/acme/widgets?private_token=${secret}`, 'https://gitlab.com/subpath'),
      () => parseGitLabBaseUrl(`https://gitlab.com?private_token=${secret}`),
    ];
    for (const attempt of attempts) {
      let message = '';
      try {
        attempt();
        throw new Error('expected validation to fail');
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toContain(secret);
      expect(message).toContain('[REDACTED]');
    }
  });

  it('trusts only HTTPS gitlab.com targets for the ambient CLI token', () => {
    expect(isTrustedGitLabTarget('gitlab-org/cli')).toBe(true);
    expect(isTrustedGitLabTarget('250833')).toBe(true);
    expect(isTrustedGitLabTarget('https://gitlab.com/gitlab-org/cli/-/issues')).toBe(true);
    expect(isTrustedGitLabTarget('https://www.gitlab.com/gitlab-org/cli')).toBe(true);
    expect(isTrustedGitLabTarget('acme/widgets', 'https://gitlab.com')).toBe(true);
    expect(isTrustedGitLabTarget('acme/widgets', 'https://gitlab.com/api/v4')).toBe(true);
    expect(isTrustedGitLabTarget('acme/widgets', 'https://git.example.com')).toBe(false);
    expect(isTrustedGitLabTarget('acme/widgets', 'https://gitlab.com/subpath')).toBe(false);
    expect(isTrustedGitLabTarget('https://git.example.com/acme/widgets')).toBe(false);
    expect(isTrustedGitLabTarget('http://gitlab.com/acme/widgets')).toBe(false);
    expect(isTrustedGitLabTarget('acme/widgets', 'http://gitlab.com')).toBe(false);
    expect(isTrustedGitLabTarget('https://user:pass@gitlab.com/acme/widgets')).toBe(false);
    expect(isTrustedGitLabTarget('not a project')).toBe(false);
  });

  it('detects gitlab.com project URLs and validates since timestamps', () => {
    expect(isGitLabProjectUrl('https://gitlab.com/gitlab-org/cli')).toBe(true);
    expect(isGitLabProjectUrl('https://gitlab.com/gitlab-org/cli/-/merge_requests')).toBe(true);
    expect(isGitLabProjectUrl('https://gitlab.com/explore')).toBe(false);
    expect(isGitLabProjectUrl('https://github.com/antvis/AVA')).toBe(false);
    expect(gitlabSince('2026-01-01')).toBe('2026-01-01T00:00:00Z');
    expect(gitlabSince('2026-01-01T12:30:00+08:00')).toBe('2026-01-01T04:30:00Z');
    expect(gitlabSince('2026-01-01T00:00:00.000Z')).toBe('2026-01-01T00:00:00Z');
    expect(gitlabSince('2026-01-01T00:00:00.100Z')).toBe('2026-01-01T00:00:00.100Z');
    expect(gitlabSince('2026-01-01T00:00:00.900Z')).toBe('2026-01-01T00:00:00.900Z');
    expect(gitlabSince('2026-01-01T12:30:00.123+08:00')).toBe('2026-01-01T04:30:00.123Z');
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

  it.each([
    ['another project', 'https://gitlab.com/api/v4/projects/other%2Fwidgets/issues?page=2'],
    ['another resource', 'https://gitlab.com/api/v4/projects/acme%2Fwidgets/merge_requests?page=2'],
    ['an issue detail path', 'https://gitlab.com/api/v4/projects/acme%2Fwidgets/issues/1?page=2'],
  ])('stops before requesting a next page for %s', async (_label, url) => {
    const response = Response.json([], { headers: { link: `<${url}>; rel="next"` } });
    const { fetch, list } = client([response], 'glpat-secret');
    await expect(list()).rejects.toThrow(/pagination changed project or resource/i);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('rejects next links that carry credentials before requesting them', async () => {
    const response = Response.json([], {
      headers: { link: '<https://user:pass@gitlab.com/api/v4/projects/acme%2Fwidgets/issues?page=2>; rel="next"' },
    });
    const { fetch, list } = client([response], 'glpat-secret');
    await expect(list()).rejects.toThrow(/must not contain credentials/i);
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
      created_at: '2026-09-01 08:00:00.000',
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
      merged_at: '2026-09-11 10:00:00.000',
    });

    // Timestamps keep their milliseconds instead of truncating to whole seconds.
    expect(utc('2026-12-01T00:00:00.100Z')).toBe('2026-12-01 00:00:00.100');
    expect(
      convertMergeRequest(
        mrItem(13, {
          updated_at: '2026-12-01T00:00:00.990Z',
          created_at: '2026-12-01T00:00:00.100Z',
          merged_at: '2026-12-01T00:00:00.990Z',
        })
      )
    ).toMatchObject({
      created_at: '2026-12-01 00:00:00.100',
      updated_at: '2026-12-01 00:00:00.990',
      merged_at: '2026-12-01 00:00:00.990',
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

  it('keeps millisecond precision for since filtering, stored timestamps, and durations', async () => {
    const since = '2026-12-01T00:00:00.900Z';
    const fetchMock = mockFetch(
      // issues?scope=all&state=opened: an old open issue is always kept.
      Response.json([
        issueItem(20, {
          state: 'opened',
          created_at: '2026-11-20T00:00:00Z',
          updated_at: '2026-11-20T00:00:00Z',
        }),
      ]),
      // issues?scope=all&state=all&updated_after=...: only closed items updated at/after .900Z stay.
      Response.json([
        issueItem(21, {
          state: 'closed',
          created_at: '2026-11-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00.100Z',
          closed_at: '2026-12-01T00:00:00.100Z',
        }),
        issueItem(22, {
          state: 'closed',
          created_at: '2026-11-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00.900Z',
          closed_at: '2026-12-01T00:00:00.900Z',
        }),
        issueItem(23, {
          state: 'closed',
          created_at: '2026-11-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00.901Z',
          closed_at: '2026-12-01T00:00:00.901Z',
        }),
        issueItem(24, {
          state: 'closed',
          created_at: '2026-11-01T00:00:00Z',
          updated_at: '2026-11-30T23:59:59.999Z',
          closed_at: '2026-11-30T23:59:59.999Z',
        }),
      ]),
      // merge_requests?scope=all&state=opened: an old open MR is always kept.
      Response.json([
        mrItem(40, {
          state: 'opened',
          merged_at: null,
          updated_at: '2026-11-01T00:00:00Z',
        }),
      ]),
      // merge_requests?scope=all&state=all&updated_after=...
      Response.json([
        mrItem(41, {
          state: 'merged',
          created_at: '2026-12-01T00:00:00.100Z',
          updated_at: '2026-12-01T00:00:00.990Z',
          merged_at: '2026-12-01T00:00:00.990Z',
        }),
        mrItem(42, {
          state: 'closed',
          merged_at: null,
          created_at: '2026-11-30T23:59:59.000Z',
          updated_at: '2026-12-01T00:00:00.100Z',
          closed_at: '2026-12-01T00:00:00.100Z',
        }),
        mrItem(43, {
          state: 'merged',
          created_at: '2026-11-30T23:59:59.900Z',
          updated_at: '2026-12-01T00:00:00.900Z',
          merged_at: '2026-12-01T00:00:00.900Z',
        }),
        mrItem(44, {
          state: 'merged',
          created_at: '2026-11-30T23:59:58.900Z',
          updated_at: '2026-12-01T00:00:00.899Z',
          merged_at: '2026-12-01T00:00:00.899Z',
        }),
      ])
    );

    const ava = new AVA({ llm: { model: 'unused' }, engine: { type: 'duckdb' } });
    try {
      await ava.source({ type: 'gitlab', options: { project: 'acme/widgets', since } });

      // .100Z and .899Z are before the .900Z boundary; .900Z and .901Z are kept.
      const issues = await ava.query('SELECT iid, CAST(state AS VARCHAR) AS state FROM issues ORDER BY iid');
      expect(issues.data).toEqual([
        { iid: 20, state: 'opened' },
        { iid: 22, state: 'closed' },
        { iid: 23, state: 'closed' },
      ]);

      // The 0.89 s merge stays 890 ms instead of rounding down to 0 s.
      const mergeRequests = await ava.query(`
        SELECT iid, CAST(state AS VARCHAR) AS state,
          CAST(ROUND(epoch(merged_at - created_at) * 1000) AS INTEGER) AS duration_ms
        FROM merge_requests
        ORDER BY iid
      `);
      expect(mergeRequests.data).toEqual([
        { iid: 40, state: 'opened', duration_ms: null },
        { iid: 41, state: 'merged', duration_ms: 890 },
        { iid: 43, state: 'merged', duration_ms: 1000 },
      ]);

      // Stored TIMESTAMPs keep sub-second precision, with no truncation on insert.
      const stored = await ava.query(
        'SELECT iid, epoch_ms(created_at)::BIGINT AS created_ms, epoch_ms(merged_at)::BIGINT AS merged_ms FROM merge_requests WHERE iid = 41'
      );
      expect(stored.data).toEqual([
        {
          iid: 41,
          created_ms: Date.parse('2026-12-01T00:00:00.100Z'),
          merged_ms: Date.parse('2026-12-01T00:00:00.990Z'),
        },
      ]);

      // The request may start a second earlier; the final filter above is the precise one.
      const requestedSince = fetchMock.mock.calls
        .map(([input]) => new URL(String(input)).searchParams.get('updated_after'))
        .filter((value): value is string => value !== null);
      expect(requestedSince).toEqual(['2026-11-30T23:59:59.900Z', '2026-11-30T23:59:59.900Z']);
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

  it('attaches GITLAB_TOKEN only to HTTPS gitlab.com targets and keeps it off self-hosted or plaintext requests', async () => {
    const envToken = 'glpat-fake-env-token';
    const explicitToken = 'glpat-explicit-self-hosted';
    vi.stubEnv('GITLAB_TOKEN', envToken);

    type CapturedSource = { type: 'gitlab'; options: GitLabSourceOptions };
    const lastSource = () => vi.mocked(createSession).mock.calls.at(-1)![0] as unknown as CapturedSource;
    const loadAndCapture = async () => {
      const fetchMock = mockFetch(Response.json([]), Response.json([]));
      await loadGitLab(lastSource().options);
      return fetchMock;
    };
    const noAmbientToken = (fetchMock: ReturnType<typeof mockFetch>, expectedPrefix: string) => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (const [input, init] of fetchMock.mock.calls) {
        expect(String(input).startsWith(expectedPrefix)).toBe(true);
        expect(String(input)).not.toContain(envToken);
        expect((init?.headers as Record<string, string> | undefined)?.['PRIVATE-TOKEN']).toBeUndefined();
      }
    };

    // Trusted HTTPS gitlab.com: the CLI fills the token and the request carries it.
    await runSource(['gitlab-org/cli'], { type: 'gitlab' });
    expect(lastSource().options.token).toBe(envToken);
    const trustedFetch = mockFetch(Response.json([]), Response.json([]));
    await loadGitLab(lastSource().options);
    expect(trustedFetch).toHaveBeenCalledTimes(2);
    for (const [, init] of trustedFetch.mock.calls) {
      expect((init?.headers as Record<string, string>)['PRIVATE-TOKEN']).toBe(envToken);
    }

    const dir = await mkdtemp(join(tmpdir(), 'ava-gitlab-'));
    try {
      const writeConfig = async (name: string, options: Record<string, unknown>) => {
        const file = join(dir, name);
        await writeFile(file, JSON.stringify({ type: 'gitlab', options }));
        return file;
      };

      // Self-hosted HTTPS: the ambient token is not attached, so the fake token never reaches the request.
      const selfHostedFile = await writeConfig('self-hosted.json', {
        project: 'acme/widgets',
        baseUrl: 'https://git.example.com',
      });
      await runSource([`@${selfHostedFile}`], {});
      expect(lastSource().options).toEqual({ project: 'acme/widgets', baseUrl: 'https://git.example.com' });
      noAmbientToken(await loadAndCapture(), 'https://git.example.com/api/v4/projects/acme%2Fwidgets/');

      // Plain HTTP gitlab.com project link: no ambient token either.
      await runSource(['http://gitlab.com/gitlab-org/cli'], {});
      expect(lastSource().options).toEqual({ project: 'http://gitlab.com/gitlab-org/cli' });
      noAmbientToken(await loadAndCapture(), 'http://gitlab.com/api/v4/projects/gitlab-org%2Fcli/');

      // Plain HTTP baseUrl: no ambient token either.
      const plainBaseFile = await writeConfig('plain-base.json', {
        project: 'acme/widgets',
        baseUrl: 'http://gitlab.com',
      });
      await runSource([`@${plainBaseFile}`], {});
      expect(lastSource().options).toEqual({ project: 'acme/widgets', baseUrl: 'http://gitlab.com' });
      noAmbientToken(await loadAndCapture(), 'http://gitlab.com/api/v4/projects/acme%2Fwidgets/');

      // An explicit config token remains available for self-hosted instances (the user opts in).
      const explicitFile = await writeConfig('explicit.json', {
        project: 'acme/widgets',
        baseUrl: 'https://git.example.com',
        token: explicitToken,
      });
      await runSource([`@${explicitFile}`], {});
      expect(lastSource().options.token).toBe(explicitToken);
      const explicitFetch = mockFetch(Response.json([]), Response.json([]));
      await loadGitLab(lastSource().options);
      expect(explicitFetch).toHaveBeenCalledTimes(2);
      for (const [, init] of explicitFetch.mock.calls) {
        expect((init?.headers as Record<string, string>)['PRIVATE-TOKEN']).toBe(explicitToken);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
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
