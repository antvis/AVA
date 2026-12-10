#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdir, open, readFile, readdir, rm } from 'node:fs/promises';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createDraft, verifyDraft, workflow } from './insight-draft.mjs';

const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const readJSON = async (path) => JSON.parse(await readFile(path, 'utf8'));
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const queryIdPattern = /^q_[a-f0-9]{64}$/;

function validateResult(result) {
  check(object(result) && Array.isArray(result.schema) && Array.isArray(result.data), 'Invalid AVA query result.');
  check(
    result.schema.every((column) => object(column) && text(column.name)),
    'Invalid result schema.'
  );
  check(result.data.every(object), 'Queries must return rows as objects.');
  check(result.truncated === undefined || result.truncated === true, 'Invalid truncation flag.');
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

const numeric = (value) => typeof value === 'number' && Number.isFinite(value);

function evidenceValue(query, { field, rowIndex = 0 }, label) {
  check(!query.result.truncated, `${label} cannot use truncated results.`);
  check(Number.isSafeInteger(rowIndex) && rowIndex >= 0, `Invalid rowIndex for ${label}.`);
  check(
    text(field) && query.result.schema.some((column) => column.name === field),
    `Unknown query field for ${label}: ${field}.`
  );
  return query.result.data[rowIndex]?.[field];
}

function bindEvidenceText(evidence, get) {
  const facts = new Map();
  for (const [id, binding] of Object.entries(evidence.facts ?? {})) {
    check(/^[a-z][a-z0-9_-]{0,63}$/.test(id) && object(binding), `Invalid evidence fact: ${id}.`);
    const value = evidenceValue(get(binding.queryId), binding, `Fact ${id}`);
    check(numeric(value) || text(value), `Fact ${id} must reference a number or nonempty text.`);
    facts.set(id, String(value));
  }

  const templates = {
    title: evidence.title,
    summary: evidence.summary,
    sections: Object.fromEntries(evidence.sections.map(({ id, conclusion }) => [id, conclusion])),
  };
  let used = false;
  const bind = (value) =>
    value.replace(/\{\{fact:([a-z][a-z0-9_-]*)\}\}|\{\{fact:/g, (_, id) => {
      check(id && facts.has(id), `Unknown or invalid evidence fact: ${id ?? '(malformed token)'}.`);
      used = true;
      return facts.get(id);
    });
  evidence.title = bind(evidence.title);
  evidence.summary = bind(evidence.summary);
  for (const section of evidence.sections) section.conclusion = bind(section.conclusion);
  return used ? templates : undefined;
}

function evidenceBindings({ facts = {}, metrics = [], sections }) {
  return [
    ...Object.entries(facts).map(([id, { queryId, field, rowIndex = 0 }]) => ['fact', id, queryId, field, rowIndex]),
    ...metrics.map(({ queryId, field, rowIndex = 0 }) => ['metric', queryId, field, rowIndex]),
    ...sections.map(({ id, queryId }) => ['section', id, queryId]),
  ]
    .map((binding) => JSON.stringify(binding))
    .sort()
    .join('\n');
}

function prepareEvidence(spec, previous, available) {
  check(object(spec), 'Evidence spec must be an object.');
  const previousText = previous?.textTemplates;
  const sections = new Map(
    (previous?.sections ?? []).map((section) => [
      section.id,
      { ...section, conclusion: previousText?.sections?.[section.id] ?? section.conclusion },
    ])
  );
  check(spec.sections === undefined || Array.isArray(spec.sections), 'sections must be an array.');
  const seen = new Set();
  for (const section of spec.sections ?? []) {
    check(
      object(section) && text(section.id) && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(section.id),
      'Each section needs a stable lowercase id.'
    );
    check(!seen.has(section.id), `Duplicate section id: ${section.id}.`);
    seen.add(section.id);
    sections.set(section.id, section);
  }
  const evidence = {
    metrics: [],
    definitions: [],
    limitations: [],
    ...previous,
    title: previousText?.title ?? previous?.title,
    summary: previousText?.summary ?? previous?.summary,
    ...spec,
    sections: [...sections.values()],
  };
  if (previous?.facts !== undefined || spec.facts !== undefined) {
    check(
      (previous?.facts === undefined || object(previous.facts)) && (spec.facts === undefined || object(spec.facts)),
      'facts must map IDs to query bindings.'
    );
    evidence.facts = { ...previous?.facts, ...spec.facts };
  }
  check(
    text(evidence.title) && text(evidence.summary) && evidence.sections.length,
    'Evidence spec requires title, summary and at least one section.'
  );
  for (const key of ['definitions', 'limitations'])
    check(Array.isArray(evidence[key]) && evidence[key].every(text), `${key} must contain strings.`);
  check(Array.isArray(evidence.metrics), 'metrics must be an array.');
  const queries = new Map();
  const get = (id) => {
    check(queryIdPattern.test(id) && available.has(id), `Unknown queryId: ${id}. Use the saved evidence index.`);
    const query = available.get(id);
    queries.set(id, query);
    return query;
  };
  for (const metric of evidence.metrics) {
    const query = get(metric.queryId);
    check(text(metric.label) && text(metric.field), 'Metrics require label and field.');
    metric.rowIndex ??= 0;
    const value = evidenceValue(query, metric, `Metric ${metric.label}`);
    check(
      numeric(value) || (text(value) && Number.isFinite(Number(value))),
      `Metric ${metric.label} must reference a finite number.`
    );
  }
  check(evidence.checks === undefined || Array.isArray(evidence.checks), 'checks must be an array.');
  const failures = [];
  for (const assertion of evidence.checks ?? []) {
    check(object(assertion) && text(assertion.label), 'Each check needs a label and query binding.');
    const value = evidenceValue(get(assertion.queryId), assertion, `Check ${assertion.label}`);
    if (value !== true) failures.push(assertion.label);
  }
  check(!failures.length, `Checks did not return true: ${failures.join('; ')}.`);

  for (const section of evidence.sections) {
    check(text(section.question) && text(section.conclusion), 'Sections require question and conclusion.');
    get(section.queryId);
  }
  const textTemplates = bindEvidenceText(evidence, get);
  if (previous?.checks?.length && spec.checks === undefined) {
    check(evidenceBindings(previous) === evidenceBindings(evidence), 'Evidence bindings changed. Supply updated checks.');
  }
  const { title, summary, metrics, checks, facts, definitions, limitations } = evidence;
  return {
    title,
    summary,
    metrics,
    checks,
    facts,
    definitions,
    limitations,
    sections: evidence.sections.map(({ id, question, conclusion, queryId }) => ({ id, question, conclusion, queryId })),
    textTemplates,
    queries: [...queries.values()],
  };
}

const escapeHTML = (value) =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function evidencePage(data, jsonFilename) {
  const queryLink = (id) => `<a href="#${escapeHTML(id)}"><code>${escapeHTML(id)}</code></a>`;
  const list = (items) => `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`;
  const notes = (heading, items) => (items.length ? `<h2>${heading}</h2>${list(items)}` : '');
  const queries = new Map(data.queries.map((query) => [query.queryId, query]));
  const sections = data.sections.map(({ question, conclusion, queryId, queryIds = [queryId] }) => `
    <section>
      <h3>${escapeHTML(question)}</h3>
      <p>${escapeHTML(conclusion)}</p>
      <p>查询 ${queryIds.map(queryLink).join('、')}</p>
    </section>`);
  const metrics = (data.metrics ?? []).map(({ label, field, rowIndex, queryId, unit }) => {
    const value = queries.get(queryId).result.data[rowIndex][field];
    return `${escapeHTML(label)} ${escapeHTML(value)} ${escapeHTML(unit ?? '')}（${queryLink(queryId)}）`;
  });
  const checks = (data.checks ?? []).map(({ label, queryId }) => `${escapeHTML(label)}（${queryLink(queryId)}）`);
  const records = data.queries.map(({ queryId, datasetId, source, sql, executedAt, result }) => `
    <section id="${escapeHTML(queryId)}">
      <h3><code>${escapeHTML(queryId)}</code></h3>
      <p>数据源 ${escapeHTML(source)} · 数据集 ${escapeHTML(datasetId)} · ${escapeHTML(executedAt)}</p>
      <details><summary>SQL</summary><pre>${escapeHTML(sql)}</pre></details>
      <details><summary>查询结果 · ${result.data.length} 行${result.truncated ? '（已截断）' : ''}</summary>
        <pre>${escapeHTML(JSON.stringify(result, null, 2))}</pre>
      </details>
    </section>`);

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>证据</title>
<style>
  body { max-width: 60rem; margin: 2rem auto; padding: 0 1rem; color: #202124; font: 1rem/1.6 system-ui, sans-serif; }
  h3 { overflow-wrap: anywhere; }
  section { border-top: 1px solid #dadce0; padding: .5rem 0 1rem; }
  details { margin-bottom: .5rem; }
  pre { overflow: auto; background: #f5f5f5; padding: .75rem; }
  code { overflow-wrap: anywhere; }
</style>
</head>
<body>
<main>
  <h1>证据</h1>
  ${data.title ? `<p>${escapeHTML(data.title)}</p>` : ''}
  <p><a href="${encodeURIComponent(jsonFilename)}" download>下载证据 JSON</a></p>
  ${data.summary ? `<p>${escapeHTML(data.summary)}</p>` : ''}
  ${sections.length ? `<h2>结论与依据</h2>${sections.join('')}` : ''}
  ${notes('指标', metrics)}
  ${notes('已通过的核验', checks)}
  ${notes('口径', (data.definitions ?? []).map(escapeHTML))}
  ${notes('局限', (data.limitations ?? []).map(escapeHTML))}
  <h2>查询记录</h2>
  ${records.join('')}
</main>
</body>
</html>
`;
}

export async function writeEvidence({ evidence, spec, output = 'evidence.html', previous }) {
  check(text(output) && extname(output).toLowerCase() === '.html', 'write requires a new .html output path.');
  check(text(evidence) || (text(previous) && text(spec)), 'write requires --evidence or both --previous and --spec.');
  check(!previous || text(spec), '--previous requires --spec.');
  const prior = previous ? await readJSON(previous) : undefined;
  check(!prior || (Array.isArray(prior.queries) && Array.isArray(prior.sections)), 'Invalid previous evidence JSON.');
  const available = new Map();
  for (const query of [...(prior?.queries ?? []), ...(evidence ? await queryIndex(evidence) : [])]) {
    available.set(query.queryId, validateEvidence(query));
  }

  let data = { sections: [], queries: [...available.values()] };
  if (spec) {
    const raw = await readJSON(spec);
    check(object(raw), 'Evidence spec must be an object.');
    check(raw.workflow === undefined || raw.workflow === workflow, 'Unknown evidence workflow.');
    check(!prior?.discoveryDraft || raw.workflow === workflow, 'Revise the saved discovery draft.');
    if (raw.workflow === workflow) {
      const verified = verifyDraft(raw, available);
      data = {
        title: raw.plan.title,
        summary: verified.selected[0].headline,
        discoveryDraft: raw,
        sections: verified.selected.map((finding, i) => {
          const notes = raw.sections[i].notes ?? [];
          const ids = new Set([finding.queryId, ...notes.flatMap(({ queryId, checkQueryId }) => [queryId, checkQueryId])]);
          return {
            id: finding.id,
            question: finding.headline,
            conclusion: [finding.claim, ...finding.notes].join(' '),
            queryId: finding.queryId,
            queryIds: [...ids],
          };
        }),
        questions: verified.questions,
        limitations: verified.questions
          .filter(({ limitation }) => limitation)
          .map(({ text, limitation }) => `${text} ${limitation}`),
        figures: verified.selected.map(({ id, figure }) => ({ findingId: id, ...figure })),
        queries: verified.queries,
      };
    } else data = prepareEvidence(raw, prior, available);
  }
  check(data.queries.length, 'No saved queries to include.');
  data.generatedAt = new Date().toISOString();
  const destination = resolve(output);
  const dataOutput = destination.slice(0, -extname(destination).length) + '.json';
  const html = evidencePage(data, basename(dataOutput));
  const json = JSON.stringify(data, null, 2) + '\n';
  await writeNew(destination, html);
  try {
    await writeNew(dataOutput, json);
  } catch (error) {
    await rm(destination);
    throw error;
  }
  return { output: destination, dataOutput, queryCount: data.queries.length };
}

const htmlEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const normalizeClaim = (value) => value.replace(/\s+/gu, ' ').trim();

export async function verifyHTML({ html, records }) {
  check(text(html) && text(records), 'verify-html requires --html and --records.');
  check(resolve(html) !== resolve(records).replace(/\.json$/i, '.html'), 'Supply the reader-facing report HTML.');
  const evidence = await readJSON(records);
  check(text(evidence.summary) && Array.isArray(evidence.sections) && evidence.sections.length, 'Write an evidence spec with a summary and sections first.');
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
    const id = tag.match(/\sid\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i)?.slice(1).find(Boolean);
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
  for (const [claim, shown, unit, raw] of reportText.matchAll(/([+−-]?\d[\d,]*(?:\.\d+)?)\s*([万亿])\s*(?:人|户|件|元)?\s*[（(]\s*([+−-]?\d[\d,]*(?:\.\d+)?)\s*(?:人|户|件|元)?\s*[）)]/g)) {
    const number = (value) => Number(value.replaceAll(',', '').replace('−', '-'));
    const expected = number(raw) / (unit === '亿' ? 1e8 : 1e4);
    const rounding = .501 * 10 ** -(shown.split('.')[1]?.length ?? 0);
    check(Math.abs(number(shown) - expected) <= rounding, `Inconsistent unit conversion in report HTML: ${claim}.`);
  }
  const claims = [
    ['summary', evidence.summary],
    ...evidence.sections.map(({ id, conclusion }) => [id, conclusion]),
  ];
  const missing = claims.filter(([, claim]) => !text(claim) || !reportText.includes(normalizeClaim(claim)));
  check(!missing.length, `Evidence claims missing or changed in report HTML: ${missing.map(([id]) => id).join(', ')}.`);
  return { verified: true, claimCount: claims.length };
}

const help = `AVA Skill evidence (Node.js 22.13+, AVA CLI on PATH)

  node evidence.mjs query <datasetId> --dsl query.sql --source sales.csv --evidence evidence
      [--max-rows 10000] [--max-result-bytes 1048576]
  node evidence.mjs index --evidence evidence
  node evidence.mjs discover --evidence evidence --spec plan.json --output draft.json
  node evidence.mjs check --evidence evidence --spec spec.json
  node evidence.mjs write --evidence evidence [--spec draft.json] [--output evidence.html]
      [--previous evidence-v1.json]
  node evidence.mjs verify-html --html report.html --records evidence.json

write exports saved SQL, results and findings as matching HTML and JSON evidence files.
The default pair is evidence.html and evidence.json. Existing files are never overwritten.
`;

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || ['--help', '-h'].includes(command)) return process.stdout.write(help);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(
      ['dsl', 'source', 'evidence', 'spec', 'output', 'previous', 'max-rows', 'max-result-bytes', 'html', 'records'].map(
        (key) => [key, { type: 'string' }]
      )
    ),
  });
  let result;
  if (command === 'query') {
    check(positionals.length === 1, 'query requires one datasetId.');
    result = await recordQuery({
      ...values,
      datasetId: positionals[0],
      maxRows: values['max-rows'],
      maxResultBytes: values['max-result-bytes'],
    });
  } else if (command === 'index') {
    check(text(values.evidence), 'index requires --evidence.');
    result = (await queryIndex(values.evidence)).map(
      ({ queryId, datasetId, source, language, executedAt, result }) => ({
        queryId,
        datasetId,
        source,
        language,
        executedAt,
        columns: result.schema.map((column) => column.name),
        returnedRows: result.data.length,
        truncated: result.truncated === true,
      })
    );
  } else if (command === 'discover' || command === 'check') {
    check(text(values.evidence) && text(values.spec), 'discover and check require --evidence and --spec.');
    const available = new Map((await queryIndex(values.evidence)).map((q) => [q.queryId, q]));
    const spec = await readJSON(values.spec);
    if (command === 'discover') {
      check(text(values.output) && extname(values.output) === '.json', 'discover requires a new --output .json file.');
      const draft = createDraft(spec, available);
      await writeNew(resolve(values.output), JSON.stringify(draft, null, 2));
      result = {
        output: resolve(values.output),
        candidateCount: draft.ranked.length,
        selected: draft.sections.map((s) => s.findingId),
        coverage: draft.coverage,
      };
    } else if (spec?.workflow === workflow) {
      const verified = verifyDraft(spec, available);
      result = { verified: true, findingCount: verified.selected.length, queryCount: verified.queries.length };
      if (verified.questions.length) result.questions = verified.questions;
    } else {
      check(spec?.workflow === undefined, 'Unknown evidence workflow.');
      const verified = prepareEvidence(spec, undefined, available);
      result = { verified: true, findingCount: verified.sections.length, queryCount: verified.queries.length };
    }
  } else if (command === 'write') {
    check(!positionals.length, 'write accepts named options only.');
    result = await writeEvidence(values);
  } else if (command === 'verify-html') {
    check(!positionals.length, 'verify-html accepts named options only.');
    result = await verifyHTML(values);
  } else throw new Error(`Unknown command: ${command}. Use --help.`);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
