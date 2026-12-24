/**
 * Unit tests for src/interpreter/javascript/loaders/csv.ts
 */

import { describe, it, expect } from 'vitest';

import { loadCSV } from '../../../../src/interpreter/javascript/loaders/csv';

describe('interpreter/javascript/loaders/csv', () => {
  it('strips a leading UTF-8 BOM before parsing the first quoted header', async () => {
    const rows = await loadCSV({ csv: '\uFEFF"city",value\r\n"北\uFEFF京",3' });
    expect(rows).toEqual([{ city: '北\uFEFF京', value: 3 }]);
  });

  it('does not include a BOM in an unquoted column name', async () => {
    const rows = await loadCSV({ csv: '\uFEFFid,name\n1,Alice' });
    expect(rows).toEqual([{ id: 1, name: 'Alice' }]);
  });

  it('parses CSV content into rows with type casting', async () => {
    const rows = await loadCSV({ csv: 'name,age\nAlice,30\nBob,25' });
    expect(rows).toEqual([
      { name: 'Alice', age: 30 },
      { name: 'Bob', age: 25 },
    ]);
  });
});
