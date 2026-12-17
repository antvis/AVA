import { describe, expect, it } from 'vitest';

import { evaluateVisualization } from '../evals/visualization/evaluate.mjs';

describe('visualization evaluation', () => {
  const target = '转化率从 2.5% 升至 4%';
  const expected = { chartTypes: ['summary'], annotationsAnyOf: ['highlight'], selector: { text: target } };

  function evaluate(text: string, body = text) {
    const config = { text: body, annotations: [{ type: 'highlight', data: { text } }] };
    return evaluateVisualization({ chartType: 'summary', config }, expected);
  }

  it.each([
    [target, 'exact'],
    ['转化率从２.５％升至４％', 'normalized'],
    [target + '，增加 1.5 个百分点', 'clause'],
    ['转化率 2.5% → 4%', 'equivalent'],
    ['本周：转化率由 2.5% 增至 4%。', 'equivalent'],
  ])('recognizes a complete highlighted claim in %s', (text, reason) => {
    expect(evaluate(text)).toMatchObject({ selectorMatch: reason, checks: { selector: true } });
  });

  it.each([
    '转化率 4% → 2.5%',
    '转化率从 2.5% 降至 4%',
    '转化率 2.5% → 40%',
    '转化率 2.5% → 4‰',
    '转化率 2.5% → 4个百分点',
    '未转化率从 2.5% 升至 4%',
    '转化率为 4%',
  ])('rejects changed or incomplete evidence in %s', (text) => {
    expect(evaluate(text).checks.selector).toBe(false);
  });

  it('requires every selector to match the displayed text verbatim and uniquely', () => {
    expect(evaluate(target, target.replace(/ /g, '')).selectorMatch).toBe('missing-text');
    expect(evaluate(target, [target, target].join('\n')).selectorMatch).toBe('ambiguous-text');
    const config = {
      text: '**转化率**从 2.5% 升至 4%',
      annotations: [{ type: 'highlight', data: [{ text: target }, { text: '后续行动' }] }],
    };
    const result = { chartType: 'summary', config };
    expect(evaluateVisualization(result, expected, target).checks.selector).toBe(false);
    expect(evaluateVisualization(result, expected, target + '\n后续行动').checks.selector).toBe(true);
  });

  it('keeps structured chart selectors exact and restricted to the required annotation type', () => {
    const config = {
      annotations: [
        { type: 'point', data: { time: '02-01' } },
        { type: 'event', data: [{ time: '02-01, release' }] },
      ],
    };
    const rule = { chartTypes: ['line'], annotationsAnyOf: ['event'], selector: { time: '02-01' } };
    expect(evaluateVisualization({ chartType: 'line', config }, rule).checks.selector).toBe(false);
  });
});
