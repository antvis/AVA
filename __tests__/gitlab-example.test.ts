import { afterEach, describe, expect, it, vi } from 'vitest';

import { cases, parseXTotal, verify } from '../examples/gitlab/cases.mjs';
import { AVA } from '../src';

const issue = (iid: number, fields: Record<string, unknown> = {}) => ({
  iid,
  title: `Issue ${iid}`,
  state: 'opened',
  issue_type: 'issue',
  author: { username: 'alice' },
  assignees: [],
  labels: [],
  milestone: null,
  user_notes_count: 0,
  upvotes: 0,
  confidential: false,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
  closed_at: null,
  web_url: `https://gitlab.com/acme/widgets/-/issues/${iid}`,
  ...fields,
});

const mergeRequest = (iid: number, fields: Record<string, unknown> = {}) => ({
  iid,
  title: `MR ${iid}`,
  state: 'merged',
  draft: false,
  author: { username: 'carol' },
  assignees: [],
  reviewers: [],
  labels: [],
  milestone: null,
  source_branch: `feat/${iid}`,
  target_branch: 'main',
  user_notes_count: 0,
  upvotes: 0,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
  merged_at: '2026-12-01T01:00:00Z',
  closed_at: null,
  web_url: `https://gitlab.com/acme/widgets/-/merge_requests/${iid}`,
  ...fields,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitLab example', () => {
  it('runs both reference queries against one snapshot', async () => {
    const responses = [
      // issues?state=opened: one open issue, updated before since, is still kept.
      Response.json([issue(1, { updated_at: '2026-11-15T00:00:00Z' })]),
      // issues?state=all&updated_after: one closed item since then; one old closed item is filtered.
      Response.json([
        issue(2, {
          state: 'closed',
          updated_at: '2026-12-01T00:00:00.900Z',
          closed_at: '2026-12-01T00:00:00.900Z',
        }),
        issue(3, {
          state: 'closed',
          updated_at: '2026-11-30T23:59:59.999Z',
          closed_at: '2026-11-30T23:59:59.999Z',
        }),
      ]),
      // merge_requests?state=opened: one open MR.
      Response.json([mergeRequest(10, { state: 'opened', merged_at: null, created_at: '2026-11-01T00:00:00Z' })]),
      // merge_requests?state=all&updated_after: two merged MRs (1 h and 3 h) and one old closed MR.
      Response.json([
        mergeRequest(11, { user_notes_count: 2, merged_at: '2026-12-01T01:00:00Z' }),
        mergeRequest(12, { user_notes_count: 4, merged_at: '2026-12-01T03:00:00Z' }),
        mergeRequest(13, {
          state: 'closed',
          merged_at: null,
          created_at: '2026-11-01T00:00:00Z',
          updated_at: '2026-11-20T00:00:00Z',
          closed_at: '2026-11-20T00:00:00Z',
        }),
      ]),
    ];
    const fetchMock = vi.fn(async () => responses.shift() ?? new Error('Unexpected fetch'));
    vi.stubGlobal('fetch', fetchMock);

    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await ava.source({
        type: 'gitlab',
        options: { project: 'acme/widgets', since: '2026-12-01', maxRecords: 100 },
      });

      const backlog = await ava.query(cases[0].reference);
      verify(backlog, [
        { state: 'closed', issue_count: 1 },
        { state: 'opened', issue_count: 1 },
      ]);

      const mergeEfficiency = await ava.query(cases[1].reference);
      verify(mergeEfficiency, [{ merged_count: 2, avg_lead_hours: 2, avg_comments: 3 }]);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      await ava.dispose();
    }
  });

  it('has two model questions and rejects truncated, empty or mismatched answers', () => {
    expect(cases.map((entry) => entry.id)).toEqual(['issue-backlog', 'merge-efficiency']);
    for (const entry of cases) {
      expect(entry.question).toContain(entry.id === 'issue-backlog' ? 'issue_count' : 'avg_lead_hours');
      expect(entry.reference).toMatch(/^SELECT/);
    }
    const expected = [{ state: 'opened', issue_count: 1 }];
    expect(() => verify({ data: expected, truncated: true }, expected)).toThrow();
    expect(() => verify({ data: [], truncated: false }, expected)).toThrow();
    expect(() => verify({ data: [{ state: 'closed', issue_count: 1 }], truncated: false }, expected)).toThrow();
    expect(() =>
      verify({ data: [...expected, { state: 'closed', issue_count: 0 }], truncated: false }, expected)
    ).toThrow();
  });

  it('parses x-total strictly and treats only an explicit zero as zero', () => {
    expect(parseXTotal('0')).toBe(0);
    expect(parseXTotal(' 0 ')).toBe(0);
    expect(parseXTotal('173')).toBe(173);
    expect(parseXTotal(' 253 ')).toBe(253);
    expect(parseXTotal('007')).toBe(7);
    expect(parseXTotal('9007199254740991')).toBe(9007199254740991);

    for (const invalid of [
      null,
      undefined,
      '',
      '   ',
      'abc',
      '1.5',
      '1e3',
      '-1',
      '+1',
      '12abc',
      '0x10',
      '9007199254740992',
    ]) {
      expect(() => parseXTotal(invalid)).toThrow();
    }

    // A missing header stays missing instead of silently becoming zero.
    expect(() => parseXTotal(new Response('').headers.get('x-total'))).toThrow();
    expect(parseXTotal(new Response('', { headers: { 'x-total': '0' } }).headers.get('x-total'))).toBe(0);
  });
});
