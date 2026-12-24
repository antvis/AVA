/** Run two AVA builds against identical inputs and archive each attempt for offline scoring. */
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { log } from 'node:console';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { offlineFixtures, summarize, workloads } from './benchmark.mjs';
import { evaluateCase } from './evaluate.mjs';
import { attemptTiming, failureStage, issueLocations, measureRequest, runComparisons } from './timing.mjs';

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const benchmark = args.includes('--benchmark');
const [output, oldEntry, latestEntry, ...ids] = args.filter((arg) => !['--offline', '--benchmark'].includes(arg));
assert(
  output && oldEntry && latestEntry,
  'Usage: node compare.mjs [--offline] [--benchmark] NEW_DIR OLD_ENTRY LATEST_ENTRY [CASE_ID ...]'
);
const {
  OPENAI_API_KEY: apiKey,
  OPENAI_BASE_URL: baseURL,
  OPENAI_MODEL: model,
} = offline
  ? { OPENAI_API_KEY: 'unused', OPENAI_BASE_URL: 'https://replay.invalid/v1', OPENAI_MODEL: 'offline-fixture' }
  : process.env;
assert(apiKey && baseURL && model, 'Configure OPENAI_API_KEY, OPENAI_BASE_URL and OPENAI_MODEL');
assert(!benchmark || !ids.length, 'Run every benchmark repetition');
const cases = benchmark ? workloads() : JSON.parse(await readFile(new URL('./cases.json', import.meta.url)));
const selected = ids.length ? cases.filter((c) => ids.includes(c.id)) : cases;
assert(!ids.length || selected.length === ids.length, 'Unknown or duplicate case ID');
assert.equal(new Set(selected.map((c) => c.id)).size, selected.length);
for (const item of selected) assert.match(item.id, /^[a-z0-9-]+$/);
const fixtures = offline ? await offlineFixtures(selected, benchmark) : null;
const timings = [];
const concurrency = benchmark ? 1 : Number(process.env.AVA_EVAL_CONCURRENCY ?? 4);
assert(Number.isInteger(concurrency) && concurrency > 0);
const versions = {};
for (const [key, entry] of Object.entries({ old: oldEntry, latest: latestEntry })) {
  const { AVA } = await import(pathToFileURL(resolve(entry)).href);
  versions[key] = new AVA({ llm: { model, apiKey, baseURL, maxRetries: 0 } });
}

// Correlate SDK calls with concurrent attempts. Never persist headers, prompts or raw responses.
const context = new AsyncLocalStorage();
const request = global.fetch;
global.fetch = async (input, init) => {
  const url = new URL(input.url ?? input);
  assert.equal(url.origin, new URL(baseURL).origin);
  const { calls, fixture, advice, signal } = context.getStore();
  const params = JSON.parse(init.body);
  const inputBytes = Buffer.byteLength(JSON.stringify(params.messages));
  if (benchmark) params.temperature = 0;
  const body = offline ? undefined : JSON.stringify(params);
  const content = offline && (calls.length ? JSON.stringify(fixture) : advice);
  return measureRequest(calls, { offline, inputBytes, signal, model }, () =>
    offline
      ? Response.json({
          model,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        })
      : request(input, { ...init, body, redirect: 'error' })
  );
};

await mkdir(output);
const startedAt = new Date().toISOString();
const write = (name, data) => writeFile(resolve(output, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const inputHash = createHash('sha256').update(JSON.stringify(selected)).digest('hex');
await write('cases.json', selected);
await write('run.json', {
  startedAt,
  model,
  inputHash,
  concurrency,
  pairedStarts: concurrency % 2 === 0,
  offline,
  benchmark,
  count: selected.length,
  temperature: benchmark ? 0 : undefined,
});
// Directory I/O should not determine which side of a pair starts first.
await Promise.all(
  selected.flatMap(({ id }) => Object.keys(versions).map((v) => mkdir(resolve(output, v, id), { recursive: true })))
);

async function measure({ id, data, question, version }) {
  const attempts = [];
  const path = version + '/' + id;
  const fixture = fixtures?.get(id)[version];
  // The ai baseline expects a bare chart ID. The PR consumes a natural-language plan.
  const advice =
    fixture?.type && version === 'latest'
      ? JSON.stringify({ chart: fixture.type, description: '按原始字段展示所需指标和分组，保留缺失值。' })
      : fixture?.type ?? 'none';
  for (let index = 0; index < 2; ++index) {
    const calls = [];
    const start = Date.now();
    const clock = performance.now();
    const signal = AbortSignal.timeout(180_000);
    let result;
    let error;
    let issues;
    let stage;
    try {
      result = await context.run({ calls, fixture, advice, signal }, () =>
        versions[version].visualize({ query: question, data }, signal)
      );
      if (benchmark) {
        const points = result?.config?.data;
        if (
          result?.chartType !== 'line' ||
          points?.length !== data.length ||
          !data.every(({ date, sales }, i) => points[i].time === date && points[i].value === sales)
        )
          error = 'content';
      }
    } catch (e) {
      stage = failureStage(e, calls);
      // Preserve failure locations only. Never store model content or exception messages.
      if (e.name === 'ZodError') issues = issueLocations(e.issues);
      const status = calls.at(-1)?.status;
      error =
        signal.aborted || calls.at(-1)?.error === 'timeout'
          ? 'timeout'
          : status === 429 || status >= 500
          ? 'transient'
          : status >= 400
          ? 'provider'
          : e.name === 'ZodError'
          ? 'schema'
          : 'generation';
    }
    error = calls.find((c) => c.limit)?.limit ?? error;
    attempts.push({
      calls,
      error,
      failureStage: error ? stage ?? (error === 'content' ? 'content' : calls.at(-1)?.stage) : undefined,
      issues,
      startedAt: new Date(start).toISOString(),
      ...attemptTiming(calls, performance.now() - clock),
    });
    assert(
      calls.every((c) => c.status !== 200 || c.error || c.model === model),
      'Unexpected response model'
    );
    if (!benchmark && !index && ['timeout', 'transient'].includes(error)) {
      await wait(calls.at(-1)?.status === 429 ? 60000 : 3000);
      continue;
    }
    const status = error ? 'error' : result ? 'html-generated' : 'no-visualization';
    if (error) result = null;
    if (benchmark) timings.push({ version, size: data.length, ...attempts.at(-1) });
    if (result) await writeFile(resolve(output, path, 'chart.html'), result.html, { flag: 'wx' });
    await write(path + '/result.json', {
      version,
      id,
      model,
      inputHash,
      status,
      chartType: result?.chartType ?? null,
      config: result?.config ?? null,
      attempts,
      gap: fixture === 'gap',
      evaluation:
        benchmark || error
          ? undefined
          : evaluateCase(
              result ?? { chartType: null },
              selected.find((item) => item.id === id)
            ),
      finishedAt: new Date().toISOString(),
    });
    log(version, id, error ?? result?.chartType ?? 'none', attempts.at(-1).durationMs);
    if (!benchmark && error === 'provider') throw new Error('Check provider configuration');
    return;
  }
}
await runComparisons(selected, concurrency, measure);
if (benchmark) {
  const summary = summarize(timings);
  await write('performance.json', summary);
  if (offline) {
    assert.equal(summary.largestCompletePair, 10000);
    assert(summary.constantOutputBytes);
  }
}
await write('complete.json', { finishedAt: new Date().toISOString() });
