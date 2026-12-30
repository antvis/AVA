import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';

import { cases } from './cases.mjs';
import { createFixtureFetch, FIXTURE_PAGE_ID, fixtureSnapshot } from './fixture.mjs';
import { verifyProfile, verifyResult, verifyTableCounts } from './verify.mjs';

const { values } = parseArgs({
  options: {
    'page-id': { type: 'string' },
    'verify-only': { type: 'boolean' },
    offline: { type: 'boolean' },
    esm: { type: 'boolean' },
  },
});

const verifyOnly = Boolean(values['verify-only']);
const offline = Boolean(values.offline);
const pageId = offline ? FIXTURE_PAGE_ID : values['page-id'] ?? process.env.STATUSPAGE_PAGE_ID ?? 'kctbh9vrtdwd';
const { AVA } = values.esm ? await import('../../esm/index.mjs') : await import('../../lib/index.js');
const { OPENAI_MODEL: model, OPENAI_API_KEY: apiKey, OPENAI_BASE_URL: baseURL } = process.env;

if (!verifyOnly && (!model || !apiKey)) {
  throw new Error('Set OPENAI_MODEL and OPENAI_API_KEY, or pass --verify-only to run reference verification.');
}

const ava = new AVA({
  llm: { model: model || 'offline-verification', apiKey, baseURL, maxRetries: 0 },
  engine: { type: 'duckdb' },
});

/**
 * Load the Statuspage source once while capturing the exact raw JSON payloads
 * returned by the three endpoints so all count, profile, SQL, and analyze checks
 * run against the identical single snapshot.
 */
async function loadSingleSnapshot() {
  const originalFetch = globalThis.fetch;
  if (offline) {
    globalThis.fetch = createFixtureFetch(fixtureSnapshot);
    try {
      await ava.source({ type: 'statuspage', options: { pageId } });
    } finally {
      globalThis.fetch = originalFetch;
    }
    return fixtureSnapshot;
  }

  const captured = {};
  const pathToKey = {
    '/api/v2/incidents.json': 'incidents',
    '/api/v2/components.json': 'components',
    '/api/v2/scheduled-maintenances.json': 'scheduled_maintenances',
  };

  globalThis.fetch = async (input, init) => {
    const response = await originalFetch(input, init);
    const url = new URL(String(input));
    const key = pathToKey[url.pathname];
    if (key && response.status === 200 && response.body) {
      const parsed = await response
        .clone()
        .json()
        .catch(() => undefined);
      if (parsed !== undefined) {
        captured[key] = parsed;
      }
    }
    return response;
  };

  try {
    await ava.source({ type: 'statuspage', options: { pageId } });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.ok(captured.incidents && captured.components && captured.scheduled_maintenances, 'Missing captured snapshot.');
  return captured;
}

try {
  const snapshot = await loadSingleSnapshot();
  const counts = await ava.query(
    `SELECT 'components' AS tbl, CAST(COUNT(*) AS INTEGER) AS cnt FROM components
     UNION ALL
     SELECT 'incidents' AS tbl, CAST(COUNT(*) AS INTEGER) AS cnt FROM incidents
     UNION ALL
     SELECT 'scheduled_maintenances' AS tbl, CAST(COUNT(*) AS INTEGER) AS cnt FROM scheduled_maintenances
     ORDER BY tbl ASC`
  );
  verifyTableCounts(counts.data, snapshot);
  console.log(`Loaded single snapshot for ${pageId} (${offline ? 'offline fixture' : snapshot.incidents.page.name}):`);
  console.table(counts.data);

  const profile = await ava.profile();
  verifyProfile(profile, snapshot);
  console.log('Profile row counts and NULL counts verified against raw API snapshot.');

  const expectedByCase = [];
  for (const testCase of cases) {
    const expected = testCase.expected(snapshot);
    const baseline = await ava.query(testCase.reference);
    verifyResult(baseline, expected, testCase);
    expectedByCase.push(expected);
    console.log(`\nReference ${testCase.id}:`);
    console.table(baseline.data);
  }

  if (verifyOnly) {
    console.log('\nPASS: all reference SQL, raw API count, and profile checks matched.');
  } else {
    for (const [index, testCase] of cases.entries()) {
      console.log(`\n=== Case ${index + 1}: ${testCase.id} ===`);
      console.log(`Question: ${testCase.question}`);
      const result = await ava.analyze(testCase.question, {
        strategy: { type: 'direct', maxRetries: 1 },
        includeSummary: false,
      });
      assert.ok(result.sql?.trim(), `No SQL generated for ${testCase.id}.`);
      verifyResult(result, expectedByCase[index], testCase);
      console.log('Generated SQL:');
      console.log(result.sql);
      console.table(result.data);
      console.log(`PASS: ${testCase.id} matches reference SQL and raw API snapshot.`);
    }
    console.log('\nPASS: all natural-language ava.analyze() results matched reference SQL and raw API snapshot.');
  }
} catch (error) {
  if (error?.code === 'ERR_ASSERTION') {
    console.error(error.message.split('\n')[0]);
  } else {
    console.error(
      offline
        ? error
        : 'Verification failed. Check Statuspage connectivity and model configuration.'
    );
  }
  process.exitCode = 1;
} finally {
  await ava.dispose();
}
