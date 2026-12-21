import assert from 'node:assert/strict';

// Both questions use the entire seven-day snapshot. Filtering again would move the time boundary.
export const cases = [
  {
    question:
      'Which model has the highest reported token usage? Use all rows of generations, grouped by model, without filtering. Return model, sum of total_tokens as reported_tokens, count of all rows minus count of non-null total_tokens as missing_usage. Order by reported_tokens DESC NULLS LAST and model ASC.',
    reference: `SELECT model, sum(total_tokens) AS reported_tokens,
      count(*) FILTER (WHERE total_tokens IS NULL) AS missing_usage
      FROM generations GROUP BY model ORDER BY reported_tokens DESC NULLS LAST, model`,
    expected: [
      { model: 'demo-b', reported_tokens: 320, missing_usage: 0 },
      { model: 'demo-a', reported_tokens: 200, missing_usage: 1 },
      { model: 'demo-c', reported_tokens: null, missing_usage: 1 },
    ],
  },
  {
    question:
      "How often did each model fail? Use all rows of generations, grouped by model, without filtering. Return model, count of all rows as calls, sum of 1 for level = 'ERROR' else 0 as errors, sum of 1 for level IS NULL else 0 as missing_levels, and the error percentage as error_pct. Compute error_pct as ROUND(100.0 * errors / NULLIF(COUNT(level), 0), 1). Order by error_pct DESC NULLS LAST and model ASC.",
    reference: `SELECT model, count(*) AS calls, count(*) FILTER (WHERE level = 'ERROR') AS errors,
      count(*) - count(level) AS missing_levels,
      round(100.0 * count(*) FILTER (WHERE level = 'ERROR') / nullif(count(level), 0), 1) AS error_pct
      FROM generations GROUP BY model ORDER BY error_pct DESC NULLS LAST, model`,
    expected: [
      { model: 'demo-a', calls: 4, errors: 1, missing_levels: 1, error_pct: 33.3 },
      { model: 'demo-b', calls: 2, errors: 0, missing_levels: 0, error_pct: 0 },
      { model: 'demo-c', calls: 1, errors: 0, missing_levels: 1, error_pct: null },
    ],
  },
];

export function verify(result, expected) {
  assert.ok(!result.truncated, 'Result truncated. Narrow the snapshot before comparing results.');
  assert.ok(result.data.length, 'The snapshot contains no generations.');
  if (expected) assert.deepEqual(result.data, expected, 'Unexpected models, columns, values or ordering.');
}
