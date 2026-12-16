// Run with node --test __tests__/skill-evidence-report.e2e.mjs (Node 22+).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { recordQuery, queryIndex } from '../skills/ava/scripts/evidence.mjs';
import { verifyHTML } from '../skills/ava/scripts/report/preflight.mjs';
import { checkReport, renderReport } from '../skills/ava/scripts/report/report.mjs';
import { analyze as transfer } from '../skills/ava/references/methods/scenario/reallocation.mjs';

const result = (data) => ({ schema: Object.keys(data[0]).map((name) => ({ name })), data });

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

test('facts require named sources and unambiguous keys, without placeholder checks', async (t) => {
  const dir = await scratch(t);
  const evidence = join(dir, 'proof'),
    dsl = join(dir, 'q.sql'),
    spec = join(dir, 'report.json');
  await writeFile(dsl, 'SELECT * FROM recorded_scope');
  const record = async (data) =>
    recordQuery({ datasetId: 'local', source: 'tickets', dsl, evidence }, async () => result(data));
  const { queryId } = await record([
    { id: 'A', v: 11 },
    { id: 'B', v: 13 },
  ]);
  const field = { source: 'tickets', fact: { op: 'value', field: 'v', by: 'id', key: 'B' } };
  const check = async (binding, id = queryId) => {
    await writeFile(spec, JSON.stringify({ sources: { tickets: { queryId: id } }, claims: { summary: binding } }));
    return checkReport({ evidence, spec });
  };
  assert.match((await check(field)).claims.summary, /B.*13/);
  await assert.rejects(check({ source: 'tickets', fact: { op: 'value', field: 'v' } }), /Select one entity/);
  await assert.rejects(check(field, '../bad'), /queryId/);
  await assert.rejects(check({ ...field, source: 'missing' }), /Unknown source/);
  await assert.rejects(check({ ...field, fact: { ...field.fact, field: 'missing' } }), /Missing field/);
  for (const invalid of [{ text: 'Total {{v}}' }, { rowIndex: 1 }, { assert: [] }, { score: 1 }]) {
    await assert.rejects(check({ ...field, ...invalid }), /structured fact/);
  }
  await writeFile(spec, JSON.stringify({ summary: { queryId, text: 'Total {{v}}' } }));
  await assert.rejects(checkReport({ evidence, spec }), /sources and claims/);
  for (const ok_total of [false, null, 1]) {
    const bad = await record([
      { id: 'A', v: 1, ok_total },
      { id: 'B', v: 8, ok_total: true },
    ]);
    await assert.rejects(check(field, bad.queryId), /ok_total/);
  }
  const orig = JSON.parse(await readFile(join(evidence, queryId + '.json'), 'utf8'));
  orig.sql = 'SELECT 99';
  await writeFile(join(evidence, queryId + '.json'), JSON.stringify(orig));
  await assert.rejects(queryIndex(evidence), /changed or is invalid/);
  await assert.rejects(check(field), /changed or is invalid/);
});

test('an unflagged query can supply both the report and its exact rebuild', async (t) => {
  const dir = await scratch(t);
  const dsl = join(dir, 'data.sql'),
    spec = join(dir, 'report.json'),
    html = join(dir, 'report.html');
  await writeFile(dsl, 'SELECT id, v FROM tickets');
  const { queryId } = await recordQuery({ datasetId: 'local', source: 'tickets', dsl, evidence: dir }, async () =>
    result([
      { id: 'A', v: 25 },
      { id: 'B', v: 40 },
    ])
  );
  const report = {
    title: '查数',
    sourceNote: '工单',
    sources: { sales: { queryId } },
    claims: { count: { source: 'sales', fact: { op: 'value', field: 'v', by: 'id', key: 'A' } } },
    sections: [
      {
        heading: '明细',
        blocks: [{ claim: 'count' }, { visual: { source: 'sales', type: 'bar', x: 'id', y: 'v', caption: '工单量' } }],
      },
    ],
  };
  await writeFile(spec, JSON.stringify(report));
  await writeFile(html, await renderReport(report, dir));
  const audit = await checkReport({ spec, evidence: dir, html });
  assert.equal(audit.checks.artifact, 'matched');
  assert.match(audit.claims.count, /25/);
  assert.deepEqual(
    (await queryIndex(dir)).map(({ columns, returnedRows }) => [columns, returnedRows]),
    [[['id', 'v'], 2]]
  );
});

test('static HTML checks require exact quoted values and unique IDs and captions', () => {
  const check = (html) => verifyHTML(html, { summary: 'Total 25 tickets' });
  const claims = '<p>Total <b>25</b> tickets</p>';
  const table = '<table><caption>Queue results</caption><tr><td>Billing</td></tr></table>';
  assert.deepEqual(check(claims + table + table).issues, []);
  assert.throws(() => check(claims + '<i id="trend"></i><div id="trend"></div>'), /Duplicate HTML id/);
  assert.throws(
    () => check(claims + table.replace('</caption>', '</caption><caption>Repeated</caption>')),
    /Duplicate HTML table caption/
  );
  assert.throws(() => check('<script>Total 25 tickets</script>'), /missing or changed/);
  const quoted = { end: '(total) 25', start: '25 items' };
  assert.deepEqual(verifyHTML('(total) 25. 25 items', quoted).issues, []);
  for (const wrong of [
    '(total) 250. 25 items',
    '(total) 25.7. 25 items',
    '(total) 25. -25 items',
    '(total) 25. 125 items',
    '(total) 25. 1,025 items',
  ]) {
    assert.throws(() => verifyHTML(wrong, quoted), /missing or changed/);
  }
});

test('Equal rates and constrained transfers retain actual limits instead of fabricated thresholds', () => {
  const data = [
    { segment: 1, n0: 1, d0: 4, n1: 2, d1: 4 },
    { segment: 2, n0: 2, d0: 4, n1: 2, d1: 4 },
  ];
  const at = (target) => transfer(result(data), { from: 1, to: 2, target });
  assert.equal(at(0.5).shiftPP, 0);
  assert.equal(at(0.6).requiredSharePct, null);
  assert.equal(at(0.6).maxRatePct, 50);
  assert.throws(() => at(95), /rates/);
  assert.throws(() => transfer(result(data), { from: 1, to: 1, target: 0.8 }), /distinct/);
});

test('custom measure labels retain compound units and chart failures keep accessible fallback data', async () => {
  const { resolveFact } = await import('../skills/ava/scripts/facts.mjs');
  const { mount } = await import('../skills/ava/scripts/report/report.mjs');
  assert.throws(
    () =>
      resolveFact(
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
  const { mount } = await import('../skills/ava/scripts/report/report.mjs');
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
