import { generateText, tool } from 'ai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { AVA } from '../../src';
import { compileSemanticQuery } from '../../src/duckdb/compiler';
import { languageModel } from '../../src/util/model';
import { getLLMConfig, skipLLMTests } from '../test-utils';

import type { Semantic } from '../../src';
import type { SemanticQuery } from '../../src/duckdb/compiler';

const field = (name: string, sql = name) => ({ name, expression: { sql } });
const model = {
  name: 'sales',
  datasets: [
    {
      name: 'orders',
      source: 'orders.data',
      primary_key: ['order_id'],
      fields: [
        field('order_id'),
        field('channel_id'),
        field('amount', 'gross - discount'),
        field('is_test'),
        field('paid_at', 'CAST(paid_at AS DATE)'),
      ],
      metrics: [
        { name: 'paid_gmv', expression: { sql: 'SUM(amount)' } },
        { name: 'order_count', expression: { sql: 'COUNT(source.order_id)' } },
      ],
    },
    {
      name: 'refunds',
      source: 'refunds.data',
      primary_key: ['refund_id'],
      fields: [field('refund_id'), field('order_id'), field('amount'), field('status')],
      metrics: [
        {
          name: 'refund_amount',
          expression: { sql: "COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0)" },
        },
      ],
    },
    {
      name: 'channels',
      source: 'channels.data',
      primary_key: ['id'],
      fields: [field('id'), field('channel', 'label')],
    },
  ],
  relationships: [
    { name: 'refund_order', from: 'refunds', to: 'orders', from_columns: ['order_id'], to_columns: ['order_id'] },
    { name: 'order_channel', from: 'orders', to: 'channels', from_columns: ['channel_id'], to_columns: ['id'] },
  ],
  metrics: [{ name: 'net_sales', expression: { sql: 'AGG(orders.paid_gmv) - AGG(refunds.refund_amount)' } }],
} satisfies NonNullable<Semantic['models']>[number];

const request: SemanticQuery = {
  dimensions: ['channels.channel'],
  metrics: ['orders.paid_gmv', 'refunds.refund_amount'],
  filters: [{ field: 'orders.is_test', value: false }],
  order_by: [{ ref: 'paid_gmv', direction: 'desc' }],
};

const expected = [
  { channel: 'online', paid_gmv: 100, refund_amount: 30 },
  { channel: 'store', paid_gmv: 50, refund_amount: 0 },
];

describe('DuckDB semantic compiler', () => {
  let ava: AVA;

  beforeEach(async () => {
    ava = new AVA({ llm: getLLMConfig() });
    await ava.source([
      {
        name: 'orders',
        type: 'json',
        options: {
          data: [
            {
              order_id: 'a',
              channel_id: 1,
              gross: 110,
              discount: 10,
              is_test: false,
              paid_at: '2026-04-05',
              source: 'app',
            },
            {
              order_id: 'b',
              channel_id: 2,
              gross: 50,
              discount: 0,
              is_test: false,
              paid_at: '2026-04-06',
              source: 'store',
            },
            {
              order_id: 'c',
              channel_id: 1,
              gross: 999,
              discount: 0,
              is_test: true,
              paid_at: '2026-04-07',
              source: 'app',
            },
          ],
        },
      },
      {
        name: 'refunds',
        type: 'json',
        options: {
          data: [
            { refund_id: 'a1', order_id: 'a', amount: 10, status: 'completed' },
            { refund_id: 'a2', order_id: 'a', amount: 20, status: 'completed' },
            { refund_id: 'a3', order_id: 'a', amount: 25, status: 'pending' },
            { refund_id: 'c1', order_id: 'c', amount: 40, status: 'completed' },
          ],
        },
      },
      {
        name: 'channels',
        type: 'json',
        options: {
          data: [
            { id: 1, label: 'online' },
            { id: 2, label: 'store' },
          ],
        },
      },
    ]);
  });

  afterEach(async () => {
    await ava.dispose();
  });

  it('aggregates each fact table before joining groups and keeps groups without refunds', async () => {
    const sql = compileSemanticQuery(model, request);
    expect((await ava.query(sql)).data).toEqual(expected);
    expect((await ava.query(compileSemanticQuery(model, { ...request, limit: 1 }))).data).toEqual(expected.slice(0, 1));
    expect((await ava.query(compileSemanticQuery(model, { ...request, dimensions: [] }))).data).toEqual([
      { paid_gmv: 150, refund_amount: 30 },
    ]);
  });

  it('groups by computed fields and applies row and result filters in their respective scopes', async () => {
    const sql = compileSemanticQuery(model, {
      dimensions: [{ field: 'orders.paid_at__month', alias: 'month' }],
      metrics: ['orders.order_count'],
      filters: [{ not: { field: 'orders.is_test', value: true } }, { field: 'order_count', operator: 'gt', value: 1 }],
    });
    expect((await ava.query(sql)).data).toEqual([{ month: '2026-04-01 00:00:00', order_count: 2 }]);
  });

  it('rejects unknown references, ambiguous paths and joins that would duplicate measures', () => {
    expect(() => compileSemanticQuery(model, { metrics: ['missing'] })).toThrow('Unknown semantic metric');
    expect(() => compileSemanticQuery(model, { metrics: ['net_sales'] })).toThrow('Model-scoped metric');
    expect(() => compileSemanticQuery(model, { metrics: ['orders.paid_gmv'], dimensions: ['refunds.status'] })).toThrow(
      'No many-to-one path'
    );
    const alternative = {
      ...model,
      relationships: [...model.relationships, { ...model.relationships[1], name: 'other_channel' }],
    };
    expect(() => compileSemanticQuery(alternative, request)).toThrow('Ambiguous many-to-one paths');
    expect(() => compileSemanticQuery(model, { ...request, limit: -1 })).toThrow('nonnegative');
  });

  it.skipIf(skipLLMTests)(
    'compiles and executes a structured query from a live model tool call',
    async () => {
      const result = await generateText({
        model: languageModel(getLLMConfig()),
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(45_000),
        prompt: `Call query to answer “排除测试订单，按渠道统计实付成交额和已完成退款额，按实付成交额降序排列。”
        Use the dimension channels.channel, metrics orders.paid_gmv and refunds.refund_amount, and boolean field orders.is_test.
        Use string references and sort by the selected metric.`,
        tools: {
          query: tool({
            description: 'Compile and run a structured query against the sales model',
            inputSchema: z.object({
              dimensions: z.array(z.string()),
              metrics: z.array(z.string()),
              filters: z.array(
                z.object({ field: z.string(), value: z.boolean(), operator: z.literal('eq').optional() })
              ),
              order_by: z.array(z.object({ ref: z.string(), direction: z.enum(['asc', 'desc']) })),
            }),
            execute: (query) => ava.query(compileSemanticQuery(model, query)),
          }),
        },
        toolChoice: { type: 'tool', toolName: 'query' },
      });
      expect(result.toolResults[0]).toMatchObject({ toolName: 'query', output: { data: expected } });
    },
    60_000
  );
});
