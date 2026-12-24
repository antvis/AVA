import { describe, expect, it } from 'vitest';

import { failureStage, issueLocations, measureRequest, runComparisons } from '../evals/visualization/timing.mjs';

const cases = ['a', 'b', 'c'].map((id) => ({ id, question: id, data: [] }));
const order = ['a-old', 'a-latest', 'b-latest', 'b-old', 'c-old', 'c-latest'];
type Task = { id: string; version: string };

describe('paired comparison scheduling', () => {
  it('starts both builds together and does not recycle half a pair', async () => {
    const starts: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const done = runComparisons(cases, 2, async ({ id, version }: Task) => {
      starts.push(id + '-' + version);
      if (id === 'a' && version === 'old') await slow;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(starts).toEqual(order.slice(0, 2));
    release();
    await done;
    expect(starts).toEqual(order);
  });

  it.each([1, 3, 4])('preserves the concurrency limit and interleaved order at %i workers', async (limit) => {
    let active = 0;
    let peak = 0;
    const starts: string[] = [];
    await runComparisons(cases, limit, async ({ id, version }: Task) => {
      peak = Math.max(peak, ++active);
      starts.push(id + '-' + version);
      await Promise.resolve();
      active--;
    });
    expect(peak).toBe(limit);
    expect(starts).toEqual(order);
  });
});

describe('diagnostic metadata', () => {
  it.each([
    ['"line"', 'line'],
    ['none', 'none'],
    ['{"chart":"热力图","description":"PRIVATE"}', 'heatmap'],
    ['{"chart":"PRIVATE","description":"PRIVATE"}', undefined],
    ['```json\n{"type":"treemap","encode":{"x":"PRIVATE"}}\n```', 'treemap'],
    ['{"type":"PRIVATE"}', undefined],
    ['{"type":"line",', undefined],
    ['constructor', undefined],
    ['line PRIVATE', undefined],
  ])('records only a registered advisor type for %s', async (content, expected) => {
    const calls: Record<string, unknown>[] = [];
    const options = { offline: false, inputBytes: 10, model: 'test' };
    const reply = (text: string | undefined) => Response.json({ choices: [{ message: { content: text } }] });
    await measureRequest(calls, options, () => reply(content));
    await measureRequest(calls, options, () => reply('line'));
    expect(calls[0].advisedType).toBe(expected);
    expect(calls[1].advisedType).toBeUndefined();
    expect(JSON.stringify(calls)).not.toContain('PRIVATE');
  });

  it('classifies failures without retaining input fields, error text or response bodies', () => {
    expect(failureStage(new SyntaxError('PRIVATE'), [])).toBe('json');
    expect(failureStage({ name: 'ZodError' }, [])).toBe('schema');
    expect(failureStage(new Error('data.transform[0].PRIVATE'), [])).toBe('transform');
    expect(failureStage(new Error('encode.x: PRIVATE'), [])).toBe('encode');
    expect(failureStage(new Error('annotations[0].PRIVATE'), [])).toBe('annotations');
    expect(failureStage(new Error('PRIVATE'), [])).toBe('unknown');
    const calls = [{ stage: 'advisor' }, { stage: 'declaration', error: 'timeout' }];
    expect(failureStage(new Error('PRIVATE'), calls)).toBe('declaration');
    const issue = { code: 'custom', path: ['config', 'annotations', 0, 'range', 'PRIVATE'], message: 'PRIVATE' };
    expect(issueLocations([issue])).toEqual([{ code: 'custom', path: ['config', 'annotations', 0, 'range', '*'] }]);
  });
});
