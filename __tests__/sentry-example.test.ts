import { describe, expect, it } from 'vitest';

import { fixture, loadFixture } from '../examples/sentry/fixture.mjs';
import { micros, verify, verifyProfile } from '../examples/sentry/verify.mjs';
import { AVA } from '../src';

describe('Sentry example', () => {
  it('checks the loaded profile against raw counts, including zeros and missing values', async () => {
    const original = global.fetch;
    const ava = new AVA({ llm: { model: 'offline' } });
    try {
      await loadFixture(ava);
      expect(global.fetch).toBe(original);
      const profile = await ava.profile();
      verifyProfile(profile, fixture);
      const changed = fixture.map((row) => ({ ...row, userCount: row.userCount ?? 0 }));
      expect(() => verifyProfile(profile, changed)).toThrow();
      const result = await ava.query('SELECT epoch_us(first_seen)::VARCHAR AS us FROM issues LIMIT 1');
      verify(result, [{ us: micros(fixture[0].firstSeen) }]);
      expect(micros('2026-12-20T16:00:00.001234+08:00')).toBe('1797753600001234');
    } finally {
      await ava.dispose();
    }
  });

  it('fails incomplete, reordered or incorrectly shaped answers even when the top issue matches', () => {
    const data = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];
    const result = { data, schema: [{ name: 'id' }] };
    verify(result, data);
    expect(() => verify({ ...result, truncated: true }, data)).toThrow();
    expect(() => verify({ ...result, rowCount: 4 }, data)).toThrow();
    expect(() => verify({ ...result, schema: [{ name: 'other' }] }, data)).toThrow();
    expect(() => verify({ ...result, data: [] }, [])).toThrow();
    expect(() => verify(result, [data[0], data[2], data[1]])).toThrow();
    expect(() => verify(result, [data[0], data[1], { id: 'C', extra: 0 }])).toThrow();
  });
});
