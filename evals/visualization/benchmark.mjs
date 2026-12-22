/** Deterministic fixtures for the paired runner. No expected labels are sent to a provider. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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
const ranked = (field) => [{ type: 'sort', field, order: 'desc' }];
const top = [{ type: 'topN', n: 1 }];
const hours = (type) =>
  chart(
    type,
    { category: 'team', value: 'sample' },
    {
      transform: [{ type: 'flatten', field: 'hours', as: 'sample' }],
    }
  );
const table = { type: 'table' };
// null denotes an intentional no-chart answer. A gap cannot be solved with this grammar.
const plans = {
  'latency-onset': chart('line', { time: 'date', value: 'p95_ms' }),
  'region-comparison': chart(
    'column',
    { category: 'region', value: 'refund' },
    { transform: ranked('refund'), annotations: top }
  ),
  'long-label-ranking': chart(
    'bar',
    { category: 'issue', value: 'count' },
    { transform: ranked('count'), annotations: top }
  ),
  'stacked-traffic': chart(
    'area',
    { time: 'week', group: 'channel', value: 'requests' },
    {
      stack: true,
      transform: [{ type: 'fold', fields: ['app', 'web', 'phone'], as: ['channel', 'requests'] }],
    }
  ),
  'different-units': chart(
    'dual-axes',
    { category: 'week' },
    {
      series: [
        chart('column', { value: 'visits' }, { axisYTitle: '访客数（人次）' }),
        chart('line', { value: 'aov_yuan' }, { axisYTitle: '支付客单价（元）' }),
      ],
    }
  ),
  'bubble-size': chart(
    'scatter',
    { x: 'conversion', y: 'repeat', group: 'channel', size: 'users' },
    {
      annotations: [{ type: 'quadrant', encode: { x: 'conversion_floor', y: 'repeat_floor' }, highlight: 'topRight' }],
    }
  ),
  'raw-distribution': chart('histogram', { value: 'ms' }),
  'outlier-vs-typical': hours('boxplot'),
  'bimodal-team': hours('violin'),
  'missing-matrix': chart('heatmap', { row: 'city', column: 'channel', value: 'error' }, { annotations: top }),
  'clean-composition': chart('pie', { category: 'category', value: 'value' }),
  'nested-budget': chart('bar', { category: 'project', group: 'unit', value: 'budget' }, { group: true }),
  'weighted-destinations': chart('sankey', { source: 'source', target: 'target', value: 'calls' }),
  'revenue-bridge': chart(
    'waterfall',
    { category: 'factor', value: 'value' },
    {
      transform: [{ type: 'filter', field: 'role', op: 'ne', value: 'total' }],
    }
  ),
  'conversion-loss': chart('funnel', { category: 'step', value: 'users' }),
  'pipeline-order': 'gap',
  'shared-owners': 'gap',
  'directory-tree': { type: 'indented-tree' },
  'topic-branches': { type: 'mindmap' },
  'reporting-tree': { type: 'organization-chart' },
  'hypothesis-tree': { type: 'fishbone-diagram' },
  'same-scale-profiles': chart(
    'radar',
    { name: 'metric', group: 'vendor', value: 'score' },
    {
      transform: [{ type: 'fold', fields: ['speed', 'quality', 'support', 'price'], as: ['metric', 'score'] }],
    }
  ),
  'single-progress': 'gap',
  'frequent-survey-terms': chart('word-cloud', { text: 'term', value: 'count' }),
  overlap: chart('venn', { sets: 'sets', value: 'users' }),
  'auditable-records': { ...table, transform: ranked('amount') },
  'management-brief': 'gap',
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
      transform: ranked('share'),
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
    { annotations: [{ type: 'thresholdY', threshold: 2 }] }
  ),
  'ungrouped-highlight': chart(
    'column',
    { category: 'item', value: 'value' },
    {
      annotations: [{ type: 'highlight', data: { category: '出差' } }],
    }
  ),
  'unsupported-relationship': null,
  'spatial-neighbors': table,
  'resource-overlap': table,
  'estimate-uncertainty': chart(
    'line',
    { time: 'variant', value: 'lift_pp' },
    {
      annotations: [{ type: 'range', encode: { lower: 'low95_pp', upper: 'high95_pp' } }],
    }
  ),
  'ohlc-session': table,
  'dense-observations': chart(
    'scatter',
    { x: 'x', y: 'y', size: 'frequency' },
    {
      transform: [{ type: 'aggregate', groupBy: ['x', 'y'], op: 'count', as: 'frequency' }],
    }
  ),
  'cohort-retention': table,
};

export async function offlineFixtures(cases, benchmark) {
  if (benchmark)
    return new Map(
      cases.map(({ id, data }) => [
        id,
        {
          old: { type: 'line', data: data.map(({ date, sales }) => ({ time: date, value: sales })) },
          latest: chart('line', { time: 'date', value: 'sales' }),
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

function median(numbers) {
  if (!numbers.length || !numbers.every(Number.isFinite)) return null;
  const sorted = numbers.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
}

export function summarize(attempts) {
  const rows = [];
  for (const size of sizes) {
    for (const version of ['old', 'latest']) {
      const runs = attempts.filter((a) => a.version === version && a.size === size);
      assert.equal(runs.length, 3);
      const passed = runs.filter((a) => !a.error);
      const sum = (key) => passed.map((a) => a.calls.reduce((n, c) => n + c[key], 0));
      rows.push({
        version,
        size,
        failures: runs.filter((a) => a.error).map((a) => a.error),
        medianMs: median(passed.map((a) => a.durationMs)),
        inputTokens: median(sum('inputTokens')),
        outputTokens: median(sum('outputTokens')),
        totalTokens: median(sum('tokens')),
        inputBytes: median(sum('inputBytes')),
        outputBytes: median(sum('outputBytes')),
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
