import assert from 'node:assert/strict';

export const tab = (n, f) => Array.from({ length: n }, (_, i) => f(i));
export function random(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32;
}

export function synthetic(seed) {
  const rand = random(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const means = tab(32, () => tab(16, normal));
  const sample = () => means[Math.floor(32 * rand())].map((v) => v + 0.8 * normal());
  return {
    dataset: 'synthetic',
    seed,
    data: tab(4096, sample),
    queries: tab(512, sample),
    calibration: tab(512, sample),
  };
}

function distance(a, b) {
  let sum = 0;
  for (let j = 0; j < a.length; j++) sum += (a[j] - b[j]) ** 2;
  return sum;
}

export function train(data, k = 32) {
  assert(Number.isInteger(k) && k >= 2 && k <= data.length);
  const dim = data[0].length;
  assert(dim && data.every((v) => v.length === dim && v.every(Number.isFinite)));
  let centers = data.slice(0, k),
    buckets;
  for (let step = 0; step <= 12; step++) {
    buckets = tab(k, () => []);
    data.forEach((v, id) => {
      let best = Infinity,
        winner = 0;
      centers.forEach((c, i) => {
        const d = distance(v, c);
        if (d < best) {
          best = d;
          winner = i;
        }
      });
      buckets[winner].push(id);
    });
    if (step < 12)
      centers = buckets.map((ids, c) =>
        ids.length ? tab(dim, (j) => ids.reduce((s, id) => s + data[id][j], 0) / ids.length) : centers[c]
      );
  }
  const owner = [];
  buckets.forEach((ids, c) =>
    ids.forEach((id) => {
      assert.equal(owner[id], undefined);
      owner[id] = c;
    })
  );
  data.forEach((_, id) => assert(Number.isInteger(owner[id])));
  return { data, centers, buckets, owner };
}

export function route({ centers }, q) {
  assert(q.length === centers[0].length && q.every(Number.isFinite));
  const d = centers.map((c) => distance(q, c));
  const order = tab(d.length, (i) => i).sort((a, b) => d[a] - d[b] || a - b);
  const [a, b] = order;
  return { order, gap: d[b] === 0 ? 0 : 1 - d[a] / d[b] };
}

export function exact(data, q) {
  return data
    .map((v, id) => ({ id, d: distance(q, v) }))
    .sort((a, b) => a.d - b.d || a.id - b.id)
    .slice(0, 10)
    .map((x) => x.id);
}

export function online(gap, { lo, hi }) {
  return gap < lo ? 3 : gap >= hi ? 1 : 2;
}

export function allocate(gaps) {
  const probes = gaps.map(() => 2);
  for (let start = 0; start < gaps.length; start += 64) {
    const ids = tab(Math.min(64, gaps.length - start), (i) => start + i).sort((a, b) => gaps[a] - gaps[b] || a - b);
    for (let i = 0; i < Math.floor(ids.length / 4); i++) {
      probes[ids[i]] = 3;
      probes[ids.at(-1 - i)] = 1;
    }
  }
  return probes;
}

export function prepare({ data, calibration, queries }) {
  const index = train(data);
  assert.equal(calibration.length, 512);
  const gaps = calibration.map((q) => route(index, q).gap).sort((a, b) => a - b);
  const cuts = { lo: gaps[128], hi: gaps[384] };
  const budget = allocate(queries.map((q) => route(index, q).gap));
  return { index, cuts, budget };
}

// Keep at most ten candidates, sorted by (distance, id).
export function search(index, q, policy) {
  const { gap, order } = route(index, q);
  const probes = typeof policy === 'number' ? policy : online(gap, policy);
  assert(Number.isInteger(probes) && probes >= 1 && probes <= order.length);
  const visited = order.slice(0, probes),
    ids = [],
    ds = [];
  let scanned = 0;
  for (const c of visited) {
    const bucket = index.buckets[c];
    scanned += bucket.length;
    for (const id of bucket) {
      const d = distance(q, index.data[id]);
      let j = ids.length;
      while (j > 0 && (d < ds[j - 1] || (d === ds[j - 1] && id < ids[j - 1]))) j--;
      if (j === 10) continue;
      ids.splice(j, 0, id);
      ds.splice(j, 0, d);
      if (ids.length > 10) {
        ids.pop();
        ds.pop();
      }
    }
  }
  return { gap, visited, scanned, ids };
}

export function score(ids, truth) {
  const hits = ids.filter((id) => truth.includes(id)).length;
  return { hits, recall10: hits / 10, severe: Number(hits <= 5) };
}
