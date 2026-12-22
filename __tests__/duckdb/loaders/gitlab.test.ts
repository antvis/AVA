import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { run as runSource } from '../../../src/cli/commands/source';
import { createSession } from '../../../src/cli/session/client';
import { loadGitLab } from '../../../src/duckdb/loaders/gitlab';
import { GitLabClient, nextLink } from '../../../src/duckdb/loaders/gitlab/client';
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
    expect(() => parseGitLabBaseUrl('https://gitlab.example.com/gitlab/../other')).toThrow(/Invalid GitLab baseUrl/);
    expect(() => parseGitLabProject('https://other.example.com/a/b', 'https://gitlab.com')).toThrow(
      /does not match baseUrl/
    );
    expect(() => parseGitLabProject('a/../b')).toThrow(/Invalid GitLab project/);
    expect(() => parseGitLabProject('only-one-segment')).toThrow(/Invalid GitLab project/);
    expect(() => parseGitLabProject('0')).toThrow(/Invalid GitLab project/);
  });

  it('never echoes raw input or credentials in validation errors', () => {
    const secret = 'glpat-url-secret';
    const jobSecret = 'glpat-job-secret';
    const attempts: Array<{ run: () => unknown; pattern: RegExp; echoes: string[] }> = [
      {
        run: () => parseGitLabBaseUrl(`https://user:${secret}@gitlab.com`),
        pattern: /Invalid GitLab baseUrl/,
        echoes: ['user:', secret],
      },
      {
        run: () => parseGitLabBaseUrl(`https://gitlab.com?job_token=${jobSecret}`),
        pattern: /Invalid GitLab baseUrl/,
        echoes: ['job_token', jobSecret, '?'],
      },
      {
        run: () => parseGitLabProject(`https://user:${secret}@gitlab.com/acme/widgets`),
        pattern: /Invalid GitLab project/,
        echoes: ['user:', secret, 'acme/widgets'],
      },
      {
        run: () =>
          parseGitLabProject(`https://gitlab.com/acme/widgets?job_token=${jobSecret}`, 'https://gitlab.com/subpath'),
        pattern: /does not match baseUrl/,
        echoes: ['job_token', jobSecret, '?', 'acme/widgets'],
      },
      {
        run: () => parseGitLabProject(`https://other.example.com/a/b?job_token=${jobSecret}`, 'https://gitlab.com'),
        pattern: /does not match baseUrl/,
        echoes: ['job_token', jobSecret, '?', 'other.example.com/a'],
      },
      {
        run: () => parseGitLabProject(`https://gitlab.com/acme/%2e%2e/widgets?job_token=${jobSecret}`),
        pattern: /Invalid GitLab project/,
        echoes: ['job_token', jobSecret, '%2e', 'widgets'],
      },
    ];
    for (const { run, pattern, echoes } of attempts) {
      let message = '';
      try {
        run();
        throw new Error('expected validation to fail');
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(pattern);
      for (const echo of echoes) expect(message).not.toContain(echo);
    }

    // A malformed `since` is also reported without echoing its raw value.
    try {
      gitlabSince(`glpat-${secret}`);
      throw new Error('expected validation to fail');
    } catch (error) {
      expect((error as Error).message).toMatch(/Invalid GitLab "since"/);
      expect((error as Error).message).not.toContain(secret);
    }
  });

  it('rejects dot segments and backslashes in raw URL paths before normalization', () => {
    const unsafe = [
      'acme/ops/../widgets',
      'acme/./widgets',
      './acme/widgets',
      'acme/ops/..',
      'https://gitlab.com/acme/ops/../widgets',
      'https://gitlab.com/acme/./widgets',
      'https://gitlab.com/./acme/widgets',
      'https://gitlab.com/acme/%2e%2e/widgets',
      'https://gitlab.com/acme/%2E./widgets',
      'https://gitlab.com/acme/.%2e/widgets',
      'https://gitlab.com/acme/ops\\widgets',
      'https://gitlab.com/acme%5Cwidgets/ops',
      'https://gitlab.com/acme%2Fops/widgets',
      'https://gitlab.com/acme/ops/../widgets?job_token=glpat-dot-secret',
      // WHATWG URL strips ASCII tab/LF/CR, so `.\t.` would otherwise become `..`.
      'https://gitlab.com/acme/sub/.\t./project',
      'https://gitlab.com/acme/sub/.\n./project',
      'https://gitlab.com/acme/sub/.\r./project',
      'https://gitlab.com/acme/sub/%2e\t%2e/project',
      'acme/sub/.\t./project',
      'acme/sub/.\n./project',
      'acme/sub/.\r./project',
    ];
    for (const input of unsafe) {
      let message = '';
      try {
        parseGitLabProject(input);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/Invalid GitLab project/);
      expect(message).not.toMatch(/glpat-dot-secret|job_token/);
    }
    expect(isGitLabProjectUrl('https://gitlab.com/acme/ops/../widgets')).toBe(false);
    expect(isGitLabProjectUrl('https://gitlab.com/acme/sub/.\t./widgets')).toBe(false);

    // baseUrl must run the same raw control-character check as project paths.
    for (const base of [
      'https://gitlab.com/gitlab/.\t.',
      'https://gitlab.com/gitlab/.\n.',
      'https://gitlab.com/gitlab/.\r.',
      'https://gitlab.com/gitlab/%2e\t%2e',
    ]) {
      expect(() => parseGitLabBaseUrl(base)).toThrow(/Invalid GitLab baseUrl/);
    }

    // Valid multi-level subgroups and self-hosted sub-paths keep working.
    expect(parseGitLabProject('https://gitlab.com/org/sub/team/app')).toMatchObject({
      projectPath: 'org/sub/team/app',
      encodedProject: 'org%2Fsub%2Fteam%2Fapp',
    });
    expect(parseGitLabProject('https://gitlab.com/org/sub/team/app/-/merge_requests')).toMatchObject({
      projectPath: 'org/sub/team/app',
    });
    expect(
      parseGitLabProject('https://git.example.com/gitlab/org/sub/app', 'https://git.example.com/gitlab')
    ).toMatchObject({
      projectPath: 'org/sub/app',
      apiBase: 'https://git.example.com/gitlab/api/v4',
    });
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
    const list = async (query: Record<string, string> = { state: 'all' }) => {
      const items: unknown[] = [];
      await gitlab.forEachItem(issuesPath, query, (entry) => items.push(entry));
      return items;
    };
    return { fetch, list, waits, gitlab };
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
    const secondUrl = new URL(String(fetch.mock.calls[1][0]));
    expect(secondUrl.pathname).toBe('/api/v4/projects/acme%2Fwidgets/issues');
    expect(Object.fromEntries(secondUrl.searchParams)).toEqual({ per_page: '100', state: 'all', page: '2' });
    const thirdUrl = new URL(String(fetch.mock.calls[2][0]));
    expect(thirdUrl.pathname).toBe('/api/v4/projects/acme%2Fwidgets/issues');
    expect(Object.fromEntries(thirdUrl.searchParams)).toEqual({ per_page: '100', state: 'all', page: '3' });
  });

  it('omits PRIVATE-TOKEN header when token is undefined', async () => {
    const { fetch, list } = client([Response.json([])]);
    await list();
    const headers = fetch.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers['PRIVATE-TOKEN']).toBeUndefined();
  });

  it('stops before following a link outside the API base', async () => {
    const response = Response.json([], { headers: { link: '<https://evil.example/issues?page=2>; rel="next"' } });
    const { fetch, list } = client([response], 'glpat-secret');
    await expect(list()).rejects.toThrow('GitLab pagination left');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('stops before following a repeated page link', async () => {
    const page2 = `${apiBase}${issuesPath}?per_page=100&state=all&page=2`;
    const first = Response.json([1], { headers: { link: `<${page2}>; rel="next"` } });
    const second = Response.json([2], { headers: { link: `<${page2}>; rel="next"` } });
    const { fetch, list } = client([first, second], 'glpat-secret');
    await expect(list()).rejects.toThrow(/pagination repeated/i);
    expect(fetch).toHaveBeenCalledTimes(2);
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

  const allFilters = { scope: 'all', state: 'all', updated_after: '2026-11-30T23:59:59.000Z' };
  const nextLinkUrl = (query: string) => `https://gitlab.com/api/v4/projects/acme%2Fwidgets/issues?${query}`;

  it('keeps the first request filters when a Link supplies only page', async () => {
    const { fetch, list } = client([
      Response.json([1], { headers: { link: `${nextPageLink(2)}` } }),
      Response.json([2]),
    ]);
    expect(await list({ ...allFilters, per_page: '50' })).toEqual([1, 2]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(Object.fromEntries(new URL(String(fetch.mock.calls[1][0])).searchParams)).toEqual({
      per_page: '50',
      scope: 'all',
      state: 'all',
      updated_after: '2026-11-30T23:59:59.000Z',
      page: '2',
    });
  });

  const issuePage = (start: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({ iid: start + index }));
  const expectedNextFilters = {
    per_page: '100',
    scope: 'all',
    state: 'all',
    updated_after: '2026-11-30T23:59:59.000Z',
    page: '2',
  };

  it.each([
    ['quoted rel="next"', 'rel="next"'],
    ['unquoted RFC 8288 rel=next', 'rel=next'],
    ['unquoted rel=next with other parameters', 'type="application/json"; rel=next; title="next page"'],
    ['a quoted relation list containing next', 'rel="prev next"'],
  ])('reads all 101 issues across two pages with %s and keeps the first-request filters', async (_name, relation) => {
    const firstPage = issuePage(1, 100);
    const secondPage = issuePage(101, 1);
    const link = `<${nextLinkUrl('page=2')}>; ${relation}`;
    const { fetch, gitlab } = client([Response.json(firstPage, { headers: { link } }), Response.json(secondPage)]);
    const items: unknown[] = [];
    await gitlab.forEachItem(issuesPath, allFilters, (entry) => items.push(entry));

    expect(items).toHaveLength(101);
    expect(items[0]).toEqual({ iid: 1 });
    expect(items[100]).toEqual({ iid: 101 });
    expect(fetch).toHaveBeenCalledTimes(2);
    const secondUrl = new URL(String(fetch.mock.calls[1][0]));
    expect(secondUrl.pathname).toBe('/api/v4/projects/acme%2Fwidgets/issues');
    expect(Object.fromEntries(secondUrl.searchParams)).toEqual(expectedNextFilters);
  });

  it('reads all 101 issues when a quoted title containing a comma precedes unquoted rel=next', async () => {
    const link = `<${nextLinkUrl('page=2')}>; title="Issues, page 2"; rel=next`;
    const { fetch, gitlab } = client([
      Response.json(issuePage(1, 100), { headers: { link } }),
      Response.json(issuePage(101, 1)),
    ]);
    const items: unknown[] = [];
    await gitlab.forEachItem(issuesPath, allFilters, (entry) => items.push(entry));

    expect(items).toHaveLength(101);
    expect(items[0]).toEqual({ iid: 1 });
    expect(items[100]).toEqual({ iid: 101 });
    expect(fetch).toHaveBeenCalledTimes(2);
    const secondUrl = new URL(String(fetch.mock.calls[1][0]));
    expect(secondUrl.pathname).toBe('/api/v4/projects/acme%2Fwidgets/issues');
    expect(Object.fromEntries(secondUrl.searchParams)).toEqual(expectedNextFilters);
  });

  it('parses Link headers only outside angle-bracket targets and quoted parameters', () => {
    const withAngleComma = nextLinkUrl('page=2&labels=a,b');
    expect(nextLink(`<${withAngleComma}>; title="Issues, page 2"; rel=next`)).toBe(withAngleComma);
    expect(
      nextLink(`<${nextLinkUrl('page=2')}>; title="mentions; rel=next, not a relation"; rel="prev"`)
    ).toBeUndefined();
    expect(nextLink(`<${nextLinkUrl('page=2')}>; title="a \\"quoted\\", title"; rel=next`)).toBe(nextLinkUrl('page=2'));
    expect(nextLink(`<${nextLinkUrl('page=2')}>; rel=next, <${nextLinkUrl('page=3')}>; rel="prev"`)).toBe(
      nextLinkUrl('page=2')
    );
  });

  it('reads all 101 issues across two pages from x-next-page without a Link and keeps filters', async () => {
    const { fetch, gitlab } = client([
      Response.json(issuePage(1, 100), { headers: { 'x-next-page': '2' } }),
      Response.json(issuePage(101, 1)),
    ]);
    const items: unknown[] = [];
    await gitlab.forEachItem(issuesPath, allFilters, (entry) => items.push(entry));

    expect(items).toHaveLength(101);
    expect(items[100]).toEqual({ iid: 101 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(Object.fromEntries(new URL(String(fetch.mock.calls[1][0])).searchParams)).toEqual(expectedNextFilters);
  });

  it.each(['abc', '0', '-1', '2.0', '2 3'])(
    'fails the load when x-next-page is a non-empty invalid value (%s) and no usable Link exists',
    async (value) => {
      const { fetch, list } = client([Response.json([1], { headers: { 'x-next-page': value } })]);
      await expect(list()).rejects.toThrow(/invalid x-next-page/i);
      expect(fetch).toHaveBeenCalledOnce();
    }
  );

  it('fails when x-next-page is invalid even if the Link header has only unrelated relations', async () => {
    const { fetch, list } = client([
      Response.json([1], {
        headers: {
          link: `<${nextLinkUrl('page=2')}>; rel="prev"`,
          'x-next-page': 'not-a-page',
        },
      }),
    ]);
    await expect(list()).rejects.toThrow(/invalid x-next-page/i);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([undefined, '', '   '])(
    'treats a missing or empty x-next-page marker (%j) as the final page',
    async (marker) => {
      const headers: Record<string, string> = marker === undefined ? {} : { 'x-next-page': marker };
      const { fetch, list } = client([Response.json([1], { headers })]);
      expect(await list()).toEqual([1]);
      expect(fetch).toHaveBeenCalledOnce();
    }
  );

  it.each([
    [
      'issues',
      '/projects/acme%2Fwidgets/issues',
      'https://gitlab.com/api/v4/projects/acme%2Fwidgets/issues?id=acme%2Fwidgets&order_by=created_at&page=2&per_page=100&scope=all&sort=desc&state=all&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00&with_labels_details=false',
    ],
    [
      'merge_requests',
      '/projects/acme%2Fwidgets/merge_requests',
      'https://gitlab.com/api/v4/projects/acme%2Fwidgets/merge_requests?id=acme%2Fwidgets&order_by=created_at&page=2&per_page=100&scope=all&sort=desc&state=all&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00&with_labels_details=false&with_merge_status_recheck=false',
    ],
  ])('accepts a real GitLab Link for %s with harmless default parameters', async (_name, path, link) => {
    const { fetch, gitlab } = client([
      Response.json([1], { headers: { link: `<${link}>; rel="next"` } }),
      Response.json([2]),
    ]);
    const items: unknown[] = [];
    await gitlab.forEachItem(path, allFilters, (entry) => items.push(entry));
    expect(items).toEqual([1, 2]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const next = new URL(String(fetch.mock.calls[1][0]));
    expect(next.pathname).toBe(`/api/v4${path}`);
    expect(Object.fromEntries(next.searchParams)).toEqual({
      per_page: '100',
      scope: 'all',
      state: 'all',
      updated_after: '2026-11-30T23:59:59.000Z',
      page: '2',
    });
  });

  it('accepts a real opened-only Link that omits updated_after', async () => {
    const link =
      'https://gitlab.com/api/v4/projects/acme%2Fwidgets/issues?id=acme%2Fwidgets&order_by=created_at&page=2&per_page=100&scope=all&sort=desc&state=opened&with_labels_details=false';
    const { fetch, list } = client([
      Response.json([1], { headers: { link: `<${link}>; rel="next"` } }),
      Response.json([2]),
    ]);
    expect(await list({ scope: 'all', state: 'opened' })).toEqual([1, 2]);
    expect(Object.fromEntries(new URL(String(fetch.mock.calls[1][0])).searchParams)).toEqual({
      per_page: '100',
      scope: 'all',
      state: 'opened',
      page: '2',
    });
  });

  const filterConflicts: Array<[string, Record<string, string>, string]> = [
    [
      'state=closed instead of all',
      allFilters,
      'page=2&per_page=100&scope=all&state=closed&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    [
      'state=opened instead of all',
      allFilters,
      'page=2&per_page=100&scope=all&state=opened&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    [
      'per_page=50 instead of 100',
      allFilters,
      'page=2&per_page=50&scope=all&state=all&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    [
      'a different updated_after instant',
      allFilters,
      'page=2&per_page=100&scope=all&state=all&updated_after=2026-11-30T23%3A59%3A58%2B00%3A00',
    ],
    [
      'scope=projects instead of all',
      allFilters,
      'page=2&per_page=100&scope=projects&state=all&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    [
      'an added updated_after filter',
      { scope: 'all', state: 'opened' },
      'page=2&per_page=100&scope=all&state=opened&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    ['an added scope filter', { state: 'opened' }, 'page=2&per_page=100&scope=all&state=opened'],
    [
      'a repeated state filter',
      allFilters,
      'page=2&per_page=100&scope=all&state=all&state=closed&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    [
      'a repeated per_page filter',
      allFilters,
      'page=2&per_page=100&per_page=50&scope=all&state=all&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    [
      'an empty state filter',
      allFilters,
      'page=2&per_page=100&scope=all&state=&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    [
      'an empty per_page filter',
      allFilters,
      'page=2&per_page=&scope=all&state=all&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    [
      'a non-numeric per_page filter',
      allFilters,
      'page=2&per_page=abc&scope=all&state=all&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00',
    ],
    ['an invalid updated_after filter', allFilters, 'page=2&per_page=100&scope=all&state=all&updated_after=not-a-date'],
  ];
  it.each(filterConflicts)(
    'stops before the second request when a Link changes filters: %s',
    async (_name, firstQuery, linkQuery) => {
      const response = Response.json([1], { headers: { link: `<${nextLinkUrl(linkQuery)}>; rel="next"` } });
      const { fetch, list } = client([response], 'glpat-secret');
      await expect(list(firstQuery)).rejects.toThrow(/changed the request filters/i);
      expect(fetch).toHaveBeenCalledOnce();
    }
  );

  const invalidPages: Array<[string, string]> = [
    ['missing page', 'per_page=100&state=all'],
    ['zero page', 'page=0&per_page=100&state=all'],
    ['negative page', 'page=-1&per_page=100&state=all'],
    ['non-numeric page', 'page=two&per_page=100&state=all'],
    ['empty page', 'page=&per_page=100&state=all'],
    ['decimal page', 'page=2.0&per_page=100&state=all'],
    ['repeated page', 'page=2&page=3&per_page=100&state=all'],
  ];
  it.each(invalidPages)('stops before the second request when a Link has %s', async (_name, linkQuery) => {
    const response = Response.json([1], { headers: { link: `<${nextLinkUrl(linkQuery)}>; rel="next"` } });
    const { fetch, list } = client([response], 'glpat-secret');
    await expect(list()).rejects.toThrow(/single valid page/i);
    expect(fetch).toHaveBeenCalledOnce();
  });

  const credentialNextLinks: Array<[string, string]> = [
    ['userinfo', 'https://user:pass@gitlab.com/api/v4/projects/acme%2Fwidgets/issues?page=2&per_page=100&state=all'],
    ['private_token', nextLinkUrl('page=2&per_page=100&state=all&private_token=glpat-fake-next')],
    ['job_token', nextLinkUrl('page=2&per_page=100&state=all&job_token=glpat-fake-next')],
    ['access_token', nextLinkUrl('page=2&per_page=100&state=all&access_token=glpat-fake-next')],
    ['PRIVATE-TOKEN (case-insensitive)', nextLinkUrl('page=2&per_page=100&state=all&PRIVATE-TOKEN=glpat-fake-next')],
    ['password', nextLinkUrl('page=2&per_page=100&state=all&password=glpat-fake-next')],
    ['client_secret', nextLinkUrl('page=2&per_page=100&state=all&client_secret=glpat-fake-next')],
    ['credential', nextLinkUrl('page=2&per_page=100&state=all&credential=glpat-fake-next')],
    ['authorization', nextLinkUrl('page=2&per_page=100&state=all&authorization=glpat-fake-next')],
    ['api_key', nextLinkUrl('page=2&per_page=100&state=all&api_key=glpat-fake-next')],
  ];
  it.each(credentialNextLinks)('rejects a next link carrying %s before the second request', async (_name, url) => {
    const response = Response.json([], { headers: { link: `<${url}>; rel="next"` } });
    const { fetch, list } = client([response], 'glpat-secret');
    let message = '';
    try {
      await list();
      throw new Error('expected a rejection');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/must not contain credentials/i);
    expect(message).not.toContain('glpat-fake-next');
    expect(message).not.toContain('user:pass');
    expect(message).not.toContain('page=2');
    expect(message).not.toContain('state=all');
    expect(message).not.toContain('private_token');
    expect(message).not.toContain('job_token');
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

  it('redacts request tokens and credential-like query pairs from 401/500/network diagnostics', async () => {
    const token = 'glpat-super-secret';
    const other = 'glpat-server-other-secret';
    const check = (message: string) => {
      expect(message).not.toContain(token);
      expect(message).not.toContain(other);
      expect(message).toContain('[REDACTED]');
    };

    const { list: list401 } = client(
      [
        Response.json(
          { message: `bad token ${token} at https://gone.example/x?job_token=${other}&state=all` },
          { status: 401 }
        ),
      ],
      token
    );
    let message401 = '';
    try {
      await list401();
    } catch (error) {
      message401 = (error as Error).message;
    }
    check(message401);

    const serverErrors = Array.from({ length: 4 }, () =>
      Response.json(
        { message: `upstream says ${token} at https://gone.example/y?private_token=${other}` },
        { status: 500 }
      )
    );
    const { list: list500 } = client(serverErrors, token);
    let message500 = '';
    try {
      await list500();
    } catch (error) {
      message500 = (error as Error).message;
    }
    check(message500);

    const networkErrors = Array.from(
      { length: 4 },
      () => new Error(`connect failed for https://gone.example/z?job_token=${other} using ${token}`)
    );
    const { list: listNetwork } = client(networkErrors, token);
    let messageNetwork = '';
    try {
      await listNetwork();
    } catch (error) {
      messageNetwork = (error as Error).message;
    }
    check(messageNetwork);
  });

  it('wraps network errors with redaction before a deadline-overflowing wait can throw them', async () => {
    const headerToken = 'glpat-header-secret';
    const queryToken = 'glpat-query-job-secret';
    const safePath = '/api/v4/projects/acme%2Fwidgets/issues';
    const networkMessage = `connect ECONNREFUSED https://gone.example/x?job_token=${queryToken}&state=all using ${headerToken}`;
    const query = { scope: 'all', state: 'all', job_token: queryToken };
    const read = async (gitlab: GitLabClient) => {
      let caught: unknown;
      try {
        await gitlab.forEachItem(issuesPath, query, () => {});
      } catch (error) {
        caught = error;
      }
      return caught as Error;
    };
    const expectSafe = (error: Error) => {
      expect(error.name).toBe('GitLabError');
      expect(error.message).toContain(`GitLab request failed for ${safePath}`);
      for (const secret of [headerToken, queryToken, 'job_token', 'state=all', '?']) {
        expect(error.message).not.toContain(secret);
      }
    };

    // First backoff (1000 ms) already exceeds a 300 ms deadline.
    {
      const { gitlab, fetch } = client([new Error(networkMessage)], headerToken, 300);
      expectSafe(await read(gitlab));
      expect(fetch).toHaveBeenCalledOnce();
    }

    // First 1000 ms backoff fits, but the second 2000 ms backoff exceeds a 2500 ms deadline.
    {
      const { gitlab, fetch } = client([new Error(networkMessage), new Error(networkMessage)], headerToken, 2500);
      expectSafe(await read(gitlab));
      expect(fetch).toHaveBeenCalledTimes(2);
    }

    // A non-abort sleep() failure rethrows the already-redacted GitLabError, not the sleep error.
    {
      const fetch = mockFetch(new Error(networkMessage));
      const gitlab = new GitLabClient(apiBase, headerToken, 60000, {
        now: () => start,
        sleep: async () => {
          throw new Error(`sleep failed with ${headerToken}?job_token=${queryToken}&state=all`);
        },
      });
      expectSafe(await read(gitlab));
      expect(fetch).toHaveBeenCalledOnce();
    }

    // The independent review's exact repro: no header token, only a query job_token.
    {
      const error = new Error(`connect ECONNREFUSED https://gone.example/x?job_token=${queryToken}&state=all`);
      const { gitlab, fetch } = client([error], undefined, 300);
      const caught = await read(gitlab);
      expect(caught.name).toBe('GitLabError');
      expect(caught.message).toContain(`GitLab request failed for ${safePath}`);
      for (const leak of [queryToken, 'job_token', 'state=all', '?']) {
        expect(caught.message).not.toContain(leak);
      }
      expect(fetch).toHaveBeenCalledOnce();
    }

    // 429 and 5xx waits that overflow the deadline also surface only redacted GitLabErrors.
    {
      const { gitlab, fetch } = client(
        [Response.json({ message: 'Slow down' }, { status: 429, headers: { 'retry-after': '5' } })],
        headerToken,
        300
      );
      const caught = await read(gitlab);
      expect(caught.name).toBe('GitLabError');
      expect(caught.message).toMatch(/rate limit exceeded/i);
      for (const leak of [headerToken, queryToken, 'job_token', 'state=all', '?']) {
        expect(caught.message).not.toContain(leak);
      }
      expect(fetch).toHaveBeenCalledOnce();
    }
    {
      const { gitlab, fetch } = client(
        [Response.json({ message: `upstream ${headerToken}` }, { status: 500 })],
        headerToken,
        300
      );
      const caught = await read(gitlab);
      expect(caught.name).toBe('GitLabError');
      expect(caught.message).toContain('[REDACTED]');
      for (const leak of [headerToken, queryToken, 'job_token', 'state=all', '?']) {
        expect(caught.message).not.toContain(leak);
      }
      expect(fetch).toHaveBeenCalledOnce();
    }
  });

  it('does not echo query strings or fake query tokens in HTTP error diagnostics', async () => {
    const fake = 'glpat-query-job-secret';
    const query = { state: 'all', job_token: fake, private_token: fake };
    const run = async (responses: (Response | Error)[]) => {
      const { gitlab, fetch } = client(responses, 'glpat-header-secret');
      let message = '';
      try {
        await gitlab.forEachItem(issuesPath, query, () => {});
      } catch (error) {
        message = (error as Error).message;
      }
      return { message, fetch };
    };
    const forbidden = async (status: number) => {
      const { message, fetch } = await run([Response.json({ message: 'Denied' }, { status })]);
      expect(message).not.toContain(fake);
      expect(message).not.toContain('job_token');
      expect(message).not.toContain('private_token');
      expect(message).not.toContain('state=all');
      expect(message).not.toContain('?');
      expect(fetch).toHaveBeenCalledOnce();
    };
    for (const status of [400, 401, 403, 404]) await forbidden(status);

    const { message: serverMessage } = await run(
      Array.from({ length: 4 }, () => Response.json({ message: 'Server boom' }, { status: 500 }))
    );
    expect(serverMessage).not.toContain(fake);
    expect(serverMessage).not.toContain('job_token');
    expect(serverMessage).not.toContain('?');

    const { message: rateMessage } = await run([
      Response.json(
        { message: 'Slow down' },
        { status: 429, headers: { 'ratelimit-reset': String(start / 1000 + 300) } }
      ),
    ]);
    expect(rateMessage).toMatch(/rate limit exceeded/i);
    expect(rateMessage).not.toContain(fake);
    expect(rateMessage).not.toContain('job_token');
    expect(rateMessage).not.toContain('?');

    const { message: redirectMessage } = await run([
      new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }),
    ]);
    expect(redirectMessage).toMatch(/redirects are not followed/i);
    expect(redirectMessage).not.toContain(fake);
    expect(redirectMessage).not.toContain('?');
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

      // The request starts at the whole second at or before since - 1s (matching GitLab's
      // Link echo); the final filter above is the precise millisecond one.
      const requestedSince = fetchMock.mock.calls
        .map(([input]) => new URL(String(input)).searchParams.get('updated_after'))
        .filter((value): value is string => value !== null);
      expect(requestedSince).toEqual(['2026-11-30T23:59:59.000Z', '2026-11-30T23:59:59.000Z']);
    } finally {
      await ava.dispose();
    }
  });

  it('rejects unsafe full or bare project paths before making any request', async () => {
    for (const project of [
      'https://gitlab.com/acme/ops/../widgets',
      'acme/ops/../widgets',
      'https://gitlab.com/acme/sub/.\t./project',
      'https://gitlab.com/acme/sub/.\n./project',
      'https://gitlab.com/acme/sub/.\r./project',
      'https://gitlab.com/acme/sub/%2e\t%2e/project',
      'acme/sub/.\t./project',
    ]) {
      const fetchMock = mockFetch(Response.json([]));
      await expect(loadGitLab({ project })).rejects.toThrow(/Invalid GitLab project/);
      expect(fetchMock).not.toHaveBeenCalled();
    }

    const fetchMock = mockFetch(Response.json([]));
    await expect(
      loadGitLab({ project: 'https://git.example.com/gitlab/org/../app', baseUrl: 'https://git.example.com/gitlab' })
    ).rejects.toThrow(/Invalid GitLab project/);
    expect(fetchMock).not.toHaveBeenCalled();

    // A control-character-hidden dot segment in a self-hosted baseUrl also stops before fetch.
    const baseFetchMock = mockFetch(Response.json([]));
    await expect(
      loadGitLab({ project: 'acme/widgets', baseUrl: 'https://git.example.com/gitlab/.\t.' })
    ).rejects.toThrow(/Invalid GitLab baseUrl/);
    expect(baseFetchMock).not.toHaveBeenCalled();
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
