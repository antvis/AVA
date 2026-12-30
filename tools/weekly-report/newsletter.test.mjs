import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyActivity, renderHTML } from './newsletter.mjs';

const report = {
  repository: 'example/library',
  window: { start: '2026-11-29T16:00:00.000Z', end: '2026-12-06T16:00:00.000Z' },
  generated_at: '2026-12-07T01:23:00Z', merged: [], hot: [], releases: [], notes: {},
};

test('daily stacks use Beijing boundaries and preserve category totals', () => {
  const rows = dailyActivity({ ...report, merged: [
    { title: 'feat: streaming', labels: [], merged_at: '2026-11-29T16:00:00Z' },
    { title: 'fix: null values', labels: [], merged_at: '2026-11-30T15:59:59Z' },
    { title: 'docs: examples', labels: [], merged_at: '2026-11-30T16:00:00Z' },
    { title: 'feat: next period', labels: [], merged_at: report.window.end },
  ] });
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[0], { date: '2026-11-30', total: 2, feat: 1, fix: 1, other: 0 });
  assert.deepEqual(rows[1], { date: '2026-12-01', total: 1, feat: 0, fix: 0, other: 1 });
  assert.equal(rows.reduce((sum, row) => sum + row.total, 0), 3);
});

test('empty newsletter has honest empty states and valid zero-height bars', () => {
  const html = renderHTML(report);
  assert.match(html, /安静的一周/);
  assert.match(html, /本周暂无发布/);
  assert.match(html, /本周暂无新增讨论/);
  assert.equal((html.match(/class="bar" style="height:0%"/g) || []).length, 7);
  assert.doesNotMatch(html, /NaN|Infinity/);
});

test('newsletter escapes repository prose and blocks unsafe links', () => {
  const html = renderHTML({ ...report, notes: { edition: { headline: '<img src=x onerror=alert(1)>', intro: '</script><script>alert(1)</script>' } },
    merged: [{ number: 1, title: 'feat: <svg onload=alert(1)>', labels: [],
      body: '"</script><script>alert(1)</script>', author: '<b>author</b>',
      html_url: 'javascript:alert(1)', merged_at: '2026-12-01T00:00:00Z' }] });
  assert.doesNotMatch(html, /href="javascript:|<img src=x|<svg onload|<script>alert\(1\)/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal((html.match(/<script>/g) || []).length, 1, 'only the static filter script executes');
});
