import assert from 'node:assert/strict';

const FLOAT_TOLERANCE = 1e-9;

function parseExactInteger(value, label) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value).toString();
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return BigInt(value.trim()).toString();
  assert.fail(`Expected exact integer for ${label}, received ${JSON.stringify(value)}`);
}

/**
 * Strictly verify query/analyze results against expected rows:
 * - rejects truncated or empty results
 * - enforces exact column names, ordering, strings, IDs, integers, and BIGINTs
 * - allows 1e-9 tolerance only for explicitly listed floating-point columns (preserving null vs 0)
 */
export function verifyResult(result, expected, { integerColumns = [], floatColumns = [] } = {}) {
  assert.ok(!result.truncated, 'Result truncated. Narrow the snapshot before comparing results.');
  assert.ok(expected.length > 0, 'Expected at least one row to verify.');
  assert.ok(result.data.length > 0, 'The query returned no rows.');
  const expectedCols = Object.keys(expected[0]);
  if (Array.isArray(result.schema) && result.schema.length > 0) {
    assert.deepEqual(
      result.schema.map((col) => col.name),
      expectedCols,
      'Result schema column names or order do not match expected columns.'
    );
  }
  if (result.rowCount !== undefined) {
    assert.equal(result.rowCount, expected.length, 'Result rowCount does not match expected row count.');
  }
  assert.equal(result.data.length, expected.length, 'Result row count does not match expected row count.');

  const intSet = new Set(integerColumns);
  const floatSet = new Set(floatColumns);

  for (let rowIndex = 0; rowIndex < expected.length; rowIndex += 1) {
    const actualRow = result.data[rowIndex];
    const expectedRow = expected[rowIndex];
    assert.deepEqual(Object.keys(actualRow), expectedCols, `Row ${rowIndex + 1} column keys differ.`);
    for (const col of expectedCols) {
      const actualVal = actualRow[col];
      const expectedVal = expectedRow[col];
      const label = `row ${rowIndex + 1} column "${col}"`;
      if (floatSet.has(col)) {
        if (expectedVal === null) {
          assert.equal(actualVal, null, `Expected NULL for ${label}, received ${JSON.stringify(actualVal)}`);
        } else {
          assert.ok(
            typeof actualVal === 'number' && Number.isFinite(actualVal),
            `Expected finite number for ${label}, received ${JSON.stringify(actualVal)}`
          );
          assert.ok(
            Math.abs(actualVal - expectedVal) <= FLOAT_TOLERANCE,
            `Floating-point mismatch for ${label}: expected ${expectedVal}, got ${actualVal}`
          );
        }
      } else if (intSet.has(col)) {
        if (expectedVal === null) {
          assert.equal(actualVal, null, `Expected NULL for ${label}, received ${JSON.stringify(actualVal)}`);
        } else {
          assert.equal(
            parseExactInteger(actualVal, label),
            parseExactInteger(expectedVal, label),
            `Integer mismatch for ${label}.`
          );
        }
      } else {
        assert.deepEqual(actualVal, expectedVal, `Exact value mismatch for ${label}.`);
      }
    }
  }
}

/** Verify loaded DuckDB table counts exactly equal the raw API payload counts. */
export function verifyTableCounts(countRows, snapshot) {
  const expected = [
    { tbl: 'components', cnt: snapshot.components.components.length },
    { tbl: 'incidents', cnt: snapshot.incidents.incidents.length },
    { tbl: 'scheduled_maintenances', cnt: snapshot.scheduled_maintenances.scheduled_maintenances.length },
  ];
  assert.equal(countRows.length, expected.length);
  for (let index = 0; index < expected.length; index += 1) {
    assert.equal(countRows[index].tbl, expected[index].tbl);
    assert.equal(
      parseExactInteger(countRows[index].cnt, `${expected[index].tbl}.cnt`),
      String(expected[index].cnt),
      `Row count mismatch for table ${expected[index].tbl}.`
    );
  }
}

function durationMinutesRaw(startIso, endIso) {
  if (!startIso || !endIso) return null;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return (endMs - startMs) / 60_000;
}

/** Independently verify ava.profile() row counts and key NULL counts against the raw API snapshot. */
export function verifyProfile(profile, snapshot) {
  const modelNames = profile.models.map((m) => m.name).sort();
  assert.deepEqual(modelNames, ['components', 'incidents', 'scheduled_maintenances']);

  const modelByName = (name) => profile.models.find((m) => m.name === name);
  const colMetrics = (modelName, colName) =>
    modelByName(modelName).columns.find((c) => c.name === colName).metrics;

  const incidents = snapshot.incidents.incidents;
  const components = snapshot.components.components;
  const maintenances = snapshot.scheduled_maintenances.scheduled_maintenances;

  assert.equal(modelByName('incidents').metrics.row_count, incidents.length);
  assert.equal(modelByName('components').metrics.row_count, components.length);
  assert.equal(modelByName('scheduled_maintenances').metrics.row_count, maintenances.length);

  const expectedIncidentDurNulls = incidents.filter(
    (row) => durationMinutesRaw(row.started_at ?? row.created_at, row.resolved_at) === null
  ).length;
  assert.equal(colMetrics('incidents', 'duration_minutes').null_count, expectedIncidentDurNulls);

  const expectedResolvedNulls = incidents.filter((row) => row.resolved_at == null).length;
  assert.equal(colMetrics('incidents', 'resolved_at').null_count, expectedResolvedNulls);

  const expectedPositionNulls = components.filter((row) => row.position == null).length;
  assert.equal(colMetrics('components', 'position').null_count, expectedPositionNulls);

  const expectedPlannedNulls = maintenances.filter(
    (row) => durationMinutesRaw(row.scheduled_for, row.scheduled_until) === null
  ).length;
  assert.equal(colMetrics('scheduled_maintenances', 'planned_duration_minutes').null_count, expectedPlannedNulls);
}
