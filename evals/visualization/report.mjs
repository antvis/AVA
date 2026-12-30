/** Score a paired run for local inspection or publish it as the guide's named MDX export. */
import assert from 'node:assert/strict';
import { log } from 'node:console';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { evaluateCase } from './evaluate.mjs';
import { compareMounted, sumMetric, tokenCoverage } from './timing.mjs';

const args = process.argv.slice(2);
const [run, destination, old, latest, uploadFile] = args.filter((arg) => arg !== '--rescore');
assert(
  run && destination && old && latest,
  'Usage: node report.mjs [--rescore] RUN NEW_DIR_OR_MDX OLD_COMMIT LATEST_COMMIT [UPLOAD_JSON]'
);
const versions = { old, latest };
for (const ref of Object.values(versions)) assert.match(ref, /^[a-f0-9]{7,40}$/);
const load = async (path) => JSON.parse(await readFile(join(run, path), 'utf8'));
const batch = await load('run.json');
const { finishedAt } = await load('complete.json');
const cases = await load('cases.json');
// These editorial references describe gaps in the chart catalog. They never enter the model input or scoring.
const unsupported = JSON.parse(await readFile(new URL('./unsupported-types.json', import.meta.url), 'utf8'));
assert.equal(batch.inputHash, createHash('sha256').update(JSON.stringify(cases)).digest('hex'));
assert.equal(cases.length, batch.count);
assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
// A changed rubric can be applied to a historical pair only if the exact inputs still match.
// Keep the original inputHash for checking every archived response.
if (args.includes('--rescore')) {
  const current = JSON.parse(await readFile(new URL('./cases.json', import.meta.url), 'utf8'));
  for (const item of cases) {
    const match = current.find(({ id }) => id === item.id);
    assert(match, 'Unknown case ' + item.id);
    assert.deepEqual([item.question, item.data], [match.question, match.data], 'Changed input for ' + item.id);
    item.expected = match.expected;
  }
  batch.rescored = true;
}
batch.rubricHash = createHash('sha256')
  .update(JSON.stringify(cases.map(({ id, expected }) => [id, expected])))
  .digest('hex');
const notes = await load('reviews.json').catch((error) => {
  if (error.code === 'ENOENT') return {};
  throw error;
});
for (const id of Object.keys(notes))
  assert(
    cases.some((c) => c.id === id),
    'Unknown review ID'
  );
const images = [];
const attempts = { old: new Map(), latest: new Map() };

// Keep the upload receipt private. Only the public image URLs belong in the site snapshot.
async function readPreviewUrls(file) {
  const receipt = JSON.parse(await readFile(file, 'utf8'));
  assert(receipt.success, 'Image upload failed');
  const urls = new Map();
  for (const { fileName, asset } of receipt.results) {
    assert(!urls.has(fileName), 'Duplicate screenshot: ' + fileName);
    assert.match(asset.assetUrl, /^https:\/\/mdn\.alipayobjects\.com\/huamei_[\w-]+\/afts\/img\/[^/?#]+\/original$/);
    urls.set(fileName, asset.assetUrl);
  }
  return urls;
}
const previewUrls = uploadFile ? await readPreviewUrls(uploadFile) : null;

function previewFor(path, fileName) {
  if (previewUrls) {
    assert(previewUrls.has(fileName), 'Missing screenshot: ' + fileName);
    return previewUrls.get(fileName);
  }
  images.push([join(run, path, 'preview.png'), fileName]);
  return fileName;
}

async function score(version, item) {
  const path = join(version, item.id);
  const record = await load(join(path, 'result.json'));
  assert(record.version === version && record.id === item.id && record.model === batch.model);
  assert.equal(record.inputHash, batch.inputHash);
  const render = record.status === 'html-generated' ? await load(join(path, 'render.json')) : null;
  assert(['html-generated', 'no-visualization', 'error'].includes(record.status));
  assert.equal(Boolean(record.chartType), record.status === 'html-generated');
  if (record.status === 'html-generated') assert.equal(typeof render?.mounted, 'boolean', 'Missing render verdict');
  const attempt = record.attempts.at(-1);
  if (render?.mounted && record.attempts.length === 1) attempts[version].set(item.id, attempt);
  assert.equal(Boolean(attempt.error), record.status === 'error');
  const { checks, selectorMatch } = evaluateCase(record, item, render?.text);
  const error = attempt.error ?? null;
  const auto = !error && Object.values(checks).every(Boolean);
  const preview = render?.mounted ? previewFor(path, version + '-' + item.id + '.png') : null;
  const usage = tokenCoverage([attempt]);
  const retries = tokenCoverage(record.attempts.slice(0, -1));
  return {
    chartType: record.chartType,
    config: record.config,
    error,
    checks,
    selectorMatch,
    auto,
    passed: auto && render?.mounted !== false,
    preview,
    mounted: render?.mounted ?? null,
    renderer: render?.version ?? null,
    renderErrors: render?.errors ?? [],
    tokens: usage.subtotal,
    missingTokenAttempts: usage.missing,
    totalTokens: usage.total,
    durationMs: attempt.durationMs,
    retries: record.attempts.length - 1,
    retryTokens: retries.subtotal,
    missingRetryTokenAttempts: retries.missing,
    totalRetryTokens: retries.total,
    startedAt: record.attempts[0].startedAt,
    finishedAt: record.finishedAt,
  };
}

const rows = [];
for (const { id, goal, group, extension = false, question, data, expected } of cases) {
  assert.match(id, /^[a-z0-9-]+$/);
  const item = { id, goal, group, extension, question, data, expected };
  const previous = await score('old', item);
  const current = await score('latest', item);
  const { note = '', attention = false } = notes[id] ?? {};
  assert(typeof note === 'string' && typeof attention === 'boolean');
  if (id in notes) assert(note.trim(), 'Missing review text for ' + id);
  rows.push({ ...item, unsupported: unsupported[id] ?? null, old: previous, latest: current, review: note, attention });
}
const summary = {};
for (const key of Object.keys(versions)) {
  const results = rows.map((r) => r[key]);
  const sum = (field) => results.reduce((n, a) => n + Number(a[field]), 0);
  const durations = results.map((a) => a.durationMs).sort((a, b) => a - b);
  const mid = Math.floor(durations.length / 2);
  const renderers = new Set(results.map((x) => x.renderer).filter(Boolean));
  assert(renderers.size <= 1, 'Mixed renderer versions');
  summary[key] = {
    commit: versions[key],
    renderer: [...renderers][0] ?? null,
    startedAt: results.map((x) => x.startedAt).sort()[0],
    finishedAt: results
      .map((x) => x.finishedAt)
      .sort()
      .at(-1),
    passed: sum('passed'),
    auto: sum('auto'),
    html: results.filter((r) => r.mounted !== null).length,
    mounted: sum('mounted'),
    types: new Set(results.map((a) => a.chartType).filter(Boolean)).size,
    tokens: sum('tokens'),
    missingTokenAttempts: sum('missingTokenAttempts'),
    totalTokens: sumMetric(results, 'totalTokens'),
    retries: sum('retries'),
    retryTokens: sum('retryTokens'),
    missingRetryTokenAttempts: sum('missingRetryTokenAttempts'),
    totalRetryTokens: sumMetric(results, 'totalRetryTokens'),
    medianMs: (durations[mid] + durations[Math.floor((durations.length - 1) / 2)]) / 2,
  };
}
const header = { ...batch, finishedAt, summary };
// Keep each case on its own line so unrelated rows stay unchanged when a review is amended.
const json =
  JSON.stringify(header, null, 2).slice(0, -2) +
  ',\n  "rows": [\n' +
  rows.map((r) => '    ' + JSON.stringify(r)).join(',\n') +
  '\n  ]\n}';

if (destination.endsWith('.mdx')) {
  assert(previewUrls, 'Publishing to MDX requires an image upload receipt');
  assert(
    Object.values(summary).every((s) => s.totalTokens != null && s.totalRetryTokens != null),
    'Cannot publish incomplete token usage as totals. Generate a local snapshot to inspect missing attempts.'
  );
  const source = await readFile(destination, 'utf8');
  const block = /^export const visualizationReport = \{\r?\n[\s\S]*?^\};/gm;
  assert.equal(source.match(block)?.length, 1, 'Expected one visualizationReport export');
  const updated = source.replace(block, () => `export const visualizationReport = ${json};`);
  await writeFile(destination, updated);
} else {
  await mkdir(destination);
  for (const [src, name] of images) await copyFile(src, join(destination, name));
  await writeFile(join(destination, 'snapshot.json'), json + '\n');
  if (!batch.offline) {
    const pairs = rows.map(({ id }) => ({ id, old: attempts.old.get(id), latest: attempts.latest.get(id) }));
    await writeFile(join(destination, 'timing.json'), JSON.stringify(compareMounted(pairs), null, 2) + '\n');
  }
}
log(summary);
