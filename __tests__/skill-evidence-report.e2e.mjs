// Run with node --test __tests__/skill-evidence-report.e2e.mjs (Node 22+).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { recordQuery, queryIndex, checkEvidence } from '../skills/ava/scripts/evidence.mjs';
import { increments, seriesFacts } from '../skills/ava/scripts/analyze.mjs';

const result = (data) => ({ schema: Object.keys(data[0]).map((name) => ({ name })), data });

test('period snapshots keep increments from the full timeline and leave gaps undefined', () => {
  const observations = [
    [2021, 115],
    [2019, 100],
    [2024, 130],
    [2020, 104],
    [2022, 112],
  ];
  const trend = seriesFacts(observations.map(([index, value]) => ({ key: index, index, value })));
  const snapshots = trend.rows.filter(({ key }) => key === 2021 || key === 2024);
  assert.deepEqual(
    snapshots.map(({ delta }) => delta),
    [11, null]
  );
  assert.equal(trend.highRate.key, 2021);
  assert.equal(trend.lowRate.key, 2022);
  assert.equal(trend.latest.rate, null);
});

test('an increment decomposition reconciles endpoint coverage and keeps signed offsets', () => {
  const total = { start: 100, middle: 130, end: 150 };
  const groups = [
    { segment: 'Direct', start: 60, middle: 85, end: 95 },
    { segment: 'Partner', start: 40, middle: 45, end: 55 },
  ];
  const { difference, contributions } = increments(result(groups), result([total]));
  assert.equal(difference, -10);
  assert.deepEqual(
    contributions.map(({ difference, share }) => [difference, share]),
    [
      [-15, 1.5],
      [5, -0.5],
    ]
  );
  assert.throws(() => increments(result(groups.slice(0, 1)), result([total])), /reconcile start/);
});

const scratch = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ava-skill-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

test('AVA CLI validates and renders the documented GPT-Vis chart with its data and annotations', async (t) => {
  const dir = await scratch(t);
  const cli = fileURLToPath(new URL('../lib/cli/index.js', import.meta.url));
  const doc = await readFile(new URL('../skills/ava/references/visualization.md', import.meta.url), 'utf8');
  const chart = JSON.parse(doc.split('```json')[1].split('```')[0]);
  const spec = join(dir, 'chart.json'),
    html = join(dir, 'chart.html');
  await writeFile(spec, JSON.stringify(chart));
  const args = [cli, 'viz', '--spec', '@' + spec];
  const verified = JSON.parse(execFileSync(process.execPath, args));
  assert.equal(verified.chartType, 'line');
  assert.deepEqual(verified.config.annotations, chart.config.annotations);
  assert.deepEqual(verified.config.annotations[1].data, verified.config.data[1]);
  execFileSync(process.execPath, [...args, '--output', html]);
  const rendered = await readFile(html, 'utf8');
  assert.match(rendered, /gpt-vis/i);
  assert.match(rendered, /超过目标 2 单/);
  assert.doesNotMatch(rendered, /echarts/i);
});

test('each named claim needs a valid source, unambiguous row, measured value and a passing check', async (t) => {
  const dir = await scratch(t);
  const evidence = join(dir, 'proof'),
    dsl = join(dir, 'q.sql'),
    spec = join(dir, 'claims.json');
  await writeFile(dsl, 'SELECT * FROM recorded_scope');
  const record = async (data) =>
    recordQuery({ datasetId: 'local', source: 'tickets', dsl, evidence }, async () => result(data));
  const { queryId } = await record([
    { v: 11, ok_sum: true },
    { v: 13, ok_sum: true },
  ]);
  const check = async (binding) => {
    await writeFile(spec, JSON.stringify({ summary: binding }));
    return checkEvidence({ evidence, spec });
  };
  const field = { queryId, text: 'Total {{v}}' };
  await assert.rejects(check(field), /rowIndex/);
  await assert.rejects(check({ ...field, rowIndex: 4 }), /rowIndex/);
  assert.equal((await check({ ...field, rowIndex: 1 })).claims.summary, 'Total 13');
  await assert.rejects(check({ ...field, queryId: '../bad' }), /queryId/);
  await assert.rejects(check({ ...field, score: 1 }), /Unknown/);
  for (const invalid of [
    [{ v: 1 }],
    [{ v: 1, ok_total: false }],
    [
      { v: 1, ok_total: true },
      { v: 8, ok_total: null },
    ],
  ]) {
    const bad = await record(invalid);
    await assert.rejects(check({ ...field, queryId: bad.queryId, rowIndex: 0 }), /Boolean|Check failed/);
  }
  const orig = JSON.parse(await readFile(join(evidence, queryId + '.json'), 'utf8'));
  orig.sql = 'SELECT 99';
  await writeFile(join(evidence, queryId + '.json'), JSON.stringify(orig));
  await assert.rejects(queryIndex(evidence), /changed or is invalid/);
  await assert.rejects(check({ ...field, rowIndex: 0 }), /changed or is invalid/);
});

test('recheck reader-facing HTML against stored records including units and duplicate IDs', async (t) => {
  const dir = await scratch(t);
  const evidence = join(dir, 'proof'),
    dsl = join(dir, 'q.sql'),
    spec = join(dir, 'claims.json'),
    html = join(dir, 'report.html');
  await writeFile(dsl, 'SELECT * FROM recorded_scope');
  const { queryId } = await recordQuery({ datasetId: 'local', source: 'tickets', dsl, evidence }, async () =>
    result([{ v: 25, ok_sum: true }])
  );
  await writeFile(spec, JSON.stringify({ summary: { queryId, text: 'Total {{v}} tickets' } }));
  const check = async (body) => {
    await writeFile(html, '<body>' + body + '</body>');
    return checkEvidence({ html, evidence, spec });
  };
  const claims = '<p>Total <b>25</b> tickets</p>';
  const table = '<table><caption>Queue results</caption><tr><td>Billing</td></tr></table>';
  assert.equal((await check(claims + table + table + '<p>约 3.02 亿（302,000,001 人）</p>')).verified, true);
  await assert.rejects(check(claims + '<i id="trend"></i><div id="trend"></div>'), /Duplicate HTML id/);
  await assert.rejects(
    check(claims + table.replace('</caption>', '</caption><caption>Repeated</caption>')),
    /Duplicate HTML table caption/
  );
  await assert.rejects(check(claims + '<p>约 3.02 亿（3,020,000,001 人）</p>'), /Inconsistent unit conversion/);
  await assert.rejects(check('<script>Total 25 tickets</script>'), /missing or changed/);
  await writeFile(
    spec,
    JSON.stringify({ end: { queryId, text: '(total) {{v}}' }, start: { queryId, text: '{{v}} items' } })
  );
  assert.ok((await check('(total) 25. 25 items')).verified);
  for (const wrong of [
    '(total) 250. 25 items',
    '(total) 25.7. 25 items',
    '(total) 25. -25 items',
    '(total) 25. 125 items',
    '(total) 25. 1,025 items',
  ]) {
    await assert.rejects(check(wrong), /missing or changed/);
  }
});

test('Equal rates and constrained transfers retain actual limits instead of fabricated thresholds', async () => {
  const { mix, transfer } = await import('../skills/ava/scripts/analyze.mjs');
  const data = [
    { segment: 1, n0: 1, d0: 4, n1: 2, d1: 4 },
    { segment: 2, n0: 2, d0: 4, n1: 2, d1: 4 },
  ];
  const rates = mix(result(data), result([{ n0: 3, d0: 8, n1: 4, d1: 8 }]));
  const at = (target) => transfer(rates, { from: 1, to: 2, target });
  assert.equal(at(0.5).shiftPP, 0);
  assert.equal(at(0.6).requiredSharePct, null);
  assert.equal(at(0.6).maxRatePct, 50);
  assert.throws(() => at(95), /rates/);
  assert.throws(() => transfer(rates, { from: 1, to: 1, target: 0.8 }), /distinct/);
});

test('custom measure labels retain compound units and chart failures keep accessible fallback data', async () => {
  const { factText } = await import('../skills/ava/scripts/facts.mjs');
  const { mount } = await import('../skills/ava/scripts/report.mjs');
  assert.throws(
    () =>
      factText(
        [{ a: 3, b: 5, ok_valid: true }],
        { op: 'change', before: 'a', field: 'b' },
        {},
        { a: '投入（小时/人）', b: '产出（米）' }
      ),
    /units/
  );
  const box = { id: 'chart-0', replaceChildren() {}, dataset: {}, nextElementSibling: { hidden: true } };
  await mount([{}], { getElementById: () => box }, null);
  assert.equal(box.hidden, true);
  assert.equal(box.nextElementSibling.hidden, false);
});

test('each plot replaces only its own fallback when the renderer produces a visible surface', async () => {
  const { mount } = await import('../skills/ava/scripts/report.mjs');
  const boxes = [300, 0, null, 300].map((width, i) => ({
    id: 'chart-' + i,
    dataset: {},
    hidden: true,
    nextElementSibling: { hidden: false },
    querySelector: () => (width === null ? null : { clientWidth: width, clientHeight: 200 }),
    replaceChildren() {
      this.cleared = true;
    },
  }));
  class GPTVis {
    async render(config) {
      if (config.error) throw new Error('failed draw');
    }
  }
  await mount([{}, {}, {}, { error: true }], { getElementById: (id) => boxes.find((b) => b.id === id) }, { GPTVis });
  assert.deepEqual(
    boxes.map((b) => b.hidden),
    [false, true, true, true]
  );
  assert.deepEqual(
    boxes.map((b) => b.nextElementSibling.hidden),
    [true, false, false, false]
  );
  assert.deepEqual(
    boxes.map((b) => b.dataset.rendered),
    ['true', 'false', 'false', 'false']
  );
  assert.ok(boxes.slice(1).every((b) => b.cleared));
});
