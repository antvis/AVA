#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkTables } from './report-tables.mjs';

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

// Read markup as text. Never load resources or run scripts embedded in the report.
export function inspectHTML(blocks, claims = {}) {
  const issues = [];
  const error = (code, message) => issues.push({ code, severity: 'error', message });
  const clean = blocks
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const staticBody = clean.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)?.[1] ?? clean;
  const ids = new Set();
  const tableCaptions = [];
  for (const [tag, closing, name] of staticBody.matchAll(/<(\/?)([a-z][a-z0-9:_-]*)(?=[\s/>])[^>]*>/gi)) {
    const element = name.toLowerCase();
    if (closing) {
      if (element === 'table') tableCaptions.pop();
      continue;
    }
    if (element === 'table') tableCaptions.push(false);
    if (element === 'caption' && tableCaptions.length) {
      if (tableCaptions.at(-1))
        error('duplicate-caption', 'Duplicate HTML table caption. Give each table at most one caption.');
      tableCaptions[tableCaptions.length - 1] = true;
    }
    const id = tag
      .match(/\sid\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i)
      ?.slice(1)
      .find(Boolean);
    if (!id) continue;
    if (ids.has(id)) error('duplicate-id', `Duplicate HTML id: ${id}. Use unique IDs for sections and charts.`);
    ids.add(id);
  }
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
  for (const [claim, shown, unit, label, raw, rawLabel] of reportText.matchAll(
    /([+−-]?\d[\d,]*(?:\.\d+)?)\s*([万亿]|thousand|million|billion|trillion)\s*(人|户|件|元|people|households|items|orders|cases|units|dollars)?\s*[（(]\s*([+−-]?\d[\d,]*(?:\.\d+)?)\s*(人|户|件|元|people|households|items|orders|cases|units|dollars)?\s*[）)]/gi
  )) {
    if (label && rawLabel && label.toLowerCase() !== rawLabel.toLowerCase()) continue;
    const number = (value) => Number(value.replaceAll(',', '').replace('−', '-'));
    const expected =
      number(raw) / { 万: 1e4, 亿: 1e8, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 }[unit.toLowerCase()];
    const rounding = 0.501 * 10 ** -(shown.split('.')[1]?.length ?? 0);
    if (Math.abs(number(shown) - expected) > rounding)
      error('unit-conversion', `Inconsistent unit conversion in report HTML: ${claim}.`);
  }

  const missing = Object.entries(claims).filter(([, claim]) => !containsClaim(reportText, claim));
  if (missing.length)
    error(
      'missing-claim',
      'Evidence claims missing or changed in report HTML: ' + missing.map(([id]) => id).join(', ')
    );
  if (!blocks.trim()) error('empty-report', 'The report is empty. Generate it before verification.');
  else if (!reportText)
    issues.push({
      code: 'no-static-text',
      severity: 'review',
      message: 'No static body text found. Check the rendered output.',
    });
  issues.push(...checkTables(staticBody));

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
            expr +
              ' is inconsistent with the counts. The calculated percentage is approximately ' +
              expected.toFixed(fraction.length) +
              '%.'
          );
      }
    }
    // A list of components may not be exhaustive. Flag rather than block.
    const components = [
      /[（(]([\d,]{1,20})\s*(人|户|件|笔|起|份|个)[）)]\s*中[，, ]?([^。；;]{1,120}?)合计(?:占比?|约为|为)?\s*约?\s*(\d{1,3}(?:\.\d+)?)\s*[%％]/g,
      /\b(?:of|among)\s+([\d,]{1,20})\s+(people|households|items|orders|cases|units)\b,?\s*([^.;]{1,120}?)\s+(?:together|combined)\s+(?:account(?:ed)? for|represent(?:ed)?)\s+(?:about\s+)?(\d{1,3}(?:\.\d+)?)\s*%/gi,
    ];
    for (const pattern of components)
      for (const [, whole, unit, body, pct] of line.matchAll(pattern)) {
        const numbers = [
          ...body.matchAll(
            /(?<![\d.,−+-])(\d[\d,]*)\s*(人|户|件|笔|起|份|个|people\b|households\b|items\b|orders\b|cases\b|units\b)/gi
          ),
        ].filter((m) => m[2].toLowerCase() === unit.toLowerCase());
        const total = Number(whole.replaceAll(',', ''));
        const sum = numbers.reduce((v, m) => v + Number(m[1].replaceAll(',', '')), 0);
        if (numbers.length < 2 || !(total > 0) || !Number.isSafeInteger(total) || !Number.isSafeInteger(sum)) continue;
        const expected = (sum / total) * 100;
        if (Math.abs(expected - Number(pct)) > 0.5 * 10 ** -(pct.split('.')[1]?.length ?? 0) + 1e-10)
          issues.push({
            code: 'component-share',
            severity: 'review',
            message: `If the listed components make up the numerator, ${sum} ÷ ${total} gives about ${expected.toFixed(
              2
            )}% rather than ${pct}%. Check scope and denominator.`,
          });
      }
  }
  // Strict cutoffs and firsts require evidence beyond rounded prose.
  for (const [, markup] of staticBody.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/gi)) {
    const title = asText(markup);
    if (Object.values(claims).some((v) => normalizeClaim(v) === title)) continue;
    const reason =
      /过半|一半以上|超过一半|不足一半|\b(?:over|under|more than|less than|at least|fewer than) half\b|\bmajority\b/i.test(
        title
      )
        ? 'Check the 50% threshold using unrounded counts.'
        : /首次|首度|成为.{0,12}第一|\bfirst(?: ever| time)?\b/i.test(title)
        ? 'Inspect the full time series and preceding period to verify the first occurrence.'
        : '';
    if (reason)
      issues.push({
        code: 'heading-evidence',
        severity: 'review',
        message: '“' + title.slice(0, 100) + '” — ' + reason,
      });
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
    if (!file || extra.length) throw new Error('Usage: node preflight.mjs report.html');
    const result = inspectHTML(await readFile(file, 'utf8'));
    process.stdout.write(JSON.stringify(result) + '\n');
    if (result.status === 'blocked') process.exitCode = 1;
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 2;
  }
}
