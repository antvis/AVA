import { describe, expect, it, vi } from 'vitest';

import { DuckDBEngine } from '../src/duckdb';
import { cases } from '../examples/statuspage/cases.mjs';
import { createFixtureFetch, FIXTURE_PAGE_ID, fixtureSnapshot } from '../examples/statuspage/fixture.mjs';
import { verifyProfile, verifyResult, verifyTableCounts } from '../examples/statuspage/verify.mjs';

describe('statuspage example cases and verifier', () => {
  it('defines three analysis cases with SELECT reference SQL and independent expectations', () => {
    expect(cases).toHaveLength(3);
    for (const c of cases) {
      expect(c.id).toBeTruthy();
      expect(c.question.length).toBeGreaterThan(20);
      expect(c.reference.trim().toUpperCase()).toMatch(/^SELECT\b/);
      expect(typeof c.expected).toBe('function');
    }
  });

  it('verifies offline fixture table counts, profile, and all 3 reference SQL queries against raw API expectations', async () => {
    vi.stubGlobal('fetch', vi.fn(createFixtureFetch(fixtureSnapshot)));
    const engine = new DuckDBEngine({ model: 'offline' });
    try {
      await engine.load({ type: 'statuspage', options: { pageId: FIXTURE_PAGE_ID } });
      const counts = await engine.execute(
        `SELECT 'components' AS tbl, CAST(COUNT(*) AS INTEGER) AS cnt FROM components
         UNION ALL
         SELECT 'incidents' AS tbl, CAST(COUNT(*) AS INTEGER) AS cnt FROM incidents
         UNION ALL
         SELECT 'scheduled_maintenances' AS tbl, CAST(COUNT(*) AS INTEGER) AS cnt FROM scheduled_maintenances
         ORDER BY tbl ASC`
      );
      verifyTableCounts(counts.data, fixtureSnapshot);

      const schema = await engine.schema();
      const profile = await engine.profile(schema);
      verifyProfile(profile, fixtureSnapshot);

      for (const testCase of cases) {
        const result = await engine.execute(testCase.reference);
        const expected = testCase.expected(fixtureSnapshot);
        verifyResult(result, expected, testCase);
      }

      // Confirm every SUM(...) in reference SQL casts to BIGINT to prevent 32-bit overflow
      for (const testCase of cases) {
        const sums = testCase.reference.match(/SUM\s*\([^)]*\)/gi) ?? [];
        const bigintSums = testCase.reference.match(/CAST\s*\(\s*SUM\s*\([^)]*\)\s+AS\s+BIGINT\s*\)/gi) ?? [];
        expect(bigintSums).toHaveLength(sums.length);
      }
      const sla = await engine.execute(cases[0].reference);
      const updatesCol = sla.schema.find((col) => col.name === 'total_updates');
      const affectedCol = sla.schema.find((col) => col.name === 'total_affected_components');
      expect(updatesCol?.type).toBe('BIGINT');
      expect(affectedCol?.type).toBe('BIGINT');
      const maint = await engine.execute(cases[1].reference);
      expect(maint.schema.find((col) => col.name === 'total_updates')?.type).toBe('BIGINT');
    } finally {
      await engine.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('enforces exact integer/BIGINT/ordering assertions, 1e-9 float tolerance, and NULL vs 0 distinction', () => {
    const expected = [
      {
        impact: 'critical',
        incident_count: 2,
        total_updates: '2200000000',
        avg_duration_minutes: 45.5,
      },
      {
        impact: 'major',
        incident_count: 1,
        total_updates: '5',
        avg_duration_minutes: null,
      },
    ];
    const opts = {
      integerColumns: ['incident_count', 'total_updates'],
      floatColumns: ['avg_duration_minutes'],
    };

    // Exact match + BIGINT as number/string + float within 1e-9 passes
    expect(() =>
      verifyResult(
        {
          truncated: false,
          rowCount: 2,
          schema: [
            { name: 'impact', type: 'VARCHAR' },
            { name: 'incident_count', type: 'INTEGER' },
            { name: 'total_updates', type: 'BIGINT' },
            { name: 'avg_duration_minutes', type: 'DOUBLE' },
          ],
          data: [
            { impact: 'critical', incident_count: 2, total_updates: 2200000000, avg_duration_minutes: 45.5 + 5e-10 },
            { impact: 'major', incident_count: 1, total_updates: '5', avg_duration_minutes: null },
          ],
        },
        expected,
        opts
      )
    ).not.toThrow();

    // Float error > 1e-9 fails
    expect(() =>
      verifyResult(
        {
          truncated: false,
          data: [
            { impact: 'critical', incident_count: 2, total_updates: '2200000000', avg_duration_minutes: 45.5 + 1e-8 },
            { impact: 'major', incident_count: 1, total_updates: '5', avg_duration_minutes: null },
          ],
        },
        expected,
        opts
      )
    ).toThrow(/Floating-point mismatch/);

    // NULL vs 0 fails
    expect(() =>
      verifyResult(
        {
          truncated: false,
          data: [
            { impact: 'critical', incident_count: 2, total_updates: '2200000000', avg_duration_minutes: 45.5 },
            { impact: 'major', incident_count: 1, total_updates: '5', avg_duration_minutes: 0 },
          ],
        },
        expected,
        opts
      )
    ).toThrow(/Expected NULL/);

    // Truncated or empty results fail
    expect(() => verifyResult({ truncated: true, data: expected }, expected, opts)).toThrow(/truncated/);
    expect(() => verifyResult({ truncated: false, data: [] }, expected, opts)).toThrow(/no rows/);

    // Wrong row order fails
    expect(() => verifyResult({ truncated: false, data: [expected[1], expected[0]] }, expected, opts)).toThrow();

    // Padded whitespace integer strings and non-integer SQL types fail
    expect(() =>
      verifyResult(
        {
          truncated: false,
          data: [
            { impact: 'critical', incident_count: ' 2 ', total_updates: '2200000000', avg_duration_minutes: 45.5 },
            { impact: 'major', incident_count: 1, total_updates: '5', avg_duration_minutes: null },
          ],
        },
        expected,
        opts
      )
    ).toThrow(/Expected exact integer/);

    expect(() =>
      verifyResult(
        {
          truncated: false,
          schema: [
            { name: 'impact', type: 'VARCHAR' },
            { name: 'incident_count', type: 'VARCHAR' },
            { name: 'total_updates', type: 'BIGINT' },
            { name: 'avg_duration_minutes', type: 'DOUBLE' },
          ],
          data: expected,
        },
        expected,
        opts
      )
    ).toThrow(/Expected integer SQL type/);
  });
});
