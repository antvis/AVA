# Atlassian Statuspage Data Source Example

This example loads a public read-only snapshot from an [Atlassian Statuspage API v2](https://developer.statuspage.io/) status page (default: GitHub official Statuspage `pageId: "kctbh9vrtdwd"`, no API key required) into three normalized DuckDB tables (`incidents`, `components`, `scheduled_maintenances`), verifies row counts and `ava.profile()` against the raw API payloads, and runs natural-language `ava.analyze()` questions on the same snapshot.

## Security & Reliability Guarantees

- **Keyless read-only HTTPS GET only**: fetches only `/api/v2/incidents.json`, `/api/v2/components.json`, and `/api/v2/scheduled-maintenances.json` over HTTPS with `redirect: 'manual'` (all 3xx redirects are rejected).
- **Pre-`new URL()` validation**: `pageId` must strictly match `/^[a-z0-9]{8,24}$/i` before any URL is constructed; optional `baseUrl` is validated consistently in both contract and loader to require a public ASCII HTTPS domain (valid alphabetic or `xn--` Punycode TLD) and reject `.`/`..`, percent-encoded dot segments (`%2e`) or control characters, percent-encoded or non-ASCII/Unicode-dot authorities, empty/leading/trailing/consecutive dots, backslashes, double slashes, ASCII control characters, non-HTTPS protocols, embedded credentials (including empty `@`), explicit ports, IPv4/IPv6 literals (including octal/hex/short IPv4 forms), `localhost`/`localdomain`/internal domains, query strings, fragments, and mismatched `*.statuspage.io` hosts.
- **Byte and record bounds (fail-closed)**: oversized or overflowing numeric `Content-Length` headers are rejected before streaming, and streaming UTF-8 reads enforce `maxBytes` (default 16 MiB) per response and cumulatively across the load; exceeding `maxBytes`, `maxIncidents`, or `maxMaintenances` fails explicitly without silent truncation. Bounded retries handle HTTP 429 (`Retry-After`), 5xx, and transient network errors within a single `timeoutMs` deadline. Error messages print only the safe API pathname and strip query strings, headers, and credential-like fields.
- **Strict typing & NULL semantics**: missing `resolved_at`, unresolved or backdated (`resolved_at < start`) `duration_minutes`, missing `planned_duration_minutes`, and missing `position` remain SQL `NULL` (never coerced to `0`). Boolean fields (`is_group`, `only_show_if_degraded`) accept only real JSON booleans (rejecting `"false"`, `1`, `null`). Status/impact enums reject unrecognized values. Timestamps preserve UTC millisecond precision. Response `page.id` and every record `page_id` must match the requested `pageId`, and duplicate IDs fail closed.

## DuckDB Tables

| Table | Primary Key | Columns |
| --- | --- | --- |
| `incidents` | `id` | `id`, `name`, `status` (ENUM), `impact` (ENUM), `created_at`, `updated_at`, `started_at`, `resolved_at`, `duration_minutes`, `update_count`, `affected_component_count`, `shortlink`, `page_id` |
| `components` | `id` | `id`, `name`, `status` (ENUM), `position`, `is_group`, `group_id`, `only_show_if_degraded`, `created_at`, `updated_at`, `page_id` |
| `scheduled_maintenances` | `id` | `id`, `name`, `status` (ENUM), `impact` (ENUM), `scheduled_for`, `scheduled_until`, `planned_duration_minutes`, `created_at`, `updated_at`, `resolved_at`, `update_count`, `shortlink`, `page_id` |

## Known Limitations

- Public Statuspage API v2 returns a recent window (typically up to 50 recent incidents and 50 recent scheduled maintenances) without cursor pagination; this connector reads a single load-time snapshot rather than full historical archives or private pages requiring Statuspage API authentication.
- Incidents where `resolved_at < COALESCE(started_at, created_at)` (e.g., manually backdated resolutions) yield `duration_minutes = NULL` to avoid corrupting MTTR with negative durations.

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
