#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdir, open, readFile, readdir, rm } from 'node:fs/promises';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, isDeepStrictEqual as equal } from 'node:util';

import { trajectoryViews } from './trajectories.mjs';
import { auditScope, resolveFact } from './facts.mjs';
import { statistics } from './statistics.mjs';
import { methodSQL, projection, transferView } from './method.mjs';
import { answer, displayNumber, rows, requireValue as check } from './analyze.mjs';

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
    queries.push(query);
  }
  return queries;
}

const htmlEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const normalizeClaim = (value) => value.replace(/\s+/gu, ' ').trim();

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
          reason: '确认跨版本比较的口径与截止时间。',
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

// Keep the raw query and reconstruct all intervals before any selection or display rounding.
function inferenceView(result, options, review, source) {
  check(
    object(options) && Object.keys(options).every((k) => ['mode', 'familySize', 'minimumPP'].includes(k)),
    'Supply statistics mode, familySize and optional minimumPP.'
  );
  const { mode, familySize, minimumPP } = options;
  const output = statistics(mode, result, familySize, minimumPP);
  const single = mode === 'rate';
  const labels = {
    segment: '群体',
    successes: '成功数',
    eligible: '合格数',
    ratePct: '成功率（%）',
    lowPct: '逐项 95% 下限（%）',
    highPct: '逐项 95% 上限（%）',
    referenceSuccesses: '参照成功数',
    referenceEligible: '参照合格数',
    referenceRatePct: '参照率（%）',
    differencePP: '率差（个百分点）',
    lowPP: '逐项 95% 下限（个百分点）',
    highPP: '逐项 95% 上限（个百分点）',
    fisherP: 'Fisher 双侧 p',
    holmP: 'Holm 校正 p',
    status: '复验状态',
    intervalVsMinimum: '区间与 ' + minimumPP + ' 个百分点门槛',
  };
  if (mode === 'bounds') {
    const status = { guaranteed: '必达', impossible: '不可达', unresolved: '待定' };
    const data = output.data.map((r) => ({
      ...r,
      ok_bounds: r.lowerPP >= -100 && r.lowerPP <= r.upperPP && r.upperPP <= 100,
      status: status[r.status],
    }));
    check(
      data.every((r) => r.ok_bounds),
      'Invalid outcome bounds.'
    );
    Object.assign(labels, {
      pending: '待定数',
      referencePending: '参照待定数',
      lowerPP: '最终差值下界（个百分点）',
      upperPP: '最终差值上界（个百分点）',
      requiredIfNone: '参照待定全失败时所需新增成功数',
      requiredIfAll: '参照待定全成功时所需新增成功数',
      status: '至少 ' + minimumPP + ' 个百分点',
    });
    const columns = [
      'segment',
      'lowerPP',
      'upperPP',
      'status',
      'successes',
      'eligible',
      'pending',
      'referenceSuccesses',
      'referenceEligible',
      'referencePending',
      'requiredIfNone',
      'requiredIfAll',
    ];
    const notice = '按原始分母枚举待定结果的两个极端。所需新增成功数为横线时，剩余名额不足。';
    review.push({ source, reason: '核实分母已锁定、待定人数包含在内、两侧结果可分别取到上下界。' });
    return { data, labels, notice, changes: [], visual: { type: 'table', layout: 'fields', columns, decimals: 4 } };
  }
  const columns = single
    ? ['segment', 'successes', 'eligible', 'ratePct', 'lowPct', 'highPct', 'status']
    : [
        'segment',
        'eligible',
        'referenceEligible',
        'differencePP',
        'lowPP',
        'highPP',
        ...(minimumPP === undefined ? [] : ['intervalVsMinimum']),
        'holmP',
        'status',
      ];
  const status = {
    estimated: '已估计',
    insufficient_support: '样本不足，仅描述',
    no_denominator: '无有效分母',
    test_unavailable: '检验不可用',
  };
  const comparison = { above: '高于', below: '低于', overlaps: '接触或跨越' };
  const data = output.data.map((r) => {
    const observed = single ? r.ratePct : r.differencePP;
    const lo = single ? r.lowPct : r.lowPP,
      hi = single ? r.highPct : r.highPP;
    const ok_interval =
      lo === null
        ? hi === null && ['insufficient_support', 'no_denominator'].includes(r.status)
        : Number.isFinite(observed) && lo <= observed && observed <= hi && lo >= (single ? 0 : -100) && hi <= 100;
    check(ok_interval, 'The confidence bounds do not bracket the observed effect.');
    return {
      ...r,
      ok_interval,
      sufficient_screening_support: r.status !== 'insufficient_support' && r.status !== 'no_denominator',
      status: status[r.status],
      ...(!single && { intervalVsMinimum: comparison[r.intervalVsMinimum] ?? null }),
    };
  });
  review.push({
    source,
    interval: output.interval,
    test: output.test,
    reason: '核实独立抽样、对照、选组与计划比较范围。区间是逐项估计，不能证明干预收益。',
  });
  const uncertain = output.data.filter((r) => r.intervalVsMinimum === 'overlaps').length;
  const notice = uncertain
    ? '全部比较中有 ' + uncertain + ' 组的逐项 95% 区间接触或跨过 ' + minimumPP + ' 个百分点，尚不能确认超过门槛。'
    : '';
  const visual = { type: 'table', layout: 'fields', columns, decimals: 4 };
  const [y, low, high] = single ? ['ratePct', 'lowPct', 'highPct'] : ['differencePP', 'lowPP', 'highPP'];
  if (data.length > 1 && data.every((r) => Number.isFinite(r[low]) && Number.isFinite(r[high]))) {
    visual.companions = [
      {
        caption: single ? '各组成功率与逐项 95% 置信区间' : '各组率差与逐项 95% 置信区间',
        type: 'interval',
        x: 'segment',
        y,
        low,
        high,
      },
    ];
  }
  return { data, labels, notice, changes: [], visual };
}

// Named sources let a report reuse a single checked query in prose and visuals.
// Views are recomputed from the stored result, never accepted as supplied chart arrays.
export async function resolveEvidence(evidence, bindings, sources = {}) {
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
      const from = scope.view === 'metrics' ? '条序列' : '个对象';
      audited.set(source, { by: scope.by, count: data.length, unit: from });
      return data;
    };
    if (view === undefined) return validated(result.data);
    check(
      source && sources[source].trajectories && ['metrics', 'annual', 'monthly'].includes(view),
      'Unknown evidence view.'
    );
    if (!views.has(source)) views.set(source, trajectoryViews(result, sources[source].trajectories));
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
      const { decomposition, data: counts } = await project({ source });
      const { scope, transfer } = sources[source];
      check(
        decomposition &&
          audited.has(source) &&
          scope?.view === undefined &&
          scope.by === 'segment' &&
          ['n0', 'd0', 'n1', 'd1'].every((k) => scope.totals?.includes(k)),
        'A transfer scenario requires independently reconciled counts by segment.'
      );
      return transferView(decomposition, transfer, counts);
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
        const counts = config.scope?.totals;
        const reference = ['n0', 'd0', 'n1', 'd1'].every((k) => counts?.includes(k))
          ? queries.get(config.scope.queryId)?.result.data
          : undefined;
        projected.set(source, await projection(config, data, reference));
      }
    }
    return projected.get(source);
  }
  for (const [id, binding] of Object.entries(bindings)) {
    check(/^[a-z][a-z0-9_-]*$/i.test(id) && object(binding), 'Invalid claim ID or binding: ' + id);
    check(
      Object.keys(binding).every((key) =>
        ['queryId', 'source', 'view', 'text', 'rowIndex', 'assert', 'decimals', 'fact'].includes(key)
      ),
      'Unknown claim field: ' + id
    );
    const { data, labels, changes } = await project(binding);
    try {
      if (Object.hasOwn(binding, 'fact')) {
        check(
          object(binding.fact) &&
            text(binding.source) &&
            Object.keys(binding).every((k) => ['source', 'view', 'fact'].includes(k)),
          'A structured fact cannot include a hand-written sentence, assertion or row index.'
        );
        const scope = sources[binding.source].scope;
        if (binding.view === 'transfer') {
          check(binding.fact.op === 'value' && binding.fact.by === undefined, 'Transfer exposes scenario values only.');
        } else if (binding.view === 'statistics') {
          check(
            binding.fact.op === 'value' && binding.fact.by === 'segment',
            'Select one segment and one statistical value.'
          );
        } else if (!['value', 'change'].includes(binding.fact.op) || scope) {
          check(
            scope &&
              scope.view === binding.view &&
              (binding.fact.by === undefined || scope.by === binding.fact.by) &&
              audited.has(binding.source),
            'Independently reconcile the member set before ranking.'
          );
        }
        const metrics = binding.view === 'metrics' ? views.get(binding.source).definitions : undefined;
        const version = sources[binding.source].snapshotLabel;
        const resolved = resolveFact(data, binding.fact, metrics, labels, changes);
        claimRows.set(id, resolved.rowIndex);
        const prefix = version ? '【' + version + '】' : '';
        claims[id] = prefix + resolved.text;
        if (resolved.emphasis)
          emphasis.set(id, { prefix: prefix + resolved.emphasis.prefix, shown: resolved.emphasis.shown });
        if (binding.view === 'statistics') {
          const r = data[resolved.rowIndex];
          const { mode, minimumPP } = sources[binding.source].statistics;
          if (mode === 'bounds')
            claims[id] +=
              '按至少 ' + minimumPP + ' 个百分点的门槛，本批结果' + (r.status === '待定' ? '仍待定' : r.status) + '。';
          else if (binding.fact.field === 'differencePP' && r.lowPP !== null) {
            const precision = Math.max(2, binding.fact.decimals ?? 2);
            claims[id] +=
              '逐项 95% 区间为 ' +
              displayNumber(r.lowPP, precision) +
              ' 至 ' +
              displayNumber(r.highPP, precision) +
              ' 个百分点。';
            if (minimumPP !== undefined)
              claims[id] += '区间' + r.intervalVsMinimum + ' ' + minimumPP + ' 个百分点的门槛。';
          }
        }
        if (binding.fact.op === 'change' && !changes)
          review.push({
            claim: id,
            fields: [binding.fact.before, binding.fact.field],
            reason: '核实指标身份和时期顺序，来源未声明 changes。',
          });
      } else {
        claims[id] = answer({ data }, binding.text, binding);
      }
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

// Compare two small report specs without replaying any external query.
async function revision(previous, next, evidence, claims) {
  check(
    object(previous?.sources) && object(previous?.claims) && object(next.sources),
    'Use full report specs for revisions.'
  );
  const before = previous.sources,
    after = next.sources;
  const keys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const ids = (spec) => {
    const bindings = [...Object.values(spec.sources), ...Object.values(spec.claims)];
    for (const section of spec.sections ?? []) {
      bindings.push(
        section.visual,
        ...(section.visuals ?? []),
        ...(section.blocks ?? []).flatMap((b) => b.pair ?? [b.visual])
      );
    }
    return new Set(bindings.flatMap((s) => [s?.queryId, s?.scope?.queryId]).filter(Boolean));
  };
  const oldQueries = ids(previous),
    newQueries = ids(next);
  const changedSources = keys(before, after).filter((k) => !equal(before[k], after[k]));
  const changedBasis = new Set();
  for (const name of changedSources) {
    const a = before[name],
      b = after[name];
    if (a && b && a.basis !== b.basis) changedBasis.add(name);
  }
  for (const [name, b] of Object.entries(after)) {
    if (b.detailOf && changedSources.includes(b.detailOf) && !changedSources.includes(name)) changedSources.push(name);
  }
  // Retiring a measurement also retires its aliases, direct visuals and linked evidence.
  for (const [name, old] of Object.entries(before)) {
    if (!changedBasis.has(name) && !changedBasis.has(old.detailOf)) continue;
    check(
      !newQueries.has(old.queryId) && !newQueries.has(old.scope?.queryId),
      name + ': basis changed. Refresh all references to the old measurement, population and detail.'
    );
  }
  const impacted = ({ source, view }) => {
    if (!changedSources.includes(source)) return false;
    if (view || !before[source] || !after[source] || after[source].detailOf) return true;
    // Scenario-only changes leave the measured facts intact.
    const measured = (config) =>
      Object.fromEntries(
        Object.entries(config).filter(([k]) => !['transfer', 'statistics', 'trajectories'].includes(k))
      );
    return !equal(measured(before[source]), measured(after[source]));
  };
  const changedClaims = keys(previous.claims, next.claims).filter(
    (k) => !equal(previous.claims[k], next.claims[k]) || impacted(next.claims[k])
  );
  const affected = (v) =>
    typeof v === 'string'
      ? v.startsWith('@') && changedClaims.includes(v.slice(1))
      : Array.isArray(v)
      ? v.some(affected)
      : object(v) && (impacted(v) || changedClaims.includes(v.claim) || Object.values(v).some(affected));
  const header = ({ title, subtitle, highlights, summary }) => [title, subtitle, highlights, summary];
  const changedHeader =
    !equal(header(previous), header(next)) ||
    affected(header(next)) ||
    [...(next.highlights ?? []), ...(next.summary ?? [])].some((id) => changedClaims.includes(id));
  const changedSections = [];
  for (const [i, section] of (next.sections ?? []).entries()) {
    if (
      !equal(previous.sections?.[i], section) ||
      section.claims?.some((k) => changedClaims.includes(k)) ||
      affected(section)
    )
      changedSections.push(i + 1);
  }
  // Rebuild both statements from the local evidence. A retired query may
  // already be unavailable. Never use its absence as proof of no change.
  let supersededClaims = [];
  if (changedClaims.some((id) => Object.hasOwn(previous.claims, id))) {
    try {
      const old = await resolveEvidence(evidence, previous.claims, previous.sources);
      supersededClaims = changedClaims
        .filter((id) => Object.hasOwn(old.claims, id) && old.claims[id] !== claims[id])
        .map((id) => ({ id, previous: old.claims[id], current: claims[id] ?? null }));
    } catch {
      supersededClaims = null;
    }
  }
  return {
    supersededClaims,
    newQueries: [...newQueries].filter((id) => !oldQueries.has(id)),
    changedSources,
    changedClaims,
    changedHeader,
    changedSections,
  };
}

// Match an entire numeric value at either end, e.g. 25 must not match -25 or 250.
function containsClaim(report, claim) {
  const literal = normalizeClaim(claim);
  const pattern = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const before = /^\d/.test(literal) ? '(?<![+−0-9-])(?<![0-9][.,])' : '';
  const after = /\d$/.test(literal) ? '(?![0-9%‰]|[.,][0-9])' : '';
  return new RegExp(before + pattern + after).test(report);
}

export function verifyHTML(blocks, claims) {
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

export async function checkEvidence({ evidence, spec, html, runtime, previous }) {
  check(text(spec), 'Supply --spec.');
  const specData = await readJSON(spec);
  const full = object(specData?.claims) && object(specData?.sources);
  const resolved = await resolveEvidence(evidence, full ? specData.claims : specData, full ? specData.sources : {});
  const { claims } = resolved;
  const info = {
    ...(previous && { revision: await revision(await readJSON(previous), specData, evidence, claims) }),
    claimCount: Object.keys(claims).length,
    get scopes() {
      return Object.fromEntries(resolved.audited);
    },
    get queryCount() {
      return resolved.queryCount;
    },
    claims,
  };
  const content = html ? await readFile(html, 'utf8') : undefined;
  if (html) verifyHTML(content, claims);
  if (!full) {
    // Legacy templates certify quoted field values only. A relational statement needs structured evidence.
    const limited = Object.values(specData).some((b) => b.assert?.length);
    return {
      verified: !limited,
      coverage: 'bindings-only',
      status: 'needs-review',
      excluded: ['wording', 'charts', 'SQL semantics'],
      ...info,
    };
  }
  check(
    Object.values(specData.claims).every((b) => b.fact),
    'Full verification requires structured facts. Legacy sentences are drafts only.'
  );
  const checks = { records: 'matched', factCalculations: 'passed', artifact: 'not-checked' };
  const review = resolved.review;
  const audit = {
    status: 'needs-review',
    checks,
    review,
    excluded: ['input SQL semantics', 'business definitions', 'unstructured interpretation', 'browser rendering'],
  };
  if (!html) return { coverage: 'facts-only', ...info, ...audit };
  // Do not trust a checksum supplied by the artifact. Reconstruct markup, tables and chart data from evidence.
  const { renderResolvedReport } = await import('./report.mjs');
  const expected = await renderResolvedReport(specData, resolved, {
    runtime: runtime ? await readFile(runtime, 'utf8') : undefined,
    review,
  });
  check(content === expected, 'Report differs from evidence. Rebuild with the same CLI and trusted runtime.');
  checks.artifact = 'matched';
  return { coverage: 'facts-and-rendered-artifact', ...info, ...audit };
}

const help = `AVA query evidence
  query <datasetId> --dsl query.sql --source sales --evidence directory [--snapshot version] [--max-rows 10000] [--max-result-bytes 1048576]
  index --evidence directory
  check --evidence directory --spec claims.json [--previous old-spec.json] [--html report.html] [--runtime trusted-gpt-vis.umd.js]`;

async function main([command, ...args]) {
  if (!command || ['--help', '-h'].includes(command)) return process.stdout.write(help + '\n');
  const flags = new Map([
    ['query', ['dsl', 'source', 'snapshot', 'max-rows', 'max-result-bytes']],
    ['index', []],
    ['check', ['spec', 'previous', 'html', 'runtime']],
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
    return (await queryIndex(values.evidence)).map(({ queryId, source, snapshot, executedAt, result }) => ({
      queryId,
      source,
      snapshot,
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
      if (result !== undefined) process.stdout.write(JSON.stringify(result) + '\n');
    },
    (error) => {
      process.stderr.write(error.message + '\n');
      process.exitCode = 1;
    }
  );
}
