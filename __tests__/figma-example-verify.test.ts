import { describe, expect, it, vi } from 'vitest';

import { createFigmaFetch } from '../examples/figma/mock-fetch.mjs';
import { assertCommentHealth, assertComponentUsage, assertNotTruncated } from '../examples/figma/verify.mjs';

const usage = [
  { component_id: '1:1', component: 'Button/Primary', instances: 4 },
  { component_id: '1:30', component: 'Card', instances: 2 },
  { component_id: '1:20', component: 'Input', instances: 2 },
  { component_id: '1:40', component: 'Badge', instances: 0 },
];

const health = [
  { total_comments: 6, resolved_comments: 2, resolved_pct: 33.3, avg_resolution_hours: 12 },
];

describe('Figma example fixture fetch', () => {
  const fixture = {
    key: 'fixture-key',
    file: { name: 'Fixture' },
    comments: { comments: [] },
    versions: [{ versions: [], pagination: {} }],
  };

  it('passes non-Figma requests to the original fetch', async () => {
    const realFetch = vi.fn(async () => Response.json({ model: true }));
    const fetchMock = createFigmaFetch(fixture, realFetch);
    const response = await fetchMock('https://api.openai.com/v1/chat/completions', { method: 'POST' });
    expect(await response.json()).toEqual({ model: true });
    expect(realFetch).toHaveBeenCalledOnce();
    expect(realFetch).toHaveBeenCalledWith('https://api.openai.com/v1/chat/completions', { method: 'POST' });
  });

  it('serves only Figma API paths from the fixture', async () => {
    const realFetch = vi.fn(async () => {
      throw new Error('should not pass through');
    });
    const fetchMock = createFigmaFetch(fixture, realFetch);
    expect(await (await fetchMock(new URL('https://api.figma.com/v1/files/fixture-key'))).json()).toEqual(fixture.file);
    expect(
      await (await fetchMock(new URL('https://api.figma.com/v1/files/fixture-key/comments'))).json()
    ).toEqual(fixture.comments);
    expect(realFetch).not.toHaveBeenCalled();
    await expect(fetchMock(new URL('https://api.figma.com/v1/unknown'))).rejects.toThrow(
      'Unexpected Figma request'
    );
  });
});

describe('Figma example result assertions', () => {
  it('accepts the expected component and comment rows', () => {
    expect(() => assertComponentUsage(usage.map((row) => ({ ...row })), usage)).not.toThrow();
    expect(() => assertCommentHealth(health.map((row) => ({ ...row })), health)).not.toThrow();
  });

  it('rejects a completely unrelated natural-language result', () => {
    expect(() => assertComponentUsage([{ completely_wrong: 999999 }], usage)).toThrow();
    expect(() => assertCommentHealth([{ completely_wrong: 999999 }], health)).toThrow();
  });

  it('rejects merged same-name components and wrong order', () => {
    expect(() =>
      assertComponentUsage([{ component_id: '1:1', component: 'Shared', instances: 8 }], usage)
    ).toThrow();
    expect(() => assertComponentUsage([...usage].reverse(), usage)).toThrow();
  });

  it('rejects extra columns, non-integer counts, and truncated results', () => {
    expect(() => assertComponentUsage([{ ...usage[0], extra: true }, ...usage.slice(1)], usage)).toThrow();
    expect(() =>
      assertComponentUsage([{ ...usage[0], instances: 4.5 }, ...usage.slice(1)], usage)
    ).toThrow();
    expect(() => assertNotTruncated({ data: usage, truncated: true }, 'component usage')).toThrow();
    expect(() => assertNotTruncated({ data: usage }, 'component usage')).not.toThrow();
  });

  it('applies numeric tolerance to rates and durations, but exact counts', () => {
    expect(() =>
      assertCommentHealth([{ ...health[0], resolved_pct: 33.38, avg_resolution_hours: 12.08 }], health)
    ).not.toThrow();
    expect(() => assertCommentHealth([{ ...health[0], resolved_pct: 33.5 }], health)).toThrow();
    expect(() => assertCommentHealth([{ ...health[0], resolved_comments: 3 }], health)).toThrow();
  });

  it('preserves null rates and durations', () => {
    const empty = [{ total_comments: 0, resolved_comments: 0, resolved_pct: null, avg_resolution_hours: null }];
    expect(() => assertCommentHealth([{ ...empty[0] }], empty)).not.toThrow();
  });
});