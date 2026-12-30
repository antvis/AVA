# Data Sources

## Load a Source

Load a path/URL directly, or save a source configuration as `source.json`:

```sh
ava source /data/sales.csv > session.json
ava source @source.json > session.json
```

Only `@file` or stdin `-` reads configuration; a plain `.json` path loads data. Do not combine configurations with `--type`. Relative paths resolve from the working directory.

## Files and Inline Rows

Extensions select the source type automatically; use `--type` when the extension is unrecognized:

| Extension | Type | Notes |
| --- | --- | --- |
| `.csv` | `csv-file` | Reader flags go in `options.options` |
| `.json` | `json-file` | Reader flags go in `options.options` |
| `.parquet` | `parquet` | No nested reader options |
| `.xlsx` | `excel` | All sheets load unless `sheets` selects them |
| `.sqlite`, `.sqlite3`, `.db` | `sqlite` | Local files only |

File configurations use `options.path`. Except SQLite, they also accept HTTP(S) URLs and `options.headers` for authentication.

CSV with a semicolon delimiter and text-preserving columns:

```json
{
  "type": "csv-file",
  "options": {
    "path": "/data/sales.csv",
    "options": { "delim": ";", "all_varchar": true }
  }
}
```

Inline rows use `json` with `options.data`. For unstructured text, extract supported facts into rows first:

```json
{ "type": "json", "options": { "data": [{ "region": "East", "sales": 10 }] } }
```

To select an Excel sheet and inclusive A1 range (`header` defaults to `true`):

```json
{
  "type": "excel",
  "options": {
    "path": "/data/sales.xlsx",
    "sheets": [{ "sheet": "Orders", "range": "B3:F100" }]
  }
}
```

## Databases

Use `@file` or stdin with authorized read-only credentials. Restrict temporary credential files to the current user and delete them after loading; exclude credentials from deliverables and logs.

Configurations have the form `{ "type": "…", "options": {…} }`:

| Type | Connection options | Notes |
| --- | --- | --- |
| `mysql` | `host`, `database`, `user`, `password` | Supports `port` and [SSH](#ssh-tunnels) |
| `postgresql` | `host`, `database`, `user`, `password`, `schema` (default `public`) | Supports `port` and [SSH](#ssh-tunnels) |
| `mongodb` | `connection`, `database` | Keep database consistent with the URI; each collection becomes a table; sampled schema may miss rare fields |
| `clickhouse` | `url`, `database`, `username`, `password` | HTTP(S), version ≥23.10 |
| `sqlserver` | `host`, `database`, `user`, `password` | SQL authentication, verified TLS; grant `SELECT` and `VIEW DEFINITION` |
| `supabase` | `accessToken`, `projectRef` | Management API token, not an anon/service-role key |
| `bigquery` | `projectId`, `dataset` | ADC or service-account JSON; runs GoogleSQL through BigQuery |

### Snowflake

```json
{
  "type": "snowflake",
  "options": {
    "account": "myorg-myaccount",
    "username": "READER",
    "authenticator": "SNOWFLAKE_JWT",
    "privateKeyPath": "/secure/rsa_key.p8",
    "warehouse": "AVA_WH",
    "role": "READER_ROLE",
    "database": "SALES",
    "schema": "PUBLIC"
  }
}
```

Queries consume warehouse credits. One source covers one schema (default `PUBLIC`) and role-visible objects. Other snowflake-sdk connection options pass through.

### SSH Tunnels

For MySQL/PostgreSQL behind a bastion, use the database address reachable from it. Add `ssh` inside `options`; obtain its SHA-256 host fingerprint over a trusted channel and omit base64 padding:

```json
{
  "ssh": {
    "host": "bastion.example.com",
    "user": "ssh-user",
    "password": "REPLACE",
    "hostKeyFingerprint": "SHA256:REPLACE_WITH_SERVER_FINGERPRINT"
  }
}
```

## Feishu Bitable

Links on `feishu.cn` and `larksuite.com` load the whole table read-only as `data`, ignoring the URL's `view` filter:

```sh
ava source "https://<tenant>.feishu.cn/base/<app_token>?table=<table_id>" > session.json
ava source "https://<tenant>.feishu.cn/wiki/<node_token>?table=<table_id>" > session.json
```

Without `?table=`, a single table is selected automatically; multiple tables are listed for selection. Wiki URLs must host Bitable, not Docx or Sheets; they require `wiki:wiki:readonly` and wiki-space membership. Keep the wiki URL: its node token is not an `appToken`.

### Credentials

The internal app needs table collaborator access and `bitable:app:readonly`; advanced permissions require manage rights. Credentials resolve from configuration, then `AVA_FEISHU_APP_ID`/`AVA_FEISHU_APP_SECRET`, then `~/.ava/feishu.json`. Terminals can bind and save them.

Alternatively load an `@file`/stdin configuration (`--type` cannot supply this source):

```json
{
  "type": "feishu-bitable",
  "options": {
    "url": "https://<tenant>.feishu.cn/base/<app_token>?table=<table_id>",
    "appId": "<app-id>",
    "appSecret": "<app-secret>"
  }
}
```

Instead of `url`, a base table accepts `appToken` and `tableId`. When both forms are present they must agree. Keep `appSecret` out of commits and deliverables.

### Cell Values

Complex cells flatten to text, lists join with commas, and dates use ISO strings. People/chats use names, attachments use filenames, and record links use IDs. Unsupported fields are omitted; unsupported formula/lookup results become null.

## DingTalk AI Table

Use the Node.js DuckDB engine for one sheet. Require explicit base ID, sheet ID, operator union ID and a short-lived internal app token with `Notable.Base.Read.All`. Keep the token out of chat and files. The CLI reads omitted settings from `DINGTALK_BASE_ID`, `DINGTALK_SHEET_ID`, `DINGTALK_UNION_ID` and `DINGTALK_ACCESS_TOKEN`. SDK calls must provide the four options explicitly.

```json
{
  "type": "dingtalk-aitable",
  "options": { "baseId": "<base-id>", "sheetId": "<sheet-id>", "operatorId": "<union-id>" }
}
```

Use `ava source @source.json --engine duckdb` and inspect `data` before querying. Preserve `_record_id` for reconciliation. Check the time zone and the meaning of missing values before aggregating. The connector only reads fields and records. Retry a failed snapshot after addressing permissions, rate limits or concurrent edits. Never report partial totals. Run `node examples/dingtalk-aitable/analyze.mjs --offline` from a built checkout to reproduce the synthetic example.

## Tencent Docs SmartSheet

Use a native OpenAPI fileID and explicit sheetID (not a sharing URL or encoded ID):

```json
{
  "type": "tencent-smartsheet",
  "options": { "fileId": "<native-openapi-file-id>", "sheetId": "<sheet-id>", "clientId": "<client-id>", "openId": "<open-id>", "accessToken": "<access-token>" }
}
```

Supply required `options.clientId`, `options.openId`, `options.accessToken` from your application's authorized OAuth flow, then run `ava source @tencent-docs.json` using a local, untracked configuration file. The loader does not read environment variables; applications resolve their own configuration before passing options. MCP `options.token` is rejected; `TENCENT_DOCS_TOKEN` is not used. No Client Secret, OAuth callback or refresh service in the loader. For encoded IDs use the separate controlled conversion described in the repository example; AVA does not scan private files or convert IDs silently.

This is a read-only single-table snapshot using native `fetch`, `getFields` and `getRecords`, no MCP SDK. It exposes DuckDB `data` with source titles and `_record_id`. Supported numeric types: text 1, number 2, checkbox 3, date/time 4, created/modified time 12/13, progress 14, phone/email 15/16, single-select 17 (not 9), currency 26, percentage 28. Restored scalars follow official FieldType/Value contracts and have native HTTP → formal loader → real DuckDB offline tests. All six restored types now also have real-API/formal-loader verification on Windows/Linux using an explicitly approved synthetic fixture. Real v2 responses omit system-time cells from values: for native 12/13 only, use record createTime/updateTime millisecond metadata when the cell is omitted; preserve explicit values/nulls and never infer from an ordinary date/title. Exact system times are compared with independently read source metadata, not merely checked through the old four-type business aggregates. Currency 26 and percentage 28 are independently confirmed by official service metadata and native OpenAPI/formal-loader round trips, not inferred from type-2 numeric fields. Both use raw DOUBLE values without formatting or scaling. OAuth and native-ID configuration still changes; do not call the migration completely lossless. Rich text is concatenated; raw numeric/progress values are not percentage-scaled; false/zero/leading-zero/empty strings are preserved; timestamps use UTC. Null/omitted cells, empty rows/tables and explicit SQL types are retained. Complex types are omitted; duplicate/reserved columns and invalid values fail the load. See examples/tencent-docs/README.md for contracts, evidence and the sales example; core regressions are kept in the existing conversion/client suites.

Options: `pageSize` 1–100 (default 100 for fields/records), `maxRecords` 1–100,000 (default 10,000), `timeoutMs` 1–110,000 (whole load, default 60,000), `maxRetries` 0–5 (default 2). Responses/paginated reads are capped at 16 MiB and 1,000 fields. Expanded snapshots also have 16 MiB UTF-8 JSON and 1,000,000-cell budgets including nulls/names/record IDs; wide tables have a lower row cap. Pages are converted incrementally. A parameterized JSON array and explicit schema create the table directly, without temporary files or a directory whitelist for analysis.

HTTP status and business `ret` are both checked. Retry only network errors and HTTP 429/500/502/503/504, with valid `Retry-After` up to 30 seconds and the overall deadline. No business error-code retries or MCP quota assumptions. Preserve upstream ret/msg, HTTP status, request IDs and selected network error name/message/code plus one cause level. Do not copy arbitrary response/error objects, stacks or headers. Exact configured credentials are replaced only in selected diagnostic strings; fields over 8 KiB are omitted whole. Non-JSON or incomplete HTTP error bodies are omitted while status/request ID remain available. Redirects are refused.

Incomplete paging, repeated IDs, changed totals/supported metadata and resource overflow fail without partial data. Stop edits during import: it is not a transactionally consistent or continuously synchronized snapshot. Multi-table, discovery, views, field-selection and writes are outside this migration. Model calls are not needed for loading/schema/SQL. See `examples/tencent-docs/README.md` for OAuth/native-ID setup, manually entered synthetic fixtures, two real natural-language sales examples and opt-in live validation.

## Google BigQuery

Use `type: 'bigquery'` through an `@file` or stdin source config:

```json
{
  "type": "bigquery",
  "options": { "projectId": "<project-id>", "dataset": "<dataset>" }
}
```

Credentials come from `options.credentials` (service-account JSON object or
JSON object string), `options.clientEmail` + `options.privateKey`, or
application-default credentials when omitted. Malformed credential JSON fails
during `ava source`; loading a source is not a live connectivity check, and API
requests perform GCP authentication/authorization. BigQuery is selected
automatically and runs read-only GoogleSQL through the
`@google-cloud/bigquery` driver (`optionalDependency`; `npm i
@google-cloud/bigquery` for real runs). Without a live GCP project, set
`"adapter": "mock"` and seed `options.tables` to run the same contract in
memory. Any non-SELECT statement is rejected before execution.

`maxBytesBilled` is a per-job processing budget: when set, it is dry-run checked
and sent as `maximumBytesBilled`. `timeoutMs` covers the whole query, including
polling and all result pages. `defaultRowLimit` is only the per-page
`getQueryResults.maxResults`; AVA manually follows page tokens in server order.
Public `maxRows` (default 200) and `maxResultBytes` (default 1 MiB) are total
output budgets. They stop further page reads without wrapping the original SQL
in an outer `LIMIT`, preserving top-level `ORDER BY`. The byte budget measures
serialized rows after SDK page reads and AVA decoding, not network bytes or
BigQuery bytes processed. Schema/profile queries omit these output budgets and
exhaust every page or fail explicitly. Values are decoded losslessly: `INT64`
digits, `NUMERIC` decimals and temporal types keep their exact string forms.

## GitHub

Load GitHub issues and pull requests with the DuckDB engine. See the [GitHub source documentation](https://ava.antv.vision/documentation/data/sources/#github) for available data and connection options.

## GitLab

Load a GitLab project's `issues` and `merge_requests` into DuckDB (read-only) via REST API v4:

```json
{
  "type": "gitlab",
  "options": { "project": "gitlab-org/cli", "since": "2026-01-01" }
}
```

Accepts `group/project` (including nested subgroups), numeric project IDs, or `gitlab.com` project URLs. Only `/-/issues` and `/-/merge_requests` page suffixes are stripped; `https://gitlab.com/acme/ops/issues` names the project `acme/ops/issues`. Complete URLs and `baseUrl` run the same raw-path checks as bare paths: `.`/`..` segments (including percent-encoded variants), backslashes, and ASCII control characters (tab/LF/CR and other C0 controls) are rejected before `new URL()` normalization and before any request. Public projects require no token. For a private `gitlab.com` project, set `options.token` or let the CLI attach `GITLAB_TOKEN` (`read_api` scope); the CLI only attaches that environment token to HTTPS `gitlab.com` targets. Self-hosted instances pass `baseUrl` (e.g. `https://gitlab.example.com`) and must set `options.token` explicitly — the environment token is never auto-attached to a self-hosted or plain HTTP target. `since` keeps all opened items and closed/merged items updated since that UTC timestamp, preserving millisecond precision; the API request starts at the whole second at or before `since - 1s`, and the final filter is precise. Pagination takes only a valid `page` from a `Link` next URL and keeps the first request's `scope`/`state`/`updated_after`/`per_page`; conflicting or repeated filters, a missing/invalid page, another project/resource, or a link carrying userinfo or credential-looking query keys stop the load before the next request. Link relation types may be quoted or unquoted (`rel="next"` / `rel=next`). Without a usable next link, a missing or empty `x-next-page` ends normally while a non-empty invalid marker fails the load. Errors show only the safe API path, never query strings or raw project/base URL input; raw network errors are redacted and wrapped in a `GitLabError` before any retry wait. `maxRecords` defaults to 10,000 (1–100,000); responses are capped at 16 MiB each and 64 MiB per load.

## Hugging Face Hub

Load a Hugging Face user or organization's `models` and `datasets` metadata into DuckDB (read-only) via the official Hub REST API (`/api/models` and `/api/datasets`):

```json
{
  "type": "huggingface",
  "options": { "author": "inclusionAI" }
}
```

Accepts an author/org handle or an HTTPS `huggingface.co/<author>` / `huggingface.co/organizations/<author>` URL. Public repositories require no token. For gated/private repos or higher rate limits on `huggingface.co`, pass `options.token` or set `HF_TOKEN` / `HUGGINGFACE_HUB_TOKEN` (the CLI attaches ambient tokens only to trusted HTTPS `huggingface.co` targets). Custom HTTPS mirrors pass `baseUrl` and must supply `options.token` explicitly. Raw handles, profile URLs, and `baseUrl` reject `.`/`..`, backslashes, and ASCII control characters before URL normalization. Pagination parses RFC 8288 `Link` headers outside quotes/angle brackets, validates same origin/endpoint/filters and non-empty unique `cursor`, rejects credential-bearing links, and rebuilds URLs strictly from initial request parameters. Responses are capped at 16 MiB per page, 64 MiB per load, and `maxRecords` defaults to 5,000 (1–20,000).

## Figma

Load one Figma Design or FigJam file with the DuckDB engine:

```json
{
  "type": "figma",
  "options": { "file": "https://www.figma.com/design/<key>/<name>" }
}
```

Set `FIGMA_TOKEN` to a personal or plan access token with `file_content:read`, `file_comments:read` and `file_versions:read`; the token's user must have access to the file. A file key or branch key works in `file`, and a `/design/<main-key>/branch/<branch-key>/<name>` link resolves to the branch key. The `node-id` query parameter is ignored because the whole file is loaded.

The source exposes `file_info`, `pages`, `nodes`, `components`, `component_sets`, `styles`, `comments` and `versions`. `nodes.in_component_definition` is true inside component definitions; exclude those instances when measuring product usage. Group component usage by `components.node_id`, not by name, because different components can share a display name. Remote components absent from the file's component map keep only `component_id`. Comments expose thread/reply state and derived `resolution_hours` for resolved roots. Versions are paginated. Timestamps are UTC; style references point into `styles` without expanding paints.

Options: `includeComments` and `includeVersions` default true; `maxNodes` 50,000, `maxComments` 10,000, `maxVersions` 500, `timeoutMs` 60,000 and `maxRetries` 2. Limits fail instead of truncating. Tier 1 file reads are heavily limited for Viewer/Collaborator seats (about 20 per month), so use a Dev or Full seat for repeated work. Only the file, comment and version GET endpoints are called; there are no writes or synchronization.

See [examples/figma](https://github.com/antvis/AVA/tree/oss-camp2026/examples/figma) for the eight-table schema, offline fixture mode, and two business examples. v1 targets one small file and one Starter-scale session: one snapshot plus one comments/version read; repeated reloads and files above the limits are outside the target. A Starter-scale live session on 2026-12-09 verified the file/component/version path, live comment conversion, and both natural-language `analyze()` cases against direct SQL.

## Atlassian Statuspage

Load a public Atlassian Statuspage status page snapshot into DuckDB (read-only, no API key required) via the official Statuspage API v2 (`/api/v2/incidents.json`, `/api/v2/components.json`, and `/api/v2/scheduled-maintenances.json`):

```json
{
  "type": "statuspage",
  "options": { "pageId": "kctbh9vrtdwd" }
}
```

Accepts an 8–24 ASCII alphanumeric `pageId` (e.g. `kctbh9vrtdwd` for GitHub Status) or an HTTPS `https://<pageId>.statuspage.io` link in the CLI. `pageId` and optional public HTTPS `baseUrl` reject `.`/`..`, percent-encoded dot segments/control chars, percent-encoded or non-ASCII/Unicode-dot authorities, empty/leading/trailing/consecutive dots, backslashes, double slashes, ASCII control characters, userinfo (including empty `@`), explicit ports, IP literals/numeric TLDs, `localhost`/`localdomain`/internal domains, mismatched `*.statuspage.io` hosts, queries, and fragments before URL normalization. Exposes up to three normalized tables — `incidents`, `components`, and `scheduled_maintenances` (select a subset with `resources`, optionally prefix names with `tablePrefix`). Missing `resolved_at`, unresolved or backdated (`resolved_at < start`) `duration_minutes`, missing `planned_duration_minutes`, and missing `position` stay `NULL`; boolean columns (`is_group`, `only_show_if_degraded`) accept only JSON booleans; status/impact enums reject unrecognized values; timestamps preserve UTC millisecond precision. All GET requests use `redirect: 'manual'` (3xx rejected), bounded retries for 429/5xx/network errors within `timeoutMs` (default 15,000 ms), and fail-closed limits (`maxIncidents` default 50, `maxMaintenances` default 50, `maxBytes` default 16 MiB including overflowing `Content-Length` pre-stream rejection). See [examples/statuspage](https://github.com/antvis/AVA/tree/oss-camp2026/examples/statuspage).
