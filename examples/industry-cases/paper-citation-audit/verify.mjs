import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { renderAgentDemo } from './agent-benchmark/build-demo.mjs';
import { canonicalDoi, prepareDataset, readTable, toCsv } from './prepare.mjs';
import { renderReview } from './render-review.mjs';

const { values } = parseArgs({
  options: { 'ava-cli': { type: 'string' }, 'benchmark-full': { type: 'string' } },
});
if (values['benchmark-full'] && !values['ava-cli']) throw new Error('--benchmark-full requires --ava-cli');
const asOf = '2026-12-02';
const emptyStatus = 'no_notice_in_snapshot';
const coverageQuery = '01-doi-coverage';
const noticeQuery = '02-review-timeline';
const gapsQuery = '03-missing-identifiers';
const benchmarkQuery = '04-retraction-chronology';
const agentSourceQuery = '05-agent-baseline-source';
const agentComparisonQuery = '06-agent-baseline-comparison';
const aggregationQuery = '07-task-aggregation';
const priority = ['retracted', 'check_conflicting_notices', 'check_concern', 'check_reinstatement',
  'check_correction', 'check_notice_citation', emptyStatus];
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const compareNotices = (a, b) => compare(a.notice_date, b.notice_date) || compare(a.record_id, b.record_id);

function read(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

function summarize(listId, rows) {
  const keys = rows.filter((row) => row.doi).map((row) => row.doi);
  const unique = new Set(keys).size;
  return {
    list_id: listId, reference_rows: rows.length, usable_doi_rows: keys.length,
    unique_dois: unique, duplicate_rows: keys.length - unique,
    missing_doi_rows: rows.filter((row) => !row.raw_doi).length,
    invalid_doi_rows: rows.filter((row) => row.raw_doi && !row.doi).length,
    body_located_rows: rows.filter((row) => row.body_xref_count > 0).length,
    body_unlinked_rows: rows.filter((row) => row.body_xref_count === 0).length,
    body_context_missing_rows: rows.filter((row) => row.body_xref_count == null).length,
  };
}

function statusAt(doi, day, snapshot, notices) {
  const published = notices.filter((notice) =>
    (notice.snapshot ?? 'current') === snapshot && notice.notice_date <= day);
  const paper = published.filter((notice) => notice.doi === doi);
  const links = published.filter((notice) => notice.notice_doi === doi);
  let state = emptyStatus;
  let latestLifecycle = null;
  const reviewActions = new Set();
  for (const notice of paper) {
    const type = notice.notice_type;
    if (type === 'Retraction' || type === 'Reinstatement') {
      if (latestLifecycle !== notice.notice_date) reviewActions.clear();
      reviewActions.add(type);
      latestLifecycle = notice.notice_date;
    } else if (type === 'Expression of concern') {
      state = 'check_concern';
    } else if (type === 'Correction' && state === emptyStatus) {
      state = 'check_correction';
    }
  }

  if (reviewActions.size > 1) state = 'check_conflicting_notices';
  else if (reviewActions.has('Retraction')) state = 'retracted';
  else if (reviewActions.has('Reinstatement')) state = 'check_reinstatement';
  else if (links.length && state === emptyStatus) state = 'check_notice_citation';

  const records = paper.length ? paper : links;
  const targets = [...new Set(links.map((notice) => notice.doi).filter(Boolean))].sort(compare);
  const matchingEvents = new Map([...paper, ...links].map((notice) => [notice.record_id, notice]));
  const events = [...matchingEvents.values()].sort(compareNotices).map((notice) => ({
    notice_date: notice.notice_date, record_id: notice.record_id, notice_type: notice.notice_type,
    paper_doi: notice.doi, notice_doi: notice.notice_doi,
  }));
  return {
    state, ids: records.map((notice) => notice.record_id).join(',') || null,
    noticeDois: [...new Set(events.map((notice) => notice.notice_doi).filter(Boolean))].sort(compare),
    events,
    targets: targets.join(',') || null,
    firstRetraction: paper.find((notice) => notice.notice_type === 'Retraction')?.notice_date ?? null,
    evidence: JSON.stringify([paper, links].map((matches) => matches.map((notice) =>
      [notice.record_id, notice.notice_date, notice.notice_type, notice.doi, notice.notice_doi]))),
  };
}

function independentResults(rows) {
  const refs = rows.filter((row) => row.kind === 'reference');
  const lists = new Map();
  const gaps = [];
  for (const ref of refs) {
    if (!lists.has(ref.list_id)) lists.set(ref.list_id, []);
    lists.get(ref.list_id).push(ref);
    if (!ref.doi) {
      gaps.push({
        list_id: ref.list_id, reference_id: ref.record_id, raw_doi: ref.raw_doi || null,
        body_xref_count: ref.body_xref_count ?? null, body_locations: ref.body_locations || null,
        reason: ref.raw_doi ? 'invalid_doi' : 'missing_doi',
      });
    }
  }

  const notices = rows.filter((row) => row.kind === 'notice').sort(compareNotices);
  const flags = [];
  const affected = new Map();
  for (const [list, entries] of lists) {
    const grouped = new Map();
    for (const ref of entries) {
      if (!ref.doi) continue;
      if (!grouped.has(ref.doi)) grouped.set(ref.doi, []);
      grouped.get(ref.doi).push(ref);
    }
    for (const [doi, refsForDoi] of grouped) {
      const [{ before_date: beforeDate, after_date: afterDate, snapshot = 'current' }] = refsForDoi;
      const before = statusAt(doi, beforeDate, snapshot, notices);
      const after = statusAt(doi, afterDate, 'current', notices);
      if (after.state === emptyStatus && before.state === emptyStatus) continue;
      const firstRetraction = after.firstRetraction;
      const order = firstRetraction && ['before', 'same_day', 'after'][compare(beforeDate, firstRetraction) + 1];

      affected.set(doi, (affected.get(doi) ?? 0) + 1);
      const availableCounts = refsForDoi.map((ref) => ref.body_xref_count).filter((count) => count != null);
      const citationLocations = new Set(refsForDoi.map((ref) => ref.body_locations).filter(Boolean));
      flags.push({
        list_id: list, doi, reference_ids: refsForDoi.map((r) => r.record_id).sort(compare).join(','),
        body_xref_count: availableCounts.length === refsForDoi.length
          ? availableCounts.reduce((total, count) => total + count, 0) : null,
        body_locations: [...citationLocations].sort(compare).join(' | ') || null,
        before_snapshot: snapshot, before_date: beforeDate, before_status: before.state, before_record_ids: before.ids,
        before_notice_dois: before.noticeDois,
        before_notice_events: before.events,
        after_date: afterDate, after_status: after.state, after_record_ids: after.ids,
        after_notice_dois: after.noticeDois,
        after_notice_events: after.events,
        before_first_retraction: before.firstRetraction, after_first_retraction: firstRetraction,
        baseline_order: order, status_changed: before.state !== after.state,
        evidence_changed: before.evidence !== after.evidence,
        notice_target_dois: after.targets,
      });
    }
  }

  const allCoverage = [summarize(null, refs)];
  for (const id of [...lists.keys()].sort(compare)) allCoverage.push(summarize(id, lists.get(id)));
  const timeline = flags.map((flag) => ({ ...flag, affected_lists: affected.get(flag.doi) })).sort((a, b) =>
    priority.indexOf(a.after_status) - priority.indexOf(b.after_status) ||
    b.affected_lists - a.affected_lists || compare(a.doi, b.doi) || compare(a.list_id, b.list_id));
  gaps.sort((a, b) => (b.body_xref_count ?? -1) - (a.body_xref_count ?? -1)
    || compare(a.list_id, b.list_id) || compare(a.reference_id, b.reference_id));
  return { [coverageQuery]: allCoverage, [noticeQuery]: timeline, [gapsQuery]: gaps };
}

const targetDoi = '10.1001/archpedi.162.10.994';
assert.equal(canonicalDoi('https://DOI.org/10.1001/ARCHPEDI.162.10.994?utm_source=read#ref'), targetDoi);
assert.equal(canonicalDoi('http://dx.doi.org/10.1001%2Farchpedi.162.10.994'), targetDoi);
assert.equal(canonicalDoi('https://doi.org/10.1234/test%3Fvalue?utm_source=read'), '10.1234/test?value');
assert.equal(canonicalDoi('doi: 10.1234/Test?Value#End'), '10.1234/test?value#end');
assert.equal(canonicalDoi('https://doi.org/10.1234/%ZZ'), null);
assert.equal(canonicalDoi('https://example.com/10.1001/archpedi.162.10.994'), null);
assert.equal(canonicalDoi('10.1234/Ä'), '10.1234/Ä');
assert.deepEqual([...readTable('DOI,Title\r\n10.1234/A,"quoted, ""word""\r\nnext"\r\n').records()],
  [{ doi: '10.1234/A', title: 'quoted, "word"\r\nnext' }]);
assert.deepEqual([...readTable('DOI\n""').records()], [{ doi: '' }]);

const lists = read('data/references.csv');
const notices = read('data/notices.csv');
const reality = prepareDataset(lists, notices, { after: asOf });
const expected = JSON.parse(read('expected-results.json'));
assert.deepEqual(independentResults(reality), expected.published_lists);

// PLOS reference 8 was matched manually against the publisher and Crossref.
// Rebuild the dataset from a copy so notice selection also sees the added DOI.
const bibliography = readTable(lists);
const records = [...bibliography.records()];
const [firstGap, ...remaining] = expected.published_lists[gapsQuery];
assert.deepEqual([firstGap.list_id, firstGap.reference_id, firstGap.body_xref_count],
  ['serving-dishes-2023', 'pone.0288956.ref008', 8]);
const match = records.find((r) => r.list_id === firstGap.list_id && r.reference_id === firstGap.reference_id);
assert.equal(match.doi, '');
match.doi = '10.1186/2044-7248-2-21';
const supplemented = prepareDataset(toCsv(records, bibliography.fields), notices, { after: asOf });
const updated = independentResults(supplemented);
assert.deepEqual(updated[gapsQuery], remaining);
assert.deepEqual(updated[noticeQuery], expected.published_lists[noticeQuery]);
function reviewCounts(result) {
  const [total] = result[coverageQuery];
  const gaps = result[gapsQuery];
  return [total.reference_rows, total.usable_doi_rows, total.unique_dois, gaps.length,
    gaps.filter((r) => r.body_xref_count > 0).length, gaps.reduce((n, r) => n + r.body_xref_count, 0)];
}
assert.deepEqual(reviewCounts(expected.published_lists), [134, 76, 74, 58, 51, 81]);
assert.deepEqual(reviewCounts(updated), [134, 77, 75, 57, 50, 73]);

const replay = prepareDataset(lists, notices, { before: '2018-05-01', after: asOf });
const replayResult = independentResults(replay);
assert.deepEqual(replayResult[noticeQuery], expected.notice_replay);
const links = JSON.parse(read('data/reading-links.json'));
const walkthrough = renderReview({ data: replayResult[noticeQuery] }, links);
assert.equal(walkthrough, read('WALKTHROUGH.md').replaceAll('\r\n', '\n'));

const agentExpected = JSON.parse(read('agent-benchmark/expected.json'));
const agentSample = read('agent-benchmark/sample.csv');
const demo = read('agent-benchmark/demo.html');
assert.equal(renderAgentDemo(demo, agentSample, agentExpected), demo, 'The demo differs from the checked AVA outputs.');
const scoreKey = (paper, label, task) => JSON.stringify([paper, label, task]);
const agentScores = new Map([...readTable(agentSample).records()].map(
  (row) => [scoreKey(row.paper, row.row_label, row.task), row],
));
assert.equal(agentScores.size, 56);
assert.equal(agentExpected[agentSourceQuery].length, 14);
for (const row of agentExpected[agentSourceQuery]) {
  const original = agentScores.get(scoreKey('yao', row.row_label, row.task));
  const cited = agentScores.get(scoreKey('wang', row.row_label, row.task));
  assert.equal(row.status, 'match');
  assert.equal(row.source_pct, Number(original.success_pct));
  assert.equal(row.quoted_pct, row.source_pct);
  assert.equal(row.quoted_pct, Number(cited.success_pct));
  assert.equal(row.source_url, original.source_url);
  assert.equal(row.quoted_url, cited.source_url);
}
const agentComparison = agentExpected[agentComparisonQuery];
assert.equal(agentComparison.length, 7);
const scoreInWang = (label, task) => Number(agentScores.get(scoreKey('wang', label, task)).success_pct);
for (const row of agentComparison) {
  const baselineAvg = scoreInWang('ReAct (avg)', row.task);
  const baselineBest = scoreInWang('ReAct (best of 6)', row.task);
  const tuningAvg = scoreInWang('ReAct-Tuning (avg)', row.task);
  const tuningBest = scoreInWang('ReAct-Tuning (best of 3)', row.task);
  const ltcAvg = scoreInWang('LTC (avg)', row.task);
  const ltcBest = scoreInWang('LTC (best of 3)', row.task);
  assert.deepEqual([row.react_avg, row.react_best, row.ltc_avg, row.ltc_best],
    [baselineAvg, baselineBest, ltcAvg, ltcBest]);
  assert.deepEqual([row.average_gap_pp, row.best_gap_pp, row.mixed_gap_pp],
    [ltcAvg - baselineAvg, ltcBest - baselineBest, ltcBest - baselineAvg]);
  assert.deepEqual([row.tuning_avg, row.tuning_best, row.tuning_average_gap_pp, row.tuning_best_gap_pp],
    [tuningAvg, tuningBest, ltcAvg - tuningAvg, ltcBest - tuningBest]);
  for (const [relative, score, baseline] of [
    [row.tuning_average_relative_pct, ltcAvg, tuningAvg],
    [row.tuning_best_relative_pct, ltcBest, tuningBest],
  ]) {
    // The query rounds the percentage to two decimal places.
    assert.ok(Math.abs(relative - (score / baseline - 1) * 100) <= 0.005 + 1e-10);
  }
  assert.equal(row.status, 'complete');
}
const overallAgentScores = agentComparison.find((row) => row.task === 'All');
assert.deepEqual([overallAgentScores.react_avg, overallAgentScores.react_best,
  overallAgentScores.ltc_avg, overallAgentScores.ltc_best], [57, 71, 90, 91]);
assert.deepEqual(agentComparison.filter((row) => row.best_gap_pp === 0).map((row) => row.task), ['Heat', 'Pick']);
assert.deepEqual([overallAgentScores.tuning_best_gap_pp, overallAgentScores.tuning_average_gap_pp], [13, 13]);
assert.deepEqual([overallAgentScores.tuning_best_relative_pct, overallAgentScores.tuning_average_relative_pct],
  [16.67, 16.88]);
assert.deepEqual(agentComparison.filter((row) => row.tuning_best_gap_pp === 0).map((row) => row.task),
  ['Clean', 'Heat', 'Pick']);
assert.equal(agentComparison.find((row) => row.task === 'Pick 2').tuning_best_gap_pp, 52);

// Average the six differences directly from the CSV. Round only the final value.
const tasks = ['Pick', 'Clean', 'Heat', 'Cool', 'Look', 'Pick 2'];
const mean = (total) => Number((total / tasks.length).toFixed(2));
const taskTotals = (label) => tasks.reduce((sum, task) => sum + scoreInWang(label, task), 0);
const aggregation = ['avg', 'best'].map((stat) => {
  const suffix = stat === 'avg' ? '(avg)' : '(best of 3)';
  const ltc = 'LTC ' + suffix;
  const baseline = 'ReAct-Tuning ' + suffix;
  const gap = (task) => scoreInWang(ltc, task) - scoreInWang(baseline, task);
  return {
    stat, reported_ltc: scoreInWang(ltc, 'All'), reported_tuning: scoreInWang(baseline, 'All'),
    reported_gap_pp: gap('All'), tasks: tasks.length,
    equal_ltc: mean(taskTotals(ltc)), equal_tuning: mean(taskTotals(baseline)),
    equal_gap_pp: mean(tasks.reduce((sum, task) => sum + gap(task), 0)),
  };
});
assert.deepEqual(aggregation, agentExpected[aggregationQuery]);

// A changed quotation must stop publication even if a stale comparison still says "complete".
const stale = structuredClone(agentExpected);
stale[agentSourceQuery][0].status = 'changed';
assert.throws(() => renderAgentDemo(demo, agentSample, stale), /Unverified quotation/);
const incomplete = { ...agentExpected, [aggregationQuery]: aggregation.slice(1) };
assert.throws(() => renderAgentDemo(demo, agentSample, incomplete), /aggregation/);
const wrongColumn = agentSample.replace('S4.T1.fig1.2.1.9.8', 'S4.T1.fig1.2.1.9.7');
assert.throws(() => renderAgentDemo(demo, wrongColumn, agentExpected), /Check Table 1/);

const pastedLink = 'DOI\nhttps://doi.org/10.1001/ARCHPEDI.162.10.994?utm_source=library#ref1\n';
const pasted = prepareDataset(pastedLink, notices, { before: '2018-05-01', after: asOf });
const pastedResult = independentResults(pasted);
assert.equal(pastedResult[noticeQuery][0].after_status, 'retracted');
assert.equal(pastedResult[noticeQuery][0].body_xref_count, null);
assert.equal(pastedResult[noticeQuery][0].body_locations, null);
const doiOnlyReport = renderReview({ data: pastedResult[noticeQuery] }, links);
assert.match(doiOnlyReport, /未提供可定位的正文段落/);
assert.match(doiOnlyReport, /https:\/\/doi\.org\/10\.1001\/archpedi\.162\.10\.994/);
assert.doesNotMatch(doiOnlyReport, /#Par8/);

const [noticeHeader, concern, retraction] = notices.trimEnd().split(/\r?\n/);
const datedEarlier = [noticeHeader, concern, retraction.replace(/2018-09-19|9\/19\/2018/, '2018-09-18')].join('\n');
assert.notEqual(datedEarlier.split('\n')[2], retraction);
const snapshotOptions = { before: '2018-09-19', after: asOf };
const drift = prepareDataset(pastedLink, notices, { ...snapshotOptions, previousNoticeText: datedEarlier });
const driftResult = independentResults(drift);
const [revised] = driftResult[noticeQuery];
assert.equal(revised.before_snapshot, 'previous');
assert.equal(revised.before_record_ids, revised.after_record_ids);
assert.equal(revised.before_first_retraction, '2018-09-18');
assert.equal(revised.after_first_retraction, '2018-09-19');
assert.equal(revised.baseline_order, 'same_day');
assert.equal(revised.status_changed, false);
assert.equal(revised.evidence_changed, true);
const revisedReport = renderReview({ data: driftResult[noticeQuery] });
assert.match(revisedReport, /2018-09-18.*仅较早核查可见/);
assert.match(revisedReport, /2018-09-19.*仅本次核查可见/);

const removed = prepareDataset(pastedLink, noticeHeader, { ...snapshotOptions, previousNoticeText: notices });
const removedResult = independentResults(removed);
const [previousOnly] = removedResult[noticeQuery];
assert.equal(previousOnly.before_status, 'retracted');
assert.equal(previousOnly.after_status, emptyStatus);
assert.deepEqual(previousOnly.after_notice_dois, []);
assert.equal(previousOnly.evidence_changed, true);

const fixture = [...readTable(read('fixtures/notice-lifecycle.csv')).records()].map((row) => ({
  ...row, list_id: row.kind === 'reference' ? 'fixture' : undefined,
  raw_doi: row.doi, doi: canonicalDoi(row.doi), notice_doi: canonicalDoi(row.notice_doi),
  before_date: '2020-08-31', after_date: '2020-12-31',
}));
const fixtureResult = independentResults(fixture);
const restored = fixtureResult[noticeQuery].find((row) => row.doi === '10.1159/000443123');
assert.equal(restored.reference_ids, 'r01,r02,r12');
assert.equal(restored.before_status, 'retracted');
assert.equal(restored.after_status, 'check_reinstatement');
const citedNotice = fixtureResult[noticeQuery].find((row) => row.doi === '10.33594/000000268');
assert.equal(citedNotice.after_status, 'check_notice_citation');
assert.equal(citedNotice.notice_target_dois, '10.1159/000443123');
assert.deepEqual(citedNotice.after_notice_dois, ['10.33594/000000268']);
assert.ok(fixtureResult[noticeQuery].every((row) => row.doi !== '10.3390/app10175872'));
assert.equal(fixtureResult[coverageQuery][0].duplicate_rows, 3);
assert.deepEqual(fixtureResult[gapsQuery].map((r) => r.body_xref_count), [null, null]);

if (values['ava-cli']) {
  const cli = resolve(values['ava-cli']);
  const dir = mkdtempSync(join(tmpdir(), 'ava-citation-audit-'));
  const file = join(dir, 'review.csv');
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' }));
  function queryCsv(csvPath, names) {
    const { datasetId } = run('source', csvPath, '--engine', 'duckdb');
    assert.ok(datasetId);
    try {
      return Object.fromEntries(names.map((name) => {
        const sql = fileURLToPath(new URL('queries/' + name + '.sql', import.meta.url));
        return [name, run('query', datasetId, '--dsl', '@' + sql).data];
      }));
    } finally {
      run('dispose', datasetId);
    }
  }
  function verifyCsvInAva(label, csvPath, results) {
    const actual = queryCsv(csvPath, Object.keys(results));
    for (const [name, reference] of Object.entries(results)) {
      assert.deepEqual(actual[name], reference, label + '/' + name);
    }
    console.log('AVA verified ' + label);
  }
  function verifyInAva(label, rows, results) {
    writeFileSync(file, toCsv(rows));
    verifyCsvInAva(label, file, results);
  }

  try {
    verifyInAva('published reading lists', reality, expected.published_lists);
    verifyInAva('DOI recovery: missing references 58 -> 57, citation markers 81 -> 73', supplemented, updated);
    verifyInAva('notice replay', replay, { [noticeQuery]: expected.notice_replay });
    verifyInAva('copied DOI link without body context', pasted, pastedResult);
    verifyInAva('same-day baseline and revised notice metadata', drift, driftResult);
    verifyInAva('notice present only in the earlier snapshot', removed, removedResult);
    verifyInAva('notice lifecycle fixture', fixture, fixtureResult);
    const benchmark = JSON.parse(read('benchmark/expected.json'));
    verifyCsvInAva('chronology benchmark sample', fileURLToPath(new URL('benchmark/sample.csv', import.meta.url)),
      { [benchmarkQuery]: benchmark.sample });
    verifyCsvInAva('Agent scores, provenance and task weights: All 13 pp, equal tasks 16.33 pp (avg) / 13.17 pp (best)',
      fileURLToPath(new URL('agent-benchmark/sample.csv', import.meta.url)), agentExpected);
    // Change one quotation, drop both copies of a cell, duplicate a source, and invalidate a tuned score.
    const damaged = agentSample
      .replace('wang,ReAct (best of 6),All,71,', 'wang,ReAct (best of 6),All,72,')
      .replace(/^\w+,ReAct \(avg\),Clean,.*\r?\n/gm, '')
      .replace(/^yao,ReAct \(best of 6\),Pick,.*\r?\n/m, '$&$&')
      .replace('wang,ReAct-Tuning (avg),Look,72,', 'wang,ReAct-Tuning (avg),Look,101,')
      .replace('wang,ReAct-Tuning (avg),Pick 2,8,', 'wang,ReAct-Tuning (avg),Pick 2,0,');
    writeFileSync(file, damaged);
    const checked = queryCsv(file, [agentSourceQuery, agentComparisonQuery, aggregationQuery]);
    assert.deepEqual(checked[aggregationQuery], aggregation.filter((r) => r.stat === 'best'));
    assert.equal(checked[agentSourceQuery].length, 14);
    assert.deepEqual(checked[agentSourceQuery].filter((r) => r.status !== 'match').map((r) => [r.task, r.status]),
      [['All', 'changed'], ['Clean', 'missing_both'], ['Pick', 'duplicate_cell']]);
    const byTask = Object.fromEntries(checked[agentComparisonQuery].map((r) => [r.task, r]));
    assert.deepEqual(Object.values(byTask).filter((r) => r.status === 'needs_review').map((r) => r.task),
      ['All', 'Clean', 'Look', 'Pick']);
    assert.deepEqual([byTask.All.best_gap_pp, byTask.Clean.mixed_gap_pp, byTask.Clean.average_gap_pp,
      byTask.Pick.best_gap_pp, byTask.Look.tuning_average_gap_pp], [null, null, null, null, null]);
    assert.equal(byTask.All.tuning_best_gap_pp, 13);
    assert.equal(byTask.Look.tuning_average_relative_pct, null);
    assert.equal(byTask['Pick 2'].tuning_average_gap_pp, 67);
    assert.equal(byTask['Pick 2'].tuning_average_relative_pct, null);
    assert.throws(() => renderAgentDemo(demo, damaged, checked), /All .*changed, source 71, quote 72/);
    console.log('AVA verified changed, missing, duplicate and invalid cells and a zero baseline');
    if (values['benchmark-full']) {
      verifyCsvInAva('full chronology benchmark', resolve(values['benchmark-full']), { [benchmarkQuery]: benchmark.full });
    }
  } finally {
    unlinkSync(file);
    rmdirSync(dir);
  }
}

console.log('Independent checks passed.');
if (!values['ava-cli']) {
  console.log('AVA skipped. Run node verify.mjs --ava-cli .ava-runtime/node_modules/@antv/ava/lib/cli/index.js to execute SQL.');
}
