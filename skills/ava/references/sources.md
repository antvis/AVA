# Data sources

## Connect a source

Pass a path or URL directly, or save a configuration in `source.json` and load it with `@`.

```sh
ava source /data/sales.csv > session.json
ava source @source.json > session.json
```

Use `@file` or standard input (`-`) for configuration. A plain `.json` path loads data. Use configuration and `--type` separately. Relative paths resolve from the working directory. Sources listed in the same invocation share a session.

## Data profiling

Inspect the samples and types in `ava schema`. For unfamiliar files, try `ava profile "$id" --metrics row_count,null_count,distinct_count,min,max`. The flag replaces the defaults, which also include `top_values` and `mean`. Profiling incurs compute cost. For large tables, aggregate over authorized partitions first.

Samples can expose duplicate keys, invalid dates and precision loss. Verify uniqueness and additivity on the full population. Check coverage for each group and period against the business calendar and eligibility roster.

| Finding | Source checks |
| --- | --- |
| Missing data or order-of-magnitude shifts after parsing | Check the worksheet, header, delimiter, leading zeros in string IDs, decimal and thousands separators, currency and units. Retain raw values and quantify the parse failure rate and omitted volume |
| Repeated keys or mixed aggregation levels | Check duplicates by release, stable entity key, event and timestamp. Compare row counts, unmatched keys and amounts before and after joins. Reconcile each aggregation level separately |
| Uneven time coverage | Distinguish the event that determines eligibility from the reporting period and ingestion timestamp. Check late arrivals, holidays, immature cohorts and gaps over comparable windows. Preserve the distinction between unknown, zero and inapplicable |

## Query constraints

`ava source` selects the engine. Follow the schema's `language` and `instructions`. Use one read-only SELECT statement, optionally with CTEs. When delivering SQL, specify the dialect, execution status and outstanding checks.

By default `ava query` returns at most 200 rows or 1 MiB. Inspect `truncated` and `truncatedBy` before comparing `rowCount` with `data.length`. Push aggregation, sorting and window functions down to the source. When the full series is essential, see `ava query --help`, adjust `--max-rows` (up to 10,000) and `--max-result-bytes` and recheck both limits.

Omit FORMAT, SETTINGS and INTO OUTFILE in ClickHouse. In Snowflake preserve identifier case from the column list, use read-only SQL and avoid SYSTEM$ functions, stored procedures and dynamic IDENTIFIER calls.

## Files and inline data

Specify `--type` if extension detection fails.

| Extension | Type | Reader options |
| --- | --- | --- |
| `.csv` | `csv-file` | Set reader parameters in `options.options` |
| `.json` | `json-file` | Use `options.options` and check for newline-delimited or nested data |
| `.parquet` | `parquet` | No nested reader options |
| `.xlsx` | `excel` | Loads all worksheets by default. Select with `sheets` |
| `.sqlite`, `.sqlite3`, `.db` | `sqlite` | Local files only |

Set `options.path` for files. All formats except SQLite accept HTTP(S) URLs and authentication via `options.headers`. This semicolon-delimited CSV preserves identifiers as text.

```json
{
  "type": "csv-file",
  "options": {
    "path": "/data/sales.csv",
    "options": { "delim": ";", "all_varchar": true }
  }
}
```

For inline rows use `json` and `options.data`. Extract verifiable records from unstructured content and preserve their provenance.

```json
{ "type": "json", "options": { "data": [{ "region": "East", "sales": 10 }] } }
```

Excel supports worksheet selection and inclusive A1 ranges. The default for `header` is `true`.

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

Pass authorized read-only credentials via `@file` or standard input. Restrict temporary credential files to the current user and clean them up according to local policy. Exclude credentials from reports, logs and code.

| `type` | Connection settings in `options` | Notes |
| --- | --- | --- |
| `mysql` | `host`, `database`, `user`, `password` | Optional `port` and [SSH](sources.md#ssh-tunneling) |
| `seekdb` | `host`, `database`, `user`, `password` | MySQL protocol, port 2881 by default, optional [SSH](sources.md#ssh-tunneling). DuckDB filters `ENUM` labels locally |
| `postgresql` | `host`, `database`, `user`, `password`, `schema` (default `public`) | Optional `port` and [SSH](sources.md#ssh-tunneling) |
| `mongodb` | `connection`, `database` | Match the database in the URI. Each collection maps to a table. Schema inference by sampling may miss rare fields |
| `clickhouse` | `url`, `database`, `username`, `password` | HTTP(S), version ≥23.10 |
| `sqlserver` | `host`, `database`, `user`, `password` | SQL authentication and verified TLS. Requires `SELECT` and `VIEW DEFINITION` |
| `supabase` | `accessToken`, `projectRef` | Management API token |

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

Queries consume warehouse credits. Each source loads objects visible to the active role in one schema (default `PUBLIC`). Other connection options pass through to snowflake-sdk.

### SSH tunneling

For MySQL, seekdb and PostgreSQL behind a bastion, specify the database address reachable from the bastion. Add `ssh` to `options`. Obtain the SHA-256 host key fingerprint through a trusted channel and omit Base64 padding.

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

## Feishu Base

Load `feishu.cn` and `larksuite.com` links read-only into DuckDB. A URL with `?table=` loads that table as `data`. Otherwise the connector loads all tables under their original names. The URL's `view` parameter does not filter records.

```sh
ava source "https://<tenant>.feishu.cn/base/<app_token>?table=<table_id>" > session.json
ava source "https://<tenant>.feishu.cn/base/<app_token>" > session.json
ava source "https://<tenant>.feishu.cn/wiki/<node_token>?table=<table_id>" > session.json
```

Each table has a `record_id` primary key, renamed `record_id_2` on collision. Linked fields display the target's primary field value. In a full base, single-value links also expose `<field>_record_id` with a `MANY_TO_ONE` relationship. Join it to the target `record_id`. A wiki URL must point to a base and requires `wiki:wiki:readonly` and space membership. Preserve the original URL because node tokens and app tokens serve different purposes.

### Authentication

Internal apps require collaborator access and `bitable:app:readonly`. Advanced permissions require administrative access. Credentials resolve in order from configured `appId` and `appSecret` or an app-issued `accessToken`, then `AVA_FEISHU_APP_ID` and `AVA_FEISHU_APP_SECRET`, then `~/.ava/feishu.json`. The terminal supports binding app credentials. Apps created with personal accounts such as Doubao may return `Feishu Error 21001`.

To load a configuration instead of a direct URL, pass `@file` or standard input.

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

Use `appToken` in place of `url` and add `tableId` for a single table. Values supplied together must agree. Use `viewId` to load a single table's view and `timeZone` to override the base time zone with an IANA identifier.

### Cell types

Field metadata determines column types. Dates use the base time zone and map to `DATE`. Date-times and creation or modification times map to `TIMESTAMP`. Unchecked boxes map to `false`. Multi-select, person, group, attachment, link and lookup fields become `VARCHAR[]` if any row has multiple values. Use `list_contains` or `UNNEST` for arrays. Otherwise these fields are scalar. Formulas use their result type, auto-increment fields use `BIGINT`, and workflow and button fields are skipped. Record search retrieves 500 rows per page and fails if the collected count differs from the reported total.

## Tencent Docs Smart Sheets

`type: "tencent-smartsheet"` loads one sheet into DuckDB. Configure `fileId`, `sheetId`, `clientId`, `openId` and `accessToken`. Query `data` for a single source or `<sourceName>.data` for multiple sources. See the [Tencent Docs connector](https://ava.antv.vision/documentation/data/online-services/tencent-smartsheet/).

## GitHub

Follow project rules and use a verified identity for GitHub. Pass a repository URL to `ava source` for `issues`, `pull_requests`, daily `star_history`, published `releases` and the current `repository` snapshot. Select tables via `options.tables`. Compare releases with stars using `releases` and `star_history`. Use `repository` for current star and fork counts. Compare [seven-day merge rates](methods/behavior/fixed-horizon-outcomes.md) by opening week with `pull_requests`. Add other authorized sources in the same invocation. See the [GitHub connector](https://ava.antv.vision/documentation/data/online-services/github/).
