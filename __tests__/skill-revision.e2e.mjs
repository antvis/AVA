import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { answer } from '../skills/ava/scripts/analyze.mjs';
import { checkEvidence, recordQuery } from '../skills/ava/scripts/evidence.mjs';
import { renderReport } from '../skills/ava/scripts/report.mjs';

const field = '均价（元）';
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ava-revision-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const save = async (name, v) => {
    const p = join(dir, name);
    await writeFile(p, typeof v === 'string' ? v : JSON.stringify(v));
    return p;
  };
  const record = async (
    value,
    datasetId = 'd1',
    extra = {},
    sql = 'SELECT avg(price) AS "均价（元）", count(*)>0 AS ok_count FROM data'
  ) => {
    const dsl = await save('query.sql', sql);
    const result = await recordQuery({ datasetId, evidence: dir, dsl, source: 'price.csv', ...extra }, async () => ({
      schema: [{ name: field }, { name: 'ok_count' }],
      data: [{ [field]: value, ok_count: true }],
    }));
    return result.queryId;
  };
  const spec = (a, b = a) => ({
    title: '均价',
    sources: { x: { queryId: a }, y: { queryId: b } },
    claims: { avg: { source: 'x', fact: { op: 'value', field } } },
    summary: ['avg'],
    sections: [{ heading: '明细', visual: { source: 'y', type: 'table', columns: [field], caption: '当期均价' } }],
    sourceNote: '价格表',
  });
  const verify = async (s, previous) =>
    checkEvidence({
      spec: await save('spec.json', s),
      evidence: dir,
      html: await save('report.html', await renderReport(s, dir)),
      previous: previous && (await save('previous.json', previous)),
    });
  return { dir, save, record, spec, verify };
}
test('a paragraph can explain a complete verified sentence and track it through revisions', async (t) => {
  const { record, spec, dir, verify } = await fixture(t);
  const previous = spec(await record(8));
  previous.sections[0].blocks = [{ text: ['以当期成交为准。', '@avg', '销量变化也会影响总额。<br>'] }];
  delete previous.sections[0].visual;
  const next = structuredClone(previous);
  next.sources.x.queryId = await record(12);
  const result = await verify(next, previous);
  assert.deepEqual(result.revision.changedSections, [1]);
  assert.ok(result.review.some((r) => r.text === '销量变化也会影响总额。<br>'));
  assert.match(await renderReport(next, dir), /<p>以当期成交为准。均价为 12 元。销量变化也会影响总额。&lt;br&gt;<\/p>/);
  next.sections[0].blocks[0].text = ['@unknown'];
  await assert.rejects(renderReport(next, dir), /Unknown claim/);
  next.sections[0].blocks[0].text = [];
  await assert.rejects(renderReport(next, dir), /Empty paragraph/);
});
test('summary text keeps facts live, flags explanations and identifies header-only revisions', async (t) => {
  const { record, spec, dir, verify } = await fixture(t);
  const old = spec(await record(8));
  old.sections = [{ heading: '计价口径', note: '仅统计已付款订单。' }];
  old.summary = [{ text: ['@avg', '复核规格 <A>。'] }];
  const updated = structuredClone(old);
  updated.sources.x.queryId = await record(12);
  const result = await verify(updated, old);
  assert.equal(result.revision.changedHeader, true);
  assert.deepEqual(result.revision.changedSections, []);
  assert.ok(result.review.some((r) => r.role === 'summary[0].text[1]' && r.text === '复核规格 <A>。'));
  assert.match(await renderReport(updated, dir), /<li>均价为 12 元。复核规格 &lt;A&gt;。<\/li>/);
  assert.equal((await verify(updated, updated)).revision.changedHeader, false);
  for (const item of [{ text: [] }, { text: ['@missing'] }, { text: '解释', claim: 'avg' }, 'missing']) {
    await assert.rejects(renderReport({ ...updated, summary: [item] }, dir), /Empty paragraph|Unknown claim|summary/);
  }
});
test('one rounding rule for statements, tables, direct answers and both signs at decimal ties', async (t) => {
  const { record, spec, dir } = await fixture(t);
  for (const [input, expected] of [
    [2.675, '2.68'],
    [-1.005, '-1.01'],
    [0.0001, '0.0001'],
    [1.125, '1.13'],
  ]) {
    const s = spec(await record(input));
    const html = await renderReport(s, dir);
    assert.ok(html.includes('均价为 ' + expected + ' 元。') && html.includes('<td>' + expected + '</td>'), input);
    assert.equal(answer({ data: [{ price: input, ok_count: true }] }, '{{price}}', { decimals: 2 }), expected);
  }
});
test('a table cannot silently use a newer snapshot, intentional comparisons label both versions', async (t) => {
  const { record, spec, dir, verify } = await fixture(t);
  const old = await record(8),
    refreshed = await record(11, 'd2');
  const s = spec(old, refreshed);
  await assert.rejects(renderReport(s, dir), /snapshot/i);
  s.sources.x.snapshotLabel = '初报';
  await assert.rejects(renderReport(s, dir), /snapshot/i);
  s.sources.y.snapshotLabel = '初报';
  await assert.rejects(renderReport(s, dir), /snapshot/i);
  s.sources.y.snapshotLabel = '复报';
  const html = await renderReport(s, dir);
  assert.match(html, /初报[^<]*均价为 8 元/);
  assert.match(html, /复报[^<]*当期均价/);
  assert.equal((await verify(s)).checks.artifact, 'matched');
});
test('scope and detail cannot use unrelated source versions, distinct local paths remain distinct', async (t) => {
  const { record, spec, dir } = await fixture(t);
  const a = await record(8, 'd', { snapshot: 'v1' });
  const b = await record(11, 'd', { snapshot: 'v2' });
  await assert.rejects(renderReport(spec(a, b), dir), /snapshot/i);
  const scoped = spec(a);
  scoped.sources.x.scope = { queryId: await record(8, 'd', { snapshot: 'v2' }, 'SELECT * FROM totals'), by: field };
  await assert.rejects(renderReport(scoped, dir), /snapshot/i);
  const c = await record(3, 'd3', { sourceId: 'other-path' });
  const d = await record(4, 'd4', { sourceId: 'second-path' });
  await renderReport(spec(c, d), dir);
});
test('revision checks distinguish unchanged evidence, new calculations and a stale definition', async (t) => {
  const { record, spec, verify } = await fixture(t);
  const q = await record(8);
  const base = spec(q);
  base.sources.x.basis = '支付口径 v1';
  const style = { ...base, title: '新版标题' };
  const unchanged = await verify(style, base);
  assert.deepEqual(unchanged.revision.newQueries, []);
  assert.deepEqual(unchanged.revision.changedClaims, []);
  assert.deepEqual(unchanged.revision.supersededClaims, []);
  const stale = structuredClone(base);
  stale.sources.x.basis = '扣退款 v2';
  await assert.rejects(verify(stale, base), /basis/);
  const next = await record(6, 'd1', {}, 'SELECT avg(net) FROM net_sales');
  stale.sources.x.queryId = next;
  await assert.rejects(verify(stale, base), /basis/);
  const direct = structuredClone(stale);
  delete direct.sources.y;
  const [section] = direct.sections;
  section.blocks = [{ visual: { queryId: q, type: 'table', columns: [field], caption: '当期均价' } }];
  delete section.visual;
  await assert.rejects(verify(direct, base), /basis/);
  stale.sources.y.queryId = next;
  const revised = await verify(stale, base);
  assert.deepEqual(revised.revision.newQueries, [next]);
  assert.deepEqual(revised.revision.changedClaims, ['avg']);
  assert.deepEqual(revised.revision.supersededClaims, [
    { id: 'avg', previous: unchanged.claims.avg, current: revised.claims.avg },
  ]);
  assert.match(revised.revision.supersededClaims[0].previous, /8/);
  assert.match(revised.revision.supersededClaims[0].current, /6/);
  assert.deepEqual(revised.revision.changedSources, ['x', 'y']);
  assert.deepEqual(revised.revision.changedSections, [1]);
});
test('an explicit snapshot cannot alias a session identifier', async (t) => {
  const { record, spec, dir } = await fixture(t);
  const a = await record(8, 'd1');
  const b = await record(11, 'd2', { snapshot: 'd1' }, 'SELECT avg(price) FROM prices_v2');
  await assert.rejects(renderReport(spec(a, b), dir), /snapshot/i);
});
test('a caption references its own evidence and displays the snapshot label once', async (t) => {
  const { record, spec, dir } = await fixture(t);
  const s = spec(await record(8, 'd1'), await record(11, 'd2'));
  s.sources.x.snapshotLabel = '初报';
  s.sources.y.snapshotLabel = '复报';
  s.summary = [];
  s.sections[0].visual.caption = '@avg';
  await assert.rejects(renderReport(s, dir), /caption/i);
  s.sections[0].visual.source = 'x';
  const html = await renderReport(s, dir);
  assert.match(html, /<figcaption>【初报】均价为 8 元。<\/figcaption>/);
});
test('same-session identical SQL with a different value needs a frozen snapshot', async (t) => {
  const { record, spec, dir } = await fixture(t);
  await assert.rejects(renderReport(spec(await record(11), await record(15)), dir), /snapshot/i);
});

test('statistical claims recompute the entire family from the stored counts before selecting a row', async (t) => {
  const { dir, save, verify } = await fixture(t);
  const data = [
    { segment: '甲', successes: 300, eligible: 500, reference_successes: 250, reference_eligible: 500, ok_valid: true },
    {
      segment: '乙',
      successes: 1,
      eligible: 1,
      reference_successes: 1,
      reference_eligible: 10,
      sufficient_screening_support: false,
      ok_valid: true,
    },
  ];
  const dsl = await save('counts.sql', 'SELECT * FROM counts');
  const { queryId } = await recordQuery({ datasetId: 'cohort', source: 'holdout', dsl, evidence: dir }, async () => ({
    schema: Object.keys(data[0]).map((name) => ({ name })),
    data,
  }));
  const binding = { source: 'test', view: 'statistics' };
  const s = {
    title: '复验',
    summary: ['effect'],
    sources: { test: { queryId, statistics: { mode: 'independent', familySize: 2, minimumPP: 5 } } },
    claims: { effect: { ...binding, fact: { op: 'value', by: 'segment', key: '甲', field: 'differencePP' } } },
    sections: [{ heading: '分组比较', visual: { ...binding, caption: '两组独立' } }],
    sourceNote: '合成数据',
  };
  const checked = await verify(s);
  assert.match(checked.claims.effect, /10 个百分点/);
  assert.equal(checked.queryCount, 1);
  const html = await renderReport(s, dir);
  for (const word of ['逐项 95%', '接触或跨越', '样本不足', '0.0037']) assert.ok(html.includes(word), word);
  const misleading = structuredClone(s);
  misleading.sections[0].visual.select = { by: 'segment', key: '乙' };
  misleading.sections[0].visual.caption = '@effect';
  await assert.rejects(renderReport(misleading, dir), /different members/);
  const next = structuredClone(s);
  next.sources.test.statistics.minimumPP = 2;
  const rechecked = await verify(next, s);
  assert.deepEqual(rechecked.revision.newQueries, []);
  assert.deepEqual(rechecked.revision.changedSections, [1]);
  assert.ok((await renderReport(next, dir)).includes('高于'));
  next.sources.test.statistics.familySize = 1;
  await assert.rejects(renderReport(next, dir), /planned comparison/);
  s.claims.effect.fact.key = '乙';
  s.claims.effect.fact.field = 'holmP';
  await assert.rejects(renderReport(s, dir), /finite/);
});

test('retired statements are distinct from a previous result that cannot be replayed', async (t) => {
  const { record, spec, verify } = await fixture(t);
  const q = await record(8),
    old = spec(q);
  const next = spec(q);
  next.claims = { renamed: next.claims.avg };
  next.summary = ['renamed'];
  const result = await verify(next, old);
  assert.deepEqual(result.revision.supersededClaims, [{ id: 'avg', previous: result.claims.renamed, current: null }]);
  const missing = spec('q_' + 'f'.repeat(64));
  const replay = await verify(next, missing);
  assert.equal(replay.revision.supersededClaims, null);
  assert.equal(replay.checks.artifact, 'matched');
});
