import test from 'node:test';
import assert from 'node:assert/strict';

import { plan } from '../skills/ava/scripts/plan.mjs';
import { factText, resolveFact } from '../skills/ava/scripts/facts.mjs';
import { projection, chartContext, transferView } from '../skills/ava/scripts/method.mjs';
import { mix } from '../skills/ava/scripts/analyze.mjs';
import { renderResolvedReport } from '../skills/ava/scripts/report.mjs';

const inspect = (columns, sampleRows) => plan({ models: [{ name: 'input', columns, sampleRows }] })[0];
const col = (name, role, type = 'INTEGER') => ({ name, type, role });

test('declared roles survive misleading names, non-English columns and permutations', () => {
  const columns = [
    col('run id', 'period', 'VARCHAR'),
    col('month', 'dimension'),
    col('cohort_code', 'numerator'),
    col('指標級別', 'denominator'),
  ];
  const row = { 'run id': '2024-05', month: 3, cohort_code: 11, 指標級別: 20 };
  for (const schema of [columns, [...columns].reverse()]) {
    const p = inspect(schema, [row]);
    assert.deepEqual(p.mapping, {
      mode: 'rate',
      period: 'run id',
      group: 'month',
      numerator: 'cohort_code',
      denominator: '指標級別',
    });
    const unsupported = inspect(schema, [{ ...row, cohort_code: 21 }]);
    assert.equal(unsupported.mapping, undefined);
    assert.equal(unsupported.sample.unsupportedRates, 1);
  }
  const plain = [col('period', undefined, 'VARCHAR'), col('experiment_duration', 'measure')];
  assert.equal(inspect(plain).scene, 'series');
  assert.equal(inspect(plain).mapping.value, 'experiment_duration');
});

test('ambiguous roles do not pick the first measure or silently fall back to an unrelated scan', () => {
  const keys = [col('period', undefined, 'VARCHAR'), col('item', 'dimension')];
  for (const candidates of [
    [col('numerator'), col('conversions'), col('denominator')],
    [col('a', 'numerator'), col('b', 'numerator'), col('c', 'denominator')],
    [col('a', 'numerator'), col('b', 'denominator', 'VARCHAR')],
    [col('a', 'numerator'), col('other', 'measure')],
  ])
    for (const list of [candidates, [...candidates].reverse()])
      assert.equal(inspect([...keys, ...list]).mapping, undefined);
});

test('percentage points and unit conflicts do not depend on bracket width or source language', async () => {
  const f = { op: 'change', before: 'before', field: 'after' };
  const rows = [{ before: 5, after: 7, ok_units: true }];
  for (const [before, after] of [
    ['Before (%)', 'After (%)'],
    ['初期（％）', '終了 (%)'],
  ]) {
    const text = factText(rows, f, {}, { before, after });
    assert.match(text, /5%.*7%.*2 个百分点/);
    assert.doesNotMatch(text, /40%/);
  }
  assert.throws(() => factText(rows, f, {}, { before: 'Old (kg)', after: 'New (g)' }), /same units/);
  const p = await projection({ labels: { before: 'first', after: 'second' } }, rows);
  assert.equal(p.data[0].before, 5);
});

test('rank cutoffs include ties in any population, including when no support flag is needed', () => {
  const rows = [
    { k: 'k1', v: 2 },
    { k: 'k2', v: 2 },
    { k: 'k3', v: 1 },
  ].map((x) => ({ ...x, ok_scope: true }));
  for (const op of ['argmax', 'topn']) {
    const f = { op, by: 'k', field: 'v', ...(op === 'topn' ? { n: 1 } : {}) };
    for (const data of [rows, [...rows].reverse(), rows.map((r) => ({ ...r, sufficient_screening_support: true }))]) {
      const out = resolveFact(data, f);
      assert.ok(
        out.text.includes('k1') && out.text.includes('k2') && out.text.includes('并列') && !out.text.includes('k3')
      );
      assert.equal(out.rowIndex, null);
    }
  }
});

test('calendar facts use the declared index and retain the original selected member', () => {
  const data = [12, 10, 11].map((i) => ({ k: 't' + i, tick: i, v: i, base: 10, ok_grid: true }));
  const f = { op: 'cross', by: 'k', field: 'v', against: 'base', test: 'gt', order: 'tick' };
  assert.equal(resolveFact(data, f).rowIndex, 2);
  assert.deepEqual(
    data.map((r) => r.tick),
    [12, 10, 11]
  );
  assert.throws(() => resolveFact(data.slice(0, 2), f), /calendar/);
  assert.throws(() => resolveFact([...data, { ...data[1], k: 'other' }], f), /calendar/);
});

test('fixed-rate reallocations preserve quantities under relabeling, with optional physical units', () => {
  const counts = [
    ['α', 3, 10],
    ['β', 7, 10],
    ['other', 4, 10],
  ].map(([segment, n1, d1]) => ({ segment, n0: n1, d0: d1, n1, d1 }));
  const result = mix({ data: counts }, { data: [{ n0: 14, d0: 30, n1: 14, d1: 30 }] });
  const options = { from: 'α', to: 'β', target: 0.5, capacity: 0.6, discrete: true };
  const plain = transferView(result, options, counts);
  const material = transferView(result, { ...options, unit: '件' }, [...counts].reverse());
  assert.deepEqual(material.data, plain.data);
  assert.equal(material.data[0].requiredUnits, 3);
  assert.doesNotMatch(JSON.stringify(plain.labels), /流量|（次）/);
  assert.match(material.labels.requiredUnits, /件/);
  assert.throws(() => transferView(result, { ...options, unit: '%' }, counts), /unit/);
});

test('comparison notes use actual role values, not example groups', () => {
  const rows = [
    {
      stratum: 'Z',
      n_a: 1,
      d_a: 4,
      n_b: 2,
      d_b: 4,
      overall_difference: 25,
      standardized_rate_a: 25,
      standardized_rate_b: 50,
      exposure_a: '工程',
      exposure_b: '运维',
      ok_rates: true,
    },
  ];
  const context = chartContext({ method: 'association/simpsons-paradox', data: rows }, 2);
  assert.match(context.note, /运维.*减.*工程/);
  assert.throws(
    () =>
      chartContext({ method: 'association/simpsons-paradox', data: [...rows, { ...rows[0], exposure_b: '其他' }] }, 2),
    /role/
  );
});

async function display(data, visual) {
  return renderResolvedReport(
    {
      title: '核算',
      claims: {},
      sections: [{ heading: '证据', visual: { source: 'x', caption: '结果', ...visual } }],
      sourceNote: '复算',
    },
    { claims: {}, project: async () => ({ data, labels: {}, visual: {} }), audited: new Map() },
    { validate: (x) => x }
  );
}

test('a custom waterfall cannot pass a wrong balance by changing the measurement scale', async () => {
  const spec = { type: 'waterfall', start: 'opening', steps: ['step'], end: 'closing' };
  for (const factor of [1, 1e-14, 1e8]) {
    const row = { opening: 2 * factor, step: 3 * factor, closing: 5 * factor, ok_grain: true };
    await display([row], spec);
    await assert.rejects(display([{ ...row, closing: 4 * factor }], spec), /reconcile/);
  }
});

test('single-row field layout works for ordinary projections with arbitrary units', async () => {
  const visual = { type: 'table', columns: ['k', 'value'], layout: 'fields' };
  const row = { k: 'W-1', value: 27, ok_unique: true };
  const html = await display([row], visual);
  assert.match(html, /<td>value<\/td><td>27<\/td>/);
  await assert.rejects(display([row, { ...row, k: 'W-2' }], visual), /one row/);
});

test('mixed keys that look identical in a report cannot become two distinct ranked members', () => {
  const rows = [
    { k: 7, v: 3, ok_key: true },
    { k: '7', v: 5, ok_key: true },
  ];
  assert.throws(() => factText(rows, { op: 'rank', by: 'k', key: 7, field: 'v' }), /member/i);
});

test('multiple dates never silently select one as the observation window, and text diagnostics use values', () => {
  const fields = [
    col('recorded_on', undefined, 'DATE'),
    col('archived_on', undefined, 'DATE'),
    col('量', undefined, 'VARCHAR'),
    col('price_code', 'dimension', 'VARCHAR'),
  ];
  for (const columns of [fields, [...fields].reverse()]) {
    const p = inspect(columns, [
      { recorded_on: '2019-03-07', archived_on: '2019-04-20', 量: '2.46', price_code: '003' },
    ]);
    assert.equal(p.period, undefined);
    assert.equal(p.mapping, undefined);
    assert.deepEqual(p.sample.numericText, ['量']);
    assert.ok(!JSON.stringify(p).includes('2.46'));
  }
});
