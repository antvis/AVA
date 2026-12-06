import { describe, expect, it } from 'vitest';
import { normalizeOutputLanguage, outputLanguageMiddleware } from '../src/middleware/output-language';
import { withOutputLanguage } from '../src/util/model';
import { AVA } from '../src';

describe('output language middleware', () => {
  it('preserves the original config when omitted', () => {
    const config = { model: 'test' };
    expect(withOutputLanguage(config)).toBe(config);
    expect(normalizeOutputLanguage()).toBeUndefined();
  });

  it('normalizes language tags', () => {
    expect(normalizeOutputLanguage('en-us')).toBe('en-US');
    expect(normalizeOutputLanguage('zh-Hant')).toBe('zh-Hant');
  });

  it('rejects invalid configuration at construction', () => {
    expect(() => new AVA({ llm: { model: 'test' }, outputLanguage: '' })).toThrow('Invalid outputLanguage');
    expect(() => normalizeOutputLanguage('not a language')).toThrow('Invalid outputLanguage');
  });

  it('adds a single system instruction without changing original messages', async () => {
    const transform = outputLanguageMiddleware('ja-JP').transformParams!;
    const prompt = [{ role: 'user', content: [{ type: 'text', text: 'Question' }] }];
    const params = { prompt };
    const result = await transform({ params } as Parameters<typeof transform>[0]);
    expect(result.prompt).toHaveLength(2);
    expect(result.prompt[0]).toMatchObject({ role: 'system', content: expect.stringContaining('ja-JP') });
    expect(result.prompt.slice(1)).toEqual(prompt);
    expect(params.prompt).toHaveLength(1);
  });
});
