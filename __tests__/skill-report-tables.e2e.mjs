import assert from 'node:assert/strict';
import test from 'node:test';

import { inspectHTML } from '../skills/ava/scripts/report/preflight.mjs';

const standard = `<table><thead><tr><th scope="col">项目</th><th scope="col">结果</th></tr></thead>
  <tbody><tr><td>收入</td><td><mark>100</mark></td></tr></tbody></table>`;

test('count the row label in a matrix and flag a missing corner cell once', () => {
  const matrix = `<table><caption>相关系数</caption>
    <thead><tr><th scope="col"><abbr title="A">甲</abbr></th><th scope="col">乙</th></tr></thead>
    <tbody><tr><th scope="row"><span>甲</span></th><td>1</td><td>0.8</td></tr>
    <tr><th scope="row">乙</th><td>0.8</td><td>1</td></tr></tbody></table>`;
  const issues = inspectHTML(standard + matrix).issues;
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'table-columns');
  assert.equal(issues[0].severity, 'error');
  assert.match(issues[0].message, /第 2 张表第 2 行.*3 列.*表头.*2 列.*首列/);
  assert.deepEqual(inspectHTML(matrix.replace('<tr>', '<tr><th></th>')).issues, []);
});

test('handle implicit end tags, uppercase markup and quoted attributes', () => {
  const body = `<TABLE><TR><TH>指标<TH>值<TR><TH scope=row>A<TD title="x > 2 <td>">3<TR><TD>B</TABLE>`;
  const [issue] = inspectHTML(body).issues;
  assert.equal(issue.code, 'table-columns');
  assert.match(issue.message, /第 1 张表第 3 行.*1 列.*2 列/);
});

test('prioritize column errors and resume after a skipped table', () => {
  const nested = '<table><tr><td><table></table></td></tr></table>';
  const body = '<table><thead><tr><td>分母<td>占比<td>分子<tbody><tr><td>2<td>1%<td>1<tr><td>2<td>50%</table>';
  const issues = inspectHTML(nested + body + standard).issues;
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, 'table-columns');
  assert.match(issues[0].message, /第 3 张表第 3 行.*2 列.*3 列/);
});

test('skip nested tables, spans, multiple header rows, footnotes and tables without column headings', () => {
  const tables = [
    standard,
    '<table><tr><th>A</th><th>B</th></tr><tr><td colspan="2">无数据</td></tr></table>',
    '<table><tr><th>A<th>B<tr><td rowspan=2>A<td>1<tr><td>2</table>',
    '<table><tr><th>A<th>B<tr><td><table><tr><th>X<tr><td>1<td>2</table></table>',
    '<table><thead><tr><th>总量<tr><th>A<th>B<tbody><tr><td>1<td>2</table>',
    '<table><tr><th>A<th>B<tfoot><tr><td>说明</table>',
    '<table><tr><td>A<td>B<tr><td>C</table>',
    '<table><tr><th scope=row>A<tr><th scope=row>B<td>2</table>',
  ];
  for (const table of tables) assert.deepEqual(inspectHTML(table).issues, [], table);
});

test('column labels alone do not establish a ratio calculation', () => {
  const html = '<table><tr><th>分母<th>百分比<th>分子<tr><td>20<td>24.9%<td>5</table>';
  assert.deepEqual(inspectHTML(html).issues, []);
});
