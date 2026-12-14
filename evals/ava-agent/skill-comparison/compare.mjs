import { ok, deepStrictEqual } from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cases } from './cases.mjs';

const arms = ['bare', 'cli', 'playbooks', 'methods', 'previous', 'full', 'xiaohu', 'claude-data'];
const [stage, dir, taskList, armList] = process.argv.slice(2);
ok(dir && ['prepare', 'blind', 'reveal'].includes(stage), 'node compare.mjs prepare|blind|reveal DIR [tasks] [arms]');
const read = (path) => readFileSync(join(dir, path), 'utf8').trim();
const json = (path) => JSON.parse(read(path));
const save = (path, value) =>
  writeFileSync(join(dir, path), (typeof value === 'string' ? value : JSON.stringify(value, null, 2)) + '\n', {
    flag: 'wx',
  });
const id = () => randomBytes(8).toString('hex');
function select(list, options) {
  const selected = list ? list.split(',') : options;
  ok(
    new Set(selected).size === selected.length && selected.every((k) => options.includes(k)),
    'Unknown or duplicate selection'
  );
  return selected;
}

if (stage === 'prepare') {
  const tasks = select(taskList, Object.keys(cases));
  const groups = select(armList, arms);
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
      const row = { run, task, arm, next: cases[task].next };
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
  for (const { run, task, arm, next } of json('schedule.json')) {
    const cost = usage[run];
    ok(['done', 'failed', 'unavailable'].includes(cost.status), 'Pending: ' + run);
    for (const stat of [cost.seconds, cost.calls, cost.tokens])
      ok(stat === null || (Number.isFinite(stat) && stat >= 0));
    const code = id();
    key[code] = { ...cost, run, task, arm };
    if (cost.status !== 'done') {
      ok(cost.note.trim(), 'Explain failed or unavailable runs.');
      continue;
    }
    const spec = rubric[task];
    ok(
      read('workers/' + run + '/data.csv') === spec.csv &&
        read('workers/' + run + '/question.md') === spec.question &&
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
  for (const row of results.filter((r) => r.arm !== 'full' && r.status === 'done')) {
    const full = results.find((r) => r.task === row.task && r.arm === 'full' && r.status === 'done');
    if (!full) continue;
    const diff = full.critical === row.critical ? full.rank - row.rank : Number(full.critical) - Number(row.critical);
    paired.push({ task: row.task, against: row.arm, full: diff === 0 ? 'tie' : diff < 0 ? 'win' : 'loss' });
  }
  save('results.json', { results, paired });
}
