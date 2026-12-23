import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { summarizeRounds } from '../evals/visualization/stability.mjs';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
let root: string;
let dirs: string[];

async function round(
  index: number,
  { model = 'example', commit = '2222222', question = 'same', renderer = '1.6.0', pairedStarts = false } = {}
) {
  const dir = await mkdtemp(join(root, 'round-'));
  const save = (path: string, value: unknown) => writeFile(join(dir, path), JSON.stringify(value));
  const cases = [
    { id: 'a', question, data: [{ time: 'Mon', value: 10 }], expected: { chartTypes: ['line'] } },
    { id: 'b', question, data: [], expected: { chartTypes: [null] } },
  ];
  const time = (ms: number) => new Date(index * 10000 + ms).toISOString();
  const inputHash = hash(cases);
  const run = {
    startedAt: time(0),
    model,
    inputHash,
    offline: false,
    benchmark: false,
    concurrency: 2,
    count: 2,
    pairedStarts,
  };
  const complete = { finishedAt: time(5000) };
  const rubricHash = hash(cases.map(({ id, expected }) => [id, expected]));
  const summary = { old: { commit: '1111111', renderer, passed: 0 }, latest: { commit, renderer, passed: 0 } };
  await save('cases.json', cases);
  await save('run.json', run);
  await save('complete.json', complete);

  async function result(id: string, version: 'old' | 'latest', durationMs: number, passed: boolean) {
    const retry = version === 'latest' && index === 1 && id === 'b';
    const error = version === 'latest' && index === 2 && id === 'b' ? 'timeout' : null;
    const calls = [{ model, network: true }];
    const start = version === 'old' ? 0 : index * 7;
    const offset = start + (retry ? 3090 : 0);
    const attempts = [{ startedAt: time(offset), durationMs, error, calls }];
    if (retry) attempts.unshift({ startedAt: time(start), durationMs: 90, error: 'transient', calls });
    const finishedAt = time(offset + durationMs + 5);
    const chart =
      id === 'a' ? { chartType: 'line', config: { data: cases[0].data } } : { chartType: null, config: null };
    const status = error ? 'error' : chart.chartType ? 'html-generated' : 'no-visualization';
    await mkdir(join(dir, version, id), { recursive: true });
    await save(join(version, id, 'result.json'), {
      id,
      version,
      inputHash,
      model,
      status,
      attempts,
      finishedAt,
      ...chart,
    });
    if (passed) summary[version].passed++;
    return {
      startedAt: time(start),
      finishedAt,
      durationMs,
      retries: attempts.length - 1,
      error,
      passed,
      auto: id === 'a' || passed,
      mounted: id === 'a' ? passed : null,
      renderer: id === 'a' ? renderer : null,
      ...chart,
    };
  }

  const rows = [
    {
      ...cases[0],
      old: await result('a', 'old', 10 + index * 20, true),
      latest: await result('a', 'latest', [20, 5, 25][index], index !== 1),
    },
    {
      ...cases[1],
      old: await result('b', 'old', 20 + index * 20, false),
      latest: await result('b', 'latest', [30, 10, 90][index], index !== 2),
    },
  ];
  await save('snapshot.json', { ...run, ...complete, summary, rubricHash, rows });
  return dir;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ava-stability-'));
  dirs = await Promise.all([0, 1, 2].map((i) => round(i)));
});
afterAll(async () => rm(root, { recursive: true }));

describe('paired visualization stability', () => {
  it('pools observations with nearest ranks, including failures and retry waits, and pairs common passes by round', async () => {
    const output = join(root, 'report.json');
    execFileSync(process.execPath, ['evals/visualization/stability.mjs', output, ...dirs]);
    const { summary, rounds, cases } = JSON.parse(await readFile(output, 'utf8'));
    expect(summary.startSkew).toEqual({ p50Ms: 7, p95Ms: 14 });
    expect(rounds[1].startSkew).toEqual({ p50Ms: 7, p95Ms: 7 });
    expect(summary.old).toMatchObject({ count: 6, passed: 3, passRate: 0.5, p50Ms: 30, p95Ms: 60 });
    expect(summary.latest).toMatchObject({
      count: 6,
      passed: 4,
      passRate: 4 / 6,
      p50Ms: 25,
      p95Ms: 3100,
      retries: 1,
      errors: 1,
    });
    expect(summary.common).toEqual({ count: 2, old: { p50Ms: 10, p95Ms: 50 }, latest: { p50Ms: 20, p95Ms: 25 } });
    expect(summary).toMatchObject({ gains: 2, losses: 1 });
    expect(rounds[1]).toMatchObject({ gains: 1, losses: 1, common: { count: 0, old: { p50Ms: null, p95Ms: null } } });
    expect(rounds[2].latest).toMatchObject({ errors: 1, p95Ms: 90 });
    expect(cases[0]).toMatchObject({
      id: 'a',
      old: { stability: 'always' },
      latest: { results: [true, false, true], stability: 'mixed', passed: 2 },
      gains: 0,
      losses: 1,
      delta: -1,
    });
    expect(cases[1]).toMatchObject({ id: 'b', old: { stability: 'never' }, gains: 2, losses: 0, delta: 2 });
  });

  it('rejects duplicate rounds and incompatible models, versions or inputs', async () => {
    await expect(summarizeRounds([dirs[0], dirs[0]])).rejects.toThrow('Duplicate round');
    await expect(summarizeRounds([dirs[0], await round(1, { renderer: '2.0.0' })])).rejects.toThrow('Mixed renderer');
    for (const override of [
      { model: 'different' },
      { commit: '3333333' },
      { question: 'different' },
      { pairedStarts: true },
    ]) {
      await expect(summarizeRounds([dirs[0], await round(1, override)])).rejects.toThrow('Round settings differ');
    }
  });

  it('rejects missing questions and changed scoring criteria', async () => {
    const dir = await round(1);
    const path = join(dir, 'snapshot.json');
    const snapshot = JSON.parse(await readFile(path, 'utf8'));
    snapshot.rows[0].expected.chartTypes.push('bar');
    await writeFile(path, JSON.stringify(snapshot));
    await expect(summarizeRounds([dirs[0], dir])).rejects.toThrow('Mismatched rubric');
    snapshot.rows.pop();
    snapshot.rubricHash = hash(snapshot.rows.map((row: { id: string; expected: unknown }) => [row.id, row.expected]));
    await writeFile(path, JSON.stringify(snapshot));
    await expect(summarizeRounds([dirs[0], dir])).rejects.toThrow('Incomplete round');
  });

  it('rejects a swapped result, wrong response model or stale snapshot even with matching run metadata', async () => {
    const dir = await round(1);
    const path = join(dir, 'latest', 'a', 'result.json');
    const record = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...record, version: 'old' }));
    await expect(summarizeRounds([dirs[0], dir])).rejects.toThrow('Mismatched result');
    record.attempts[0].calls[0].model = 'other';
    await writeFile(path, JSON.stringify(record));
    await expect(summarizeRounds([dirs[0], dir])).rejects.toThrow('Mismatched response model');
    record.attempts[0].durationMs++;
    await writeFile(path, JSON.stringify(record));
    await expect(summarizeRounds([dirs[0], dir])).rejects.toThrow('Stale snapshot');
    await rm(path);
    await expect(summarizeRounds([dirs[0], dir])).rejects.toThrow('ENOENT');
  });
});
