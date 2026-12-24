import { dateDiff, timePoint } from './time';

import type { FieldRef, Transform } from '../contracts/visualization-transform';

export type Row = Record<string, unknown>;

// ES2017 lowers object spread to Object.assign, which invokes the __proto__ setter.
// Create own data properties for both source keys and generated aliases.
function extendRow(row: Row, ...fields: [string, unknown][]): Row {
  return Object.fromEntries([...Object.entries(row), ...fields]);
}

function ownValue(row: unknown, key: string) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return undefined;
  return Object.prototype.hasOwnProperty.call(row, key) ? (row as Row)[key] : undefined;
}

export function read(row: Row, field: FieldRef, path: string): unknown {
  const value = typeof field === 'string' ? ownValue(row, field) : field.reduce<unknown>(ownValue, row);
  if (value === undefined) throw new Error(`${path}: missing field ${JSON.stringify(field)}`);
  return value;
}

export function numeric(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${path}: expected a finite number`);
  return value;
}

// The structural hint and final Pareto validation must agree on rounding.
export function isUnitSum(total: number) {
  return Math.abs(total - 1) <= 1e-12;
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
  return [...groups.values()].map(({ keys, count, value }) =>
    extendRow(keys, [as, op === 'mean' ? value / count : value])
  );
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

function foldAliases(step: Extract<Transform, { type: 'fold' }>): [string, string] {
  return step.as ?? [step.key ?? 'key', step.value ?? 'value'];
}

type Expansion = Extract<Transform, { type: 'fold' | 'flatten' }>;

function checkExpansion(rows: Row[], step: Expansion, copies: (index: number) => number, path: string) {
  const aliases = step.type === 'fold' ? foldAliases(step) : [step.as];
  const source = step.type === 'flatten' ? step.field : undefined;
  const added = step.type === 'fold' ? 2 : 0;
  const folded = new Set(step.type === 'fold' ? step.fields : []);
  if (step.type === 'fold' && folded.size !== step.fields.length) throw new Error(`${path}.fields: repeated field`);
  let count = 0;
  let fields = 0;
  for (const [index, row] of rows.entries()) {
    for (const [i, name] of aliases.entries()) {
      if (name !== source && Object.prototype.hasOwnProperty.call(row, name)) {
        const alias = step.type === 'flatten' ? 'as' : step.as ? `as[${i}]` : ['key', 'value'][i];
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

type Interval = { label: string | number; start: ReturnType<typeof timePoint>; end: ReturnType<typeof timePoint> };

function overlap(rows: Row[], step: Extract<Transform, { type: 'overlap' }>, path: string) {
  const names = new Set(['left', 'right', 'start', 'end', 'minutes']);
  step.groupBy.forEach((field, i) => {
    if (names.has(field)) throw new Error(`${path}.groupBy[${i}]: duplicate or reserved output field`);
    names.add(field);
  });
  const groups = new Map<string, { keys: Row; intervals: Interval[] }>();
  for (const row of rows) {
    const keys = step.groupBy.map((field, i) => {
      const key = `${path}.groupBy[${i}]`;
      const value = scalar(read(row, field, key), key);
      if (value === null) throw new Error(`${key}: expected a non-null grouping value`);
      return value;
    });
    const id = JSON.stringify(keys);
    const label = read(row, step.label, path + '.label');
    if (typeof label !== 'number' && (typeof label !== 'string' || !label.trim())) {
      throw new Error(`${path}.label: expected a nonempty string or number`);
    }
    if (typeof label === 'number') numeric(label, path + '.label');
    const start = timePoint(read(row, step.start, path + '.start'), path + '.start');
    const end = timePoint(read(row, step.end, path + '.end'), path + '.end');
    if (start.basis !== end.basis) throw new Error(`${path}.end: incompatible time formats`);
    if (end.ms < start.ms) throw new Error(`${path}.end: expected end at or after start`);
    if (end.ms === start.ms) continue;
    const group = groups.get(id);
    if (group && group.intervals[0].start.basis !== start.basis) {
      throw new Error(`${path}.start: incompatible time formats within group`);
    }
    const interval = { label, start, end };
    if (group) group.intervals.push(interval);
    else {
      const fields = Object.fromEntries(step.groupBy.map((field, i) => [field, keys[i]]));
      groups.set(id, { keys: fields, intervals: [interval] });
    }
  }

  // Sorted starts let each scan visit only actual overlaps and expired intervals.
  // Retire each expired interval once and bound dense output even before a later slice.
  const result: Row[] = [];
  let bytes = 2;
  for (const { keys, intervals } of groups.values()) {
    intervals.sort((a, b) => a.start.ms - b.start.ms);
    const active = new Set<Interval>();
    for (const next of intervals) {
      for (const prior of active) {
        if (prior.end.ms <= next.start.ms) {
          active.delete(prior);
          continue;
        }
        const count = result.length + 1;
        if (count > maxExpandedRows || count * names.size > maxExpandedFields) {
          throw new Error(`${path}: overlap exceeds row or field limit`);
        }
        const end = prior.end.ms < next.end.ms ? prior.end : next.end;
        const record = extendRow(
          keys,
          ['left', prior.label],
          ['right', next.label],
          ['start', next.start.value],
          ['end', end.value],
          ['minutes', (end.ms - next.start.ms) / 60_000]
        );
        bytes += estimatedBytes(record) + 1;
        if (bytes > maxExpandedBytes) throw new Error(`${path}: overlap exceeds ${maxExpandedBytes} estimated bytes`);
        result.push(record);
      }
      active.add(next);
    }
  }
  return result;
}

function sortRows(rows: Row[], step: Extract<Transform, { type: 'sort' | 'sortBy' }>, path: string) {
  const keys =
    step.type === 'sort'
      ? [{ field: step.field, ascending: step.order === 'asc', path: path + '.field' }]
      : step.fields.map((entry, i) => {
          const [field, ascending = true] = typeof entry === 'string' ? [entry] : entry;
          return { field, ascending, path: `${path}.fields[${i}]` };
        });
  // Validate every key, even if an earlier key has no ties or only one row is present.
  for (const { field, path: location } of keys) {
    let kind: string | undefined;
    for (const row of rows) {
      const value = read(row, field, location);
      kind ??= typeof value;
      if (typeof value !== kind || (typeof value !== 'string' && !Number.isFinite(value))) {
        throw new Error(`${location}: expected comparable numbers or strings`);
      }
    }
  }
  return rows.slice().sort((a, b) => {
    for (const { field, ascending, path: location } of keys) {
      const left = read(a, field, location) as number | string;
      const right = read(b, field, location) as number | string;
      if (left === right) continue;
      const order = ascending ? 1 : -1;
      return left < right ? -order : order;
    }
    return 0;
  });
}

function derive(row: Row, step: Extract<Transform, { type: 'derive' }>, path: string) {
  if (Object.prototype.hasOwnProperty.call(row, step.as)) {
    throw new Error(`${path}.as: cannot overwrite retained field ${JSON.stringify(step.as)}`);
  }
  if (step.op === 'eq') {
    const value = scalar(read(row, step.field, path + '.field'), path + '.field');
    if (value !== null && step.value !== null && typeof value !== typeof step.value) {
      throw new Error(`${path}.value: incompatible comparison type`);
    }
    return extendRow(row, [step.as, value === step.value]);
  }
  if (step.op === 'dateDiff') {
    const left = read(row, step.fields[0], path + '.fields[0]');
    const right = read(row, step.fields[1], path + '.fields[1]');
    return extendRow(row, [step.as, dateDiff(left, right, step.unit, path)]);
  }
  const [left, right] = step.fields.map((field, i) => {
    const key = `${path}.fields[${i}]`;
    return numeric(read(row, field, key), key);
  });
  if (step.op === 'ratio' && right === 0) throw new Error(`${path}.fields[1]: division by zero`);
  return extendRow(row, [step.as, numeric(step.op === 'ratio' ? left / right : left - right, path)]);
}

function apply(rows: Row[], step: Transform, path: string): Row[] {
  const key = path + '.field';
  switch (step.type) {
    case 'fold': {
      const [name, value] = foldAliases(step);
      if (name === value) throw new Error(`${path}.${step.as ? 'as' : 'value'}: expected different names`);
      checkExpansion(rows, step, () => step.fields.length, path);
      return rows.flatMap((row) =>
        step.fields.map((field, i) => extendRow(row, [name, field], [value, read(row, field, `${path}.fields[${i}]`)]))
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
        const rest = Object.entries(row).filter(([name]) => name !== step.field);
        return arrays[index].map((value) => Object.fromEntries([...rest, [step.as, value]]));
      });
    }
    case 'aggregate':
      return aggregate(rows, step, path);
    case 'overlap':
      return overlap(rows, step, path);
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
    case 'sort':
    case 'sortBy':
      return sortRows(rows, step, path);
    case 'slice':
      return rows.slice(step.start, step.end);
    case 'derive':
      return rows.map((row) => derive(row, step, path));
    case 'limit':
      return rows.slice(0, step.count);
  }
}

export function transformRows(rows: Row[], steps: Transform[] = [], prefix = 'transform'): Row[] {
  return steps.reduce((current, step, index) => {
    const path = `${prefix}[${index}]`;
    const result = apply(current, step, path);
    if (!result.length) throw new Error(`${path}: no observations left to render`);
    return result;
  }, rows);
}
