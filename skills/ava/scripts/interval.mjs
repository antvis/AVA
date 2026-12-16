// Static SVG for intervals. The caption supplies the design and confidence level,
// if applicable. Neither intervals nor adjusted estimates are inferred here.
import { requireValue as check } from './analyze.mjs';
import { measureLabel } from './facts.mjs';

// Percentage x coordinates resize the plot without shrinking the type. In narrow
// panels move labels above each horizontal interval and show fewer x-axis ticks.
export const intervalCSS = `
.interval{container-type:inline-size}.interval svg{display:block;overflow:visible}
.interval .iv-rows{padding:0 174px 0 var(--inset)}.interval .iv-dense{padding:0 10px 0 var(--inset);--r:clamp(.9px,calc(27cqw / var(--n)),3.6px)}
.interval rect{transform-box:fill-box;transform-origin:center;transform:translate(-50%,-50%) rotate(45deg)}
.iv-dense circle{r:var(--r)}.iv-dense rect{width:calc(2 * var(--r));height:calc(2 * var(--r));stroke-width:clamp(.6px,calc(var(--r) / 2),1.5px)}
.iv-dense g line{stroke-width:clamp(.75px,calc(22cqw / var(--n)),1.8px)}
@container(max-width:820px){.iv-minor{display:none}}
@container(max-width:680px){
 .interval .iv-rows{padding:0 10px}.interval text{font-size:12px}
 .iv-id,.iv-value{paint-order:stroke;stroke:#fff;stroke-width:3px}
 .iv-id{text-anchor:start;transform:translate(12px,-16px)}
 .iv-value{text-anchor:end;transform:translate(-12px,-16px)}
}
@container(max-width:355px){.iv-middle,.iv-range{display:none}}
`;

function scale(min, max) {
  if (min === max) return { ticks: [0], ratio: () => 0.5 };
  const raw = (max - min) / 5;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((n) => n * base).find((n) => n >= raw);
  check(Number.isFinite(step) && step > 0, 'Rescale interval values to a readable unit.');
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
  check(ticks.every(Number.isFinite), 'Rescale interval values to a readable unit.');
  return { ticks, ratio: (v) => (v / step - first) / (last - first) };
}

export function intervalChart(spec, rows, { name, cell, escape, numeric }) {
  const { x, y, low, high, adjusted, unit, decimals = 2 } = spec;
  const allowed = 'type source queryId view caption x y low high adjusted unit decimals'.split(' ');
  check(spec.type === 'interval' && Object.keys(spec).every((k) => allowed.includes(k)), 'Invalid interval option.');
  check(Array.isArray(rows) && rows.length, 'An interval chart requires observations.');
  check(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10, 'Invalid precision.');
  const measures = [y, low, high, ...(adjusted === undefined ? [] : [adjusted])];
  const fields = [x, ...measures];
  check(
    fields.every((k) => typeof k === 'string' && k.trim() && !k.startsWith('ok_')) &&
      new Set(fields).size === fields.length,
    'Bind distinct interval fields.'
  );
  const labels = measures.map((k) => measureLabel(name(k)));
  if (unit !== undefined) {
    check(typeof unit === 'string' && unit.trim(), 'Empty interval unit.');
    name(y, unit);
  }
  const common = unit ?? labels[0].unit;
  check(
    labels.every((l) => (l.unit ?? unit) === common),
    'Interval endpoints and estimates must use the same unit.'
  );

  const ids = new Set();
  let min = 0,
    max = 0;
  const data = rows.map((row) => {
    const key = cell(row, x);
    check((typeof key === 'string' && key.trim()) || Number.isSafeInteger(key), 'Missing or unsafe interval label.');
    const id = String(key).trim();
    check(!ids.has(id), 'Duplicate interval label.');
    ids.add(id);
    const values = measures.map((k) => cell(row, k));
    const [estimate, a, b, extra = estimate] = values;
    check(values.every(Number.isFinite) && a <= estimate && estimate <= b, 'Invalid estimate or interval endpoints.');
    min = Math.min(min, a, extra);
    max = Math.max(max, b, extra);
    const formatted = values.map((v) => numeric(v, decimals));
    // Narrow intervals must not collapse into a single displayed value.
    const shown = new Set(formatted).size === new Set(values).size ? formatted : values.map(String);
    return { id, values, shown };
  });

  const { ticks, ratio } = scale(min, max);
  const dense = data.length > 12;
  const bottom = dense ? 256 : 8 + data.length * 36;
  const percent = (v) => +(v * 100).toFixed(4) + '%';
  const position = (v) => (dense ? +(bottom - ratio(v) * (bottom - 16)).toFixed(2) : percent(ratio(v)));
  const span = ([x1, y1], [x2, y2], color, weight) =>
    `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${weight}"/>`;
  const text = (cx, cy, value, anchor = 'middle', attr = '') =>
    `<text x="${cx}" y="${cy}" text-anchor="${anchor}"${attr}>${escape(value)}</text>`;
  const widthOf = (s) => Array.from(s).reduce((n, c) => n + (c.codePointAt(0) > 255 ? 13 : 8), 0);
  const shorten = (s) => {
    if (widthOf(s) <= (dense ? 100 : 146)) return s;
    const chars = Array.from(s);
    const keep = dense ? 3 : 5;
    return chars.slice(0, keep).join('') + '…' + chars.slice(-keep).join('');
  };
  const tickLabels = ticks.map((t) => (String(t).length > 9 ? t.toExponential(2) : String(t)));
  const inset = 18 + Math.max(...(dense ? tickLabels : data.map((d) => shorten(d.id))).map(widthOf));
  const axis = ticks.map((tick, i) => {
    const p = position(tick);
    const line = dense
      ? [
          [0, p],
          ['100%', p],
        ]
      : [
          [p, 8],
          [p, bottom],
        ];
    const anchor = i === 0 && ticks.length > 1 ? 'start' : i === ticks.length - 1 && i !== 0 ? 'end' : 'middle';
    const minor = anchor === 'middle' && tick && tickLabels[i].length > 5 ? ' class="iv-minor"' : '';
    return (
      span(...line, tick === 0 ? '#50667e' : '#dce5ed', tick === 0 ? 1.5 : 1) +
      (dense ? text(-10, p + 4, tickLabels[i], 'end') : text(p, bottom + 20, tickLabels[i], anchor, minor))
    );
  });
  const radius = dense ? 2 : 4.3;
  const labelled = Array.from({ length: 5 }, (_, i) => Math.round((i * (data.length - 1)) / 4));
  const marks = data.map(({ id, values, shown }, i) => {
    const [v, a, b, extra] = values.map(position);
    const c = dense ? percent((i + 0.5) / data.length) : 26 + 36 * i;
    const xy = (p) => (dense ? [c, p] : [p, c]);
    const suffix = common && common !== '%' ? ' ' + common : common ?? '';
    const detail = id + ', ' + labels.map((l, j) => l.name + ' ' + shown[j] + suffix).join(', ');
    let body = span(xy(a), xy(b), '#64a89f', dense ? 1.8 : 3);
    if (adjusted) {
      const [ax, ay] = xy(extra);
      body += `<rect x="${ax}" y="${ay}" width="${2 * radius}" height="${
        2 * radius
      }" fill="white" stroke="#ac4b09" stroke-width="1.5"/>`;
    }
    const [cx, cy] = xy(v);
    body += `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="#076d68"/>`;
    if (dense) {
      const index = labelled.indexOf(i);
      const anchor = index === 0 ? 'start' : index === 4 ? 'end' : 'middle';
      const attr = index % 2 ? ' class="iv-minor"' : index === 2 ? ' class="iv-middle"' : '';
      if (index >= 0) body += text(c, bottom + 22, shorten(id), anchor, attr);
    } else {
      body += text(-12, c + 4, shorten(id), 'end', ' class="iv-id"');
      const range = ' [' + shown[1] + ', ' + shown[2] + ']';
      const value = shown[0].length > 18 ? values[0].toExponential(5) : shown[0];
      body +=
        `<text x="100%" dx="12" y="${c + 4}" class="iv-value">${escape(value)}` +
        (shown[0].length + range.length > 20 ? '' : '<tspan class="iv-range">' + escape(range) + '</tspan>') +
        '</text>';
    }
    return `<g role="img" aria-label="${escape(detail)}"><title>${escape(detail)}</title>${body}</g>`;
  });
  const heading =
    name(x) + ' · ' + data.length + (data.length === 1 ? ' estimate' : ' estimates') + (common ? ' · ' + common : '');
  const legend =
    '<span style="color:#076d68">●</span> ' +
    escape(labels[0].name) +
    '&emsp;<span style="color:#418f83">━</span> Interval from ' +
    escape(labels[1].name) +
    ' to ' +
    escape(labels[2].name) +
    (adjusted ? '&emsp;<span style="color:#ac4b09">◇</span> ' + escape(labels[3].name) : '');
  return (
    `<div class="interval" data-renderer="svg"><p>${escape(heading)}&emsp;${legend}</p>` +
    `<div class="scroll ${dense ? 'iv-dense' : 'iv-rows'}" style="--inset:${inset}px;--n:${data.length}">` +
    `<svg xmlns="http://www.w3.org/2000/svg" role="group" aria-label="Interval plot ${escape(heading)}"` +
    ` width="100%" height="${bottom + 34}" fill="#334d68" font-size="13">` +
    axis.join('') +
    marks.join('') +
    '</svg></div></div>'
  );
}
