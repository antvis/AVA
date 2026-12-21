/**
 * Unit tests for src/duckdb/loaders/csv.ts
 */

import { describe, it, expect, afterEach } from 'vitest';

import { DuckDBEngine } from '../../../src/duckdb/engine';
import { getLLMConfig } from '../../test-utils';

describe('loaders/csv', () => {
  let engine: DuckDBEngine | null = null;

  afterEach(async () => {
    await engine?.dispose();
    engine = null;
  });

  it('registers CSV content as a queryable view', async () => {
    engine = new DuckDBEngine(getLLMConfig());
    await engine.load({ type: 'csv', options: { csv: 'name,age\nAlice,30\nBob,25' } });

    const rows = await engine.execute('SELECT * FROM "data"');
    expect(rows.data).toEqual([
      { name: 'Alice', age: 30 },
      { name: 'Bob', age: 25 },
    ]);
  });

  it('preserves leading zeros for an all_varchar inline CSV (#1191)', async () => {
    engine = new DuckDBEngine(getLLMConfig());
    await engine.load({
      type: 'csv',
      options: {
        csv: 'id\n001\n1\n',
        options: { header: true, all_varchar: true },
      },
    });

    const rows = await engine.execute('SELECT id FROM "data" ORDER BY id');
    expect(rows.data.map((row: any) => row.id)).toEqual(['001', '1']);

    const count = await engine.execute('SELECT COUNT(DISTINCT id) AS n FROM "data"');
    expect(Number((count.data[0] as any).n)).toBe(2);
  });

  it('preserves leading zeros with an explicit VARCHAR column (#1191)', async () => {
    engine = new DuckDBEngine(getLLMConfig());
    await engine.load({
      type: 'csv',
      options: {
        csv: 'id\n001\n1\n',
        options: { header: true, auto_detect: false, columns: { id: 'VARCHAR' } },
      },
    });

    const rows = await engine.execute('SELECT id FROM "data" ORDER BY id');
    expect(rows.data.map((row: any) => row.id)).toEqual(['001', '1']);

    const count = await engine.execute('SELECT COUNT(DISTINCT id) AS n FROM "data"');
    expect(Number((count.data[0] as any).n)).toBe(2);
  });
});
