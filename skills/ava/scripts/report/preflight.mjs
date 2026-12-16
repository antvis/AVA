#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const htmlEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const normalizeClaim = (value) => value.replace(/\s+/gu, ' ').trim();

// Match an entire numeric value at either end, e.g. 25 must not match -25 or 250.
function containsClaim(report, claim) {
  const literal = normalizeClaim(claim);
  const pattern = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const before = /^\d/.test(literal) ? '(?<![+−0-9-])(?<![0-9][.,])' : '';
  const after = /\d$/.test(literal) ? '(?![0-9%‰]|[.,][0-9])' : '';
  return new RegExp(before + pattern + after).test(report);
}

// Check flat tables only. Nested tables, spans and multiple headers need manual review.
function checkColumns({ number, rows }, error) {
  const header = rows[0];
  if (!header?.count || header.hasRowHeader || rows.some((row, i) => i && row.section === 'thead')) return;
  if (header.section !== 'thead' && !header.headersOnly) return;
  const width = header.count;
  for (const [index, { section, count, headersOnly, startsWithHeader }] of rows.entries()) {
    if (!index || section === 'tfoot' || headersOnly) continue;
    const where = `Table ${number}, row ${index + 1}`;
    if (count !== width) {
      const fix =
        count === width + 1 && startsWithHeader
          ? 'The row header counts as a column. Check whether the first column needs a heading or a blank header cell.'
          : 'Check the alignment of header and data cells in each column.';
      error('table-columns', `${where} has ${count} column${count === 1 ? '' : 's'}. The header has ${width}. ${fix}`);
      break;
    }
  }
}

function checkMarkup(html, error) {
  const ids = new Set(),
    tables = [];
  let number = 0;
  const tags = /<(\/?)([a-z][\w:.-]*)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  for (const token of html.matchAll(tags)) {
    const [tag, closing, name] = token;
    const kind = name.toLowerCase();
    if (!closing) {
      const id = tag
        .match(/\sid\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i)
        ?.slice(1)
        .find(Boolean);
      if (id) {
        if (ids.has(id)) error('duplicate-id', `Duplicate HTML id: ${id}. Use unique IDs for sections and charts.`);
        ids.add(id);
      }
    }
    const table = tables.at(-1);
    if (kind === 'table') {
      if (!closing) {
        if (table) table.rows = null;
        tables.push({ number: ++number, rows: table ? null : [] });
      } else if (table) {
        if (table.rows) checkColumns(table, error);
        tables.pop();
      }
      continue;
    }
    if (!table) continue;
    if (kind === 'caption' && !closing) {
      if (table.caption)
        error('duplicate-caption', 'Duplicate HTML table caption. Give each table at most one caption.');
      table.caption = true;
    }
    if (!table.rows) continue;
    if (['thead', 'tbody', 'tfoot'].includes(kind)) {
      table.section = closing ? null : kind;
      table.row = null;
    } else if (kind === 'tr') {
      table.row = closing ? null : { section: table.section, count: 0, headersOnly: true };
      if (table.row) table.rows.push(table.row);
    } else if (!closing && table.row && (kind === 'td' || kind === 'th')) {
      const { row } = table;
      if (/\s(?:rowspan|colspan)\s*=/i.test(tag)) {
        table.rows = null;
        continue;
      }
      if (/\sscope\s*=\s*["']?row(?:group)?\b/i.test(tag)) row.hasRowHeader = true;
      row.count++;
      if (kind === 'td') row.headersOnly = false;
      else if (row.count === 1) row.startsWithHeader = true;
    }
  }
}

// Read markup as text. Never load resources or run scripts embedded in the report.
export function inspectHTML(blocks, claims = {}) {
  const issues = [];
  const error = (code, message) => issues.push({ code, severity: 'error', message });
  const clean = blocks
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const staticBody = clean.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)?.[1] ?? clean;
  checkMarkup(staticBody, error);
  const asText = (html) =>
    normalizeClaim(
      html
        .replace(/<\/?(?:h[1-6]|p|br|li|td|th|div|section|figure|figcaption)\b[^>]*>/gi, ' ')
        .replace(/<\/?[a-z][^>]*>/gi, '')
        .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
          if (name[0] !== '#') return htmlEntities[name] ?? entity;
          const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
          return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
        })
    );
  const reportText = asText(staticBody);
  const missing = Object.entries(claims).filter(([, claim]) => !containsClaim(reportText, claim));
  if (missing.length)
    error(
      'missing-claim',
      'Evidence claims missing or changed in report HTML: ' + missing.map(([id]) => id).join(', ')
    );
  if (!blocks.trim()) error('empty-report', 'The report is empty. Generate the report before verification.');
  else if (!reportText)
    issues.push({
      code: 'no-static-text',
      severity: 'review',
      message: 'No static body text found. Inspect the rendered report.',
    });

  // Keep arithmetic within a single statement. Never combine cells or use
  // nearby percentages to guess the subject of an unrelated heading.
  const paragraphs = staticBody.split(/<\/?(?:h[1-6]|p|br|li|td|th|div|section|figure|figcaption)\b[^>]*>/i);
  let ratios = 0;
  for (const part of paragraphs) {
    const line = asText(part);
    for (const match of line.matchAll(
      /(?<![\d.,/÷−+-])(\d{1,3}(?:,\d{3})+|\d{1,16})\s*[/÷]\s*(\d{1,3}(?:,\d{3})+|\d{1,16})\s*(?:=|＝|≈)\s*([+-]?\d{1,12}(?:\.(\d{1,8}))?)\s*[%％]/gu
    )) {
      const [expr, a, b, shown, fraction = ''] = match;
      // A final fraction in a larger formula is not the entire left side.
      if (/[+−×*/÷-]\s*$/u.test(line.slice(0, match.index))) continue;
      const n = Number(a.replaceAll(',', '')),
        d = Number(b.replaceAll(',', ''));
      if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) continue;
      ratios++;
      if (!d) error('zero-denominator', expr + ' has a zero denominator. The percentage is undefined.');
      else {
        const expected = (n / d) * 100;
        if (Math.abs(Number(shown) - expected) > 0.5 * 10 ** -fraction.length + 1e-10)
          error(
            'percentage',
            expr + ' is incorrect. The counts imply approximately ' + expected.toFixed(fraction.length) + '%.'
          );
      }
    }
  }
  return {
    status: issues.some((i) => i.severity === 'error') ? 'blocked' : 'needs-review',
    coverage: 'static-html',
    checks: { quotedClaims: Object.keys(claims).length, explicitRatios: ratios },
    issues,
    excluded: ['source data', 'business definitions', 'free-text conclusions', 'browser rendering'],
  };
}

export function verifyHTML(blocks, claims) {
  const result = inspectHTML(blocks, claims);
  if (result.status === 'blocked')
    throw new Error(
      result.issues
        .filter((i) => i.severity === 'error')
        .map((i) => i.message)
        .join('\n')
    );
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [file, ...extra] = process.argv.slice(2);
    if (!file || extra.length) throw new Error('Usage: node report/preflight.mjs report.html');
    const result = inspectHTML(await readFile(file, 'utf8'));
    process.stdout.write(JSON.stringify(result) + '\n');
    if (result.status === 'blocked') process.exitCode = 1;
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 2;
  }
}
