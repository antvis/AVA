import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const outputFields = [
  'kind', 'list_id', 'record_id', 'raw_doi', 'doi', 'notice_doi', 'notice_type',
  'notice_date', 'before_date', 'after_date', 'body_xref_count', 'body_locations', 'snapshot',
];

const noticeFields = [
  'record id', 'originalpaperdoi', 'retractiondoi', 'retractionnature', 'retractiondate',
];

const noticeTypes = new Set(['Retraction', 'Reinstatement', 'Expression of concern', 'Correction']);

function* parseRows(text) {
  let row = [];
  let field = '';
  let quoted = false;
  let hasQuotedField = false;
  for (let index = text.startsWith('\uFEFF') ? 1 : 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        if (index + 1 < text.length && ![',', '\r', '\n'].includes(text[index + 1])) {
          throw new Error('Unexpected text after a quoted CSV field');
        }
      } else {
        field += char;
      }
    } else if (char === ',' || char === '\r' || char === '\n') {
      row.push(field);
      field = '';
      if (char !== ',') {
        if (char === '\r' && text[index + 1] === '\n') index++;
        if (row.length > 1 || row[0] !== '' || hasQuotedField) yield row;
        row = [];
        hasQuotedField = false;
      }
    } else if (char === '"') {
      if (field !== '') throw new Error('Unexpected quote in an unquoted CSV field');
      quoted = true;
      hasQuotedField = true;
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('Unclosed quoted CSV field');
  if (field || row.length || hasQuotedField) yield [...row, field];
}

export function readTable(text) {
  const rows = parseRows(text);
  const fields = rows.next().value?.map((name) => name.trim().toLowerCase());
  if (!fields?.length) throw new Error('Missing CSV header');
  if (new Set(fields).size !== fields.length) throw new Error('Duplicate CSV columns');

  return {
    fields,
    *records() {
      for (const row of rows) {
        if (row.length !== fields.length) throw new Error('CSV row does not match the header');
        yield Object.fromEntries(fields.map((name, index) => [name, row[index]]));
      }
    },
  };
}

export function canonicalDoi(raw = '') {
  const text = raw.trim();
  const resolver = /^https?:\/\/(?:dx\.)?doi\.org\/([^?#]*)/i.exec(text);
  let value = text;
  if (resolver) {
    try {
      value = decodeURIComponent(resolver[1]);
    } catch {
      return null;
    }
  } else {
    value = text.replace(/^doi:\s*/i, '');
  }
  if (!/^10\.\d+(?:\.\d+)*\/\S+$/u.test(value)) return null;
  return value.replace(/[A-Z]/g, (char) => char.toLowerCase());
}

function isoDate(value, context) {
  const date = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.valueOf()) ||
      date.toISOString().slice(0, 10) !== value) {
    throw new Error(context + ' must be a valid YYYY-MM-DD date');
  }
  return value;
}

function noticeDate(raw, id) {
  const date = raw.trim().split(/\s+/, 1)[0];
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date);
  const iso = us ? [us[3], us[1].padStart(2, '0'), us[2].padStart(2, '0')].join('-') : date;
  return isoDate(iso, 'Date of notice ' + id);
}

export function prepareDataset(referenceText, noticeText, { before, after, previousNoticeText }) {
  const afterDate = isoDate(after, '--as-of');
  const beforeOverride = before === undefined ? undefined : isoDate(before, '--before');

  const references = readTable(referenceText);
  if (!references.fields.includes('doi')) throw new Error('References CSV requires a DOI column');
  const previousSnapshot = previousNoticeText === undefined ? 'current' : 'previous';

  const output = [];
  const datesByList = new Map();
  const referenceKeys = new Set();
  const wanted = new Set();
  let index = 0;
  for (const reference of references.records()) {
    index++;
    const listId = reference.list_id?.trim() || 'reading-list';
    const id = reference.reference_id?.trim() || String(index);
    const beforeDate = beforeOverride ?? isoDate(reference.list_date?.trim(), 'Baseline for ' + listId);
    if (beforeDate > afterDate) throw new Error('Baseline follows --as-of for ' + listId);
    if (datesByList.has(listId) && datesByList.get(listId) !== beforeDate) {
      throw new Error('Conflicting baseline dates for ' + listId);
    }
    datesByList.set(listId, beforeDate);
    const key = JSON.stringify([listId, id]);
    if (referenceKeys.has(key)) throw new Error('Duplicate reference ' + key);
    referenceKeys.add(key);
    const doi = canonicalDoi(reference.doi);
    if (doi) wanted.add(doi);
    const markerText = reference.body_xref_count?.trim() || '';
    const markerCount = markerText ? Number(markerText) : null;
    if (markerText && (!/^\d+$/.test(markerText) || !Number.isSafeInteger(markerCount))) {
      throw new Error('Invalid body citation count for ' + key);
    }
    output.push({
      kind: 'reference', list_id: listId, record_id: id, raw_doi: reference.doi.trim(),
      doi, before_date: beforeDate, after_date: afterDate,
      body_xref_count: markerCount, body_locations: reference.body_locations?.trim() || null,
      snapshot: previousSnapshot,
    });
  }
  if (!output.length) throw new Error('The reference CSV has no entries');

  for (const [snapshot, input] of [['current', noticeText], ['previous', previousNoticeText]]) {
    if (input === undefined) continue;
    const notices = readTable(input);
    if (!noticeFields.every((name) => notices.fields.includes(name))) {
      throw new Error('Notices CSV requires the five Retraction Watch columns listed in the README');
    }
    const noticeIds = new Set();
    for (const notice of notices.records()) {
      const doi = canonicalDoi(notice.originalpaperdoi);
      const noticeDoi = canonicalDoi(notice.retractiondoi);
      if (!wanted.has(doi) && !wanted.has(noticeDoi)) continue;

      const id = notice['record id'].trim();
      const type = notice.retractionnature.trim();
      if (!id || noticeIds.has(id)) throw new Error('Missing or duplicate notice ID ' + id + ' in ' + snapshot);
      if (!noticeTypes.has(type)) throw new Error('Unknown notice category for ' + id);
      noticeIds.add(id);
      output.push({
        kind: 'notice', record_id: id, doi, notice_doi: noticeDoi, notice_type: type,
        notice_date: noticeDate(notice.retractiondate, id), snapshot,
      });
    }
  }
  return output;
}

function csvCell(value) {
  const text = value ?? '';
  return /[,"\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function toCsv(rows, fields = outputFields) {
  return [
    fields.map(csvCell).join(','),
    ...rows.map((row) => fields.map((name) => csvCell(row[name])).join(',')),
  ].join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { before: { type: 'string' }, 'as-of': { type: 'string' }, 'previous-notices': { type: 'string' } },
  });
  if (positionals.length !== 3 || !values['as-of']) {
    throw new Error('Usage: node prepare.mjs REFERENCES.csv NOTICES.csv OUTPUT.csv --as-of YYYY-MM-DD [--before YYYY-MM-DD] [--previous-notices PREVIOUS.csv]');
  }

  const [references, notices, output] = positionals;
  const previous = values['previous-notices'];
  const inputs = previous === undefined ? [references, notices] : [references, notices, previous];
  if (inputs.some((path) => resolve(path) === resolve(output))) {
    throw new Error('Output must be different from the input files');
  }
  const rows = prepareDataset(readFileSync(references, 'utf8'), readFileSync(notices, 'utf8'), {
    before: values.before,
    after: values['as-of'],
    previousNoticeText: previous === undefined ? undefined : readFileSync(previous, 'utf8'),
  });
  writeFileSync(output, toCsv(rows));
  console.log('Prepared ' + rows.length + ' rows in ' + output);
}
