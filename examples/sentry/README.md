# Which issues affect the most users, and which keep recurring?

An issue with 60 events across 3 users looks different from one with 24 events across 20 users. The first suggests repeated failures. The second reaches a wider audience. Use this example to compare the two queues before deciding which issue to investigate. Neither measure alone estimates severity.

## 中文快速验证

在仓库根目录运行 `npm run build` 和 `node examples/sentry/analyze.mjs`。默认使用 11 条模拟问题，无需 Sentry 或模型密钥。示例将原记录与 DuckDB 的九列数据和画像统计逐项核对，再用独立计算验证两组排名。

要验证真实项目，请在本机设置 `SENTRY_ORG`、`SENTRY_PROJECT_ID` 和具有 `event:read` 权限的 `SENTRY_AUTH_TOKEN`，再加上 `--live`。只读取单个 Sentry Cloud 项目的问题列表。选用数据稳定的测试项目，至少有一条未解决的问题影响两人以上且事件数已知。配置好模型后加 `--analyze` 即可执行两道中文问题。请先确认模型服务可以接收测试数据。

两道题分别衡量影响范围和重复发生频率。真实测试中，事件最多的 Retry 影响 2 人，事件较少的 Address 影响 8 人。若优先减少受影响人数，先排查 Address。若优先减少同一用户遇到的重复异常，先排查 Retry。各问题的用户可能重合，不能将用户数相加当成项目总人数。

## Run without credentials

From the repository root, use Node.js 22.13+ and the installed project dependencies.

```sh
npm run build
node examples/sentry/analyze.mjs
node examples/sentry/analyze.mjs --esm
npx vitest run sentry __tests__/contracts.test.ts
```

Both Node.js commands load 11 synthetic issues through the Sentry loader in six pages. Only the HTTP boundary is simulated. The script compares all nine columns, including UTC microseconds, and profile metrics with the original records. It then compares DuckDB queries with independent JavaScript rankings. No model or network access is needed.

See the [verification record](./VERIFICATION.md) for the generated SQL and a separate live Sentry Cloud run with seven issues.

| Unresolved issues ranked by | First | Second | Third |
| --- | --- | --- | --- |
| Events, including issues without a known audience | PAY-8 (200) | PAY-7 (100) | PAY-1 (60) |
| Affected users, positive counts only | PAY-2 (20) | PAY-3 (12) | PAY-4 (10) |
| Events per affected user, at least two users and known events | PAY-1 (20) | PAY-5 (4) | PAY-3 (1.5) |

PAY-8 has zero recorded users and PAY-7 has an unknown count. Check user instrumentation before interpreting either as low impact. PAY-1 averages 20 events per user but does not appear among the three widest-reaching issues. Ties use ascending short ID. A resolved issue with 500 events and a single-user issue with 40 events exercise the filters. Never sum per-issue user counts to infer distinct people across issues. The same person can encounter multiple errors.

## Read a Sentry Cloud project

Use a small, stable test project you control. Create an [internal integration](https://docs.sentry.io/api/guides/create-auth-token/) with **Issue & Event → Read** (`event:read`). Set these environment variables locally, keeping credentials out of source files, shell history and screenshots.

| Name | Value |
| --- | --- |
| `SENTRY_ORG` | Organization slug |
| `SENTRY_PROJECT_ID` | Positive decimal project ID as a string, available in project settings |
| `SENTRY_AUTH_TOKEN` | Bearer token from the integration |

For a fresh project, use a separate instrumented sample app to send controlled test errors. Set distinct fingerprints per issue and use synthetic user IDs. For example, send three events with one fingerprint and user IDs A, A, B. Wait for one issue with three events and two users before loading it. A DSN is for the sample app only. AVA never sends events.

```sh
node examples/sentry/analyze.mjs --live
node lib/cli/index.js source @examples/sentry/source.json
```

The live verifier expects 1–99 visible issues, including an unresolved issue with a known event count and at least two affected users. It compares two-row pages to a separate 100-row request without reusing the loader's parser. Keep counts and their totals within JavaScript's safe integer range for this comparison. Stop event ingestion during comparison to avoid counting changes between requests. The CLI reads the target and token from the environment. Replace DATASET_ID with the returned ID.

```sh
node lib/cli/index.js schema DATASET_ID
node lib/cli/index.js profile DATASET_ID
node lib/cli/index.js query DATASET_ID --dsl "SELECT short_id, event_count, user_count FROM issues ORDER BY short_id LIMIT 5"
node lib/cli/index.js dispose DATASET_ID
```

### SDK

```js
import { AVA } from '@antv/ava';

const ava = new AVA({ llm: { model: 'offline' } });
try {
  await ava.source({
    type: 'sentry',
    options: {
      organization: process.env.SENTRY_ORG,
      projectId: process.env.SENTRY_PROJECT_ID,
      token: process.env.SENTRY_AUTH_TOKEN,
    },
  });
  console.table((await ava.query('SELECT status, count(*) AS issues FROM issues GROUP BY status')).data);
} finally {
  await ava.dispose();
}
```

### Ask both questions

Set `OPENAI_MODEL`, `OPENAI_API_KEY` and, for an OpenAI-compatible endpoint, `OPENAI_BASE_URL`. Model calls may send data summaries and query results to the configured provider. Use synthetic data or an approved provider. The example prints short IDs and counts. Keep live logs private.

```sh
node examples/sentry/analyze.mjs --analyze
node examples/sentry/analyze.mjs --live --analyze
```

The two Chinese questions in [analyze.mjs](./analyze.mjs) ask for the top three unresolved issues by affected users and by event frequency per user. The script runs `ava.analyze()` and checks column names, order, values and completeness against raw records. Empty or truncated rankings fail verification. Inspect the SQL as well. A correct top three can hide missing filters.

## Data contract and limits

One row per issue in `issues`, loaded by the Node.js DuckDB engine.

| Columns | DuckDB type | Meaning |
| --- | --- | --- |
| `issue_id`, `short_id`, `project_id` | VARCHAR | Original identifiers, never cast to JavaScript numbers |
| `status`, `level` | VARCHAR | Current issue state and level |
| `event_count`, `user_count` | BIGINT | Top-level `count` and `userCount`. Null remains unknown. Cast very large counts to VARCHAR before exporting to JS. |
| `first_seen`, `last_seen` | TIMESTAMP | Top-level first and last occurrence, UTC, up to microseconds |

The loader calls [List an Organization's Issues](https://docs.sentry.io/api/events/list-an-organizations-issues/) with a single project ID and an explicit empty query to include all statuses. It uses Sentry's default visibility and time scope. Counts are the returned top-level values, with no claim that they cover a specific release or the full history. No event payloads, issue titles, user identities or stack traces are registered. Self-hosted instances and custom hosts are outside this version.

[Pagination](https://docs.sentry.io/api/pagination/) follows the next cursor until Sentry marks `rel="next"` with `results="false"`. Missing pagination metadata fails the load even on short or empty pages. Pages can shift during ingestion. Repeated IDs keep their last observed values. This is not a transactionally consistent snapshot.

| Option | Default | Range |
| --- | --- | --- |
| `pageSize` | 100 | 1–100 |
| `maxRecords` | 5000 | 1–50000 distinct issues |
| `timeoutMs` | 60000 | 1–110000 across all requests |

The loader stops on invalid pages, redirects, rate limits, repeated cursors, overflow or timeout before creating the table. It accepts up to 1000 pages, 16 MiB per decoded page and 64 MiB per load. On HTTP 429 the loader reports the numeric Retry-After delay when available and leaves retrying to the caller. For 401 or 403 check the token, scope and project access.
