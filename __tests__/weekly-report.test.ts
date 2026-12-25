import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../src';
import {
  buildReport,
  escapeMarkdownText,
  escapeMarkdownUrl,
  fillDailySeries,
  generateWeeklyReport,
  renderDailyChart,
  resolveReportPath,
  resolveWindow,
  validateRepository,
} from '../examples/weekly-report/scripts/generate.mjs';

const repositoryInfo = {
  id: 4_000_000_001,
  full_name: 'acme/widgets',
  created_at: '2020-01-02T07:32:48Z',
  stargazers_count: 42,
  forks_count: 12,
  html_url: 'https://github.com/acme/widgets',
};

function item(number: number, fields: Record<string, unknown> = {}) {
  return {
    number,
    title: `Item ${number}`,
    state: 'open',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    user: { login: 'tester', type: 'User' },
    assignees: [],
    labels: [],
    ...fields,
  };
}

function mockGitHub(openItems: unknown[], allItems: unknown[]) {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/repos/acme/widgets/issues') {
      const state = url.searchParams.get('state');
      if (state === 'open') return Response.json(openItems);
      if (state === 'all') {
        const since = url.searchParams.get('since');
        return Response.json(
          since ? allItems.filter((entry: any) => String(entry.updated_at) >= since) : allItems
        );
      }
    }
    if (url.pathname === '/repos/acme/widgets') return Response.json(repositoryInfo);
    throw new Error(`Unexpected request ${url.pathname}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('weekly report window and validation', () => {
  it('resolves the previous complete UTC Monday-to-Monday week', () => {
    const mondayRun = resolveWindow({ now: new Date('2026-12-21T01:30:00Z') });
    expect(mondayRun).toMatchObject({
      start: '2026-12-14T00:00:00Z',
      end: '2026-12-21T00:00:00Z',
      startDate: '2026-12-14',
      endDate: '2026-12-21',
    });
    expect(mondayRun.days).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);

    const sundayRun = resolveWindow({ now: new Date('2026-12-20T23:00:00Z') });
    expect(sundayRun).toMatchObject({
      start: '2026-12-07T00:00:00Z',
      end: '2026-12-14T00:00:00Z',
    });
  });

  it('uses an explicit UTC week start as the inclusive start of a 7-day window', () => {
    expect(resolveWindow({ weekStart: '2026-12-07' })).toMatchObject({
      start: '2026-12-07T00:00:00Z',
      end: '2026-12-14T00:00:00Z',
      startDate: '2026-12-07',
      endDate: '2026-12-14',
      days: [
        '2026-12-07',
        '2026-12-08',
        '2026-12-09',
        '2026-12-10',
        '2026-12-11',
        '2026-12-12',
        '2026-12-13',
      ],
    });
    expect(resolveWindow({ weekStart: '', now: new Date('2026-12-21T01:30:00Z') })).toMatchObject({
      start: '2026-12-14T00:00:00Z',
    });
  });

  it.each(['2026-02-30', '2026-13-01', '2026-12-7', '2026-12-07T00:00:00Z', 'not-a-date', '   '])(
    'rejects invalid week start %j',
    (weekStart) => {
      expect(() => resolveWindow({ weekStart })).toThrow('Invalid week start');
    }
  );

  it('accepts only owner/name repositories and trims surrounding whitespace', () => {
    expect(validateRepository('  antvis/AVA  ')).toBe('antvis/AVA');
    for (const value of [
      '',
      'antvis',
      'antvis/AVA/extra',
      'https://github.com/antvis/AVA',
      'ant vis/AVA',
      '-bad/repo',
      'acme/..',
    ]) {
      expect(() => validateRepository(value)).toThrow('Invalid GitHub repository');
    }
  });

  it('names the report after the UTC window start inside the requested directory', () => {
    const window = resolveWindow({ weekStart: '2026-12-07' });
    expect(resolveReportPath('build/reports', window)).toBe(
      join(resolve('build/reports'), '2026-12-07.md')
    );
    expect(() => resolveReportPath('', window)).toThrow('Invalid output directory');
    expect(() => resolveReportPath('bad\0dir', window)).toThrow('Invalid output directory');
  });
});

describe('weekly report rendering', () => {
  const window = resolveWindow({ weekStart: '2026-12-07' });

  it('fills missing days with zero and renders a character bar chart', () => {
    const series = fillDailySeries(window, [
      { day: '2026-12-07', merged_count: 2 },
      { day: '2026-12-10', merged_count: 1 },
      { day: '2026-12-20', merged_count: 99 },
    ]);
    expect(series).toEqual([
      { day: '2026-12-07', count: 2 },
      { day: '2026-12-08', count: 0 },
      { day: '2026-12-09', count: 0 },
      { day: '2026-12-10', count: 1 },
      { day: '2026-12-11', count: 0 },
      { day: '2026-12-12', count: 0 },
      { day: '2026-12-13', count: 0 },
    ]);

    const chart = renderDailyChart(series);
    expect(chart).toContain(`2026-12-07 | ${'█'.repeat(24)} | 2`);
    expect(chart).toContain(`2026-12-10 | ${'█'.repeat(12)}${' '.repeat(12)} | 1`);
    expect(chart).toContain('2026-12-08 | ·');
    expect(chart.match(/^2026-12-1[0-3]/gm)).toHaveLength(4);
    expect(chart.match(/^2026-12-0[7-9]/gm)).toHaveLength(3);
  });

  it('renders explicit placeholders for an empty week', () => {
    const markdown = buildReport({ repository: 'acme/widgets', window });
    expect(markdown).toContain('### Merged pull requests (0)');
    expect(markdown).toContain('_No pull requests were merged in this window._');
    expect(markdown).toContain('_No issues were opened in this window._');
    expect(markdown).toContain('_No issues were closed in this window._');
    expect(markdown).toContain('_No open unassigned issues._');
    expect(markdown).toContain('2026-12-07 | ·');
  });

  it('escapes titles, authors and URLs in clickable links', () => {
    const markdown = buildReport({
      repository: 'acme/widgets',
      window,
      repositoryInfo: [{ full_name: 'acme/widgets', html_url: 'https://github.com/acme/widgets/' }],
      mergedPrs: [
        {
          number: 7,
          title: 'Fix [parser](x) *now* | _v2_',
          author: 'alice',
          merged_at: '2026-12-08T10:00:00Z',
          html_url: 'https://github.com/acme/widgets/pull/7?q=a b)',
        },
      ],
      issueActivity: [
        {
          kind: 'closed',
          number: 3,
          title: 'Old <issue>',
          author: 'bob',
          activity_at: '2026-12-09T00:00:00Z',
          html_url: 'javascript:alert(1)',
        },
      ],
      unassignedIssues: [
        {
          number: 2,
          title: 'Needs owner',
          author: null,
          created_at: '2025-01-01T00:00:00Z',
          html_url: null,
        },
      ],
      dailyMergedPrs: [{ day: '2026-12-08', merged_count: 1 }],
    });
    expect(markdown).toContain('# Weekly report: acme/widgets');
    expect(markdown).toContain('Fix \\[parser\\](x) \\*now\\* \\| \\_v2\\_');
    expect(markdown).toContain('https://github.com/acme/widgets/pull/7?q=a%20b%29');
    expect(markdown).toContain('[#3](https://github.com/acme/widgets/issues/3)');
    expect(markdown).toContain('[#2](https://github.com/acme/widgets/issues/2)');
    expect(markdown).toContain('unknown author');
    expect(markdown).toContain('Old \\<issue\\>');
    expect(markdown).not.toContain('javascript:');
    expect(markdown).not.toContain('https://github.com/acme/widgets//issues');
  });

  it('escapes standalone Markdown text and URL characters', () => {
    expect(escapeMarkdownText('a\\b*c_d[e]<f>|g~h`i')).toBe(
      'a\\\\b\\*c\\_d\\[e\\]\\<f\\>\\|g\\~h\\`i'
    );
    expect(escapeMarkdownUrl('https://example.com/a b(c)<d>')).toBe(
      'https://example.com/a%20b%28c%29%3Cd%3E'
    );
  });
});

describe('weekly report generation', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function makeTempDir() {
    const dir = await mkdtemp(join(tmpdir(), 'ava-weekly-report-'));
    tempDirs.push(dir);
    return dir;
  }

  function fixtures() {
    const openOld = [1, 2, 3, 4, 5, 6, 7].map((number) =>
      item(number, {
        title: `Old issue ${number}`,
        created_at: `2024-${String(number).padStart(2, '0')}-01T00:00:00Z`,
      })
    );
    const assigned = item(9, {
      title: 'Assigned issue',
      assignees: [{ login: 'alice' }],
      created_at: '2023-01-01T00:00:00Z',
    });
    const openWindowIssue = item(40, {
      title: 'New at window start',
      created_at: '2026-12-07T00:00:00Z',
      updated_at: '2026-12-07T00:00:00Z',
    });
    const boundaryOpenIssue = item(43, {
      title: 'Opened at window end',
      created_at: '2026-12-14T00:00:00Z',
      updated_at: '2026-12-14T00:00:00Z',
    });
    const openPr = item(20, {
      title: 'Still open PR',
      pull_request: { merged_at: null },
      created_at: '2025-02-01T00:00:00Z',
    });
    const openItems = [...openOld, assigned, openWindowIssue, boundaryOpenIssue, openPr];

    const mergedStart = item(31, {
      title: 'Merged at window start',
      state: 'closed',
      user: { login: 'alice', type: 'User' },
      pull_request: { merged_at: '2026-12-07T00:00:00Z' },
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-07T00:00:00Z',
    });
    const mergedMid = item(32, {
      title: 'Fix [parser](x) *now* | _v2_',
      state: 'closed',
      user: { login: 'bob', type: 'User' },
      pull_request: { merged_at: '2026-12-10T12:00:00Z' },
      created_at: '2026-12-02T00:00:00Z',
      updated_at: '2026-12-10T12:00:00Z',
    });
    const mergedEnd = item(33, {
      title: 'Merged at window end',
      state: 'closed',
      pull_request: { merged_at: '2026-12-14T00:00:00Z' },
      created_at: '2026-12-03T00:00:00Z',
      updated_at: '2026-12-14T00:00:00Z',
    });
    const mergedBefore = item(30, {
      title: 'Merged before window',
      state: 'closed',
      pull_request: { merged_at: '2026-12-06T23:59:59Z' },
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-08T00:00:00Z',
    });
    const closedDuring = item(41, {
      title: 'Opened and closed in window',
      state: 'closed',
      user: { login: 'carol', type: 'User' },
      created_at: '2026-12-08T10:00:00Z',
      closed_at: '2026-12-09T10:00:00Z',
      updated_at: '2026-12-09T10:00:00Z',
    });
    const closedOld = item(42, {
      title: 'Closed in window',
      state: 'closed',
      created_at: '2025-06-01T00:00:00Z',
      closed_at: '2026-12-10T00:00:00Z',
      updated_at: '2026-12-10T00:00:00Z',
    });
    const closedStart = item(44, {
      title: 'Closed at window start',
      state: 'closed',
      created_at: '2025-01-01T00:00:00Z',
      closed_at: '2026-12-07T00:00:00Z',
      updated_at: '2026-12-07T00:00:00Z',
    });
    const allItems = [
      mergedStart,
      mergedMid,
      mergedEnd,
      mergedBefore,
      closedDuring,
      closedOld,
      closedStart,
      openWindowIssue,
      boundaryOpenIssue,
      ...openOld,
      assigned,
      openPr,
    ];
    return { openItems, allItems };
  }

  it('queries the window, renders the report and writes the dated file', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-21T01:30:00Z'));
    const outDir = join(await makeTempDir(), 'nested', 'reports');
    const { openItems, allItems } = fixtures();
    const fetchMock = mockGitHub(openItems, allItems);

    const result = await generateWeeklyReport({
      repository: 'acme/widgets',
      weekStart: '2026-12-07',
      outDir,
      token: 'test-token',
      AVA,
    });

    expect(result.path).toBe(join(resolve(outDir), '2026-12-07.md'));
    expect(result.window).toMatchObject({
      start: '2026-12-07T00:00:00Z',
      end: '2026-12-14T00:00:00Z',
    });
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/repos/acme/widgets/issues',
      '/repos/acme/widgets/issues',
      '/repos/acme/widgets',
    ]);
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer test-token' });
    expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get('since')).toBe(
      '2026-12-07T00:00:00Z'
    );

    const markdown = await readFile(result.path, 'utf8');
    expect(markdown).toBe(result.markdown);
    expect(markdown).toContain('# Weekly report: acme/widgets');
    expect(markdown).toContain(
      '- Window (UTC): 2026-12-07T00:00:00Z to 2026-12-14T00:00:00Z (7 days, start inclusive, end exclusive)'
    );
    expect(markdown).toContain('fixed read-only DuckDB SQL');

    const mergedSection = markdown.split('### Merged pull requests (2)')[1].split('### New issues')[0];
    expect(mergedSection).toContain('[#31](https://github.com/acme/widgets/pull/31)');
    expect(mergedSection).toContain('[#32](https://github.com/acme/widgets/pull/32)');
    expect(mergedSection).toContain('@alice');
    expect(mergedSection).toContain('@bob');
    expect(mergedSection).toContain('Fix \\[parser\\](x) \\*now\\* \\| \\_v2\\_');
    expect(mergedSection).not.toContain('[#33]');
    expect(mergedSection).not.toContain('[#30]');

    const newSection = markdown.split('### New issues (2)')[1].split('### Closed issues')[0];
    expect(newSection).toContain('[#40]');
    expect(newSection).toContain('[#41]');
    expect(newSection).not.toContain('[#43]');

    const closedSection = markdown.split('### Closed issues (3)')[1].split('## Unassigned')[0];
    expect(closedSection).toContain('[#41]');
    expect(closedSection).toContain('[#42]');
    expect(closedSection).toContain('[#44]');

    const unassignedSection = markdown
      .split('## Unassigned open issues (oldest 5)')[1]
      .split('## Daily merged pull requests')[0];
    for (const number of [1, 2, 3, 4, 5]) expect(unassignedSection).toContain(`[#${number}]`);
    for (const number of [6, 7, 9, 40, 43]) expect(unassignedSection).not.toContain(`[#${number}]`);

    expect(markdown).toContain(`2026-12-07 | ${'█'.repeat(24)} | 1`);
    expect(markdown).toContain(`2026-12-10 | ${'█'.repeat(24)} | 1`);
    expect(markdown).toContain('2026-12-08 | ·');
    expect(markdown.match(/^2026-12-1[0-3] \|/gm)).toHaveLength(4);
    expect(markdown.match(/^2026-12-0[7-9] \|/gm)).toHaveLength(3);
  });

  it('still writes a valid report for a week with no activity', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-21T01:30:00Z'));
    const outDir = await makeTempDir();
    mockGitHub([], []);

    const result = await generateWeeklyReport({
      repository: 'acme/widgets',
      weekStart: '2020-01-06',
      outDir,
      token: 'test-token',
      AVA,
    });

    expect(result.path).toBe(join(resolve(outDir), '2020-01-06.md'));
    const markdown = await readFile(result.path, 'utf8');
    expect(markdown).toContain('Window (UTC): 2020-01-06T00:00:00Z to 2020-01-13T00:00:00Z');
    expect(markdown).toContain('_No pull requests were merged in this window._');
    expect(markdown).toContain('_No issues were opened in this window._');
    expect(markdown).toContain('_No issues were closed in this window._');
    expect(markdown).toContain('_No open unassigned issues._');
    expect(markdown.match(/^2020-01-0[6-9] \| ·/gm)).toHaveLength(4);
    expect(markdown.match(/^2020-01-1[0-2] \| ·/gm)).toHaveLength(3);
  });

  it('does not write a report when a query fails and still disposes AVA', async () => {
    const outDir = join(await makeTempDir(), 'out');
    let disposed = 0;

    class FailingQueryAVA {
      async source() {}
      async query(sql: string) {
        if (sql.includes('FROM pull_requests')) throw new Error('simulated query failure');
        return { data: [] };
      }
      async dispose() {
        disposed += 1;
      }
    }

    await expect(
      generateWeeklyReport({
        repository: 'acme/widgets',
        weekStart: '2026-12-07',
        outDir,
        token: 'test-token',
        AVA: FailingQueryAVA as unknown as typeof AVA,
      })
    ).rejects.toThrow('simulated query failure');
    expect(disposed).toBe(1);
    expect(existsSync(outDir)).toBe(false);
  });

  it('treats a truncated query result as an incomplete report', async () => {
    const outDir = join(await makeTempDir(), 'out');

    class TruncatedAVA {
      async source() {}
      async query(sql: string) {
        if (sql.includes('FROM repository')) return { data: [] };
        return { data: [], truncated: true, truncatedBy: 'maxRows' };
      }
      async dispose() {}
    }

    await expect(
      generateWeeklyReport({
        repository: 'acme/widgets',
        weekStart: '2026-12-07',
        outDir,
        token: 'test-token',
        AVA: TruncatedAVA as unknown as typeof AVA,
      })
    ).rejects.toThrow('truncated');
    expect(existsSync(outDir)).toBe(false);
  });
});

describe('weekly report CLI errors', () => {
  const script = fileURLToPath(new URL('../examples/weekly-report/scripts/generate.mjs', import.meta.url));
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('exits non-zero before fetching for an invalid repository or week start', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'ava-weekly-cli-'));
    tempDirs.push(outDir);
    const cases: [string[], string][] = [
      [['--repository', 'antvis', '--out', outDir], 'Invalid GitHub repository'],
      [
        ['--repository', 'antvis/AVA', '--week-start', '2026-02-30', '--out', outDir],
        'Invalid week start',
      ],
    ];

    for (const [args, message] of cases) {
      const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(message);
      expect(await readdir(outDir)).toEqual([]);
    }
  });
});
