import test from 'node:test';
import assert from 'node:assert/strict';
import { period, classify, rankIssues, render, text, mergedSearchQuery } from './report.mjs';

const window = { start: '2026-11-29T16:00:00.000Z', end: '2026-12-06T16:00:00.000Z' };

test('GitHub verification query uses one inclusive range at second precision', () => {
  assert.equal(mergedSearchQuery('antvis/AVA', window),
    'repo:antvis/AVA is:pr is:merged merged:2026-11-29T16:00:00Z..2026-12-06T15:59:59Z');
});

test('default window is the last complete Beijing calendar week, including Sunday runs', () => {
  assert.deepEqual(period({}, new Date('2026-12-07T01:23:00Z')), window);
  assert.deepEqual(period({}, new Date('2026-12-13T12:00:00Z')), window);
  assert.deepEqual(period({ START_DATE: '2026-11-30', END_DATE: '2026-12-07' }, new Date('2026-12-13')), window);
  for (const env of [{ START_DATE: '2026-11-30' },
    { START_DATE: '2026-02-30', END_DATE: '2026-03-09' },
    { START_DATE: '2026-12-01', END_DATE: '2026-12-07' },
    { START_DATE: '2099-01-01', END_DATE: '2099-01-08' }]) {
    assert.throws(() => period(env));
  }
});

test('classification keeps ambiguous and unlabelled PRs visible', () => {
  assert.equal(classify({ title: 'feat(api)!: add query', labels: ['bug'] }), 'feat');
  assert.equal(classify({ title: 'repair query', labels: ['bug'] }), 'fix');
  assert.equal(classify({ title: 'change', labels: ['bug', 'feature'] }), 'other');
  assert.equal(classify({ title: 'docs: update', labels: [] }), 'other');
});

test('hot issues use weekly creations, omit bots and count distinct people', () => {
  const comment = (id, issue_number, created_at, login = 'alice', type = 'User') =>
    ({ id, issue_number, created_at, user: { login, type } });
  const hot = rankIssues([{ number: 1 }, { number: 2 }, { number: 3 }], [
    comment(1, 1, window.start), comment(2, 1, '2026-12-01T00:00:00Z'),
    comment(3, 2, '2026-12-01T00:00:00Z'), comment(4, 2, '2026-12-02T00:00:00Z', 'bob'),
    comment(5, 3, window.end), comment(6, 3, '2026-11-28T00:00:00Z'),
    comment(7, 3, '2026-12-01T00:00:00Z', 'bot', 'Bot'),
  ], window);
  assert.deepEqual(hot.map((issue) => [issue.number, issue.weekly_comments, issue.participants]), [[2, 2, 2], [1, 2, 1]]);
});

test('empty reports retain scope, zero counts, all seven days and verification link', () => {
  const markdown = render({ repository: 'antvis/AVA', window, generated_at: '2026-12-13T00:00:00Z',
    merged: [], releases: [], hot: [], notes: {} });
  assert.match(markdown, /本周合并 0 个 PR/);
  assert.match(markdown, /本周无发布记录/);
  assert.match(markdown, /2026-11-30/);
  assert.match(markdown, /2026-12-06  · 0/);
  assert.match(markdown, /https:\/\/github.com\/pulls\?q=/);
  assert.equal((markdown.match(/· 0/g) || []).length, 7);
});

test('repository text cannot inject Markdown links, HTML, or table cells', () => {
  assert.equal(text('<script>bad</script> [x](https://bad.test) | test\nnext'),
    'bad \\[x\\]\\(https://bad\\.test\\) \\| test next');
});

test('activity labels can be excluded without removing all product proposals', () => {
  const issues = [{ number: 1, labels: ['征集中'] }, { number: 2, labels: ['feat'] }];
  const comments = [1, 2].map((issue_number) => ({ issue_number, created_at: window.start,
    user: { login: 'alice', type: 'User' } }));
  assert.deepEqual(rankIssues(issues, comments, window, ['征集中']).map((issue) => issue.number), [2]);
  assert.equal(rankIssues(issues, comments, window).length, 2);
});
