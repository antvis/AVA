import test from 'node:test';
import { equal, deepStrictEqual, ok, throws } from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

test('独立派题，盲评时不泄露来源，保留失败，严重错误优先，复核评分材料', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ava-blind-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'round');
  const run = (stage, ...args) =>
    execFileSync(process.execPath, [fileURLToPath(new URL('compare.mjs', import.meta.url)), stage, dir, ...args], {
      stdio: 'pipe',
    });
  const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const write = (f, data) => writeFileSync(join(dir, f), JSON.stringify(data));
  run('prepare');
  throws(() => run('prepare'));
  const schedule = read('schedule.json');
  equal(schedule.length, 64);
  const usage = read('usage.json');
  for (const { run: id, task, arm, next } of schedule) {
    const path = 'workers/' + id + '/';
    deepStrictEqual(readdirSync(join(dir, path)).sort(), ['data.csv', 'question.md']);
    if (task === 'revision' && ['full', 'previous', 'bare'].includes(arm)) {
      ok(next);
      usage[id] = { ...usage[id], status: 'done', calls: 1 };
      writeFileSync(join(dir, path, 'answer.md'), '初稿');
      writeFileSync(join(dir, path, 'followup.md'), '修订');
    } else usage[id] = { ...usage[id], status: 'unavailable', note: 'test' };
  }
  throws(() => run('blind'), /Pending/);
  write('usage.json', usage);
  run('blind');
  const judge = read('judge.json');
  const key = read('key.json');
  for (const [id, grade] of Object.entries(judge.revision.ratings)) {
    ok(!JSON.stringify(judge).includes(key[id].run));
    deepStrictEqual(judge.revision.answers[id], { answer: '初稿', followup: '修订' });
    grade.criteria.fill(true);
    grade.critical = key[id].arm === 'bare';
    grade.rank = grade.critical ? 1 : 2;
    grade.reason = 'test';
  }
  throws(() => run('reveal'), /Incomplete criteria/);
  const first = Object.keys(judge.revision.answers)[0];
  judge.revision.answers[first].answer = '修改';
  write('judge.json', judge);
  throws(() => run('reveal'), /Answer changed/);
  judge.revision.answers[first].answer = '初稿';
  write('judge.json', judge);
  run('reveal');
  const { results, paired } = read('results.json');
  equal(results.filter((r) => r.status === 'unavailable').length, 61);
  equal(paired.length, 2);
  equal(paired.find((p) => p.against === 'bare').full, 'win');
  equal(paired.find((p) => p.against === 'previous').full, 'tie');
});

const command = (stage, ...args) =>
  execFileSync(process.execPath, [fileURLToPath(new URL('compare.mjs', import.meta.url)), stage, ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'ava-repeats-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const readJSON = (file) => JSON.parse(readFileSync(file, 'utf8'));
const saveJSON = (file, v) => writeFileSync(file, JSON.stringify(v));

test('外部 JSON 题库只派发题目与数据，模型、追问和评分依据各自隔离', (t) => {
  const root = sandbox(t),
    dir = join(root, 'round');
  const bank = fileURLToPath(new URL('stress.json', import.meta.url));
  command('prepare', dir, 'refunds,dispatch,training', 'full', '--cases', bank, '--model', 'private-model');
  const schedule = readJSON(join(dir, 'schedule.json'));
  equal(schedule.length, 3);
  const usage = readJSON(join(dir, 'usage.json'));
  const rubric = readJSON(join(dir, 'rubric.json'));
  deepStrictEqual(rubric, readJSON(bank));
  for (const { run, task, next, model } of schedule) {
    const w = join(dir, 'workers', run);
    deepStrictEqual(readdirSync(w).sort(), ['data.csv', 'question.md']);
    equal(readFileSync(join(w, 'question.md'), 'utf8').trim(), rubric[task].question);
    equal(model, 'private-model');
    usage[run].status = 'done';
    writeFileSync(join(w, 'answer.md'), '答复');
    if (next) writeFileSync(join(w, 'followup.md'), '追问答复');
  }
  saveJSON(join(dir, 'usage.json'), usage);
  const changed = structuredClone(rubric);
  changed.refunds.checks[0] = '替换条件';
  saveJSON(join(dir, 'rubric.json'), changed);
  throws(() => command('blind', dir), /Case changed/);
  saveJSON(join(dir, 'rubric.json'), rubric);
  command('blind', dir);
  const judge = readJSON(join(dir, 'judge.json'));
  ok(!JSON.stringify(judge).includes('private-model'));
  for (const { run, fingerprint } of schedule) {
    ok(!JSON.stringify(judge).includes(run));
    ok(!JSON.stringify(judge).includes(fingerprint));
  }
  const broken = join(root, 'invalid.json');
  saveJSON(broken, { bad: { ...rubric.dispatch, ratings: {} } });
  throws(() => command('prepare', join(root, 'bad'), '--cases', broken), /Invalid case/);
  saveJSON(broken, JSON.parse('{"__proto__":{}}'));
  throws(() => command('prepare', join(root, 'bad'), '--cases', broken), /Invalid task ID/);
});

test('跨轮按模型、题目版本和组别追踪严重错误、修复与复发，成本保留未知和零', (t) => {
  const root = sandbox(t),
    file = join(root, 'cases.json');
  function round(i, model, question, status, criteria, critical, calls) {
    const dir = join(root, 'r' + i);
    saveJSON(file, { audit: { csv: 'x\n1\n', question, checks: ['准确', '简短'] } });
    command('prepare', dir, 'audit', 'bare,full', '--cases', file, '--model', model);
    const usage = readJSON(join(dir, 'usage.json'));
    for (const { run, arm } of readJSON(join(dir, 'schedule.json'))) {
      Object.assign(usage[run], arm === 'bare' ? { status: 'done' } : { status, note: 'test', calls });
      if (usage[run].status === 'done') writeFileSync(join(dir, 'workers', run, 'answer.md'), '答复');
    }
    saveJSON(join(dir, 'usage.json'), usage);
    command('blind', dir);
    const judge = readJSON(join(dir, 'judge.json'));
    const key = readJSON(join(dir, 'key.json'));
    for (const [id, grade] of Object.entries(judge.audit.ratings)) {
      Object.assign(grade, {
        criteria: criteria ?? [true, true],
        critical: key[id].arm === 'full' && critical,
        rank: 1,
        reason: 'test',
      });
    }
    saveJSON(join(dir, 'judge.json'), judge);
    command('reveal', dir);
    return dir;
  }
  const dirs = [
    round(1, 'm1', '问题', 'done', [false, true], true, null),
    round(2, 'm1', '问题', 'done', [true, true], false, 0),
    round(3, 'm1', '问题', 'done', [false, true], true, 4),
    round(4, 'm1', '问题', 'failed', null, null, null),
    round(5, 'm1', '改动', 'unavailable', null, null, null),
    round(6, 'm2', '问题', 'done', [true, true], false, 2),
  ];
  const summary = JSON.parse(command('summary', ...dirs));
  equal(summary.length, 4);
  const full = summary.find((s) => s.model === 'm1' && s.arm === 'full');
  const bare = summary.find((s) => s.model === 'm1' && s.arm === 'bare');
  deepStrictEqual(bare.fullVsArm, { win: 0, tie: 1, loss: 2 });
  equal(full.tasks.length, 2);
  deepStrictEqual(full.checks, { passed: 4, total: 6 });
  deepStrictEqual(
    [full.scheduled, full.done, full.failed, full.unavailable, full.critical, full.passedAll],
    [5, 3, 1, 1, 2, 1]
  );
  deepStrictEqual(full.cost.calls, { measured: 2, missing: 1, median: 2, min: 0, max: 4 });
  deepStrictEqual(full.cost.tokens, { measured: 0, missing: 3, median: null, min: null, max: null });
  const attempts = full.tasks[0].attempts;
  deepStrictEqual(attempts[1].fixed, [1]);
  equal(attempts[1].criticalChange, 'cleared');
  deepStrictEqual(attempts[2].regressed, [1]);
  equal(attempts[2].criticalChange, 'introduced');
  deepStrictEqual(attempts[3], { round: 4, status: 'failed' });
  throws(() => command('summary', dirs[0], dirs[0]), /Duplicate run/);
});

test('私有题目、候选组与模型轮次独立于默认评测，顺序不影响对照方向', (t) => {
  const root = sandbox(t);
  const file = join(root, 'private.json');
  const task = '样本 甲/v3.1';
  const spec = { csv: 'x,y\n7,41', question: '先按 x 聚合。\n', next: '再按 y。\n', checks: ['独立核对\n'] };
  const trial = (index, model, arms, pass) => {
    const dir = join(root, String(index));
    saveJSON(file, { [task]: spec });
    command('prepare', dir, task, arms, '--cases', file, '--model', model, '--focus', '候选.乙');
    const usage = readJSON(join(dir, 'usage.json'));
    for (const { run } of readJSON(join(dir, 'schedule.json'))) {
      const folder = join(dir, 'workers', run);
      deepStrictEqual(readdirSync(folder).sort(), ['data.csv', 'question.md']);
      equal(readFileSync(join(folder, 'question.md'), 'utf8'), spec.question);
      usage[run].status = 'done';
      writeFileSync(join(folder, 'answer.md'), '答');
      writeFileSync(join(folder, 'followup.md'), '续');
    }
    saveJSON(join(dir, 'usage.json'), usage);
    command('blind', dir);
    const judge = readJSON(join(dir, 'judge.json')),
      key = readJSON(join(dir, 'key.json'));
    ok(!JSON.stringify(judge).includes('候选.乙'));
    for (const [code, grade] of Object.entries(judge[task].ratings)) {
      const focus = key[code].arm === '候选.乙';
      Object.assign(grade, {
        criteria: [!focus || pass],
        critical: focus && !pass,
        rank: focus ? 1 : 2,
        reason: '测试',
      });
    }
    saveJSON(join(dir, 'judge.json'), judge);
    command('reveal', dir);
    return dir;
  };
  const dirs = [
    trial(1, 'M1', '候选.乙,候选.甲', false),
    trial(2, 'M2', '候选.乙,候选.甲', false),
    trial(3, 'M1', '候选.甲,候选.乙', true),
  ];
  const summary = JSON.parse(command('summary', ...dirs));
  const one = summary.filter((s) => s.model === 'M1');
  equal(one.length, 2);
  deepStrictEqual(one.find((s) => s.arm === '候选.乙').tasks[0].attempts[1].fixed, [1]);
  const comparison = one.find((s) => s.arm === '候选.甲');
  equal(comparison.focus, '候选.乙');
  deepStrictEqual(comparison.focusVsArm, { win: 1, tie: 0, loss: 1 });
  ok(!Object.hasOwn(comparison, 'fullVsArm'));
  throws(() => command('prepare', join(root, 'invalid'), task, 'a,a', '--cases', file), /duplicate/);
  throws(() => command('prepare', join(root, 'invalid'), task, 'a,b', '--cases', file, '--focus', 'c'), /focus/);
});
