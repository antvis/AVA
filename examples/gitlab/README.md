# GitLab Source Example

Load a GitLab project's `issues` and `merge_requests` into DuckDB (read-only) via the GitLab REST API v4.

## Why GitLab

- **Core R&D analytics data**: Issues and Merge Requests capture backlog growth, triage/closure pace, MR review load (`user_notes_count`), and merge lead time (`merged_at - created_at`).
- **Zero-config reproducibility**: Public projects on `gitlab.com` (such as `gitlab-org/cli`) work without authentication. Private `gitlab.com` projects can use `token` or the automatically attached `GITLAB_TOKEN` (`read_api` scope). Self-hosted GitLab instances and plain HTTP targets must pass an explicit `token` together with `baseUrl`.
- **One project per snapshot**: only the `/-/issues` and `/-/merge_requests` page suffixes are stripped, so `https://gitlab.com/acme/ops/issues` names the project `acme/ops/issues`. Pagination stops before following a next link that switches project or resource. Timestamps keep millisecond precision.

## Tables & Columns

| Table | Primary Key | Key Columns |
| --- | --- | --- |
| `issues` | `iid` | `title`, `state` (`opened`/`closed`), `issue_type`, `author`, `assignees`, `labels`, `milestone`, `comments`, `upvotes`, `confidential`, `created_at`, `updated_at`, `closed_at`, `web_url` |
| `merge_requests` | `iid` | `title`, `state` (`opened`/`closed`/`merged`/`locked`), `is_draft`, `is_merged`, `author`, `assignees`, `reviewers`, `labels`, `milestone`, `source_branch`, `target_branch`, `comments`, `upvotes`, `created_at`, `updated_at`, `closed_at`, `merged_at`, `web_url` |

`created_at`, `updated_at`, `closed_at` and `merged_at` are UTC `TIMESTAMP` columns with millisecond precision.

## Natural-language analysis (`gitlab-org/cli`)

[`analyze.mjs`](./analyze.mjs) loads one public snapshot and asks `ava.analyze()` two natural-language questions: **issue backlog distribution** and **merge efficiency**. [`cases.mjs`](./cases.mjs) contains the exact questions, the separate reference SQL, and the `verify()` assertion. The reference SQL and its rows are never passed to the model. The script compares each generated result with a direct `ava.query()` on the same snapshot and also checks the snapshot counts against GitLab's `x-total`.

### Live evidence (2026-12-22 UTC)

Snapshot: `project: 'gitlab-org/cli'`, `since: '2026-12-01'`, `maxRecords: 3000`. The model run used `OPENAI_MODEL=deepseek/deepseek-v4.1-flash` through an OpenAI-compatible endpoint. The snapshot was loaded once; both `ava.analyze()` calls ran sequentially on that same load with `{ strategy: { type: 'direct', maxRetries: 1 }, includeSummary: false }`.

#### 1. Issue backlog distribution

Question:

> Using all rows of the issues table in this snapshot, count the issues in each state. Return one row per state with the columns state (as text) and issue_count (integer), ordered by state ascending.

Generated SQL:

```sql
SELECT CAST(state AS VARCHAR) AS state, CAST(COUNT(*) AS INTEGER) AS issue_count
FROM memory.main.issues
GROUP BY state
ORDER BY state ASC;
```

Result (identical to the reference SQL):

| state | issue_count |
| --- | ---: |
| closed | 81 |
| opened | 254 |

#### 2. Merge efficiency

Question:

> Using all rows of the merge_requests table in this snapshot, measure merged merge request efficiency. Consider only rows where is_merged = true. Return one row with the columns merged_count (integer, the number of merged merge requests), avg_lead_hours (the average number of hours from created_at to merged_at, rounded to 2 decimals), and avg_comments (the average comments, rounded to 2 decimals).

Generated SQL:

```sql
SELECT
  COUNT(*)::INTEGER AS merged_count,
  ROUND(AVG(date_diff('second', created_at, merged_at) / 3600.0), 2) AS avg_lead_hours,
  ROUND(AVG(comments), 2) AS avg_comments
FROM memory.main.merge_requests
WHERE is_merged = TRUE;
```

Result (identical to the reference SQL):

| merged_count | avg_lead_hours | avg_comments |
| ---: | ---: | ---: |
| 179 | 167.47 | 20.7 |

### Reconciliation

The direct reference SQL for the two questions is:

```sql
SELECT CAST(state AS VARCHAR) AS state, COUNT(*)::INTEGER AS issue_count
FROM issues
GROUP BY state
ORDER BY state;

SELECT COUNT(*)::INTEGER AS merged_count,
  ROUND(AVG(epoch(merged_at - created_at) / 3600.0), 2) AS avg_lead_hours,
  ROUND(AVG(comments), 2) AS avg_comments
FROM merge_requests
WHERE is_merged = true;
```

On the same load, every state count matched GitLab REST API v4 `x-total` (`scope=all&per_page=1`; opened counts use `state=opened`; closed/merged counts use `state=closed` or `state=merged` plus `updated_after=2026-12-01T00:00:00Z`, matching how closed/merged items enter the snapshot):

`x-total` is parsed strictly: the header must exist, be non-empty after trimming and be a safe non-negative integer. An explicit `0` is a valid count; a missing, empty or non-integer header fails the reconciliation instead of being treated as zero.

| Slice | Snapshot count | `x-total` | Matches |
| --- | ---: | ---: | --- |
| `issues`, opened | 254 | 254 | yes |
| `issues`, closed (updated since) | 81 | 81 | yes |
| `merge_requests`, opened | 92 | 92 | yes |
| `merge_requests`, closed (updated since) | 49 | 49 | yes |
| `merge_requests`, merged (updated since) | 179 | 179 | yes |

The snapshot held 335 issues and 320 merge requests in total. Live projects keep changing: a later run can legitimately return different counts. In the one recorded run, both model-generated results deep-equal the reference rows and the snapshot counts equal `x-total`.

### Reproduce the evidence

From the repository root, with Node.js 22.13 or newer:

```sh
npm install --legacy-peer-deps
npm run build

# Deterministic part: load the snapshot, run both reference queries and x-total checks.
node examples/gitlab/analyze.mjs --verify-only

# Full run: also ask a model both questions.
export OPENAI_MODEL=<model-name>
export OPENAI_API_KEY=<api-key>
# Optional for an OpenAI-compatible provider: export OPENAI_BASE_URL=<api-root>
node examples/gitlab/analyze.mjs
```

`--verify-only` skips model calls. The full run exits non-zero on a truncated result, a column/value/order mismatch against the reference query, a snapshot/`x-total` mismatch, or a missing model configuration.

### Use the SDK

```typescript
import { AVA } from '@antv/ava';

const ava = new AVA({
  llm: { model: 'gpt-4o-mini', apiKey: process.env.OPENAI_API_KEY },
  engine: { type: 'duckdb' },
});

try {
  await ava.source({
    type: 'gitlab',
    options: { project: 'gitlab-org/cli', since: '2026-12-01', maxRecords: 3000 },
  });

  // Natural-language analysis: AVA generates the SQL, executes it, and returns sql + data.
  const backlog = await ava.analyze(
    'Using all rows of the issues table in this snapshot, count the issues in each state. Return one row per state with the columns state (as text) and issue_count (integer), ordered by state ascending.',
    { strategy: { type: 'direct', maxRetries: 1 }, includeSummary: false }
  );
  console.log(backlog.sql, backlog.data);

  // Direct SQL remains available for reconciliation and CI assertions.
  const merged = await ava.query(`
    SELECT COUNT(*)::INTEGER AS merged_count,
      ROUND(AVG(epoch(merged_at - created_at) / 3600.0), 2) AS avg_lead_hours,
      ROUND(AVG(comments), 2) AS avg_comments
    FROM merge_requests
    WHERE is_merged = true
  `);
  console.log(merged.data);
} finally {
  await ava.dispose();
}
```

## CLI Usage

```sh
# Public gitlab.com project URL (auto-detected)
ava source https://gitlab.com/gitlab-org/cli

# Shorthand group/project or numeric project ID
ava source gitlab-org/cli --type gitlab

# Private gitlab.com project: the CLI attaches GITLAB_TOKEN automatically
export GITLAB_TOKEN="<read_api-token>"
ava source https://gitlab.com/gitlab-org/cli/-/issues

# Self-hosted or HTTP target: pass token explicitly in the @file config.
# GITLAB_TOKEN in the environment is NOT attached to these targets.
ava source @gitlab.json
```

```json
{
  "type": "gitlab",
  "options": {
    "project": "acme/widgets",
    "baseUrl": "https://gitlab.example.com",
    "token": "<read_api-token>",
    "since": "2026-12-01"
  }
}
```

Keep tokens out of version control. Use a token with `read_api` scope (a read-only `read_api` token is enough for public projects too).

## API, pagination and safety

The loader reads one project snapshot through the [List all project issues](https://docs.gitlab.com/api/issues/#list-all-project-issues) (`GET /projects/:id/issues`) and [List project merge requests](https://docs.gitlab.com/api/merge_requests/#list-project-merge-requests) (`GET /projects/:id/merge_requests`) endpoints. Only read-only GET requests are made.

- **Next pages keep the first request's filters.** For a `Link` `rel="next"`, only a single positive `page` is taken from the link; the next URL is rebuilt from the first request's `scope`, `state`, `updated_after` and `per_page` plus that page. If a link explicitly repeats one of those filters with a different value (instants are compared for `updated_after`, numbers for `per_page`), adds a filter the first request did not send, or repeats or empties a filter, the load stops before the next request. Harmless GitLab defaults such as `id`, `order_by`, `sort`, `with_labels_details` and `with_merge_status_recheck` are ignored and not propagated. RFC 8288 relation types may be quoted or unquoted (`rel="next"` / `rel=next`, including a quoted list such as `rel="prev next"` and `rel` among other link parameters). Link entries and parameters are split only on commas/semicolons outside `<...>` targets and quoted strings, and `rel` is recognized only outside quoted values, so a title such as `title="Issues, page 2"` or `title="mentions; rel=next"` can neither split the link nor spoof its relation. `x-next-page` uses the same rebuild rule, and repeated pages are rejected; when no usable `Link` next target exists, a missing or empty `x-next-page` marks the final page, while a non-empty invalid value (for example `abc`, `0`, `-1` or `2.0`) fails the load instead of silently truncating it.
- **Credentials never appear in errors or pagination requests.** A next link with URL userinfo or a credential-looking query key (for example `private_token`, `job_token`, `access_token`, `password`, `secret`, `credential`, `authorization` or `api_key`, case-insensitive) is rejected before the second request. Diagnostics show only the safe API pathname (for links outside the API base, only the configured API base), never the query string or raw project/base URL input; tokens or credential-like query pairs echoed by the server are redacted. Raw network errors are wrapped in a redacted `GitLabError` before any retry wait, so a deadline overflow still reports only the safe path. Project/base URL validation errors are generic and do not echo the original input.
- **Full URLs and bare paths share the raw-path check.** Before `new URL()` normalization, the raw URL is rejected if its path contains `.`/`..` segments (including percent-encoded variants such as `%2e%2e`), backslashes, or ASCII control characters (tab/LF/CR and other C0 controls, which WHATWG URL would strip). `https://gitlab.com/acme/ops/../widgets` and `acme/ops/../widgets` both fail before any request, as do `.\t.`-style hidden dot segments in project URLs and `baseUrl`; `https://gitlab.com/org/sub/team/app` and self-hosted sub-path URLs still load.
- **Millisecond `since` stays precise.** The `updated_after` request starts at the whole second at or before `since - 1s` (matching how GitLab echoes the filter in `Link` headers), and every returned closed/merged row is filtered against the precise millisecond cutoff before insertion.

## Known Limitations

- Read-only snapshot at load time (`GET /projects/:id/issues` and `GET /projects/:id/merge_requests`), not continuous synchronization. Pagination is bound to one project and one resource; a next link that changes the project, resource or API base, changes a known filter, omits a valid page or carries credentials stops the load before it is requested. Harmless GitLab default parameters are ignored and not propagated.
- The CLI attaches `GITLAB_TOKEN` automatically only to trusted HTTPS `gitlab.com` targets. Self-hosted instances, HTTP base URLs and HTTP project links receive no ambient token; pass `token` explicitly in the config when you trust that target. Validation errors do not echo the original URL or credentials, and all error messages omit query strings.
- `since` keeps all opened items and closed/merged items updated since that UTC timestamp. Millisecond precision is preserved in the final filter and the loaded `TIMESTAMP` values. The API request starts at the whole second at or before `since - 1s` (GitLab filters whole seconds), and rows before the precise cutoff are dropped.
- The example's `x-total` reconciliation requires the header to be present, non-empty after trimming and a safe non-negative integer; `0` is valid while missing or empty headers fail.
- Combined distinct `issues + merge_requests` is capped by `maxRecords` (default `10,000`, max `100,000`) and fails closed instead of silently truncating.
- Per-response body is capped at `16 MiB` and total read per load at `64 MiB`; HTTP redirects are refused to protect `PRIVATE-TOKEN`.
