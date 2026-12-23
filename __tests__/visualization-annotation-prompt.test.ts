import { describe, expect, it } from 'vitest';

import support from '../src/contracts/visualization-annotations.json';
import { annotationSchema, tableAnnotation } from '../src/contracts/visualization-annotations';
import { channelsFor, declarationSchema, generationSchema } from '../src/contracts/visualization-declaration';
import { annotationPrompt } from '../src/visualization/annotation-prompt';
import { bindVisualization } from '../src/visualization/binding';
import { summarizeData } from '../src/visualization/summary';

import type { ChartType } from '../src/types';

const charts = Object.keys(support) as ChartType[];
const marks = new Set(Object.values(support).flat());

function examples(prompt: string) {
  // Examples contain at most one nested data, encode or select object.
  return (prompt.match(/\{"type":(?:[^{}]|\{[^{}]*\})*\}/gu) ?? []).map((text) => JSON.parse(text));
}

describe('chart-specific annotation prompts', () => {
  it.each(charts)('keeps %s advice and its examples within the generated and strict contracts', (chart) => {
    const allowed: string[] = support[chart];
    const prompt = annotationPrompt(chart);
    const schema = generationSchema(chart).properties?.annotations;
    if (!allowed.length) {
      expect(schema).toBeUndefined();
      expect(prompt).toBe('省略 annotations。');
      return;
    }
    expect(schema).toMatchObject({ items: { properties: { type: { enum: allowed } } } });
    const contract = chart === 'table' ? tableAnnotation : annotationSchema(chart);
    for (const example of examples(prompt)) {
      expect(allowed).toContain(example.type);
      expect(contract.parse(example)).toEqual(example);
    }
    // A graph target or a summary text may also be a selector key.
    const roles = Object.values(channelsFor(chart));
    for (const word of prompt.match(/[a-zA-Z]+/g) ?? []) {
      if (marks.has(word) && !roles.includes(word)) expect(allowed).toContain(word);
    }
  });

  it.each(['bar', 'column', 'pie'] as const)('uses only the mapped category for a named %s item', (type) => {
    const prompt = annotationPrompt(type);
    expect(prompt).toContain('exact query terms');
    const highlight = examples(prompt).find((mark) => mark.type === 'highlight');
    expect(highlight).toEqual({ type: 'highlight', data: { category: '原值' } });
    const rows = [
      { product: '纸张', cost: 1 },
      { product: '文具', cost: 2 },
    ];
    const encode = type === 'pie' ? { color: 'product', y: 'cost' } : { x: 'product', y: 'cost' };
    const annotations = [JSON.parse(JSON.stringify(highlight).replace('原值', '纸张'))];
    const plan = declarationSchema(type).parse({ type, encode, annotations });
    expect(bindVisualization(rows, plan).config).toMatchObject({ annotations });
  });

  it('separates a known event from the locally resolved onset of a change', () => {
    const rows = [
      { t: 'Jan', v: 4 },
      { t: 'Feb', v: 10 },
      { t: 'Mar', v: 12 },
    ];
    const prompt = annotationPrompt('line', summarizeData(rows));
    const marks = examples(prompt);
    expect(marks).toContainEqual({ type: 'event', axis: 'x', data: { time: '时点原值' } });
    const candidate = marks.find((m) => m.select?.type === 'maxDelta');
    expect(candidate).toEqual({ type: 'point', select: { type: 'maxDelta', minRun: 2 } });
    expect(prompt).not.toMatch(/otherField|下界列/);
    expect(prompt).toContain('thresholdY');
    const plan = declarationSchema('line').parse({
      type: 'line',
      encode: { x: 't', y: 'v' },
      annotations: [candidate],
    });
    expect(bindVisualization(rows, plan).config.annotations).toEqual([
      { type: 'point', data: { time: 'Feb', value: 10 } },
    ]);
  });

  it('includes column thresholds and dynamic bounds when those fields can be present', () => {
    const rows = [
      { t: 'Jan', v: 6, bound: 5 },
      { t: 'Feb', v: 8, bound: 5 },
    ];
    const prompt = annotationPrompt('line', summarizeData(rows));
    expect(prompt).toContain('otherField');
    expect(prompt).toContain('encode.threshold');
    expect(prompt).not.toContain('下界列');
    for (const source of [rows.map((row) => ({ ...row, lower: 1 })), [{ items: rows }], [{ reading: rows[0] }]]) {
      const plan = annotationPrompt('line', summarizeData(source));
      expect(examples(plan)).toContainEqual({ type: 'rangeOutside', encode: { lower: '下界列', upper: '上界列' } });
    }
  });

  it.each(['heatmap', 'scatter', 'table'] as const)(
    'keeps explicit ratio thresholds independent of spatial claims for %s',
    (chart) => {
      const prompt = annotationPrompt(chart);
      expect(prompt).toContain('频次、连通性');
      expect(prompt).toContain('0–1');
      expect(prompt).not.toContain('省略 annotations');
      const threshold = examples(prompt).find((m) => m.type === 'thresholdHighlight');
      expect(threshold).toEqual({
        type: 'thresholdHighlight',
        threshold: 0.25,
        direction: 'above',
        inclusive: false,
        ...(chart === 'table' && { data: { field: '比例列' } }),
      });
    }
  );

  it('keeps literal business dividers available without dedicated columns', () => {
    const prompt = annotationPrompt('scatter', summarizeData([{ u: 12, v: 18 }]));
    expect(prompt).toContain('quadrant');
    expect(prompt).toContain('data.x');
    expect(prompt).not.toContain('分界列');
  });

  it('distinguishes highlighting a known phrase from finding a unique brief row locally', () => {
    const raw = annotationPrompt('summary', summarizeData([{ body: 'private' }]));
    expect(raw).toContain('data.text');
    expect(raw).not.toMatch(/private|select/);
    const multi = annotationPrompt('summary', summarizeData([{ id: 'A' }, { id: 'B', next: 'sensitive' }]));
    expect(multi).not.toMatch(/sensitive|data.text/);
    expect(examples(multi)).toEqual([{ type: 'highlight', select: { field: '行动列', op: 'present' } }]);
  });
});
