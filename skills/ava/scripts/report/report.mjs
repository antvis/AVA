#!/usr/bin/env node
// Bind text and chart fields to checked results. Ship only the requested projections.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal, parseArgs } from 'node:util';

import { displayNumber, rows as checkRows, sum, requireValue as check } from '../result.mjs';
import { isPercentagePoint, measureLabel, sharedValue, supportNotice } from '../facts.mjs';
import { resolveEvidence, runAVA, writeNew } from '../evidence.mjs';
import { summaryChart } from './summary-views.mjs';
import { composition } from './composition.mjs';
import { verifyHTML } from './preflight.mjs';

const escape = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const label = (v) => typeof v === 'string' && v.trim();
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const readSpec = async (path) => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
// ColorBrewer Set2. Allocate once per report, then follow each chart's series order.
const colors = ['#66C2A5', '#FC8D62', '#8DA0CB', '#E78AC3', '#A6D854', '#FFD92F', '#E5C494', '#B3B3B3'];
function swatches(names, palette) {
  if (new Set([...palette.keys(), ...names]).size > colors.length) return null;
  return [...names].map((g) => {
    if (!palette.has(g)) palette.set(g, colors[palette.size]);
    return palette.get(g);
  });
}
function cell(row, key) {
  check(label(key) && Object.hasOwn(row, key) && !key.startsWith('ok_'), 'Unknown display field: ' + key);
  const value = row[key];
  check(
    value === null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value),
    'Invalid display value.'
  );
  return value;
}

// Keep a chart annotation and its fallback table at the same precision. Never round a nonzero to zero.
function numeric(value, decimals = 2) {
  return displayNumber(value, decimals, true);
}

function table(headings, records, decimals = 2, highlight, vertical = false) {
  check(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10, 'Invalid precision.');
  const format = (value) => {
    if (value === null) return '—';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    return typeof value === 'number' ? numeric(value, decimals) : escape(value);
  };
  if (vertical) {
    records = headings.map((label, i) => [label, records[0][i]]);
    headings = ['Measure', 'Value'];
  }
  const wrapper = vertical ? '<div class="fields">' : '<div class="scroll" tabindex="0">';
  const header = headings.map((h) => `<th scope="col">${escape(h)}</th>`).join('');
  const body = records.map((row, i) => {
    const cells = row.map((value, j) => {
      const text = format(value);
      return highlight?.(i, j) ? `<td><mark>${text}</mark></td>` : `<td>${text}</td>`;
    });
    return `<tr>${cells.join('')}</tr>`;
  });
  return `${wrapper}<table><thead><tr>${header}</tr></thead><tbody>${body.join('')}</tbody></table></div>`;
}

function matrix(data, { xTitle, unit, decimals }, marked) {
  const series = [...new Set(data.map((r) => r.group))];
  const grid = new Map();
  for (const item of data) {
    const { category, group } = item;
    if (!grid.has(category)) grid.set(category, new Map());
    grid.get(category).set(group, item);
  }
  const categories = [...grid.keys()];
  return table(
    [xTitle + ' · ' + unit, ...series],
    [...grid].map(([name, values]) => [name, ...series.map((g) => values.get(g)?.value ?? null)]),
    decimals,
    (i, j) => marked.has(grid.get(categories[i]).get(series[j - 1]))
  );
}

const unitOf = (title) => measureLabel(title).unit;

function heading(key, title, fields, labels, review) {
  const expected = Object.hasOwn(labels, key) ? labels[key] : key;
  if (title === undefined || title === expected) return expected;
  check(label(title), 'Empty heading for ' + key);
  const compact = (s) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const owner = fields.find(
    (k) => k !== key && [k, labels[k]].filter(label).some((s) => compact(s) === compact(title))
  );
  check(!owner, 'Display label for ' + key + ' belongs to ' + owner);
  const unit = unitOf(expected);
  check(!unit || title === unit || unitOf(title) === unit, 'Unit conflicts with ' + expected);
  check(!Object.hasOwn(labels, key) || (unit && title === unit), 'Use the declared label for ' + key);
  review.push({ field: key, alias: title });
  return title;
}

function waterfall(spec, rows, name) {
  const { start, end, steps, x, y } = spec;
  check(start && end && start !== end && !!steps !== !!(x || y), 'Bind start and end plus steps or x/y.');
  const initial = sharedValue(rows, start),
    final = sharedValue(rows, end);
  const items = [{ category: name(start), value: initial }];
  if (steps) {
    check(Array.isArray(steps) && steps.length, 'Expected contribution fields.');
    const used = new Set([start, end]);
    for (const step of steps) {
      const minus = step.startsWith('-'),
        key = minus ? step.slice(1) : step;
      check(!used.has(key), 'Duplicate waterfall field.');
      used.add(key);
      items.push({ category: name(key), value: (minus ? -1 : 1) * sharedValue(rows, key) });
    }
  } else {
    for (const row of rows) {
      const raw = cell(row, x),
        value = cell(row, y);
      check(raw !== null && Number.isFinite(value), 'Incomplete waterfall contribution.');
      items.push({ category: String(raw), value });
    }
  }
  const values = items.map((p) => p.value);
  // Reconciliation must survive rescaling. Independently rounded contributions
  // may cancel, so use the magnitude of the components, not a fixed unit floor.
  const scale = values.reduce((n, v) => n + Math.abs(v), Math.abs(final));
  const tolerance = Number.isSafeInteger(final) && values.every(Number.isSafeInteger) ? 0 : 32 * Number.EPSILON * scale;
  check(
    Number.isFinite(scale) && Math.abs(sum(values) - final) <= tolerance,
    'Waterfall does not reconcile with the observed end.'
  );
  items.push({ category: name(end), isTotal: true });
  check(new Set(items.map((r) => r.category)).size === items.length, 'Duplicate waterfall category.');
  return { data: items, final };
}

function interval(spec, rows, name, after) {
  const { x, y, low, high, adjusted, unit, decimals } = spec;
  const allowed = 'type source queryId view caption x y low high adjusted unit decimals'.split(' ');
  check(
    Object.keys(spec).every((k) => allowed.includes(k)),
    'Invalid interval option.'
  );
  const measures = [y, low, high, ...(adjusted === undefined ? [] : [adjusted])];
  const fields = [x, ...measures];
  check(new Set(fields).size === fields.length, 'Bind distinct interval fields.');
  const labels = measures.map((k) => measureLabel(name(k)));
  if (unit !== undefined) name(y, unit);
  const common = unit ?? labels[0].unit;
  check(
    labels.every((l) => (l.unit ?? unit) === common),
    'Interval endpoints and estimates must use the same unit.'
  );

  // GPT-Vis annotations do not extend the axes. Include every coordinate in the
  // hidden bars, including adjusted estimates outside the observed intervals.
  const dense = rows.length > 12;
  const categories = new Set();
  const records = [];
  const points = rows.map((row) => {
    const key = cell(row, x);
    check(label(key) || Number.isSafeInteger(key), 'Missing or unsafe interval label.');
    const category = String(key).trim();
    check(!categories.has(category), 'Duplicate interval label.');
    categories.add(category);
    const values = measures.map((k) => cell(row, k));
    const [estimate, a, b] = values;
    check(values.every(Number.isFinite) && a <= estimate && estimate <= b, 'Invalid estimate or interval endpoints.');
    if (after) {
      // Keep distinct bounds readable even if the requested precision collapses them.
      const shown = values.map((v) => numeric(v, decimals));
      records.push([category, ...(new Set(shown).size === new Set(values).size ? shown : values.map(String))]);
    }
    return values.map((value) => ({ category, value }));
  });
  // Automatic comparisons already sit above the full statistics table.
  const titles = labels.map((l) => (common ? l.name + ' (' + common + ')' : l.name));
  if (after) after.push(table([name(x), ...titles], records, decimals));
  const annotations = [
    { type: 'path', data: { value: 0 }, style: { stroke: '#64748b', lineWidth: 1, lineDash: [3, 3] } },
    ...points.map(([, a, b]) => ({
      type: 'path',
      data: [a, b],
      style: { stroke: '#549f98', lineWidth: dense ? 1.6 : 3, lineDash: [] },
    })),
  ];
  const mark = (i, style) => annotations.push({ type: 'point', data: points.map((p) => p[i]), pulse: false, style });
  mark(0, { fill: '#076d68', stroke: '#076d68', size: dense ? 2 : 4, lineWidth: 1 });
  if (adjusted) mark(3, { fill: 'transparent', stroke: '#ac4b09', size: dense ? 3 : 7, lineWidth: 2 });
  const config = {
    type: dense ? 'column' : 'bar',
    data: points.flat(),
    theme: 'light',
    label: false,
    axisXTitle: name(x),
    axisYTitle: titles[0],
    style: { mark: { interval: { fillOpacity: 0, pointerEvents: 'none' } } },
    annotations,
  };
  const legend =
    '<span style="color:#076d68">●</span> ' +
    escape(labels[0].name) +
    '&emsp;<span style="color:#549f98">━</span> Interval' +
    (adjusted ? '&emsp;<span style="color:#ac4b09">○</span> ' + escape(labels[3].name) : '');
  return { config, legend };
}

async function plot(config, description, fallback, charts, validate) {
  const { type, data } = config;
  const checked = await validate({ chartType: type, config });
  check(
    checked?.chartType === type && JSON.stringify(checked.config?.data) === JSON.stringify(data),
    'AVA rejected chart projection.'
  );
  const id = 'chart-' + charts.length;
  charts.push({ ...checked.config, type });
  return (
    `<div class="plot" role="img" aria-label="${escape(description)}" id="${id}"` +
    ` hidden aria-describedby="${id}-values"></div>` +
    `<div class="fallback" id="${id}-values">${fallback}</div>`
  );
}

// Only an explicit calendar can distinguish missing dates from a legitimate
// interval between sessions. Work on observed ordinals, never a full date range.
function calendarRows(rows, x, calendar) {
  check(
    calendar &&
      ['day', 'week', 'month', 'year'].includes(calendar.unit) &&
      Object.keys(calendar).every((k) => ['unit', 'start', 'end'].includes(k)),
    'Specify a calendar unit (day, week, month or year) and optional start and end.'
  );
  const { unit } = calendar;
  const suffix = unit === 'year' ? '-01-01' : unit === 'month' ? '-01' : '';
  const step = unit === 'week' ? 7 : 1;
  const index = (value) => {
    check(typeof value === 'string' || (unit === 'year' && Number.isInteger(value)), 'Invalid calendar label.');
    const iso = String(value) + suffix;
    const date = new Date(iso + 'T00:00:00Z');
    check(Number.isFinite(+date) && date.toISOString().slice(0, 10) === iso, 'Invalid calendar period: ' + value);
    if (unit === 'year') return date.getUTCFullYear();
    if (unit === 'month') return date.getUTCFullYear() * 12 + date.getUTCMonth();
    return +date / 86400000;
  };
  const times = new Map(rows.map((r) => [r[x], index(cell(r, x))]));
  const periods = [...new Set(times.values())].sort((a, b) => a - b);
  const start = calendar.start === undefined ? periods[0] : index(calendar.start);
  const end = calendar.end === undefined ? periods.at(-1) : index(calendar.end);
  check(start <= periods[0] && end >= periods.at(-1), 'Observed period outside the calendar window.');
  check((end - start) % step === 0 && periods.every((p) => (p - start) % step === 0), 'Misaligned calendar weeks.');
  const ordered = rows.toSorted((a, b) => times.get(a[x]) - times.get(b[x]));
  const missing = (end - start) / step + 1 - periods.length;
  if (!missing) return { ordered };
  const mismatch = periods.findIndex((p, i) => p !== start + i * step);
  const first = start + (mismatch < 0 ? periods.length : mismatch) * step;
  const label =
    unit === 'year'
      ? String(first).padStart(4, '0')
      : unit === 'month'
      ? String(Math.floor(first / 12)).padStart(4, '0') + '-' + String((first % 12) + 1).padStart(2, '0')
      : new Date(first * 86400000).toISOString().slice(0, 10);
  const frequency = { day: 'daily', week: 'weekly', month: 'monthly', year: 'annual' }[unit];
  const gap =
    missing === 1
      ? `No ${frequency} observation for ${label}`
      : `Missing ${frequency} observations for ${missing} periods, starting with ${label}`;
  return { ordered, gap };
}

function stackCount(data, seriesCount, stack, unit) {
  const totals = new Map();
  for (const item of data) {
    const key = item.category ?? item.time;
    check(item.value !== null && (stack !== 'percent' || item.value >= 0), 'Invalid stack value.');
    totals.set(key, (totals.get(key) ?? 0) + item.value);
  }
  check(totals.size * seriesCount === data.length, 'Incomplete stack. Check missing group values.');
  if (stack === 'percent') {
    check(unit === '%' || unitOf(unit) === '%', 'Label the stacked measure as a percentage.');
    check(
      [...totals.values()].every((v) => Math.abs(v - 100) <= 1e-8),
      'Percentage stacks must sum to 100 per category.'
    );
  }
  return totals.size;
}

async function visual(request, projection, charts, palette, validate, review, after) {
  let { data: rows, labels, visual: defaults } = projection;
  const spec = request.type && defaults.type !== request.type ? { ...request } : { ...defaults, ...request };
  if (spec.type === 'waterfall' && defaults.type === 'waterfall') {
    for (const key of ['start', 'end', 'x', 'y', 'steps', 'unit']) {
      if (key === 'unit' && !defaults.unit) continue;
      check(
        JSON.stringify(spec[key]) === JSON.stringify(defaults[key]),
        'Waterfall ' + key + ' conflicts with the method projection.'
      );
    }
  }
  checkRows({ data: rows });
  const fields = Object.keys(rows[0]).filter((k) => !k.startsWith('ok_'));
  const name = (k, title) => {
    cell(projection.data[0], k);
    return heading(k, title, fields, labels, review);
  };
  if (spec.select) {
    const { by, key } = spec.select;
    rows = rows.filter((r) => cell(r, by) === key);
    check(rows.length === 1, 'Select exactly one row for this visual.');
    review.push({ selection: spec.select });
  }
  const { type, x, y, columns, decimals } = spec;
  let calendarGap;
  if (spec.calendar !== undefined) {
    check(['line', 'area', 'column'].includes(type), 'A calendar requires a line, area or column chart.');
    ({ ordered: rows, gap: calendarGap } = calendarRows(rows, x, spec.calendar));
  }
  let reference;
  if (spec.reference !== undefined) {
    const key = spec.reference;
    check(
      ['line', 'area', 'column', 'scatter'].includes(type) &&
        !spec.stack &&
        label(key) &&
        key !== x &&
        !(spec.series ?? [y]).includes(key),
      'Reference requires a separate constant field on a non-stacked numeric axis.'
    );
    const ref = measureLabel(name(key));
    check(ref.unit && ref.unit === unitOf(name(y)), 'Use the same explicit unit for reference and measure.');
    const threshold = sharedValue(rows, key);
    reference = {
      type: 'thresholdY',
      threshold,
      label: ref.name + ' ' + numeric(threshold, decimals) + ' ' + ref.unit,
    };
  }
  // Extra context belongs to the complete method comparison. Do not combine
  // an intentionally selected stratum with an aggregate over other rows.
  let evidenceColumns = [],
    notice = '';
  const note = (reason) => {
    review.push({ source: spec.source, reason });
    return '<p>' + escape(reason) + '</p>';
  };
  if (defaults.evidenceColumns) {
    const complete =
      (!spec.select || type === 'waterfall') &&
      ['type', 'x', 'y', 'group'].every((k) => spec[k] === defaults[k]) &&
      JSON.stringify(spec.series) === JSON.stringify(defaults.series);
    if (complete) {
      evidenceColumns = defaults.evidenceColumns;
    } else {
      const omitted = defaults.evidenceColumns.map((k) => name(k));
      review.push({
        source: spec.source,
        reason: 'Verify the fields omitted from the custom view separately — ' + omitted.join(', ') + '.',
      });
    }
  }
  if (projection.notice) notice += '<p>' + escape(projection.notice) + '</p>';
  const warning = after && supportNotice(rows, spec.select?.by ?? defaults.x);
  if (warning) notice += note(warning);
  const render = async (config, description, fallback) =>
    notice + (await plot(config, description, fallback, charts, validate));
  const fieldTable = (keys, { headers = keys.map((k) => name(k)), data = rows, highlight, vertical } = {}) => {
    const records = data.map((r) => keys.map((k) => cell(r, k)));
    return table(headers, records, decimals, highlight, vertical);
  };
  const showTable = (reason, output) => {
    review.push({ source: spec.source, type, display: 'table', reason });
    return notice + output;
  };
  if (request.layout !== undefined)
    check(type === 'table' && ['fields', 'rows'].includes(request.layout), 'Choose fields or rows for a table layout.');
  if (spec.fallbackColumns && rows.some((r) => cell(r, x ?? spec.start) === null || cell(r, y ?? spec.end) === null)) {
    check(!spec.mark, 'Cannot anchor a mark on an incomplete projection.');
    const reason =
      type === 'waterfall'
        ? 'Some observations are unmatched. Interpret only the matched subset.'
        : 'Missing coordinates. Verify sample sizes by interval.';
    return showTable(reason, fieldTable(spec.fallbackColumns));
  }
  if (spec.mark !== undefined)
    check(['line', 'area', 'bar', 'column', 'scatter'].includes(type), 'This chart cannot anchor a mark.');
  if (spec.stack !== undefined)
    check(
      ['column', 'bar', 'area'].includes(type) && spec.group && ['amount', 'percent'].includes(spec.stack),
      'Use stack: amount or percent with a grouping field.'
    );
  if (type === 'interval') {
    const { config, legend } = interval(spec, rows, name, after);
    notice += '<p class="measure">' + legend + '</p>';
    return render(
      config,
      config.axisXTitle + ' · ' + config.axisYTitle + ' intervals',
      'The table lists the estimates and interval bounds.'
    );
  }
  if (type === 'table' || (type === 'waterfall' && columns && rows.length > 1)) {
    if (type === 'waterfall' && evidenceColumns.length && request.columns === undefined)
      return notice + fieldTable([...new Set([...columns, ...evidenceColumns])]);
    const keys = Array.isArray(columns) ? columns : Object.keys(columns ?? {});
    const headers = keys.map((k) => name(k, Array.isArray(columns) ? undefined : columns[k]));
    check(keys.length && new Set(headers).size === keys.length, 'Supply distinct table columns.');
    const vertical =
      request.layout === 'fields' ||
      (request.layout === undefined && !request.columns && defaults.layout === 'fields' && rows.length === 1);
    check(!vertical || rows.length === 1, 'The fields layout requires exactly one row.');
    return notice + fieldTable(keys, { headers, vertical });
  }
  if (type === 'waterfall') {
    if (!defaults.unit) {
      const units = [spec.start, spec.end].map((k) => unitOf(name(k)));
      const steps = spec.steps?.map((k) => k.replace(/^-/, '')) ?? [spec.y];
      for (const k of steps) {
        const u = unitOf(name(k));
        if (u && units[0])
          check(
            units[0] === '%' ? isPercentagePoint(u) : u === units[0],
            'Waterfall contribution unit conflicts with endpoints.'
          );
      }
      check(units[0] === units[1], 'Waterfall endpoints use different units.');
      if (units[0]) {
        check(!spec.unit || spec.unit === units[0], 'Waterfall unit conflicts with endpoints.');
        spec.unit = units[0];
      } else
        review.push({
          fields: [spec.start, spec.end],
          unit: spec.unit,
          reason: 'Check the units of the waterfall contributions and endpoints.',
        });
    }
    const { data, final } = waterfall(spec, rows, name);
    // Short axis labels come only from method metadata. Keep full units in the fallback.
    const axisData = defaults.axisLabels
      ? data.map((d) => ({
          ...d,
          category: defaults.axisLabels[d.category] ?? d.category,
        }))
      : data;
    check(new Set(axisData.map((r) => r.category)).size === data.length, 'Duplicate axis labels.');
    const unit = spec.unit || 'Change';
    const fallback =
      table(
        ['Component', unit],
        data.map((d) => [d.category, d.isTotal ? final : d.value]),
        decimals
      ) + (evidenceColumns.length ? fieldTable(evidenceColumns) : '');
    const config = { type, data: axisData, theme: 'light', axisYTitle: unit, style: { palette: colors } };
    return render(config, unit, fallback);
  }
  if (type === 'pie' || type === 'treemap') {
    const parts = composition(spec, rows, cell);
    const xTitle = name(x, spec.xTitle),
      unit = name(y, spec.unit);
    const fallback = table(
      [xTitle, unit],
      parts.data.map((d) => [d.category ?? d.name, d.value]),
      decimals
    );
    const amounts = parts.data.map((d) => d.value);
    const total = sum(amounts);
    const tiny = type === 'pie' && amounts.some((v) => v > 0 && v / total < 0.0005);
    const shades =
      !tiny &&
      swatches(
        parts.data.map((d) => d.category ?? d.name),
        palette.groups
      );
    if (!shades)
      return showTable(
        tiny
          ? 'Small shares would round to zero'
          : 'Too few distinct colors to keep group colors consistent across charts',
        fallback
      );
    return render({ type, ...parts, theme: 'light', style: { palette: shades } }, xTitle + ' / ' + unit, fallback);
  }
  const wideRows = spec.series && (evidenceColumns.length || type !== 'line') ? rows : undefined;
  let seriesNames;
  if (spec.series) {
    check(
      ['line', 'bar', 'column'].includes(type) && !spec.group && Array.isArray(spec.series) && spec.series.length,
      'Bind separate columns to a line, bar or column chart.'
    );
    check(
      x !== y &&
        spec.series.includes(y) &&
        !spec.series.includes(x) &&
        new Set(spec.series).size === spec.series.length,
      'Keep the dimension and distinct measures separate.'
    );
    const headings = spec.series.map((k) => name(k));
    // Short legend keys come only from the method, never from an unverified caption.
    const legend =
      defaults.legend ??
      defaults.companions?.find(
        (c) => c.x === x && c.series?.length === spec.series.length && c.series.every((k) => spec.series.includes(k))
      )?.legend;
    const groups = spec.series.map((k, i) => legend?.[k] ?? headings[i]);
    seriesNames = new Map(spec.series.map((k, i) => [k, groups[i]]));
    check(new Set(groups).size === groups.length && groups.every(label), 'Ambiguous series labels.');
    const units = new Set(headings.map(unitOf));
    check(units.size === 1, 'All series must use the same unit.');
    const unit = unitOf(headings[0]);
    if (unit) {
      check(spec.unit === undefined || spec.unit === unit, 'Series unit conflicts with labels.');
      spec.unit = unit;
    } else review.push({ fields: spec.series, unit: spec.unit, reason: 'Verify that all series use the same unit.' });
    rows = rows.flatMap((r) => spec.series.map((k, i) => ({ [x]: cell(r, x), [y]: cell(r, k), _series: groups[i] })));
    spec.group = '_series';
    spec.unit = spec.unit ?? 'Value';
  }
  const group = spec.group;
  const xTitle = name(x, spec.xTitle),
    unit = spec.series ? spec.unit : name(y, spec.unit);
  if (type === 'funnel') {
    const data = rows.map((r) => ({ category: String(cell(r, x) ?? ''), value: cell(r, y) }));
    check(
      new Set(data.map((r) => r.category)).size === data.length &&
        data.every(
          ({ category, value }, i) =>
            category.trim() &&
            Number.isFinite(value) &&
            value >= 0 &&
            (!i ||
              (value <= data[i - 1].value &&
                (!spec.order || cell(rows[i], spec.order) === cell(rows[i - 1], spec.order) + 1)))
        ),
      'Check funnel support, stage order and cohort counts.'
    );
    const fallback = table(
      [xTitle, unit, ...evidenceColumns.map((k) => name(k))],
      data.map((d, i) => [d.category, d.value, ...evidenceColumns.map((k) => cell(rows[i], k))]),
      decimals
    );
    return render({ type, data, theme: 'light', style: { palette: colors } }, xTitle + ' / ' + unit, fallback);
  }
  check(
    ['line', 'area', 'bar', 'column', 'scatter'].includes(type),
    'Choose an available projection or bind a custom chart in a separate HTML report.'
  );
  const scatter = type === 'scatter',
    line = type === 'line' || type === 'area';
  const seen = new Set(),
    series = new Set();
  let missing = false;
  const data = rows.map((row) => {
    const a = cell(row, x),
      b = cell(row, y),
      g = group ? cell(row, group) : undefined;
    check(
      (scatter ? Number.isFinite(a) : label(a) || Number.isFinite(a)) && (b === null || Number.isFinite(b)),
      'Invalid axis value. Preserve gaps in a table or split the series.'
    );
    check(!group || label(g) || Number.isFinite(g), 'Missing series.');
    if (b === null) missing = true;
    const key = JSON.stringify([String(a), String(g)]);
    check(scatter || !seen.has(key), 'Duplicate category/series. Aggregate first.');
    seen.add(key);
    if (group) series.add(String(g));
    const out = scatter ? { x: a, y: b } : line ? { time: String(a), value: b } : { category: String(a), value: b };
    if (group) out.group = String(g);
    if (scatter && spec.name) out.name = String(cell(row, spec.name));
    return out;
  });
  // Match original keys, even after a calendar sort, a wide-to-long projection
  // or the insertion of an overall row. Never infer a subject from a rounded value.
  const marked = new Map();
  if (spec.mark !== undefined) {
    const { anchor } = projection;
    const expected = anchor && {
      x: cell(anchor.row, x),
      ...(group && { group: seriesNames ? seriesNames.get(anchor.field) : cell(anchor.row, group) }),
    };
    const marks = Array.isArray(spec.mark) ? spec.mark : [spec.mark];
    check(marks.length > 0, 'Supply at least one mark.');
    let matched = false;
    for (const entry of marks) {
      const mark = entry === true ? expected : entry;
      check(mark, 'Automatic marks require a caption identifying a single observation.');
      check(
        typeof mark === 'object' &&
          Object.keys(mark).every((k) => k === 'x' || k === 'note' || (group && k === 'group')),
        'Specify x, an optional note and the group of a grouped mark.'
      );
      if (mark.note !== undefined) {
        check(label(mark.note), 'A mark note must be nonempty text.');
        review.push({ source: spec.source, role: 'mark.note', text: mark.note });
      }
      const points = data.filter((r, i) => rows[i][x] === mark.x && (!group || rows[i][group] === mark.group));
      check(points.length === 1, 'A mark must select exactly one observation.');
      const point = points[0];
      check((scatter ? point.y : point.value) !== null, 'Cannot mark a missing value.');
      check(!marked.has(point), 'Duplicate marked observation.');
      marked.set(point, mark);
      if (expected && mark.x === expected.x && mark.group === expected.group) matched = true;
    }
    check(
      !anchor || (matched && (seriesNames ? seriesNames.has(anchor.field) : anchor.field === y)),
      'Caption and mark must share the same observation and measure. Explain a separate comparison in the text.'
    );
  }
  // Keep one row per observation for a wide time series. Flattening support
  // fields into each line would repeat denominators and flags.
  const keys = wideRows
    ? [...new Set([x, ...spec.series, ...evidenceColumns])]
    : [...new Set([spec.name, x, group, y, ...evidenceColumns].filter(Boolean))];
  const headers = keys.map((k) =>
    k === x ? xTitle : k === y && !wideRows ? unit : k === '_series' ? 'Series' : name(k)
  );
  const thresholdText = reference ? '<p>' + escape(reference.label) + '</p>' : '';
  const fallback =
    thresholdText +
    fieldTable(keys, {
      headers,
      data: wideRows ?? rows,
      highlight: (i, j) =>
        wideRows
          ? seriesNames.has(keys[j]) && marked.has(data[i * spec.series.length + spec.series.indexOf(keys[j])])
          : marked.has(data[i]) && keys[j] === y,
    });
  const bars = type === 'bar' || type === 'column';
  const barCount = spec.stack ? stackCount(data, series.size, spec.stack, unit) : data.length;
  const asTable = (reason, output = fallback) => {
    const gap = spec.calendar ? '<p>' + escape(reason) + '. The table retains all available observations.</p>' : '';
    return showTable(reason, gap + output);
  };
  if (calendarGap) return asTable(calendarGap);
  if (missing && spec.calendar) {
    const absent = data.find((r) => r.value === null);
    return asTable('Missing value for ' + (absent.time ?? absent.category));
  }
  // Stacked segments share one bar. A calendar axis can thin ticks without
  // losing periods. Allow about two pixels per column at phone widths.
  const groupLabelsDense = data.length > 18 || series.size > 6;
  const maxBars = type === 'column' && spec.calendar && !group ? 120 : 24;
  const tooDense = bars && (group && !spec.stack ? groupLabelsDense : barCount > maxBars);
  if (bars && group && (tooDense || series.size > colors.length))
    return asTable(
      'Too many groups to label clearly',
      evidenceColumns.length ? fallback : thresholdText + matrix(data, { xTitle, unit, decimals }, marked)
    );
  if (missing || tooDense || series.size > colors.length)
    return asTable(
      missing ? 'Missing observations would create misleading connections' : 'Too many categories or series'
    );
  if ((line || spec.calendar) && group) {
    const ticks = new Map();
    for (const { time, category } of data) {
      const tick = time ?? category;
      ticks.set(tick, (ticks.get(tick) ?? 0) + 1);
    }
    for (const [time, count] of ticks) {
      if (count !== series.size)
        return asTable(
          spec.calendar ? `Missing records for ${series.size - count} series at ${time}` : 'Incomplete time grid'
        );
    }
  }
  // Do not recycle a color for a different group when a later panel has a new mix.
  // Different measures can be compared in successive panels without taking
  // any of the categorical palette slots used by a stacked comparison.
  const { groups, measures } = palette;
  if (!group && !measures.has(unit)) measures.set(unit, colors[measures.size % colors.length]);
  const shades = group ? swatches(series, groups) : [measures.get(unit)];
  if (!shades) return asTable('Too few distinct colors to keep group colors consistent across charts');
  const style = { palette: shades };
  if (bars) {
    style.startAtZero = true;
    // GPT-Vis prints raw bar values. Remove only machine noise, never pre-round the analysis.
    for (const item of data) {
      const shown = Number(displayNumber(item.value, decimals));
      if (Math.abs(shown - item.value) <= 8 * Number.EPSILON * Math.abs(item.value)) item.value = shown;
    }
  }
  const config = {
    type,
    theme: 'light',
    data,
    style,
    // GPT-Vis transposes both axes for a bar. Pass semantic axes exactly once.
    axisXTitle: xTitle,
    axisYTitle: unit,
  };
  // Keep exact values in the chart and table while suppressing overlapping labels.
  if (bars && (barCount > 24 || (spec.stack && groupLabelsDense) || data.some((d) => String(d.value).length > 12)))
    config.label = false;
  if (spec.stack) config.stack = true;
  else if (bars && group) config.group = true;
  if (marked.size) {
    config.annotations = [...marked].map(([point, mark]) => {
      const anchor = group && !scatter ? { [line ? 'time' : 'category']: String(mark.x), group: point.group } : point;
      const label = [mark.note, point.group, mark.x, numeric(scatter ? point.y : point.value, decimals)]
        .filter((v) => v !== undefined)
        .join(' · ');
      return { type: 'point', pulse: false, data: anchor, label };
    });
  }
  if (reference) config.annotations = [reference, ...(config.annotations ?? [])];
  return render(config, xTitle + ' / ' + unit, fallback);
}

// Enrich only a complete default projection. An explicit chart, selection or
// column list must never pull other rows or measures into the delivered HTML.
async function visualSet(request, projected, charts, palette, validate, review, after) {
  const { visual: defaults } = projected;
  const start = charts.length;
  const main = await visual(request, projected, charts, palette, validate, review, after);
  // Neither the marked key nor the calendar necessarily applies to a companion.
  const comparisonRequest = { ...request };
  delete comparisonRequest.mark;
  delete comparisonRequest.calendar;
  delete comparisonRequest.reference;
  if (Object.keys(comparisonRequest).some((k) => !['source', 'view', 'caption', 'decimals'].includes(k))) return main;
  if (defaults.type !== 'table' && charts.length === start) return main;
  const comparisons = projected.scenarioChart
    ? [projected.scenarioChart]
    : (defaults.companions ?? []).map((mapping) => summaryChart(projected, mapping));
  const panels = [];
  for (const comparison of comparisons) {
    if (!comparison) continue;
    const { caption, projection, fallback } = comparison;
    const count = charts.length;
    const notes = fallback ? [{ source: request.source, ...fallback }] : [];
    const output = await visual(comparisonRequest, projection, charts, palette, validate, notes);
    for (const note of notes) review.push({ ...note, comparison: caption });
    // A plotted main view hides its fallback on success. Keep comparison matrices
    // visible in that case, but do not repeat a table that is already on the page.
    if (charts.length > count || defaults.type !== 'table')
      panels.push('<aside><p class="measure">' + escape(caption) + '</p>' + output + '</aside>');
  }
  if (!panels.length) return main;
  const pair = (items) =>
    '<div class="comparison' + (items.length === 2 ? ' pair' : '') + '">' + items.join('') + '</div>';
  if (projected.scenarioChart) return pair([...panels, '<div>' + main + '</div>']);
  if (defaults.type === 'table') return pair(panels) + main;
  if (panels.length === 1 && defaults.caption)
    return pair(['<div><p class="measure">' + escape(defaults.caption) + '</p>' + main + '</div>', ...panels]);
  return main + pair(panels);
}

const css = `
:root{font:16px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;color:#192840;background:#fff;--rule:#dce5ed;--accent:#076d68}
*{box-sizing:border-box}body{margin:0;overflow-wrap:anywhere}main{width:min(924px,92vw);margin:0 auto;padding:60px 0}
header{border-top:4px solid var(--accent);padding-top:24px}h1,h2,p,figure{margin:0}
h1,h2{letter-spacing:-.02em;text-wrap:balance;line-height:1.4}h1{font-size:clamp(30px,4vw,36px)}h2{font-size:clamp(18px,3vw,22px)}
header p,footer,figcaption{font-size:14px;color:#56677e}p,figcaption{margin-top:10px}
ul{list-style:none;margin:20px 0 0;padding:0}li:first-child{font-weight:600;background:linear-gradient(105deg,#eaf7f4,transparent);border-radius:6px;padding-block:8px}
li{display:flex;gap:12px;padding-inline:14px}li+li{margin-top:9px}li:before{content:"";flex:none;margin-top:.77em;width:6px;height:6px;border-radius:50%;background:var(--accent)}
section{padding:32px 0;border-bottom:1px solid var(--rule)}section:first-of-type{padding-top:40px}
.highlights{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:12px;margin-top:20px}
.highlights>div{border-top:2px solid #90c7bc;padding:12px;background:#f3faf8;font-size:14px;line-height:1.65}
.highlights strong{color:var(--accent);font-size:1.4em;font-variant-numeric:tabular-nums}
figcaption strong{display:block;font-size:16px;color:#192840;line-height:1.5;margin-bottom:3px}.comparison>figure{margin:0}
section p{max-width:82ch}figure{margin-top:18px}figcaption{margin:0 0 12px}
.comparison{display:grid;gap:16px 24px;margin-block:16px}.comparison>*{min-width:0}.comparison .plot{height:290px}
.comparison .measure{font-size:14px;color:#456079;font-weight:600;margin:0 0 8px;line-height:1.5}
.plot[data-chart=pie]{width:100%;height:auto;aspect-ratio:1.5;max-height:410px}
@media(min-width:850px){.comparison.pair{grid-template-columns:repeat(2,minmax(0,1fr))}}
.plot{height:clamp(285px,46vw,410px);margin-bottom:8px}.scroll{overflow:auto;max-height:32rem;margin:10px 0}
table{font-size:14px;border-spacing:0;width:100%;font-variant-numeric:tabular-nums}th,td{padding:9px 14px;white-space:nowrap;text-align:right;border-bottom:1px solid #e9eef4}th{white-space:normal;line-height:1.45;min-width:6em;color:#456079;background:#f2f6fa;position:sticky;top:0}td:first-child,th:first-child{text-align:left;font-weight:600}
mark{color:inherit;background:#d5f3e8;font-weight:650;padding:2px 5px;border-radius:4px}tbody tr:hover{background:#edf8f7}footer{padding:22px 0;overflow-wrap:anywhere}
@media(max-width:600px){main{padding-top:20px}body{font-size:15px}h1{font-size:25px}li{padding-inline:9px}th,td{padding:7px 9px}section{padding:24px 0}}
@media screen and (max-width:600px){th{z-index:1}th:first-child,td:first-child{position:sticky;left:0;min-width:min(7em,32vw);max-width:32vw;white-space:normal;box-shadow:1px 0 #e9eef4}th:first-child{z-index:2}td:first-child{background:#fff}tr:hover td:first-child{background:#edf8f7}}
@media print{main{width:100%;padding:0}.scroll{max-height:none;overflow:visible}.plot,.comparison>*,.fields,table{break-inside:avoid}}
`;

/* global document, window */
// Each plot owns its fallback. If the CDN or a chart fails, the data remains visible.
export function mount(configs, doc = document, lib = window.GPTVis) {
  return Promise.all(
    configs.map(async (config, i) => {
      const box = doc.getElementById('chart-' + i);
      try {
        box.hidden = false;
        box.dataset.chart = config.type;
        const vis = new lib.GPTVis({ container: '#' + box.id });
        await vis.render(config);
        const surface = box.querySelector('canvas,svg');
        if (!surface || !surface.clientWidth || !surface.clientHeight) throw new Error('Chart did not mount');
        box.dataset.rendered = 'true';
        box.nextElementSibling.hidden = true;
      } catch {
        box.replaceChildren();
        box.hidden = true;
        box.nextElementSibling.hidden = false;
        box.dataset.rendered = 'false';
      }
    })
  );
}

function checkSections(sections) {
  check(Array.isArray(sections) && sections.length, 'Supply a nonempty sections array.');
  for (const [i, section] of sections.entries()) {
    const path = 'sections[' + i + ']';
    check(
      object(section) &&
        Object.keys(section).every((key) => key === 'blocks' || key === 'heading') &&
        (section.heading === undefined || label(section.heading)) &&
        Array.isArray(section.blocks) &&
        section.blocks.length,
      path + ' requires nonempty blocks and accepts only an optional heading alongside them.'
    );
    for (const [j, block] of section.blocks.entries()) {
      const at = path + '.blocks[' + j + ']';
      const keys = object(block) ? Object.keys(block) : [];
      check(
        keys.length === 1 && ['claim', 'text', 'visual', 'pair'].includes(keys[0]),
        'Expected one claim, text, visual or pair at ' + at
      );
      if ('claim' in block) check(label(block.claim), 'Expected a claim ID at ' + at);
      if ('text' in block) {
        const sentences = Array.isArray(block.text) ? block.text : [block.text];
        check(sentences.length && sentences.every(label), 'Empty paragraph or invalid text at ' + at);
      }
      if ('visual' in block) check(object(block.visual), 'Expected a visual at ' + at);
      if ('pair' in block)
        check(
          Array.isArray(block.pair) && block.pair.length === 2 && block.pair.every(object),
          'Supply two visuals for a pair at ' + at
        );
    }
  }
}

export async function renderResolvedReport(
  spec,
  { claims, claimRows, emphasis, project, audited },
  { runtime, review = [], validate = (chart) => runAVA(['viz', '--spec', '-'], JSON.stringify(chart)), onPreflight }
) {
  // Identify the installed guide before rendering. Only the runner can verify
  // that the complete text was also present in the model's initial message.
  const guide = await readFile(new URL('../../references/reports.md', import.meta.url));
  check(guide.toString('utf8').trim(), 'Empty AVA report guide: references/reports.md');
  const reportGuideSha256 = createHash('sha256').update(guide).digest('hex');
  const used = new Set(),
    charts = [],
    palettes = new Map();
  const claim = (id) => {
    check(Object.hasOwn(claims, id), 'Unknown claim: ' + id);
    used.add(id);
    return escape(claims[id]);
  };
  const prose = (s, role) => {
    check(label(s), 'Missing ' + role);
    if (s.startsWith('@')) return claim(s.slice(1));
    review.push({ role, text: s });
    return escape(s);
  };
  checkSections(spec.sections);
  check(label(spec.sourceNote), 'Supply sourceNote.');
  const wrap = (tag, text) => (text ? '<' + tag + '>' + text + '</' + tag + '>' : '');
  // Keep verified sentences intact and send surrounding prose for review.
  const paragraph = (text, at) => {
    if (!Array.isArray(text)) return prose(text, at + '.text');
    check(text.length, 'Empty paragraph at ' + at);
    return text.map((sentence, index) => prose(sentence, at + '.text[' + index + ']')).join('');
  };
  const title = prose(spec.title, 'title');
  const subtitle = spec.subtitle ? prose(spec.subtitle, 'subtitle') : '';
  const highlights = spec.highlights ?? [];
  check(Array.isArray(highlights) && new Set(highlights).size === highlights.length, 'Supply distinct highlight IDs.');
  const indicators = highlights
    .map((id) => {
      const parts = emphasis?.get(id);
      check(parts && claims[id].startsWith(parts.prefix + parts.shown), 'Highlights require verified value facts.');
      used.add(id);
      const { prefix, shown } = parts;
      return (
        '<div>' +
        escape(prefix) +
        '<strong>' +
        escape(shown) +
        '</strong>' +
        escape(claims[id].slice(prefix.length + shown.length)) +
        '</div>'
      );
    })
    .join('');
  const items = spec.summary ?? [];
  check(Array.isArray(items), 'Expected a list of summary items.');
  const summary = items
    .map((item, i) => {
      if (label(item)) return wrap('li', claim(item));
      check(item && Object.hasOwn(item, 'text') && Object.keys(item).length === 1, 'Use a claim ID or summary text.');
      return wrap('li', paragraph(item.text, 'summary[' + i + ']'));
    })
    .join('');
  const body = [
    '<header><h1>' + title + '</h1>',
    wrap('p', subtitle),
    indicators && '<div class="highlights">' + indicators + '</div>',
    wrap('ul', summary),
    '</header>',
  ];
  // Presentation metadata stays outside the projection, so paired panels
  // retain their own evidence, annotations and method-specific comparisons.
  const figure = async (input, at) => {
    const { title: figureTitle, colorScope, ...v } = input ?? {};
    check(v && (label(v.source) || label(v.queryId)), 'Missing visual source at ' + at);
    let projected = await project(v);
    const version = spec.sources?.[v.source]?.snapshotLabel;
    const references = new Set([v.caption, figureTitle].filter((t) => typeof t === 'string' && t.startsWith('@')));
    const bound = references.size > 0;
    for (const reference of references) {
      const claimId = reference.slice(1);
      const ref = spec.claims[claimId];
      const id = (b) => b.queryId ?? spec.sources?.[b.source]?.queryId;
      check(
        ref && id(ref) === id(v) && ref.view === v.view && (!ref.view || ref.source === v.source),
        'Caption requires the same query and view as its visual.'
      );
      const index = claimRows?.get(claimId);
      if (v.mark !== undefined) {
        check(ref.fact.op !== 'share', 'A share needs both counts. Put the share in the accompanying text.');
        check(
          ref.source === v.source && Number.isInteger(index),
          'Bind the caption and mark to a single observation from the same source, or put a broader claim in the text.'
        );
        const anchor = { row: projected.data[index], field: ref.fact.field };
        check(
          !projected.anchor || (projected.anchor.row === anchor.row && projected.anchor.field === anchor.field),
          'Use one point fact for a marked figure. Put other claims in the accompanying text.'
        );
        projected = { ...projected, anchor };
      }
      if (v.select) {
        check(
          Number.isInteger(index) && cell(projected.data[index], v.select.by) === v.select.key,
          'Caption and visual select different members. Bind a single member or describe the full comparison separately.'
        );
      }
    }
    const type = v.type ?? projected.visual.type;
    const key =
      colorScope ??
      (['pie', 'treemap'].includes(type) ? v.x ?? projected.visual.x : v.group ?? projected.visual.group) ??
      '';
    check(colorScope === undefined || label(colorScope), 'Expected a nonempty color scope.');
    if (!palettes.has(key)) palettes.set(key, { groups: new Map(), measures: new Map() });
    const after = [];
    const display = await visualSet(v, projected, charts, palettes.get(key), validate, review, after);
    const heading = figureTitle === undefined ? '' : prose(figureTitle, at + '.title');
    const description = prose(v.caption, at + '.caption');
    const prefix = version && !bound ? '[' + escape(version) + '] ' : '';
    const caption = wrap('strong', heading) + prefix + description;
    return '<figure>' + wrap('figcaption', caption) + display + after.join('') + '</figure>';
  };
  for (const [i, section] of spec.sections.entries()) {
    const path = 'sections[' + i + ']';
    const heading = section.heading === undefined ? '' : prose(section.heading, path + '.heading');
    const parts = [];
    for (const [j, block] of section.blocks.entries()) {
      const at = path + '.blocks[' + j + ']';
      if ('claim' in block) parts.push(wrap('p', claim(block.claim)));
      else if ('text' in block) parts.push(wrap('p', paragraph(block.text, at)));
      else if ('pair' in block) {
        const left = await figure(block.pair[0], at + '.pair[0]');
        const right = await figure(block.pair[1], at + '.pair[1]');
        parts.push('<div class="comparison pair">' + left + right + '</div>');
      } else parts.push(await figure(block.visual, at + '.visual'));
    }
    body.push(wrap('section', wrap('h2', heading) + parts.join('')));
  }
  const sourceNote = prose(spec.sourceNote, 'sourceNote');
  check(used.size === Object.keys(claims).length, 'Remove unused claims or show them in the report.');
  const scopes = [...audited.entries()].map(([source, { by, count, unit }]) => {
    const name = spec.sources?.[source]?.labels?.[by] ?? by;
    return unit === 'series' ? `${count} series` : `${count} ${unit} verified by ${escape(name)}`;
  });
  const coverage = scopes.length ? 'Comparison scope · ' + scopes.join(' · ') : '';
  body.push(wrap('footer', sourceNote + wrap('p', coverage)));
  const content = body.join('');
  const fieldStyle = content.includes('<div class="fields">')
    ? '.fields{margin:10px 0}.fields th,.fields td{position:static;white-space:normal;max-width:none;box-shadow:none}.fields td:first-child{width:65%;font-weight:400}.fields td:last-child{font-weight:600}'
    : '';
  const html =
    '<!doctype html><html lang="' +
    escape(spec.lang ?? 'en') +
    '"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    title +
    '</title><style>' +
    css +
    fieldStyle +
    '</style></head><body><main>' +
    content +
    '</main>';
  const preflight = verifyHTML(html + '</body></html>', claims);
  onPreflight?.({ ...preflight, reportGuideSha256 });
  if (!charts.length) return html + '</body></html>';
  const lib = runtime
    ? '<script>' + runtime.replace(/<\/script/gi, '<\\/script') + '</script>'
    : '<script src="https://cdn.jsdmirror.com/npm/@antv/gpt-vis@1.6.2/dist/umd/index.min.js" integrity="sha256-C2AbuEB9xBLVt8LZiOs3AoagqYTPBw4GAUpMaZ4134w=" crossorigin="anonymous"></script>';
  const encoded = JSON.stringify(charts).replaceAll('<', '\\u003c');
  return html + lib + '<script>(' + mount.toString() + ')(' + encoded + ')</script></body></html>';
}

export async function renderReport(spec, evidence, options = {}) {
  return renderResolvedReport(spec, await resolveEvidence(evidence, spec.claims, spec.sources), options);
}

// Compare two small report specs without replaying any external query.
async function revision(previous, next, evidence, claims) {
  check(
    object(previous?.sources) && object(previous?.claims) && object(next.sources),
    'Use full report specs for revisions.'
  );
  if (previous.sections !== undefined) checkSections(previous.sections);
  const before = previous.sources,
    after = next.sources;
  const keys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const ids = (spec) => {
    const bindings = [...Object.values(spec.sources), ...Object.values(spec.claims)];
    for (const { blocks } of spec.sections ?? []) {
      for (const block of blocks) {
        if (block.visual) bindings.push(block.visual);
        if (block.pair) bindings.push(...block.pair);
      }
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
    if (!equal(previous.sections?.[i], section) || affected(section)) changedSections.push(i + 1);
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

export async function checkReport({ evidence, spec, html, custom, runtime, previous }) {
  check(label(spec) && label(evidence), 'Supply --spec and --evidence.');
  if (custom !== undefined)
    check(
      label(custom) && html === undefined && runtime === undefined,
      'Use --custom alone instead of --html/--runtime.'
    );
  if (html !== undefined) check(label(html), 'Supply an HTML file.');
  if (runtime !== undefined) check(html && label(runtime), 'Use --runtime with --html.');
  if (previous !== undefined) check(label(previous), 'Supply a previous spec.');
  const config = await readSpec(spec);
  check(object(config?.claims) && object(config.sources), 'Expected a spec with sources and claims.');
  if (!html && config.sections !== undefined) checkSections(config.sections);
  const resolved = await resolveEvidence(evidence, config.claims, config.sources);
  const { claims, review } = resolved;
  const audit = {
    status: 'needs-review',
    coverage: 'facts-only',
    checks: { records: 'matched', factCalculations: 'passed', artifact: 'not-checked' },
    review,
    excluded: ['input SQL semantics', 'business definitions', 'unstructured interpretation', 'browser rendering'],
  };
  if (html || custom) {
    const content = await readFile(html ?? custom, 'utf8');
    audit.preflight = verifyHTML(content, claims);
    if (custom) {
      audit.coverage = 'facts-and-quoted-text';
      audit.checks.artifact = 'quoted-text-only';
      audit.excluded.push('custom markup and chart data');
    } else {
      // Rebuild from trusted evidence, including table cells and chart data.
      const expected = await renderResolvedReport(config, resolved, {
        runtime: runtime ? await readFile(runtime, 'utf8') : undefined,
        review,
      });
      check(content === expected, 'Report differs from evidence. Rebuild with the same CLI and trusted runtime.');
      audit.coverage = 'facts-and-rendered-artifact';
      audit.checks.artifact = 'matched';
    }
  }
  if (previous) audit.revision = await revision(await readSpec(previous), config, evidence, claims);
  // A visual may refer to an additional query or population.
  return {
    ...audit,
    claims,
    claimCount: Object.keys(claims).length,
    scopes: Object.fromEntries(resolved.audited),
    queryCount: resolved.queryCount,
  };
}

const usage = `Usage: node report/report.mjs report.json evidence report.html [trusted-gpt-vis.umd.js]
       node report/report.mjs check --evidence directory --spec report.json [--previous old-spec.json] [--html report.html [--runtime trusted-gpt-vis.umd.js] | --custom report.html]`;

async function main(args) {
  if (args[0] === 'check') {
    const { values } = parseArgs({
      args: args.slice(1),
      options: Object.fromEntries(
        ['evidence', 'spec', 'previous', 'html', 'custom', 'runtime'].map((k) => [k, { type: 'string' }])
      ),
    });
    return checkReport(values);
  }
  const [spec, evidence, out, runtime, ...rest] = args;
  check(spec && evidence && out && !rest.length, usage);
  let preflight;
  const html = await renderReport(await readSpec(spec), evidence, {
    runtime: runtime ? await readFile(runtime, 'utf8') : undefined,
    onPreflight: (result) => {
      preflight = result;
    },
  });
  await writeNew(out, html);
  return { output: resolve(out), bytes: Buffer.byteLength(html), preflight };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (['--help', '-h'].includes(process.argv[2])) process.stdout.write(usage + '\n');
    else process.stdout.write(JSON.stringify(await main(process.argv.slice(2))) + '\n');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
