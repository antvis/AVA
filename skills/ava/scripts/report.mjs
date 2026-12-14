#!/usr/bin/env node
// Bind text and chart fields to checked results. Ship only the requested projections.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireValue as check } from './analyze.mjs';
import { sharedValue } from './facts.mjs';
import { resolveEvidence, runAVA, verifyHTML, writeNew } from './evidence.mjs';

const escape = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const label = (v) => typeof v === 'string' && v.trim();
// ColorBrewer Set2. Allocate once per report, then follow each chart's series order.
const colors = ['#66C2A5', '#FC8D62', '#8DA0CB', '#E78AC3', '#A6D854', '#FFD92F', '#E5C494', '#B3B3B3'];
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
  const number = value.toLocaleString('en-US', { maximumFractionDigits: decimals });
  return value !== 0 && (number === '0' || number === '-0') ? String(value) : number;
}

function table(headings, records, decimals = 2, highlight) {
  check(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10, 'Invalid precision.');
  const format = (value) =>
    value === null
      ? '—'
      : typeof value === 'boolean'
      ? value
        ? '是'
        : '否'
      : typeof value === 'number'
      ? numeric(value, decimals)
      : escape(value);
  return (
    '<div class="scroll" tabindex="0"><table><thead><tr>' +
    headings.map((h) => '<th scope="col">' + escape(h) + '</th>').join('') +
    '</tr></thead><tbody>' +
    records
      .map(
        (r, i) =>
          '<tr>' +
          r
            .map((v, j) => {
              const text = format(v);
              return '<td>' + (highlight?.(i, j) ? '<mark>' + text + '</mark>' : text) + '</td>';
            })
            .join('') +
          '</tr>'
      )
      .join('') +
    '</tbody></table></div>'
  );
}

function matrix(data, { xTitle, unit, decimals }, point) {
  const series = [...new Set(data.map((r) => r.group))];
  const grid = new Map();
  for (const { category, value, group } of data) {
    if (!grid.has(category)) grid.set(category, new Map());
    grid.get(category).set(group, value);
  }
  const categories = [...grid.keys()];
  return table(
    [xTitle + ' · ' + unit, ...series],
    [...grid].map(([name, values]) => [name, ...series.map((g) => values.get(g) ?? null)]),
    decimals,
    point && ((i, j) => categories[i] === point.category && series[j - 1] === point.group)
  );
}

const unitOf = (title) =>
  title
    .match(/[（(]([^()（）]+)[）)]$/)?.[1]
    ?.trim()
    .replace('％', '%');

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
  check(
    !unit || title === unit || title.endsWith('（' + unit + '）') || title.endsWith('(' + unit + ')'),
    'Unit conflicts with ' + expected
  );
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
  const sum = items.reduce((s, p) => s + p.value, 0);
  const scale = items.reduce((n, p) => n + Math.abs(p.value), 0);
  check(
    Number.isFinite(sum) &&
      Number.isFinite(scale) &&
      Math.abs(sum - final) <= 1e-10 * Math.max(1, scale, Math.abs(final)),
    'Waterfall does not reconcile with the observed end.'
  );
  items.push({ category: name(end), isTotal: true });
  check(new Set(items.map((r) => r.category)).size === items.length, 'Duplicate waterfall category.');
  return { data: items, final };
}

async function visual(request, projection, charts, palette, validate, review) {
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
  check(
    Array.isArray(rows) && rows.length && rows.every((r) => Object.keys(r).some((k) => k.startsWith('ok_'))),
    'A visual requires checked rows with ok_*.'
  );
  const fields = Object.keys(rows[0]).filter((k) => !k.startsWith('ok_'));
  const name = (k, title) => {
    cell(rows[0], k);
    return heading(k, title, fields, labels, review);
  };
  if (spec.select) {
    const { by, key } = spec.select;
    rows = rows.filter((r) => cell(r, by) === key);
    check(rows.length === 1, 'Select exactly one row for this visual.');
    review.push({ selection: spec.select });
  }
  const { type, x, y, columns, decimals } = spec;
  if (spec.fallbackColumns && rows.some((r) => cell(r, x) === null || cell(r, y) === null)) {
    check(!spec.mark, 'Cannot anchor a mark on an incomplete projection.');
    const keys = spec.fallbackColumns;
    review.push({ source: spec.source, type, display: 'table', reason: '坐标缺失，核实各区间样本量' });
    return table(
      keys.map((k) => name(k)),
      rows.map((r) => keys.map((k) => cell(r, k))),
      decimals
    );
  }
  if (spec.mark !== undefined)
    check(['line', 'area', 'bar', 'column', 'scatter'].includes(type), 'This chart cannot anchor a mark.');
  if (spec.stack !== undefined)
    check(
      ['column', 'bar', 'area'].includes(type) && spec.group && ['amount', 'percent'].includes(spec.stack),
      'Use stack: amount or percent with a grouping field.'
    );
  if (type === 'table' || (type === 'waterfall' && columns && rows.length > 1)) {
    const keys = Array.isArray(columns) ? columns : Object.keys(columns ?? {});
    const headers = keys.map((k) => name(k, Array.isArray(columns) ? undefined : columns[k]));
    check(keys.length && new Set(headers).size === keys.length, 'Supply distinct table columns.');
    return table(
      headers,
      rows.map((r) => keys.map((k) => cell(r, k))),
      decimals
    );
  }
  if (type === 'waterfall') {
    if (!defaults.unit) {
      const units = [spec.start, spec.end].map((k) => unitOf(name(k)));
      const steps = spec.steps?.map((k) => k.replace(/^-/, '')) ?? [spec.y];
      for (const k of steps) {
        const u = unitOf(name(k));
        if (u && units[0])
          check(
            units[0] === '%' ? ['百分点', '个百分点'].includes(u) : u === units[0],
            'Waterfall contribution unit conflicts with endpoints.'
          );
      }
      check(units[0] === units[1], 'Waterfall endpoints use different units.');
      if (units[0]) {
        check(!spec.unit || spec.unit === units[0], 'Waterfall unit conflicts with endpoints.');
        spec.unit = units[0];
      } else review.push({ fields: [spec.start, spec.end], unit: spec.unit, reason: '复核瀑布图贡献与端点的单位。' });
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
    const unit = spec.unit || '变化量';
    const fallback = table(
      ['项目', unit],
      data.map((d) => [d.category, d.isTotal ? final : d.value]),
      decimals
    );
    return plot(
      { type, data: axisData, theme: 'light', axisYTitle: unit, style: { palette: colors } },
      unit,
      fallback,
      charts,
      validate
    );
  }
  if (spec.series) {
    check(
      type === 'line' && !spec.group && Array.isArray(spec.series) && spec.series.length,
      'Use separate columns for a multi-line chart.'
    );
    check(
      x !== y &&
        spec.series.includes(y) &&
        !spec.series.includes(x) &&
        new Set(spec.series).size === spec.series.length,
      'Keep the time dimension and distinct measures separate.'
    );
    const groups = spec.series.map((k) => name(k));
    const units = new Set(groups.map(unitOf));
    check(units.size === 1, 'All line series must use the same unit.');
    const unit = unitOf(groups[0]);
    if (unit) {
      check(spec.unit === undefined || spec.unit === unit, 'Series unit conflicts with labels.');
      spec.unit = unit;
    } else review.push({ fields: spec.series, unit: spec.unit, reason: '核实多条曲线的共同单位。' });
    rows = rows.flatMap((r) => spec.series.map((k, i) => ({ [x]: cell(r, x), [y]: cell(r, k), _series: groups[i] })));
    spec.group = '_series';
    spec.unit = spec.unit ?? '指标值';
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
      [xTitle, unit],
      data.map((d) => [d.category, d.value]),
      decimals
    );
    return plot(
      { type, data, theme: 'light', style: { palette: colors } },
      xTitle + ' / ' + unit,
      fallback,
      charts,
      validate
    );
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
  // Resolve against the original typed keys, even when a dense chart will become a table.
  let point;
  if (spec.mark !== undefined) {
    const mark = spec.mark;
    check(
      mark && typeof mark === 'object' && Object.keys(mark).every((k) => k === 'x' || (group && k === 'group')),
      'Specify only the x and, for a grouped chart, group of a mark.'
    );
    const points = data.filter((r, i) => rows[i][x] === mark.x && (!group || rows[i][group] === mark.group));
    check(points.length === 1, 'A mark must select exactly one observation.');
    point = points[0];
    check((scatter ? point.y : point.value) !== null, 'Cannot mark a missing value.');
  }
  const keys = [spec.name, x, group, y].filter(Boolean);
  const fallback = table(
    keys.map((k) => (k === x ? xTitle : k === y ? unit : k === '_series' ? '系列' : name(k))),
    rows.map((r) => keys.map((k) => cell(r, k))),
    decimals,
    point && ((i, j) => data[i] === point && j === keys.length - 1)
  );
  const bars = type === 'bar' || type === 'column';
  // A dense grouped column chart paints labels on top of one another at phone widths.
  if (spec.stack) {
    const totals = new Map();
    for (const item of data) {
      const key = item.category ?? item.time;
      check(item.value !== null && (spec.stack !== 'percent' || item.value >= 0), 'Invalid stack value.');
      totals.set(key, (totals.get(key) ?? 0) + item.value);
    }
    check(totals.size * series.size === data.length, 'Incomplete stack. Check missing group values.');
    if (spec.stack === 'percent') {
      check(unit === '%' || unitOf(unit) === '%', 'Label the stacked measure as a percentage.');
      check(
        [...totals.values()].every((v) => Math.abs(v - 100) <= 1e-8),
        'Percentage stacks must sum to 100 per category.'
      );
    }
  }
  const asTable = (reason, output = fallback) => {
    review.push({ source: spec.source, type, display: 'table', reason });
    return output;
  };
  if (bars && group && (data.length > 18 || series.size > 6))
    return asTable('分组过密', matrix(data, { xTitle, unit, decimals }, point));
  if (missing || (bars && data.length > 24) || series.size > colors.length)
    return asTable(missing ? '有缺测值，避免错误连线' : '类别或系列过多');
  if (line && group) {
    const ticks = new Set(data.map((r) => r.time));
    if (data.length !== series.size * ticks.size) return asTable('时间网格不完整');
  }
  // Do not recycle a color for a different group when a later panel has a new mix.
  if (new Set([...palette.keys(), ...series]).size > colors.length) return asTable('不足以保持跨图同色');
  const style = {
    palette: group
      ? [...series].map((g) => {
          if (!palette.has(g)) palette.set(g, colors[palette.size]);
          return palette.get(g);
        })
      : [colors[0]],
  };
  if (bars) style.startAtZero = true;
  const config = {
    type,
    theme: 'light',
    data,
    style,
    axisXTitle: type === 'bar' ? unit : xTitle,
    axisYTitle: type === 'bar' ? xTitle : unit,
  };
  if (spec.stack) config.stack = true;
  else if (bars && group) config.group = true;
  if (point) {
    const anchor =
      group && !scatter ? { [line ? 'time' : 'category']: String(spec.mark.x), group: point.group } : point;
    const label = [point.group, spec.mark.x, numeric(scatter ? point.y : point.value, decimals)]
      .filter((v) => v !== undefined)
      .join(' · ');
    config.annotations = [{ type: 'text', data: anchor, label }];
  }
  return plot(config, xTitle + ' / ' + unit, fallback, charts, validate);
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
    '<div class="plot" role="img" aria-label="' +
    escape(description) +
    '" id="' +
    id +
    '"></div>' +
    '<details open><summary>查看图表数据</summary>' +
    fallback +
    '</details>'
  );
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
section p{max-width:82ch}figure{margin-top:18px}figcaption{margin:0 0 12px}summary{color:var(--accent);font-size:14px;cursor:pointer}
.plot{height:clamp(285px,46vw,410px);margin-bottom:8px}.scroll{overflow:auto;max-height:32rem;margin:10px 0}
table{font-size:14px;border-spacing:0;width:100%;font-variant-numeric:tabular-nums}th,td{padding:9px 14px;white-space:nowrap;text-align:right;border-bottom:1px solid #e9eef4}th{color:#456079;background:#f2f6fa;position:sticky;top:0}td:first-child,th:first-child{text-align:left;font-weight:600}
mark{color:inherit;background:#d5f3e8;font-weight:650;padding:2px 5px;border-radius:4px}tbody tr:hover{background:#edf8f7}footer{padding:22px 0;overflow-wrap:anywhere}
@media(max-width:600px){main{padding-top:20px}body{font-size:15px}h1{font-size:25px}li{padding-inline:9px}th,td{padding:7px 9px}section{padding:24px 0}}
@media print{main{width:100%;padding:0}.scroll{max-height:none;overflow:visible}figure{break-inside:avoid}summary{display:none}}
`;

// Each plot owns its fallback. If the CDN or a chart fails, the data remains visible.
export function mount(configs, doc = document, lib = window.GPTVis) {
  return Promise.all(
    configs.map(async (config, i) => {
      const box = doc.getElementById('chart-' + i);
      try {
        const vis = new lib.GPTVis({ container: '#' + box.id });
        await vis.render(config);
        if (!box.querySelector('canvas,svg')) throw new Error('Chart did not mount');
        box.dataset.rendered = 'true';
        box.nextElementSibling.open = false;
      } catch {
        box.replaceChildren();
        box.hidden = true;
        box.nextElementSibling.open = true;
        box.dataset.rendered = 'false';
      }
    })
  );
}

export async function renderReport(spec, evidence, { runtime, validate } = {}) {
  return renderResolvedReport(spec, await resolveEvidence(evidence, spec.claims, spec.sources), { runtime, validate });
}

export async function renderResolvedReport(
  spec,
  { claims, project, audited },
  { runtime, review = [], validate = (chart) => runAVA(['viz', '--spec', '-'], JSON.stringify(chart)) }
) {
  const used = new Set(),
    charts = [],
    palette = new Map();
  const shown = new Set();
  const claim = (id) => {
    check(Object.hasOwn(claims, id), 'Unknown claim: ' + id);
    used.add(id);
    // The same text can be meaningful for different source populations.
    const { source, queryId, view } = spec.claims[id];
    const key = JSON.stringify([source ?? queryId, view, claims[id]]);
    if (shown.has(key)) return '';
    shown.add(key);
    return escape(claims[id]);
  };
  const structured = Object.values(spec.claims).every((b) => b.fact);
  check(structured || Object.values(spec.claims).every((b) => !b.fact), 'Do not mix facts and draft sentences.');
  const prose = (s, role) => {
    check(label(s), 'Missing ' + role);
    if (s.startsWith('@')) return claim(s.slice(1));
    review.push({ role, text: s });
    return escape(s);
  };
  check(
    Array.isArray(spec.sections) && spec.sections.length && label(spec.sourceNote),
    'Supply sections and sourceNote.'
  );
  const wrap = (tag, text) => (text ? '<' + tag + '>' + text + '</' + tag + '>' : '');
  const title = prose(spec.title, 'title');
  const subtitle = spec.subtitle ? prose(spec.subtitle, 'subtitle') : '';
  const summary = (spec.summary ?? []).map((id) => wrap('li', claim(id))).join('');
  const body = [
    '<header><h1>' + title + '</h1>',
    structured ? '' : '<p>草稿 · 仅核对引用值，文字判断尚未完整核验。</p>',
    wrap('p', subtitle),
    wrap('ul', summary),
    '</header>',
  ];
  for (const [i, section] of spec.sections.entries()) {
    const path = 'sections[' + i + ']';
    const heading = prose(section.heading, path + '.heading');
    // The original claims/note/visuals shape remains the default reading order.
    check(!section.visual || !section.visuals, 'Use visual or visuals.');
    const visuals = section.visuals ?? (section.visual ? [section.visual] : []);
    check(Array.isArray(visuals), 'Expected an array of visuals.');
    if (section.blocks !== undefined) {
      check(
        Array.isArray(section.blocks) &&
          section.blocks.length &&
          !section.claims &&
          !section.note &&
          !section.visuals &&
          !section.visual,
        'Use blocks or the default section layout.'
      );
    }
    const blocks = section.blocks ?? [
      ...(section.claims ?? []).map((id) => ({ claim: id })),
      ...(section.note ? [{ text: section.note }] : []),
      ...visuals.map((v) => ({ visual: v })),
    ];
    const parts = [];
    for (const [j, block] of blocks.entries()) {
      const at = path + '.blocks[' + j + ']';
      check(block && Object.keys(block).length === 1, 'Expected one claim, text or visual per block.');
      if (block.claim) parts.push(wrap('p', claim(block.claim)));
      else if (block.text) parts.push(wrap('p', prose(block.text, at + '.text')));
      else {
        const v = block.visual;
        check(v && (label(v.source) || label(v.queryId)), 'Missing visual source at ' + at);
        const display = await visual(v, await project(v), charts, palette, validate, review);
        parts.push('<figure>' + wrap('figcaption', prose(v.caption, at + '.visual.caption')) + display + '</figure>');
      }
    }
    const content = parts.join('');
    if (content || (heading && section.heading.startsWith('@')))
      body.push(wrap('section', wrap('h2', heading) + content));
  }
  const sourceNote = prose(spec.sourceNote, 'sourceNote');
  check(used.size === Object.keys(claims).length, 'Remove unused claims or show them in the report.');
  const scopes = [...audited.values()].map(
    ({ by, count, unit }) => (unit === '条序列' ? '' : '按' + escape(by) + '核对 ') + count + ' ' + unit
  );
  const coverage = scopes.length ? '比较范围 · ' + scopes.join('，') : '';
  body.push(wrap('footer', sourceNote + wrap('p', coverage)));
  const html =
    '<!doctype html><html lang="' +
    escape(spec.lang ?? 'zh-CN') +
    '"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    title +
    '</title><style>' +
    css +
    '</style></head><body><main>' +
    body.join('') +
    '</main>';
  verifyHTML(html + '</body></html>', claims);
  if (!charts.length) return html + '</body></html>';
  const lib = runtime
    ? '<script>' + runtime.replace(/<\/script/gi, '<\\/script') + '</script>'
    : '<script src="https://registry.npmmirror.com/@antv/gpt-vis/1.4.1/files/dist/umd/index.min.js"></script>';
  const encoded = JSON.stringify(charts).replaceAll('<', '\\u003c');
  return (
    html +
    '<noscript><style>.plot{display:none}</style></noscript>' +
    lib +
    '<script>(' +
    mount.toString() +
    ')(' +
    encoded +
    ')</script></body></html>'
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [spec, evidence, out, runtime, ...rest] = process.argv.slice(2);
  try {
    check(
      spec && evidence && out && !rest.length,
      'Usage: report.mjs report.json evidence report.html [trusted-gpt-vis.umd.js]'
    );
    const html = await renderReport(JSON.parse(await readFile(spec, 'utf8')), evidence, {
      runtime: runtime ? await readFile(runtime, 'utf8') : undefined,
    });
    await writeNew(out, html);
    console.log(JSON.stringify({ output: resolve(out), bytes: Buffer.byteLength(html) }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
