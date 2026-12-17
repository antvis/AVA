import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [mode, outputDir, ...ids] = process.argv.slice(2);
if (!['--reference', '--live'].includes(mode) || !outputDir) {
  throw new Error('Usage: node evals/visualization/run.mjs --reference|--live NEW_OUTPUT_DIR [CASE_ID ...]');
}

const cases = JSON.parse(await readFile(new URL('./cases.json', import.meta.url), 'utf8'));
assert.equal(new Set(ids).size, ids.length, 'Duplicate case IDs would count the same goal twice');
const chosen = ids.length ? ids.map((id) => {
  const found = cases.find((item) => item.id === id);
  assert(found, `Unknown case: ${id}`);
  return found;
}) : cases;
const selected = mode === '--reference' ? chosen.filter((item) => item.referenceConfig) : chosen;
assert(selected.length, 'No cases for this mode');

const model = process.env.OPENAI_MODEL;
if (mode === '--live' && (!model || !process.env.OPENAI_API_KEY)) {
  throw new Error('Set OPENAI_API_KEY and OPENAI_MODEL (and optionally OPENAI_BASE_URL) for a live run');
}
const entry = process.env.AVA_VIS_ENTRY
  ? pathToFileURL(resolve(process.env.AVA_VIS_ENTRY))
  : new URL('../../esm/index.browser.mjs', import.meta.url);
const { AVA } = await import(entry.href);
const ava = new AVA({
  llm: mode === '--live' ? { model, apiKey: process.env.OPENAI_API_KEY, baseURL: process.env.OPENAI_BASE_URL, maxRetries: 0 } : { model: 'unused' },
});
const directory = resolve(outputDir);
await mkdir(directory); // A new destination prevents mixing receipts or overwriting an earlier run.

const startedAt = new Date().toISOString();
const results = [];
for (const { id, question, data, expected, referenceConfig } of selected) {
  const started = performance.now();
  const record = { id, question, expected, mode, model: mode === '--live' ? model : null };
  try {
    // The oracle, expected labels and reference configs never go to the model.
    const result = mode === '--live'
      ? await ava.visualize({ query: question, data }, AbortSignal.timeout(120_000))
      : { chartType: expected.chartTypes[0], config: referenceConfig,
        html: await ava.viz({ chartType: expected.chartTypes[0], config: referenceConfig }) };
    record.status = result ? 'html-generated' : 'no-visualization';
    record.chartType = result?.chartType ?? null;
    record.config = result?.config ?? null;
    const annotations = Array.isArray(result?.config?.annotations) ? result.config.annotations : [];
    record.annotationTypes = annotations.map(({ type }) => type);
    const matches = (x, selector) => x && typeof x === 'object'
      && Object.entries(selector).every(([key, value]) => x[key] === value);
    const relevant = expected.annotationsAnyOf
      ? annotations.filter(({ type }) => expected.annotationsAnyOf.includes(type))
      : annotations;
    record.checks = {
      chartType: expected.chartTypes.includes(record.chartType),
      requiredAnnotation: !expected.annotationsAnyOf || relevant.length > 0,
      forbiddenAnnotation: !annotations.some(({ type }) => expected.forbiddenAnnotations?.includes(type)),
      selector: !expected.selector || relevant.some(({ data: value }) =>
        (Array.isArray(value) ? value : [value]).some((item) => matches(item, expected.selector))),
    };
    if (result) {
      record.html = `${id}.html`;
      await writeFile(resolve(directory, record.html), result.html, { flag: 'wx' });
    }
  } catch (error) {
    record.status = 'error';
    record.error = error instanceof Error ? error.message : String(error);
  }
  record.durationMs = Math.round(performance.now() - started);
  results.push(record);
  console.log(id, record.chartType ?? 'none', record.status, record.checks ?? record.error);
}
await writeFile(resolve(directory, 'results.json'), JSON.stringify(results, null, 2) + '\n', { flag: 'wx' });
const failed = results.filter(({ status, checks }) => status === 'error' || !Object.values(checks ?? {}).every(Boolean));
const summary = {
  startedAt,
  finishedAt: new Date().toISOString(),
  mode,
  model: mode === '--live' ? model : null,
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.map(({ id }) => id),
  conclusion: `${mode === '--live' ? '模型输出' : '参考配置'}自动检查通过 ${results.length - failed.length}/${results.length} 题。渲染和内容准确性需另行核对。`,
};
await writeFile(resolve(directory, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
console.log(summary);
if (failed.length) process.exitCode = 1;
