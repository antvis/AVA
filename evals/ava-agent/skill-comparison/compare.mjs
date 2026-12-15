import { ok, deepStrictEqual } from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { digest, summarize } from './summary.mjs';
import { cases as defaults } from './cases.mjs';

const arms = ['bare', 'cli', 'playbooks', 'methods', 'previous', 'full', 'xiaohu', 'claude-data'];
const { values, positionals } = parseArgs({
  options: { cases: { type: 'string' }, model: { type: 'string' }, focus: { type: 'string' } },
  allowPositionals: true,
});
const [stage, dir, taskList, armList] = positionals;
ok(
  dir && ['prepare', 'blind', 'reveal', 'summary'].includes(stage),
  'node compare.mjs prepare|blind|reveal DIR [tasks] [arms] [--cases FILE] [--model NAME] [--focus ARM] or summary DIR [DIR ...]'
);
ok(
  stage === 'prepare'
    ? positionals.length <= 4
    : (stage === 'summary' || positionals.length === 2) && !Object.keys(values).length,
  'Unexpected arguments'
);
const read = (path) => readFileSync(join(dir, path), 'utf8').trim();
const json = (path) => JSON.parse(read(path));
const line = (text) => (text.endsWith('\n') ? text : text + '\n');
const save = (path, value) =>
  writeFileSync(join(dir, path), line(typeof value === 'string' ? value : JSON.stringify(value, null, 2)), {
    flag: 'wx',
  });
const id = () => randomBytes(8).toString('hex');
const nonblank = (v) => typeof v === 'string' && v.trim().length > 0;
const validText = (v) => nonblank(v) && v.trim() === v;
// Identifiers are metadata. Only random run IDs are used to construct paths.
const validID = (v) => validText(v) && !/[,\r\n]/u.test(v);
function validateCases(cases) {
  ok(cases && typeof cases === 'object' && !Array.isArray(cases) && Object.keys(cases).length, 'Empty case bank');
  for (const [task, spec] of Object.entries(cases)) {
    ok(validID(task) && !Object.hasOwn(Object.prototype, task), 'Invalid task ID');
    ok(
      spec &&
        Object.keys(spec).every((k) => ['csv', 'question', 'checks', 'next', 'goal'].includes(k)) &&
        nonblank(spec.csv) &&
        nonblank(spec.question) &&
        (spec.next === undefined || nonblank(spec.next)) &&
        Array.isArray(spec.checks) &&
        spec.checks.length &&
        spec.checks.every(nonblank),
      'Invalid case: ' + task
    );
  }
}
function select(list, defaults, valid = validID) {
  const selected = list ? list.split(',') : defaults;
  ok(new Set(selected).size === selected.length && selected.every(valid), 'Unknown or duplicate selection');
  return selected;
}

if (stage === 'summary') {
  process.stdout.write(JSON.stringify(summarize(positionals.slice(1)), null, 2) + '\n');
} else if (stage === 'prepare') {
  const cases = values.cases === undefined ? defaults : JSON.parse(readFileSync(values.cases, 'utf8'));
  validateCases(cases);
  ok(values.model === undefined || validText(values.model), 'Invalid model');
  const tasks = select(taskList, Object.keys(cases), (k) => Object.hasOwn(cases, k));
  const groups = select(armList, arms);
  ok(values.focus === undefined || groups.includes(values.focus), 'Select a participating focus arm.');
  mkdirSync(dir, { mode: 0o700 });
  const schedule = [];
  const usage = {};
  const rubric = {};
  for (const task of tasks) {
    rubric[task] = cases[task];
    for (const arm of groups) {
      const run = id();
      const prefix = 'workers/' + run;
      mkdirSync(join(dir, prefix), { recursive: true });
      save(prefix + '/data.csv', cases[task].csv);
      save(prefix + '/question.md', cases[task].question);
      const row = {
        run,
        task,
        arm,
        next: cases[task].next,
        fingerprint: digest(cases[task]),
        model: values.model ?? null,
        focus: values.focus,
      };
      schedule.splice(randomInt(schedule.length + 1), 0, row);
      usage[run] = { status: 'pending', seconds: null, calls: null, tokens: null, note: '' };
    }
  }
  save('schedule.json', schedule);
  save('usage.json', usage);
  save('rubric.json', rubric);
} else if (stage === 'blind') {
  const usage = json('usage.json');
  const rubric = json('rubric.json');
  const key = {};
  const groups = {};
  for (const { run, task, arm, next, model, focus, fingerprint } of json('schedule.json')) {
    const spec = rubric[task];
    ok(fingerprint === undefined || fingerprint === digest(spec), 'Case changed: ' + task);
    const cost = usage[run];
    ok(['done', 'failed', 'unavailable'].includes(cost.status), 'Pending: ' + run);
    for (const stat of [cost.seconds, cost.calls, cost.tokens])
      ok(stat === null || (Number.isFinite(stat) && stat >= 0));
    const code = id();
    key[code] = { ...cost, run, task, arm, focus, model: model ?? null, fingerprint: digest(spec) };
    if (cost.status !== 'done') {
      ok(cost.note.trim(), 'Explain failed or unavailable runs.');
      continue;
    }
    ok(
      readFileSync(join(dir, 'workers', run, 'data.csv'), 'utf8') === line(spec.csv) &&
        readFileSync(join(dir, 'workers', run, 'question.md'), 'utf8') === line(spec.question) &&
        spec.next === next,
      'Input changed: ' + run
    );
    const group = (groups[task] ??= { ...spec, answers: {}, ratings: {} });
    const answer = read('workers/' + run + '/answer.md');
    const followup = next && read('workers/' + run + '/followup.md');
    ok(answer && (!next || followup), 'Empty response: ' + run);
    group.answers[code] = { answer, followup };
  }
  for (const group of Object.values(groups)) {
    // 随机编号决定评审顺序，避免泄漏执行顺序。
    group.answers = Object.fromEntries(Object.entries(group.answers).sort(([a], [b]) => a.localeCompare(b)));
    for (const code of Object.keys(group.answers)) {
      group.ratings[code] = { criteria: group.checks.map(() => null), critical: null, rank: null, reason: '' };
    }
  }
  save('key.json', key);
  save('judge.json', groups);
} else {
  const judged = json('judge.json');
  const key = json('key.json');
  const rubric = json('rubric.json');
  const results = [];
  const paired = [];
  for (const [code, row] of Object.entries(key)) {
    ok(!row.fingerprint || row.fingerprint === digest(rubric[row.task]), 'Case changed: ' + row.task);
    if (row.status !== 'done') {
      results.push(row);
      continue;
    }
    const group = judged[row.task];
    const { answers, ratings, ...reference } = group;
    deepStrictEqual(reference, rubric[row.task], 'Reference changed: ' + code);
    ok(answers[code].answer === read('workers/' + row.run + '/answer.md'), 'Answer changed: ' + code);
    if (reference.next)
      ok(answers[code].followup === read('workers/' + row.run + '/followup.md'), 'Followup changed: ' + code);
    const grade = ratings[code];
    ok(
      Array.isArray(grade.criteria) &&
        grade.criteria.length === group.checks.length &&
        grade.criteria.every((x) => typeof x === 'boolean'),
      'Incomplete criteria: ' + code
    );
    ok(
      typeof grade.critical === 'boolean' && Number.isInteger(grade.rank) && grade.rank > 0 && grade.reason.trim(),
      'Incomplete grade: ' + code
    );
    results.push({ ...grade, ...row, code });
  }
  const focus = results[0].focus ?? 'full';
  ok(
    results.every((r) => (r.focus ?? 'full') === focus),
    'Inconsistent focus arm.'
  );
  for (const row of results.filter((r) => r.arm !== focus && r.status === 'done')) {
    const leader = results.find(
      (r) => r.task === row.task && r.model === row.model && r.arm === focus && r.status === 'done'
    );
    if (!leader) continue;
    const diff =
      leader.critical === row.critical ? leader.rank - row.rank : Number(leader.critical) - Number(row.critical);
    const outcome = diff === 0 ? 'tie' : diff < 0 ? 'win' : 'loss';
    paired.push({ task: row.task, against: row.arm, ...(focus === 'full' ? { full: outcome } : { focus, outcome }) });
  }
  save('results.json', { results, paired });
}
