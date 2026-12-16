// Execute the published templates. Use the same validator as the built CLI, without spawning it per plot.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { DuckDBInstance } from '@duckdb/node-api';

import { vizInputSchema } from '../lib/contracts/visualize.js';
import { methodSQL } from '../skills/ava/scripts/method.mjs';
import { recordQuery, resolveEvidence } from '../skills/ava/scripts/evidence.mjs';
import { renderResolvedReport } from '../skills/ava/scripts/report/report.mjs';

import groupA from './helpers/ava-methods-a.mjs';
import groupB from './helpers/ava-methods-b.mjs';

const fixtures = [...groupA, ...groupB];
const methods = new URL('../skills/ava/references/methods/', import.meta.url);
const scriptCases = [
  {
    name: 'trend/trajectories',
    params: { period: 'year', measures: ['a', 'b'], window: 1 },
    data: [10, 12, 15].map((a, i) => ({ year: 2020 + i, a, b: 20 })),
    verify: (result) =>
      assert.deepEqual(
        result.metrics.map((r) => r.totalPct),
        [50, 0]
      ),
  },
  {
    name: 'scenario/reallocation',
    params: { from: 'B', to: 'A', target: 0.83, capacity: 0.8, discrete: true },
    data: [
      { segment: 'A', n1: 10, d1: 10 },
      { segment: 'B', n1: 27, d1: 90 },
    ],
    verify: (result) => assert.equal(result.requiredUnits, 66),
  },
  {
    name: 'statistics/binary-rates',
    params: { mode: 'rate' },
    data: [{ segment: 's', successes: 4, eligible: 10 }],
    verify: (result) => assert.equal(result.data[0].ratePct, 40),
  },
];
test('every published method has an indexed document and an executable fixture', async () => {
  const files = (await readdir(methods, { recursive: true })).filter((p) => p.endsWith('.md'));
  const expected = [...fixtures, ...scriptCases].map((f) => f.name + '.md').sort();
  assert.deepEqual(expected, files.map((p) => p.replaceAll('\\', '/')).sort());
  const index = await readFile(new URL('../analysis.md', methods), 'utf8');
  for (const file of expected) assert.ok(index.includes('(methods/' + file + ')'), file);
});

test('the method command prepares SQL or computes from a checked AVA result', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'ava-method-cli-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const command = fileURLToPath(new URL('../skills/ava/scripts/method.mjs', import.meta.url));
  const run = (name, ...args) =>
    spawnSync(process.execPath, [command, name, 'params.json', ...args], { cwd, encoding: 'utf8' });
  const write = (file, value) => writeFile(join(cwd, file), JSON.stringify(value));
  const sql = fixtures.find((f) => f.detail);
  await write('params.json', sql.params);
  for (const detail of [false, true]) {
    const out = run(sql.name, ...(detail ? ['--detail'] : []));
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout.trim(), await methodSQL(sql.name, sql.params, detail));
  }
  for (const { name, params, data, verify } of scriptCases) {
    await write('params.json', params);
    await write('result.json', { data });
    const out = run(name, '--input', 'result.json');
    assert.equal(out.status, 0, out.stderr);
    verify(JSON.parse(out.stdout));
    await write('result.json', { data, truncated: true });
    assert.match(run(name, '--input', 'result.json').stderr, /Truncated/);
  }
  assert.match(run('../scripts/result', '--input', 'result.json').stderr, /category\/method/);
  assert.match(run(sql.name, '--detail', '--input', 'result.json').stderr, /Usage/);
});

test('a single snapshot suffices for reallocation after independent reconciliation', async (t) => {
  const evidence = await mkdtemp(join(tmpdir(), 'ava-reallocation-'));
  t.after(() => rm(evidence, { recursive: true, force: true }));
  const { data, params: transfer } = scriptCases.find((f) => f.name === 'scenario/reallocation');
  async function save(name, values) {
    const dsl = join(evidence, name + '.sql');
    await writeFile(dsl, 'SELECT * FROM ' + name);
    return (
      await recordQuery({ dsl, evidence, source: 'input', datasetId: 'test' }, async () => ({
        data: values,
        schema: Object.keys(values[0]).map((name) => ({ name })),
      }))
    ).queryId;
  }
  const scope = { queryId: await save('counts', data), by: 'segment', totals: ['n1', 'd1'] };
  const sources = { x: { queryId: await save('results', data), scope, transfer } };
  const claims = { threshold: { source: 'x', view: 'transfer', fact: { op: 'value', field: 'requiredUnits' } } };
  assert.match((await resolveEvidence(evidence, claims, sources)).claims.threshold, /66/);
  scope.queryId = await save('wrong', [data[0], { ...data[1], n1: 28 }]);
  await assert.rejects(resolveEvidence(evidence, claims, sources), /Reconciliation/);
  scope.totals = ['d1'];
  await assert.rejects(resolveEvidence(evidence, claims, sources), /reconciled/);
});

async function execute(cx, sql) {
  const reader = await cx.runAndReadAll(sql);
  const convert = (v) => (typeof v === 'bigint' ? Number(v) : v instanceof Date ? v.toISOString().slice(0, 10) : v);
  return reader.getRowObjectsJS().map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, convert(v)])));
}

for (const f of fixtures)
  test(f.name, async (t) => {
    const db = await DuckDBInstance.create(':memory:'),
      cx = await db.connect();
    const evidence = await mkdtemp(join(tmpdir(), 'ava-method-'));
    t.after(async () => {
      cx.closeSync();
      db.closeSync();
      await rm(evidence, { recursive: true, force: true });
    });
    const sources = {},
      blocks = [];
    const measure = async (source, detail = false) => {
      const sql = await methodSQL(f.name, f.params, detail);
      const data = await execute(cx, sql);
      assert.ok(data.length);
      for (const row of data) {
        const checks = Object.keys(row).filter((k) => k.startsWith('ok_'));
        assert.ok(checks.length && checks.every((k) => row[k] === true), JSON.stringify(row));
      }
      (detail ? f.detail : f.verify)(data);
      const dsl = join(evidence, source + '.sql');
      await writeFile(dsl, sql);
      const { queryId } = await recordQuery({ dsl, evidence, datasetId: 'fixture', source: 'input' }, async () => ({
        data,
        schema: Object.keys(data[0]).map((name) => ({ name })),
      }));
      sources[source] = { queryId, ...(detail ? { detailOf: 'main' } : { method: f.name, params: f.params }) };
      blocks.push({ visual: { source, caption: source } });
      return data;
    };
    const data = await measure('main');
    if (f.detail) await measure('detail', true);
    const bad = await execute(cx, await methodSQL(f.name, { ...f.params, ...f.bad }));
    assert.ok(
      !bad.length || bad.some((r) => Object.keys(r).some((k) => k.startsWith('ok_') && r[k] !== true)),
      'Invalid data or parameters passed'
    );
    const fields = Object.keys(data[0]);
    const by = fields.find(
      (k) =>
        data.every((r) => typeof r[k] === 'string' && r[k].trim()) &&
        new Set(data.map((r) => r[k])).size === data.length
    );
    const field = fields.find((k) => Number.isFinite(data[0][k]) && (by || data.every((r) => r[k] === data[0][k])));
    assert.ok(field, 'No unambiguous numeric fact');
    const fact = { op: 'value', field, ...(by ? { by, key: data[0][by] } : {}) };
    const claims = { result: { source: 'main', fact } };
    const spec = { title: '@result', sources, claims, sections: [{ heading: f.name, blocks }], sourceNote: 'fixture' };
    const plotted = [];
    const validate = (chart) => {
      plotted.push(chart.chartType);
      return vizInputSchema.parse(chart);
    };
    const html = await renderResolvedReport(spec, await resolveEvidence(evidence, claims, sources), { validate });
    assert.ok(html.includes('<table>'));
    assert.doesNotMatch(html, /<details\b|<summary\b|查看图表数据/);
    assert.equal((html.match(/class="fallback"/g) ?? []).length, plotted.length);
    assert.equal(
      (html.match(/class="plot"[^>]+hidden aria-describedby="chart-\d+-values"/g) ?? []).length,
      plotted.length
    );
    const doc = (await readFile(new URL(f.name + '.md', methods), 'utf8')).replaceAll(/\r\n/g, '\n');
    const example = (kind) => JSON.parse(doc.split('```' + kind + '\n')[1].split('\n```')[0]);
    const view = example('ava-view');
    const types = [view.type];
    // These two fixtures have only one event or one pair. A comparison requires more.
    if (!['anomaly/persistent-anomaly', 'association/correlation-matrix'].includes(f.name))
      types.push(...(view.companions ?? []).map((c) => c.type));
    if (f.detail) types.push(example('detail-view').type);
    assert.deepEqual(
      plotted,
      types.filter((type) => type !== 'table')
    );
    if (f.detail) {
      sources.detail.queryId = sources.main.queryId;
      await assert.rejects(
        () => resolveEvidence(evidence, claims, sources).then((r) => r.project({ source: 'detail' })),
        /Detail SQL/
      );
    }
    const examples = example('gpt-vis');
    for (const config of [examples].flat()) vizInputSchema.parse({ chartType: config.type, config });
  });

test('checked counts, periods, units and capacity stay consistent across facts and visuals', async (t) => {
  const db = await DuckDBInstance.create(':memory:'),
    cx = await db.connect();
  const evidence = await mkdtemp(join(tmpdir(), 'ava-rate-'));
  t.after(async () => {
    cx.closeSync();
    db.closeSync();
    await rm(evidence, { recursive: true, force: true });
  });
  const { name: method, params } = fixtures.find((f) => f.name === 'contribution/structural-effect');
  const save = async (sql) => {
    const dsl = join(evidence, 'measure.sql');
    await writeFile(dsl, sql);
    const data = await execute(cx, sql);
    return (
      await recordQuery({ dsl, evidence, datasetId: 'test', source: 'input' }, async () => ({
        data,
        schema: Object.keys(data[0]).map((name) => ({ name })),
      }))
    ).queryId;
  };
  const queryId = await save(await methodSQL(method, params));
  const reference = await save(`SELECT g segment, max(n) filter (p=0) n0, max(n) filter (p=1) n1,
    max(d) filter (p=0) d0,max(d) filter (p=1) d1,count(*)=2 AND count(distinct p)=2 ok_members
    FROM ${params.source_relation} GROUP BY g`);
  const scope = { by: 'segment', queryId: reference, totals: ['n0', 'd0', 'n1', 'd1'] };
  const transfer = { from: 'B', to: 'A', target: 0.83, capacity: 0.8 };
  const sources = { mix: { method, params, queryId, scope, transfer } };
  const before = 'baseline_overall_rate',
    field = 'current_overall_rate';
  const claim = (fact) => ({ source: 'mix', fact });
  const claims = {
    delta: claim({ op: 'change', before, field }),
    fixed: claim({ op: 'value', field: 'fixed_weight_rate' }),
    target: { source: 'mix', view: 'transfer', fact: { op: 'value', field: 'requiredSharePct' } },
  };
  const resolve = () => resolveEvidence(evidence, claims, sources);
  const resolved = await resolve();
  assert.match(resolved.claims.delta, /83%.*37%.*下降 46 个百分点/);
  assert.match(resolved.claims.fixed, /93%/);
  assert.match(resolved.claims.target, /75.71%/);
  const render = (view = {}) =>
    renderResolvedReport(
      {
        claims,
        sources,
        title: '@delta',
        sourceNote: '模拟数据',
        sections: [
          {
            heading: '复核',
            blocks: [
              { claim: 'fixed' },
              { visual: { source: 'mix', caption: '两期对照', ...view } },
              { text: '流量迁移抵消了改善。' },
              { claim: 'target' },
            ],
          },
        ],
      },
      resolved,
      { validate: (spec) => vizInputSchema.parse(spec) }
    );
  assert.match(await render(), /流量迁移抵消了改善/);
  await assert.rejects(render({ unit: '销售额（元）' }), /unit conflicts/);
  await assert.rejects(
    render({ type: 'waterfall', steps: ['total_mix_effect', 'total_within_effect'] }),
    /steps conflicts/
  );
  await assert.rejects(
    render({ type: 'line', x: 'segment', series: ['r0', 'r1'], y: 'r1', unit: '美元' }),
    /unit conflicts/
  );
  await assert.rejects(render({ type: 'table', columns: { r0: '本期比率（%）', r1: '基期比率（%）' } }), /belongs/);
  const change = async (fields) =>
    (await resolveEvidence(evidence, { c: claim({ op: 'change', ...fields }) }, sources)).claims.c;
  await assert.rejects(change({ before: field, field: before }), /period order/);
  await assert.rejects(change({ before: 'w0', field: 'r1', by: 'segment', key: 'A' }), /metric/);
  assert.match(await change({ before: field, field: before, reverse: true }), /反向比较.*上升 46/);
  const original = await resolved.project({ source: 'mix', view: 'transfer' });
  assert.ok(Math.abs(original.data[0].slopePP - 0.7) < 1e-9);
  const scenarioPlot = async (resolved, override = {}) => {
    const charts = [];
    const visual = { source: 'mix', view: 'transfer', caption: '调整方案', ...override };
    const html = await renderResolvedReport(
      { title: '容量', claims: {}, sections: [{ heading: '临界值', blocks: [{ visual }] }], sourceNote: '样本' },
      { claims: {}, project: resolved.project, audited: resolved.audited },
      {
        validate: (cfg) => {
          charts.push(cfg.config);
          return vizInputSchema.parse(cfg);
        },
      }
    );
    assert.match(html, /目标总体率/);
    return charts;
  };
  const [curve] = await scenarioPlot(resolved);
  assert.equal(curve.type, 'line');
  assert.deepEqual(
    curve.data.filter((d) => d.group === '情景总体率（%）').map((d) => d.time),
    ['0', '14', '28', '42', '56', '70']
  );
  assert.deepEqual(
    curve.data.slice(-2).map((d) => d.value),
    [86, 83]
  );
  assert.deepEqual(await scenarioPlot(resolved, { type: 'table' }), []);
  const discrete = await resolveEvidence(
    evidence,
    { units: { source: 'mix', view: 'transfer', fact: { op: 'value', field: 'requiredUnits' } } },
    { mix: { ...sources.mix, transfer: { ...transfer, discrete: true } } }
  );
  const [atLimit] = (await discrete.project({ source: 'mix', view: 'transfer' })).data;
  assert.deepEqual(
    [atLimit.requiredUnits, atLimit.availableUnits, atLimit.rateBeforeRequiredPct, atLimit.rateAtRequiredPct],
    [66, 70, 82.5, 83.2]
  );
  assert.match(discrete.claims.units, /66/);
  const [gaps] = await scenarioPlot(discrete);
  assert.equal(gaps.type, 'bar');
  assert.deepEqual(
    gaps.data.map((d) => [d.category, d.value]),
    [
      ['0', -46],
      ['65', -0.5],
      ['66', 0.2],
      ['70', 3],
    ]
  );
  const limited = { mix: { ...sources.mix, transfer: { ...transfer, capacity: 0.7 } } };
  const alt = await resolveEvidence(evidence, { delta: claims.delta }, limited);
  const [row] = (await alt.project({ source: 'mix', view: 'transfer' })).data;
  assert.deepEqual([row.attainable, row.requiredSharePct, row.maxRatePct], [false, null, 79]);
  const [constrained] = await scenarioPlot(alt);
  assert.deepEqual(
    constrained.data.slice(-2).map((d) => d.value),
    [79, 83]
  );
  await assert.rejects(
    resolveEvidence(evidence, claims, { mix: { ...sources.mix, scope: { ...scope, view: 'metrics' } } }),
    /scope/
  );
  await assert.rejects(resolveEvidence(evidence, claims, { mix: { ...sources.mix, scope: undefined } }), /reconciled/);
  const changed = { ...params, baseline_period: '1' };
  await assert.rejects(resolveEvidence(evidence, claims, { mix: { ...sources.mix, params: changed } }), /Recorded SQL/);
});

test('an empty bin stays visible in a table without inventing a scatter point', async (t) => {
  const db = await DuckDBInstance.create(':memory:'),
    cx = await db.connect();
  t.after(() => {
    cx.closeSync();
    db.closeSync();
  });
  const { name, params } = fixtures.find((f) => f.name === 'association/nonlinear-association');
  const rows = await execute(
    cx,
    await methodSQL(name, { ...params, source_relation: '(values (1,1,1),(2,2,1),(3,9,9),(4,10,9)) t(i,a,b)' })
  );
  assert.equal(rows[1].mean_x, null);
  const { projection } = await import('../skills/ava/scripts/method.mjs');
  const review = [];
  const html = await renderResolvedReport(
    {
      title: '分布',
      sections: [{ heading: '检查覆盖', blocks: [{ visual: { source: 'a', caption: '分箱' } }] }],
      claims: {},
      sourceNote: '样本',
    },
    { claims: {}, project: () => projection({ method: name }, rows), audited: new Map() },
    { review, validate: () => assert.fail('should not draw empty bins') }
  );
  assert.match(html, /empty_bin/);
  assert.ok(review.some((r) => r.display === 'table'));
});

test('stacked charts preserve complete groups, amount units and percentage totals', async () => {
  const rows = [
    ['Q1', 'A', 15],
    ['Q1', 'B', 85],
    ['Q2', 'A', 70],
    ['Q2', 'B', 30],
  ].map(([period, channel, value]) => ({ period, channel, value, ok_counts: true }));
  const render = (type, stack, data, unit) => {
    const visual = { type, stack, x: 'period', y: 'value', group: 'channel', caption: '分渠道', source: 'sales' };
    const spec = {
      title: '渠道构成',
      sourceNote: '合成样本',
      claims: {},
      sections: [{ heading: '季度变化', blocks: [{ visual }] }],
    };
    const project = () => ({ data, labels: { value: '指标（' + unit + '）' }, visual: {} });
    const validate = (chart) => {
      assert.equal(chart.config.stack, true);
      assert.equal(chart.config.group, undefined);
      return vizInputSchema.parse(chart);
    };
    return renderResolvedReport(spec, { claims: {}, project, audited: new Map() }, { validate });
  };
  for (const type of ['bar', 'column', 'area']) {
    assert.match(await render(type, 'percent', rows, '%'), /<table>/);
    const amounts = rows.map((r) => ({ ...r, value: r.value * 3 }));
    assert.match(await render(type, 'amount', amounts, '元'), /<table>/);
    await assert.rejects(render(type, 'percent', amounts, '%'), /sum to 100/);
    await assert.rejects(render(type, 'percent', rows, '元'), /percentage/);
    await assert.rejects(render(type, 'amount', rows.slice(1), '元'), /Incomplete stack/);
  }
});
