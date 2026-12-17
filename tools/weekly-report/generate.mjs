import { readFile, mkdir, writeFile, rename, mkdtemp, rmdir, rm } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AVA } from '../../lib/index.js';
import { GitHubClient } from './github.mjs';
import { period, inPeriod, rankIssues, render } from './report.mjs';
import { renderHTML } from './newsletter.mjs';

const home = dirname(fileURLToPath(import.meta.url));
const repository = process.env.REPORT_REPOSITORY || 'antvis/AVA';
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error('REPORT_REPOSITORY 必须为 owner/name');
const generated_at = new Date().toISOString();
const window = period(process.env, new Date(generated_at));
const excluded_labels = (process.env.REPORT_EXCLUDE_LABELS ?? '征集中')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s && s !== '*');
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || undefined;
const github = new GitHubClient(token, 110_000);
const ava = new AVA({ llm: { model: 'unused-no-model-calls' } });
const number = z.number().int().positive();
const url = z
  .string()
  .url()
  .refine((value) => {
    const parsed = new URL(value);
    return (
      parsed.origin === 'https://github.com' &&
      parsed.pathname.toLowerCase().startsWith(`/${repository.toLowerCase()}/`)
    );
  }, '链接必须指向目标 GitHub 仓库');
const base = z.object({ number, title: z.string(), labels: z.array(z.string()), html_url: url });
const prSchema = base.extend({ author: z.string().nullable(), merged_at: z.string().datetime() });
const releaseSchema = z.object({
  tag_name: z.string(),
  name: z.string().nullable(),
  html_url: url,
  is_prerelease: z.boolean(),
  published_at: z.string().datetime(),
});
const commentSchema = z.object({
  id: number,
  issue_url: z.string().url(),
  html_url: url,
  body: z.string().nullable(),
  created_at: z.string().datetime(),
  user: z.object({ login: z.string(), type: z.string() }),
});
const queries = {};

async function query(name, schema) {
  const template = await readFile(resolve(home, 'queries', `${name}.sql`), 'utf8');
  const sql = template.replaceAll('{{START}}', window.start).replaceAll('{{END}}', window.end);
  queries[name] = sql;
  const result = await ava.query(sql, { maxRows: 100000, maxResultBytes: 32 * 1024 * 1024 });
  if (result.truncated) throw new Error(`${name} 查询被截断，停止生成以免误报`);
  return z.array(schema).parse(result.data);
}

async function notes() {
  if (!process.env.WEEKLY_NOTES) return { prs: {}, issues: {} };
  const entry = z
    .object({
      title: z.string().min(1).max(100).optional(),
      impact: z.string().min(1),
      action: z.string().min(1),
      source: url,
    })
    .strict();
  const schema = z
    .object({
      edition: z
        .object({ headline: z.string().min(1).max(100), intro: z.string().min(1).max(400) })
        .strict()
        .optional(),
      prs: z.record(z.string().regex(/^\d+$/), entry).default({}),
      issues: z.record(z.string().regex(/^\d+$/), entry).default({}),
    })
    .strict();
  const parsed = schema.parse(JSON.parse(await readFile(process.env.WEEKLY_NOTES, 'utf8')));
  for (const kind of ['prs', 'issues']) {
    const entries = parsed[kind];
    for (const [id, entry] of Object.entries(entries)) {
      const pathname = new URL(entry.source).pathname.toLowerCase();
      const expected = `/${repository}/${kind === 'prs' ? 'pull' : 'issues'}/${id}`.toLowerCase();
      if (pathname !== expected && !pathname.startsWith(`${expected}/`)) {
        throw new Error(`编辑说明 ${kind}.${id} 的依据必须指向该条目的原帖`);
      }
    }
  }
  return parsed;
}

try {
  await ava.source({
    type: 'github',
    options: {
      repository,
      token,
      since: window.start,
      maxRecords: 100000,
      timeoutMs: 110000,
    },
  });
  // Use the two GitHub tables available on the camp branch.
  const merged = await query('merged-prs', prSchema);
  const issues = await query('open-issues', base);
  const releases = [];
  const releaseInput = z.object({
    draft: z.boolean(),
    tag_name: z.string(),
    name: z.string().nullable(),
    html_url: url,
    prerelease: z.boolean(),
    published_at: z.string().datetime().nullable(),
  });
  for await (const raw of github.items(`/repos/${repository}/releases`)) {
    const release = releaseInput.parse(raw);
    if (!release.draft && release.published_at && inPeriod(release.published_at, window)) {
      releases.push(releaseSchema.parse({ ...release, is_prerelease: release.prerelease }));
    }
  }
  releases.sort((a, b) => a.published_at.localeCompare(b.published_at));
  for (const pr of merged) {
    const detail = z
      .object({ number, body: z.string().nullable(), merged_at: z.string().datetime() })
      .parse(await github.read(`/repos/${repository}/pulls/${pr.number}`));
    if (detail.number !== pr.number || detail.merged_at !== pr.merged_at) {
      throw new Error(`PR #${pr.number} 合并时间与 AVA 结果不一致`);
    }
    pr.body = detail.body;
  }
  const open = new Set(issues.map((issue) => issue.number));
  const comments = new Map();
  if (open.size) {
    // since filters updates, not creations; rankIssues applies the creation-time window again.
    for await (const raw of github.items(`/repos/${repository}/issues/comments`, {
      since: window.start,
      sort: 'created',
      direction: 'asc',
    })) {
      const comment = commentSchema.parse(raw);
      const prefix = `https://api.github.com/repos/${repository}/issues/`;
      if (!comment.issue_url.toLowerCase().startsWith(prefix.toLowerCase())) {
        throw new Error('评论返回了其他仓库的 Issue 地址');
      }
      const issue_number = Number(comment.issue_url.slice(prefix.length));
      if (!Number.isSafeInteger(issue_number)) throw new Error('无效评论 Issue 编号');
      if (open.has(issue_number) && inPeriod(comment.created_at, window)) {
        comments.set(comment.id, { ...comment, issue_number });
      }
    }
  }
  const report = {
    repository,
    window,
    generated_at,
    merged,
    releases,
    excluded_labels,
    hot: rankIssues(issues, [...comments.values()], window, excluded_labels),
    notes: await notes(),
  };
  const evidence = { ...report, open_issues: issues, comments: [...comments.values()] };
  const markdown = render(report);
  const html = renderHTML(report);
  const localDate = (iso) => new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 10);
  const directory = resolve(
    process.env.REPORT_OUTPUT || resolve(home, 'reports'),
    repository.replace('/', '--'),
    localDate(window.start) + '--' + localDate(window.end)
  );
  await mkdir(directory, { recursive: true });
  // A previous verification receipt must not survive a new acquisition of the same week.
  await rm(resolve(directory, 'verification.json'), { force: true });
  // Finish acquisition and rendering before writing output. Replace each file through rename.
  const staging = await mkdtemp(resolve(directory, '.staging-'));
  for (const [name, content] of Object.entries({
    'WEEKLY.md': markdown,
    'index.html': html,
    'evidence.json': JSON.stringify(evidence, null, 2) + '\n',
    'queries.json': JSON.stringify(queries, null, 2) + '\n',
  })) {
    await writeFile(resolve(staging, name), content);
    await rename(resolve(staging, name), resolve(directory, name));
  }
  await rmdir(staging);
  process.stdout.write(
    `周报已生成：${resolve(directory, 'WEEKLY.md')}\n合并 PR：${merged.length}，热点 Issue：${report.hot.length}\n`
  );
} finally {
  await ava.dispose();
}
