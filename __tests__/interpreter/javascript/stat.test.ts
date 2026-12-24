/**
 * Unit tests for src/interpreter/javascript/stat.ts
 */

import { describe, it, expect } from 'vitest';

import { stat } from '../../../src/interpreter/javascript/stat';

const data = [
  { region: 'east', revenue: 100 },
  { region: 'east', revenue: 200 },
  { region: 'west', revenue: 300 },
];

describe('interpreter/javascript/stat', () => {
  it('groupBy groups rows by key', () => {
    const grouped = stat.groupBy(data, 'region');
    expect(grouped.east).toHaveLength(2);
    expect(grouped.west).toHaveLength(1);
  });

  it('groups labels that are also object method names', () => {
    const rows = [{ name: 'toString' }, { name: 'constructor' }, { name: 'toString' }];
    const grouped = stat.groupBy(rows, 'name');

    expect(grouped.toString).toEqual([rows[0], rows[2]]);
    expect(grouped.constructor).toEqual([rows[1]]);
    expect(Object.getPrototypeOf(grouped)).toBe(Object.prototype);
  });

  it('computes aggregations', () => {
    expect(stat.sum(data, 'revenue')).toBe(600);
    expect(stat.avg(data, 'revenue')).toBe(200);
    expect(stat.max(data, 'revenue')).toBe(300);
    expect(stat.min(data, 'revenue')).toBe(100);
    expect(stat.count(data)).toBe(3);
    expect(stat.median(data, 'revenue')).toBe(200);
    expect(stat.distinct(data, 'region')).toEqual(['east', 'west']);
  });

  it('computes extrema beyond the JavaScript function argument limit', () => {
    const rows = Array.from({ length: 250_000 }, (_, value) => ({ value: value + 1 }));
    expect(stat.max(rows, 'value')).toBe(250_000);
    expect(stat.min(rows, 'value')).toBe(1);
    expect(stat.max([{ value: '-3' }, { value: -5 }], 'value')).toBe(-3);
    expect(stat.min([{ value: 3 }, {}], 'value')).toBe(0);
    expect(stat.max([], 'value')).toBe(0);
    expect(stat.min([], 'value')).toBe(0);
  });

  it('sortBy sorts rows', () => {
    const sorted = stat.sortBy(data, 'revenue', 'desc');
    expect(sorted[0].revenue).toBe(300);
  });

  it('first/last return boundary elements', () => {
    expect(stat.first(data).revenue).toBe(100);
    expect(stat.last(data).revenue).toBe(300);
  });
});
