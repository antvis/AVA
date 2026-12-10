const set3 = ['#8dd3c7', '#ffffb3', '#bebada', '#fb8072', '#80b1d3', '#fdb462', '#b3de69', '#fccde5', '#d9d9d9', '#bc80bd', '#ccebc5', '#ffed6f'];
const escapeAttribute = (value) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function alignChartKeys(option) {
  const config = structuredClone(option);
  const axes = Array.isArray(config.xAxis) ? config.xAxis : [config.xAxis];
  const numberLabels = axes.map((axis) => {
    if (axis?.type !== 'category' || !Array.isArray(axis.data)) return new Set();
    const labels = new Set(axis.data.filter((value) => typeof value === 'number'));
    axis.data = axis.data.map((value) => labels.has(value) ? String(value) : value);
    return labels;
  });
  for (const series of config.series ?? []) {
    const labels = numberLabels[series.xAxisIndex ?? 0];
    const category = (value) => labels?.has(value) ? String(value) : value;
    const align = (mark) => {
      if (Array.isArray(mark?.coord)) mark.coord[0] = category(mark.coord[0]);
      if (mark && Object.hasOwn(mark, 'xAxis')) mark.xAxis = category(mark.xAxis);
    };
    for (const mark of series.markPoint?.data ?? []) align(mark);
    for (const mark of series.markLine?.data ?? []) {
      if (Array.isArray(mark)) mark.forEach(align);
      else align(mark);
    }
    if (series.type === 'line' && typeof series.lineStyle?.color === 'string' && series.itemStyle?.color === undefined) {
      series.itemStyle = { ...series.itemStyle, color: series.lineStyle.color };
    }
  }
  return config;
}

export function chartMarkup(id, label, option, height = 360) {
  if (typeof id !== 'string' || !/^[A-Za-z][\w-]*$/.test(id) || !Number.isInteger(height) || height < 120) {
    throw new Error('Provide a chart ID and a height of at least 120 pixels.');
  }
  const options = JSON.stringify({ color: set3, animation: false, ...alignChartKeys(option) }).replace(/</g, '\\u003c');
  return `<div id="ava-chart-${id}" data-ava-chart role="img" aria-label="${escapeAttribute(label)}" style="width:100%;height:${height}px"></div>
<script type="application/json" data-ava-option="${id}">${options}</script>`;
}

export const chartRuntime = `<script src="https://cdn.jsdelivr.net/npm/echarts@5/dist/echarts.min.js"></script>
<script>
for (const record of document.querySelectorAll('script[data-ava-option]')) {
  const target = record.previousElementSibling;
  if (!target?.hasAttribute('data-ava-chart')) throw new Error('Missing chart container for ' + record.dataset.avaOption);
  if (!window.echarts?.init) {
    target.textContent = target.getAttribute('aria-label');
    target.style.height = 'auto';
    continue;
  }
  const chart = window.echarts.init(target);
  chart.setOption(JSON.parse(record.textContent));
  new ResizeObserver(() => chart.resize()).observe(target);
}
</script>`;
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';


if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [filename] = process.argv.slice(2);
  if (!filename) throw new Error('Use: node chart-embed.mjs charts.json');
  const charts = JSON.parse(await readFile(filename, 'utf8'));
  if (new Set(charts.map(({ id }) => id)).size !== charts.length) throw new Error('Use a unique ID for each chart.');
  const figures = Object.fromEntries(charts.map(({ id, label, option, height }) => [id, chartMarkup(id, label, option, height)]));
  process.stdout.write(JSON.stringify({ figures, runtime: chartRuntime }) + '\n');
}
