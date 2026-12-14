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
