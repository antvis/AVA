/** Deterministic fixtures for the paired runner. No expected labels are sent to a provider. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { summarizeTiming } from './timing.mjs';

const sizes = [100, 1000, 10000];
const question = '用单条折线按原顺序展示每一天的销售额，保留全部观测，不加标题、标注或其他选项。';
export const workloads = () =>
  sizes.flatMap((size) => {
    const data = Array.from({ length: size }, (_, i) => ({
      date: new Date(Date.UTC(2000, 0, i + 1)).toISOString().slice(0, 10),
      sales: 100 + ((i * 37) % 701),
    }));
    return [1, 2, 3].map((rep) => ({ id: `rows-${size}-${rep}`, question, data }));
  });

const chart = (type, encode, options) => ({ type, encode, ...options });
const transform = (...steps) => ({ data: { transform: steps } });
const ranked = (field) => transform({ type: 'sortBy', fields: [[field, false]] });
const derive = (op, fields, as) => ({ type: 'derive', op, fields, as });
const top = [{ type: 'topN', n: 1 }];
const hours = (type) =>
  chart(type, { x: 'team', y: 'sample' }, transform({ type: 'flatten', field: 'hours', as: 'sample' }));
const table = { type: 'table' };
// null denotes an intentional no-chart answer. A gap cannot be solved with this grammar.
const plans = {
  'latency-onset': chart(
    'line',
    { x: 'date', y: 'p95_ms' },
    {
      annotations: [{ type: 'point', select: { type: 'maxDelta', minRun: 2 } }],
    }
  ),
  'region-comparison': chart('column', { x: 'region', y: 'refund' }, { ...ranked('refund'), annotations: top }),
  'long-label-ranking': chart('bar', { x: 'issue', y: 'count' }, { ...ranked('count'), annotations: top }),
  'stacked-traffic': chart(
    'area',
    { x: 'week', color: 'channel', y: 'requests' },
    {
      ...transform({ type: 'fold', fields: ['app', 'web', 'phone'], key: 'channel', value: 'requests' }),
      transform: [{ type: 'stackY' }],
    }
  ),
  'different-units': chart(
    'dual-axes',
    { x: 'week' },
    {
      series: [
        chart('column', { y: 'visits' }, { axisYTitle: '访客数（人次）' }),
        chart('line', { y: 'aov_yuan' }, { axisYTitle: '支付客单价（元）' }),
      ],
    }
  ),
  'bubble-size': chart(
    'scatter',
    { x: 'conversion', y: 'repeat', color: 'channel', size: 'users' },
    {
      annotations: [{ type: 'quadrant', encode: { x: 'conversion_floor', y: 'repeat_floor' }, highlight: 'topRight' }],
    }
  ),
  'raw-distribution': chart('histogram', { value: 'ms' }),
  'outlier-vs-typical': hours('boxplot'),
  'bimodal-team': hours('violin'),
  'missing-matrix': chart('heatmap', { y: 'city', x: 'channel', color: 'error' }, { annotations: top }),
  'clean-composition': chart('pie', { color: 'category', y: 'value' }),
  'nested-budget': chart('bar', { x: 'project', color: 'unit', y: 'budget' }, { transform: [{ type: 'dodgeX' }] }),
  'weighted-destinations': chart('sankey', { source: 'source', target: 'target', value: 'calls' }),
  'revenue-bridge': chart(
    'waterfall',
    { x: 'factor', y: 'value', isTotal: 'closing' },
    // The closing balance is stated in the question. No private row labels enter the fixture.
    transform({ type: 'derive', op: 'eq', field: 'value', value: 1130, as: 'closing' })
  ),
  'conversion-loss': chart('funnel', { x: 'step', y: 'users' }),
  'pipeline-order': chart('flow-diagram', { source: 'source', target: 'target', name: 'condition' }),
  'shared-owners': chart('network-graph', { source: 'service', target: 'table' }),
  'directory-tree': { type: 'indented-tree' },
  'topic-branches': { type: 'mindmap' },
  'reporting-tree': { type: 'organization-chart' },
  'hypothesis-tree': { type: 'fishbone-diagram' },
  'same-scale-profiles': chart(
    'radar',
    { x: 'metric', color: 'vendor', y: 'score' },
    transform({ type: 'fold', fields: ['speed', 'quality', 'support', 'price'], key: 'metric', value: 'score' })
  ),
  'single-progress': chart('liquid', { percent: 'rate' }, transform(derive('ratio', ['done', 'target'], 'rate'))),
  'frequent-survey-terms': chart('word-cloud', { text: 'term', value: 'count' }),
  overlap: chart('venn', { sets: 'sets', value: 'users' }),
  'auditable-records': {
    ...table,
    ...ranked('amount'),
    annotations: [{ type: 'topN', n: 1, data: { field: 'amount' } }],
  },
  'management-brief': chart(
    'summary',
    {
      title: 'metric',
      fields: ['change_pct', 'before_pct', 'now_pct', 'next'],
      change: { from: 'before_pct', to: 'now_pct', unit: '%' },
    },
    { annotations: [{ type: 'highlight', select: { field: 'next', op: 'present' } }] }
  ),
  'changing-bounds': chart(
    'line',
    { time: 'time', value: 'value' },
    {
      annotations: [{ type: 'rangeOutside', encode: { lower: 'lower', upper: 'upper' } }],
    }
  ),
  'event-anchor': chart(
    'line',
    { time: 'date', value: 'error' },
    {
      annotations: [{ type: 'event', axis: 'x', data: { time: '12-03' } }],
    }
  ),
  'cumulative-share': chart(
    'column',
    { category: 'category', value: 'share' },
    {
      ...ranked('share'),
      annotations: [{ type: 'pareto', threshold: 0.8 }],
    }
  ),
  'no-target-made-up': chart('column', { category: 'period', value: 'ms' }, { annotations: top }),
  'lookup-only': null,
  'missing-series': null,
  'empty-data': null,
  'text-only-constraint': null,
  'no-hidden-pareto': chart('column', { category: 'category', value: 'share' }),
  'threshold-direction': chart(
    'line',
    { time: 'day', value: 'actual' },
    {
      annotations: [
        { type: 'thresholdY', encode: { threshold: 'ceiling' } },
        { type: 'point', select: { field: 'actual', op: 'gt', otherField: 'ceiling', pick: 'first' } },
      ],
    }
  ),
  'ungrouped-highlight': chart(
    'column',
    { category: 'item', value: 'value' },
    {
      annotations: [{ type: 'highlight', data: { category: '出差' } }],
    }
  ),
  'unsupported-relationship': null,
  'spatial-neighbors': { ...table, ...transform(derive('ratio', ['complaints', 'homes'], 'rate')) },
  'resource-overlap': {
    ...table,
    ...transform({ type: 'overlap', groupBy: ['machine'], label: 'task', start: 'start', end: 'end' }),
  },
  'estimate-uncertainty': chart(
    'line',
    { time: 'variant', value: 'lift_pp' },
    {
      annotations: [{ type: 'range', encode: { lower: 'low95_pp', upper: 'high95_pp' } }],
    }
  ),
  'ohlc-session': {
    ...table,
    ...transform(derive('difference', ['high', 'low'], 'amplitude'), derive('difference', ['close', 'open'], 'change')),
  },
  'dense-observations': chart(
    'scatter',
    { x: 'x', y: 'y', size: 'frequency' },
    transform({ type: 'aggregate', groupBy: ['x', 'y'], op: 'count', as: 'frequency' })
  ),
  'cohort-retention': {
    ...table,
    ...transform(
      { ...derive('dateDiff', ['month', 'joined'], 'age'), unit: 'month' },
      derive('ratio', ['active', 'initial'], 'retention')
    ),
  },
};

export async function offlineFixtures(cases, benchmark) {
  if (benchmark)
    return new Map(
      cases.map(({ id, data }) => [
        id,
        {
          old: { type: 'line', data: data.map(({ date, sales }) => ({ time: date, value: sales })) },
          latest: chart('line', { x: 'date', y: 'sales' }),
        },
      ])
    );
  const guide = await readFile(
    new URL('../../site/content/docs/zh/visualization/overview.mdx', import.meta.url),
    'utf8'
  );
  const archive = JSON.parse(guide.match(/^export const visualizationReport = (\{[\s\S]*?^\});/m)[1]);
  assert.equal(archive.summary.latest.renderer, '1.6.0');
  return new Map(
    cases.map(({ id, question, data }) => {
      const row = archive.rows.find((item) => item.id === id);
      assert.deepEqual([row.question, row.data], [question, data]);
      assert(Object.hasOwn(plans, id), 'Missing fixture for ' + id);
      assert(!row.latest.error);
      return [id, { old: row.latest.config, latest: plans[id] }];
    })
  );
}

export function summarize(attempts) {
  const rows = [];
  for (const size of sizes) {
    for (const version of ['old', 'latest']) {
      const runs = attempts.filter((a) => a.version === version && a.size === size);
      assert.equal(runs.length, 3);
      const passed = runs.filter((a) => !a.error);
      rows.push({
        version,
        size,
        failures: runs.filter((a) => a.error).map((a) => a.error),
        ...summarizeTiming(passed),
      });
    }
  }
  const common = sizes.filter((n) => rows.filter((r) => r.size === n).every((r) => !r.failures.length)).at(-1);
  const [old, latest] = rows.filter((r) => r.size === common);
  const outputBytesBySize = rows.filter((r) => r.version === 'latest').map((r) => r.outputBytes);
  return {
    rows,
    largestCompletePair: common ?? null,
    lowerTotalTokens: old?.totalTokens && latest?.totalTokens ? latest.totalTokens < old.totalTokens : null,
    outputBytesBySize,
    constantOutputBytes: outputBytesBySize.every(Number.isFinite) ? new Set(outputBytesBySize).size === 1 : null,
  };
}
