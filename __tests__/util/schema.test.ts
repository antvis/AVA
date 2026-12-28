import { describe, it, expect } from 'vitest';

import { extractDataSchema } from '../../src/util/schema';
import { schemaOutputSchema } from '../../src/contracts';

import type { Profile, Schema } from '../../src/types';

const schema: Schema = {
  models: [{ name: 'data', columns: [{ name: 'value', type: 'number' }], tableReference: { table: 'data' } }],
  relationships: [
    {
      name: 'fk:["data",["value"],"data",["value"]]',
      models: ['data', 'data'],
      joinType: 'MANY_TO_ONE',
      condition: '"data"."value" = "data"."value"',
    },
  ],
};
const profile: Profile = {
  models: schema.models.map((table) => ({
    name: table.name,
    metrics: { row_count: 2 },
    columns: table.columns.map((field) => ({
      name: field.name,
      properties: { logicalType: 'numeric' },
      metrics: { mean: null, min: 0, custom: [false, { example: 'a' }] },
    })),
  })),
};

describe('extractDataSchema', () => {
  it('infers scalar types, nullable fields and object values in input column order', () => {
    const data = [
      { name: 'A', amount: 10, flag: true, day: '2024-01-01', extra: { tag: 'x' }, empty: null },
      { name: 'B', amount: null, flag: 'false', day: '2024-01-02', extra: null, empty: '' },
    ];

    expect(extractDataSchema(data)).toEqual({
      models: [
        {
          name: 'data',
          tableReference: { table: 'data' },
          columns: [
            { name: 'name', type: 'string' },
            { name: 'amount', type: 'number' },
            { name: 'flag', type: 'boolean' },
            { name: 'day', type: 'date' },
            { name: 'extra', type: 'unknown' },
            { name: 'empty', type: 'string' },
          ],
        },
      ],
    });
  });

  it('does not infer non-date labels or ratios as dates while preserving standard date formats', () => {
    const data = [
      {
        product: 'Product 1',
        room: 'Room 2024',
        zone: 'PST 2024',
        label: '产品 1',
        sku: 'SKU-1',
        ratio: '3/4',
        range: '1-2',
        invalid: '2024-13-45',
        iso: '2024-01-01',
        month: '2024-01',
        timestamp: '2024-01-01T12:30:00Z',
        slash: '01/15/2024',
        clock: '01/15/2024 3:30 PM',
        dotted: '2024.01.15',
        named: 'Jan 15, 2024',
        rfc: 'Mon, 15 Jan 2024 00:00:00 GMT',
        printed: 'Mon Jan 15 2024 08:00:00 GMT+0800 (China Standard Time)',
      },
      {
        product: 'Product 2',
        room: 'Room 2025',
        zone: 'EST 2025',
        label: '产品 2',
        sku: 'SKU-2',
        ratio: '1/2',
        range: '3-5',
        invalid: '2024-02-01',
        iso: '2024-01-02',
        month: '2024-02',
        timestamp: '2024-01-02 08:00:00+08:00',
        slash: '2024/01/16',
        clock: '1/16/24 9:05 AM',
        dotted: '2024.01.16',
        named: '16 Jan 2024',
        rfc: 'Tue, 16 Jan 2024 00:00:00 EST',
        printed: 'Tue Jan 16 2024 08:00:00 GMT+0800 (China Standard Time)',
      },
    ];

    expect(extractDataSchema(data).models[0].columns).toEqual([
      { name: 'product', type: 'string' },
      { name: 'room', type: 'string' },
      { name: 'zone', type: 'string' },
      { name: 'label', type: 'string' },
      { name: 'sku', type: 'string' },
      { name: 'ratio', type: 'string' },
      { name: 'range', type: 'string' },
      { name: 'invalid', type: 'string' },
      { name: 'iso', type: 'date' },
      { name: 'month', type: 'date' },
      { name: 'timestamp', type: 'date' },
      { name: 'slash', type: 'date' },
      { name: 'clock', type: 'date' },
      { name: 'dotted', type: 'date' },
      { name: 'named', type: 'date' },
      { name: 'rfc', type: 'date' },
      { name: 'printed', type: 'date' },
    ]);
  });

  it('should handle empty data', () => {
    expect(extractDataSchema([])).toEqual({
      models: [{ name: 'data', columns: [], tableReference: { table: 'data' } }],
    });
  });
});

describe('schemaOutputSchema', () => {
  it('rejects independent profiles and accepts CLI schema output', () => {
    expect(() => schemaOutputSchema.parse(profile)).toThrow();
    expect(schemaOutputSchema.parse({ ...schema, language: 'javascript', instructions: 'Use data.' })).toEqual(schema);
    expect(schemaOutputSchema.parse({ models: [] })).toEqual({ models: [] });
  });

  it('checks field formats without verifying schema consistency', () => {
    const input = structuredClone(schema);
    input.models[0].columns[0].name = 'renamed';
    input.relationships![0].models[1] = 'not verified';
    expect(schemaOutputSchema.parse(input)).toEqual(input);
    expect(() => schemaOutputSchema.parse({ models: [{ ...schema.models[0], columns: 'invalid' }] })).toThrow();
    expect(() => schemaOutputSchema.parse({ models: [{ ...schema.models[0], tableReference: undefined }] })).toThrow();
  });
});
