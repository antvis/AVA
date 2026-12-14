#!/usr/bin/env node
// One method file supplies both the progressive reader and the verified report projection.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireValue as check } from './analyze.mjs';

export async function methodPart(name, part = 'rules') {
  check(
    typeof name === 'string' && /^[a-z0-9-]+\/[a-z0-9-]+$/.test(name),
    'Use category/method from the method index.'
  );
  const file = new URL('../references/methods/' + name + '.md', import.meta.url);
  const doc = await readFile(file, 'utf8');
  const block = (kind) => {
    const text = doc.split('```' + kind + '\n')[1]?.split('\n```')[0];
    check(text, 'Missing ' + kind + ' in ' + name);
    return text.trim();
  };
  switch (part) {
    case 'rules':
      return doc.split('## SQL 模板')[0].trim();
    case 'sql':
      return block('sql');
    case 'review':
      return doc.split('## 判读与复验')[1].split('## 报告映射')[0].trim();
    case 'view':
      return block('ava-view');
    case 'chart':
      return doc.split('## 图表表达')[1].trim();
    default:
      throw new Error('Choose rules, sql, review, view or chart.');
  }
}

// Bind only columns. Method examples never supply data, claims, labels from a sample, or executable code.
export async function projection(source, rows) {
  const {
    labels = {},
    scale100 = [],
    ...visual
  } = source.method ? JSON.parse(await methodPart(source.method, 'view')) : {};
  const fields = Object.keys(rows[0]).filter((k) => !k.startsWith('ok_'));
  const names = Object.fromEntries(fields.map((k) => [k, k]));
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
  return { visual, data, labels: { ...labels, ...source.labels } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(await methodPart(...process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
