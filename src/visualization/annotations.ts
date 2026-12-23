import { numeric, read } from './transform';

import type { Row } from './transform';
import type { Annotation, TableAnnotation } from '../contracts/visualization-annotations';
import type { FieldRef } from '../contracts/visualization-transform';
import type { ChartType } from '../types';

function divider(rows: Row[], field: FieldRef, path: string) {
  const values = new Set(rows.map((row) => numeric(read(row, field, path), path)));
  if (values.size !== 1) throw new Error(`${path}: expected one consistent business divider`);
  return [...values][0];
}

function validateMetric(rows: Row[], field: string, path: string, contribution = false) {
  if (!rows.some((row) => Object.prototype.hasOwnProperty.call(row, field))) {
    throw new Error(`${path}: field missing from selected rows`);
  }
  let total = 0;
  for (const row of rows) {
    if (row[field] == null) continue;
    const value = numeric(row[field], path);
    if (contribution) {
      if (value < 0) throw new Error(`${path}: expected nonnegative values`);
      total = numeric(total + value, path);
    }
  }
}

export function validateTableSelectors(annotations: TableAnnotation[], rows: Row[]) {
  const columns = new Set(rows.flatMap(Object.keys));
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
      const contribution = annotation.type === 'contribution';
      const source = row === undefined || contribution ? rows : [...selected];
      validateMetric(source, annotation.data.field, fieldPath, contribution);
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

function xRole(type: ChartType) {
  return type === 'scatter' ? 'x' : type === 'line' || type === 'area' ? 'time' : 'category';
}

function checkX(points: Row[], x: string, value: unknown, path: string) {
  if (
    typeof value !== typeof points[0][x] ||
    (typeof value === 'string' && (!value || !points.some((p) => p[x] === value)))
  ) {
    throw new Error(`${path}: expected a position on the mapped horizontal axis`);
  }
}

// T8 renders inline entity labels but hides their metadata and formatting.
// Compare visible phrases so "[100](metric_value, origin=100)" has one 100.
function summaryText(source: unknown) {
  if (typeof source !== 'string') return '';
  return source
    .replace(/^theme[ \t]+(?:dark|light)[ \t]*$/im, '')
    .split('\n')
    .map((line) => line.trim().replace(/^(?:#{1,6}|[-*]|\d+\.)\s+/, ''))
    .filter(Boolean)
    .join('\n')
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)|([*]{2}|__|[*])([^\n]+?)\2/g, '$1$3');
}

// Native selectors and coordinates have different meanings. A text label may be
// placed off a mark, but model-selected observations must actually exist.
function validateSelectors(annotation: Annotation, type: ChartType, points: Row[], path: string) {
  if (!('data' in annotation) || !annotation.data || annotation.type === 'range' || annotation.type === 'quadrant')
    return;
  const { data } = annotation;
  const source = annotationRows(type, points);
  const selectors: Row[] = Array.isArray(data) ? data : [data];
  const x = xRole(type);
  const y = type === 'scatter' ? 'y' : 'value';
  const text = type === 'summary' ? summaryText(points[0].text) : undefined;
  selectors.forEach((selector, i) => {
    const key = path + '.data' + (Array.isArray(data) ? `[${i}]` : '');
    const entries = Object.entries(selector);
    if (text !== undefined) {
      const mark = selector.text;
      if (typeof mark !== 'string' || !text.includes(mark) || text.indexOf(mark, text.indexOf(mark) + 1) !== -1) {
        throw new Error(`${key}.text: expected one occurrence in the summary`);
      }
      return;
    }
    if (annotation.type === 'text' && entries.length === 2 && entries.every(([k]) => k === x || k === y)) {
      checkX(points, x, selector[x], key + '.' + x);
      return;
    }
    if (annotation.type === 'group' && points[0].group === undefined) {
      throw new Error(`${key}.group: expected a mapped series`);
    }
    for (const [field] of entries) {
      if (source.length && !source.some((p) => p && Object.prototype.hasOwnProperty.call(p, field))) {
        throw new Error(`${key}.${field}: unknown annotation field`);
      }
    }
    // A reported null cell is a real coordinate, even though it is not painted.
    const candidates = type === 'heatmap' && annotation.type === 'highlight' ? points : source;
    const matches = candidates.filter((p) => p && entries.every(([k, value]) => p[k] === value));
    if (!matches.length) {
      if (annotation.type === 'group') throw new Error(`${key}.group: expected an existing mapped series`);
      throw new Error(`${key}: selector matches no observations`);
    }
    const eventAxis =
      annotation.type === 'event' && entries.length === 1 && entries[0][0] === (annotation.axis === 'y' ? y : x);
    if (!eventAxis && !['group', 'highlight', 'contribution'].includes(annotation.type) && matches.length !== 1) {
      throw new Error(`${key}: expected a single anchor`);
    }
  });
}

function validateAxes(annotation: Annotation, type: ChartType, points: Row[], path: string) {
  const x = xRole(type);
  if (annotation.type === 'minX' || annotation.type === 'maxX') {
    for (const p of points) {
      const value = p[x];
      if (
        !Number.isFinite(value) &&
        !(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value) && Number.isFinite(Date.parse(value)))
      ) {
        throw new Error(`${path}.type: ${annotation.type} requires numbers or ISO dates`);
      }
    }
  }
  if ('axis' in annotation && annotation.axis === 'x' && annotation.type !== 'event') {
    validateMetric(points, x, path + '.axis');
  }
  if (annotation.type === 'centroid' && annotation.weight) {
    const field = annotation.weight;
    let positive = false;
    for (const p of points) {
      const value = numeric(p[field], path + '.weight');
      if (value < 0) throw new Error(path + '.weight: expected nonnegative weights');
      if (value > 0) positive = true;
    }
    if (!positive) throw new Error(path + '.weight: expected at least one positive weight');
  }
  if (annotation.type === 'thresholdX') checkX(points, x, annotation.threshold, path + '.threshold');
  if (annotation.type === 'rangeX') {
    annotation.range.forEach((v, i) => checkX(points, x, v, `${path}.range[${i}]`));
  }
  if (annotation.type === 'range' && annotation.data?.[x]) {
    annotation.data[x].forEach((v, i) => checkX(points, x, v, `${path}.data.${x}[${i}]`));
  }
}

export function validateAnnotations(chart: Row, points: Row[]) {
  if (!Array.isArray(chart.annotations)) return;
  let seen = false;
  chart.annotations.forEach(({ type }, i) => {
    if (type !== 'pareto') return;
    const path = `annotations[${i}].type`;
    if (seen || chart.group || chart.stack || points.some((p) => p.group !== undefined)) {
      throw new Error(path + ': expected one Pareto annotation and a single ungrouped series');
    }
    seen = true;
    const categories = new Set<unknown>();
    let total = 0;
    let last = 1;
    for (const point of points) {
      if (categories.has(point.category)) throw new Error(path + ': Pareto categories must be unique');
      categories.add(point.category);
      const share = numeric(point.value, path);
      if (share < 0 || share > last) throw new Error(path + ': expected descending Pareto shares in [0, 1]');
      total += share;
      last = share;
    }
    if (Math.abs(total - 1) > 1e-12) throw new Error(path + ': expected all Pareto shares summing to 1');
  });
}

export function bindAnnotation(
  annotation: Annotation,
  index: number,
  chart: Row & { type: ChartType },
  rows: Row[],
  points: Row[]
) {
  const { type } = chart;
  const root = `annotations[${index}]`;
  validateAxes(annotation, type, points, root);
  validateSelectors(annotation, type, points, root);
  if (annotation.type === 'contribution') {
    validateMetric(points, type === 'scatter' ? 'y' : 'value', root + '.data', true);
  }
  if (annotation.type === 'crossing') validateCrossing(points, chart.stack === true, `annotations[${index}].type`);
  const path = `annotations[${index}].encode`;
  if (annotation.type === 'quadrant') {
    if (type !== 'scatter') throw new Error(`${path}: quadrant requires scatter`);
    if (!annotation.encode) return annotation;
    const { encode, ...options } = annotation;
    return { ...options, data: { x: divider(rows, encode.x, path + '.x'), y: divider(rows, encode.y, path + '.y') } };
  }
  if (!('encode' in annotation) || !annotation.encode) return annotation;
  if (type !== 'line') throw new Error(`${path}: ranges require line`);

  const { encode, ...options } = annotation;
  const bounds = new Map<unknown, [number, number] | null>();
  rows.forEach((row, i) => {
    const lower = read(row, encode.lower, path + '.lower');
    const upper = read(row, encode.upper, path + '.upper');
    if (lower !== null) numeric(lower, path + '.lower');
    if (upper !== null) numeric(upper, path + '.upper');
    const time = points[i].time;
    if (time === '') throw new Error(`${path}: expected a nonempty time`);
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
