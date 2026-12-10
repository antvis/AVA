// Run with node --test __tests__/skill-discovery-report.e2e.mjs (Node 22+).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discover, kinds } from '../skills/ava/scripts/discover.mjs';
import { discoveryPage, figureColors } from '../skills/ava/scripts/insight-view.mjs';
import { createDraft, verifyDraft } from '../skills/ava/scripts/insight-draft.mjs';
import { recordQuery, writeEvidence, queryIndex, verifyHTML } from '../skills/ava/scripts/evidence.mjs';
import { compareIncrements } from '../skills/ava/scripts/compare-increments.mjs';
import { seriesFacts } from '../skills/ava/scripts/series-facts.mjs';
import { chartMarkup } from '../skills/ava/scripts/chart-embed.mjs';

const rows = [
  ['2026-04', 'Billing', 800, 720],
  ['2026-04', 'Tech', 200, 100],
  ['2026-05', 'Billing', 600, 540],
  ['2026-05', 'Tech', 400, 200],
  ['2026-06', 'Billing', 200, 184],
  ['2026-06', 'Tech', 800, 416],
].map(([month, queue, volume, onTime]) => ({ month, queue, volume, onTime }));
const result = (data) => ({ schema: Object.keys(data[0]).map((name) => ({ name })), data });

test('period snapshots keep increments from the full timeline and leave gaps undefined', () => {
  const observations = [[2021, 115], [2019, 100], [2024, 130], [2020, 104], [2022, 112]];
  const trend = seriesFacts(observations.map(([index, value]) => ({ key: index, index, value })));
  const snapshots = trend.rows.filter(({ key }) => key === 2021 || key === 2024);
  assert.deepEqual(snapshots.map(({ delta }) => delta), [11, null]);
  assert.equal(trend.highRate.key, 2021);
  assert.equal(trend.lowRate.key, 2022);
  assert.equal(trend.latest.rate, null);
});

test('an increment decomposition reconciles endpoint coverage and keeps signed offsets', () => {
  const total = { start: 100, middle: 130, end: 150 };
  const groups = [
    { name: 'Direct', start: 60, middle: 85, end: 95 },
    { name: 'Partner', start: 40, middle: 45, end: 55 },
  ];
  const { difference, contributions } = compareIncrements(total, groups);
  assert.equal(difference, -10);
  assert.deepEqual(contributions.map(({ difference, share }) => [difference, share]), [[-15, 1.5], [5, -.5]]);
  assert.throws(() => compareIncrements(total, groups.slice(0, 1)), /residual of 40 at start/);
});

test('numeric calendar categories and markers use the same keys and line legend colors', () => {
  const option = {
    xAxis: { type: 'category', data: [2020, 2021, 2022] },
    series: [{
      type: 'line',
      data: [9, 10, 11],
      lineStyle: { color: '#fb8072' },
      markPoint: { data: [{ coord: [2021, 10] }] },
      markLine: { data: [{ xAxis: 2021 }] },
    }],
  };
  const markup = chartMarkup('trend', 'Trend', option);
  const embedded = JSON.parse(markup.match(/<script[^>]*>(.*?)<\/script>/s)[1]);
  assert.deepEqual(embedded.xAxis.data, ['2020', '2021', '2022']);
  assert.deepEqual(embedded.series[0].markPoint.data[0].coord, ['2021', 10]);
  assert.equal(embedded.series[0].markLine.data[0].xAxis, '2021');
  assert.equal(embedded.series[0].itemStyle.color, '#fb8072');
  assert.equal(option.xAxis.data[1], 2021);
});

const plan = (queryId, replace = {}) => ({
  title: 'Quarterly review',
  language: 'en',
  focus: ['rate-mix'],
  inputs: [
    {
      id: 'service',
      metric: 'On-time rate',
      mode: 'rate',
      period: 'month',
      group: 'queue',
      numerator: 'onTime',
      denominator: 'volume',
      queryId,
      ...replace,
    },
  ],
});
function fixture(inputRows, input, extra = {}) {
  const id = 'demo';
  const spec = {
    title: 'Scope',
    language: 'en',
    inputs: [{ id: 'test', metric: 'Metric', queryId: id, ...input }],
    ...extra,
  };
  const available = new Map([[id, { queryId: id, source: 'test', result: result(inputRows) }]]);
  return { spec, available, findings: () => discover(spec, available).findings };
}

test('rate mix reconciles to rates of summed counts and focus changes priority', () => {
  const q = { queryId: 'abc', result: result(rows), source: 'tickets' };
  const available = new Map([['abc', q]]);
  const d = createDraft(plan('abc'), available);
  assert.equal(d.ranked[0].kind, 'rate-mix');
  const finding = verifyDraft(d, available).selected[0];
  assert.ok(Math.abs(finding.value + 22) < 1e-9);
  assert.ok(Math.abs(finding.figure.points[0].value + 24) < 1e-9);
  assert.ok(Math.abs(finding.figure.points[1].value - 2) < 1e-9);
  const other = createDraft({ ...plan('abc'), focus: ['leader'] }, available);
  assert.equal(other.ranked[0].kind, 'leader');
});

test('ties, missing periods, zero exposure and nonadditive levels do not create false leaders or totals', () => {
  const f = fixture(
    [
      { t: '2026-01', g: 'a', v: 5 },
      { t: '2026-01', g: 'b', v: 1 },
      { t: '2026-03', g: 'a', v: 2 },
      { t: '2026-03', g: 'b', v: 4 },
    ],
    { mode: 'level', period: 't', group: 'g', value: 'v' }
  );
  const fs = f.findings(),
    crossed = fs.find((c) => c.kind === 'crossing');
  assert.match(crossed.claim, /first observed ahead/);
  assert.equal(crossed.figure.points[1].value, null);
  assert.deepEqual(
    crossed.figure.series.map((s) => s.values),
    [
      [1, null, 4],
      [5, null, 2],
    ]
  );
  assert.ok(!fs.some((c) => c.kind === 'level-change'));
  const tie = fixture(
    [
      { g: 'a', v: 3 },
      { g: 'b', v: 3 },
    ],
    { mode: 'amount', value: 'v', group: 'g' }
  ).findings();
  assert.ok(!tie.some((c) => c.kind === 'leader'));
  const zero = fixture(
    [
      { g: 'a', v: 0, d: 0 },
      { g: 'b', v: 2, d: 5 },
    ],
    { mode: 'rate', group: 'g', numerator: 'v', denominator: 'd' }
  ).findings();
  assert.ok(!zero.some((c) => c.kind === 'group-gap'));
  assert.equal(zero[0].coverage, 0.5);
});

test('editorial lead honors the outcome, keeps audit ranks, and drops repeated claims from different records', () => {
  const measurements = [
    { m: '2026-01', v: 100 },
    { m: '2026-02', v: 101 },
    { m: '2026-03', v: 130 },
  ];
  const f = fixture(measurements, { mode: 'amount', period: 'm', value: 'v' });
  f.available.set('second', { ...f.available.get('demo'), queryId: 'second' });
  f.spec.inputs.push({ ...f.spec.inputs[0], id: 'other', metric: 'Breakdown total', queryId: 'second' });
  const first = createDraft(f.spec, f.available);
  const chosen = createDraft({ ...f.spec, primaryInput: 'test' }, f.available);
  assert.deepEqual(chosen.ranked, first.ranked);
  assert.ok(chosen.sections[0].findingId.startsWith('test.'));
  assert.equal(new Set(chosen.sections.map((s) => s.claim)).size, chosen.sections.length);
  assert.equal(chosen.sections.length, 1);
  assert.ok(chosen.ranked.some((r) => r.queryId === 'second'));
  assert.throws(() => createDraft({ ...f.spec, primaryInput: 'missing' }, f.available), /primaryInput/);
});

test('multi-question reports allocate sections to the requested comparisons before ranking extras', () => {
  const service = plan('service');
  const available = new Map([['service', { queryId: 'service', result: result(rows) }]]);
  for (const [id, metric, values] of [
    ['volume', 'Monthly tickets', [100, 130, 300]],
    ['backlog', 'Open tickets', [30, 50, 180]],
    ['hours', 'Coverage hours', [5, 100, 125]],
  ]) {
    const data = values.map((value, index) => ({ month: `2026-0${index + 1}`, value }));
    available.set(id, { queryId: id, result: result(data) });
    service.inputs.push({ id, metric, queryId: id, period: 'month', mode: 'level', value: 'value' });
  }
  service.primaryInput = 'service';
  service.questions = [
    { id: 'volume', text: 'How did ticket volume change?', inputs: ['volume'], kinds: ['level-change'] },
    { id: 'backlog', text: 'When did the backlog jump?', inputs: ['backlog'], kinds: ['largest-step'] },
    { id: 'hours', text: 'How did coverage change?', inputs: ['hours'], kinds: ['level-change'] },
    { id: 'drivers', text: 'What drove the on-time rate?', inputs: ['service'], kinds: ['rate-mix'] },
  ];
  const draft = createDraft(service, available);
  const verified = verifyDraft(draft, available);
  assert.deepEqual(
    verified.selected.map((finding) => finding.kind),
    ['rate-mix', 'level-change', 'largest-step', 'level-change']
  );
  assert.ok(verified.questions.every((question) => question.findingIds.length === 1));

  const missing = draft.sections[2];
  const otherBacklogFinding = draft.ranked.find(
    (item) => item.id.startsWith('backlog.') && item.kind === 'level-change'
  );
  draft.sections[2] = { findingId: otherBacklogFinding.id, claim: otherBacklogFinding.claim };
  assert.throws(() => verifyDraft(draft, available), /state a limitation for: backlog/);
  draft.sections[2] = missing;
  draft.unanswered = { backlog: 'A stale limitation' };
  assert.throws(() => verifyDraft(draft, available), /Invalid limitation for backlog/);
});

test('paired populations stay separate, show both endpoint changes and preserve unknown observations', () => {
  const data = [
    { m: '2026-01', g: 'All', v: 10 },
    { m: '2026-01', g: 'Restricted', v: 8 },
    { m: '2026-02', g: 'All', v: 12 },
    { m: '2026-02', g: 'Restricted', v: null },
    { m: '2026-03', g: 'All', v: 14 },
    { m: '2026-03', g: 'Restricted', v: 6 },
  ];
  const input = { mode: 'level', period: 'm', group: 'g', value: 'v', scenarios: ['All', 'Restricted'] };
  const found = fixture(data, input).findings();
  assert.deepEqual(
    found.map((f) => f.kind),
    ['sensitivity']
  );
  assert.match(found[0].claim, /by 4.*-2.*directions reverse/);
  assert.deepEqual(
    found[0].figure.series.map((s) => s.values),
    [
      [10, 12, 14],
      [8, null, 6],
    ]
  );
  assert.deepEqual(
    found[0].figure.points.map((p) => p.value),
    [-2, null, -8]
  );
  const finding = { ...found[0], headline: found[0].claim, notes: [] };
  const html = discoveryPage(
    '<!-- DISCOVERY_CONTENT -->',
    { plan: { title: 'Scenarios', language: 'en' } },
    {
      selected: [finding],
      coverage: [],
      queries: [],
    }
  );
  assert.match(html, /class="plot-annotation end-value"[^>]*>14<\/text>/);
  assert.match(html, /class="plot-annotation end-value"[^>]*>6<\/text>/);
  assert.match(html, /stroke-dasharray="8 4"/);
  assert.deepEqual(fixture(data.slice(0, -1), input).findings(), []);
  assert.throws(() => fixture(data, { ...input, scenarios: ['All', 'Unknown'] }).findings(), /two distinct/);
  const consistent = fixture(
    data.map((r) => (r.g === 'Restricted' && r.m === '2026-03' ? { ...r, v: 9 } : r)),
    input
  ).findings()[0];
  assert.equal(consistent.value, 1);
  assert.doesNotMatch(consistent.claim, /reverse/);
});

test('annotated bars keep category colors across figures and display signed contributions directly', () => {
  const bars = (amounts) => ({
    kind: 'contribution',
    claim: 'Change',
    metric: 'Amount',
    figure: { type: 'signed', unit: ' kg', points: amounts.map(([key, value]) => ({ key, value })) },
  });
  const first = bars([
    ['North', 11],
    ['West', 4],
    ['East', 1],
  ]);
  const next = bars([
    ['East', 9],
    ['North', 5],
  ]);
  const mixed = bars([
    ['North', 9],
    ['West', -1],
  ]);
  const early = bars([['West', 1]]);
  const isolated = bars([['North', 1]]);
  const combined = figureColors([early, isolated, first]);
  assert.notEqual(combined.get('North'), combined.get('West'));
  const map = figureColors([first, next, mixed]);
  assert.equal(map.size, 3);
  assert.equal(new Set(map.values()).size, 3);
  const selected = [first, next, mixed].map((f, i) => ({
    ...f,
    id: `bar-${i}`,
    headline: f.claim,
    cue: 'North',
    value: 1,
    valueUnit: 'kg',
    notes: [],
  }));
  const html = discoveryPage(
    '<!-- DISCOVERY_CONTENT -->',
    { plan: { title: 'Test', language: 'en' } },
    {
      selected,
      coverage: [],
      queries: [],
    }
  );
  const repeated = new RegExp(`--bar-color:${map.get('North')};--bar-edge:#[0-9a-f]{6}">North</span>`, 'g');
  assert.equal([...html.matchAll(repeated)].length, 2);
  const eight = bars(Array.from({ length: 8 }, (_, i) => [`Group ${i + 1}`, i + 1]));
  assert.deepEqual(
    [...figureColors([eight]).values()],
    ['#8dd3c7', '#ffffb3', '#bebada', '#fb8072', '#80b1d3', '#fdb462', '#b3de69', '#fccde5']
  );
  assert.ok(html.includes('<output>+9 kg</output>'));
  assert.ok(html.includes('<output>-1 kg</output>'));
});

test('complete scopes, unique cells and valid semantic mappings are required', () => {
  const f = fixture(
    [
      { g: 'x', v: 10 },
      { g: 'x', v: 11 },
    ],
    { mode: 'amount', group: 'g', value: 'v' }
  );
  assert.throws(f.findings, /duplicate/);
  f.available.get('demo').result.truncated = true;
  assert.throws(f.findings, /truncated/);
  assert.throws(
    () => fixture([{ t: 'Q1', v: 1 }], { mode: 'amount', period: 't', value: 'v' }).findings(),
    /periodOrder/
  );
  assert.throws(
    () => fixture([{ g: 'x', v: '6 cats' }], { mode: 'amount', group: 'g', value: 'v' }).findings(),
    /numeric/
  );
  const empty = fixture([{ g: 'x', v: null }], { mode: 'amount', group: 'g', value: 'v' });
  assert.deepEqual(empty.findings(), []);
  assert.throws(() => verifyDraft(createDraft(empty.spec, empty.available), empty.available), /No findings/);
});

test('detectors exercise daily patterns, paired measures, group shape and count matrices', () => {
  const days = Array.from({ length: 56 }, (_, i) => {
    const t = new Date(Date.UTC(2026, 0, i + 1));
    return {
      date: t.toISOString().slice(0, 10),
      value: (t.getUTCDay() === 4 ? 28 : 10) + i * 0.05 + (i >= 28 ? 20 : 0),
      other: i,
    };
  });
  const ts = fixture(days, { mode: 'level', period: 'date', value: 'value', compare: 'other' }).findings();
  for (const k of ['weekday-pattern', 'level-shift', 'temporal-correlation'])
    assert.ok(
      ts.some((f) => f.kind === k),
      k
    );
  const matrix = fixture(
    [
      { g: 'a', c: 'x', n: 25 },
      { g: 'a', c: 'y', n: 5 },
      { g: 'b', c: 'x', n: 5 },
      { g: 'b', c: 'y', n: 25 },
    ],
    { mode: 'amount', group: 'g', column: 'c', value: 'n' }
  ).findings();
  assert.equal(matrix[0].kind, 'cross-cell');
  const multi = fixture(
    ['A', 'B', 'C'].flatMap((g, i) => ['x', 'y', 'z'].map((c, j) => ({ g, c, n: 5 + (i === j ? 20 + j * 10 : 0) }))),
    { mode: 'amount', group: 'g', column: 'c', value: 'n' }
  ).findings();
  assert.deepEqual(
    multi.map((f) => f.kind),
    ['cross-cell']
  );
  const groups = fixture(
    Array.from({ length: 50 }, (_, i) => ({ g: 'g' + i, x: i === 49 ? 500 : 5, v: i === 49 ? 400 : 1 + i / 100 })),
    { mode: 'amount', group: 'g', value: 'v', compare: 'x' }
  ).findings();
  for (const k of ['dominance', 'skewness', 'tail-weight', 'outlier', 'association'])
    assert.ok(
      groups.some((f) => f.kind === k),
      k
    );
  assert.equal(new Set(kinds).size, kinds.length);
});

test('evidence export rechecks edited drafts, checked notes and content-addressed queries', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ava-discovery-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const evidence = join(root, 'evidence'),
    dsl = join(root, 'q.sql');
  await writeFile(dsl, 'SELECT * FROM recorded_scope');
  const record = async (data) =>
    recordQuery({ datasetId: 'local', source: 'tickets', dsl, evidence }, async () => result(data));
  const raw = await record(rows),
    note = await record([{ observation: 'The two queues both improved.', ok: true }]);
  const available = new Map((await queryIndex(evidence)).map((q) => [q.queryId, q]));
  const specPlan = plan(raw.queryId);
  specPlan.questions = [
    { id: 'drivers', text: 'What drove the on-time rate?', inputs: ['service'], kinds: ['rate-mix'] },
    { id: 'trend', text: 'How did the on-time rate change?', inputs: ['service'], kinds: ['level-change'] },
    { id: 'staffing', text: 'Did staffing levels change?', inputs: [] },
  ];
  const draft = createDraft(specPlan, available);
  const limitation = 'The data has no record of <staffing>.';
  draft.unanswered = { staffing: limitation };
  draft.sections[0].notes = [
    {
      text: 'The two queues both improved.',
      queryId: note.queryId,
      field: 'observation',
      checkQueryId: note.queryId,
      checkField: 'ok',
    },
  ];
  draft.sections[0].headlineNote = 0;
  const spec = join(root, 'draft.json');
  const output = join(root, 'evidence.html');
  const dataOutput = join(root, 'evidence.json');
  const manual = {
    title: 'Queue performance',
    summary: '{{fact:observation}}',
    sections: [{ id: 'queue', question: 'What happened?', conclusion: '{{fact:observation}}', queryId: note.queryId }],
    facts: { observation: { queryId: note.queryId, field: 'observation' } },
    checks: [{ label: 'Both queues improved', queryId: note.queryId, field: 'ok' }],
  };
  const evidenceScript = fileURLToPath(new URL('../skills/ava/scripts/evidence.mjs', import.meta.url));
  const checkEvidence = () =>
    execFileSync(process.execPath, [evidenceScript, 'check', '--evidence', evidence, '--spec', spec], { stdio: 'pipe' });
  await writeFile(spec, JSON.stringify(manual));
  assert.deepEqual(JSON.parse(checkEvidence()), { verified: true, findingCount: 1, queryCount: 1 });
  manual.checks[0].field = 'observation';
  await writeFile(spec, JSON.stringify(manual));
  assert.throws(checkEvidence, /Checks did not return true: Both queues improved/);
  const write = async (d) => {
    await writeFile(spec, JSON.stringify(d));
    return writeEvidence({ evidence, spec, output });
  };
  for (const [alter, pattern] of [
    [(d) => (d.sections[0].claim = 'The rate rose 22 pp.'), /claim differs/],
    [(d) => (d.ranked[0].score = 1), /catalog/],
    [(d) => (d.sections[0].notes[0].text = 'Neither queue improved.'), /note text/],
    [(d) => (d.sections[0].notes[0].checkField = 'observation'), /assertion/],
    [(d) => (d.summary = 'Unsupported extra summary'), /Unknown draft field/],
    [(d) => (d.sections[0].headlineNote = 3), /refer to a checked note/],
    [(d) => delete d.unanswered.staffing, /state a limitation for: staffing/],
  ]) {
    const bad = structuredClone(draft);
    alter(bad);
    await assert.rejects(write(bad), pattern);
    await assert.rejects(access(output));
    await assert.rejects(access(dataOutput));
  }
  const out = await write(draft);
  assert.deepEqual(out, { output, dataOutput, queryCount: 2 });
  const html = await readFile(output, 'utf8');
  assert.match(html, /href="evidence.json"/);
  assert.match(html, /SELECT \* FROM recorded_scope/);
  assert.doesNotMatch(html, /<svg|<canvas|<script/);
  const prior = JSON.parse(await readFile(dataOutput, 'utf8'));
  assert.equal(prior.summary, draft.sections[0].notes[0].text);
  assert.ok(html.includes(prior.summary));
  assert.ok(html.includes(draft.sections[0].claim));
  assert.ok(html.includes('Did staffing levels change? The data has no record of &lt;staffing&gt;.'));
  assert.deepEqual(prior.questions, verifyDraft(draft, available).questions);
  assert.deepEqual(prior.limitations, ['Did staffing levels change? ' + limitation]);
  assert.deepEqual(
    prior.figures,
    verifyDraft(draft, available).selected.map(({ id, figure }) => ({
      findingId: id,
      ...figure,
    }))
  );
  assert.equal(prior.queries.length, 2);
  assert.deepEqual(prior.discoveryDraft, draft);
  const report = join(root, 'report.html');
  const summary = prior.summary.replace('improved', '<strong>improved</strong>');
  const conclusions = prior.sections.map(({ conclusion }) => `<p>${conclusion}</p>`).join('');
  const claims = `<p>${summary}</p>${conclusions}`;
  await writeFile(report, `<html><body>${claims}<p>约 3.02 亿（302,000,001 人）</p></body></html>`);
  assert.deepEqual(await verifyHTML({ html: report, records: dataOutput }), {
    verified: true,
    claimCount: prior.sections.length + 1,
  });
  await writeFile(report, `<body><section id="trend">${claims}<div id="trend"></div></section></body>`);
  await assert.rejects(verifyHTML({ html: report, records: dataOutput }), /Duplicate HTML id: trend/);
  const table = '<table><caption>Queue results</caption><tr><td>Billing</td></tr></table>';
  await writeFile(report, `<body>${claims}${table}${table}</body>`);
  assert.equal((await verifyHTML({ html: report, records: dataOutput })).verified, true);
  await writeFile(report, `<body>${claims}${table.replace('</caption>', '</caption><caption>Queue results</caption>')}</body>`);
  await assert.rejects(verifyHTML({ html: report, records: dataOutput }), /Duplicate HTML table caption/);
  await writeFile(report, `<body>${claims}<p>约 3.02 亿（3,020,000,001 人）</p></body>`);
  await assert.rejects(verifyHTML({ html: report, records: dataOutput }), /Inconsistent unit conversion/);
  await writeFile(report, `<body><script>${JSON.stringify(claims)}</script></body>`);
  await assert.rejects(verifyHTML({ html: report, records: dataOutput }), /claims missing or changed.*summary/);
  await assert.rejects(write(draft), /EEXIST/);
  const conflictingOutput = join(root, 'taken.html');
  const existingData = join(root, 'taken.json');
  await writeFile(existingData, 'previous evidence');
  await assert.rejects(writeEvidence({ evidence, spec, output: conflictingOutput }), /EEXIST/);
  await assert.rejects(access(conflictingOutput));
  assert.equal(await readFile(existingData, 'utf8'), 'previous evidence');
  const broken = JSON.parse(await readFile(raw.evidenceOutput, 'utf8'));
  broken.result.data[0].volume = 12;
  await writeFile(raw.evidenceOutput, JSON.stringify(broken));
  await assert.rejects(queryIndex(evidence), /changed or is invalid/);
});
