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

  it.each([
    { header: true, all_varchar: true },
    { header: true, auto_detect: false, columns: { id: 'VARCHAR' } },
  ])('preserves distinct text IDs with %j', async (options) => {
    engine = new DuckDBEngine(getLLMConfig());
    await engine.load({ type: 'csv', options: { csv: 'id\n001\n1\n', options } });

    const rows = await engine.execute('SELECT id FROM data ORDER BY id');
    const count = await engine.execute('SELECT COUNT(DISTINCT id) AS n FROM data');
    expect.soft(rows.data).toEqual([{ id: '001' }, { id: '1' }]);
    expect(count.data).toEqual([{ n: 2 }]);
  });
});
