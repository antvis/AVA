import { describe, expect, it } from 'vitest';

import { buildDataModel, stringifyDataModel, dataModelInputSchema } from '../../src/util/data-model';
import { dataModelStructure } from '../../src/contracts/shared/data-model';
import { semanticOutputSchema, profileOutputSchema } from '../../src/contracts';

import type { DataModel, Profile, Schema, Semantic } from '../../src/types';

const semantic = {
  models: [
    {
      name: 'sales',
      description: 'Sales definitions',
      datasets: [
        {
          name: 'orders',
          source: 'sales.public.raw_orders',
          fields: [{ name: 'amount', expression: { sql: 'amount' }, datatype: 'Decimal' }],
          metrics: [{ name: 'total', expression: { sql: 'SUM(amount)' } }],
        },
      ],
      metrics: [{ name: 'gross', expression: { sql: 'AGG(orders.total)' } }],
    },
    {
      name: 'support',
      datasets: [{ name: 'orders', source: 'SELECT order_id FROM tickets' }],
    },
  ],
} satisfies Semantic;

describe('stringifyDataModel', () => {
  it('includes physical structure, profiling observations, and separately scoped semantic definitions', () => {
    const model: DataModel = {
      models: [
        {
          name: 'orders',
          tableReference: { catalog: 'sales', schema: 'public', table: 'raw_orders' },
          primaryKey: 'id',
          columns: [{ name: 'amount', type: 'DOUBLE', notNull: true, logicalType: 'numeric', metrics: { min: 0 } }],
          metrics: { row_count: 42 },
        },
      ],
      relationships: [
        {
          name: 'order_customer',
          models: ['orders', 'customers'],
          joinType: 'MANY_TO_ONE',
          condition: 'orders.id = customers.id',
        },
      ],
      views: [{ name: 'recent', statement: 'SELECT * FROM orders WHERE id > 0' }],
      semantic,
    };
    const original = structuredClone(model);
    const text = stringifyDataModel(model);
    expect(text).toMatchSnapshot();
    expect(text).toContain('### Model: orders');
    expect(text).toContain('raw&#95;orders');
    expect(text).toContain('amount (DOUBLE) NOT NULL');
    expect(text).toContain('| logicalType | numeric |');
    expect(text).toContain('| row&#95;count | 42 |');
    expect(text).toContain('| min | 0 |');
    expect(text).toContain('orders → customers (MANY&#95;TO&#95;ONE)');
    expect(text).toContain('### View: recent');
    expect(text).toContain('### Semantic Model: sales');
    expect(text).toContain('Sales definitions');
    expect(text).toContain('AGG(orders.total)');
    expect(text).toContain('### Semantic Model: support');
    expect(text).toContain('SELECT order&#95;id FROM tickets');
    expect(model).toEqual(original);
  });

  it('renders an empty set of models and escapes markdown in names and metadata', () => {
    expect(stringifyDataModel({ models: [] })).toBe('# Data Model');
    const text = stringifyDataModel({
      models: [{ name: 'a|b\n# heading', tableReference: { table: 'a|b' }, columns: [] }],
      views: [{ name: 'v|1', statement: "SELECT 'a|b'\rFROM data" }],
    });
    expect(text).toContain('### Model: a&#124;b<br># heading');
    expect(text).toContain("SELECT 'a&#124;b'<br>FROM data");
  });
});

describe('dataModelStructure', () => {
  it('requires physical models and rejects the old fields at every level', () => {
    const table = { name: 'orders', tableReference: { table: 'orders' }, columns: [] };
    expect(dataModelStructure.parse({ models: [table], semantic })).toEqual({ models: [table], semantic });
    for (const value of [
      {},
      { models: [], cubes: [] },
      { models: [], properties: {} },
      { models: [], description: 'Legacy' },
      { models: [{ ...table, refSql: 'SELECT 1' }] },
      { models: [{ ...table, properties: {} }] },
      { models: [{ ...table, columns: [{ name: 'id', type: 'INTEGER', properties: { logicalType: 'numeric' } }] }] },
    ])
      expect(() => dataModelStructure.parse(value)).toThrow();
  });
});

describe('semanticOutputSchema', () => {
  it('accepts a cleared state and preserves portable and dialect-specific expressions', () => {
    expect(semanticOutputSchema.parse({})).toEqual({});
    const value = {
      models: [
        {
          name: 'sales',
          datasets: [
            {
              name: 'orders',
              source: 'data',
              fields: [
                {
                  name: 'amount',
                  expression: { dialects: [{ dialect: 'DUCKDB', expression: 'amount::DECIMAL' }] },
                  ai_context: { synonyms: ['cost'], owner: 'sales' },
                },
              ],
            },
          ],
        },
      ],
    };
    expect(semanticOutputSchema.parse(value)).toEqual(value);
    expect(semanticOutputSchema.parse(value).models).not.toBe(value.models);
  });

  it.each([
    { models: [] },
    { models: [{ name: 'sales', datasets: [] }] },
    { models: [{ name: 'sales', datasets: [{ name: 'orders', source: '' }] }] },
    {
      models: [
        { name: 'sales', datasets: [{ name: 'orders', source: 'data', fields: [{ name: 'id', expression: {} }] }] },
      ],
    },
    {
      models: [
        {
          name: 'sales',
          datasets: [{ name: 'orders', source: 'data', fields: [{ name: 'id', expression: { dialects: [] } }] }],
        },
      ],
    },
    { cubes: [] },
    { properties: {} },
    { version: '0.3.0.dev0', name: 'sales', datasets: [{ name: 'orders', source: 'data' }] },
  ])('rejects invalid aggregate input %#', (value) => {
    expect(() => semanticOutputSchema.parse(value)).toThrow();
    expect(() => buildDataModel({ schema: { models: [] }, semantic: value as Semantic })).toThrow();
  });
});

describe('buildDataModel', () => {
  const schema: Schema = {
    models: [
      {
        name: 'orders',
        tableReference: { catalog: 'sales', schema: 'public', table: 'raw_orders' },
        primaryKey: ['id', 'customer_id'],
        uniqueKeys: ['id'],
        columns: [
          { name: 'id', type: 'INTEGER', notNull: true },
          { name: 'customer_id', type: 'INTEGER' },
          { name: 'amount', type: 'DOUBLE', notNull: false },
        ],
      },
      {
        name: 'customers',
        tableReference: { catalog: 'sales', schema: 'public', table: 'customers' },
        primaryKey: 'id',
        columns: [{ name: 'id', type: 'INTEGER', notNull: true }],
      },
    ],
    relationships: [
      {
        name: 'order_customer',
        models: ['orders', 'customers'],
        joinType: 'MANY_TO_ONE',
        condition: 'orders.customer_id = customers.id',
      },
    ],
    views: [{ name: 'large_orders', statement: 'SELECT * FROM raw_orders WHERE amount > 100' }],
  };

  const profile: Profile = {
    models: [
      {
        name: 'customers',
        metrics: {},
        columns: [{ name: 'id', metrics: { distinct_count: 0 }, properties: { logicalType: 'numeric' } }],
      },
      {
        name: 'orders',
        metrics: { row_count: 0 },
        columns: [
          {
            name: 'amount',
            metrics: { min: null, max: 0, top_values: [], custom: [{ value: false, count: 1 }] },
            properties: { logicalType: 'numeric' },
          },
          { name: 'id', metrics: { distinct_count: 1 }, properties: { logicalType: 'numeric' } },
        ],
      },
    ],
  };

  it('matches observations by model and column names while preserving schema order and structure', () => {
    const result = buildDataModel({ schema, profile });

    expect(result).toEqual({
      ...schema,
      models: [
        {
          ...schema.models[0],
          metrics: { row_count: 0 },
          columns: [
            {
              name: 'id',
              type: 'INTEGER',
              notNull: true,
              metrics: { distinct_count: 1 },
              logicalType: 'numeric',
            },
            { name: 'customer_id', type: 'INTEGER' },
            {
              name: 'amount',
              type: 'DOUBLE',
              notNull: false,
              metrics: { min: null, max: 0, top_values: [], custom: [{ value: false, count: 1 }] },
              logicalType: 'numeric',
            },
          ],
        },
        {
          ...schema.models[1],
          metrics: {},
          columns: [
            {
              name: 'id',
              type: 'INTEGER',
              notNull: true,
              metrics: { distinct_count: 0 },
              logicalType: 'numeric',
            },
          ],
        },
      ],
    });
  });

  it('accepts absent, empty and partial profiles without inventing observations', () => {
    expect(buildDataModel({ schema })).toEqual(schema);
    expect(buildDataModel({ schema, profile: { models: [] } })).toEqual(schema);
    expect(buildDataModel({ schema: { models: [] } })).toEqual({ models: [] });

    const result = buildDataModel({ schema, profile: { models: [profile.models[0]] } });

    expect(result).toEqual({
      ...schema,
      models: [
        schema.models[0],
        {
          ...schema.models[1],
          metrics: {},
          columns: [
            {
              name: 'id',
              type: 'INTEGER',
              notNull: true,
              metrics: { distinct_count: 0 },
              logicalType: 'numeric',
            },
          ],
        },
      ],
    });
  });

  it('accepts an in-memory source without inventing a catalog or schema', () => {
    const input: Schema = {
      models: [{ name: 'data', tableReference: { table: 'data' }, columns: [] }],
    };

    expect(buildDataModel({ schema: input })).toEqual(input);
  });

  it('keeps logical definitions separate and snapshots all semantic inputs', () => {
    const definitions = structuredClone(semantic);
    const result = buildDataModel({ schema, profile, semantic: definitions });

    expect(result.models.map((table) => table.name)).toEqual(['orders', 'customers']);
    expect(result.models[0].columns.map((column) => column.name)).toEqual(['id', 'customer_id', 'amount']);
    expect(result.relationships).toEqual(schema.relationships);
    expect(result.views).toEqual(schema.views);
    expect(result.semantic).toEqual(semantic);

    result.semantic!.models[0].datasets[0].source = 'changed';
    expect(definitions).toEqual(semantic);
    expect(buildDataModel({ schema, semantic: {} })).toEqual(schema);
  });

  it('rejects duplicate models and names shared by fields and metrics in a single dataset', () => {
    const definitions = structuredClone(semantic);
    definitions.models.push(definitions.models[0]);
    expect(() => buildDataModel({ schema, semantic: definitions })).toThrow('Duplicate semantic model');
    definitions.models.pop();

    const dataset = definitions.models[0].datasets[0];
    dataset.metrics![0].name = dataset.fields![0].name;
    expect(() => buildDataModel({ schema, semantic: definitions })).toThrow('Duplicate semantic field or metric');
  });

  it('does not mutate or retain nested references to either input', () => {
    const structure = structuredClone(schema);
    const observations = structuredClone(profile);
    const result = buildDataModel({ schema: structure, profile: observations });

    expect(structure).toEqual(schema);
    expect(observations).toEqual(profile);

    result.models[0].tableReference.table = 'changed';
    (result.models[0].primaryKey as string[]).push('amount');
    result.models[0].columns[2].metrics.custom[0].value = true;
    result.models[0].columns[2].logicalType = 'unknown';
    result.relationships[0].models.reverse();
    result.views[0].statement = 'SELECT 1';

    expect(structure).toEqual(schema);
    expect(observations).toEqual(profile);
  });

  it('rebuilds from the current profile without retaining previous observations', () => {
    buildDataModel({ schema, profile });
    const result = buildDataModel({
      schema,
      profile: { models: [{ name: 'orders', metrics: { row_count: 10 }, columns: [] }] },
    });

    expect(result).toEqual({
      ...schema,
      models: [{ ...schema.models[0], metrics: { row_count: 10 } }, schema.models[1]],
    });
  });

  it.each<[string, Profile]>([
    ['model', { models: [{ name: 'missing', metrics: {}, columns: [] }] }],
    [
      'column',
      {
        models: [
          {
            name: 'orders',
            metrics: {},
            columns: [{ name: 'missing', metrics: {}, properties: { logicalType: 'unknown' } }],
          },
        ],
      },
    ],
  ])('rejects an unknown profile %s', (kind, input) => {
    expect(() => buildDataModel({ schema, profile: input })).toThrow(`Unknown profile ${kind}`);
  });

  it.each(['schema model', 'schema column', 'profile model', 'profile column'])('rejects a duplicate %s', (kind) => {
    const structure = structuredClone(schema);
    const observations = structuredClone(profile);

    if (kind === 'schema model') structure.models.push(structure.models[0]);
    if (kind === 'schema column') structure.models[0].columns.push(structure.models[0].columns[0]);
    if (kind === 'profile model') observations.models.push(observations.models[0]);
    if (kind === 'profile column') observations.models[0].columns.push(observations.models[0].columns[0]);

    expect(() => buildDataModel({ schema: structure, profile: observations })).toThrow(`Duplicate ${kind}`);
  });

  it.each([Infinity, NaN, undefined, BigInt(1), () => 1])('rejects non-JSON profile values: %s', (value) => {
    const input = structuredClone(profile);
    input.models[0].metrics.invalid = value as never;

    expect(() => buildDataModel({ schema, profile: input })).toThrow();
  });

  it('rejects inputs that cross field ownership boundaries', () => {
    expect(() => buildDataModel({ schema: { ...schema, metrics: {} } as Schema })).toThrow();

    const input = structuredClone(profile);
    Object.assign(input.models[0].columns[0], { type: 'VARCHAR' });

    expect(() => buildDataModel({ schema, profile: input })).toThrow();
  });
});

describe('profile contract boundaries', () => {
  const profile = {
    models: [
      {
        name: 'data',
        metrics: {},
        columns: [{ name: 'value', metrics: {}, properties: { logicalType: 'numeric' as const } }],
      },
    ],
  };
  it('preserves the public projection while assembly rejects unsupported nested fields', () => {
    const input = structuredClone(profile);
    Object.assign(input.models[0].columns[0].properties, { unsupported: true });
    expect(profileOutputSchema.parse(input)).toEqual(profile);
    expect(() => dataModelInputSchema.parse({ schema: { models: [] }, profile: input })).toThrow();
  });
  it('keeps assembly model and column names nonempty', () => {
    for (const field of [profile.models[0], profile.models[0].columns[0]]) {
      const original = field.name;
      field.name = '';
      expect(() => dataModelInputSchema.parse({ schema: { models: [] }, profile })).toThrow();
      field.name = original;
    }
  });
});
