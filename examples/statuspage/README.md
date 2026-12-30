# Atlassian Statuspage Data Source Example

This example loads a public read-only snapshot from an [Atlassian Statuspage API v2](https://developer.statuspage.io/) status page (default: GitHub official Statuspage `pageId: "kctbh9vrtdwd"`, no API key required) into three normalized DuckDB tables (`incidents`, `components`, `scheduled_maintenances`), verifies row counts and `ava.profile()` against the raw API payloads, and runs natural-language `ava.analyze()` questions on the same snapshot.

## Security & Reliability Guarantees

- **Keyless read-only HTTPS GET only**: fetches only `/api/v2/incidents.json`, `/api/v2/components.json`, and `/api/v2/scheduled-maintenances.json` over HTTPS with `redirect: 'manual'` (all 3xx redirects are rejected).
- **Canonical origin only.** Use an 8–24 character ASCII alphanumeric `pageId`. The optional `baseUrl` must be `https://<pageId>.statuspage.io` with an optional `/api/v2` path and trailing slash. The contract and loader reject custom domains, IP addresses, ports, credentials, query strings and fragments before fetching.
- **One byte budget.** The loader checks `Content-Length` before reading and charges each chunk once against `maxBytes` (default 16 MiB) across all endpoints, interrupted attempts and error summaries. The example captures the stream as the loader reads it and parses the raw snapshot only after `ava.source()` succeeds. Exceeding `maxBytes`, `maxIncidents` or `maxMaintenances` fails the load. HTTP 429, 5xx and transient network errors have bounded retries within one `timeoutMs` deadline.
- **Validated rows.** The loader checks page IDs, status and impact enums, and JSON booleans. It reports duplicate IDs by resource and one-based row number without including the remote value. Timestamps preserve UTC milliseconds. Missing `resolved_at`, `planned_duration_minutes` and `position` stay `NULL`.

## DuckDB Tables

| Table | Primary Key | Columns |
| --- | --- | --- |
| `incidents` | `id` | `id`, `name`, `status` (ENUM), `impact` (ENUM), `created_at`, `updated_at`, `started_at`, `resolved_at`, `duration_minutes`, `update_count`, `affected_component_count`, `shortlink`, `page_id` |
| `components` | `id` | `id`, `name`, `status` (ENUM), `position`, `is_group`, `group_id`, `only_show_if_degraded`, `created_at`, `updated_at`, `page_id` |
| `scheduled_maintenances` | `id` | `id`, `name`, `status` (ENUM), `impact` (ENUM), `scheduled_for`, `scheduled_until`, `planned_duration_minutes`, `created_at`, `updated_at`, `resolved_at`, `update_count`, `shortlink`, `page_id` |

## Known Limitations

- Public Statuspage API v2 returns a recent window (typically up to 50 recent incidents and 50 recent scheduled maintenances) without cursor pagination; this connector reads a single load-time snapshot rather than full historical archives or private pages requiring Statuspage API authentication.
- Only `resolved` and `postmortem` rows can have a duration. Open incidents remain visible with their original timestamps and a `NULL` duration. Missing or backdated timestamps also yield `NULL`. The offline fixture pairs a 60-minute resolved incident with a monitoring incident whose timestamps span 10 minutes. The `major` group has two incidents and an MTTR of 60 minutes.

## Run

Build the package first:

```sh
npm run build
```

Verify offline fixture loading, profile checks, and reference SQL without network or an LLM key:

```sh
node examples/statuspage/analyze.mjs --offline --verify-only
```

Verify against live GitHub Statuspage (`kctbh9vrtdwd`) without an LLM key:

```sh
node examples/statuspage/analyze.mjs --verify-only
```

Run end-to-end natural-language `ava.analyze()` verification on a single live snapshot against an OpenAI-compatible model:

```sh
OPENAI_MODEL=<model> OPENAI_API_KEY=<key> OPENAI_BASE_URL=<base-url> node examples/statuspage/analyze.mjs
```

## Live Verification Record

Single live snapshot loaded anonymously from `https://kctbh9vrtdwd.statuspage.io/api/v2/` (GitHub Status) on **2026-12-30**:

| Table | DuckDB `COUNT(*)` | Raw API Array Length | `ava.profile()` Null Checks |
| --- | ---: | ---: | --- |
| `incidents` | 50 | 50 | `resolved_at` nulls = 0; `duration_minutes` nulls = 2 (backdated `resolved_at < started_at`) |
| `components` | 12 | 12 | `position` nulls = 0 |
| `scheduled_maintenances` | 34 | 34 | `planned_duration_minutes` nulls = 0 |

Model used for `ava.analyze()`: `ark-code-latest` via Volcengine Ark OpenAI-compatible endpoint (`https://ark.cn-beijing.volces.com/api/coding/v3`).

### 1. `incident-sla-mttr-by-impact`

Generated SQL:

```sql
SELECT
    CAST(impact AS VARCHAR) AS impact,
    CAST(COUNT(*) AS INTEGER) AS incident_count,
    CAST(COUNT(*) FILTER (WHERE status = 'resolved') AS INTEGER) AS resolved_count,
    SUM(update_count) AS total_updates,
    SUM(affected_component_count) AS total_affected_components,
    AVG(duration_minutes) AS avg_duration_minutes,
    MAX(duration_minutes) AS max_duration_minutes
FROM "memory"."main"."incidents"
GROUP BY impact
ORDER BY incident_count DESC, impact ASC;
```

Result (exact match with reference SQL and raw API snapshot):

| impact | incident_count | resolved_count | total_updates | total_affected_components | avg_duration_minutes | max_duration_minutes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `minor` | 29 | 29 | 165 | 25 | 73.3849051724138 | 266.7647166666667 |
| `critical` | 10 | 10 | 101 | 27 | 67.04083166666666 | 265.38093333333336 |
| `major` | 8 | 8 | 57 | 17 | 91.42362708333334 | 162.32236666666665 |
| `none` | 3 | 3 | 3 | 0 | 0 | 0 |

### 2. `scheduled-maintenance-monthly-trend`

Generated SQL:

```sql
SELECT
    strftime(scheduled_for, '%Y-%m') AS month,
    CAST(COUNT(*) AS INTEGER) AS maintenance_count,
    SUM(update_count) AS total_updates,
    AVG(planned_duration_minutes) AS avg_planned_duration_minutes
FROM memory.main.scheduled_maintenances
WHERE scheduled_for IS NOT NULL
GROUP BY strftime(scheduled_for, '%Y-%m')
ORDER BY maintenance_count DESC, month DESC
LIMIT 5
```

Result (exact match with reference SQL and raw API snapshot):

| month | maintenance_count | total_updates | avg_planned_duration_minutes |
| --- | ---: | ---: | ---: |
| `2022-03` | 7 | 25 | 304.2857142857143 |
| `2025-05` | 4 | 15 | 1545 |
| `2025-04` | 2 | 7 | 1440 |
| `2022-10` | 2 | 6 | 60 |
| `2021-06` | 2 | 8 | 765 |

### 3. `component-status-health`

Generated SQL:

```sql
SELECT
    CAST(status AS VARCHAR) AS status,
    CAST(COUNT(*) AS INTEGER) AS component_count,
    CAST(COUNT(*) FILTER (WHERE is_group = TRUE) AS INTEGER) AS group_count,
    CAST(COUNT(*) FILTER (WHERE only_show_if_degraded = TRUE) AS INTEGER) AS degraded_only_count
FROM memory.main.components
GROUP BY status
ORDER BY component_count DESC, status ASC;
```

Result (exact match with reference SQL and raw API snapshot):

| status | component_count | group_count | degraded_only_count |
| --- | ---: | ---: | ---: |
| `operational` | 12 | 0 | 0 |

> Live GitHub Statuspage incidents update over time; re-running `analyze.mjs` always compares all three `ava.analyze()` results against both reference SQL and raw API counts on the exact same newly captured snapshot.

See [AI_USAGE.md](./AI_USAGE.md) for the AI usage strategy report.
