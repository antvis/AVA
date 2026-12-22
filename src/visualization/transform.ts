import type { Transform } from '../contracts/visualization-declaration';

export type Row = Record<string, unknown>;

export function read(row: Row, field: string, path: string): unknown {
  const value = Object.prototype.hasOwnProperty.call(row, field) ? row[field] : undefined;
  if (value === undefined) {
    throw new Error(`${path}: missing field ${JSON.stringify(field)}`);
  }
  return value;
}

export function numeric(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${path}: expected a finite number`);
  return value;
}

function scalar(value: unknown, path: string) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  return numeric(value, path);
}

function aggregate(rows: Row[], step: Extract<Transform, { type: 'aggregate' }>, path: string) {
  const { groupBy, op, as } = step;
  if (new Set(groupBy).size !== groupBy.length) throw new Error(`${path}.groupBy: repeated field`);
  if (groupBy.includes(as)) throw new Error(`${path}.as: cannot replace a grouping field`);
  const groups = new Map<string, { keys: Row; count: number; value: number }>();
  for (const row of rows) {
    const keys = groupBy.map((field, i) => {
      const key = `${path}.groupBy[${i}]`;
      return scalar(read(row, field, key), key);
    });
    const id = JSON.stringify(keys);
    const value = op === 'count' ? 1 : numeric(read(row, step.field!, path + '.field'), path + '.field');
    const group = groups.get(id);
    if (!group) {
      groups.set(id, { keys: Object.fromEntries(groupBy.map((name, i) => [name, keys[i]])), count: 1, value });
    } else {
      group.count++;
      if (op === 'min') group.value = Math.min(group.value, value);
      else if (op === 'max') group.value = Math.max(group.value, value);
      else group.value = numeric(group.value + value, path);
    }
  }
  return [...groups.values()].map(({ keys, count, value }) => ({
    ...keys,
    [as]: op === 'mean' ? value / count : value,
  }));
}

// A model may chain expansions. Check the whole next step before copying rows, even if a limit follows.
const maxExpandedRows = 100_000;
const maxExpandedFields = 1_000_000;
const maxExpandedBytes = 16 * 1024 * 1024;

// Conservative JSON size without materializing the repeated rows or stringifying a large subtree.
// A UTF-16 code unit can require six bytes as a JSON escape. Count sparse array holes as nulls.
function estimatedBytes(value: unknown): number {
  if (typeof value === 'string') return 2 + 6 * value.length;
  if (value === null || typeof value !== 'object') return typeof value === 'number' ? 24 : 5;
  const array = Array.isArray(value);
  let bytes = 2 + (array ? 5 * value.length : 0);
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    bytes += (array ? 0 : estimatedBytes(key) + 2) + estimatedBytes((value as Row)[key]);
    if (bytes > maxExpandedBytes) break;
  }
  return bytes;
}

type Expansion = Extract<Transform, { type: 'fold' | 'flatten' }>;

function checkExpansion(rows: Row[], step: Expansion, copies: (index: number) => number, path: string) {
  const aliases = step.type === 'fold' ? step.as : [step.as];
  const source = step.type === 'flatten' ? step.field : undefined;
  const added = step.type === 'fold' ? 2 : 0;
  const folded = new Set(step.type === 'fold' ? step.fields : []);
  if (step.type === 'fold' && folded.size !== step.fields.length) throw new Error(`${path}.fields: repeated field`);
  let count = 0;
  let fields = 0;
  for (const [index, row] of rows.entries()) {
    for (const [i, name] of aliases.entries()) {
      if (name !== source && Object.prototype.hasOwnProperty.call(row, name)) {
        const alias = step.type === 'fold' ? `as[${i}]` : 'as';
        throw new Error(`${path}.${alias}: cannot overwrite retained field ${JSON.stringify(name)}`);
      }
    }
    const n = copies(index);
    count += n;
    if (count > maxExpandedRows) throw new Error(`${path}: expansion exceeds ${maxExpandedRows} rows`);
    fields += n * (Object.keys(row).length + added);
    if (fields > maxExpandedFields) throw new Error(`${path}: expansion exceeds ${maxExpandedFields} fields`);
  }

  // Check row counts first, before touching any array element. A retained value is serialized
  // once per copy. The consumed array and the extra key/value pairs of a fold appear once.
  const overhead = aliases.reduce((size, alias) => size + estimatedBytes(alias) + 2, 3);
  let bytes = count * overhead;
  for (const [index, row] of rows.entries()) {
    const n = copies(index);
    if (!n) continue;
    for (const name of Object.keys(row)) {
      const size = estimatedBytes(name) + 2 + estimatedBytes(row[name]);
      bytes += size * (name === source ? 1 : n);
      if (step.type === 'fold' && folded.has(name)) bytes += size;
      if (bytes > maxExpandedBytes) throw new Error(`${path}: expansion exceeds ${maxExpandedBytes} estimated bytes`);
    }
  }
}

function apply(rows: Row[], step: Transform, path: string): Row[] {
  const key = path + '.field';
  switch (step.type) {
    case 'fold': {
      const [name, value] = step.as;
      if (name === value) throw new Error(`${path}.as: expected different names`);
      checkExpansion(rows, step, () => step.fields.length, path);
      return rows.flatMap((row) =>
        step.fields.map((field, i) => ({
          ...row,
          [name]: field,
          [value]: read(row, field, `${path}.fields[${i}]`),
        }))
      );
    }
    case 'flatten': {
      const arrays = rows.map((row) => {
        const values = read(row, step.field, key);
        if (!Array.isArray(values)) throw new Error(`${key}: expected an array`);
        return values;
      });
      checkExpansion(rows, step, (index) => arrays[index].length, path);
      return rows.flatMap((row, index) => {
        const rest = { ...row };
        delete rest[step.field];
        return arrays[index].map((value) => ({ ...rest, [step.as]: value }));
      });
    }
    case 'aggregate':
      return aggregate(rows, step, path);
    case 'filter':
      return rows.filter((row) => {
        const left = scalar(read(row, step.field, key), key);
        const right = step.value;
        if (left !== null && right !== null && typeof left !== typeof right) {
          throw new Error(`${path}.value: incompatible filter type`);
        }
        if (step.op === 'eq') return left === right;
        if (step.op === 'ne') return left !== right;
        if (left === null || right === null || typeof left === 'boolean') {
          throw new Error(`${path}.value: expected comparable numbers or strings`);
        }
        if (step.op === 'gt') return left > right;
        if (step.op === 'gte') return left >= right;
        if (step.op === 'lt') return left < right;
        return left <= right;
      });
    case 'sort': {
      let kind: string | undefined;
      const values = rows.map((row) => {
        const value = read(row, step.field, key);
        kind ??= typeof value;
        if (typeof value !== kind || (typeof value !== 'string' && !Number.isFinite(value))) {
          throw new Error(`${key}: expected comparable numbers or strings`);
        }
        return { row, value: value as number | string };
      });
      const order = step.order === 'asc' ? 1 : -1;
      values.sort((a, b) => (a.value === b.value ? 0 : a.value < b.value ? -order : order));
      return values.map(({ row }) => row);
    }
    case 'limit':
      return rows.slice(0, step.count);
  }
}

export function transformRows(rows: Row[], steps: Transform[] = []): Row[] {
  return steps.reduce((current, step, index) => {
    const path = `transform[${index}]`;
    const result = apply(current, step, path);
    if (!result.length) throw new Error(`${path}: no observations left to render`);
    return result;
  }, rows);
}
