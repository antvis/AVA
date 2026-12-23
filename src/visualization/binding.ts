import { vizInputSchema } from '../contracts/visualize';

import { bindAnnotation, validateAnnotations, validateTableSelectors } from './annotations';
import { numeric, read, transformRows } from './transform';

import type { Row } from './transform';
import type { Declaration, Transform } from '../contracts/visualization-declaration';
import type { FieldRef } from '../contracts/visualization-transform';

type Mapping = Record<string, FieldRef>;

// Sparse roles may be absent on individual edges, tree nodes or total rows.
// A declared role must still resolve somewhere, including in nested children.
function project(rows: Row[], mapping: Mapping, optional: string[] = []): Row[] {
  const fields = Object.entries(mapping);
  const missing = new Set(optional.filter((key) => Object.prototype.hasOwnProperty.call(mapping, key)));
  function mapRow(row: Row): Row {
    const result: Row = {};
    for (const [role, field] of fields) {
      const key = typeof field === 'string' ? field : field[0];
      if (optional.includes(role)) {
        if (!Object.prototype.hasOwnProperty.call(row, key)) continue;
        missing.delete(role);
      }
      const value = read(row, field, 'encode.' + role);
      result[role] = role === 'children' && Array.isArray(value) ? value.map(mapRow) : value;
    }
    return result;
  }
  const result = rows.map(mapRow);
  if (missing.size) throw new Error('encode.' + [...missing][0] + ': field missing from all records');
  return result;
}

function graph(rows: Row[], mapping: Mapping) {
  const edges = project(rows, mapping, ['name']);
  const nodes = new Set(edges.flatMap(({ source, target }) => [source, target]));
  return { nodes: [...nodes].map((name) => ({ name })), edges };
}

function checkColumns(rows: Row[], fields: string[]) {
  const found = new Set(rows.flatMap(Object.keys));
  for (const field of fields) {
    if (!found.has(field)) throw new Error(`encode: missing field ${JSON.stringify(field)}`);
  }
}

function brief(rows: Row[], title: FieldRef, fields: string[]) {
  checkColumns(rows, fields);
  function inline(value: unknown) {
    if (typeof value === 'string') return value.replace(/[\r\n]+/g, ' ');
    if (value === null || typeof value === 'boolean' || Number.isFinite(value)) return String(value);
    throw new Error('encode.fields: expected scalar values');
  }
  return rows
    .map((row) => {
      const heading = inline(read(row, title, 'encode.title'));
      const values = fields
        .filter((key) => Object.prototype.hasOwnProperty.call(row, key))
        .map((key) => inline(key) + ' = ' + inline(row[key]));
      return '## ' + heading + '\n\n' + values.join(' · ');
    })
    .join('\n\n');
}

/** Resolve a single source to a native configuration. The renderer never sees the plan. */
function nativeConfig(data: Row[], declaration: Declaration) {
  const { transform: steps = [], data: source, ...spec } = declaration;
  const legacy: Transform[] = [];
  let layout: 'stackY' | 'dodgeX' | undefined;
  for (const [i, step] of steps.entries()) {
    if (step.type === 'stackY' || step.type === 'dodgeX') {
      if (layout) throw new Error(`transform[${i}]: expected one layout`);
      layout = step.type;
    } else {
      if (layout || source) throw new Error(`transform[${i}]: use data.transform for all row operations before layout`);
      legacy.push(step);
    }
  }
  const rows = source ? transformRows(data, source.transform, 'data.transform') : transformRows(data, legacy);
  if (spec.type === 'table') {
    const { encode, ...table } = spec;
    const columns = encode?.columns;
    if (columns) checkColumns(rows, columns);
    const displayed = columns
      ? rows.map((row) =>
          Object.fromEntries(
            columns.filter((key) => Object.prototype.hasOwnProperty.call(row, key)).map((key) => [key, row[key]])
          )
        )
      : rows;
    if (table.annotations) validateTableSelectors(table.annotations, displayed);
    return { ...table, data: displayed };
  }

  const { encode, annotations, series, ...options } = spec;
  const { type } = options;
  const config: Row = { ...options };
  let points: Row[];
  if (!encode) points = rows;
  else if (type === 'network-graph' || type === 'flow-diagram') points = [graph(rows, encode)];
  else if (type === 'summary' && 'fields' in encode)
    points = [{ text: brief(rows, encode.title, encode.fields as string[]) }];
  else if (['indented-tree', 'organization-chart', 'fishbone-diagram', 'mindmap', 'treemap'].includes(type)) {
    points = project(rows, encode, ['children', 'description']);
  } else points = project(rows, encode, type === 'waterfall' ? ['isTotal', 'isIntermediateTotal', 'value'] : []);

  if (type === 'waterfall') {
    points.forEach((point, index) => {
      if (!point.isTotal && !point.isIntermediateTotal) numeric(point.value, 'encode.value at row ' + index);
    });
  }

  if (layout) {
    const bar = type === 'bar' || type === 'column';
    const stack = layout === 'stackY';
    if (
      (!bar && !(type === 'area' && stack)) ||
      !encode ||
      !('group' in encode) ||
      config.group !== undefined ||
      config.stack !== undefined
    ) {
      throw new Error(`transform: ${layout} requires a compatible chart with a group channel and no other layout`);
    }
    config[stack ? 'stack' : 'group'] = true;
  }
  if (annotations) {
    config.annotations = annotations
      .map((a, i) => bindAnnotation(a, i, { ...config, type }, rows, points))
      .filter((a) => a !== null);
    validateAnnotations(config, points);
  }

  switch (type) {
    case 'dual-axes':
      return {
        ...config,
        categories: points.map((point) => point.category),
        series: series!.map(({ encode, ...settings }, index) => {
          const path = `series[${index}].encode.value`;
          return { ...settings, data: rows.map((row) => numeric(read(row, encode.value, path), path)) };
        }),
      };
    case 'histogram':
      return { ...config, data: points.map((point) => numeric(point.value, 'encode.value')) };
    case 'liquid':
    case 'summary':
      if (points.length !== 1) throw new Error(`data: ${type} requires exactly one record`);
      return { ...config, ...points[0] };
    case 'flow-diagram':
    case 'network-graph':
    case 'organization-chart':
    case 'indented-tree':
    case 'fishbone-diagram':
    case 'mindmap':
      if (points.length !== 1) throw new Error(`data: ${type} requires exactly one record`);
      return { ...config, data: points[0] };
    default:
      return { ...config, data: points };
  }
}
export function bindVisualization(data: Row[], declaration: Declaration) {
  const chartType = declaration.type;
  const config = nativeConfig(data, declaration);
  return vizInputSchema.parse(
    { chartType, config },
    {
      error: ({ path }) => {
        if (path?.[1] === 'categories') return 'encode.category: expected a string';
        if (path?.[1] === 'percent' || path?.[1] === 'text') return `encode.${path[1]}: invalid value`;
        if (
          declaration.type !== 'table' &&
          declaration.encode &&
          path?.[1] === 'data' &&
          typeof path[2] === 'number' &&
          typeof path[3] === 'string'
        ) {
          return `encode.${path[3]}: incompatible value at row ${path[2]}`;
        }
        return undefined;
      },
    }
  );
}
