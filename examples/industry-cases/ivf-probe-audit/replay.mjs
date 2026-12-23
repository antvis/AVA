import assert from 'node:assert/strict';
import { synthetic, prepare, search } from './ivf.mjs';
import { digits } from './digits.mjs';

const [seed, id] = process.argv.slice(2, 4).map(Number);
assert(process.argv.length === (seed === 2026 ? 5 : 4) && [42, 43, 44, 45, 46, 2026].includes(seed));
const sample = seed === 2026 ? digits(process.argv[4]) : synthetic(seed);
const q = sample.queries[id];
assert(Number.isInteger(id) && q, 'invalid query ID');
const { index, cuts, budget } = prepare(sample);

// Independent full sorts over the center list and the entire database.
// Filtering the global order by membership also gives the exact local order.
function rank(vectors) {
  return vectors
    .map((v, i) => ({ i, d: v.reduce((s, x, j) => s + (x - q[j]) * (x - q[j]), 0) }))
    .sort((a, b) => a.d - b.d || a.i - b.i);
}
const centers = rank(index.centers),
  all = rank(sample.data);
const truth = all.slice(0, 10).map(({ i }) => ({ id: i, bucket: index.owner[i] }));
const gap = centers[1].d ? 1 - centers[0].d / centers[1].d : 0;
const policies = { fixed: 2, adaptive: gap < cuts.lo ? 3 : gap >= cuts.hi ? 1 : 2, offline: budget[id] };
const results = {};
for (const [strategy, count] of Object.entries(policies)) {
  const visited = centers.slice(0, count).map((x) => x.i);
  const candidates = all.filter((x) => visited.includes(index.owner[x.i]));
  const ids = candidates.slice(0, 10).map((x) => x.i);
  const actual = search(index, q, strategy === 'adaptive' ? cuts : count);
  assert.deepEqual(actual, { visited, ids, scanned: candidates.length, gap });
  const missed = truth.filter((x) => !ids.includes(x.id)).map((x) => x.id);
  results[strategy] = { visited, ids, missed, hits: 10 - missed.length, scanned: candidates.length };
}
console.log(JSON.stringify({ seed, id, gap, ...cuts, truth, results }, null, 2));
