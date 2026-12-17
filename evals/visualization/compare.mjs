/** Run two AVA builds against identical inputs and archive each attempt for offline scoring. */
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const [output, oldEntry, latestEntry, ...ids] = process.argv.slice(2);
assert(output && oldEntry && latestEntry, 'Usage: node compare.mjs NEW_DIR OLD_ENTRY LATEST_ENTRY [CASE_ID ...]');
const { OPENAI_API_KEY: apiKey, OPENAI_BASE_URL: baseURL, OPENAI_MODEL: model } = process.env;
assert(apiKey && baseURL && model, 'Configure OPENAI_API_KEY, OPENAI_BASE_URL and OPENAI_MODEL');
const cases = JSON.parse(await readFile(new URL('./cases.json', import.meta.url)));
const selected = ids.length ? cases.filter((c) => ids.includes(c.id)) : cases;
assert(!ids.length || selected.length === ids.length, 'Unknown or duplicate case ID');
assert.equal(new Set(selected.map((c) => c.id)).size, selected.length);
for (const item of selected) assert.match(item.id, /^[a-z0-9-]+$/);
const concurrency = Number(process.env.AVA_EVAL_CONCURRENCY ?? 4);
assert(Number.isInteger(concurrency) && concurrency > 0);
const versions = {};
for (const [key, entry] of Object.entries({ old: oldEntry, latest: latestEntry })) {
  const { AVA } = await import(pathToFileURL(resolve(entry)).href);
  versions[key] = new AVA({ llm: { model, apiKey, baseURL, maxRetries: 0 } });
}

// Correlate SDK calls with concurrent attempts. Never persist headers, prompts or raw responses.
const context = new AsyncLocalStorage();
const request = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input.url ?? input);
  assert.equal(url.origin, new URL(baseURL).origin);
  const calls = context.getStore();
  const response = await request(input, { ...init, redirect: 'error' });
  const body = await response
    .clone()
    .json()
    .catch(() => null);
  calls.push({ status: response.status, model: body?.model, tokens: body?.usage?.total_tokens });
  return response;
};

await mkdir(output);
const startedAt = new Date().toISOString();
const write = (name, data) => writeFile(resolve(output, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const inputHash = createHash('sha256').update(JSON.stringify(selected)).digest('hex');
await write('cases.json', selected);
await write('run.json', { startedAt, model, inputHash, concurrency, count: selected.length });
const queue = selected.flatMap(({ id, data, question }, i) =>
  (i % 2 ? ['latest', 'old'] : ['old', 'latest']).map((version) => ({ id, data, question, version }))
);

async function measure({ id, data, question, version }) {
  const attempts = [];
  const path = version + '/' + id;
  await mkdir(resolve(output, path), { recursive: true });
  for (let index = 0; index < 2; ++index) {
    const calls = [];
    const start = Date.now();
    const signal = AbortSignal.timeout(180_000);
    let result;
    let error;
    try {
      result = await context.run(calls, () => versions[version].visualize({ query: question, data }, signal));
    } catch (e) {
      const status = calls.at(-1)?.status;
      error = signal.aborted
        ? 'timeout'
        : status === 429 || status >= 500
        ? 'transient'
        : status >= 400
        ? 'provider'
        : e.name === 'ZodError'
        ? 'schema'
        : 'generation';
    }
    attempts.push({ calls, error, startedAt: new Date(start).toISOString(), durationMs: Date.now() - start });
    assert(
      calls.every((c) => c.status !== 200 || c.model === model),
      'Unexpected response model'
    );
    if (!index && ['timeout', 'transient'].includes(error)) {
      await wait(calls.at(-1)?.status === 429 ? 60000 : 3000);
      continue;
    }
    const status = error ? 'error' : result ? 'html-generated' : 'no-visualization';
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
      finishedAt: new Date().toISOString(),
    });
    console.log(version, id, error ?? result?.chartType ?? 'none', attempts.at(-1).durationMs);
    if (error === 'provider') throw new Error('Check provider configuration');
    return;
  }
}
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    while (queue.length) await measure(queue.shift());
  })
);
await write('complete.json', { finishedAt: new Date().toISOString() });
