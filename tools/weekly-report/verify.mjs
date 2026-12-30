import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inPeriod, rankIssues, mergedSearchQuery } from './report.mjs';

const [file, option] = process.argv.slice(2);
if (!file || (option && option !== '--live')) throw new Error('Usage: node tools/weekly-report/verify.mjs evidence.json [--live]');
const evidence = JSON.parse(await readFile(file, 'utf8'));
const numbers = evidence.merged.map((pr) => pr.number).sort((a, b) => a - b);
assert.equal(new Set(numbers).size, numbers.length, 'PR 编号不能重复');
assert.ok(evidence.merged.every((pr) => inPeriod(pr.merged_at, evidence.window)), '合并事件必须在周期内');
assert.ok(evidence.releases.every((release) => inPeriod(release.published_at, evidence.window)), '发布事件必须在周期内');
assert.deepEqual(rankIssues(evidence.open_issues, evidence.comments, evidence.window, evidence.excluded_labels), evidence.hot);
const result = { repository: evidence.repository, window: evidence.window,
  checked_at: new Date().toISOString(), merged_count: numbers.length, merged_pr_numbers: numbers,
  recomputed_hot_issues: evidence.hot.map((issue) => issue.number), offline_checks: 'passed' };
if (option === '--live') {
  const { GitHubClient } = await import('./github.mjs');
  const { z } = await import('zod');
  const query = mergedSearchQuery(evidence.repository, evidence.window);
  const client = new GitHubClient(process.env.GH_TOKEN || process.env.GITHUB_TOKEN || undefined, 110000);
  const response = z.object({ total_count: z.number().int(), incomplete_results: z.boolean(),
    items: z.array(z.object({ number: z.number().int() })) }).parse(
    await client.read(`/search/issues?q=${encodeURIComponent(query)}&per_page=100`));
  assert.equal(response.incomplete_results, false, 'GitHub 搜索结果不完整');
  assert.equal(response.total_count, numbers.length, 'GitHub 与报告合并数量不一致');
  if (numbers.length > 100) throw new Error('独立搜索验证仅支持至多 100 个 PR；请按天拆分核对');
  assert.deepEqual(response.items.map((pr) => pr.number).sort((a, b) => a - b), numbers, 'GitHub 与报告编号不一致');
  result.github_search = { query, total_count: response.total_count, check: 'passed' };
}
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
