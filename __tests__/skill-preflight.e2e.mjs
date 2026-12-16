import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { inspectHTML, verifyHTML } from '../skills/ava/scripts/report/preflight.mjs';
import { resolveFact } from '../skills/ava/scripts/facts.mjs';
import { recordQuery } from '../skills/ava/scripts/evidence.mjs';
import { checkReport, renderReport } from '../skills/ava/scripts/report/report.mjs';

const script = (name) => fileURLToPath(new URL('../skills/ava/scripts/report/' + name + '.mjs', import.meta.url));
async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ava-preflight-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('threshold claims use full counts, never rounded percentages or the wrong row', () => {
  const fact = { op: 'share', field: '部分（人）', denominator: '总体（人）', threshold: 50 };
  const row = (n, total, id = '甲') => ({ '部分（人）': n, '总体（人）': total, id, ok_counts: true });
  const rows = [row(4065704026, 8141808945)];
  assert.match(resolveFact(rows, fact).text, /49.94%，低于50%/);
  assert.throws(() => resolveFact(rows, { ...fact, decimals: 0 }), /precision/);
  assert.match(resolveFact([row(3, 6)], fact).text, /50%，等于50%/);
  assert.match(resolveFact([row(29, 200)], { ...fact, decimals: 0 }).text, /15%，低于50%/);
  for (const n of [1, 999999]) assert.throws(() => resolveFact([row(n, 1000000)], fact), /precision/);
  assert.match(resolveFact([row(3, 6), row(7, 10, '乙')], { ...fact, by: 'id', key: '乙' }).text, /乙的.*70%，高于50%/);
  assert.throws(() => resolveFact([row(5, 6), row(6, 6, '乙')], fact), /Select one entity/);
  for (const r of [row(0, 0), row(5, 3), row(-1, 5), row(0.5, 1), row(2, Infinity), { ...row(1, 2), ok_counts: false }])
    assert.throws(() => resolveFact([r], fact));
  for (const bad of [{ threshold: 101 }, { denominator: '部分（人）' }, { denominator: '金额（元）' }])
    assert.throws(() => resolveFact([{ ...row(1, 2), '金额（元）': 8 }], { ...fact, ...bad }));
});

test('static checks ignore scripts and markup-only values, tolerate rounding, and report several defects at once', () => {
  const html =
    '<head><title>1/2=6%</title></head><body><script>throw Error("1/3=7%")</script>' +
    '<!-- 1/2=7% --><template>1/2=6%</template><p>1 ÷ 3 ≈ 33.3%</p><p>5,356 / 7,997 = 66.98%</p></body>';
  const result = inspectHTML(html);
  assert.equal(result.coverage, 'static-html');
  assert.equal(result.status, 'needs-review');
  assert.equal(result.checks.explicitRatios, 2);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(inspectHTML('<p>1/4</p><p>= 85%</p>').issues, []);
  assert.deepEqual(inspectHTML('<p>1 − 1 / 4 = 75%</p><p>2 × 3 / 10 = 60%</p>').issues, []);
  assert.deepEqual(
    inspectHTML('<p>零分母 0/0=0%</p><p>5,356 / 7,997 = 67.6%</p>').issues.map((i) => i.code),
    ['zero-denominator', 'percentage']
  );
  assert.throws(() => verifyHTML('<p>1 ÷ 3 = 31%</p>', {}), /33%/);
  assert.throws(() => verifyHTML('  ', {}), /为空/);
});

test('preflight leaves interpretations of headings, units and components to the author', () => {
  const body =
    '<h2>首次登录流程</h2><p>收入 1 万元（2 人）</p><h2>两组人数在一半以上</h2>' +
    '<p>记录（7,997 起）中甲 3,530 起、乙 1,084 起、丙 742 起，三类合计约 67.6%。</p>';
  const result = verifyHTML(body, {});
  assert.equal(result.status, 'needs-review');
  assert.deepEqual(result.issues, []);
});

test('preflight command is read-only and exits nonzero on definite errors', async (t) => {
  const dir = await scratch(t);
  const file = join(dir, 'example.html');
  const bad = '<div id="dup">1/2=15%</div><p id="dup">Details</p>';
  await writeFile(file, bad);
  const cli = spawnSync(process.execPath, [script('preflight'), file], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.equal(JSON.parse(cli.stdout).issues.length, 2);
  assert.equal(await readFile(file, 'utf8'), bad);
});

test('structured evidence verifies quotes in custom HTML without treating the entire artifact as matched', async (t) => {
  const dir = await scratch(t);
  const dsl = join(dir, 'counts.sql'),
    spec = join(dir, 'report.json'),
    custom = join(dir, 'custom.html'),
    out = join(dir, 'out.html');
  await writeFile(dsl, 'SELECT * FROM counts');
  const { queryId } = await recordQuery({ datasetId: 'local', source: 'people', evidence: dir, dsl }, async () => ({
    data: [{ part: 3, total: 10, ok_part: true }],
    schema: [{ name: 'part' }, { name: 'total' }, { name: 'ok_part' }],
  }));
  const config = {
    title: '@share',
    sources: { sample: { queryId } },
    claims: { share: { source: 'sample', fact: { op: 'share', field: 'part', denominator: 'total', threshold: 50 } } },
    sections: [{ heading: '对照', blocks: [{ text: '比较的是同一月份。' }] }],
    sourceNote: '测试数据',
  };
  await writeFile(spec, JSON.stringify(config));
  const result = await checkReport({ spec, evidence: dir });
  await writeFile(custom, '<h1>' + result.claims.share + '</h1><p>未绑定的附注</p>');
  assert.equal(result.coverage, 'facts-only');
  const audit = await checkReport({ spec, evidence: dir, custom });
  assert.equal(audit.coverage, 'facts-and-quoted-text');
  assert.equal(audit.checks.artifact, 'quoted-text-only');
  assert.equal(audit.preflight.checks.quotedClaims, 1);
  await assert.rejects(checkReport({ spec, evidence: dir, html: custom }), /differs/);
  await assert.rejects(checkReport({ spec, evidence: dir, custom, html: custom }), /alone/);
  await writeFile(custom, '<h1>' + result.claims.share.replace('低于', '高于') + '</h1>');
  await assert.rejects(checkReport({ spec, evidence: dir, custom }), /missing or changed/);
  const clean = spawnSync(process.execPath, [script('report'), spec, dir, out], { encoding: 'utf8' });
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(JSON.parse(clean.stdout).preflight.checks.quotedClaims, 1);
  const guide = await readFile(new URL('../skills/ava/references/reports.md', import.meta.url));
  assert.equal(JSON.parse(clean.stdout).preflight.reportGuideSha256, createHash('sha256').update(guide).digest('hex'));
  const checkFile = (...args) =>
    spawnSync(process.execPath, [script('report'), 'check', '--evidence', dir, '--spec', spec, ...args], {
      encoding: 'utf8',
    });
  const rebuilt = checkFile('--html', out, '--previous', spec);
  assert.equal(rebuilt.status, 0, rebuilt.stderr);
  const checked = JSON.parse(rebuilt.stdout);
  assert.equal(checked.coverage, 'facts-and-rendered-artifact');
  assert.deepEqual(checked.revision.changedSections, []);
  await writeFile(out, (await readFile(out, 'utf8')).replace('比较的是同一月份。', '观察期不同。'));
  assert.match(checkFile('--html', out).stderr, /differs/);
  const quoted = checkFile('--custom', out);
  assert.equal(quoted.status, 0, quoted.stderr);
  assert.equal(JSON.parse(quoted.stdout).coverage, 'facts-and-quoted-text');
  assert.match(checkFile('--runtime', out).stderr, /with --html/);
  config.sections[0].blocks[0].text = '3/10 = 38%';
  await assert.rejects(renderReport(config, dir), /30%/);
  await writeFile(spec, JSON.stringify(config));
  const bad = spawnSync(process.execPath, [script('report'), spec, dir, join(dir, 'bad.html')], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  await assert.rejects(readFile(join(dir, 'bad.html')), /ENOENT/);
});

test('HTML preflight runs as one file and evidence resolves without the report directory', async (t) => {
  const dir = await scratch(t);
  await cp(script('preflight'), join(dir, 'preflight.mjs'));
  const { inspectHTML: inspect } = await import(join(dir, 'preflight.mjs'));
  const result = inspect('<table><tr><th>A<th>B</tr><tr><td>1</tr></table>');
  assert.equal(result.status, 'blocked');
  assert.equal(result.issues[0].code, 'table-columns');
  await cp(new URL('../skills/ava/scripts/', import.meta.url), join(dir, 'scripts'), {
    recursive: true,
    filter: (p) => !p.endsWith('report'),
  });
  await cp(new URL('../skills/ava/references/methods/', import.meta.url), join(dir, 'references/methods'), {
    recursive: true,
  });
  const { queryIndex } = await import(join(dir, 'scripts/evidence.mjs'));
  assert.deepEqual(await queryIndex(dir), []);
});

test('a standalone renderer requires its own nonempty report guide before building HTML', async (t) => {
  const dir = await scratch(t);
  await cp(new URL('../skills/ava/scripts/', import.meta.url), join(dir, 'scripts'), { recursive: true });
  await cp(new URL('../skills/ava/references/methods/', import.meta.url), join(dir, 'references/methods'), {
    recursive: true,
  });
  const { renderResolvedReport } = await import(join(dir, 'scripts/report/report.mjs'));
  await assert.rejects(renderResolvedReport({}, {}, {}), /reports\.md/);
  await writeFile(join(dir, 'references/reports.md'), '   \n');
  await assert.rejects(renderResolvedReport({}, {}, {}), /Empty AVA report guide/);
});
