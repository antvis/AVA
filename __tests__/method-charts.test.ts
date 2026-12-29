import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { vizInputSchema } from '../src/index.browser';
import { projection } from '../skills/ava/scripts/method.mjs';
import { renderResolvedReport } from '../skills/ava/scripts/report/report.mjs';

const references = 'skills/ava/references';
const runtime = '@antv/gpt-vis@1.6.2/dist/umd/index.min.js';

function readExamples(file: string) {
  const text = readFileSync(`${references}/methods/${file}`, 'utf8').replaceAll('\r\n', '\n');
  return text
    .split('```gpt-vis\n')
    .slice(1)
    .map((part) => JSON.parse(part.split('\n```')[0]));
}

describe('method charts', () => {
  it('accepts each native JSON example without dropping data or annotation options', () => {
    const methods = readdirSync(`${references}/methods`, { recursive: true, encoding: 'utf8' }).filter((file) =>
      file.endsWith('.md')
    );
    let count = 0;
    for (const file of methods) {
      for (const example of readExamples(file)) {
        count++;
        const charts = Array.isArray(example) ? example : [example];
        expect(charts.length, file).toBeGreaterThan(0);
        for (const config of charts) {
          const spec = { chartType: config.type, config };
          expect(vizInputSchema.parse(spec), file).toEqual(spec);
        }
      }
    }
    expect(count).toBeGreaterThanOrEqual(30);
  });

  it('dashes only the prior mean and fits the overall and stratified scatter panels independently', () => {
    const [trend] = readExamples('trend/sustained-trend.md');
    expect(trend.style.series).toEqual({ 'Prior 7-day mean': { line: { type: 'dashed' } } });
    expect(trend.data).toContainEqual(expect.objectContaining({ group: 'Prior 7-day mean' }));

    const [stratified] = readExamples('association/stratified-association.md');
    expect(stratified).toMatchObject({
      type: 'facet',
      by: 'layer',
      includeOverall: true,
      chart: { type: 'scatter', annotations: [{ type: 'trendLine' }] },
    });
  });

  it('highlights the change window without repeating the boundary observation', () => {
    const [chart] = readExamples('trend/change-point.md');
    const times = chart.data.map(({ time }: { time: string }) => time);
    expect(new Set(times).size).toBe(times.length);
    expect(chart.annotations).toContainEqual(expect.objectContaining({ type: 'rangeX', highlight: true }));
  });

  it('aligns latency bands with bin edges and keeps zeros in the sample statistics', () => {
    const [chart] = readExamples('distribution/distribution-pattern.md');
    const { width, boundary } = chart.bin;
    const values: number[] = chart.data;
    expect(chart.separateZero).toBe(true);
    expect(values.filter((value) => value === 0)).toHaveLength(6);
    for (const cutoff of chart.binColor.thresholds) {
      expect((cutoff - boundary) % width).toBe(0);
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(chart.annotations).toContainEqual(expect.objectContaining({ type: 'thresholdX', threshold: mean }));
  });

  it('keeps Pareto shares fractional in the standalone chart and scales them once in reports', async () => {
    const method = 'distribution/pareto';
    const [ranked, tail] = readExamples(`${method}.md`);
    expect(ranked.annotations).toMatchObject([{ type: 'pareto', threshold: 0.8 }]);
    let cumulative = 0;
    let firstRank;
    for (const { category, value } of ranked.data) {
      cumulative += value;
      if (cumulative >= ranked.annotations[0].threshold) firstRank ??= category;
    }
    expect(cumulative).toBeCloseTo(1, 12);
    expect(firstRank).toBe('11');
    expect(tail.annotations).toContainEqual(expect.objectContaining({ type: 'point', dropTo: ['x', 'y'] }));

    const rows = [3, 1].map((amount, index) => ({
      segment: index ? 'B' : 'A',
      position: index + 1,
      segment_count: 2,
      amount,
      total_amount: 4,
      cumulative_amount: index ? 4 : 3,
      amount_share: amount / 4,
      cumulative_share: index ? 1 : 0.75,
      cumulative_segment_share: (index + 1) / 2,
      head_share: 0.75,
      bucket: index ? 'tail' : 'head',
      bucket_segments: 1,
      bucket_amount: amount,
      bucket_amount_share: amount / 4,
    }));
    const charts: unknown[] = [];
    const html = await renderResolvedReport(
      {
        title: 'Sales',
        sourceNote: 'Orders',
        sections: [{ blocks: [{ visual: { source: 'sales', caption: 'Ranked sales' } }] }],
      },
      { claims: {}, audited: new Map(), project: () => projection({ method }, rows) },
      {
        validate(spec: unknown) {
          const checked = vizInputSchema.parse(spec);
          charts.push(checked.config);
          return checked;
        },
      }
    );
    expect(charts).toMatchObject([
      { type: 'column', data: [{ value: 3 }, { value: 1 }] },
      { type: 'line', data: [{ value: 75 }, { value: 100 }] },
    ]);
    expect(html).toContain(runtime);
    expect(readFileSync(`${references}/visualization.md`, 'utf8')).toContain(runtime);
  });
});
