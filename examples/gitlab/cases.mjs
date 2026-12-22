import assert from 'node:assert/strict';

// Both questions run on the same loaded snapshot. The reference SQL is compared
// with the model-generated result and is never passed to the model.
export const cases = [
  {
    id: 'issue-backlog',
    question:
      'Using all rows of the issues table in this snapshot, count the issues in each state. Return one row per state with the columns state (as text) and issue_count (integer), ordered by state ascending.',
    reference: `SELECT CAST(state AS VARCHAR) AS state, COUNT(*)::INTEGER AS issue_count
      FROM issues
      GROUP BY state
      ORDER BY state`,
  },
  {
    id: 'merge-efficiency',
    question:
      'Using all rows of the merge_requests table in this snapshot, measure merged merge request efficiency. Consider only rows where is_merged = true. Return one row with the columns merged_count (integer, the number of merged merge requests), avg_lead_hours (the average number of hours from created_at to merged_at, rounded to 2 decimals), and avg_comments (the average comments, rounded to 2 decimals).',
    reference: `SELECT COUNT(*)::INTEGER AS merged_count,
      ROUND(AVG(epoch(merged_at - created_at) / 3600.0), 2) AS avg_lead_hours,
      ROUND(AVG(comments), 2) AS avg_comments
      FROM merge_requests
      WHERE is_merged = true`,
  },
];

export function verify(result, expected) {
  assert.ok(!result.truncated, 'Result truncated. Narrow the snapshot before comparing results.');
  assert.ok(result.data.length > 0, 'The snapshot returned no rows.');
  assert.deepEqual(result.data, expected, 'Unexpected columns, values or ordering.');
}

/**
 * Parse GitLab's `x-total` header strictly. Missing, empty, whitespace-only and
 * non-integer values throw; an explicit `"0"` is a valid total and must not be
 * confused with a missing header.
 */
export function parseXTotal(value) {
  if (typeof value !== 'string') throw new Error('Missing x-total header.');
  const text = value.trim();
  if (!text) throw new Error('Empty x-total header.');
  if (!/^\d+$/.test(text)) throw new Error('Invalid x-total header.');
  const total = Number(text);
  if (!Number.isSafeInteger(total)) throw new Error('Invalid x-total header.');
  return total;
}
