import type { GPTVisConfig } from '@antv/gpt-vis';
import type { ChartType } from '../../src/types';

/** Shared runtime and compile-time examples checked against the installed renderer. */
export const charts: { [T in Exclude<ChartType, 'summary'>]: Omit<Extract<GPTVisConfig, { type?: T }>, 'type'> } = {
  bullet: { data: [{ category: 'East', measures: [28], targets: [36] }] },
  concat: {
    shareScales: ['value'],
    charts: [
      { type: 'bar', data: [{ category: 'East', value: -2 }] },
      { type: 'bar', data: [{ category: 'Online', value: -2 }] },
    ],
  },
  facet: {
    by: 'layer',
    includeOverall: true,
    chart: { type: 'scatter' },
    data: [{ x: 1, y: 2, layer: 'East' }],
  },
  column: {
    data: [
      { category: 'Jan', value: 10 },
      { category: 'Feb', value: 20 },
    ],
  },
  bar: {
    data: [
      { category: 'Jan', value: 10 },
      { category: 'Feb', value: 20 },
    ],
  },
  line: {
    data: [
      { time: 'Jan', value: 10 },
      { time: 'Feb', value: 20 },
    ],
  },
  area: {
    data: [
      { time: 'Jan', value: 10 },
      { time: 'Feb', value: 20 },
    ],
  },
  pie: {
    data: [
      { category: 'A', value: 10 },
      { category: 'B', value: 20 },
    ],
  },
  scatter: {
    data: [
      { x: 1, y: 2, size: 5 },
      { x: 2, y: 3, size: 10 },
    ],
  },
  histogram: { data: [1, 2, 3, 4, 5] },
  boxplot: { data: [1, 2, 3, 6].map((value) => ({ category: 'A', value })) },
  violin: { data: [1, 2, 3, 6].map((value) => ({ category: 'A', value })) },
  radar: {
    data: [
      { name: 'A', value: 10 },
      { name: 'B', value: 20 },
      { name: 'C', value: 15 },
    ],
  },
  funnel: {
    data: [
      { category: 'Browse', value: 100 },
      { category: 'Buy', value: 10 },
    ],
  },
  waterfall: {
    data: [
      { category: 'Start', value: 10 },
      { category: 'Change', value: -2 },
      { category: 'Subtotal', isIntermediateTotal: true },
      { category: 'Total', isTotal: true },
    ],
  },
  liquid: { percent: 0.5 },
  'word-cloud': {
    data: [
      { text: 'Hello', value: 10 },
      { text: 'World', value: 20 },
    ],
  },
  venn: {
    data: [
      { sets: ['A'], value: 10 },
      { sets: ['B'], value: 8 },
      { sets: 'A,B', value: 3 },
    ],
  },
  treemap: {
    data: [
      {
        name: 'Root',
        value: 10,
        children: [
          { name: 'A', value: 6 },
          { name: 'B', value: 4 },
        ],
      },
    ],
  },
  sankey: {
    data: [
      { source: 'A', target: 'B', value: 10 },
      { source: 'B', target: 'C', value: 10 },
    ],
  },
  heatmap: {
    data: [
      { row: 'East', column: 'Jan', value: 0 },
      { row: 'East', column: 'Feb', value: null },
      { row: 'West', column: 'Jan', value: -2 },
      { row: 'West', column: 'Feb', value: 4 },
    ],
    label: { format: '.1f' },
    annotations: [{ type: 'topN', n: 1 }],
  },
  'flow-diagram': {
    data: { nodes: [{ name: 'Review' }, { name: 'Publish' }], edges: [{ source: 'Review', target: 'Publish' }] },
  },
  'network-graph': {
    data: { nodes: [{ name: 'A' }, { name: 'B' }], edges: [{ source: 'A', target: 'B', name: 'Link' }] },
    layout: 'circular',
  },
  'indented-tree': { data: { name: 'src', children: [{ name: 'analysis' }] }, direction: 'LR' },
  mindmap: { data: { name: 'Revenue', children: [{ name: 'Renewals' }] }, direction: 'H' },
  'organization-chart': { data: { name: 'Product', children: [{ name: 'Design', description: 'Design team' }] } },
  'fishbone-diagram': {
    data: { name: 'Late report', children: [{ name: 'Process', children: [{ name: 'Late input' }] }] },
  },
  table: { data: [{ original: 'value' }] },
  'dual-axes': { categories: ['Jan', 'Feb'], series: [{ type: 'line', data: [10, 20] }] },
};
