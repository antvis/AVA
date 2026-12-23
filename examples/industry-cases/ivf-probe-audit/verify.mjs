import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Only for this generator's unquoted numeric and token columns.
export function readRows(file) {
  const [header, ...lines] = readFileSync(file, 'utf8').trim().split(/\r?\n/);
  const names = header.split(',');
  return lines.map((line) => {
    const fields = line.split(',');
    assert.equal(fields.length, names.length);
    return Object.fromEntries(
      names.map((name, i) => {
        assert(fields[i]);
        return [name, ['dataset', 'strategy', 'band'].includes(name) ? fields[i] : Number(fields[i])];
      })
    );
  });
}

export function verify(rows, dataset) {
  const modes = ['adaptive', 'fixed', 'offline'];
  const seeds = dataset === 'synthetic' ? [42, 43, 44, 45, 46] : [2026];
  const size = dataset === 'synthetic' ? 512 : 1797;
  const key = (r) => [r.dataset, r.seed, r.query_id].join('/');
  const index = new Map();
  for (const r of rows) {
    assert(r.dataset === dataset && seeds.includes(r.seed) && modes.includes(r.strategy));
    assert(Number.isInteger(r.query_id) && r.query_id >= 0 && r.query_id < size);
    assert.equal(r.batch_id, Math.floor(r.query_id / 64));
    assert(Number.isInteger(r.hits) && r.hits >= 0 && r.hits <= 10);
    assert.equal(r.severe, Number(r.hits <= 5));
    assert.equal(r.recall10, r.hits / 10);
    assert(Number.isInteger(r.scanned) && r.scanned >= r.hits);
    assert(0 <= r.gap && r.gap <= 1 && 0 <= r.lo && r.lo <= r.hi && r.hi <= 1);
    assert.equal(r.band, r.gap < r.lo ? 'low' : r.gap >= r.hi ? 'high' : 'middle');
    const id = key(r) + '/' + r.strategy;
    assert(!index.has(id), 'duplicate ' + id);
    index.set(id, r);
  }
  assert.equal(rows.length, size * seeds.length * 3, 'missing queries');
  const summary = [],
    pairs = [];
  const sum = (list, f) => list.reduce((s, r) => s + f(r), 0);
  for (const run_seed of [0, ...seeds])
    for (const strategy of modes) {
      const list = rows.filter((r) => r.strategy === strategy && (!run_seed || r.seed === run_seed));
      const n = list.length,
        total_hits = sum(list, (r) => r.hits),
        failures = sum(list, (r) => r.severe);
      const bucket_count = sum(list, (r) => r.probes),
        candidates = sum(list, (r) => r.scanned);
      const p95_scan = list.map((r) => r.scanned).sort((a, b) => a - b)[Math.ceil(0.95 * n) - 1];
      summary.push({
        dataset,
        run_seed,
        strategy,
        n,
        total_hits,
        recall10: total_hits / (10 * n),
        failures,
        failure_rate: failures / n,
        bucket_count,
        mean_probes: bucket_count / n,
        candidates,
        mean_scan: candidates / n,
        p95_scan,
      });
    }
  const baseline = (r) => index.get(key(r) + '/fixed');
  for (const strategy of ['adaptive', 'offline'])
    for (const segment of ['all', 'high', 'low', 'middle']) {
      const list = rows.filter((r) => r.strategy === strategy && (segment === 'all' || r.band === segment));
      if (!list.length) continue;
      const pair = {
        dataset,
        strategy,
        segment,
        n: list.length,
        fixed_failures: 0,
        improved: 0,
        unchanged: 0,
        worse: 0,
        resolved: 0,
        introduced: 0,
        hit_delta: 0,
        scan_delta: 0,
      };
      for (const r of list) {
        const f = baseline(r);
        for (const field of ['gap', 'lo', 'hi', 'band']) assert.equal(f[field], r[field]);
        assert.equal(f.probes, 2);
        if (strategy === 'adaptive') assert.equal(r.probes, { low: 3, middle: 2, high: 1 }[r.band]);
        pair.fixed_failures += f.severe;
        pair[r.hits > f.hits ? 'improved' : r.hits < f.hits ? 'worse' : 'unchanged']++;
        pair.resolved += Number(f.severe && !r.severe);
        pair.introduced += Number(!f.severe && r.severe);
        pair.hit_delta += r.hits - f.hits;
        pair.scan_delta += r.scanned - f.scanned;
      }
      pairs.push(pair);
    }
  let batches_checked = 0;
  for (const seed of seeds)
    for (let start = 0; start < size; start += 64) {
      const batch = rows
        .filter((r) => r.strategy === 'offline' && r.seed === seed && r.batch_id === start / 64)
        .sort((a, b) => a.gap - b.gap || a.query_id - b.query_id);
      const n = batch.length,
        m = Math.floor(n / 4);
      batch.forEach((r, i) => assert.equal(r.probes, i < m ? 3 : i >= n - m ? 1 : 2));
      assert.equal(
        sum(batch, (r) => r.probes),
        2 * n
      );
      batches_checked++;
    }
  const queries_checked = seeds.length * size;
  return {
    summary,
    pairs,
    budget: [
      {
        dataset,
        batches_checked,
        queries_checked,
        fixed_total: 2 * queries_checked,
        offline_total: 2 * queries_checked,
        violations: 0,
      },
    ],
  };
}

export function compare(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((row, i) => {
    assert.deepEqual(Object.keys(row).sort(), Object.keys(expected[i]).sort());
    for (const [field, v] of Object.entries(expected[i])) {
      if (typeof v === 'number' && !Number.isInteger(v))
        assert(typeof row[field] === 'number' && Math.abs(row[field] - v) <= 1e-10, field);
      else assert.equal(row[field], v, field);
    }
  });
}
