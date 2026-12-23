/** Aggregate independently scored paired rounds. Keep the verdicts from report.mjs unchanged. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const versions = ['old', 'latest'];
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const byVersion = (fn) => Object.fromEntries(versions.map((version) => [version, fn(version)]));

function observation(snapshot, row, version, record) {
  const { attempts } = record;
  const score = row[version];
  const name = version + '/' + row.id;
  assert.deepEqual(
    [record.id, record.version, record.model, record.inputHash],
    [row.id, version, snapshot.model, snapshot.inputHash],
    'Mismatched result ' + name
  );
  assert(attempts.length > 0 && attempts.length === score.retries + 1, 'Incomplete attempts ' + name);
  const first = attempts[0];
  const last = attempts.at(-1);
  assert.deepEqual(
    [first.startedAt, record.finishedAt, last.durationMs, last.error ?? null, record.chartType, record.config],
    [score.startedAt, score.finishedAt, score.durationMs, score.error, score.chartType, score.config],
    'Stale snapshot ' + name
  );
  assert(typeof score.auto === 'boolean' && (!score.error || !score.auto), 'Invalid evaluation ' + name);
  assert.equal(score.passed, score.auto && score.mounted !== false, 'Invalid verdict ' + name);
  assert.equal(record.status, score.error ? 'error' : score.mounted === null ? 'no-visualization' : 'html-generated');
  if (score.renderer) assert.equal(score.renderer, snapshot.summary[version].renderer, 'Mixed renderer ' + name);
  let previousEnd = Date.parse(snapshot.startedAt);
  for (const attempt of attempts) {
    const start = Date.parse(attempt.startedAt);
    assert(Number.isFinite(attempt.durationMs) && attempt.durationMs >= 0, 'Invalid duration ' + name);
    assert(start >= previousEnd - 1, 'Invalid attempt order ' + name); // ISO timestamps have millisecond precision.
    previousEnd = start + attempt.durationMs;
    for (const call of attempt.calls) {
      if (call.model != null) assert.equal(call.model, snapshot.model, 'Mismatched response model ' + name);
      if (call.network != null) assert.equal(call.network, !snapshot.offline, 'Mixed offline and live calls');
    }
  }
  assert(
    Date.parse(last.startedAt) <= Date.parse(record.finishedAt) &&
      Date.parse(record.finishedAt) <= Date.parse(snapshot.finishedAt),
    'Result outside round ' + name
  );
  // Include failed attempts and backoff, stopping before chart/receipt writes.
  const durationMs = Date.parse(last.startedAt) - Date.parse(first.startedAt) + last.durationMs;
  return {
    startMs: Date.parse(first.startedAt),
    durationMs,
    passed: score.passed,
    retries: score.retries,
    error: score.error,
  };
}

async function readRound(dir) {
  const load = async (...path) => JSON.parse(await readFile(join(dir, ...path), 'utf8'));
  const snapshot = await load('snapshot.json');
  const run = await load('run.json');
  const cases = await load('cases.json');
  const { summary, rows, startedAt, finishedAt } = snapshot;
  assert(!run.benchmark && run.model && run.count > 0, 'Expected a scored visualization round');
  assert.equal((await load('complete.json')).finishedAt, finishedAt);
  for (const key of [
    'model',
    'inputHash',
    'count',
    'startedAt',
    'offline',
    'benchmark',
    'concurrency',
    'pairedStarts',
    'temperature',
  ])
    assert.equal(snapshot[key], run[key], 'Mismatched run ' + key);
  assert.equal(hash(cases), run.inputHash, 'Mismatched inputs');
  assert.equal(hash(rows.map(({ id, expected }) => [id, expected])), snapshot.rubricHash, 'Mismatched rubric');
  assert.equal(new Set(cases.map((item) => item.id)).size, cases.length, 'Duplicate case');
  assert(cases.length === run.count && rows.length === run.count, 'Incomplete round');
  const commits = byVersion((version) => summary[version].commit);
  for (const commit of Object.values(commits)) assert.match(commit, /^[a-f0-9]{7,40}$/);
  const { model, inputHash, rubricHash, concurrency, temperature, offline } = snapshot;
  const settings = {
    model,
    inputHash,
    rubricHash,
    commits,
    concurrency,
    pairedStarts: run.pairedStarts ?? false,
    temperature,
    offline,
  };
  const pairs = [];
  for (const [i, row] of rows.entries()) {
    const { id, question, data, expected } = cases[i];
    assert.match(id, /^[a-z0-9-]+$/);
    assert.deepEqual([row.id, row.question, row.data], [id, question, data], 'Mismatched case ' + id);
    if (!snapshot.rescored) assert.deepEqual(row.expected, expected, 'Mismatched rubric ' + id);
    const pair = { id };
    for (const version of versions)
      pair[version] = observation(snapshot, row, version, await load(version, id, 'result.json'));
    pairs.push(pair);
  }
  for (const v of versions) assert.equal(pairs.filter((p) => p[v].passed).length, summary[v].passed);
  const renderers = byVersion((v) => summary[v].renderer);
  return { settings, renderers, pairs, startedAt, finishedAt };
}

function latency(samples) {
  const sorted = samples.map((s) => s.durationMs).sort((a, b) => a - b);
  const nearestRank = (p) => sorted[Math.ceil(p * sorted.length) - 1] ?? null;
  return { p50Ms: nearestRank(0.5), p95Ms: nearestRank(0.95) };
}

function summarize(pairs) {
  const common = pairs.filter((p) => p.old.passed && p.latest.passed);
  const stats = byVersion((v) => {
    const samples = pairs.map((p) => p[v]);
    const count = samples.length;
    const passed = samples.filter((s) => s.passed).length;
    const retries = samples.reduce((n, s) => n + s.retries, 0);
    const errors = samples.filter((s) => s.error).length;
    return { count, passed, passRate: passed / count, retries, errors, ...latency(samples) };
  });
  return {
    ...stats,
    startSkew: latency(pairs.map(({ old, latest }) => ({ durationMs: Math.abs(old.startMs - latest.startMs) }))),
    common: { count: common.length, ...byVersion((v) => latency(common.map((p) => p[v]))) },
    gains: stats.latest.passed - common.length,
    losses: stats.old.passed - common.length,
  };
}

export async function summarizeRounds(dirs) {
  assert(dirs.length >= 2, 'Provide at least two independent rounds');
  const runs = [];
  for (const dir of dirs) {
    const run = await readRound(dir);
    if (runs.length) assert.deepEqual(run.settings, runs[0].settings, 'Round settings differ');
    assert(!runs.some((r) => r.startedAt === run.startedAt), 'Duplicate round');
    runs.push(run);
  }
  // A round with no generated charts has no renderer to compare.
  const renderers = byVersion((v) => {
    const seen = new Set(runs.map((r) => r.renderers[v]).filter(Boolean));
    assert(seen.size <= 1, 'Mixed renderer versions for ' + v);
    return [...seen][0] ?? null;
  });
  const rounds = runs.map(({ startedAt, finishedAt, pairs }, i) => ({
    round: i + 1,
    startedAt,
    finishedAt,
    ...summarize(pairs),
  }));
  const cases = runs[0].pairs.map(({ id }, i) => {
    const history = byVersion((v) => {
      const results = runs.map((r) => r.pairs[i][v].passed);
      const passed = results.filter(Boolean).length;
      const stability = passed === results.length ? 'always' : passed === 0 ? 'never' : 'mixed';
      return { results, passed, stability };
    });
    const both = runs.filter((r) => r.pairs[i].old.passed && r.pairs[i].latest.passed).length;
    const gains = history.latest.passed - both;
    const losses = history.old.passed - both;
    return { id, ...history, gains, losses, delta: gains - losses };
  });
  // Pool observations, not per-round percentiles.
  return { ...runs[0].settings, renderers, rounds, summary: summarize(runs.flatMap((r) => r.pairs)), cases };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [output, ...dirs] = process.argv.slice(2);
  assert(output && dirs.length >= 2, 'Usage: node stability.mjs OUTPUT.json ROUND_1 ROUND_2 [ROUND_N ...]');
  const report = await summarizeRounds(dirs);
  await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
