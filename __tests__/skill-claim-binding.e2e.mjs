import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { checkEvidence, recordQuery } from '../skills/ava/scripts/evidence.mjs';
import { renderReport } from '../skills/ava/scripts/report.mjs';
import { factText } from '../skills/ava/scripts/facts.mjs';

async function setup(t, data, by) {
  const evidence = await mkdtemp(join(tmpdir(), 'ava-identity-'));
  t.after(() => rm(evidence, { recursive: true, force: true }));
  const save = async (name, str) => {
    const path = join(evidence, name);
    await writeFile(path, str);
    return path;
  };
  const record = async (name, rows) => {
    const dsl = await save(name + '.sql', 'SELECT * FROM ' + name);
    return (
      await recordQuery({ evidence, dsl, source: 'sales', datasetId: 'd' }, async () => ({
        data: rows,
        schema: Object.keys(rows[0]).map((name) => ({ name })),
      }))
    ).queryId;
  };
  const sales = { queryId: await record('sales', data) };
  if (by)
    sales.scope = {
      by,
      queryId: await record(
        'population',
        data.map((r) => ({ [by]: r[by], ok_members: true }))
      ),
    };
  const visual = {
    type: 'table',
    source: 'sales',
    columns: Object.keys(data[0]).filter((k) => !k.startsWith('ok_')),
    caption: '@claim',
  };
  const spec = {
    title: '核对',
    sources: { sales },
    claims: { claim: { source: 'sales' } },
    sections: [{ heading: '明细', visual }],
    sourceNote: '合成数据',
  };
  const run = async (fact) => {
    spec.claims.claim.fact = fact;
    const html = await renderReport(spec, evidence);
    const result = await checkEvidence({
      evidence,
      html: await save('report.html', html),
      spec: await save('spec.json', JSON.stringify(spec)),
    });
    return { html, ...result };
  };
  return { spec, visual, run };
}
const shops = [
  { code: 'B', store: '西店', sales: 200, ok_keys: true },
  { code: 'A', store: '东店', sales: 1000, ok_keys: true },
];

test('a point caption and a mark must identify the same observation, group and measure', async (t) => {
  const { visual, run } = await setup(t, [
    { id: 'a', day: '周四', shift: '早班', minutes: 6, other: 18, ok_grid: true },
    { id: 'b', day: '周四', shift: '晚班', minutes: 18, other: 18, ok_grid: true },
    { id: 'c', day: '周五', shift: '早班', minutes: 6, other: 8, ok_grid: true },
    { id: 'd', day: '周五', shift: '晚班', minutes: 8, other: 8, ok_grid: true },
  ]);
  const fact = { op: 'value', by: 'id', key: 'b', field: 'minutes' };
  delete visual.columns;
  Object.assign(visual, { type: 'line', x: 'day', y: 'minutes', group: 'shift' });
  for (const mark of [{ x: '周五', group: '晚班' }, { x: '周四', group: '早班' }]) {
    visual.mark = mark;
    await assert.rejects(run(fact), /caption and mark/i);
  }
  visual.mark = { x: '周四', group: '晚班' };
  visual.y = 'other';
  await assert.rejects(run(fact), /caption and mark/i);
  visual.y = 'minutes';
  const manual = await run(fact);
  visual.mark = true;
  const auto = await run(fact);
  assert.equal(auto.html, manual.html);
  assert.equal(auto.checks.artifact, 'matched');
  assert.match(auto.html, /晚班 · 周四 · 18/);
  assert.match(auto.html, /"time":"周五","value":8,"group":"晚班"/);
  assert.match((await run({ ...fact, key: 'd' })).html, /晚班 · 周五 · 8/);
});

test('a caption can follow a ranked subject across wide series, without inventing a winner for a tie', async (t) => {
  const { visual, run } = await setup(t, shops.map((s) => ({ ...s, prior: 200 })), 'store');
  delete visual.columns;
  Object.assign(visual, { type: 'column', x: 'code', y: 'prior', series: ['prior', 'sales'], mark: true });
  const fact = { op: 'argmax', by: 'store', field: 'sales' };
  const { html } = await run(fact);
  assert.match(html, /sales · A · 1000/);
  assert.match(html, /<mark>1000<\/mark>/);
  await assert.rejects(run({ ...fact, field: 'prior' }), /single observation/i);
  visual.mark = { x: 'A', group: 'prior' };
  await assert.rejects(run(fact), /caption and mark/i);
  visual.mark = true;
  visual.caption = '合成示例';
  await assert.rejects(run(fact), /single observation/i);
});

test('a caption and selection resolve to the same row even with different keys or an inferred winner', async (t) => {
  const { visual, run } = await setup(t, shops, 'store');
  for (const fact of [
    { op: 'value', field: 'sales', by: 'store', key: '东店' },
    { op: 'argmax', field: 'sales', by: 'store' },
  ]) {
    visual.select = { by: 'code', key: 'B' };
    await assert.rejects(run(fact), /different members/);
    visual.select.key = 'A';
    const { checks, html } = await run(fact);
    assert.equal(checks.artifact, 'matched');
    assert.ok(html.includes('东店') && !html.includes('西店'));
  }
});

const small = [
  { segment: 'A', group_n: 1, reference_n: 100, gap: 90, sufficient_screening_support: false, ok_scope: true },
  { segment: 'B', group_n: 50, reference_n: 51, gap: -1.76, sufficient_screening_support: true, ok_scope: true },
  { segment: 'C', group_n: 50, reference_n: 51, gap: -1.76, sufficient_screening_support: true, ok_scope: true },
];
const max = { op: 'argmax', by: 'segment', field: 'gap' };
test('ranking retains full reconciliation but only qualifies supported members and preserves ties', async (t) => {
  const { spec, run } = await setup(t, small, 'segment');
  spec.sections = [{ heading: '筛选', claims: ['claim'] }];
  const { claims, scopes } = await run(max);
  assert.equal(scopes.sales.count, 3);
  assert.match(claims.claim, /B、C.*并列/);
  assert.match(claims.claim, /样本不足.*1/);
  assert.ok(!claims.claim.includes('90'));
  assert.throws(() => factText(small, { ...max, op: 'rank', key: 'A' }), /support/i);
  assert.throws(
    () =>
      factText(
        small.map((r) => ({ ...r, sufficient_screening_support: false })),
        max
      ),
    /support/i
  );
  assert.throws(() => factText([...small, { segment: 'D', gap: 25, ok_scope: true }], max), /support/i);
});
test('observed ranks are marked as descriptive together with the unsupported member and both denominators', () => {
  for (const op of ['rank', 'topn', 'argmax']) {
    const result = factText(small, {
      ...max,
      op,
      population: 'observed',
      ...(op === 'rank' ? { key: 'A' } : op === 'topn' ? { n: 1 } : {}),
    });
    assert.match(result, /A.*90/);
    assert.match(result, /本组 1.*对照 100.*仅供描述/);
  }
  assert.match(factText(small, { ...max, op: 'value', key: 'A' }), /本组 1.*对照 100.*仅供描述/);
  assert.throws(
    () => factText(shops, { op: 'argmax', field: 'sales', by: 'code', population: 'eligible' }),
    /support/i
  );
});
test('a custom view selecting an unsupported member cannot lose the sample warning', async (t) => {
  const { spec, visual, run } = await setup(t, small, 'segment');
  spec.summary = ['claim'];
  visual.select = { by: 'segment', key: 'A' };
  visual.columns = ['segment', 'gap'];
  visual.caption = '本期观测';
  const { html } = await run({ ...max, op: 'value', key: 'A' });
  assert.match(html, /<figure>.*本组 1.*对照 100.*仅供描述.*<table>/s);
});

test('a statistical summary carries its decision limit even without a table', async (t) => {
  const counts = [
    { segment: '北', successes: 300, eligible: 500, reference_successes: 250, reference_eligible: 500, ok_units: true },
  ];
  const { spec, run } = await setup(t, counts);
  spec.sources.sales.statistics = { mode: 'independent', familySize: 1, minimumPP: 5 };
  spec.claims.claim.view = 'statistics';
  spec.sections = [{ heading: '复验', claims: ['claim'] }];
  const { claims } = await run({ op: 'value', by: 'segment', key: '北', field: 'differencePP' });
  assert.match(claims.claim, /10 个百分点.*95%.*3.83.*16.06.*5 个百分点/);
});

test('unresolved outcomes stay separate from confidence limits and can change the decision on revision', async (t) => {
  const data = [
    {
      segment: '现场',
      successes: 40,
      eligible: 100,
      pending: 10,
      reference_successes: 36,
      reference_eligible: 100,
      reference_pending: 6,
      ok_units: true,
    },
  ];
  const { spec, visual, run } = await setup(t, data);
  spec.sources.sales.statistics = { mode: 'bounds', familySize: 1, minimumPP: 8 };
  spec.claims.claim.view = 'statistics';
  spec.summary = ['claim'];
  visual.view = 'statistics';
  delete visual.columns;
  delete visual.type;
  visual.caption = '已知分母不变';
  const fact = { op: 'value', by: 'segment', key: '现场', field: 'upperPP' };
  const { claims, html } = await run(fact);
  assert.match(claims.claim, /14 个百分点.*8 个百分点.*待定/);
  assert.match(html, /差值下界.*差值上界/s);
  assert.match(html, /<td>最终差值下界（个百分点）<\/td><td>-2<\/td>/);
  assert.match(html, /<td>最终差值上界（个百分点）<\/td><td>14<\/td>/);
  visual.columns = ['segment', 'upperPP'];
  const compact = (await run(fact)).html;
  assert.match(compact, /<th scope="col">最终差值上界/);
  assert.doesNotMatch(compact, /class="fields"/);
  delete visual.columns;
  assert.doesNotMatch(html, /95%|Holm/);
  spec.sources.sales.statistics.minimumPP = 15;
  assert.match((await run(fact)).claims.claim, /不可达/);
});
