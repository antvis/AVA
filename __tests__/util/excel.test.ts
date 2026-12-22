import { describe, expect, it } from 'vitest';

import { excelRange } from '../../src/util/excel';

describe('excelRange', () => {
  it('normalizes mixed-case columns across the Z to AA boundary', () => {
    expect(excelRange('z9:aA10')).toEqual({
      firstColumn: 'Z',
      lastColumn: 'AA',
      firstRow: 9,
      lastRow: 10,
    });
  });

  it('accepts the last worksheet cell as a single-cell range', () => {
    expect(excelRange('XFD1048576:XFD1048576')).toEqual({
      firstColumn: 'XFD',
      lastColumn: 'XFD',
      firstRow: 1048576,
      lastRow: 1048576,
    });
  });

  it.each(['AA9:Z10', 'A10:B9', 'A1:XFE1', 'A1:A1048577'])('rejects reversed or out-of-bounds range %s', (range) => {
    expect(() => excelRange(range)).toThrow(/reversed or outside worksheet bounds/i);
  });

  it('rejects row zero as an invalid A1 rectangle', () => {
    expect(() => excelRange('A0:B1')).toThrow(/A1 rectangle/i);
  });
});
