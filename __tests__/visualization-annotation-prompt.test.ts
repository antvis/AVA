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
      expect(examples(prompt)).toHaveLength(0);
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

  it('separates a known event from the locally resolved onset of a change', () => {
    const rows = [
      { t: 'Jan', v: 4 },
      { t: 'Feb', v: 10 },
      { t: 'Mar', v: 12 },
    ];
    const prompt = annotationPrompt('line', summarizeData(rows));
    const marks = examples(prompt);
    expect(marks).toContainEqual({ type: 'event', axis: 'x', data: { time: expect.any(String) } });
    const candidate = marks.find((m) => m.select?.type === 'maxDelta');
    expect(candidate).toEqual({ type: 'point', select: { type: 'maxDelta', minRun: 2 } });
    const plan = declarationSchema('line').parse({
      type: 'line',
      encode: { x: 't', y: 'v' },
      annotations: [candidate],
    });
    expect(bindVisualization(rows, plan).config.annotations).toEqual([
      { type: 'point', data: { time: 'Feb', value: 10 } },
    ]);
  });

  it('offers dynamic bounds only when the field structure permits them', () => {
    const rows = [
      { t: 'Jan', v: 6, bound: 5 },
      { t: 'Feb', v: 8, bound: 5 },
    ];
    const prompt = annotationPrompt('line', summarizeData(rows));
    expect(examples(prompt).some((mark) => mark.type === 'rangeOutside')).toBe(false);
    for (const source of [rows.map((row) => ({ ...row, lower: 1 })), [{ items: rows }], [{ reading: rows[0] }]]) {
      const plan = annotationPrompt('line', summarizeData(source));
      expect(examples(plan)).toContainEqual({
        type: 'rangeOutside',
        encode: { lower: expect.any(String), upper: expect.any(String) },
      });
    }
  });

  it('distinguishes highlighting a known phrase from finding a unique brief row locally', () => {
    const raw = annotationPrompt('summary', summarizeData([{ body: 'private' }]));
    expect(examples(raw).some((mark) => mark.select)).toBe(false);
    const multi = annotationPrompt('summary', summarizeData([{ id: 'A' }, { id: 'B', next: 'sensitive' }]));
    expect(examples(multi)).toContainEqual({ type: 'highlight', select: { field: expect.any(String), op: 'present' } });
  });
});
