import { describe, expect, it } from 'vitest';

import {
  attemptTiming,
  compareMounted,
  measureRequest,
  summarizeTiming,
  tokenCoverage,
} from '../evals/visualization/timing.mjs';

const options = { model: 'test', offline: false, inputBytes: 15 };
type Call = Record<string, unknown>;

describe('visualization request timings', () => {
  it('measures one or two calls and exposes only whitelisted metadata', async () => {
    const calls: Call[] = [];
    const reply = {
      model: options.model,
      choices: [{ message: { content: '折线', reasoning_content: 'PRIVATE' } }],
      usage: {
        total_tokens: 31,
        prompt_tokens: 22,
        completion_tokens: 9,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens_details: { reasoning_tokens: 4 },
        other: 'PRIVATE',
      },
    };
    const response = await measureRequest(calls, options, () =>
      Response.json(reply, { headers: { custom: 'PRIVATE' } })
    );
    expect(await response.json()).toEqual(reply);
    expect(calls[0]).toMatchObject({
      stage: 'advisor',
      status: 200,
      network: true,
      inputBytes: 15,
      outputBytes: 6,
      inputTokens: 22,
      outputTokens: 9,
      tokens: 31,
      cachedTokens: 0,
      reasoningTokens: 4,
    });
    expect(Number(calls[0].durationMs)).toBeGreaterThanOrEqual(Number(calls[0].headersMs));
    expect(attemptTiming(calls, 1000).networkRequests).toBe(1);
    await measureRequest(calls, options, () => Response.json(reply));
    expect(calls[1].stage).toBe('declaration');
    expect(JSON.stringify(calls)).not.toMatch(/PRIVATE|折线/);
    const timing = attemptTiming(calls, 1000);
    expect(timing.networkRequests).toBe(2);
    expect(timing.requestMs + timing.nonRequestMs).toBeCloseTo(1000);
    expect(summarizeTiming([{ calls, ...timing }])).toMatchObject({
      totalTokens: 62,
      reasoningTokens: 8,
      requestCounts: { 2: 1 },
      stages: { advisor: { count: 1, totalTokens: 31 }, declaration: { count: 1, cachedTokens: 0 } },
    });
  });

  it('records timeouts before headers and during body transfer without attributing missing usage', async () => {
    const calls: Call[] = [];
    const timeout = new DOMException('PRIVATE', 'TimeoutError');
    await expect(measureRequest(calls, options, () => Promise.reject(timeout))).rejects.toBe(timeout);
    expect(calls[0]).toMatchObject({ error: 'timeout', durationMs: expect.any(Number) });
    expect(calls[0].headersMs).toBeUndefined();
    const interrupted = { status: 200, clone: () => ({ arrayBuffer: () => Promise.reject(timeout) }) };
    await expect(measureRequest(calls, options, () => interrupted)).rejects.toBe(timeout);
    expect(calls[1]).toMatchObject({ status: 200, headersMs: expect.any(Number), error: 'timeout' });
    expect(JSON.stringify(calls)).not.toContain('PRIVATE');
    expect(attemptTiming(calls, 1000).networkRequests).toBe(2);
    expect(summarizeTiming([{ calls }])).toMatchObject({ totalTokens: null, outputBytes: null });
  });

  it('keeps HTTP errors, invalid bodies and network failures distinct', async () => {
    const calls: Call[] = [];
    await measureRequest(calls, options, () =>
      Response.json({ error: { code: 'context_length_exceeded' } }, { status: 400 })
    );
    await measureRequest(calls, options, () => new Response('PRIVATE'));
    await expect(measureRequest(calls, options, () => Promise.reject(new Error('PRIVATE')))).rejects.toThrow();
    expect(calls[0]).toMatchObject({ status: 400, error: 'http', limit: 'context-limit' });
    expect(calls[1].error).toBe('invalid-response');
    expect(calls[2].error).toBe('network');
    expect(JSON.stringify(calls)).not.toContain('PRIVATE');
  });

  it('distinguishes simulated calls from unknown legacy request counts', async () => {
    const calls: Call[] = [];
    await measureRequest(calls, { ...options, offline: true }, () => Response.json({ model: 'test' }));
    expect(attemptTiming(calls, 25)).toEqual({ durationMs: 25, requestMs: 0, nonRequestMs: 25, networkRequests: 0 });
    expect(calls[0].headersMs).toBeUndefined();
    expect(summarizeTiming([{ durationMs: 25, calls: [{ tokens: 2 }, { tokens: 3 }] }])).toMatchObject({
      medianMs: 25,
      requestCounts: { unknown: 1 },
      requestMs: null,
      nonRequestMs: null,
      totalTokens: 5,
      stages: { advisor: { medianMs: null, totalTokens: 2 }, declaration: { medianMs: null, totalTokens: 3 } },
    });
  });

  it('never infers provider totals or bills an interrupted declaration as zero tokens', async () => {
    const calls: Call[] = [{ tokens: 10 }];
    await measureRequest(calls, options, () => Response.json({ usage: { prompt_tokens: 5, completion_tokens: 2 } }));
    expect(calls[1].tokens).toBeUndefined();
    expect(summarizeTiming([{ calls }]).totalTokens).toBeNull();
    expect(tokenCoverage([{ calls }, { error: 'timeout', calls: [{ tokens: 12 }] }])).toEqual({
      subtotal: 22,
      missing: 2,
      total: null,
    });
    expect(tokenCoverage([])).toEqual({ subtotal: 0, missing: 0, total: 0 });
    expect(tokenCoverage([{ calls: [] }])).toEqual({ subtotal: 0, missing: 0, total: 0 });
    expect(tokenCoverage([{ calls: [], error: 'timeout' }])).toEqual({ subtotal: 0, missing: 1, total: null });
    expect(summarizeTiming([{ calls: [{ tokens: 1 }], error: 'timeout' }]).totalTokens).toBeNull();
    expect(tokenCoverage([{ calls: [{ tokens: 0 }] }])).toEqual({ subtotal: 0, missing: 0, total: 0 });
  });

  it('compares only complete paired calls and splits the lower-token slower subset', () => {
    const trial = (inputTokens: number, outputTokens: number, durationMs: number) => ({
      calls: [{ inputTokens, outputTokens, tokens: inputTokens + outputTokens, durationMs: durationMs - 1 }],
      durationMs,
      requestMs: durationMs - 1,
      nonRequestMs: 1,
      networkRequests: 1,
    });
    const old = trial(100, 15, 70);
    const pairs = [
      { id: 'slower', old, latest: trial(35, 42, 101) },
      { id: 'faster', old, latest: trial(40, 12, 41) },
      { id: 'equal', old, latest: trial(105, 10, 90) },
      { id: 'missing', old },
      { id: 'aborted', old, latest: { ...trial(10, 15, 85), error: 'timeout' } },
      { id: 'offline', old, latest: { ...trial(10, 15, 85), networkRequests: 0 } },
      { id: 'unknown', old, latest: { ...trial(10, 15, 85), calls: [{ durationMs: 84 }] } },
    ];
    expect(compareMounted(pairs)).toMatchObject({
      matched: { ids: ['slower', 'faster', 'equal'] },
      fewerTokens: 2,
      fewerTokensButSlower: { ids: ['slower'], latest: { medianMs: 101, totalTokens: 77, outputTokens: 42 } },
    });
  });
});
