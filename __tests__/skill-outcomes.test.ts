import { expect, it } from 'vitest';

import { DuckDBEngine } from '../src/duckdb';
import { methodSQL, projection } from '../skills/ava/scripts/method.mjs';
import { rows } from '../skills/ava/scripts/result.mjs';

import { getLLMConfig } from './test-utils';

const method = 'behavior/fixed-horizon-outcomes';
const params = {
  source_relation: 'data',
  unit: 'id',
  cohort: 'batch',
  entered_at: 'created::TIMESTAMP',
  outcome_at: 'merged::TIMESTAMP',
  as_of: "TIMESTAMP '2026-01-10 12:00'",
  horizon_days: 2,
};

const requests = [
  { id: 1, batch: 'A', created: '2026-01-01 12:00', merged: '2026-01-03 12:00' },
  { id: 2, batch: 'A', created: '2026-01-01 12:00', merged: '2026-01-03 12:00:01' },
  { id: 3, batch: 'A', created: '2026-01-08 12:00', merged: '2026-01-08 12:00' },
  { id: 4, batch: 'A', created: '2026-01-08 12:00', merged: null },
  { id: 5, batch: 'B', created: '2026-01-04 12:00', merged: null },
  { id: 6, batch: 'C', created: '2026-01-05 12:00', merged: null },
  { id: 7, batch: 'C', created: '2026-01-08 12:00:01', merged: '2026-01-09 12:00' },
  { id: 8, batch: 'D', created: '2026-01-11 12:00', merged: null },
];

async function run(data = requests, bindings = params) {
  const engine = new DuckDBEngine(getLLMConfig());
  try {
    await engine.load({ type: 'json', options: { data } });
    return rows(await engine.execute(await methodSQL(method, bindings)));
  } finally {
    await engine.dispose();
  }
}

it('counts inclusive deadlines and withholds rates until every entry has enough follow-up', async () => {
  const results = await run();
  expect(results).toMatchObject([
    { cohort: 'A', cohort_size: 4, followed: 4, completed: 2, rate: 0.5 },
    { cohort: 'B', cohort_size: 1, followed: 1, completed: 0, rate: 0 },
    { cohort: 'C', cohort_size: 2, followed: 1, completed: null, rate: null },
  ]);
  const { visual, data } = await projection({ method }, results);
  expect(visual.type).toBe('table');
  expect(data.map(row => row.rate)).toEqual([50, 0, null]);
});

it('keeps an unmerged cohort at zero and excludes units opened after the cutoff', async () => {
  const results = await run([requests[4], requests[7]]);
  expect(results).toMatchObject([{ cohort: 'B', cohort_size: 1, completed: 0, rate: 0 }]);
  expect(results[0].days).toBe(2);
});

it('rejects duplicate units across batches, reversed times and invalid horizons', async () => {
  const entered_at = 'CASE WHEN id <> 1 THEN created::TIMESTAMP END';
  await expect(run(requests, { ...params, entered_at })).rejects.toThrow('ok_entries');
  await expect(run(requests, { ...params, unit: 'NULL' })).rejects.toThrow('ok_entries');
  await expect(run([...requests, { ...requests[0], batch: 'B' }])).rejects.toThrow('ok_');
  await expect(run([{ ...requests[0], merged: '2025-12-31 00:00' }])).rejects.toThrow('ok_');
  for (const horizon_days of [0, -1, 1.5]) {
    await expect(run(requests, { ...params, horizon_days })).rejects.toThrow('ok_');
  }
});
