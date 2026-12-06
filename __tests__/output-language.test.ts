import { describe, expect, it } from 'vitest';
import { buildLanguageInstruction, normalizeOutputLanguage } from '../src/util/language';
import { AVA } from '../src';

describe('output language', () => {
  it('preserves legacy instructions when omitted', () => {
    expect(normalizeOutputLanguage()).toBeUndefined();
    expect(buildLanguageInstruction(undefined, 'legacy')).toBe('legacy');
  });

  it('normalizes language tags and replaces conflicting legacy instructions', () => {
    expect(normalizeOutputLanguage('en-us')).toBe('en-US');
    expect(normalizeOutputLanguage('zh-Hant')).toBe('zh-Hant');
    const instruction = buildLanguageInstruction('ja-JP', 'legacy');
    expect(instruction).toContain('ja-JP');
    expect(instruction).not.toContain('legacy');
    expect(instruction).toContain('protocol tags');
  });

  it('rejects invalid configuration at construction', () => {
    expect(() => new AVA({ llm: { model: 'test' }, outputLanguage: '' })).toThrow('Invalid outputLanguage');
    expect(() => normalizeOutputLanguage('not a language')).toThrow('Invalid outputLanguage');
  });
});
