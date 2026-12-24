import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';

import { fixture, loadFixture } from './fixture.mjs';
import { micros, verify, verifyProfile } from './verify.mjs';

const { values } = parseArgs({
  options: {
    live: { type: 'boolean' },
    analyze: { type: 'boolean' },
    esm: { type: 'boolean' },
  },
});
const { AVA } = values.esm ? await import('../../esm/index.mjs') : await import('../../lib/index.js');
const {
  SENTRY_ORG: organization,
  SENTRY_PROJECT_ID: projectId,
  SENTRY_AUTH_TOKEN: token,
  OPENAI_MODEL: model,
  OPENAI_API_KEY: apiKey,
  OPENAI_BASE_URL: baseURL,
} = process.env;
if (values.analyze && (!model || !apiKey)) throw new Error('Set OPENAI_MODEL and OPENAI_API_KEY for --analyze.');
const ava = new AVA({ llm: { model: model || 'offline', apiKey, baseURL, maxRetries: 0 } });

// An independent single-page request checks the paginated loader on small, stable demo projects.
async function loadDemo() {
  if (!values.live) {
    await loadFixture(ava);
    return fixture;
  }
  await ava.source({ type: 'sentry', options: { organization, projectId, token, pageSize: 2, maxRecords: 99 } });
  const url = new URL('https://sentry.io/api/0/organizations/' + organization + '/issues/');
  url.search = new URLSearchParams({ project: projectId, query: '', limit: '100' });
  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token.trim() },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  assert.equal(response.status, 200);
  const rows = await response.json();
  assert.ok(Array.isArray(rows) && rows.length > 0 && rows.length < 100);
  return rows;
}

const decimal = (n) => (n == null ? null : String(n));
const byId = (a, b) => (a.issue_id < b.issue_id ? -1 : a.issue_id > b.issue_id ? 1 : 0);
const checks = [
  {
    question:
      '在 issues 表中，未解决（status 为 unresolved）且受影响用户数大于零的问题里，影响用户最多的前三个是什么？按 user_count 降序，同数按 short_id 升序，只返回 short_id 和 user_count 两列。',
    sql: "SELECT short_id, user_count FROM issues WHERE status = 'unresolved' AND user_count > 0 ORDER BY user_count DESC, short_id ASC LIMIT 3",
    reference: (rows) =>
      rows
        .filter((r) => r.userCount > 0)
        .sort((a, b) => b.userCount - a.userCount || tie(a, b))
        .slice(0, 3)
        .map((r) => ({ short_id: r.shortId, user_count: Number(r.userCount) })),
  },
  {
    question:
      '在 issues 表中，未解决（status 为 unresolved）、至少影响两位用户的问题里，先排除 event_count 为 NULL 的记录，再计算排名。人均事件次数最高的前三个是什么？用 event_count 除以 user_count，按原值降序，同值按 short_id 升序，只返回 short_id 和未舍入的人均次数 avg_events。',
    sql: "SELECT short_id, event_count / user_count AS avg_events FROM issues WHERE status = 'unresolved' AND user_count >= 2 AND event_count IS NOT NULL ORDER BY avg_events DESC, short_id ASC LIMIT 3",
    reference: (rows) =>
      rows
        .filter((r) => r.userCount >= 2 && r.count != null)
        .map((r) => ({ shortId: r.shortId, ratio: Number(r.count) / Number(r.userCount) }))
        .sort((a, b) => b.ratio - a.ratio || tie(a, b))
        .slice(0, 3)
        .map((r) => ({ short_id: r.shortId, avg_events: r.ratio })),
  },
];
function tie(a, b) {
  return a.shortId < b.shortId ? -1 : a.shortId > b.shortId ? 1 : 0;
}

try {
  const raw = await loadDemo();
  const expected = raw
    .map((r) => ({
      issue_id: r.id,
      short_id: r.shortId,
      project_id: r.project.id,
      status: r.status,
      level: r.level,
      event_count: decimal(r.count),
      user_count: decimal(r.userCount),
      first_us: micros(r.firstSeen),
      last_us: micros(r.lastSeen),
    }))
    .sort(byId);
  const loaded = await ava.query(`SELECT issue_id, short_id, project_id, status, level,
    event_count::VARCHAR AS event_count, user_count::VARCHAR AS user_count,
    epoch_us(first_seen)::VARCHAR AS first_us, epoch_us(last_seen)::VARCHAR AS last_us FROM issues ORDER BY issue_id`);
  verify(loaded, expected);
  verifyProfile(await ava.profile(), raw);
  console.log('Verified rows:', raw.length);
  console.log('UTC microseconds and profile metrics verified.');
  // Baseline for the first question. Keep unknown user counts eligible for the event ranking.
  const frequent = raw
    .filter((r) => r.status === 'unresolved' && r.count != null)
    .sort((a, b) => Number(BigInt(b.count) - BigInt(a.count)) || tie(a, b))
    .slice(0, 3)
    .map((r) => ({ short_id: r.shortId, events: String(r.count) }));
  const byEvents = await ava.query(
    "SELECT short_id, event_count::VARCHAR AS events FROM issues WHERE status = 'unresolved' AND event_count IS NOT NULL ORDER BY event_count DESC, short_id ASC LIMIT 3"
  );
  verify(byEvents, frequent);
  console.log('Most frequent unresolved issues:', frequent);
  for (const check of checks) {
    const answer = check.reference(raw.filter((r) => r.status === 'unresolved'));
    verify(await ava.query(check.sql), answer);
    console.log(check.question, answer);
    if (values.analyze) {
      const question = check.question + ' 结果说明中的 limitations 请用一个非空字符串概括，不使用数组。';
      const result = await ava.analyze(question, { strategy: { type: 'direct', maxRetries: 1 } });
      assert.ok(result.sql?.trim(), 'No generated SQL.');
      verify(result, answer);
      console.log(result.sql, result.data);
    }
  }
  console.log('PASS');
} catch (error) {
  if (!values.live) throw error;
  console.error(
    'Check the Sentry settings and permissions, demo project stability, and model output. Live diagnostics suppressed.'
  );
  process.exitCode = 1;
} finally {
  await ava.dispose();
}
