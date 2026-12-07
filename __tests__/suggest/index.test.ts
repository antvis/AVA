/**
 * Tests for suggest functionality
 */

import * as path from 'path';

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

import { AVA } from '../../src';
import { generateSuggestions } from '../../src/suggest';
import { getLLMConfig, skipLLMTests } from '../test-utils';

// Live recommendation tests require a configured model.
describe.skipIf(skipLLMTests)('suggest', () => {
  let ava: AVA;
  const testDataPath = path.join(__dirname, '../../data/companies.csv');

  beforeEach(() => {
    ava = new AVA({ llm: getLLMConfig() });
  });

  afterEach(async () => {
    await ava?.dispose();
  });

  it('should throw when suggesting without loading data', async () => {
    await expect(ava.suggest()).rejects.toThrow('No data loaded');
  });

  it('should return scored suggestions after loading data', async () => {
    await ava.source({ type: 'csv-file', options: { path: testDataPath } });
    const suggestions = await ava.suggest();

    expect(suggestions.length).toBe(3);
    for (const s of suggestions) {
      expect(typeof s.query).toBe('string');
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(1);
      expect(typeof s.reason).toBe('string');
    }
  }, 60000);
});

describe('suggestion output', () => {
  const dataModel = { models: [] };
  const suggestions = [
    { query: 'Revenue by region?', score: 0.6, reason: 'Compare regions.' },
    { query: 'Monthly revenue trend?', score: 0.9, reason: 'Compare months.' },
  ];

  function response(text: string) {
    return {
      content: [{ type: 'text' as const, text }],
      finishReason: { unified: 'stop' as const, raw: 'stop' },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 5, text: 5, reasoning: 0 },
      },
      warnings: [],
    };
  }

  it('retries empty suggestions and returns the highest-scoring result', async () => {
    const best = { ...suggestions[1], score: 1 };
    const fallback = JSON.stringify([suggestions[0], { ...best, score: 1.2 }]);
    const model = new MockLanguageModelV4({
      doGenerate: [response('{"elements":[]}'), response('```json\n' + fallback + '\n```')],
    });

    await expect(generateSuggestions({ model, maxRetries: 0 }, dataModel, 1)).resolves.toEqual([best]);
    expect(model.doGenerateCalls.map(({ responseFormat }) => responseFormat)).toMatchObject([
      { type: 'json', schema: { properties: { elements: { minItems: 1 } } } },
      { type: 'text' },
    ]);
  });

  it('rejects a persistently empty list after one fallback', async () => {
    const model = new MockLanguageModelV4({ doGenerate: response('{"elements":[]}') });

    await expect(generateSuggestions({ model, maxRetries: 0 }, dataModel, 2)).rejects.toMatchObject({
      name: 'AI_NoObjectGeneratedError',
    });

    expect(model.doGenerateCalls.map(({ responseFormat }) => responseFormat?.type)).toEqual(['json', 'text']);
  });

  it('propagates unrelated provider failures without a fallback', async () => {
    const error = new APICallError({
      message: 'Unknown model.',
      url: 'https://example.invalid/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 400,
    });
    const model = new MockLanguageModelV4({ doGenerate: () => Promise.reject(error) });

    await expect(generateSuggestions({ model, maxRetries: 0 }, dataModel, 1)).rejects.toBe(error);

    expect(model.doGenerateCalls).toHaveLength(1);
  });
});
