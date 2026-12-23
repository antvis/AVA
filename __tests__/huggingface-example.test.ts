import { describe, expect, it, vi } from 'vitest';

import { DuckDBEngine } from '../src/duckdb';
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
    const rows = [{ asset_type: 'models', repo_count: 2, total_downloads: '2200000000', total_likes: '10' }];
    expect(() => verify({ truncated: false, data: rows }, rows)).not.toThrow();
    expect(() =>
      verify({ truncated: false, data: [{ ...rows[0], total_downloads: 2200000000, total_likes: 10 }] }, rows)
    ).not.toThrow();
    expect(() => verify({ truncated: true, data: rows }, rows)).toThrow(/truncated/);
    expect(() => verify({ truncated: false, data: [] }, [])).toThrow(/no rows/);
  });

  it('sums two 1.1B download repos to 2.2B using BIGINT without 32-bit overflow', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/models') {
        return new Response(
          JSON.stringify([
            { id: 'org/m1', pipeline_tag: 'text-generation', downloads: 1_100_000_000, likes: 5, gated: false },
            { id: 'org/m2', pipeline_tag: 'text-generation', downloads: 1_100_000_000, likes: 7, gated: false },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const engine = new DuckDBEngine({ model: 'offline' });
    try {
      await engine.load({ type: 'huggingface', options: { author: 'org' } });
      const pipeline = await engine.execute(cases[0].reference);
      expect(pipeline.data).toHaveLength(1);
      expect(String(pipeline.data[0].total_downloads)).toBe('2200000000');
      expect(String(pipeline.data[0].total_likes)).toBe('12');

      const eco = await engine.execute(cases[1].reference);
      const modelsRow = eco.data.find((r) => r.asset_type === 'models');
      expect(String(modelsRow?.total_downloads)).toBe('2200000000');
      expect(String(modelsRow?.total_likes)).toBe('12');
    } finally {
      await engine.dispose();
      vi.unstubAllGlobals();
    }
  });
});
