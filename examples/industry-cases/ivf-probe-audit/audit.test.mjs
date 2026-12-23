import test from 'node:test';
import assert from 'node:assert/strict';
import { tab, train, exact, route, search, score, online, allocate } from './ivf.mjs';
import { parse } from './digits.mjs';
import { verify, compare } from './verify.mjs';

test('ties, repeated vectors, zero distances and retained empty center', () => {
  const data = [[0], [0], [2], [2]];
  const index = train(data, 3);
  assert.deepEqual(index.buckets, [[0, 1], [], [2, 3]]);
  assert.deepEqual(index.centers, data.slice(0, 3));
  assert.deepEqual(route(index, [0]), { gap: 0, order: [0, 1, 2] });
  assert.deepEqual(route(index, [1]), { gap: 0, order: [0, 1, 2] });
  assert.equal(route({ centers: [[0], [3]] }, [1]).gap, 0.75);
  assert.deepEqual(exact(data, [1]), [0, 1, 2, 3]);
  assert.deepEqual(search(index, [0], 2).ids, [0, 1]);
  assert.deepEqual(
    score(
      [0, 1],
      tab(10, (i) => i)
    ),
    { hits: 2, recall10: 0.2, severe: 1 }
  );
  assert.equal(
    score(
      [0, 1, 2, 3, 4],
      tab(10, (i) => i)
    ).severe,
    1
  );
});

test('bounded reranking equals full sorting for every prefix including all buckets', () => {
  const data = tab(96, (i) => [i % 7, i % 5]);
  const index = train(data, 8);
  for (const q of [...data, [0.5, 2.5]])
    for (let n = 1; n <= 8; n++) {
      const { visited, ids } = search(index, q, n);
      const pool = visited.flatMap((c) => index.buckets[c]).sort((a, b) => a - b);
      assert.deepEqual(
        ids,
        exact(
          pool.map((i) => data[i]),
          q
        ).map((i) => pool[i])
      );
      if (n === 8) assert.deepEqual(ids, exact(data, q));
    }
});

test('threshold equality, ties by query ID and partial batches', () => {
  assert.deepEqual(
    [0.1, 0.25, 0.75].map((g) => online(g, { lo: 0.25, hi: 0.75 })),
    [3, 2, 1]
  );
  assert.equal(online(0, { lo: 0, hi: 0 }), 1);
  const p = allocate(Array(69).fill(0.3));
  assert.equal(
    p.slice(0, 64).reduce((a, b) => a + b),
    128
  );
  assert.deepEqual(p.slice(64), [3, 2, 2, 2, 1]);
  assert.deepEqual(allocate([0.9, 0.2, 0.3, 0.1]), [1, 2, 2, 3]);
  assert.deepEqual(allocate([1, 0]), [2, 2]);
});

test('reject invalid dimensions and budgets', () => {
  assert.throws(() => train([[1], [2]], 3));
  assert.throws(() => train([[1], [2, 3]], 2));
  const index = train([[0], [1]], 2);
  for (const n of [0, -1, 1.5, 3, NaN]) assert.throws(() => search(index, [0], n));
  assert.throws(() => search(index, [0, 0], 1));
});

test('UCI validation strips labels and checks row/column count and ranges', () => {
  const row = Array(64).fill('16').join(',');
  assert.deepEqual(parse(row + ',9', 1), [Array(64).fill(16)]);
  for (const s of [row, row + ',10', row + ',', row.replace('16', '17') + ',0']) assert.throws(() => parse(s, 1));
  assert.throws(() => parse(row + ',1', 2));
});

test('incomplete and duplicate triples, truncated and incorrect SQL results fail', () => {
  const r = {
    dataset: 'synthetic',
    seed: 42,
    query_id: 1,
    batch_id: 0,
    strategy: 'fixed',
    hits: 10,
    recall10: 1,
    severe: 0,
    scanned: 10,
    gap: 0.2,
    lo: 0.1,
    hi: 0.3,
    band: 'middle',
  };
  assert.throws(() => verify([r, r], r.dataset), /duplicate/);
  assert.throws(() => verify([r], r.dataset), /missing/);
  assert.throws(() => compare([], [{ n: 1 }]));
  assert.throws(() => compare([{ n: 1.00000000001 }], [{ n: 1 }]));
  compare([{ r: 0.1 + 0.2 }], [{ r: 0.3 }]);
});
