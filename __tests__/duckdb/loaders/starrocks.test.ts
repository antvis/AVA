import { describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { loadStarRocks } from '../../../src/duckdb/loaders/starrocks';

const options = { host: '127.0.0.1', database: 'ava_starrocks_test' };

it.each([
  [undefined, 9030],
  [19030, 19030],
])('attaches StarRocks read-only with port %s resolved to %s', async (port, expected) => {
  const source = await loadStarRocks({ ...options, port });
  const conn = {
    run: vi.fn().mockResolvedValue(undefined),
    runAndReadAll: vi.fn().mockResolvedValue({ getRowObjectsJson: () => [] }),
  };
  await source.register(conn);
  expect(conn.run.mock.calls.map(([sql]) => sql)).toEqual([
    'INSTALL mysql',
    'LOAD mysql',
    'SET mysql_enable_transactions = false',
    `ATTACH 'host=127.0.0.1 port=${expected} database=ava_starrocks_test' AS "starrocks_source" (TYPE mysql, READ_ONLY)`,
  ]);
  await source.getSchema(conn);
  const sql = conn.runAndReadAll.mock.calls[1][0];
  expect(sql).toContain('information_schema.COLUMNS');
  expect(sql).not.toContain('CHARACTER SET');
});

it.each(['mysql', 'seekdb'] as const)('protects %s transaction settings in either loading order', async (type) => {
  const ava = new AVA({ llm: { model: 'unused' } });
  const starrocks = { type: 'starrocks' as const, options };
  const other = { type, options };
  try {
    await expect(ava.source([starrocks, other])).rejects.toThrow('different transaction settings');
    await expect(ava.source([other, starrocks])).rejects.toThrow('different transaction settings');
  } finally {
    await ava.dispose();
  }
});

// Seed __tests__/datasets/starrocks/init.sql and set AVA_STARROCKS_TEST_PORT to the FE query port.
describe.skipIf(!process.env.AVA_STARROCKS_TEST_PORT)('loaders/starrocks', () => {
  it('discovers keys, queries and profiles real tables with a SELECT-only user', async () => {
    const ava = new AVA({ llm: { model: 'unused' } });
    try {
      await ava.source({
        type: 'starrocks',
        options: {
          ...options,
          port: Number(process.env.AVA_STARROCKS_TEST_PORT),
          user: 'ava_test',
          password: 'ava_test_password',
        },
      });
      const { models } = await ava.schema();
      expect(models.find((m) => m.name === 'customers')?.primaryKey).toBe('id');
      expect(models.find((m) => m.name === 'orders')?.primaryKey).toBeUndefined();
      expect((await ava.query('SELECT sum(amount) AS total FROM orders')).data).toEqual([{ total: 100 }]);
      const result = await ava.query(
        "SELECT readonly, current_setting('mysql_enable_transactions') AS tx FROM duckdb_databases() WHERE type = 'mysql'"
      );
      expect(result.data).toEqual([{ readonly: true, tx: false }]);
      const orders = (await ava.profile()).models.find((m) => m.name === 'orders');
      expect(orders?.metrics.row_count).toBe(3);
      expect(orders?.columns.find((c) => c.name === 'id')?.metrics.max).toBe(3);
      expect(orders?.columns.find((c) => c.name === 'city')?.metrics.distinct_count).toBe(2);
      expect(orders?.columns.find((c) => c.name === 'city')?.metrics.null_count).toBe(1);
      expect(orders?.columns.find((c) => c.name === 'amount')?.metrics.max).toBe(66);
    } finally {
      await ava.dispose();
    }
  }, 30000);
});
