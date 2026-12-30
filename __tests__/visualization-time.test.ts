import { describe, expect, it } from 'vitest';

import { declarationSchema } from '../src/contracts/visualization-declaration';
import { transform } from '../src/contracts/visualization-transform';
import { bindVisualization } from '../src/visualization/binding';
import { transformRows } from '../src/visualization/transform';

import type { Row } from '../src/visualization/transform';

function table(rows: Row[], ...steps: unknown[]) {
  const declaration = declarationSchema('table').parse({ type: 'table', data: { transform: steps } });
  const spec = bindVisualization(rows, declaration);
  if (spec.chartType !== 'table') throw new Error('Expected a table');
  return spec.config.data;
}

describe('calendar and time differences', () => {
  const months = { type: 'derive', op: 'dateDiff', fields: ['now', 'since'], unit: 'month', as: 'age' };
  const minutes = { ...months, unit: 'minute' };

  it('subtracts calendar months rather than rounding elapsed days, retaining the sign and real zero', () => {
    const rows = [
      { since: '2023-12-31', now: '2024-02-01' },
      { since: '2024-02', now: '2024-02-29' },
      { since: '2024-03-01T00:00:00+08:00', now: '2024-02-29' },
      { since: '01', now: '08' },
      { since: '12', now: '01' },
    ];
    expect(table(rows, months).map((d) => d.age)).toEqual([2, 0, -1, 7, -11]);
  });

  it('compares clocks, calendar dates and zoned instants without relying on the host time zone', () => {
    const rows = [
      { since: '09:50', now: '10:03' },
      { since: '09:50', now: '09:40' },
      { since: '2024-02-28', now: '2024-03-01' },
      { since: '2024-03-10T01:30', now: '2024-03-10T03:30' },
      { since: '2024-03-10T01:30-05:00', now: '2024-03-10T03:30-04:00' },
      { since: '2024-12-31T23:59:30Z', now: '2025-01-01T01:00+01:00' },
    ];
    expect(table(rows, minutes).map((d) => d.age)).toEqual([13, -10, 2880, 120, 60, 0.5]);
  });

  it('rejects mismatched bases, invalid dates and unsupported options at the declared step', () => {
    for (const since of ['13', '00', '2023-02-29', '2024-01-32', '01', '2024-04-00', 3, null]) {
      expect(() => table([{ since, now: '2024-01' }], months)).toThrow('data.transform[0].fields[1]');
    }
    for (const since of ['24:00', '09:60', '9am', '2024-02-28T00:00', '2024-02-28T00:00Z', '00:00.5']) {
      expect(() => table([{ since, now: '10:00' }], minutes)).toThrow('data.transform[0].fields[1]');
    }
    expect(() => table([{ since: '2025-01-01T00:00Z', now: '2025-01-01T01:00' }], minutes)).toThrow(/incompatible/);
    expect(transform.safeParse({ ...months, unit: 'quarters' }).success).toBe(false);
    expect(transform.safeParse({ ...months, fields: ['now'] }).success).toBe(false);
  });
});

describe('half-open interval intersections', () => {
  const step = { type: 'overlap', groupBy: ['site', 'room'], label: 'id', start: 'from', end: 'to' };
  const session = (id: string, from: string, to: string, room: string | number = 1) => ({
    site: 'X',
    room,
    id,
    from,
    to,
  });

  it('returns each qualifying pair once, including ties and containment, without joining groups or touching boundaries', () => {
    const rows = [
      session('C', '10:20', '11:00'),
      session('A', '10:00', '11:00'),
      session('B', '10:20', '10:40'),
      session('D', '11:00', '11:30'),
      session('E', '10:30', '10:30'),
      session('F', '10:00', '10:30', '1'),
      { ...session('G', '10:00', '11:00'), site: 'Y' },
    ];
    const before = structuredClone(rows);
    expect(table(rows, step)).toEqual([
      { site: 'X', room: 1, left: 'A', right: 'C', start: '10:20', end: '11:00', minutes: 40 },
      { site: 'X', room: 1, left: 'A', right: 'B', start: '10:20', end: '10:40', minutes: 20 },
      { site: 'X', room: 1, left: 'C', right: 'B', start: '10:20', end: '10:40', minutes: 20 },
    ]);
    expect(rows).toEqual(before);
  });

  it('preserves the original endpoint labels across midnight and different ISO offsets', () => {
    const rows = [
      { id: 1, t: { a: '2026-01-01T23:45Z', b: '2026-01-02T01:00Z' } },
      { id: 2, t: { a: '2026-01-02T00:50+01:00', b: '2026-01-02T01:20Z' } },
    ];
    expect(table(rows, { ...step, groupBy: [], start: ['t', 'a'], end: ['t', 'b'] })).toEqual([
      { left: 1, right: 2, start: rows[1].t.a, end: rows[0].t.b, minutes: 70 },
    ]);
  });

  it('rejects invalid input, conflicting output columns and empty results without falling back to the raw rows', () => {
    const row = session('A', '10:00', '11:00');
    expect(() => table([row, session('B', '11:00', '12:00')], step)).toThrow('no observations');
    expect(() => table([session('A', '23:59', '00:10')], step)).toThrow('data.transform[0].end');
    expect(() => table([{ ...row, room: null }], step)).toThrow('groupBy[1]');
    expect(() => table([{ ...row, id: '' }], step)).toThrow('.label');
    expect(() => table([row], { ...step, groupBy: ['room', 'room'] })).toThrow('groupBy[1]');
    expect(() => table([row], { ...step, groupBy: ['minutes'] })).toThrow('groupBy[0]');
    expect(() => table([row, session('B', '2026-01-01', '2026-01-02')], step)).toThrow('incompatible');
    expect(() => table([{ ...row, to: '2026-01-02' }], step)).toThrow('incompatible');
  });

  it('bounds dense output before a later slice', () => {
    const rows = Array.from({ length: 80 }, (_, i) => session('a'.repeat(512) + i, '00:00', '12:00'));
    expect(() => transformRows(rows, [transform.parse(step), { type: 'slice', end: 1 }])).toThrow(
      /transform\[0\].*bytes/
    );
  });
});
