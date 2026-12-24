# Sentry verification record

The tests below used Node.js 26.13.1 on Windows and AVA 4.0.2 based on upstream commit 0442254e. No Sentry credentials were used in the fixture runs.

## What passed

- CJS and ESM builds, ESLint and the Sentry plus shared contract tests.
- Six simulated HTTP pages yielded 11 issues. The example compared all nine columns with original records at microsecond resolution. A loader test verified UTC conversion of 12:00:00.999123 +08:00 to 04:00:00.999123 UTC using DuckDB strftime.
- On Windows, a separate CLI smoke test ran `source @examples/sentry/source.json`, `schema`, `profile`, `query` and `dispose` against the built CLI. A local preload supplied the fixture at the HTTP boundary. The session returned nine columns, 11 rows in the profile, and five rows for the sample query, then confirmed disposal.
- The local model ran both Chinese questions via AVA's direct strategy. The HTTP responses were simulated only for source loading. SQL generation, query execution and result comparison ran locally. LM Studio served the Qwen3.5 9B variant huihui-qwen3.5-9b-abliterated with an 8192-token context. A local request adapter set temperature 0, reasoning_effort none and max_tokens 800. The adapter supplied no SQL or results.

## Generated queries

For the three unresolved issues affecting the most users, the model generated the following query. Whitespace is normalized.

```sql
SELECT short_id, user_count
FROM (
  SELECT short_id, user_count
  FROM issues
  WHERE status = 'unresolved' AND user_count > 0
) AS subq
ORDER BY user_count DESC, short_id ASC
LIMIT 3;
```

The result was PAY-2 (20), PAY-3 (12), PAY-4 (10). None were in the top three by event count. The separate event-count baseline returned PAY-8 (200), PAY-7 (100), PAY-1 (60).

For the highest event frequency per affected user, the model generated this query.

```sql
SELECT short_id, avg_events
FROM (
  SELECT short_id, event_count::DOUBLE / user_count AS avg_events
  FROM issues
  WHERE status = 'unresolved'
    AND user_count >= 2
    AND event_count IS NOT NULL
) AS ranked
ORDER BY avg_events DESC, short_id ASC
LIMIT 3;
```

The result was PAY-1 (20), PAY-5 (4), PAY-3 (1.5). In an earlier run the generated query omitted the null filter but returned the same three rows. The final prompt explicitly identifies the field to exclude. Always check the generated SQL as well as the answer.

## Sentry Cloud run, 2026-12-23 (UTC+8)

The same two questions ran against a dedicated Cloud project containing only synthetic errors. A separate application used `@sentry/node` 11.29.0 to send 44 error-level messages in six groups. AVA used only the read token. One earlier test issue was already present with three events and two users. The loader read the entire project, including that issue.

To reproduce, use a fresh test project and send the earlier group first, or omit it and expect a different third result for the second question. Give each group a distinct fingerprint scoped to the run. Within a group of N events and U users, cycle through U synthetic user IDs with `i % U` for i from 0 through N − 1. Wait until the Cloud API shows the expected counts. Run the [live example](./README.md#ask-both-questions) with the same local model settings described above. Each rerun of the reader is read-only. Sending another batch changes the rankings.

| Group | Short ID suffix in this run | Events | Affected users | Events per user |
| --- | --- | ---: | ---: | ---: |
| Earlier test | 1 | 3 | 2 | 1.5 |
| Retry | 2 | 12 | 2 | 6 |
| Address | 3 | 8 | 8 | 1 |
| Cart | 6 | 6 | 5 | 1.2 |
| Webhook | 7 | 9 | 3 | 3 |
| Image | 8 | 4 | 4 | 1 |
| Coupon | 9 | 5 | 1 | 5 (excluded by the two-user minimum) |

All six new groups matched their intended counts. The native loader fetched 2, 2, 2 and 1 issues in four HTTP 200 responses. A separate request with a limit of 100 returned the same seven issues. A local audit joined on the original issue ID and compared all nine projected columns, including both UTC timestamps at microsecond precision. All 63 values agreed.

After tightening pagination validation, a read-only rerun used the same project without sending any more events. The four next links had results flags true, true, true and false. The independent audit and the example both matched all seven rows at microsecond precision. The example also checked `ava.profile()` against the source records, including distinct issue IDs, null counts, minima, maxima and means.

| Snapshot | Rows / distinct IDs | Column | Nulls | Min | Max | Mean over known values |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Fixture | 11 / 11 | event_count | 1 | 5 | 500 | 96.7 |
| Fixture | 11 / 11 | user_count | 1 | 0 | 100 | 16.2 |
| Cloud | 7 / 7 | event_count | 0 | 3 | 12 | 47 / 7 |
| Cloud | 7 / 7 | user_count | 0 | 1 | 8 | 25 / 7 |

The generated SQL matched the two statements above after whitespace normalization. Both outputs matched JavaScript calculations over the independent API response. The checks included column order, all returned values, row order and the absence of truncation. Both queries ran on the same loaded snapshot.

| Ranking | First | Second | Third |
| --- | --- | --- | --- |
| Events (reference SQL) | Retry (12) | Webhook (9) | Address (8) |
| Users (natural language) | Address (8) | Cart (5) | Image (4) |
| Events per user (natural language) | Retry (6) | Webhook (3) | Earlier test (1.5) |

Only Address appeared in both the event and user top threes. Retry generated more events than Address but reached a quarter as many users. These observations describe the controlled workload only. Affected user counts are not additive across issues.

## Repository checks

All 93 tests in `npx vitest run sentry __tests__/contracts.test.ts` passed. The full serial suite (`npx vitest run --maxWorkers=1` with CI enabled) passed 1,431 tests and skipped 149. Two failures reproduced on the unmodified base with the same dependencies. The CLI test expected Unix mode 0600 but Windows reported 0666. The CSV test expected /tmp/data.csv but received a Windows drive path. An Excel extension file move also failed once during parallel execution and passed serially.
