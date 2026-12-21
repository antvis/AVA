import { describe, expect, it, vi } from 'vitest';

import { cases, verify } from '../examples/langfuse/cases.mjs';
import { loadFixture } from '../examples/langfuse/fixture.mjs';
import { AVA } from '../src';

describe('Langfuse example', () => {
  it('loads the offline snapshot and releases fetch before any model call', async () => {
    const ava = new AVA({ llm: { model: 'offline' } });
    const original = global.fetch;
    try {
      await loadFixture(ava);
      expect(global.fetch).toBe(original);
      for (const { reference, expected } of cases) verify(await ava.query(reference), expected);
    } finally {
      await ava.dispose();
    }
  });

  it('restores fetch even if the load fails', async () => {
    const original = global.fetch;
    await expect(loadFixture({ source: vi.fn().mockRejectedValue(new Error('load failed')) })).rejects.toThrow(
      'load failed'
    );
    expect(global.fetch).toBe(original);
  });

  it('refuses a truncated, empty, miscounted or incorrectly shaped answer', () => {
    const data = cases[0].expected;
    expect(() => verify({ data, truncated: true }, data)).toThrow();
    expect(() => verify({ data: [] }, [])).toThrow();
    expect(() => verify({ data: data.slice(1) }, data)).toThrow();
    expect(() => verify({ data: data.map((row) => ({ ...row, missing_usage: 2 })) }, data)).toThrow();
    expect(() => verify({ data: data.map((row) => ({ ...row, extra: 0 })) }, data)).toThrow();
  });
});
