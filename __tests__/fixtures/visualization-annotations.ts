import type { ChartType } from '../../src/types';

type Row = Record<string, unknown>;

/** Minimal declarations for each registered pair. Kept independent of the binding code. */
export function annotationExample(chart: ChartType, type: string): { data: Row[]; plan: Row } {
  const mark: Row = { type };
  const plan: Row = { type: chart, annotations: [mark] };
  const samples = [2, 5, 1, 4, 3, 40];
  const dates = samples.map((_, i) => `2026-01-0${i + 1}`);
  const key = chart === 'line' || chart === 'area' ? 'time' : 'category';
  const scatter = chart === 'scatter';
  let data: Row[] = samples.map((amount, i) => ({ name: dates[i], amount }));
  let anchors: Row[] = [{ [key]: dates[0] }, { [key]: dates[2] }];

  if (chart === 'table') {
    mark.data = type === 'highlight' ? { row: { name: dates[0] } } : { field: 'amount' };
    if (type === 'contribution') mark.data = { field: 'amount', row: { name: dates[0] } };
  } else if (chart === 'network-graph') {
    const nodes = [{ name: 'Alpha' }, { name: 'Beta' }, { name: 'Gamma' }];
    data = [
      {
        nodes,
        edges: [
          { source: 'Alpha', target: 'Beta' },
          { source: 'Beta', target: 'Gamma' },
        ],
      },
    ];
    plan.layout = 'grid';
    anchors = [nodes[0], nodes[2]];
  } else if (chart === 'summary') {
    data = [{ brief: 'Revenue increased by 10%.' }];
    plan.encode = { text: 'brief' };
    anchors = [{ text: 'Revenue' }];
  } else if (chart === 'heatmap') {
    data = samples.map((amount, i) => ({ region: i < 3 ? 'East' : 'West', channel: 'ABC'[i % 3], amount }));
    plan.encode = { row: 'region', column: 'channel', value: 'amount' };
    anchors = [{ row: 'East', column: 'A' }];
  } else if (scatter) {
    data = samples.map((amount, i) => ({ date: i + 1, amount, lower: 2, upper: 3 }));
    plan.encode = { x: 'date', y: 'amount' };
    anchors = [
      { x: 1, y: samples[0] },
      { x: 3, y: samples[2] },
    ];
  } else {
    plan.encode = { [key]: 'name', value: 'amount' };
  }

  if (chart !== 'table' && ['highlight', 'text', 'point', 'event', 'contribution'].includes(type))
    mark.data = anchors[0];
  // The pulse can overlap a graph node at capture time. A label stays visible in all frames.
  if (type === 'text' || (chart === 'network-graph' && type === 'point')) mark.label = 'Note';
  if (type === 'path' || type === 'connector') mark.data = anchors;
  if (type === 'group') {
    data.forEach((row, i) => (row.series = i % 2 ? 'A' : 'B'));
    (plan.encode as Row).group = 'series';
    if (chart === 'bar' || chart === 'column') plan.group = true;
    mark.data = { group: 'A' };
  }
  if (type === 'topN' || type === 'bottomN') mark.n = 1;
  if (type === 'quantile') mark.p = 0.75;
  if (type === 'thresholdX') mark.threshold = scatter ? 2 : dates[1];
  if (['thresholdY', 'thresholdHighlight', 'crossing'].includes(type)) mark.threshold = 3;
  if (type === 'target') mark.target = 3;
  if (type === 'quadrant') {
    mark.encode = { x: 'lower', y: 'upper' };
    mark.highlight = 'topRight';
  }
  if (type === 'pareto') {
    data = [0.4, 0.3, 0.2, 0.1].map((amount, i) => ({ name: dates[i], amount }));
    mark.threshold = 0.8;
  }
  if (type === 'range') mark.data = { [scatter ? 'y' : 'value']: [1.5, 4.5] };
  if (type === 'rangeX') mark.range = scatter ? [2, 3] : [dates[1], dates[2]];
  if (['rangeY', 'rangeInside', 'rangeOutside'].includes(type)) mark.range = [1.5, 4.5];
  return { data, plan };
}
