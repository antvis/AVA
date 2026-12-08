import assert from 'node:assert/strict';

const COMPONENT_COLUMNS = ['component_id', 'component', 'instances'];
const COMMENT_COLUMNS = ['total_comments', 'resolved_comments', 'resolved_pct', 'avg_resolution_hours'];
const TOLERANCE = 0.1;

function exactColumns(row, columns, label) {
  assert.ok(row && typeof row === 'object' && !Array.isArray(row), `${label} must be an object`);
  assert.deepEqual(Object.keys(row).sort(), [...columns].sort(), `${label} must expose exactly ${columns.join(', ')}`);
}

function finiteNumber(value, label) {
  assert.equal(typeof value, 'number', `${label} must be a number`);
  assert.ok(Number.isFinite(value), `${label} must be finite`);
  return value;
}

function integer(value, label) {
  const number = finiteNumber(value, label);
  assert.ok(Number.isInteger(number) && number >= 0, `${label} must be a non-negative integer`);
  return number;
}

function close(actual, expected, label) {
  if (expected === null) {
    assert.equal(actual, null, `${label} must be null`);
    return;
  }
  finiteNumber(actual, label);
  assert.ok(
    Math.abs(actual - expected) <= TOLERANCE,
    `${label} must be within ${TOLERANCE} of ${expected}; received ${actual}`
  );
}

/** Reject a truncated analyze/query result before comparing its rows. */
export function assertNotTruncated(result, label) {
  assert.ok(result && typeof result === 'object', `${label} result must be an object`);
  assert.notEqual(result.truncated, true, `${label} result must not be truncated`);
  assert.ok(Array.isArray(result.data), `${label} result data must be an array`);
}

/**
 * Compare the natural-language component result with the direct SQL result.
 * Identity is components.node_id, not the display name, so same-named
 * components stay separate. Counts are exact non-negative integers and the
 * required order is instances DESC, component ASC, component_id ASC.
 */
export function assertComponentUsage(actual, expected) {
  assert.ok(Array.isArray(actual), 'component result data must be an array');
  assert.ok(Array.isArray(expected), 'component direct SQL data must be an array');
  assert.equal(actual.length, expected.length, 'component result row count must match the direct SQL result');
  actual.forEach((row, index) => {
    exactColumns(row, COMPONENT_COLUMNS, `component row ${index}`);
    const want = expected[index];
    assert.equal(typeof row.component_id, 'string', `component row ${index} component_id must be a string`);
    assert.equal(typeof row.component, 'string', `component row ${index} component must be a string`);
    assert.equal(row.component_id, want.component_id, `component row ${index} component_id mismatch`);
    assert.equal(row.component, want.component, `component row ${index} component name mismatch`);
    assert.equal(integer(row.instances, `component row ${index} instances`), want.instances, `component row ${index} instance count mismatch`);
  });
}

/**
 * Compare the natural-language comment-health result with the direct SQL result.
 * Counts are exact integers; the rate and duration accept a 0.1 tolerance.
 */
export function assertCommentHealth(actual, expected) {
  assert.ok(Array.isArray(actual), 'comment health result data must be an array');
  assert.ok(Array.isArray(expected), 'comment health direct SQL data must be an array');
  assert.equal(actual.length, 1, 'comment health must return exactly one row');
  assert.equal(expected.length, 1, 'comment health direct SQL must return exactly one row');
  const row = actual[0];
  const want = expected[0];
  exactColumns(row, COMMENT_COLUMNS, 'comment health row');
  assert.equal(
    integer(row.total_comments, 'comment health total_comments'),
    want.total_comments,
    'comment health total_comments mismatch'
  );
  assert.equal(
    integer(row.resolved_comments, 'comment health resolved_comments'),
    want.resolved_comments,
    'comment health resolved_comments mismatch'
  );
  close(row.resolved_pct, want.resolved_pct, 'comment health resolved_pct');
  close(row.avg_resolution_hours, want.avg_resolution_hours, 'comment health avg_resolution_hours');
}