import { describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { seekdbSourceSchema } from '../../../src/contracts/source/seekdb';
import { loadSeekDB } from '../../../src/duckdb/loaders/seekdb';

it.each([
  [undefined, 2881],
  [12881, 12881],
])('attaches seekdb read-only with port %s resolved to %s', async (port, expectedPort) => {
  const { options } = seekdbSourceSchema.parse({
    type: 'seekdb',
    options: { host: '127.0.0.1', database: 'sales', port },
  });
  const source = await loadSeekDB(options);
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

// Seed __tests__/datasets/seekdb/init.sql and set AVA_SEEKDB_TEST_PORT to the instance's SQL port.
describe.skipIf(!process.env.AVA_SEEKDB_TEST_PORT)('loaders/seekdb', () => {
  it('loads native metadata and profiles a seekdb source joined with local rows', async () => {
    const ava = new AVA({ llm: { model: 'unused' } });
    const options = {
      host: '127.0.0.1',
      port: Number(process.env.AVA_SEEKDB_TEST_PORT),
      database: 'ava_seekdb_test',
      user: 'ava_test',
      password: 'ava_test_password',
    };

    try {
      await ava.source([
        { type: 'seekdb', name: 'sales', options },
        { type: 'json', name: 'tags', options: { data: [{ order_id: 1001, label: 'gift' }] } },
      ]);
      const schema = await ava.schema();
      expect(schema.models.find(({ name }) => name === 'sales.orders')).toMatchObject({
        primaryKey: 'id',
        columns: expect.arrayContaining([expect.objectContaining({ name: 'status', type: "enum('pending','paid')" })]),
      });
      expect(schema.relationships).toContainEqual(
        expect.objectContaining({ models: ['sales.orders', 'sales.customers'], joinType: 'MANY_TO_ONE' })
      );

      const result = await ava.query(
        `SELECT t.label, SUM(o.amount) AS total
         FROM sales.orders o JOIN tags.data t ON o.id = t.order_id
         WHERE o.status = 'paid' GROUP BY t.label`
      );
      expect(result.data).toEqual([{ label: 'gift', total: 19.9 }]);
      const labels = await ava.query('SELECT "state label" AS label FROM sales.labels ORDER BY id');
      expect(labels.data).toEqual([{ label: '' }, { label: 'Paid' }, { label: '等待' }, { label: null }]);
      const setting = await ava.query("SELECT current_setting('mysql_enable_filter_pushdown') AS enabled");
      expect(setting.data).toEqual([{ enabled: true }]);

      const { models } = await ava.profile();
      const orders = models.find(({ name }) => name === 'sales.orders');
      expect(orders?.metrics).toEqual({ row_count: 2 });
      expect(orders?.columns.find(({ name }) => name === 'id')).toMatchObject({
        properties: { logicalType: 'numeric' },
        metrics: { mean: 1001.5 },
      });
      expect(orders?.columns.find(({ name }) => name === 'customer_id')).toMatchObject({
        properties: { logicalType: 'numeric' },
        metrics: { distinct_count: 2 },
      });
      expect(orders?.columns.find(({ name }) => name === 'placed_at')).toMatchObject({
        properties: { logicalType: 'date' },
        metrics: { min: Date.UTC(2024, 2, 1, 9, 0, 0, 123) },
      });
      expect(orders?.columns.find(({ name }) => name === 'expedited')).toMatchObject({
        properties: { logicalType: 'boolean' },
        metrics: { distinct_count: 2 },
      });
      expect(
        models.find(({ name }) => name === 'sales.customers')?.columns.find(({ name }) => name === 'name')
      ).toMatchObject({
        properties: { logicalType: 'string' },
        metrics: { distinct_count: 2 },
      });
    } finally {
      await ava.dispose();
    }
  }, 30000);
});
