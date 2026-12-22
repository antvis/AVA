#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdir, open, readFile, readdir, rm, stat } from 'node:fs/promises';
import { basename, delimiter, dirname, extname, isAbsolute, join, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isDeepStrictEqual as equal } from 'node:util';

import { auditScope, resolveFact } from './facts.mjs';
import { methodSQL, projection } from './method.mjs';
import { rows, requireValue as check } from './result.mjs';
import { analyze as trajectoryViews } from '../references/methods/trend/trajectories.mjs';
import { inferenceView, statisticalNote } from '../references/methods/statistics/binary-rates.mjs';
import { transferView } from '../references/methods/scenario/reallocation.mjs';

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

export async function writeNew(path, value) {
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

async function avaEntry() {
  const configured = process.env.AVA_CLI_JS;
  if (configured !== undefined) {
    // Windows treats a lone root separator as absolute on the current drive.
    const { root, ext } = parse(configured);
    const absolute = isAbsolute(configured) && (process.platform !== 'win32' || root.length > 1);
    check(
      absolute && ['.js', '.cjs', '.mjs'].includes(ext),
      'AVA_CLI_JS requires an absolute JavaScript file path. On Windows include the drive or a full UNC path.'
    );
    try {
      check((await stat(configured)).isFile(), 'Expected a file.');
    } catch (error) {
      throw new Error(`Invalid AVA_CLI_JS: ${error.message}`);
    }
    return configured;
  }
  if (process.platform !== 'win32') return;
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
  throw new Error('Could not find the @antv/ava npm CLI on PATH. Set AVA_CLI_JS to the absolute CLI file path.');
}

// Keep argv and stdin separate even on Windows, where npm's launcher is a .cmd file.
export async function runAVA(args, input) {
  const entry = await avaEntry();
  const argv = entry ? [entry, ...args] : args;
  return new Promise((resolveResult, reject) => {
    const child = spawn(entry ? process.execPath : 'ava', argv, { stdio: ['pipe', 'pipe', 'pipe'] });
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

export async function recordQuery(
  { evidence, datasetId, dsl, source, sourceId, snapshot, maxRows, maxResultBytes },
  invoke = runAVA
) {
  check(
    text(evidence) && text(datasetId) && text(dsl) && text(source),
    'query requires --evidence, datasetId, --dsl and --source.'
  );
  check(extname(dsl) === '.sql', 'Save the SQL query as a .sql file.');
  for (const id of [sourceId, snapshot])
    check(id === undefined || (text(id) && id === id.trim()), 'Expected a nonempty source or snapshot identifier.');
  const sql = await readFile(dsl, 'utf8');
  const args = ['query', datasetId, '--dsl', '-'];
  if (maxRows !== undefined) args.push('--max-rows', String(maxRows));
  if (maxResultBytes !== undefined) args.push('--max-result-bytes', String(maxResultBytes));
  const directory = resolve(evidence);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const result = await invoke(args, sql);
  validateResult(result);
  const body = {
    datasetId,
    source,
    ...(sourceId && { sourceId }),
    ...(snapshot && { snapshot }),
    language: 'sql',
    sql,
    executedAt: new Date().toISOString(),
    result,
  };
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
    const { queryId, source, snapshot, executedAt, result } = query;
    queries.push({
      queryId,
      source,
      snapshot,
      executedAt,
      columns: result.schema.map((c) => c.name),
      returnedRows: result.data.length,
      truncated: !!(result.truncated || result.truncatedBy),
    });
  }
  return queries;
}

// Query timestamps alone cannot identify snapshots. Avoid conflating two files with the same basename.
function snapshotGuard(review) {
  const used = new Map();
  return (record, label) => {
    check(label === undefined || (text(label) && label.trim() === label), 'Supply a visible snapshotLabel.');
    if (used.has(record)) {
      check(used.get(record) === label, 'Inconsistent snapshotLabel for one query.');
      return;
    }
    for (const [prior, otherLabel] of used) {
      const same =
        prior.sourceId && record.sourceId
          ? prior.sourceId === record.sourceId
          : prior.source.trim() === record.source.trim();
      if (!same) continue;
      if (prior.snapshot !== record.snapshot || (!record.snapshot && prior.datasetId !== record.datasetId)) {
        check(
          label && otherLabel && label !== otherLabel,
          'Mixed snapshots for ' +
            record.source +
            '. Refresh related sources or give each compared version a distinct snapshotLabel.'
        );
        review.push({
          source: record.source,
          snapshots: [otherLabel, label],
          reason: 'Verify metric definitions and cutoff times across snapshots.',
        });
      } else {
        check(!label || !otherLabel || label === otherLabel, 'One snapshot has conflicting labels.');
        if (prior.sql.trim() === record.sql.trim()) {
          const sorted = (r) => r.result.data.map((row) => JSON.stringify(row)).sort();
          check(
            equal(sorted(prior), sorted(record)),
            'Different results for the same SQL in one snapshot. Freeze the source and rerun.'
          );
        }
      }
    }
    used.set(record, label);
  };
}

// Named sources let a report reuse a single checked query in prose and visuals.
// Views are recomputed from the stored result, never accepted as supplied chart arrays.
export async function resolveEvidence(evidence, bindings, sources) {
  check(text(evidence) && object(sources), 'Provide evidence directory and sources.');
  check(object(bindings) && Object.keys(bindings).length, 'Supply one or more named claims.');
  const queries = new Map(),
    review = [],
    audited = new Map(),
    views = new Map(),
    claimRows = new Map(),
    emphasis = new Map(),
    claims = Object.create(null);
  const register = snapshotGuard(review);
  async function raw({ queryId, source, view }, reference = false) {
    check(!(source !== undefined && queryId !== undefined), 'Use either source or queryId.');
    if (source !== undefined) {
      check(text(source) && Object.hasOwn(sources, source), 'Unknown source: ' + source);
      queryId = sources[source].queryId;
    }
    check(typeof queryId === 'string' && queryIdPattern.test(queryId), 'Invalid queryId.');
    if (!queries.has(queryId)) {
      const record = validateEvidence(await readJSON(join(evidence, queryId + '.json')));
      check(queryId === record.queryId, 'Query ID and filename differ.');
      rows(record.result);
      queries.set(queryId, record);
    }
    const record = queries.get(queryId);
    if (source !== undefined && sources[source].basis !== undefined)
      check(text(sources[source].basis), 'Use a nonempty basis for ' + source);
    if (!reference) register(record, source !== undefined ? sources[source].snapshotLabel : undefined);
    const { result } = record;
    const scope = source === undefined ? undefined : sources[source].scope;
    const validated = async (data) => {
      if (!scope || (scope.view ?? undefined) !== view || audited.has(source)) return data;
      check(
        object(scope) && Object.keys(scope).every((k) => ['queryId', 'view', 'by', 'totals'].includes(k)),
        'Invalid scope.'
      );
      check(scope.queryId !== queryId, 'The population needs its own query.');
      const expected = await raw({ queryId: scope.queryId }, true);
      const a = queries.get(queryId),
        b = queries.get(scope.queryId);
      check(a.datasetId === b.datasetId, 'Population and measurements must use the same dataset.');
      check(a.snapshot === b.snapshot, 'Population and measurements must use the same snapshot.');
      check(a.sql.trim() !== b.sql.trim(), 'Independently obtain the population.');
      auditScope(data, expected, scope);
      const unit = scope.view === 'metrics' ? 'series' : data.length === 1 ? 'member' : 'members';
      audited.set(source, { by: scope.by, count: data.length, unit });
      return data;
    };
    if (view === undefined) return validated(result.data);
    check(
      source && sources[source].trajectories && ['metrics', 'annual', 'monthly'].includes(view),
      'Unknown evidence view.'
    );
    if (!views.has(source)) {
      const series = trajectoryViews(result, sources[source].trajectories);
      views.set(source, series);
      review.push({ source, coverage: series.coverage });
    }
    return validated(views.get(source)[view]);
  }
  // Reconcile original units first. Convert for text and graphics together, once.
  const projected = new Map(),
    intervals = new Map();
  async function project(binding) {
    const { source, view } = binding;
    if (view === 'statistics') {
      check(
        text(source) && Object.hasOwn(sources, source) && binding.queryId === undefined,
        'Statistics require a named source.'
      );
      const config = sources[source];
      check(!config.detailOf && !config.scope?.view, 'Check statistical inputs at the original grain.');
      await project({ source });
      if (!intervals.has(source))
        intervals.set(source, inferenceView(queries.get(config.queryId).result, config.statistics, review, source));
      return intervals.get(source);
    }
    if (view === 'transfer') {
      check(
        text(source) && Object.hasOwn(sources, source) && binding.queryId === undefined,
        'A transfer requires a named source.'
      );
      const config = sources[source];
      await project({ source });
      check(audited.has(source), 'A transfer scenario requires independently reconciled counts by segment.');
      return transferView(queries.get(config.queryId).result, config);
    }
    const data = await raw(binding);
    if (source === undefined || view !== undefined) {
      check(!sources[source]?.method, 'A method expects its SQL result, not another derived view.');
      return { data, labels: {}, visual: {} };
    }
    if (!projected.has(source)) {
      const config = sources[source];
      const { detailOf, params, method } = config;
      check(!method || config.scope?.view === undefined, 'Method scope must check original rows.');
      check(config.detail === undefined, 'Use detailOf to link a detail query to its summary.');
      if (detailOf !== undefined) {
        const parent = sources[detailOf];
        check(
          text(detailOf) &&
            Object.hasOwn(sources, detailOf) &&
            parent.method &&
            parent.params &&
            parent.detailOf === undefined &&
            !method &&
            !params,
          'Detail requires a summary with method and params.'
        );
        await project({ source: detailOf });
        const record = queries.get(config.queryId);
        check(
          record.datasetId === queries.get(parent.queryId).datasetId,
          'Detail and summary must use the same dataset.'
        );
        check(
          record.snapshot === queries.get(parent.queryId).snapshot,
          'Detail and summary must use the same snapshot.'
        );
        check(
          record.sql.trim() === (await methodSQL(parent.method, parent.params, true)),
          'Detail SQL does not match the summary parameters.'
        );
        projected.set(source, await projection({ ...config, method: parent.method, detail: true }, data));
      } else {
        if (params !== undefined) {
          check(
            method && queries.get(config.queryId).sql.trim() === (await methodSQL(method, params)),
            'Recorded SQL does not match method parameters.'
          );
        }
        projected.set(source, await projection(config, data));
      }
    }
    return projected.get(source);
  }
  for (const [id, binding] of Object.entries(bindings)) {
    check(/^[a-z][a-z0-9_-]*$/i.test(id) && object(binding), 'Invalid claim ID or binding: ' + id);
    const { source, view, fact } = binding;
    check(
      text(source) && object(fact) && Object.keys(binding).every((key) => ['source', 'view', 'fact'].includes(key)),
      'Bind each claim to a named source and a structured fact: ' + id
    );
    const { data, labels, changes } = await project(binding);
    try {
      const scope = sources[source].scope;
      if (view === 'transfer') {
        check(fact.op === 'value' && fact.by === undefined, 'Transfer exposes scenario values only.');
      } else if (view === 'statistics') {
        check(fact.op === 'value' && fact.by === 'segment', 'Select one segment and one statistical value.');
      } else if (!['value', 'change', 'share'].includes(fact.op) || scope) {
        check(
          scope && scope.view === view && (fact.by === undefined || scope.by === fact.by) && audited.has(source),
          'Independently reconcile the member set before ranking.'
        );
      }
      const metrics = view === 'metrics' ? views.get(source).definitions : undefined;
      const version = sources[source].snapshotLabel;
      const resolved = resolveFact(data, fact, metrics, labels, changes);
      claimRows.set(id, resolved.rowIndex);
      const prefix = version ? '[' + version + '] ' : '';
      claims[id] = prefix + resolved.text;
      if (resolved.emphasis)
        emphasis.set(id, { prefix: prefix + resolved.emphasis.prefix, shown: resolved.emphasis.shown });
      if (view === 'statistics')
        claims[id] += statisticalNote(data[resolved.rowIndex], fact, sources[source].statistics);
      if (fact.op === 'change' && !changes)
        review.push({
          claim: id,
          fields: [fact.before, fact.field],
          reason: 'Verify the metric and period order. The source does not declare any change pairs.',
        });
    } catch (error) {
      throw new Error(id + ': ' + error.message);
    }
  }
  return {
    claims,
    emphasis,
    claimRows,
    review,
    project,
    audited,
    get queryCount() {
      return queries.size;
    },
  };
}

const help = `AVA query evidence
  query <datasetId> --dsl query.sql --source sales --evidence directory [--snapshot version] [--max-rows 10000] [--max-result-bytes 1048576]
  index --evidence directory`;

async function main([command, ...args]) {
  if (!command || ['--help', '-h'].includes(command)) {
    process.stdout.write(help + '\n');
    return;
  }
  check(command === 'query' || command === 'index', help);
  const flags = command === 'query' ? ['dsl', 'source', 'snapshot', 'max-rows', 'max-result-bytes'] : [];
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(['evidence', ...flags].map((key) => [key, { type: 'string' }])),
  });
  check(text(values.evidence) && positionals.length === (command === 'query' ? 1 : 0), help);
  if (command === 'query')
    return recordQuery({
      ...values,
      datasetId: positionals[0],
      maxRows: values['max-rows'],
      maxResultBytes: values['max-result-bytes'],
    });
  return queryIndex(values.evidence);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (result) => {
      if (result !== undefined) process.stdout.write(JSON.stringify(result) + '\n');
    },
    (error) => {
      process.stderr.write(error.message + '\n');
      process.exitCode = 1;
    }
  );
}
