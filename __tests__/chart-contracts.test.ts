import { runInNewContext } from 'node:vm';

import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import { AVA, vizInputSchema } from '../src/index.browser';
import { chartDefinitions } from '../src/visualization/vis';
import cases from '../evals/visualization/cases.json';

import { charts as fixtures } from './fixtures/charts';

import type { ChartSpec } from '../src/types';

describe('native chart contracts', () => {
  it('keeps the advisor aligned with the contract and renders native chart objects', async () => {
    expect(z.toJSONSchema(vizInputSchema, { io: 'input' }).oneOf).toHaveLength(30);
    const chartTypes = vizInputSchema.options.map((schema) => schema.shape.chartType.value);
    expect(Object.keys(fixtures).sort()).toEqual(chartTypes.filter((type) => type !== 'summary').sort());
    expect(chartDefinitions.map((chart) => chart.type).sort()).toEqual(chartTypes.sort());
    const ava = new AVA({ llm: { model: 'unused' } });
    for (const [chartType, config] of Object.entries(fixtures)) {
      const panel = chartType === 'concat' || chartType === 'facet';
      const extended = { chartType, config: { ...config, customOption: true } };
      if (panel) expect(vizInputSchema.safeParse(extended).success).toBe(false);
      const spec = vizInputSchema.parse(panel ? { chartType, config } : extended);
      expect(spec.config.type).toBe(chartType);
      if (!panel) expect(spec.config).toMatchObject({ customOption: true });
      const html = await ava.viz(spec);
      expect(html).toContain('https://cdn.jsdmirror.com/npm/@antv/gpt-vis@1.6.2/dist/umd/index.min.js');
      expect(html).toContain('integrity="sha256-C2AbuEB9xBLVt8LZiOs3AoagqYTPBw4GAUpMaZ4134w=" crossorigin="anonymous"');
      expect(runInNewContext(`(${html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 }).type).toBe(
        chartType
      );
    }
  });

  it('keeps implicit-intent eval expectations aligned with public contracts', async () => {
    const ava = new AVA({ llm: { model: 'unused' } });
    const keys = new Set(cases.map(({ id }) => id));
    expect(cases.filter(({ extension }) => !extension)).toHaveLength(42);
    expect(cases.filter(({ extension }) => extension)).toHaveLength(6);
    expect(new Set(cases.map(({ goal }) => goal)).size).toBe(cases.length);
    expect(keys.size).toBe(cases.length);
    const primary = new Set(cases.map(({ expected }) => expected.chartTypes[0]));
    expect(primary).toEqual(new Set([null, ...chartDefinitions.map(({ type }) => type)]));
    const covered = new Set(cases.flatMap(({ expected }) => expected.chartTypes));
    expect(covered).toEqual(new Set([null, ...chartDefinitions.map(({ type }) => type)]));
    expect(cases.some(({ expected }) => expected.chartTypes[0] === null)).toBe(true);
    for (const item of cases) {
      if (!item.referenceConfig) continue;
      const spec = vizInputSchema.parse({ chartType: item.expected.chartTypes[0], config: item.referenceConfig });
      expect(await ava.viz(spec)).toContain('gptVis.render(visConfig)');
    }
  });

  it('validates original-field highlight selectors before generating graph HTML', () => {
    const graph = (annotation: object) => ({
      chartType: 'network-graph',
      config: { ...fixtures['network-graph'], annotations: [{ type: 'highlight', ...annotation }] },
    });
    for (const invalid of [{ node: 'A' }, { data: {} }, { data: [] }, { data: [{ name: 'A' }, {}] }]) {
      expect(() => vizInputSchema.parse(graph(invalid))).toThrow(/selector/);
    }
    for (const data of [{ name: 'A' }, [{ source: 'A', target: 'B' }]]) {
      expect(vizInputSchema.parse(graph({ data })).config).toMatchObject({ annotations: [{ data }] });
    }
  });

  it('allows category thresholds only on the x axis and identifies the invalid field', () => {
    const annotations = [
      { type: 'thresholdX', threshold: 'Jan' },
      { type: 'thresholdY', threshold: 'Jan' },
    ];
    const result = vizInputSchema.safeParse({ chartType: 'line', config: { ...fixtures.line, annotations } });
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['config', 'annotations', 1, 'threshold']]);
  });

  it.each(['bar', 'column'])('checks group annotations against the %s layout', (chartType) => {
    const config = {
      data: [{ category: 'Jan', value: 10, group: 'A' }],
      annotations: [{ type: 'group', data: { group: 'A' } }],
    };
    const result = vizInputSchema.safeParse({ chartType, config });
    expect(result.error?.issues[0].path).toEqual(['config', 'annotations', 0, 'type']);
    for (const layout of [{ group: true }, { stack: true }]) {
      expect(vizInputSchema.safeParse({ chartType, config: { ...config, ...layout } }).success).toBe(true);
    }
  });

  it('renders native summary strings', async () => {
    const ava = new AVA({ llm: { model: 'unused' } });
    const spec = { chartType: 'summary' as const, config: '# Sales report\nRevenue increased by 10%.' };
    const html = await ava.viz(spec);
    expect(runInNewContext(`(${html.match(/const visConfig = (.+);/)![1]})`, {}, { timeout: 1000 })).toBe(spec.config);
    const annotated = vizInputSchema.parse({
      chartType: 'summary',
      config: { text: '# Revenue report', annotations: [{ type: 'highlight', data: { text: 'Revenue' } }] },
    });
    expect(annotated.config).toMatchObject({ type: 'summary', text: '# Revenue report' });
    expect(await ava.viz(annotated)).toContain('Revenue report');
    expect(() =>
      vizInputSchema.parse({
        ...spec,
        config: { text: 'Report', annotations: [{ type: 'point', data: { text: 'Report' } }] },
      })
    ).toThrow();
    for (const config of ['', '   ', 'vis column\ndata\n  - category A\n    value 1']) {
      expect(() => vizInputSchema.parse({ ...spec, config })).toThrow();
    }
  });

  it('retains native theme and presentation options without weakening the chart envelope', () => {
    const config = {
      ...fixtures.column,
      subtitle: 'Monthly revenue',
      theme: { id: 'brand', label: 'Brand', tokens: { colorDefault: '#1783FF' } },
      style: { mark: { interval: { radius: 4 } } },
    };
    expect(vizInputSchema.parse({ chartType: 'column', config }).config).toMatchObject(config);
    expect(vizInputSchema.parse({ chartType: 'column', config: { ...config, theme: 'midnight' } }).config.theme).toBe(
      'midnight'
    );
    expect(() => vizInputSchema.parse({ chartType: 'column', config, hmtl: '' })).toThrow();
    expect(() => vizInputSchema.parse({ chartType: 'column', config, html: 1 })).toThrow();
    expect(() =>
      vizInputSchema.parse({ chartType: 'column', config: { ...config, style: { palette: 'blue' } } })
    ).toThrow();
  });

  it('preserves native bubble sizes, reference bands and nullable heatmap values', () => {
    const configs = [
      { chartType: 'scatter', config: fixtures.scatter },
      { chartType: 'heatmap', config: fixtures.heatmap },
      {
        chartType: 'line',
        config: {
          ...fixtures.line,
          annotations: [
            {
              type: 'rangeOutside',
              range: [
                ['Jan', 0, 20],
                ['Feb', 2, 22],
              ],
            },
            { type: 'point', data: { time: 'Jan' }, dropTo: ['x', 'y'] },
          ],
        },
      },
    ];
    for (const { chartType, config } of configs) {
      expect(vizInputSchema.parse({ chartType, config }).config).toMatchObject(config);
    }
  });

  it.each([
    { chartType: 'bullet', config: { data: [{ category: 'A', measures: [] }] } },
    { chartType: 'bullet', config: { data: [{ category: 'A', measures: [1], targets: ['2'] }] } },
    { chartType: 'bullet', config: { ...fixtures.bullet, annotations: [{ type: 'lineY' }] } },
    { chartType: 'histogram', config: { data: [1], bin: { mode: 'fixedWidth', width: 0 } } },
    { chartType: 'histogram', config: { data: [1], binNumber: 3, bin: { mode: 'targetCount', count: 2 } } },
    { chartType: 'histogram', config: { data: [1], binColor: { thresholds: [] } } },
    { chartType: 'histogram', config: { data: [1], binColor: { thresholds: [1, 1] } } },
    { chartType: 'histogram', config: { data: [1], binColor: { thresholds: [2, 1] } } },
    { chartType: 'histogram', config: { data: [1], binColor: { thresholds: [Infinity] } } },
    { chartType: 'histogram', config: { data: [1], binColor: { thresholds: [1] }, style: { palette: ['red'] } } },
    { chartType: 'histogram', config: { data: [1], annotations: [{ type: 'thresholdX', threshold: '1' }] } },
    {
      chartType: 'scatter',
      config: {
        data: [
          { x: 1, y: 2 },
          { x: 1, y: 'A' },
        ],
      },
    },
    { chartType: 'scatter', config: { ...fixtures.scatter, annotations: [{ type: 'sideColumns', columns: [] }] } },
    { chartType: 'facet', config: { ...fixtures.facet, by: 'unknown' } },
    { chartType: 'facet', config: { ...fixtures.facet, data: [{ x: 1, y: 'A', layer: 'East' }] } },
    { chartType: 'facet', config: { ...fixtures.facet, chart: { type: 'scatter', data: [] } } },
    { chartType: 'concat', config: { ...fixtures.concat, shareScales: ['x'] } },
    { chartType: 'concat', config: { ...fixtures.concat, charts: [{ type: 'pie', ...fixtures.pie }] } },
    { chartType: 'concat', config: { charts: [{ type: 'line', ...fixtures.bar }] } },
    { chartType: 'concat', config: { charts: [{ type: 'bar', group: true, ...fixtures.bar }] } },
    {
      chartType: 'concat',
      config: {
        charts: [
          {
            type: 'line',
            data: [
              { time: '1', value: 2 },
              { time: 2, value: 3 },
            ],
          },
        ],
      },
    },
    { chartType: 'column', config: { data: [{ month: 'Jan', revenue: 10 }] } },
    { chartType: 'column', config: { data: [{ category: 'Jan', value: '10' }] } },
    { chartType: 'column', config: { data: [{ category: 1, value: 10 }] } },
    { chartType: 'line', config: { data: [{ time: 'Jan', value: 10, group: 1 }] } },
    { chartType: 'treemap', config: { data: [{ name: 'Root', children: [{ name: 'Leaf', value: 10 }] }] } },
    { chartType: 'line', config: { type: 'column', data: [{ time: 'Jan', value: 10 }] } },
    { chartType: 'liquid', config: { percent: 50 } },
    { chartType: 'pie', config: { data: [{ category: 'Jan', value: -1 }] } },
    { chartType: 'scatter', config: { data: [{ x: Infinity, y: 2 }] } },
    { chartType: 'scatter', config: { data: [{ x: 1, y: 2, size: -1 }] } },
    { chartType: 'heatmap', config: { data: [{ row: 'A', column: 'B', value: '1' }] } },
    { chartType: 'mindmap', config: { data: { name: 'A', children: [{ label: 'B' }] } } },
    {
      chartType: 'flow-diagram',
      config: { data: { nodes: [{ name: 'A' }], edges: [{ source: 'A', target: 'missing' }] } },
    },
    { chartType: 'network-graph', config: { data: { nodes: [{ name: 'A' }, { name: 'A' }], edges: [] } } },
    { chartType: 'dual-axes', config: { categories: ['Jan', 'Feb'], series: [{ type: 'line', data: [1] }] } },
  ])('rejects invalid native input in the SDK before producing HTML: %j', async (spec) => {
    const ava = new AVA({ llm: { model: 'unused' } });
    await expect(ava.viz(spec as unknown as ChartSpec)).rejects.toThrow();
  });
});
