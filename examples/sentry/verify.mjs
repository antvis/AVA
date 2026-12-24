import assert from 'node:assert/strict';

export function verify(result, expected) {
  assert.ok(expected.length, 'No eligible issues. Use a demo issue with two or more affected users and known events.');
  assert.ok(!result.truncated, 'Incomplete query result.');
  assert.deepEqual(
    result.schema.map((column) => column.name),
    Object.keys(expected[0])
  );
  if (result.rowCount !== undefined) assert.equal(result.rowCount, expected.length);
  assert.equal(result.data.length, expected.length);
  expected.forEach((row, index) => {
    const actual = result.data[index];
    if (!Object.hasOwn(row, 'avg_events')) {
      assert.deepEqual(actual, row);
      return;
    }
    const { avg_events: value, ...fields } = actual;
    const { avg_events: average, ...expectedFields } = row;
    assert.deepEqual(fields, expectedFields);
    assert.ok(Number.isFinite(value) && Number.isFinite(average), 'Expected finite averages.');
    assert.ok(Math.abs(value - average) <= 1e-9, `Unexpected avg_events at row ${index + 1}.`);
  });
}

// Date.parse supplies whole milliseconds. Restore the remaining digits without floating-point arithmetic.
export function micros(timestamp) {
  if (timestamp == null) return null;
  const tail = timestamp.match(/\.\d{3}(\d{1,3})/)?.[1] ?? '';
  return String(BigInt(Date.parse(timestamp)) * 1000n + BigInt(tail.padEnd(3, '0')));
}

export function verifyProfile(profile, raw) {
  assert.deepEqual(
    profile.models.map((model) => model.name),
    ['issues']
  );
  const [model] = profile.models;
  assert.equal(model.metrics.row_count, raw.length);
  const metrics = (name) => model.columns.find((column) => column.name === name).metrics;
  assert.equal(metrics('issue_id').distinct_count, new Set(raw.map((row) => row.id)).size);
  for (const [field, column] of [
    ['count', 'event_count'],
    ['userCount', 'user_count'],
  ]) {
    const counts = raw
      .map((row) => row[field])
      .filter((value) => value != null)
      .map(Number);
    const total = counts.reduce((sum, n) => sum + n, 0);
    assert.ok(Number.isSafeInteger(total), 'Use a smaller demo for JavaScript numeric comparisons.');
    const actual = metrics(column);
    assert.equal(actual.null_count, raw.length - counts.length);
    assert.equal(actual.min, counts.length ? Math.min(...counts) : null);
    assert.equal(actual.max, counts.length ? Math.max(...counts) : null);
    assert.equal(actual.mean, counts.length ? total / counts.length : null);
  }
}
