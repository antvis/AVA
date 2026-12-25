#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const EXAMPLE_DIR = resolve(SCRIPT_DIR, '..');

export const DEFAULT_REPOSITORY = 'antvis/AVA';
export const DEFAULT_QUERIES_DIR = join(EXAMPLE_DIR, 'queries');
export const DEFAULT_OUT_DIR = join(EXAMPLE_DIR, 'reports');

const DAY_MS = 24 * 60 * 60 * 1000;
const REPORT_DAYS = 7;
const BAR_WIDTH = 24;
const QUERY_OPTIONS = { maxRows: 10000, maxResultBytes: 8 * 1024 * 1024 };
const QUERY_FILES = {
  repository: 'repository.sql',
  mergedPrs: 'merged-prs.sql',
  issueActivity: 'issue-activity.sql',
  unassignedIssues: 'unassigned-open-issues.sql',
  dailyMergedPrs: 'daily-merged-prs.sql',
};

const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const USAGE = `Usage: node examples/weekly-report/scripts/generate.mjs [options]

Options:
  -r, --repository  GitHub repository in owner/name format (default: ${DEFAULT_REPOSITORY})
      --week-start  Start date of a 7-day UTC window in YYYY-MM-DD format
  -o, --out         Output directory for reports (default: examples/weekly-report/reports)
  -h, --help        Show this help

Environment:
  GH_TOKEN or GITHUB_TOKEN  GitHub API token
`;

function formatIso(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function formatDay(date) {
  return date.toISOString().slice(0, 10);
}

function parseWeekStart(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  const match = DATE.exec(input);
  const invalid = new Error(`Invalid week start "${value}". Use YYYY-MM-DD (UTC).`);
  if (!match) throw invalid;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw invalid;
  return date;
}

function buildWindow(start) {
  const end = new Date(start.getTime() + REPORT_DAYS * DAY_MS);
  const days = Array.from({ length: REPORT_DAYS }, (_, index) => formatDay(new Date(start.getTime() + index * DAY_MS)));
  const startDate = formatDay(start);
  const endDate = formatDay(end);
  return {
    start: formatIso(start),
    end: formatIso(end),
    startDate,
    endDate,
    startSql: `${startDate} 00:00:00`,
    endSql: `${endDate} 00:00:00`,
    days,
  };
}

/** Validate `owner/name` repository input. */
export function validateRepository(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  const parts = input.split('/');
  const [owner, name] = parts;
  if (parts.length !== 2 || !OWNER.test(owner) || !name || !REPO_NAME.test(name) || /^\.+$/.test(name)) {
    throw new Error(`Invalid GitHub repository "${value}". Use owner/name, e.g. antvis/AVA.`);
  }
  return `${owner}/${name}`;
}

/**
 * Resolve the UTC reporting window.
 * Without `weekStart`, use the previous complete Monday 00:00 UTC to Monday 00:00 UTC week.
 * With `weekStart` (YYYY-MM-DD), use that UTC date as the inclusive start of a 7-day window.
 */
export function resolveWindow({ weekStart, now = new Date() } = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error('Invalid current time.');
  if (weekStart !== undefined && weekStart !== null && weekStart !== '') {
    return buildWindow(parseWeekStart(weekStart));
  }
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysSinceMonday = (new Date(today).getUTCDay() + 6) % 7;
  const end = new Date(today - daysSinceMonday * DAY_MS);
  return buildWindow(new Date(end.getTime() - REPORT_DAYS * DAY_MS));
}

/** Escape text for inline Markdown list content. */
export function escapeMarkdownText(value) {
  return String(value ?? '').replace(/[\\`*_{}\[\]<>|~]/g, '\\$&');
}

/** Escape a URL for a Markdown link destination without changing its meaning. */
export function escapeMarkdownUrl(value) {
  return String(value ?? '')
    .trim()
    .replace(/[\s()<>\\\[\]`|]/g, (char) => `%${char.codePointAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

function safeHttpUrl(value, fallback) {
  const candidate = typeof value === 'string' && value.trim() ? value.trim() : fallback;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return fallback;
    return url.href;
  } catch {
    return fallback;
  }
}

function markdownLink({ number, htmlUrl, repository, path }) {
  const fallback = `https://github.com/${repository}/${path}/${number}`;
  const url = safeHttpUrl(htmlUrl, fallback);
  return `[#${escapeMarkdownText(number)}](${escapeMarkdownUrl(url)})`;
}

function formatAuthor(author) {
  return typeof author === 'string' && author ? `@${escapeMarkdownText(author)}` : 'unknown author';
}

function sortRows(rows, field) {
  return [...rows].sort((left, right) => {
    const a = String(left[field] ?? '');
    const b = String(right[field] ?? '');
    return a.localeCompare(b) || Number(left.number ?? 0) - Number(right.number ?? 0);
  });
}

function formatEntry(row, repository, path, eventLabel, eventField) {
  const link = markdownLink({ number: row.number, htmlUrl: row.html_url, repository, path });
  const title = escapeMarkdownText(typeof row.title === 'string' && row.title ? row.title : '(untitled)');
  const eventAt = escapeMarkdownText(row[eventField] ?? 'unknown time');
  return `- ${link} ${title} — ${formatAuthor(row.author)}, ${eventLabel} ${eventAt}`;
}

/** Build one row per day of the window, filling missing days with zero. */
export function fillDailySeries(window, dailyMergedPrs = []) {
  const counts = new Map();
  for (const row of dailyMergedPrs) {
    const day = String(row.day ?? '');
    const count = Number(row.merged_count ?? row.count ?? 0);
    if (window.days.includes(day) && Number.isFinite(count)) counts.set(day, count);
  }
  return window.days.map((day) => ({ day, count: counts.get(day) ?? 0 }));
}

/** Render the daily merged pull request counts as a character bar chart. */
export function renderDailyChart(series) {
  const max = Math.max(1, ...series.map(({ count }) => count));
  return series
    .map(({ day, count }) => {
      const width = count <= 0 ? 1 : Math.max(1, Math.round((count / max) * BAR_WIDTH));
      const bar = count <= 0 ? '·' : '█'.repeat(width);
      return `${day} | ${bar.padEnd(BAR_WIDTH, ' ')} | ${count}`;
    })
    .join('\n');
}

/** Render the Markdown report from query rows. */
export function buildReport({
  repository,
  window,
  repositoryInfo = [],
  mergedPrs = [],
  issueActivity = [],
  unassignedIssues = [],
  dailyMergedPrs = [],
}) {
  const info = Array.isArray(repositoryInfo) ? repositoryInfo[0] : undefined;
  const fullName = typeof info?.full_name === 'string' && info.full_name ? info.full_name : repository;
  const repoBase = safeHttpUrl(info?.html_url, `https://github.com/${repository}`).replace(/\/+$/, '');
  const merged = sortRows(mergedPrs, 'merged_at');
  const openedIssues = sortRows(
    issueActivity.filter((row) => row.kind === 'opened'),
    'activity_at'
  );
  const closedIssues = sortRows(
    issueActivity.filter((row) => row.kind === 'closed'),
    'activity_at'
  );
  const unassigned = sortRows(unassignedIssues, 'created_at');
  const series = fillDailySeries(window, dailyMergedPrs);

  const lines = [
    `# Weekly report: ${escapeMarkdownText(fullName)}`,
    '',
    `- Repository: [${escapeMarkdownText(fullName)}](${escapeMarkdownUrl(repoBase)})`,
    `- Window (UTC): ${window.start} to ${window.end} (${REPORT_DAYS} days, start inclusive, end exclusive)`,
    '- Data source: AVA GitHub data source (`issues`, `pull_requests`, `repository`) with fixed read-only DuckDB SQL',
    `- Check on GitHub: [repository](${escapeMarkdownUrl(repoBase)}) · [issues](${escapeMarkdownUrl(
      `${repoBase}/issues`
    )}) · [pull requests](${escapeMarkdownUrl(`${repoBase}/pulls`)})`,
    '',
    '## Weekly activity',
    '',
    `### Merged pull requests (${merged.length})`,
    '',
  ];
  if (merged.length) {
    lines.push(...merged.map((row) => formatEntry(row, repository, 'pull', 'merged', 'merged_at')));
  } else {
    lines.push('_No pull requests were merged in this window._');
  }
  lines.push('', `### New issues (${openedIssues.length})`, '');
  if (openedIssues.length) {
    lines.push(...openedIssues.map((row) => formatEntry(row, repository, 'issues', 'opened', 'activity_at')));
  } else {
    lines.push('_No issues were opened in this window._');
  }
  lines.push('', `### Closed issues (${closedIssues.length})`, '');
  if (closedIssues.length) {
    lines.push(...closedIssues.map((row) => formatEntry(row, repository, 'issues', 'closed', 'activity_at')));
  } else {
    lines.push('_No issues were closed in this window._');
  }
  lines.push('', '## Unassigned open issues (oldest 5)', '');
  if (unassigned.length) {
    lines.push(...unassigned.map((row) => formatEntry(row, repository, 'issues', 'opened', 'created_at')));
  } else {
    lines.push('_No open unassigned issues._');
  }
  lines.push('', '## Daily merged pull requests (UTC)', '', '```text', renderDailyChart(series), '```', '');
  return lines.join('\n');
}

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function toSqlTimestamp(value) {
  return String(value).replace('T', ' ').replace(/Z$/, '');
}

/** Substitute window bounds into a fixed SQL query file. */
export function renderQuery(sql, window) {
  const start = sqlString(window.startSql ?? toSqlTimestamp(window.start));
  const end = sqlString(window.endSql ?? toSqlTimestamp(window.end));
  const rendered = String(sql).replaceAll('{{window_start}}', start).replaceAll('{{window_end}}', end);
  if (/\{\{[^{}]*\}\}/.test(rendered)) throw new Error('Unresolved SQL placeholder in query.');
  return rendered;
}

/** Read and render all fixed queries for a window. */
export async function loadQueries(queriesDir, window) {
  const entries = await Promise.all(
    Object.entries(QUERY_FILES).map(async ([key, file]) => {
      const sql = renderQuery(await readFile(join(queriesDir, file), 'utf8'), window);
      return [key, sql];
    })
  );
  return Object.fromEntries(entries);
}

/** Resolve the output Markdown path for a window. */
export function resolveReportPath(outDir, window) {
  if (typeof outDir !== 'string' || !outDir.trim() || outDir.includes('\0')) {
    throw new Error('Invalid output directory.');
  }
  return join(resolve(outDir), `${window.startDate}.md`);
}

/**
 * Load the GitHub source, run all fixed queries and write the report.
 * All queries complete before any file is written; failures leave no partial report.
 */
export async function generateWeeklyReport({
  repository = DEFAULT_REPOSITORY,
  weekStart,
  outDir = DEFAULT_OUT_DIR,
  queriesDir = DEFAULT_QUERIES_DIR,
  now = new Date(),
  token,
  AVA: AvaClass,
} = {}) {
  const repo = validateRepository(repository);
  const window = resolveWindow({ weekStart, now });
  const reportPath = resolveReportPath(outDir, window);
  const queries = await loadQueries(queriesDir, window);

  const avaPackage = '@antv/ava';
  const Ava = AvaClass ?? (await import(avaPackage)).AVA;
  const ava = new Ava({ llm: { model: 'offline' }, engine: { type: 'duckdb' } });
  try {
    const options = {
      repository: repo,
      tables: ['issues', 'pull_requests', 'repository'],
      since: window.start,
    };
    const envToken =
      typeof token === 'string' && token.trim()
        ? token.trim()
        : process.env.GH_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim();
    if (envToken) options.token = envToken;
    await ava.source({ type: 'github', options });

    const results = {};
    for (const [key, sql] of Object.entries(queries)) {
      const result = await ava.query(sql, QUERY_OPTIONS);
      if (result.truncated) {
        throw new Error(
          `Query ${key} was truncated (${result.truncatedBy ?? 'unknown'}); refusing to write an incomplete report.`
        );
      }
      results[key] = Array.isArray(result.data) ? result.data : [];
    }

    const markdown = buildReport({
      repository: repo,
      window,
      repositoryInfo: results.repository,
      mergedPrs: results.mergedPrs,
      issueActivity: results.issueActivity,
      unassignedIssues: results.unassignedIssues,
      dailyMergedPrs: results.dailyMergedPrs,
    });
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, markdown, 'utf8');
    return { repository: repo, window, path: reportPath, markdown };
  } finally {
    await ava.dispose();
  }
}

export function parseArguments(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      repository: { type: 'string', short: 'r' },
      'week-start': { type: 'string' },
      out: { type: 'string', short: 'o' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  });
  return {
    repository: values.repository,
    weekStart: values['week-start'],
    outDir: values.out,
    help: Boolean(values.help),
  };
}

export async function main(argv = process.argv.slice(2), options = {}) {
  let args;
  try {
    args = parseArguments(argv);
  } catch (error) {
    throw new Error(`Invalid arguments: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (args.help) {
    process.stdout.write(USAGE);
    return null;
  }
  const result = await generateWeeklyReport({
    ...options,
    repository: args.repository ?? options.repository,
    weekStart: args.weekStart ?? options.weekStart,
    outDir: args.outDir ?? options.outDir,
  });
  process.stdout.write(`Weekly report written to ${result.path}\n`);
  return result;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
