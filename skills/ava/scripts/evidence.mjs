#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdir, open, readFile, readdir, rm } from 'node:fs/promises';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { answer, rows, requireValue as check } from './analyze.mjs';

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const readJSON = async (path) => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const queryIdPattern = /^q_[a-f0-9]{64}$/;

function validateResult(result) {
  check(Array.isArray(result?.schema) && result.schema.every((c) => text(c?.name)), 'Invalid AVA schema.');
  check(Array.isArray(result.data) && result.data.every(object), 'Expected query rows as objects.');
  check(result.truncated === undefined || typeof result.truncated === 'boolean', 'Invalid truncation flag.');
}

function validateEvidence(record) {
  check(object(record), 'Invalid query evidence.');
  const { queryId, ...body } = record;
  check(queryIdPattern.test(queryId) && queryId === `q_${digest(body)}`, 'Query evidence was changed or is invalid.');
  check(
    text(body.datasetId) && text(body.source) && text(body.sql) && text(body.executedAt),
    'Incomplete query evidence.'
  );
  validateResult(body.result);
  return record;
}

async function writeNew(path, value) {
  const file = await open(path, 'wx', 0o600);
  try {
    try {
      await file.writeFile(value);
    } finally {
      await file.close();
    }
  } catch (error) {
    await rm(path);
    throw error;
  }
}

async function windowsAvaEntry() {
  for (const item of (process.env.PATH ?? '').split(delimiter)) {
    if (!item) continue;
    const directory = resolve(item.replace(/^"|"$/g, ''));
    // npm places local shims in node_modules/.bin and global shims in the npm prefix.
    const modules = basename(directory).toLowerCase() === '.bin' ? dirname(directory) : join(directory, 'node_modules');
    const entry = join(modules, '@antv', 'ava', 'lib', 'cli', 'index.js');
    try {
      await access(join(directory, 'ava.cmd'));
      await access(entry);
      return entry;
    } catch {
      // Continue looking for the scoped AVA package.
    }
  }
  throw new Error('Could not find the @antv/ava npm CLI on PATH. Install it with npm install -g @antv/ava.');
}

// Keep argv and stdin separate even on Windows, where npm's launcher is a .cmd file.
export async function runAVA(args, input) {
  const windows = process.platform === 'win32';
  const argv = windows ? [await windowsAvaEntry(), ...args] : args;
  return new Promise((resolveResult, reject) => {
    const child = spawn(windows ? process.execPath : 'ava', argv, { stdio: ['pipe', 'pipe', 'pipe'] });
    const output = [];
    const errors = [];
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => errors.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(Buffer.concat(errors).toString('utf8').trim() || `AVA exited with code ${code}.`));
        return;
      }
      try {
        resolveResult(JSON.parse(Buffer.concat(output).toString('utf8')));
      } catch {
        reject(new Error('AVA returned invalid JSON; the operation outcome is uncertain. Do not retry automatically.'));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

export async function recordQuery({ evidence, datasetId, dsl, source, maxRows, maxResultBytes }, invoke = runAVA) {
  check(
    text(evidence) && text(datasetId) && text(dsl) && text(source),
    'query requires --evidence, datasetId, --dsl and --source.'
  );
  check(extname(dsl) === '.sql', 'Save the SQL query as a .sql file.');
  const sql = await readFile(dsl, 'utf8');
  check(sql.trim() && Buffer.byteLength(sql) <= 512 * 1024, 'DSL must be nonempty and at most 512 KiB.');
  const args = ['query', datasetId, '--dsl', '-'];
  for (const [flag, value, limit] of [
    ['--max-rows', maxRows, 10000],
    ['--max-result-bytes', maxResultBytes, Infinity],
  ]) {
    if (value !== undefined) {
      check(Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= limit, `Invalid ${flag}.`);
      args.push(flag, String(value));
    }
  }
  const directory = resolve(evidence);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const result = await invoke(args, sql);
  validateResult(result);
  const body = { datasetId, source, language: 'sql', sql, executedAt: new Date().toISOString(), result };
  const queryId = `q_${digest(body)}`;
  const evidenceOutput = join(directory, `${queryId}.json`);
  await writeNew(evidenceOutput, JSON.stringify({ queryId, ...body }, null, 2));
  return { ...result, queryId, evidenceOutput };
}

// Immutable files form the durable index; concurrent queries cannot overwrite each other.
export async function queryIndex(evidence) {
  const directory = resolve(evidence);
  const files = (await readdir(directory)).filter((name) => /^q_[a-f0-9]{64}\.json$/.test(name)).sort();
  const queries = [];
  for (const name of files) {
    const query = validateEvidence(await readJSON(join(directory, name)));
    check(name === `${query.queryId}.json`, 'Evidence filename does not match its queryId.');
    queries.push(query);
  }
  return queries;
}

const htmlEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const normalizeClaim = (value) => value.replace(/\s+/gu, ' ').trim();

// Each claim references one checked result. Multi-source facts can be joined in SQL.
// Rebuild the text from original query records on every check, including the final HTML check.
export async function checkEvidence({ evidence, spec, html }) {
  check(text(evidence) && text(spec), 'check requires --evidence and --spec.');
  const bindings = await readJSON(spec);
  check(object(bindings) && Object.keys(bindings).length, 'Supply one or more named claims.');
  const queries = new Map(),
    claims = Object.create(null);
  for (const [id, binding] of Object.entries(bindings)) {
    check(/^[a-z][a-z0-9_-]*$/i.test(id) && object(binding), 'Invalid claim ID or binding: ' + id);
    check(
      Object.keys(binding).every((key) => ['queryId', 'text', 'rowIndex'].includes(key)),
      'Unknown claim field: ' + id
    );
    const { queryId, text: template, rowIndex } = binding;
    check(typeof queryId === 'string' && queryIdPattern.test(queryId), 'Invalid queryId: ' + id);
    if (!queries.has(queryId)) {
      const record = validateEvidence(await readJSON(join(evidence, queryId + '.json')));
      check(queryId === record.queryId, 'Query ID and filename differ.');
      queries.set(queryId, rows(record.result));
    }
    const data = queries.get(queryId);
    const index = rowIndex ?? (data.length === 1 ? 0 : undefined);
    check(Number.isSafeInteger(index) && index >= 0 && index < data.length, 'Choose a valid rowIndex for ' + id);
    claims[id] = answer({ data: [data[index]] }, template);
  }
  if (html) await verifyHTML(html, claims);
  return { verified: true, claimCount: Object.keys(claims).length, queryCount: queries.size, claims };
}

// Match an entire numeric value at either end, e.g. 25 must not match -25 or 250.
function containsClaim(report, claim) {
  const literal = normalizeClaim(claim);
  const pattern = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const before = /^\d/.test(literal) ? '(?<![+−0-9-])(?<![0-9][.,])' : '';
  const after = /\d$/.test(literal) ? '(?![0-9%‰]|[.,][0-9])' : '';
  return new RegExp(before + pattern + after).test(report);
}

async function verifyHTML(html, claims) {
  const blocks = await readFile(html, 'utf8');
  const body = blocks.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i)?.[1] ?? blocks;
  const staticBody = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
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
      check(!tableCaptions.at(-1), 'Duplicate HTML table caption. Give each table at most one caption.');
      tableCaptions[tableCaptions.length - 1] = true;
    }
    const id = tag
      .match(/\sid\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i)
      ?.slice(1)
      .find(Boolean);
    if (!id) continue;
    check(!ids.has(id), `Duplicate HTML id: ${id}. Use unique IDs for sections and charts.`);
    ids.add(id);
  }
  const reportText = normalizeClaim(
    staticBody
      .replace(/<\/?(?:h[1-6]|p|br|li|td|th|div|section|figure|figcaption)\b[^>]*>/gi, ' ')
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
        if (name[0] !== '#') return htmlEntities[name] ?? entity;
        const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      })
  );
  for (const [claim, shown, unit, raw] of reportText.matchAll(
    /([+−-]?\d[\d,]*(?:\.\d+)?)\s*([万亿])\s*(?:人|户|件|元)?\s*[（(]\s*([+−-]?\d[\d,]*(?:\.\d+)?)\s*(?:人|户|件|元)?\s*[）)]/g
  )) {
    const number = (value) => Number(value.replaceAll(',', '').replace('−', '-'));
    const expected = number(raw) / (unit === '亿' ? 1e8 : 1e4);
    const rounding = 0.501 * 10 ** -(shown.split('.')[1]?.length ?? 0);
    check(Math.abs(number(shown) - expected) <= rounding, `Inconsistent unit conversion in report HTML: ${claim}.`);
  }

  const missing = Object.entries(claims).filter(([, claim]) => !containsClaim(reportText, claim));
  check(!missing.length, 'Evidence claims missing or changed in report HTML: ' + missing.map(([id]) => id).join(', '));
}

const help = `AVA query evidence
  query <datasetId> --dsl query.sql --source sales --evidence directory [--max-rows 10000] [--max-result-bytes 1048576]
  index --evidence directory
  check --evidence directory --spec claims.json [--html report.html]`;

async function main([command, ...args]) {
  if (!command || ['--help', '-h'].includes(command)) return console.log(help);
  const flags = new Map([
    ['query', ['dsl', 'source', 'max-rows', 'max-result-bytes']],
    ['index', []],
    ['check', ['spec', 'html']],
  ]);
  check(flags.has(command), help);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(['evidence', ...flags.get(command)].map((key) => [key, { type: 'string' }])),
  });
  check(text(values.evidence) && positionals.length === (command === 'query' ? 1 : 0), help);
  if (command === 'query')
    return recordQuery({
      ...values,
      datasetId: positionals[0],
      maxRows: values['max-rows'],
      maxResultBytes: values['max-result-bytes'],
    });
  if (command === 'index')
    return (await queryIndex(values.evidence)).map(({ queryId, source, executedAt, result }) => ({
      queryId,
      source,
      executedAt,
      columns: result.schema.map((c) => c.name),
      returnedRows: result.data.length,
      truncated: !!(result.truncated || result.truncatedBy),
    }));
  return checkEvidence(values);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (result) => {
      if (result !== undefined) console.log(JSON.stringify(result));
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    }
  );
}
