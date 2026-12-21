import { parseArgs } from 'node:util';

import { AVA } from '../../lib/index.js';
import { cases, verify } from './cases.mjs';

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    since: { type: 'string' },
    'verify-only': { type: 'boolean' },
  },
});
const verifyOnly = values['verify-only'];
const project = values.project ?? process.env.GITLAB_PROJECT ?? 'gitlab-org/cli';
const since = values.since ?? process.env.GITLAB_SINCE ?? '2026-12-01';
const { OPENAI_MODEL: model, OPENAI_API_KEY: apiKey, OPENAI_BASE_URL: baseURL } = process.env;

if (!verifyOnly && (!model || !apiKey)) {
  throw new Error('Set OPENAI_MODEL and OPENAI_API_KEY, or pass --verify-only to run just the reference queries.');
}

const apiBase = `https://gitlab.com/api/v4/projects/${encodeURIComponent(project)}`;
const updatedAfter = /^\d{4}-\d{2}-\d{2}$/.test(since) ? `${since}T00:00:00Z` : since;

async function xTotal(resource, params) {
  const query = new URLSearchParams({ scope: 'all', per_page: '1', ...params });
  const response = await fetch(`${apiBase}/${resource}?${query}`, {
    headers: { Accept: 'application/json' },
    redirect: 'manual',
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`GitLab x-total check failed for ${resource} (HTTP ${response.status}).`);
  const total = Number(response.headers.get('x-total'));
  if (!Number.isInteger(total)) throw new Error(`GitLab did not return a numeric x-total for ${resource}.`);
  return total;
}

const ava = new AVA({
  llm: { model: model || 'offline-verification', apiKey, baseURL, maxRetries: 0 },
  engine: { type: 'duckdb' },
});
try {
  await ava.source({ type: 'gitlab', options: { project, since, maxRecords: 3000 } });

  const stateCounts = async (table) => {
    const result = await ava.query(
      `SELECT CAST(state AS VARCHAR) AS state, COUNT(*)::INTEGER AS cnt FROM ${table} GROUP BY state`
    );
    return new Map(result.data.map((row) => [row.state, row.cnt]));
  };
  const issueStates = await stateCounts('issues');
  const mergeStates = await stateCounts('merge_requests');

  const baselines = [];
  for (const testCase of cases) {
    const baseline = await ava.query(testCase.reference);
    verify(baseline, baseline.data);
    baselines.push(baseline);
    console.log(`Reference ${testCase.id}:`);
    console.table(baseline.data);
  }

  // The loader keeps all opened items plus closed/merged items updated since
  // `since`, so only closed/merged x-total counts use the updated_after filter.
  const reconciliation = [
    ['issues opened', issueStates.get('opened') ?? 0, await xTotal('issues', { state: 'opened' })],
    [
      'issues closed (updated since)',
      issueStates.get('closed') ?? 0,
      await xTotal('issues', { state: 'closed', updated_after: updatedAfter }),
    ],
    ['merge_requests opened', mergeStates.get('opened') ?? 0, await xTotal('merge_requests', { state: 'opened' })],
    [
      'merge_requests closed (updated since)',
      mergeStates.get('closed') ?? 0,
      await xTotal('merge_requests', { state: 'closed', updated_after: updatedAfter }),
    ],
    [
      'merge_requests merged (updated since)',
      mergeStates.get('merged') ?? 0,
      await xTotal('merge_requests', { state: 'merged', updated_after: updatedAfter }),
    ],
  ];
  console.table(
    reconciliation.map(([slice, snapshot, total]) => ({ slice, snapshot, x_total: total, matches: snapshot === total }))
  );
  const mismatches = reconciliation.filter(([, snapshot, total]) => snapshot !== total);
  if (mismatches.length) {
    throw new Error(
      `Snapshot/x-total mismatch for: ${mismatches.map(([slice]) => slice).join(', ')}. Reload the snapshot and retry.`
    );
  }
  console.log('PASS: snapshot counts match GitLab x-total for opened and since-updated closed/merged items.');

  if (verifyOnly) {
    console.log('Reference queries and reconciliation completed.');
  } else {
    for (const [index, testCase] of cases.entries()) {
      console.log(`\nQuestion: ${testCase.question}`);
      const result = await ava.analyze(testCase.question, {
        strategy: { type: 'direct', maxRetries: 1 },
        includeSummary: false,
      });
      verify(result, baselines[index].data);
      console.log('Generated SQL:');
      console.log(result.sql);
      console.table(result.data);
      console.log(`PASS: ${testCase.id} matches the reference query.`);
    }
    console.log('Both natural-language results match the reference queries.');
  }
} catch (error) {
  // Never print upstream response bodies, model requests or credentials.
  if (error.code === 'ERR_ASSERTION') {
    console.error(error.message.split('\n')[0]);
  } else {
    console.error('Verification failed. Check GitLab access, snapshot stability and model configuration.');
  }
  process.exitCode = 1;
} finally {
  await ava.dispose();
}
