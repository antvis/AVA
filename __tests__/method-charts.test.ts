import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { vizInputSchema } from '../src/index.browser';
import { projection } from '../skills/ava/scripts/method.mjs';
import { renderResolvedReport } from '../skills/ava/scripts/report/report.mjs';

const references = 'skills/ava/references';
const runtime = '@antv/gpt-vis@1.6.1/dist/umd/index.min.js';

describe('method charts', () => {
  it('accepts each native JSON example without dropping data or annotation options', () => {
    const methods = readdirSync(`${references}/methods`, { recursive: true, encoding: 'utf8' }).filter((file) =>
      file.endsWith('.md')
    );
    expect(methods.length).toBeGreaterThan(0);
    for (const file of methods) {
      const text = readFileSync(`${references}/methods/${file}`, 'utf8').replaceAll('\r\n', '\n');
      for (const part of text.split('```gpt-vis\n').slice(1)) {
        const example = JSON.parse(part.split('\n```')[0]);
        const charts = Array.isArray(example) ? example : [example];
        expect(charts.length, file).toBeGreaterThan(0);
        for (const config of charts) {
          const spec = { chartType: config.type, config };
          expect(vizInputSchema.parse(spec), file).toEqual(spec);
        }
      }
    }
  });

  it('targets only the prior mean and keeps the optional fit out of the 1.6.1 facet', () => {
    const read = (method: string) =>
      readFileSync(`${references}/methods/${method}.md`, 'utf8').split('## Chart design')[1];
    const trend = JSON.parse(read('trend/sustained-trend').split('```gpt-vis')[1].split('```')[0]);
    expect(trend.style.series).toEqual({ 'Prior 7-day mean': { line: { type: 'dashed' } } });
    expect(trend.data).toContainEqual(expect.objectContaining({ group: 'Prior 7-day mean' }));

    const text = read('association/stratified-association');
    const facet = JSON.parse(text.split('```gpt-vis')[1].split('```')[0]);
    const chart = JSON.parse(text.split('```json')[1].split('```')[0]);
    expect(facet).toMatchObject({ type: 'facet', by: 'layer', includeOverall: true, chart: { type: 'scatter' } });
    expect(facet.chart.annotations).toBeUndefined();
    expect(chart).toEqual({ ...facet.chart, annotations: [{ type: 'trendLine' }] });
    const config = { ...facet, chart };
    expect(vizInputSchema.parse({ chartType: 'facet', config }).config).toEqual(config);
  });

  it('keeps Pareto shares fractional in the standalone chart and scales them once in reports', async () => {
    const method = 'distribution/pareto';
    const text = readFileSync(`${references}/methods/${method}.md`, 'utf8');
    const [ranked, tail] = Array.from(text.matchAll(/```gpt-vis\s+([^`]+)```/g), (match) => JSON.parse(match[1]));
    expect(ranked.annotations).toEqual([{ type: 'pareto', threshold: 0.8 }]);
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
