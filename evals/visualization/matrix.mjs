/**
 * Use the same typed examples as Vitest. No API key or model service is needed.
 * node --experimental-strip-types evals/visualization/matrix.mjs NEW_DIR [SDK_ENTRY]
 * python evals/visualization/render.py NEW_DIR BUNDLES
 * node --experimental-strip-types evals/visualization/matrix.mjs --verify NEW_DIR
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { charts } from '../../__tests__/fixtures/charts.ts';
import { annotationExample } from '../../__tests__/fixtures/visualization-annotations.ts';
import { encodeFixtures, encodeSample } from '../../__tests__/fixtures/visualization-encode.ts';

const args = process.argv.slice(2);
const verify = args.includes('--verify');
const [output, entry] = args.filter((arg) => arg !== '--verify');
assert(output && (!verify || !entry), 'Usage: matrix.mjs [--verify] DIRECTORY [SDK_ENTRY]');

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}
const support = await json(new URL('../../src/contracts/visualization-annotations.json', import.meta.url));
const chartNames = await json(new URL('../../src/visualization/chart-names.json', import.meta.url));
const fixtures = encodeFixtures(charts);
const matrix = [];
for (const [type, fixture] of Object.entries(fixtures)) {
  const { rows, plan } = encodeSample(type, fixtures);
  matrix.push({ group: 'bound', id: type, rows, plan, expected: { ...fixture, type } });
  for (const ann of support[type]) {
    const example = annotationExample(type, ann);
    assert.equal(example.plan.type, type);
    assert.deepEqual(
      example.plan.annotations.map((mark) => mark.type),
      [ann]
    );
    matrix.push({ group: 'annotations', id: type + '--' + ann, rows: example.data, plan: example.plan });
  }
}

for (const order of ['asc', 'desc']) {
  for (const marked of [false, true]) {
    const rows = [{ id: 'B', amount: 300 }, { id: 'A' }, { id: 'C', amount: 0 }];
    const id = order + (marked ? '-marked' : '-plain');
    const annotations = marked ? { annotations: [{ type: 'topN', n: 1, data: { field: 'amount' } }] } : {};
    const plan = { type: 'table', data: { transform: [{ type: 'sort', field: 'id', order }] }, ...annotations };
    const data = [rows[1], rows[0], rows[2]];
    if (order === 'desc') data.reverse();
    matrix.push({ group: 'sparse', id, rows, plan, expected: { type: 'table', data, ...annotations } });
  }
}

const counts = Object.fromEntries(
  ['bound', 'annotations', 'sparse'].map((group) => [group, matrix.filter((c) => c.group === group).length])
);
assert.deepEqual(counts, { bound: 27, annotations: 181, sparse: 4 });

// Compare each mark with the same chart without annotations. Render the control twice
// so a changing layout cannot be mistaken for evidence of an annotation.
const controls = new Map();
for (const { group, id, rows, plan } of matrix.filter((item) => item.group === 'annotations')) {
  const plain = { ...plan };
  delete plain.annotations;
  const key = JSON.stringify([plain, rows]);
  if (!controls.has(key)) {
    controls.set(key, { id, cases: [] });
    for (const name of ['control', 'repeat']) matrix.push({ group: name, id, rows, plan: plain });
  }
  controls.get(key).cases.push(resolve(output, group, id));
}
assert.equal(new Set(matrix.map(({ group, id }) => group + '/' + id)).size, matrix.length);

async function generate(ava, dir, { plan, rows }) {
  const before = structuredClone(rows);
  let calls = 0;
  // Replay a natural-language plan, then the corresponding machine-readable declaration.
  const advice = { chart: chartNames[plan.type], description: '保留原始数据的维度、度量及缺失值，按要求标注重点。' };
  globalThis.fetch = async (request) => {
    assert.equal(new URL(request.url ?? request).hostname, 'replay.invalid');
    const content = JSON.stringify(calls++ === 0 ? advice : plan);
    return Response.json({
      model: 'offline',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
    });
  };
  const { html, chartType, config } = await ava.visualize({ query: 'Visualize data', data: rows });
  assert.equal(calls, 2, 'Expected a plan and a GPT-Vis declaration');
  assert.equal(chartType, plan.type);
  assert.equal(await ava.viz({ chartType, config }), html);
  assert.equal(calls, 2, 'Replay must not call the model');
  assert.deepEqual(rows, before, 'Source rows or missing fields changed');
  await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, 'chart.html'), html);
  await writeFile(resolve(dir, 'result.json'), JSON.stringify({ rows, plan, config }, null, 2));
}

async function check(dir, { rows, plan, expected, group }) {
  const record = await json(resolve(dir, 'result.json'));
  assert.deepEqual(record.rows, rows);
  assert.deepEqual(record.plan, plan);
  const { config } = record;
  assert.equal(config.type, plan.type);
  assert(!('encode' in config || 'transform' in config));
  if (expected) assert.deepEqual(config, expected);
  if (group === 'annotations') {
    const [mark] = plan.annotations;
    const native = mark.type === 'quadrant' ? { type: 'quadrant', data: { x: 2, y: 3 }, highlight: 'topRight' } : mark;
    assert.deepEqual(config.annotations, [native]);
  }
  const html = await readFile(resolve(dir, 'chart.html'), 'utf8');
  const payload = html.match(/const visConfig = JSON\.parse\((.+)\);/);
  assert(payload, 'Expected a serialized native configuration');
  assert.deepEqual(JSON.parse(JSON.parse(payload[1])), config);
  if (!verify) return;
  const result = await json(resolve(dir, 'render.json'));
  assert.equal(result.version, '1.6.0');
  assert.deepEqual(result.errors, []);
  assert.equal(result.mounted, true);
  assert(result.children > 0 && (result.graphics > 0 || result.text.trim()), 'Expected visible content');
  if (group === 'sparse') {
    // Chromium's innerText separates table cells with tabs and rows with line breaks.
    const lines = result.text.split('\n').map((line) => line.trimEnd().split('\t'));
    assert.deepEqual(lines, [
      ['id', 'amount'],
      ...expected.data.map(({ id, amount }) => (amount === undefined ? [id] : [id, String(amount)])),
      ...(plan.annotations ? [['Top 1']] : []),
    ]);
  }
}

let ava;
if (!verify) {
  await mkdir(output);
  const url = entry ? pathToFileURL(resolve(entry)) : new URL('../../esm/index.browser.mjs', import.meta.url);
  const { AVA } = await import(url);
  ava = new AVA({ llm: { model: 'offline', apiKey: 'unused', baseURL: 'https://replay.invalid/v1', maxRetries: 0 } });
}
for (const item of matrix) {
  const dir = resolve(output, item.group, item.id);
  try {
    if (!verify) await generate(ava, dir, item);
    await check(dir, item);
  } catch (error) {
    throw new Error(`Failed ${item.group}/${item.id}`, { cause: error });
  }
}
if (verify) {
  for (const { id, cases } of controls.values()) {
    const plain = await readFile(resolve(output, 'control', id, 'preview.png'));
    const repeat = await readFile(resolve(output, 'repeat', id, 'preview.png'));
    assert(plain.equals(repeat), 'Control screenshots differ for ' + id);
    for (const path of cases) {
      const marked = await readFile(resolve(path, 'preview.png'));
      assert(!plain.equals(marked), 'No visible change for ' + path);
    }
  }
}
const result = { ...counts, controls: controls.size * 2, [verify ? 'mounted' : 'generated']: matrix.length };
await writeFile(resolve(output, verify ? 'verified.json' : 'complete.json'), JSON.stringify(result, null, 2));
console.log(result);
