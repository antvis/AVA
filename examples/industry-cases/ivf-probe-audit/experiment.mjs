import assert from 'node:assert/strict';
import { cpus, release, platform } from 'node:os';
import { prepare, exact, search, score, online } from './ivf.mjs';

const strategies = ['fixed', 'adaptive', 'offline'];
const repeats = 6;
export function experiment(samples) {
  const records = [],
    times = Object.fromEntries(strategies.map((s) => [s, []]));
  for (const sample of samples) {
    const { dataset, seed, data, queries } = sample;
    const { index, cuts, budget } = prepare(sample);
    const policies = [queries.map(() => 2), queries.map(() => cuts), budget];
    queries.forEach((q, query_id) => {
      const truth = exact(data, q);
      strategies.forEach((strategy, i) => {
        const { ids, visited, gap, scanned } = search(index, q, policies[i][query_id]);
        assert.deepEqual(
          ids.filter((id) => truth.includes(id)),
          truth.filter((id) => visited.includes(index.owner[id]))
        );
        const band = ['', 'high', 'middle', 'low'][online(gap, cuts)];
        records.push({
          dataset,
          seed,
          query_id,
          strategy,
          batch_id: Math.floor(query_id / 64),
          gap,
          ...cuts,
          band,
          probes: visited.length,
          scanned,
          ...score(ids, truth),
        });
      });
    });
    // One unmeasured pass, then balanced cyclic order. No truth lookup inside timers.
    for (let round = -1; round < repeats; round++) {
      for (let offset = 0; offset < 3; offset++) {
        const i = (round + offset + 3) % 3;
        const policy = policies[i],
          samplesUs = times[strategies[i]];
        queries.forEach((q, id) => {
          const start = process.hrtime.bigint();
          const result = search(index, q, policy[id]);
          const elapsed = process.hrtime.bigint() - start;
          assert.equal(result.scanned, records[records.length - 3 * queries.length + id * 3 + i].scanned);
          if (round >= 0) samplesUs.push(Number(elapsed) / 1000);
        });
      }
    }
  }
  const latency = strategies.map((strategy) => {
    const values = times[strategy].sort((a, b) => a - b);
    const quantile = (p) => values[Math.ceil(p * values.length) - 1];
    return { strategy, n: values.length, p50_us: quantile(0.5), p95_us: quantile(0.95) };
  });
  return {
    records,
    timing: { node: process.version, cpu: cpus()[0].model, os: platform() + ' ' + release(), repeats, latency },
  };
}
