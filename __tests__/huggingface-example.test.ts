import { describe, expect, it } from 'vitest';

import { cases, verify } from '../examples/huggingface/cases.mjs';

describe('huggingface example cases', () => {
  it('defines two non-empty analysis cases with reference SQL', () => {
    expect(cases).toHaveLength(2);
    for (const c of cases) {
      expect(c.id).toBeTruthy();
      expect(c.question.length).toBeGreaterThan(20);
      expect(c.reference.trim().toUpperCase()).toMatch(/^SELECT\b/);
    }
  });

  it('verifies matching results and rejects truncated or empty results', () => {
    const rows = [{ asset_type: 'models', repo_count: 2 }];
    expect(() => verify({ truncated: false, data: rows }, rows)).not.toThrow();
    expect(() => verify({ truncated: true, data: rows }, rows)).toThrow(/truncated/);
    expect(() => verify({ truncated: false, data: [] }, [])).toThrow(/no rows/);
  });
});
