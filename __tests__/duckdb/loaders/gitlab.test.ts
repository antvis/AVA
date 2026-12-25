import { afterEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import {
  gitlabSince,
  isGitLabProjectUrl,
  isTrustedGitLabTarget,
  parseGitLabBaseUrl,
  parseGitLabProject,
} from '../../../src/duckdb/loaders/gitlab/config';
import { GitLabClient } from '../../../src/duckdb/loaders/gitlab/client';
import { loadGitLab } from '../../../src/duckdb/loaders/gitlab';
import { convertIssue, convertMergeRequest, utc } from '../../../src/duckdb/loaders/gitlab/convert';
import { mockFetch } from '../../fixtures/fetch';
import { sourceCLI } from '../../fixtures/source-cli';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('GitLab CLI', () => {
  it('keeps ambient credentials off self-hosted projects and plain HTTP', async () => {
    vi.stubEnv('GITLAB_TOKEN', 'ambient');
    const url = 'https://gitlab.com/gitlab-org/cli/-/issues';
    const project = 'acme/widgets';
    const mirror = { project, baseUrl: 'https://git.example.org' };
    const explicit = { ...mirror, token: 'explicit' };
    const plain = { project, baseUrl: 'http://gitlab.com' };
    const sources = await sourceCLI(
      [url, '@mirror', '@explicit', '@plain', 'http://gitlab.com/acme/widgets'],
      {},
      ...[mirror, explicit, plain].map((options) => ({ type: 'gitlab', options: { ...options } }))
    );
    expect(sources.map((source) => source.options)).toEqual([
      { project: url, token: 'ambient' },
      mirror,
      explicit,
      plain,
      { project: 'http://gitlab.com/acme/widgets' },
    ]);
    expect(await sourceCLI([project], { type: 'gitlab' })).toEqual([
      { type: 'gitlab', options: { project, token: 'ambient' } },
    ]);
  });
  it('rejects unsupported links, options and engines', async () => {
    await expect(sourceCLI(['https://gitlab.com/explore'])).rejects.toThrow(/Only GitLab project/);
    await expect(sourceCLI(['https://gitlab.com/acme/widgets'], { engine: 'python' })).rejects.toThrow(/duckdb/);
    for (const options of [{ project: '  ' }, { project: 'acme/widgets', extraField: true }])
      await expect(sourceCLI(['-'], {}, { type: 'gitlab', options })).rejects.toThrow();
  });
});

describe('GitLab config and URL parsing', () => {
  it.each([
    ['gitlab-org/cli', 'gitlab-org/cli'],
    ['org/sub/team/app.git', 'org/sub/team/app'],
    ['acme/ops/issues', 'acme/ops/issues'],
    ['250833', '250833'],
    ['https://gitlab.com/gitlab-org/cli/-/issues', 'gitlab-org/cli'],
    ['https://gitlab.com/org/sub/app/-/merge_requests', 'org/sub/app'],
    ['https://gitlab.com/acme/ops/issues', 'acme/ops/issues'],
    ['https://gitlab.com/acme/ops/merge_requests', 'acme/ops/merge_requests'],
    ['https://gitlab.com/acme/ops/-/issues/42', 'acme/ops'],
    ['https://gitlab.com/acme/ops/-/merge_requests/7', 'acme/ops'],
  ])('recognizes project %s', (input, projectPath) => {
    expect(parseGitLabProject(input)).toMatchObject({
      projectPath,
      encodedProject: encodeURIComponent(projectPath),
      apiBase: 'https://gitlab.com/api/v4',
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

  it.each([
    () => parseGitLabBaseUrl('https://user:secret@gitlab.com'),
    () => parseGitLabBaseUrl('https://gitlab.com?job_token=secret'),
    () => parseGitLabProject('https://user:secret@gitlab.com/acme/widgets'),
    () => parseGitLabProject('https://gitlab.com/acme/widgets?job_token=secret', 'https://gitlab.com/subpath'),
    () => parseGitLabProject('https://other.example.com/a/b?job_token=secret', 'https://gitlab.com'),
    () => parseGitLabProject('https://gitlab.com/acme/%2e%2e/widgets?job_token=secret'),
    () => gitlabSince('invalid-secret'),
  ])('omits supplied secrets from validation errors (%#)', (parse) => {
    expect(parse).toThrow(/Invalid GitLab|does not match baseUrl/);
    expect(parse).not.toThrow(/secret|job_token|user:|widgets|other\.example\.com\/a/);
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
  const apiBase = 'https://gitlab.com/api/v4';
  const issuesPath = '/projects/acme%2Fwidgets/issues';
  const start = Date.parse('2026-11-01T00:00:00Z');
  const nextPageLink = (page: number) =>
    `<https://gitlab.com/api/v4/projects/acme%2Fwidgets/issues?page=${page}>; rel="next"`;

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

  it.each([
    { link: '<?page=2>; rel=next' },
    {
      link: `<${apiBase}${issuesPath}?page=2&per_page=100&scope=all&order_by=created_at&updated_after=2026-11-30T23%3A59%3A59%2B00%3A00>; rel="next"`,
    },
    { 'x-next-page': '2' },
  ])('preserves the original filters on the next page (%j)', async (headers) => {
    const first = Array.from({ length: 100 }, (_, i) => i + 1);
    const { fetch, list } = client([Response.json(first, { headers }), Response.json([101])]);
    expect(await list(allFilters)).toEqual([...first, 101]);
    const next = new URL(String(fetch.mock.calls[1][0]));
    expect(next.pathname).toBe('/api/v4' + issuesPath);
    expect(Object.fromEntries(next.searchParams)).toEqual({ ...allFilters, per_page: '100', page: '2' });
  });

  it.each(['abc', '0', '-1', '2.0', '2 3'])('rejects invalid x-next-page %s', async (value) => {
    const { fetch, list } = client([
      Response.json([1], { headers: { 'x-next-page': value, link: '<?page=1>; rel=prev' } }),
    ]);
    await expect(list()).rejects.toThrow(/invalid x-next-page/i);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('stops at an empty x-next-page', async () => {
    const { list } = client([Response.json([1], { headers: { 'x-next-page': ' ' } })]);
    expect(await list()).toEqual([1]);
  });

  it.each([
    ['state=opened', allFilters],
    ['state=', allFilters],
    ['scope=projects', allFilters],
    ['per_page=50', allFilters],
    ['per_page=', allFilters],
    ['per_page=abc', allFilters],
    ['state=all&state=all', allFilters],
    ['per_page=100&per_page=100', allFilters],
    ['updated_after=2026-11-30T23:59:58Z', allFilters],
    ['updated_after=invalid', allFilters],
    ['updated_after=2026-11-30', { state: 'opened' }],
    ['scope=all', { state: 'opened' }],
  ] as const)('rejects a conflicting filter %s', async (param, query) => {
    const { fetch, list } = client([Response.json([], { headers: { link: `<?page=2&${param}>; rel=next` } })]);
    await expect(list(query)).rejects.toThrow(/changed the request filters/i);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each(['', '   ', '?state=all', '?page=', '?page=0', '?page=-1', '?page=two', '?page=2.0', '?page=2&page=3'])(
    'rejects an invalid next link "%s" instead of returning a partial list',
    async (link) => {
      const { fetch, list } = client([Response.json([1], { headers: { link: `<${link}>; rel=next` } })]);
      await expect(list()).rejects.toThrow(/target is empty|single valid page/);
      expect(fetch).toHaveBeenCalledOnce();
    }
  );

  it.each([
    'private_token',
    'PRIVATE-TOKEN',
    'job_token',
    'access_token',
    'password',
    'client_secret',
    'credential',
    'authorization',
    'api_key',
    'api%255Fkey',
  ])('rejects %s in links without echoing credentials', async (key) => {
    const link = `<?page=2&${key}=glpat-secret>; rel=next`;
    const { fetch, list } = client([Response.json([], { headers: { link } })], 'token');
    await expect(list()).rejects.toThrow(/^GitLab pagination link must not contain credentials\.$/);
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

  it.each([
    [401, 60000, 1],
    [403, 60000, 1],
    [404, 60000, 1],
    [400, 60000, 1],
    [429, 300, 1],
    [500, 300, 1],
    [500, 60000, 4],
    [0, 300, 1],
    [0, 2500, 2],
    [0, 60000, 4],
  ])(
    'protects credentials on status %i (0 for network failure) with a %i ms deadline',
    async (status, deadline, attempts) => {
      const message = 'secret-header at https://example.org/x?job_token=secret-query';
      const responses = Array.from({ length: attempts }, () =>
        status ? Response.json({ message }, { status }) : new Error(message)
      );
      const { fetch, list } = client(responses, 'secret-header', deadline);
      const request = list({ state: 'all', job_token: 'secret-query' });
      await expect(request).rejects.toMatchObject({
        name: 'GitLabError',
        message: expect.stringContaining(status ? `HTTP ${status}` : 'request failed'),
      });
      await expect(request).rejects.not.toThrow(/secret|job_token|\?|state=all/);
      expect(fetch).toHaveBeenCalledTimes(attempts);
    }
  );

  it('keeps a failed retry delay from exposing its raw error', async () => {
    mockFetch(new Error('secret'));
    const api = new GitLabClient(apiBase, undefined, 60000, {
      now: () => start,
      sleep: async () => {
        throw new Error('secret');
      },
    });
    await expect(api.forEachItem(issuesPath, {}, () => {})).rejects.toThrow(
      /^GitLab request failed for [^?]+issues\.$/
    );
  });

  it('rejects a partial response even when the body is a valid list', async () => {
    const { list, fetch } = client([Response.json([1], { status: 206 })]);
    await expect(list()).rejects.toThrow(/incomplete response/);
    expect(fetch).toHaveBeenCalledOnce();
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

describe('GitLab DuckDB', () => {
  it('deduplicates the open and updated scans and filters both tables at millisecond precision', async () => {
    const since = '2026-12-01T00:00:00.900Z';
    const openIssue = issueItem(20);
    const openRequest = mrItem(40, { state: 'opened', merged_at: null });
    const closed = (iid: number, at: string) => issueItem(iid, { state: 'closed', updated_at: at, closed_at: at });
    const merged = (iid: number, created_at: string, at: string) =>
      mrItem(iid, { created_at, updated_at: at, merged_at: at });
    const fetchMock = mockFetch(
      Response.json([openIssue]),
      Response.json([
        openIssue,
        closed(21, '2026-12-01T00:00:00.899Z'),
        closed(22, since),
        closed(23, '2026-12-01T00:00:00.901Z'),
      ]),
      Response.json([openRequest]),
      Response.json([
        openRequest,
        merged(41, '2026-12-01T00:00:00.100Z', '2026-12-01T00:00:00.990Z'),
        mrItem(42, { state: 'closed', merged_at: null, updated_at: '2026-12-01T00:00:00.100Z' }),
        merged(43, '2026-11-30T23:59:59.900Z', since),
        merged(44, '2026-11-30T23:59:58.900Z', '2026-12-01T00:00:00.899Z'),
      ])
    );
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({ type: 'gitlab', options: { project: 'acme/widgets', since, maxRecords: 6 } });
      expect((await ava.schema()).models.map((m) => m.name).sort()).toEqual(['issues', 'merge_requests']);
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
    const fetch = mockFetch();
    for (const project of ['acme/sub/.\t./project', 'https://gitlab.com/acme/ops/../widgets']) {
      await expect(loadGitLab({ project })).rejects.toThrow(/Invalid GitLab project/);
    }
    await expect(
      loadGitLab({ project: 'acme/widgets', baseUrl: 'https://git.example.com/gitlab/.\t.' })
    ).rejects.toThrow(/Invalid GitLab baseUrl/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('enforces maxRecords across issues and merge_requests', async () => {
    mockFetch(Response.json([issueItem(1), issueItem(2)]), Response.json([mrItem(10)]));
    await expect(loadGitLab({ project: 'acme/widgets', maxRecords: 2 })).rejects.toThrow(
      /more than 2 issues and merge requests/
    );
  });
});
