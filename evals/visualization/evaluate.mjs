/** Check chart types, annotations and evidence selectors against the evaluation criteria. */
import { createRequire } from 'node:module';

import { checkFidelity } from './fidelity.mjs';

const annotationSupport = createRequire(import.meta.url)('../../src/contracts/visualization-annotations.json');

// Normalize typography only for evaluation. GPT-Vis still needs a verbatim, unique selection.
function compact(text) {
  return text
    .trim()
    .replace(/[！-～]/gu, (char) => char.normalize('NFKC'))
    .replace(/[ \t\u00a0\u3000]+/gu, ' ')
    .replace(/(?<!\d) | (?!\d)/gu, '');
}

// Keep the metric, signed values, units and order. A contradictory verb cannot become an arrow.
function canonicalChange(text) {
  return text.replace(
    /(?:从|由)?([+-]?\d+(?:\.\d+)?%?)(上升至|升至|增至|增长至|下降至|降至|减至|至|到|→|->)([+-]?\d+(?:\.\d+)?%?)/gu,
    (raw, before, verb, after) => {
      const delta = Number.parseFloat(after) - Number.parseFloat(before);
      if ((/[升增]/u.test(verb) && delta <= 0) || (/[降减]/u.test(verb) && delta >= 0)) return raw;
      return before + '→' + after;
    }
  );
}

function summaryMatch(text, expected) {
  if (text === expected) return 'exact';
  const target = compact(expected);
  if (!target) return 'unmatched';
  const selected = compact(text);
  if (selected === target) return 'normalized';
  // Accept an entire clause with context, not a substring of another metric or number.
  const clauses = selected.split(/[,;:。!?()]/u);
  if (clauses.includes(target)) return 'clause';
  const change = canonicalChange(target);
  if (change.includes('→') && clauses.some((clause) => canonicalChange(clause) === change)) return 'equivalent';
  return 'unmatched';
}

function matches(row, selector) {
  return (
    selector &&
    typeof selector === 'object' &&
    Object.keys(selector).length > 0 &&
    Object.entries(selector).every(([key, value]) => row?.[key] === value)
  );
}

function selectors(data) {
  return Array.isArray(data) ? data : [data];
}

// An empty array is a verified selection of no rows. Undefined means the selection could not be verified.
function selectRows(rows, data, requireEach = false) {
  const keys = selectors(data);
  if (
    !keys.length ||
    keys.some((key) => !key || typeof key !== 'object' || Array.isArray(key) || !Object.keys(key).length)
  )
    return;
  if (requireEach && keys.some((key) => !rows.some((row) => matches(row, key)))) return;
  return rows.filter((row) => keys.some((key) => matches(row, key)));
}

function visibleTableRow(row, columns) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const keys = Object.keys(row);
  return keys.length > 0 && keys.every((key) => columns.includes(key));
}

// AVA projects the union of visible fields for a sparse table in HTML.
function tableColumns(rows) {
  return [...new Set(rows.flatMap((row) => Object.keys(row)))];
}

// Chromium innerText separates cells with tabs. Headings and annotation text may surround the table.
function tableVisible(rows, text) {
  const cell = (v) =>
    String(v ?? '')
      .trim()
      .replace(/\s+/g, ' ');
  const columns = tableColumns(rows);
  const header = columns.map(cell).join('\t');
  const lines = text.split(/\r?\n/);
  return lines.some(
    (line, i) =>
      line === header && rows.every((row, j) => lines[i + j + 1] === columns.map((k) => cell(row[k])).join('\t'))
  );
}

function tableHighlights(rows, data) {
  const columns = tableColumns(rows);
  const selection = selectors(data);
  if (!selection.length) return;
  const selected = new Set();
  for (const target of selection) {
    if (!target || Object.keys(target).some((k) => k !== 'row' && k !== 'column')) return;
    const { row, column } = target;
    if (column !== undefined && !columns.includes(column)) return;
    if (row === undefined && column === undefined) return;
    if (row !== undefined && !visibleTableRow(row, columns)) return;
    const hits = row === undefined ? rows : selectRows(rows, row);
    if (!hits?.length) return;
    for (const hit of hits) selected.add(hit);
  }
  return rows.filter((row) => selected.has(row));
}

function axisValue(value) {
  return Number.isFinite(value) || (typeof value === 'string' && value.length > 0);
}

function interval(pair) {
  if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(axisValue)) return false;
  return typeof pair[0] === typeof pair[1] && (typeof pair[0] === 'string' || pair[0] <= pair[1]);
}

function bandBounds(samples, chartType) {
  if (chartType !== 'line' || !Array.isArray(samples) || !samples.length) return;
  const bounds = new Map();
  for (const sample of samples) {
    if (!Array.isArray(sample) || sample.length !== 3) return;
    const [time, low, high] = sample;
    if (!axisValue(time) || bounds.has(time) || !Number.isFinite(low) || !Number.isFinite(high) || low > high) return;
    bounds.set(time, [low, high]);
  }
  return bounds;
}

function axes(chartType) {
  if (chartType === 'scatter') return ['x', 'y'];
  return [chartType === 'line' || chartType === 'area' ? 'time' : 'category', 'value'];
}

// A reference consumes no observation. Check its actual parameters before returning a verified empty set.
function validRange({ data, range }, chartType, rows) {
  if (range !== undefined) {
    return !!bandBounds(range, chartType) && (data === undefined || !!selectRows(rows, data, true));
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) return false;
  const [x, y] = axes(chartType);
  return Object.entries(data).every(([field, pair]) => {
    if (!interval(pair)) return false;
    if (field === y) return Number.isFinite(pair[0]);
    return field === x && typeof pair[0] === typeof rows[0]?.[x];
  });
}

// GPT-Vis 1.6.0 uses the line mark on both line and area charts.
function crossingShape(chartType, { theme, style }) {
  for (const layer of [style, theme?.charts?.[chartType]?.style, theme?.style]) {
    const shape = layer?.mark?.line?.shape;
    if (shape !== undefined) return shape ?? 'line';
  }
  // The remaining presets use straight or monotone curves, which agree at observations.
  return theme === 'neon-circuit' || theme === 'mono-signal' ? 'hv' : 'line';
}

function crossingTargets(rows, { threshold, direction = 'both', data }, chartType, config) {
  if (!Number.isFinite(threshold) || data !== undefined || !['up', 'down', 'both'].includes(direction)) return;
  const shape = crossingShape(chartType, config);
  if (!['line', 'linear', 'smooth', 'hv', 'vh', 'hvh'].includes(shape)) return;
  const first = rows[0];
  if (first?.group !== undefined && (config.stack || rows.some((row) => row.group !== first.group))) return;
  if (new Set(rows.map((row) => row.time)).size !== rows.length) return;
  const numeric = typeof first?.time === 'number';
  const descending = numeric && rows.at(-1).time < first.time;
  const ordered = descending ? [...rows].reverse() : rows;
  // G2 draws in source order before normalizing X. Reversing an HV path makes
  // it VH: the first touch is at the previous X. HVH steps touch halfway.
  const offsetStep = shape === 'hvh' || shape === (descending ? 'hv' : 'vh');
  const hits = [];
  let previousSide;
  let equal;
  for (const [i, row] of ordered.entries()) {
    if (!axisValue(row.time) || typeof row.time !== typeof first.time || !Number.isFinite(row.value)) return;
    if (numeric && i && row.time < ordered[i - 1].time) return;
    if (row.value === threshold) {
      equal ??= row;
      continue;
    }
    const side = row.value > threshold ? 'up' : 'down';
    if (previousSide && previousSide !== side && (direction === 'both' || direction === side)) {
      // Only a crossing on the observation itself can be counted as that row.
      if (numeric && (!equal || offsetStep)) return;
      hits.push(equal ?? row);
    }
    previousSide = side;
    equal = undefined;
  }
  return hits;
}

// Resolve the archived native config independently of the generator.
function resolveTargets(annotation, rows, chartType, config) {
  const { type, data, n, range, highlight, threshold, direction = 'above', inclusive = false } = annotation;
  // GPT-Vis rejects the whole batch if any entry is unsupported, even a reference line.
  if (!Object.hasOwn(annotationSupport, chartType) || !annotationSupport[chartType].includes(type)) return;
  const table = chartType === 'table';
  if (type === 'highlight') {
    if (table) return tableHighlights(rows, data);
    const hits = selectRows(rows, data, chartType !== 'summary');
    if (!hits) return;
    const painted = chartType === 'heatmap' ? rows.filter((row) => Number.isFinite(row.value)) : rows;
    if (painted.length) {
      const fields = new Set(painted.flatMap((point) => Object.keys(point)));
      if (selectors(data).some((s) => Object.keys(s).some((key) => !fields.has(key)))) return;
    }
    return hits;
  }
  if (type === 'group') {
    if (rows[0]?.group === undefined || (['bar', 'column'].includes(chartType) && !config.group && !config.stack))
      return;
    if (selectors(data).some((s) => typeof s?.group !== 'string' || Object.keys(s).length !== 1)) return;
    return selectRows(rows, data, true);
  }
  if (type === 'text') {
    if (typeof annotation.label !== 'string' || !annotation.label.trim() || Array.isArray(data)) return;
    const anchors = selectRows(rows, data);
    if (!anchors) return;
    const [x, y] = axes(chartType);
    if (
      anchors.length === 1 ||
      (chartType !== 'network-graph' &&
        Object.keys(data).length === 2 &&
        axisValue(data[x]) &&
        Number.isFinite(data[y]))
    )
      return [];
    return;
  }
  if (type === 'thresholdX') return axisValue(threshold) ? [] : undefined;
  if (type === 'thresholdY')
    return Number.isFinite(threshold) && (annotation.span === undefined || interval(annotation.span)) ? [] : undefined;
  if (type === 'target')
    return Number.isFinite(annotation.target) && data === undefined && [undefined, 'x', 'y'].includes(annotation.axis)
      ? []
      : undefined;
  if (type === 'range') return validRange(annotation, chartType, rows) ? [] : undefined;
  if (type === 'crossing') return crossingTargets(rows, annotation, chartType, config);
  if (type === 'point' || type === 'event') return selectRows(rows, data);
  if (type === 'pareto') {
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) return;
    // Reaching the cutoff is insufficient. The renderer needs the entire ranked distribution.
    if (config.group || config.stack || config.annotations.filter((a) => a.type === 'pareto').length !== 1) return;
    const tolerance = 1e-12;
    const categories = new Set();
    let total = 0;
    let cutoff;
    for (const [i, { category, group, value }] of rows.entries()) {
      if (group !== undefined || typeof category !== 'string' || categories.has(category)) return;
      categories.add(category);
      if (!Number.isFinite(value) || value < 0 || value > 1 || (i && value > rows[i - 1].value)) return;
      total += value;
      if (total >= threshold || (threshold < 1 && total > 0 && threshold - total <= tolerance)) cutoff ??= i;
    }
    if (Math.abs(total - 1) > tolerance) return;
    // The renderer rounds the final positive cumulative share to one.
    return rows.slice(0, (cutoff ?? rows.findLastIndex((row) => row.value > 0)) + 1);
  }
  if (type === 'quadrant') {
    if (
      !['topLeft', 'topRight', 'bottomLeft', 'bottomRight'].includes(highlight) ||
      !Number.isFinite(data?.x) ||
      !Number.isFinite(data?.y)
    )
      return;
    return rows.filter(
      ({ x, y }) =>
        (highlight.endsWith('Right') ? x >= data.x : x < data.x) &&
        (highlight.startsWith('top') ? y >= data.y : y < data.y)
    );
  }
  if (
    !(table && type === 'outlier') &&
    !['topN', 'bottomN', 'thresholdHighlight', 'rangeOutside', 'rangeInside', 'contribution'].includes(type)
  )
    return;
  const field = table ? data?.field : chartType === 'scatter' ? 'y' : 'value';
  const scope = table ? data?.row : data;
  if (table) {
    const columns = tableColumns(rows);
    if (!columns.includes(field) || (data.column !== undefined && !columns.includes(data.column))) return;
  }
  const candidates = scope === undefined ? rows : selectRows(rows, scope, true);
  if (!candidates) return;
  const source = type === 'contribution' ? rows : candidates;
  if (!source.some((row) => Object.hasOwn(row, field))) return;
  if (source.some((row) => row[field] != null && !Number.isFinite(row[field]))) return;
  if (type === 'contribution') {
    if (scope === undefined || source.some((row) => row[field] < 0)) return;
    const total = source.reduce((sum, row) => sum + (row[field] ?? 0), 0);
    if (!Number.isFinite(total)) return;
    return total > 0 ? candidates : [];
  }
  const values = candidates.filter((row) => Number.isFinite(row[field]));
  if (type === 'outlier') {
    const { factor = 1.5 } = annotation;
    if (!Number.isFinite(factor) || factor <= 0) return;
    if (values.length < 4) return [];
    const sorted = values.map((row) => row[field]).sort((a, b) => a - b);
    const [q1, q3] = [0.25, 0.75].map((p) => {
      const offset = p * (sorted.length - 1);
      const i = Math.floor(offset);
      const f = offset - i;
      const delta = sorted[i + 1] - sorted[i];
      return Number.isFinite(delta) ? sorted[i] + delta * f : sorted[i] * (1 - f) + sorted[i + 1] * f;
    });
    const spread = (q3 - q1) * factor;
    return values.filter((row) => row[field] < q1 - spread || row[field] > q3 + spread);
  }
  if (type === 'topN' || type === 'bottomN') {
    if (!Number.isSafeInteger(n) || n <= 0) return;
    const sign = type === 'topN' ? -1 : 1;
    return values.sort((a, b) => sign * (a[field] - b[field])).slice(0, n);
  }
  if (type === 'thresholdHighlight') {
    // Other charts paint portions of marks, which cannot be verified by comparing row values.
    if (
      !['table', 'heatmap', 'scatter'].includes(chartType) ||
      !Number.isFinite(threshold) ||
      !['above', 'below'].includes(direction) ||
      typeof inclusive !== 'boolean'
    )
      return;
    return values.filter(
      (row) =>
        (inclusive && row[field] === threshold) ||
        (direction === 'above' ? row[field] > threshold : row[field] < threshold)
    );
  }
  if (!Array.isArray(range) || !range.length) return;
  const fixed = range.length === 2 && range.every(Number.isFinite) && range[0] <= range[1];
  const byTime = fixed ? null : bandBounds(range, chartType);
  if (!fixed && !byTime) return;
  return values.filter((row) => {
    const bounds = fixed ? range : byTime.get(row.time);
    if (!bounds) return false;
    return (row[field] < bounds[0] || row[field] > bounds[1]) === (type === 'rangeOutside');
  });
}

function matchReason(chartType, resolved, selector, visibleText) {
  if (!selector) return 'not-required';
  if (!resolved.length) return 'empty';
  if (chartType === 'summary' && typeof selector.text === 'string') {
    const fragments = resolved.flatMap(({ annotation }) => selectors(annotation.data));
    for (const item of fragments) {
      const text = item?.text;
      if (typeof text !== 'string' || !text.trim() || typeof visibleText !== 'string') return 'missing-text';
      const start = visibleText.indexOf(text);
      if (start === -1) return 'missing-text';
      if (visibleText.indexOf(text, start + 1) !== -1) return 'ambiguous-text';
    }
    return (
      fragments.map((item) => summaryMatch(item.text, selector.text)).find((reason) => reason !== 'unmatched') ??
      'unmatched'
    );
  }

  // Each annotation can have its own purpose. A quadrant selector describes its dividers, not the points.
  for (const { annotation, targets } of resolved) {
    if (annotation.type === 'quadrant') {
      if (matches(annotation.data, selector)) return 'exact';
      continue;
    }
    if (targets.length !== 1 || !matches(targets[0], selector)) continue;
    if (annotation.type === 'topN' || annotation.type === 'bottomN') return 'exact';
    // An explicit selector must supply the required coordinates itself and actually select this record.
    if (selectors(annotation.data).some((s) => matches(s, selector) && matches(targets[0], s))) return 'exact';
  }
  if (resolved.some(({ targets }) => targets.length > 1)) return 'multiple';
  return resolved.some(({ targets }) => targets.length) ? 'unmatched' : 'empty';
}

// Pass rendered text when replaying a browser capture. The CLI can only preflight the source.
export function evaluateVisualization({ chartType, config }, expected, visibleText = config?.text) {
  const annotations = Array.isArray(config?.annotations) ? config.annotations : [];
  const data = config?.data;
  const rows = Array.isArray(data)
    ? data
    : chartType === 'network-graph'
    ? [...(data?.nodes ?? []), ...(data?.edges ?? [])]
    : [];
  const unverified = [];
  const unpainted = new Set();
  const all = annotations.map((annotation, index) => {
    let targets = resolveTargets(annotation, rows, chartType, config);
    if (!targets) unverified.push({ index, type: annotation.type });
    if (targets && chartType === 'heatmap') {
      for (const cell of targets) if (!Number.isFinite(cell.value)) unpainted.add(cell);
      targets = targets.filter((cell) => Number.isFinite(cell.value));
    }
    return { annotation, targets: targets ?? [] };
  });
  const resolved = expected.annotationsAnyOf
    ? all.filter(({ annotation }) => expected.annotationsAnyOf.includes(annotation.type))
    : all;
  const required = expected.targets;
  const complete =
    !required ||
    required.every((wanted) => resolved.some(({ targets }) => targets.some((row) => matches(row, wanted))));
  // Additional selections may add unwanted rows, but cannot supply the required evidence.
  const selected = (required && !expected.allowExtraTargets ? all : resolved).flatMap(({ targets }) => targets);
  // Several annotations can select the same observation. Keep distinct rows even when their values coincide.
  const targets = [...new Set(selected)];
  const extra = required && !expected.allowExtraTargets && targets.length > required.length;
  const threshold =
    expected.threshold === undefined ||
    (resolved.length > 0 && resolved.every(({ annotation }) => annotation.threshold === expected.threshold));
  let selectorMatch = matchReason(chartType, resolved, expected.selector, visibleText);
  if (extra) selectorMatch = 'multiple';
  if (selectorMatch === 'exact' && !complete) selectorMatch = targets.length ? 'unmatched' : 'empty';
  if (unverified.length) selectorMatch = 'unverified';
  return {
    annotationTypes: annotations.map(({ type }) => type),
    selectorMatch,
    targets,
    unpainted: [...unpainted],
    unverified,
    checks: {
      verified: !unverified.length,
      chartType: expected.chartTypes.includes(chartType),
      targets: !unverified.length && complete && !extra,
      threshold,
      requiredAnnotation: !expected.annotationsAnyOf || resolved.length > 0,
      forbiddenAnnotation: !annotations.some(({ type }) => expected.forbiddenAnnotations?.includes(type)),
      selector: ['not-required', 'exact', 'normalized', 'clause', 'equivalent'].includes(selectorMatch),
    },
  };
}

// Full cases retain the source observations for independent checks after model generation.
export function evaluateCase(result, item, visibleText) {
  const evaluation = evaluateVisualization(result, item.expected, visibleText);
  const fidelity = checkFidelity(result, item, visibleText);
  if (fidelity !== undefined) evaluation.checks.fidelity = fidelity;
  if (result.chartType === 'table' && typeof visibleText === 'string') {
    evaluation.checks.tableVisible = tableVisible(result.config.data, visibleText);
  }
  return evaluation;
}
