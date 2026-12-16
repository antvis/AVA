#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { asPercent, requireValue as check } from './result.mjs';
import { verify as verifyStructure } from '../references/methods/contribution/structural-effect.mjs';

function methodFile(name, extension) {
  check(
    typeof name === 'string' && /^[a-z0-9-]+\/[a-z0-9-]+$/.test(name),
    'Use category/method from the method index.'
  );
  return new URL('../references/methods/' + name + extension, import.meta.url);
}

async function methodPart(name, kind) {
  const file = methodFile(name, '.md');
  const doc = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
  const text = doc.split('```' + kind + '\n')[1]?.split('\n```')[0];
  check(text, 'Missing ' + kind + ' in ' + name);
  return text.trim();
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

// Bind only columns. Method examples never supply data, claims, labels from a sample, or executable code.
export async function projection(source, rows) {
  if (source.method === 'contribution/structural-effect') verifyStructure(rows);
  const {
    labels = {},
    scale100 = [],
    optional = [],
    changes = source.method ? [] : source.changes,
    ...visual
  } = source.method ? JSON.parse(await methodPart(source.method, source.detail ? 'detail-view' : 'ava-view')) : {};
  check(!source.method || source.changes === undefined, 'Method comparison fields cannot be overridden.');
  const fields = Object.keys(rows[0]).filter((k) => !k.startsWith('ok_'));
  const names = Object.fromEntries(fields.map((k) => [k, k]));
  for (const field of optional) {
    if (Object.hasOwn(names, field)) continue;
    delete labels[field];
    const i = scale100.indexOf(field);
    if (i !== -1) scale100.splice(i, 1);
    if (visual.evidenceColumns) visual.evidenceColumns = visual.evidenceColumns.filter((k) => k !== field);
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
          projected[k] = asPercent(row[k]);
        }
        return projected;
      })
    : rows;
  return { visual, data, labels: { ...labels, ...source.labels }, changes };
}

// Only an explicit CLI invocation can load executable methods. Report inputs never name modules to import.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const {
      positionals,
      values: { input, detail },
    } = parseArgs({
      allowPositionals: true,
      options: { input: { type: 'string' }, detail: { type: 'boolean' } },
    });
    check(
      positionals.length === 2 && !(input !== undefined && detail),
      'Usage: node method.mjs category/method params.json [--detail | --input result.json]'
    );
    const [name, path] = positionals;
    const read = async (p) => JSON.parse((await readFile(p, 'utf8')).replace(/^\uFEFF/, ''));
    const params = await read(path);
    if (input === undefined) {
      process.stdout.write((await methodSQL(name, params, detail)) + '\n');
    } else {
      const { analyze } = await import(methodFile(name, '.mjs'));
      check(typeof analyze === 'function', 'Expected a script method with analyze(result, params).');
      const result = await analyze(await read(input), params);
      process.stdout.write(JSON.stringify(result) + '\n');
    }
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
