import { formatNumber } from './discover.mjs';

// ColorBrewer Set3, 8 classes, by Cynthia Brewer and Mark Harrower.
// https://colorbrewer2.org/export/colorbrewer.json
const palette = ['#8dd3c7', '#ffffb3', '#bebada', '#fb8072', '#80b1d3', '#fdb462', '#b3de69', '#fccde5'];
const [primary, , context, negative] = palette;
const ink = '#302725';

// Keep the exact swatch in the fill and reserve a darker hue for fine marks and labels.
function chartInk(color) {
  return (
    '#' +
    [1, 3, 5]
      .map((start) => {
        const channel = parseInt(color.slice(start, start + 2), 16);
        const neutral = parseInt(ink.slice(start, start + 2), 16);
        return Math.round(0.35 * channel + 0.65 * neutral)
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
  );
}

export const modernReportTheme = {
  id: 'ava-modern-minimalism',
  label: 'Editorial cream · Set3',
  baseTheme: 'paper',
  tokens: {
    colorDefault: primary,
    colorBackground: '#fdf9f2',
    colorSurface: '#fdf9f2',
    colorText: ink,
    colorTextSecondary: '#665b55',
    colorStroke: '#e5dacf',
    colorPositive: primary,
    colorNegative: negative,
    colorNeutral: '#8b7b72',
    category10: palette,
    fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
  },
};

function smallBreakdown(f) {
  return (
    ['contribution', 'rate-mix'].includes(f.kind) &&
    f.figure.points.length <= palette.length &&
    f.figure.points.every((p) => p.value >= 0)
  );
}
// Preserve shared series names, including after a ranking changes. Unrelated
// comparisons can reuse the same small palette instead of accumulating colors.
export function figureColors(findings) {
  const map = new Map();
  const groups = findings.map(
    (f) => f.figure.series?.map((s) => s.name) ?? (smallBreakdown(f) ? f.figure.points.map((p) => p.key) : [])
  );
  for (const name of new Set(groups.flat())) {
    const peers = groups.filter((names) => names.includes(name)).flat();
    const used = new Set(peers.map((peer) => map.get(peer)));
    map.set(name, palette.find((color) => !used.has(color)) ?? palette[map.size % palette.length]);
  }
  return map;
}
function barInk(f, colors) {
  if (smallBreakdown(f)) return (p) => colors.get(p.key) ?? primary;
  if (f.figure.type === 'signed') return (p) => (p.value < 0 ? negative : primary);
  return (p) => (p.key === f.cue ? primary : context);
}

const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
const printed = (value) => formatNumber(value);
const textValue = (v, unit) => printed(v) + (unit || '');
function extent(values) {
  let lo = Infinity,
    hi = -Infinity;
  for (const v of values) {
    if (Number.isFinite(v)) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  if (lo === hi) {
    const padding = Math.max(Math.abs(lo) * 0.05, 1);
    lo -= padding;
    hi += padding;
  }
  return [lo, hi];
}

function visibleBars(f) {
  const points = f.figure.points;
  if (points.length <= 10 || f.kind === 'two-peaks') return points;
  const sorted = [...points].sort((a, b) => a.value - b.value);
  const keep = new Set([sorted[0], sorted.at(-1), points.find((p) => p.key === f.cue)].filter(Boolean));
  for (const point of points) {
    if (keep.size === 10) break;
    keep.add(point);
  }
  return points.filter((p) => keep.has(p));
}

function highlight(f) {
  const suggestions = [textValue(f.value, f.valueUnit), f.cue].filter((s) => s && f.headline.includes(s));
  const term = suggestions.find((s) => s.length > 1);
  if (!term) return escape(f.headline);
  const i = f.headline.indexOf(term);
  return (
    escape(f.headline.slice(0, i)) + '<mark>' + escape(term) + '</mark>' + escape(f.headline.slice(i + term.length))
  );
}

function plot(finding, language, colors) {
  const { type, points, unit } = finding.figure;
  const bars = type === 'bars' || type === 'signed';
  const scatter = type === 'scatter';
  const barColor = barInk(finding, colors);
  if (bars) {
    const visible = visibleBars(finding);
    const categorical = smallBreakdown(finding);
    const [low, high] = extent(points.map((p) => p.value).concat(0));
    const percent = (v) => (100 * (v - low)) / (high - low);
    const base = percent(0);
    return (
      '<ol class="bars">' +
      visible
        .map((p) => {
          const position = percent(p.value);
          const color = barColor(p);
          const edge = chartInk(color);
          const label = categorical
            ? `class="label swatch" style="--bar-color:${color};--bar-edge:${edge}"`
            : 'class="label"';
          const focus = p.key === finding.cue ? ' class="bar-focus"' : '';
          const sign = type === 'signed' && p.value > 0 ? '+' : '';
          return `<li${focus}><span ${label}>${escape(
            p.key
          )}</span><span class="bar-track" aria-hidden="true"><i style="--bar-edge:${edge};background-color:${color};left:${Math.min(
            position,
            base
          )}%;width:${Math.abs(position - base)}%"></i><b style="left:${base}%"></b></span><output>${sign}${escape(
            textValue(p.value, unit)
          )}</output></li>`;
        })
        .join('') +
      '</ol>'
    );
  }
  const width = 720,
    height = 265;
  const left = 94,
    right = type === 'line' ? 580 : 665,
    top = 53,
    bottom = 212;
  const series = finding.figure.series;
  const [lo, hi] = extent(series ? series.flatMap((s) => s.values) : points.map((p) => p.value));
  const y = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const [xmin, xmax] = scatter ? extent(points.map((p) => p.x)) : [0, Math.max(1, points.length - 1)];
  const x = (p, i) => left + (((scatter ? p.x : i) - xmin) / (xmax - xmin)) * (right - left);
  let body = '';
  const coord = (n) => n.toFixed(2);
  const shorten = (s, length = 16) =>
    Array.from(s).length > length
      ? Array.from(s)
          .slice(0, length - 1)
          .join('') + '…'
      : s;

  const ticks = [hi, (lo + hi) / 2, lo];
  const axisLocale = language === 'zh' ? 'zh-CN' : 'en-US';
  let precision = 1;
  let tickFormat = new Intl.NumberFormat(axisLocale, { notation: 'compact', maximumFractionDigits: precision });
  while (precision < 6 && new Set(ticks.map((v) => tickFormat.format(v))).size < ticks.length) {
    tickFormat = new Intl.NumberFormat(axisLocale, { notation: 'compact', maximumFractionDigits: ++precision });
  }
  const axisValue = (v) => (Math.abs(v) >= 10000 ? tickFormat.format(v) : printed(v));
  const annotationFormat = new Intl.NumberFormat(axisLocale, {
    notation: 'compact',
    maximumFractionDigits: Math.max(2, precision),
  });
  const annotationValue = (v) => (Math.abs(v) >= 10000 ? annotationFormat.format(v) : printed(v));
  for (const v of ticks) {
    body += `<path d="M${left} ${coord(y(v))} H${right}" stroke="var(--line, #e5dacf)"/><text x="${
      left - 8
    }" y="${coord(y(v) + 4)}" text-anchor="end">${escape(axisValue(v))}</text>`;
  }
  const start = scatter ? axisValue(xmin) : shorten(points[0].key),
    end = scatter ? axisValue(xmax) : shorten(points.at(-1).key);
  body += `<text x="${left}" y="${bottom + 28}">${escape(start)}</text><text x="${right}" y="${
    bottom + 28
  }" text-anchor="end">${escape(end)}</text>`;
  if (!scatter && points.length > 2 && points.length <= 5) {
    for (let i = 1; i < points.length - 1; i++)
      body += `<text x="${coord(x(points[i], i))}" y="${bottom + 28}" text-anchor="middle">${escape(
        shorten(points[i].key, 10)
      )}</text>`;
  }
  const finite = points.map((p, i) => ({ ...p, i })).filter((p) => Number.isFinite(p.value));
  if (scatter) {
    const edge = chartInk(primary);
    for (const p of finite)
      body += `<circle cx="${coord(x(p, p.i))}" cy="${coord(
        y(p.value)
      )}" r="3.4" fill="${primary}" stroke="${edge}" stroke-width="0.8"><title>${escape(p.key)}</title></circle>`;
  } else {
    const lines = series || [{ values: points.map((p) => p.value) }];
    const event = finite.find((p) => p.key === finding.cue);
    if (event) {
      const at = x(event, event.i);
      const isChange = ['latest-step', 'largest-step', 'crossing'].includes(finding.kind);
      const value = isChange ? Math.abs(finding.value) : event.value;
      const change = isChange ? (finding.value < 0 ? '−' : '+') : '';
      const suffix = isChange && [' 个百分点', ' pp'].includes(finding.valueUnit) ? finding.valueUnit : '';
      const label = `${shorten(event.key)} · ${change}${annotationValue(value)}${
        !isChange && unit === '%' ? '%' : suffix
      }`;
      const alignRight = at > (left + right) / 2;
      body += `<path class="annotation-guide" d="M${coord(at)} 35 V${bottom}"/>
        <text class="plot-annotation event-label" x="${coord(at + (alignRight ? -6 : 6))}" y="28"
          text-anchor="${alignRight ? 'end' : 'start'}">${escape(label)}</text>`;
    }
    for (const [k, line] of lines.entries()) {
      const color = colors.get(line.name) ?? primary,
        edge = chartInk(color),
        dash = k ? ' stroke-dasharray="8 4"' : '';
      let path = '',
        connected = false;
      for (const [i, v] of line.values.entries()) {
        if (!Number.isFinite(v)) {
          connected = false;
          continue;
        }
        path += (connected ? ' L' : ' M') + coord(x(points[i], i)) + ' ' + coord(y(v));
        connected = true;
      }
      body += `<path d="${path}" fill="none" stroke="${edge}" stroke-width="3.8"${dash}/>
      <path class="series-line" d="${path}" fill="none" stroke="${color}" stroke-width="2.4"${dash}/>`;
      for (const [i, v] of line.values.entries()) {
        if (!Number.isFinite(v)) continue;
        if (
          line.values.length <= 36 ||
          points[i].key === finding.cue ||
          line.values[i - 1] == null ||
          line.values[i + 1] == null
        )
          body += `<circle cx="${coord(x(points[i], i))}" cy="${coord(y(v))}" r="${
            points[i].key === finding.cue ? 5.1 : 2.8
          }" fill="${color}" stroke="${edge}" stroke-width="1"><title>${escape(
            [line.name, points[i].key, textValue(v, series ? finding.figure.seriesUnit : unit)]
              .filter(Boolean)
              .join(' · ')
          )}</title></circle>`;
      }
    }
    const valueUnit = (series ? finding.figure.seriesUnit : unit) === '%' ? '%' : '';
    const valueLabel = (value) => escape(annotationValue(value) + valueUnit);
    if (!series && Number.isFinite(points[0].value) && points.length > 1) {
      const startY = y(points[0].value);
      const startLabelY = startY < top + 24 ? startY + 25 : startY - 12;
      body += `<text class="plot-annotation start-value" x="${left + 5}" y="${coord(startLabelY)}"
      style="--label-color:${chartInk(primary)}">${valueLabel(points[0].value)}</text>`;
    }
    const endpoints = lines
      .map((line) => ({ value: line.values.at(-1), color: colors.get(line.name) ?? primary }))
      .filter(({ value }) => Number.isFinite(value))
      .sort((a, b) => b.value - a.value);
    const spacing = 28;
    let next = top;
    for (const [i, { value, color }] of endpoints.entries()) {
      const endpoint = y(value);
      const labelY = Math.max(next, Math.min(endpoint, bottom - (endpoints.length - 1 - i) * spacing));
      next = labelY + spacing;
      const edge = chartInk(color);
      body += `<path class="annotation-leader" d="M${right + 5} ${coord(endpoint)} L${right + 17} ${coord(
        labelY
      )}" stroke="${edge}"/>
          <text class="plot-annotation end-value" x="${right + 23}" y="${coord(labelY + 6)}"
        style="--label-color:${edge}">${valueLabel(value)}</text>`;
    }
  }
  return `<svg class="main-plot" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(
    finding.claim
  )}">${body}</svg>`;
}

function kpiLabel(f, zh) {
  const captions = {
    'largest-step': zh ? '相邻期最大变动' : 'Largest adjacent change',
    'latest-step': zh ? '最近一期变动' : 'Latest period change',
    'group-gap': zh ? '最高与最低之差' : 'High–low gap',
    crossing: zh ? '首次观测领先幅度' : 'First observed lead',
    contribution: zh ? '对总变化的贡献' : 'Contribution to the change',
    streak: zh ? '连续变化期数' : 'Consecutive steps',
    association: zh ? '相关系数' : 'Correlation',
    'temporal-correlation': zh ? '相关系数' : 'Correlation',
    sensitivity: zh ? '对照口径的期间变化' : 'Change under the alternative',
    'rank-correlation-gap': zh ? '秩相关系数' : 'Rank correlation',
    'cross-cell': zh ? '与参考计数之差' : 'Difference from expected count',
  };
  return [f.metric, captions[f.kind], f.cue].filter(Boolean).join(' · ');
}

function axisLabel(f, lang) {
  if (f.kind === 'sensitivity') return lang === 'zh' ? '对照减基准' : 'Alternative minus baseline';
  if (['contribution', 'rate-mix', 'crossing', 'cross-cell'].includes(f.kind))
    return lang === 'zh' ? f.metric + '差额' : f.metric + ' difference';
  if (f.kind === 'two-peaks') return lang === 'zh' ? '组数' : 'Groups';
  return f.metric;
}

export function discoveryPage(template, draft, verified) {
  const { selected, coverage, queries, questions = [] } = verified;
  const colors = figureColors(selected);
  const zh = draft.plan.language === 'zh',
    say = (cn, en) => (zh ? cn : en);
  const title = escape(draft.plan.title);
  const cards = selected
    .slice(0, 3)
    .map(
      (f) =>
        `<div class="kpi"><strong>${escape(printed(f.value))}<span class="unit">${escape(
          f.valueUnit.trim()
        )}</span></strong><small><a href="#${escape(f.id)}">${escape(kpiLabel(f, zh))}</a></small></div>`
    )
    .join('');
  const outstanding = new Set();
  const qualification =
    selected.slice(1).find((f) => f.kind === 'sensitivity') ?? selected.slice(1).find((f) => f.headline !== f.claim);
  const sections = selected
    .map((f, index) => {
      const showQuestion = f.openQuestion && !outstanding.has(f.followUp);
      if (showQuestion) outstanding.add(f.followUp);
      const fig = f.figure,
        scatter = fig.type === 'scatter';
      const cap =
        (fig.type === 'bars' || fig.type === 'signed') && visibleBars(f).length < fig.points.length
          ? say(
              `共 ${fig.points.length} 项，图中展示 10 项，含最高值和最低值。`,
              `Showing 10 of ${fig.points.length} entries, including both extremes.`
            )
          : '';
      const legend = fig.series
        ? '<div class="chart-legend">' +
          fig.series
            .map(
              (s, i) =>
                '<span><i aria-hidden="true" style="--swatch:' +
                colors.get(s.name) +
                ';--swatch-edge:' +
                chartInk(colors.get(s.name)) +
                ';border-style:' +
                (i ? 'dashed' : 'solid') +
                '"></i>' +
                escape(s.name) +
                ' · ' +
                escape(i ? say('虚线', 'dashed') : say('实线', 'solid')) +
                '</span>'
            )
            .join('') +
          '</div>'
        : '';
      const metric = fig.series ? f.metric : axisLabel(f, draft.plan.language);
      const unit = (fig.series ? fig.seriesUnit : fig.unit).trim();
      const note = f.headline !== f.claim ? f.claim : '';
      const caption = `<figcaption><span class="figure-metric">${escape(metric)}</span>${
        unit ? '<span class="figure-unit">' + escape(unit) + '</span>' : ''
      }${
        scatter ? '<span class="figure-unit">' + escape(say('横轴', 'Horizontal axis') + ' · ' + f.cue) + '</span>' : ''
      }</figcaption>`;
      return `<section class="finding" id="${escape(f.id)}">${
        index === 0
          ? ''
          : '<h2>' +
            (f === qualification ? '<mark class="key-mark">' + escape(f.headline) + '</mark>' : escape(f.headline)) +
            '</h2>'
      }<figure class="figure">${caption}${legend}${plot(f, draft.plan.language, colors)}
      ${note ? '<p class="figure-note">' + escape(note) + '</p>' : ''}
      ${cap ? '<p class="figure-note">' + escape(cap) + '</p>' : ''}</figure>
    ${f.notes.map((n) => '<p class="note">' + escape(n) + '</p>').join('')}
    ${
      showQuestion
        ? '<p class="cue"><mark>' +
          escape(say('可继续核实', 'Next comparison')) +
          '</mark> ' +
          escape(f.followUp) +
          '</p>'
        : ''
    }
    </section>`;
    })
    .join('');
  const scopes = coverage
    .map(
      (s, i) =>
        `<li>${escape(draft.plan.inputs[i].metric)} · ${escape(
          draft.plan.inputs[i].scope || queries.find((q) => q.queryId === draft.plan.inputs[i].queryId).source
        )} · ${s.observed} / ${s.expected} ${escape(
          say('个组别与期次组合有有效观测', 'group/period cells measured')
        )}</li>`
    )
    .join('');
  const source = queries
    .map(
      (q) =>
        `<details><summary>${escape(q.source)} · ${q.queryId.slice(0, 12)}</summary><pre>${escape(
          q.sql
        )}</pre></details>`
    )
    .join('');
  const limitations = questions
    .filter(({ limitation }) => limitation)
    .map(({ text, limitation }) => `<li><strong>${escape(text)}</strong> ${escape(limitation)}</li>`)
    .join('');
  const body = `<header><h1>${title}</h1><p id="lead-finding" class="lead">${highlight(
    selected[0]
  )}</p></header><div class="kpis">${cards}</div>${sections}<footer><h2>${escape(
    say('口径与证据', 'Scope and evidence')
  )}</h2>${limitations ? `<ul>${limitations}</ul>` : ''}<ul>${scopes}</ul>${source}</footer>`;
  return template
    .replace('__LANG__', () => draft.plan.language)
    .replace('__TITLE__', () => title)
    .replace('<!-- DISCOVERY_CONTENT -->', () => body);
}
