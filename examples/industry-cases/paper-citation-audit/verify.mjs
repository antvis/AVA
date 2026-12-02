import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const beforeDate = '2020-08-31';
const afterDate = '2020-12-31';

function read(name) {
  return readFileSync(new URL(name, import.meta.url), 'utf8');
}

// The pinned sample has no embedded commas, quotes, or line breaks in fields.
const [header, ...lines] = read('./snapshot.csv').trimEnd().split(/\r?\n/);
const fields = header.split(',');
const rows = lines.map((line) => {
  const cells = line.split(',');
  assert.equal(cells.length, fields.length);
  assert.ok(!line.includes('"'));
  return Object.fromEntries(fields.map((field, i) => [field, cells[i]]));
});

function canonicalDoi(raw) {
  const asciiLower = raw.trim().replace(/[A-Z]/g, (char) => char.toLowerCase());
  const doi = asciiLower.replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '');
  return /^10\.\d+(\.\d+)*\/\S+$/.test(doi) ? doi : null;
}

const references = rows.filter((row) => row.kind === 'reference');
const publications = new Map();
let missing = 0;
let invalid = 0;
for (const row of references) {
  const doi = canonicalDoi(row.doi);
  if (!row.doi.trim()) missing++;
  else if (!doi) invalid++;
  else publications.set(doi, (publications.get(doi) ?? 0) + 1);
}
const usable = references.length - missing - invalid;

const notices = rows.filter((row) => row.kind === 'notice').sort((a, b) => {
  return a.notice_date.localeCompare(b.notice_date) || a.record_id.localeCompare(b.record_id);
});

function stateAt(doi, cutoff) {
  const paperEvidence = [];
  const noticeEvidence = [];
  let state = 'no_notice_in_snapshot';
  let lifecycleDate = null;
  for (const notice of notices) {
    if (notice.notice_date > cutoff) break;
    if (canonicalDoi(notice.notice_doi) === doi) noticeEvidence.push(notice);
    if (canonicalDoi(notice.doi) !== doi) continue;

    paperEvidence.push(notice);
    switch (notice.notice_type) {
      case 'Retraction':
      case 'Reinstatement': {
        const next = notice.notice_type === 'Retraction' ? 'retracted' : 'check_reinstatement';
        if (notice.notice_date === lifecycleDate && state !== next) state = 'check_conflicting_notices';
        else state = next;
        lifecycleDate = notice.notice_date;
        break;
      }
      case 'Expression of concern':
        if (!lifecycleDate) state = 'check_concern';
        break;
      case 'Correction':
        if (state === 'no_notice_in_snapshot') state = 'check_correction';
        break;
      default:
        assert.fail(`Unexpected notice type: ${notice.notice_type}`);
    }
  }
  const isNotice = noticeEvidence.length > 0;
  if (state === 'no_notice_in_snapshot' && isNotice) state = 'check_notice_citation';
  const evidence = paperEvidence.length ? paperEvidence : noticeEvidence;
  const targets = [...new Set(noticeEvidence.map((row) => canonicalDoi(row.doi)))].sort();
  return {
    state,
    recordIds: evidence.map((row) => row.record_id).join(',') || null,
    targetDois: targets.join(',') || null,
  };
}

const timeline = [...publications.keys()].sort().map((doi) => {
  const before = stateAt(doi, beforeDate);
  const after = stateAt(doi, afterDate);
  return {
    doi,
    citation_rows: publications.get(doi),
    before_date: beforeDate,
    before_status: before.state,
    before_record_ids: before.recordIds,
    after_date: afterDate,
    after_status: after.state,
    after_record_ids: after.recordIds,
    status_changed: before.state !== after.state,
    notice_target_dois: after.targetDois,
  };
});

const expected = JSON.parse(read('./expected-results.json'));
assert.deepEqual(expected['01-doi-coverage'], [{
  reference_rows: references.length,
  usable_doi_rows: usable,
  unique_dois: publications.size,
  duplicate_rows: usable - publications.size,
  missing_doi_rows: missing,
  invalid_doi_rows: invalid,
}]);
assert.deepEqual(expected['02-review-timeline'], timeline);
console.log(`Verified ${references.length} reference rows and ${timeline.length} DOI histories.`);
