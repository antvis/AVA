import assert from 'node:assert/strict';
import test from 'node:test';

import { scan } from '../skills/ava/scripts/discover.mjs';

function compare(data, dimensions = { group: 'id' }, measure = { mode: 'level', value: 'x' }) {
  const result = scan({ data }, { ...measure, ...dimensions, compare: 'y' });
  return result.candidates.find((c) => c.kind === (dimensions.period ? 'temporal-correlation' : 'association'));
}

test('shared trends can reverse on first differences, and neither absent dates nor missing pairs are bridged', () => {
  const data = [
    [1, 1, 1],
    [2, 2, 4],
    [3, 5, 5],
    [5, 20, 20],
    [6, 21, 23],
    [7, 30, null],
    [8, 50, 50],
    [9, 53, 51],
  ].map(([day, x, y]) => ({ date: '2032-02-0' + day, x, y }));
  const item = compare(data, { period: 'date' });
  assert.ok(item.r > 0.99);
  assert.equal(item.count, 7);
  assert.deepEqual(item.differences, { r: -1, count: 4 });
  assert.deepEqual(compare([...data].reverse(), { period: 'date' }), item);
  const thin = compare(data.slice(0, 4), { period: 'date' });
  assert.deepEqual(thin.differences, { r: null, count: 2, reason: 'insufficient' });
});

test('regular changes in a rate are constant even if displayed levels have repeating decimals', () => {
  const order = ['z', 'x', 'w', 'u'];
  const data = order.map((period, n) => ({ period, n, d: 3, y: n * n }));
  const item = compare(
    data,
    { period: 'period', periodOrder: order },
    { mode: 'rate', numerator: 'n', denominator: 'd' }
  );
  assert.deepEqual(item.differences, { r: null, count: 3, reason: 'constant' });
});

test('a single point can mask opposite movement at very different scales', () => {
  for (const unit of [1, 1e-210]) {
    const data = [0, 1, 2, 3].map((i) => ({ id: String(i), x: unit * i, y: unit * (3 - i) }));
    data.push({ id: 'far', x: 1e15, y: 1e15 }, { id: 'missing', x: 1e15, y: null });
    const item = compare(data);
    assert.ok(item.r > 0.99);
    assert.equal(item.count, 5);
    assert.equal(item.withoutOne.minimumKey, 'far');
    assert.equal(item.withoutOne.minimum, -1);
    assert.equal(item.withoutOne.reversals, 1);
    assert.deepEqual(compare([...data].reverse()), item);
  }
});

test('dropping a point distinguishes lack of variation, too few pairs, and an estimated zero', () => {
  const data = ['a', 'b', 'c', 'd'].map((id) => ({ id, x: +(id === 'a'), y: +(id === 'd') }));
  const { withoutOne } = compare(data);
  assert.deepEqual(withoutOne.constantKeys, ['a', 'd']);
  assert.equal(withoutOne.insufficient, 0);
  assert.equal(withoutOne.minimum, -0.5);
  assert.equal(withoutOne.maximum, -0.5);
  const few = compare(data.filter((r) => r.id !== 'b')).withoutOne;
  assert.equal(few.insufficient, 3);
  assert.equal(few.minimum, null);
  assert.equal(few.maximum, null);
  const zero = compare([1, -1, -1, 1].map((y, id) => ({ id, x: id, y })));
  assert.equal(zero.r, 0);
  assert.equal(zero.withoutOne.reversals, 0);
});

test('the leave-one-out range matches direct recalculation on the retained points', () => {
  const data = Array.from({ length: 37 }, (_, id) => ({ id, x: (id * 19) % 47, y: (id * id * 7) % 41 }));
  const corr = (rows) => {
    const avg = (field) => rows.reduce((s, v) => s + v[field], 0) / rows.length;
    const mx = avg('x'),
      my = avg('y');
    const xy = rows.reduce((s, { x, y }) => s + (x - mx) * (y - my), 0);
    const sq = (field, m) => rows.reduce((s, v) => s + (v[field] - m) ** 2, 0);
    return xy / Math.sqrt(sq('x', mx) * sq('y', my));
  };
  const r = corr(data);
  const values = data.map((drop) => corr(data.filter((v) => v !== drop)));
  const result = compare(data);
  assert.ok(Math.abs(result.r - r) < 1e-12);
  assert.ok(Math.abs(result.withoutOne.minimum - Math.min(...values)) < 1e-12);
  assert.ok(Math.abs(result.withoutOne.maximum - Math.max(...values)) < 1e-12);
  assert.equal(result.withoutOne.reversals, values.filter((v) => r * v < 0).length);
});

test('rational rates with zero covariance never acquire a direction from percentage rounding', () => {
  for (const scales of [
    [1, 1, 1, 1],
    [5, 17, 101, 2],
  ]) {
    const data = scales.map((k, id) => ({ id, n: id * k, d: 3 * k, y: [0, 1, 1, 0][id] }));
    const item = compare(data, { group: 'id' }, { mode: 'rate', numerator: 'n', denominator: 'd' });
    assert.equal(item.r, 0);
    assert.equal(item.withoutOne.reversals, 0);
    const trend = compare(
      data.map((row) => ({ ...row, t: 2000 + row.id })),
      { period: 't' },
      { mode: 'rate', numerator: 'n', denominator: 'd' }
    );
    assert.equal(trend.differences.reason, 'constant');
  }
});
