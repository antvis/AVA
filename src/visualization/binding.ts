import { vizInputSchema } from '../contracts/visualize';

import { numeric, read, transformRows } from './transform';

import type { Row } from './transform';
import type { Annotation, Declaration, TableAnnotation } from '../contracts/visualization-declaration';
import type { ChartType } from '../types';

function divider(rows: Row[], field: string, path: string) {
  const values = new Set(rows.map((row) => numeric(read(row, field, path), path)));
  if (values.size !== 1) throw new Error(`${path}: expected one consistent business divider`);
  return [...values][0];
}

type TableCalculation = Exclude<TableAnnotation, { type: 'highlight' }>;

// GPT-Vis passes computed hits back to the table as whole-row selectors. Keep the native
// annotation in the config and compute only the rows whose keys the renderer will inspect.
function computedTableRows(annotation: TableCalculation, rows: Row[], candidates: Row[], path: string) {
  const { field } = annotation.data;
  const source = annotation.type === 'contribution' ? rows : candidates;
  if (!source.some((row) => Object.prototype.hasOwnProperty.call(row, field))) {
    throw new Error(`${path}: field missing from selected rows`);
  }
  const values = source.flatMap((row) => {
    const value = row[field];
    return value == null ? [] : [{ row, value: numeric(value, path) }];
  });

  switch (annotation.type) {
    case 'contribution': {
      let total = 0;
      for (const { value } of values) {
        if (value < 0) throw new Error(`${path}: expected nonnegative values`);
        total = numeric(total + value, path);
      }
      return total === 0 ? [] : candidates;
    }
    case 'topN':
    case 'bottomN': {
      const sign = annotation.type === 'topN' ? -1 : 1;
      return values
        .sort((a, b) => sign * (a.value - b.value))
        .slice(0, annotation.n)
        .map((item) => item.row);
    }
    case 'thresholdHighlight': {
      const { threshold, direction, inclusive } = annotation;
      return values
        .filter(({ value }) =>
          value === threshold ? inclusive : direction === 'below' ? value < threshold : value > threshold
        )
        .map((item) => item.row);
    }
    case 'rangeInside':
    case 'rangeOutside': {
      const [low, high] = annotation.range;
      return values
        .filter(({ value }) => (value >= low && value <= high) === (annotation.type === 'rangeInside'))
        .map((item) => item.row);
    }
    case 'outlier': {
      if (values.length < 4) return [];
      const sorted = values.map(({ value }) => value).sort((a, b) => a - b);
      // GPT-Vis 1.6.0 uses linearly interpolated quartiles (R-7).
      function quantile(p: number) {
        const index = (sorted.length - 1) * p;
        const lower = sorted[Math.floor(index)];
        const upper = sorted[Math.ceil(index)];
        const weight = index - Math.floor(index);
        return Number.isFinite(upper - lower)
          ? lower + (upper - lower) * weight
          : lower * (1 - weight) + upper * weight;
      }
      const low = quantile(0.25);
      const high = quantile(0.75);
      const margin = (annotation.factor ?? 1.5) * (high - low);
      return values.filter(({ value }) => value < low - margin || value > high + margin).map((item) => item.row);
    }
  }
}

function validateTableSelectors(annotations: TableAnnotation[], rows: Row[]) {
  // GPT-Vis 1.6.0 builds the header from the first displayed record only.
  const columns = new Set(Object.keys(rows[0]));
  function visible(key: string, path: string) {
    if (!columns.has(key)) throw new Error(`${path}: table field ${JSON.stringify(key)} is not visible`);
  }

  annotations.forEach((annotation, index) => {
    const { data } = annotation;
    const selectors = Array.isArray(data) ? data : [data];
    selectors.forEach(({ row, column }, i) => {
      const path = `annotations[${index}].data` + (Array.isArray(data) ? `[${i}]` : '');
      if (column !== undefined) visible(column, path + '.column');
      const selected = new Set<Row>();
      if (row !== undefined) {
        const filters = Array.isArray(row) ? row : [row];
        filters.forEach((filter, j) => {
          const key = path + '.row' + (Array.isArray(row) ? `[${j}]` : '');
          const entries = Object.entries(filter);
          for (const [field] of entries) visible(field, key + '.' + field);
          const matches = rows.filter((record) => entries.every(([field, value]) => record[field] === value));
          if (!matches.length) throw new Error(`${key}: selector matches no rows`);
          for (const match of matches) selected.add(match);
        });
      }
      if (annotation.type === 'highlight') return;
      const fieldPath = path + '.field';
      visible(annotation.data.field, fieldPath);
      // Restore displayed order before a stable rank, even for overlapping or reversed filters.
      const candidates = row === undefined ? rows : rows.filter((record) => selected.has(record));
      for (const hit of computedTableRows(annotation, rows, candidates, fieldPath)) {
        for (const name of Object.keys(hit)) visible(name, path + '.row.' + name);
      }
    });
  });
}

function annotationRows(type: ChartType, points: Row[]): Row[] {
  // Heatmap selectors can refer to missing cells, but only painted cells define the fields.
  if (type === 'heatmap') return points.filter((point) => Number.isFinite(point.value));
  if (type === 'network-graph') {
    return [points[0].nodes, points[0].edges].flatMap((items) => (Array.isArray(items) ? items : []));
  }
  return points;
}

function validateCrossing(points: Row[], stacked: boolean, path: string) {
  const first = points[0];
  if (first.group !== undefined && (stacked || points.some((p) => p.group !== first.group))) {
    throw new Error(`${path}: crossing requires a single unstacked series`);
  }
  const times = new Set<unknown>();
  let direction = 0;
  for (const [index, { time }] of points.entries()) {
    if (time === '' || typeof time !== typeof first.time || times.has(time)) {
      throw new Error(`${path}: crossing requires distinct times of one type`);
    }
    times.add(time);
    const previous = points[index - 1]?.time;
    if (typeof previous !== 'number' || typeof time !== 'number') continue;
    const step = Math.sign(time - previous);
    if (direction && direction !== step) throw new Error(`${path}: crossing requires monotone numeric times`);
    direction = step;
  }
}

function bindAnnotation(
  annotation: Annotation,
  index: number,
  chart: Row & { type: ChartType },
  rows: Row[],
  points: Row[]
) {
  const { type } = chart;
  if (annotation.type === 'text') {
    const entries = Object.entries(annotation.data);
    // A pair of axis coordinates positions text directly. Other anchors must identify one datum.
    const axes = type === 'scatter' ? ['x', 'y'] : [type === 'bar' || type === 'column' ? 'category' : 'time', 'value'];
    if (entries.length === 2 && entries.every(([key]) => axes.includes(key))) return annotation;
    const matches = annotationRows(type, points).filter((p) => p && entries.every(([key, value]) => p[key] === value));
    if (matches.length !== 1) throw new Error(`annotations[${index}].data: text requires a single anchor`);
    return annotation;
  }
  if (annotation.type === 'highlight' || annotation.type === 'group') {
    const { data } = annotation;
    const source = annotation.type === 'highlight' ? annotationRows(type, points) : points;
    const selectors = Array.isArray(data) ? data : [data];
    selectors.forEach((selector, i) => {
      const key = `annotations[${index}].data` + (Array.isArray(data) ? `[${i}]` : '');
      if (annotation.type === 'group') {
        // GPT-Vis infers the series mapping from the first point after transforms.
        if (points[0].group === undefined || !points.some((point) => point.group === selector.group)) {
          throw new Error(`${key}.group: expected an existing mapped series`);
        }
      } else if (source.length) {
        for (const field of Object.keys(selector)) {
          if (!source.some((point) => point && Object.prototype.hasOwnProperty.call(point, field))) {
            throw new Error(`${key}.${field}: unknown highlight field`);
          }
        }
      }
    });
    return annotation;
  }
  if (annotation.type === 'crossing') validateCrossing(points, chart.stack === true, `annotations[${index}].type`);
  const path = `annotations[${index}].encode`;
  if (annotation.type === 'quadrant') {
    if (type !== 'scatter') throw new Error(`${path}: quadrant requires scatter`);
    if (!annotation.encode) return annotation;
    const { encode, ...options } = annotation;
    return { ...options, data: { x: divider(rows, encode.x, path + '.x'), y: divider(rows, encode.y, path + '.y') } };
  }
  if (!('encode' in annotation)) return annotation;
  if (type !== 'line') throw new Error(`${path}: ranges require line`);

  const { encode, ...options } = annotation;
  const bounds = new Map<unknown, [number, number] | null>();
  rows.forEach((row, i) => {
    const lower = read(row, encode.lower, path + '.lower');
    const upper = read(row, encode.upper, path + '.upper');
    if (lower !== null) numeric(lower, path + '.lower');
    if (upper !== null) numeric(upper, path + '.upper');
    const time = points[i].time;
    const pair: [number, number] | null =
      typeof lower === 'number' && typeof upper === 'number' ? [lower, upper] : null;
    if (pair && pair[0] > pair[1]) throw new Error(`${path}.upper: below lower bound`);
    const previous = bounds.get(time);
    if (previous !== undefined && (previous?.[0] !== pair?.[0] || previous?.[1] !== pair?.[1])) {
      throw new Error(`${path}: conflicting ranges at the same time`);
    }
    bounds.set(time, pair);
  });
  const range = [...bounds].flatMap(([time, pair]) => (pair ? [[time, ...pair]] : []));
  return range.length ? { ...options, range } : null;
}

/** Resolve a single source to a native configuration. The renderer never sees the plan. */
function nativeConfig(data: Row[], declaration: Declaration) {
  const { transform, ...spec } = declaration;
  const rows = transformRows(data, transform);
  if (spec.type === 'table') {
    if (spec.annotations) validateTableSelectors(spec.annotations, rows);
    return { ...spec, data: rows };
  }
  const { encode, annotations, series, ...options } = spec;
  const { type } = options;
  const mapping = encode && Object.entries(encode);
  const points = mapping
    ? rows.map((row) => Object.fromEntries(mapping.map(([role, field]) => [role, read(row, field!, 'encode.' + role)])))
    : rows;
  const config: Row = { ...options };
  if (annotations) {
    config.annotations = annotations
      .map((a, i) => bindAnnotation(a, i, options, rows, points))
      .filter((a) => a !== null);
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
    case 'flow-diagram':
    case 'network-graph':
    case 'organization-chart':
    case 'indented-tree':
    case 'fishbone-diagram':
    case 'mindmap':
      if (rows.length !== 1) throw new Error(`data: ${type} requires exactly one record`);
      return encode ? { ...config, ...points[0] } : { ...config, data: points[0] };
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
