import assert from 'node:assert/strict';
import test from 'node:test';

import { scan } from '../skills/ava/scripts/discover.mjs';

const input = { mode: 'amount', period: 't', group: 'g', value: 'v' };
function table(groups) {
  return Object.entries(groups).flatMap(([g, values]) =>
    values.flatMap((v, i) => (v == null ? [] : [{ t: String(2000 + i), g, v }]))
  );
}
function path(data, mapping = input) {
  const result = scan({ data }, { ...mapping, focus: ['panel-path'] });
  return result.candidates[0];
}

test('equal totals and equal endpoints can conceal repeated losses and recoveries', () => {
  const data = table({ 北: [100, 110, 120, 130, 100], 南: [100, 90, 80, 70, 100] });
  const x = path(data);
  assert.deepEqual(x, path(data.toReversed()));
  assert.deepEqual([x.completeSteps, x.mixedSteps, x.opposedSteps, x.endpoints.flat], [4, 4, 0, 2]);
  assert.deepEqual(
    [x.largestOffset.from, x.largestOffset.to, x.largestOffset.offset, x.largestOffset.net],
    ['2003', '2004', 30, 0]
  );
  assert.equal(x.longestFall.group, '南');
  assert.equal(x.longestRise.group, '北');
  assert.deepEqual(
    [x.longestFall.steps, x.longestFall.delta, x.longestFall.from, x.longestFall.to],
    [3, -30, '2000', '2003']
  );
  assert.equal(path(table({ x: [0, 0, 0], y: [0, 0, 0] })), undefined);
});

test('a small winning minority and a broad-based improvement with the same total differ', () => {
  const concentrated = path(table({ A: [0, 9, 18], B: [8, 5, 2], C: [9, 7, 5] }));
  const broad = path(table({ A: [0, 2, 4], B: [8, 9, 10], C: [9, 10, 11] }));
  assert.equal(concentrated.endpoints.net, broad.endpoints.net);
  assert.equal(concentrated.endpoints.down, 2);
  assert.equal(concentrated.endpoints.up, 1);
  assert.equal(concentrated.opposedSteps, 2);
  assert.equal(concentrated.largestOffset.ties, 2);
  assert.equal(concentrated.longestFall.ties, 2);
  assert.equal(broad.opposedSteps, 0);
  assert.equal(broad.largestOffset, null);
  assert.equal(broad.endpoints.up, 3);
});

test('calendar gaps interrupt runs, partial groups cannot establish a panel offset, levels never sum', () => {
  const data = table({ a: [7, 6, 5, null, 2, 1], b: [2, 3, null, null, 3, 4] });
  const x = path(data);
  assert.deepEqual([x.completeSteps, x.expectedSteps, x.comparablePairs], [2, 5, 5]);
  assert.equal(x.longestFall.steps, 2);
  assert.equal(x.largestOffset.ties, 2);
  const level = path(data, { ...input, mode: 'level' });
  assert.equal(level.endpoints.net, undefined);
  assert.equal(level.largestOffset, undefined);
  assert.equal(level.opposedSteps, undefined);
  assert.equal(level.mixedSteps, 2);
  const partial = path(table({ x: [null, 1, 2, 3], y: [4, 3, 2, 1] }));
  assert.equal(partial.endpoints, null);
  assert.equal(partial.longestFall.steps, 3);
});

test('rate direction uses counts, including shifts concealed by unchanged endpoint weights', () => {
  const data = [
    ['a', 81, 90, 10, 10],
    ['b', 2, 10, 27, 90],
  ].flatMap(([g, x, n, y, d]) => [
    { t: 'alpha', g, x, n },
    { t: 'beta', g, x: y, n: d },
    { t: 'gamma', g, x, n },
  ]);
  const map = {
    mode: 'rate',
    period: 't',
    group: 'g',
    numerator: 'x',
    denominator: 'n',
    periodOrder: ['alpha', 'beta', 'gamma'],
  };
  const r = path(data, map);
  assert.equal(r.opposedSteps, 2);
  assert.equal(r.largestOpposition.net, -46);
  assert.equal(r.largestOpposition.up, 2);
  assert.equal(r.largestOpposition.ties, 2);
  assert.equal(r.largestOffset, undefined);
  assert.equal(r.endpoints.net, 0);
  const unknown = data.map((r) => (r.g === 'a' && r.t === 'beta' ? { ...r, n: 0, x: 0 } : r));
  const incomplete = path(unknown, map);
  assert.equal(incomplete.completeSteps, 0);
  assert.equal(incomplete.opposedSteps, 0);
  assert.equal(incomplete.largestOpposition, null);
  assert.equal(incomplete.comparablePairs, 2);
});

test('constant group rates reveal a transient change in exposure mix, never an average of percentages', () => {
  const data = [10, 40, 10].flatMap((n, i) => [
    { t: 2020 + i, g: 'red', n, x: n / 2 },
    { t: 2020 + i, g: 'blue', n: 50 - n, x: 0 },
  ]);
  const r = path(data, { mode: 'rate', period: 't', group: 'g', numerator: 'x', denominator: 'n' });
  assert.equal(r.mixOnlySteps, 2);
  assert.equal(r.largestMixOnly.net, 30);
  assert.equal(r.largestMixOnly.ties, 2);
  assert.equal(r.endpoints.flat, 2);
  assert.equal(r.endpoints.net, 0);
  assert.equal(r.longestFall, null);
});

test('the latest observed gap and the continuous fall distinguish recovery, missing follow-up and further loss', () => {
  for (const [last, delta] of [
    [9, 0],
    [null, null],
    [5, -4],
  ]) {
    const x = path(table({ a: [9, 8, 7, 7, last], b: [0, 0, 0, 0, 0] }));
    assert.equal(x.longestFall.delta, -2);
    assert.equal(x.longestFall.finalDelta, delta);
    assert.equal(x.longestFall.steps, 2);
  }
});

test('one-step excursions have a location and direction even if they fully recover', () => {
  for (const v of [100, 1]) {
    const x = path(table({ a: [10, v, 10], b: [10, 10, 10] }), { ...input, mode: 'level' });
    const spike = v > 10 ? x.largestRise : x.largestFall;
    assert.deepEqual(
      [spike.group, spike.from, spike.to, spike.delta, spike.finalDelta],
      ['a', '2000', '2001', v - 10, 0]
    );
    assert.equal(x.longestRise, null);
    assert.equal(x.longestFall, null);
  }
});

test('net directions survive cancellation against a large unchanged level', () => {
  const m = 1e15;
  const x = path(table({ a: [m, m + 1, m], b: [1, 0.01, 1], c: [1, 0.999, 1] }));
  assert.equal(x.opposedSteps, 2);
  assert.equal(x.largestOffset.net, 0.009);
  assert.equal(x.largestOpposition.net, 0.009);
});
