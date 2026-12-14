#!/usr/bin/env node
// One method file supplies both the progressive reader and the verified report projection.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mix, sum, transfer, requireValue as check } from './analyze.mjs';

export async function methodPart(name, part = 'rules') {
  check(
    typeof name === 'string' && /^[a-z0-9-]+\/[a-z0-9-]+$/.test(name),
    'Use category/method from the method index.'
  );
  const file = new URL('../references/methods/' + name + '.md', import.meta.url);
  const doc = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
  const block = (kind) => {
    const text = doc.split('```' + kind + '\n')[1]?.split('\n```')[0];
    check(text, 'Missing ' + kind + ' in ' + name);
    return text.trim();
  };
  switch (part) {
    case 'rules':
      return doc.split('## SQL 模板')[0].trim();
    case 'sql':
    case 'detail-sql':
    case 'detail-view':
      return block(part);
    case 'review':
      return doc.split('## 判读与复验')[1].split('## 报告映射')[0].trim();
    case 'view':
      return block('ava-view');
    case 'chart':
      return doc.split('## 图表表达')[1].split('\n## ')[0].trim();
    default:
      throw new Error('Choose rules, sql, review, view, chart, detail-sql or detail-view.');
  }
}

// Bind reviewed SQL fragments once, without executing SQL or substituting inside replacements.
export async function methodSQL(name, params, detail = false) {
  check(params && typeof params === 'object' && !Array.isArray(params), 'Supply a SQL parameter object.');
  const sql = await methodPart(name, detail ? 'detail-sql' : 'sql');
  const used = new Set();
  const bound = sql.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const value = params[key];
    check(
      Object.hasOwn(params, key) && (Number.isFinite(value) || (typeof value === 'string' && value.trim())),
      'Missing or invalid SQL parameter: ' + key
    );
    used.add(key);
    return String(value);
  });
  if (!detail) for (const key of Object.keys(params)) check(used.has(key), 'Unknown SQL parameter: ' + key);
  return bound;
}

// Reconstruct ratios and effects from the counts before converting anything to display units.
function checkMix(rows, reference) {
  const totals = Object.fromEntries(['n0', 'd0', 'n1', 'd1'].map((k) => [k, sum(reference.map((r) => r[k]))]));
  const result = mix({ data: rows }, { data: [totals] });
  check(result.parts, 'Missing common support for decomposition.');
  const { baseline, current, deltaPP, withinPP, mixPP, fixedWeightRate, parts } = result;
  for (const [i, row] of rows.entries()) {
    const { r0, r1, w0, w1 } = parts[i];
    const expected = {
      r0,
      r1,
      w0,
      w1,
      baseline_overall_rate: baseline,
      current_overall_rate: current,
      total_within_effect: withinPP / 100,
      total_mix_effect: mixPP / 100,
      overall_rate_change: deltaPP / 100,
      within_effect: parts[i].withinPP / 100,
      mix_effect: parts[i].mixPP / 100,
      reconciliation_residual: 0,
    };
    if (Object.hasOwn(row, 'fixed_weight_rate')) expected.fixed_weight_rate = fixedWeightRate;
    for (const [k, v] of Object.entries(expected))
      check(Number.isFinite(row[k]) && Math.abs(row[k] - v) <= 1e-10, 'Rate or effect differs from counts: ' + k);
  }
  return result;
}

export function transferView(result, options) {
  const values = transfer(result, options);
  const route = options.from + ' 转向 ' + options.to;
  const labels = {
    slopePP: '流量迁移一个百分点时的总体率变化（个百分点）',
    targetPct: '目标总体率（%）',
    maxRatePct: '约束内最高总体率（%）',
    attainable: '能否达到目标',
    shiftPP: '最少需转移的流量（个百分点）',
    requiredSharePct: options.to + ' 所需流量占比的估计值（%）',
    route: '流量调整情景',
  };
  const adjusted = result.current + (values.slopePP * (values.shiftPP ?? 0)) / 100;
  const reconciled = values.attainable ? adjusted >= options.target - 1e-12 : values.maxRatePct < values.targetPct;
  check(reconciled, 'Transfer threshold failed to reconcile.');
  return {
    data: [{ ok_target: reconciled, route, ...values }],
    labels,
    changes: [],
    visual: { type: 'table', columns: ['route', 'targetPct', 'maxRatePct', 'attainable', 'requiredSharePct'] },
  };
}

// Bind only columns. Method examples never supply data, claims, labels from a sample, or executable code.
export async function projection(source, rows, reference = rows) {
  const decomposition = source.method === 'contribution/structural-effect' ? checkMix(rows, reference) : undefined;
  const {
    labels = {},
    scale100 = [],
    optional = [],
    changes = source.method ? [] : source.changes,
    ...visual
  } = source.method ? JSON.parse(await methodPart(source.method, source.detail ? 'detail-view' : 'view')) : {};
  check(!source.method || source.changes === undefined, 'Method comparison fields cannot be overridden.');
  const fields = Object.keys(rows[0]).filter((k) => !k.startsWith('ok_'));
  const names = Object.fromEntries(fields.map((k) => [k, k]));
  for (const field of optional) {
    if (Object.hasOwn(names, field)) continue;
    delete labels[field];
    const i = scale100.indexOf(field);
    if (i !== -1) scale100.splice(i, 1);
  }
  if (changes !== undefined) {
    check(
      Array.isArray(changes) &&
        changes.every(
          (pair) =>
            Array.isArray(pair) &&
            pair.length === 2 &&
            pair[0] !== pair[1] &&
            pair.every((k) => Object.hasOwn(names, k))
        ),
      'Declare ordered pairs of change fields.'
    );
  }
  for (const map of [labels, source.labels ?? {}]) {
    check(map && typeof map === 'object' && !Array.isArray(map), 'Expected field labels.');
    for (const [field, label] of Object.entries(map)) {
      check(
        Object.hasOwn(names, field) && typeof label === 'string' && label.trim() === label && label,
        'Invalid field label: ' + field
      );
      check(!Object.hasOwn(names, label) || label === field, 'Label belongs to another column: ' + label);
      if (map !== labels && Object.hasOwn(labels, field))
        check(label === labels[field], 'Use the method field label for ' + field);
      names[field] = label;
    }
    check(new Set(Object.values(names)).size === fields.length, 'Duplicate display labels.');
  }
  check(
    new Set(scale100).size === scale100.length && scale100.every((k) => Object.hasOwn(labels, k)),
    'Unknown scale field.'
  );
  const data = scale100.length
    ? rows.map((row) => {
        const projected = { ...row };
        for (const k of scale100) {
          if (row[k] === null) continue;
          check(Number.isFinite(row[k]) && Math.abs(row[k] * 100) <= Number.MAX_SAFE_INTEGER, 'Cannot scale ' + k);
          projected[k] = row[k] * 100;
        }
        return projected;
      })
    : rows;
  return { visual, data, labels: { ...labels, ...source.labels }, changes, decomposition };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [name, part, file, ...extra] = process.argv.slice(2);
    check(!extra.length && (!file || ['sql', 'detail-sql'].includes(part)), 'Only SQL accepts one parameter file.');
    console.log(
      file
        ? await methodSQL(name, JSON.parse(await readFile(file, 'utf8')), part === 'detail-sql')
        : await methodPart(name, part)
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
