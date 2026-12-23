import type { ChartType } from '../../src/types';
import type { Row } from '../../src/visualization/transform';

// Specify the expected channels independently of the registry. Rename every source field,
// including child nodes, so passing through native-looking input cannot satisfy the test.
const categorical = { x: 'category', y: 'value' };
const temporal = { x: 'time', y: 'value' };
const tree = { name: 'name', children: 'children' };
const edge = { source: 'source', target: 'target', name: 'name' };
export const channels: Record<ChartType, Record<string, string>> = {
  column: categorical,
  bar: categorical,
  boxplot: categorical,
  violin: categorical,
  funnel: categorical,
  area: temporal,
  line: temporal,
  radar: { x: 'name', y: 'value' },
  scatter: { x: 'x', y: 'y', size: 'size' },
  pie: { color: 'category', y: 'value' },
  histogram: { x: 'value' },
  heatmap: { x: 'column', y: 'row', color: 'value' },
  waterfall: { ...categorical, isTotal: 'isTotal', isIntermediateTotal: 'isIntermediateTotal' },
  'dual-axes': { x: 'category' },
  liquid: { y: 'percent' },
  'word-cloud': { text: 'text', size: 'value' },
  venn: { sets: 'sets', value: 'value' },
  sankey: { source: 'source', target: 'target', value: 'value' },
  treemap: { name: 'name', value: 'value', children: 'children' },
  'indented-tree': tree,
  'organization-chart': { ...tree, description: 'description' },
  'fishbone-diagram': tree,
  mindmap: tree,
  'flow-diagram': { source: 'source', target: 'target' },
  'network-graph': edge,
  summary: { text: 'text' },
  table: {},
};

export function encodeFixtures(charts: Record<Exclude<ChartType, 'summary'>, Row>): Record<ChartType, Row> {
  return { ...charts, summary: { text: 'Revenue increased by 10%.' } };
}

function rename(row: Row): Row {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      'src_' + key,
      key === 'children' && Array.isArray(value) ? value.map(rename) : value,
    ])
  );
}

export function encodeSample(type: ChartType, fixtures: Record<ChartType, Row>) {
  const { data, ...options } = fixtures[type];
  const encode = Object.fromEntries(Object.entries(channels[type]).map(([name, role]) => [name, 'src_' + role]));
  const plan = { type, encode };
  if (type === 'dual-axes') {
    return {
      rows: [
        { src_category: 'Jan', sales: 10 },
        { src_category: 'Feb', sales: 20 },
      ],
      plan: { ...plan, series: [{ type: 'line', encode: { y: 'sales' } }] },
    };
  }
  if (type === 'table') {
    return { rows: [{ extra: 5, original: 'value' }], plan: { type, encode: { columns: ['original'] } } };
  }
  if (type === 'liquid' || type === 'summary') return { rows: [rename(options)], plan };
  if (type === 'histogram') return { rows: (data as number[]).map((src_value) => ({ src_value })), plan };
  const rows =
    'source' in encode && type !== 'sankey' ? (data as { edges: Row[] }).edges : Array.isArray(data) ? data : [data];
  return { rows: rows.map(rename) as Row[], plan: { ...plan, ...options } };
}
