/**
 * Unit tests for src/duckdb/loaders/index.ts
 */

import { describe, it, expect, afterEach, vi } from 'vitest';

import { sourceInputSchema } from '../../../src/contracts';
import { loadSource } from '../../../src/duckdb/loaders';
import { getLLMConfig } from '../../test-utils';

import type { LoadedSource } from '../../../src/types';

describe('loaders/index', () => {
  let source: LoadedSource | null = null;

  afterEach(async () => {
    await source?.cleanup();
    source = null;
  });

  it('dispatches json source to a registerable source', async () => {
    source = await loadSource({ type: 'json', options: { data: [{ a: 1 }] } }, getLLMConfig());

    expect(typeof source.register).toBe('function');
    expect(typeof source.getSchema).toBe('function');
    expect(typeof source.cleanup).toBe('function');
  });

  it('dispatches mongodb source to a registerable source', async () => {
    source = await loadSource(
      { type: 'mongodb', options: { connection: 'host=localhost port=27017', database: 'sales' } },
      getLLMConfig()
    );

    expect(typeof source.register).toBe('function');
    expect(typeof source.getSchema).toBe('function');
    expect(typeof source.cleanup).toBe('function');
  });

  it.each([
    [undefined, 2881],
    [12881, 12881],
  ])('attaches seekdb read-only with port %s resolved to %s', async (port, expectedPort) => {
    const config = sourceInputSchema.parse({ type: 'seekdb', options: { host: '127.0.0.1', database: 'sales', port } });
    source = await loadSource(config, getLLMConfig());
    const conn = {
      run: vi.fn().mockResolvedValue(undefined),
      runAndReadAll: vi.fn().mockResolvedValue({
        getRowObjectsJson: () => [
          { table_name: 'customers', enum_column: null },
          { table_name: 'orders', enum_column: 'order "state"' },
        ],
      }),
    };

    await source.register(conn);

    expect(conn.run).toHaveBeenCalledWith(
      `ATTACH 'host=127.0.0.1 port=${expectedPort} database=sales' AS "seekdb_source" (TYPE mysql, READ_ONLY)`
    );
    expect(conn.run).toHaveBeenCalledWith(
      'CREATE OR REPLACE VIEW "customers" AS SELECT * FROM "seekdb_source"."sales"."customers"'
    );
    expect(conn.run).toHaveBeenCalledWith(
      'CREATE OR REPLACE VIEW "orders" AS SELECT * REPLACE (format(\'{}\', "order ""state""") AS "order ""state""") ' +
        'FROM "seekdb_source"."sales"."orders"'
    );
  });
});
