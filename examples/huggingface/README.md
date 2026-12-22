# Hugging Face Hub Data Source Example

This example loads public `models` and `datasets` metadata for a Hugging Face Hub organization (default: `inclusionAI`) using native `fetch` against the official [Hugging Face Hub API](https://huggingface.co/docs/hub/api) (`GET /api/models` and `GET /api/datasets`), registers both tables in DuckDB, and runs two natural-language `ava.analyze()` questions on the same snapshot.

## Security & Pagination Guarantees

- **Read-only GET only**: calls only `/api/models` and `/api/datasets` with `redirect: 'manual'` (3xx redirects are rejected so credentials cannot leak).
- **Scoped ambient token**: the CLI automatically attaches `HF_TOKEN` / `HUGGINGFACE_HUB_TOKEN` only to trusted HTTPS `huggingface.co` targets. Custom mirrors require an explicit `options.token`.
- **Safe path & URL validation**: raw author handles, profile URLs, and `baseUrl` reject `.`/`..`, percent-encoded dot segments, backslashes, and ASCII control characters before `new URL()` normalization. Non-HTTPS `baseUrl`, userinfo, query strings, and fragments are rejected.
- **Strict RFC 8288 pagination**: `Link` headers are split outside `<...>` targets and quoted strings; only a single non-empty, unseen `cursor` is taken, and the next URL is rebuilt strictly from the initial `author`, `limit`, and `full` parameters. Pagination links carrying credentials, switching origin/endpoint, or repeating a cursor abort before the next request.
- **Secret redaction & resource bounds**: error diagnostics print only the API pathname (never query strings or raw input), redact configured tokens and credential-looking query pairs, and wrap network errors in `HuggingFaceError` before any retry wait. Responses are capped at 16 MiB per page, 64 MiB per load, and `maxRecords` across both tables (default 5,000, max 20,000).

## Run

Build the package first:

```sh
npm run build
```

Verify snapshot loading and reference SQL without an LLM key:

```sh
node examples/huggingface/analyze.mjs --verify-only
```

Run both natural-language `ava.analyze()` questions against an OpenAI-compatible model:

```sh
OPENAI_MODEL=<model> OPENAI_API_KEY=<key> OPENAI_BASE_URL=<base-url> node examples/huggingface/analyze.mjs
```

## Live Verification Record

Snapshot loaded anonymously from `https://huggingface.co` for `inclusionAI` on **2026-12-22** (`NODE_USE_ENV_PROXY=1` when behind an HTTP proxy; `268` models and `42` datasets loaded via multi-page RFC 8288 cursor pagination). Model: `deepseek/deepseek-v4.1-flash` (OpenAI-compatible endpoint).

### 1. `model-pipeline-breakdown`

Generated SQL:

```sql
SELECT
  COALESCE(pipeline_tag, 'unspecified') AS pipeline_tag,
  COUNT(*)::INTEGER AS model_count,
  SUM(downloads)::INTEGER AS total_downloads,
  SUM(likes)::INTEGER AS total_likes
FROM "memory"."main"."models"
GROUP BY COALESCE(pipeline_tag, 'unspecified')
ORDER BY total_downloads DESC, pipeline_tag ASC
```

Top rows (14 groups total, exact match with reference query):

| pipeline_tag | model_count | total_downloads | total_likes |
| --- | ---: | ---: | ---: |
| `text-generation` | 80 | 206,148 | 6,391 |
| `any-to-any` | 13 | 181,000 | 1,161 |
| `video-to-video` | 1 | 143,413 | 29 |
| `image-text-to-text` | 48 | 131,072 | 964 |
| `unspecified` | 101 | 112,272 | 1,633 |
| `text-to-speech` | 4 | 30,665 | 445 |
| `text-to-image` | 8 | 20,116 | 1,482 |

### 2. `ecosystem-comparison`

Generated SQL:

```sql
WITH models_stats AS (
    SELECT
        'models' AS asset_type,
        CAST(COUNT(*) AS INTEGER) AS repo_count,
        CAST(SUM(downloads) AS BIGINT) AS total_downloads,
        CAST(SUM(likes) AS BIGINT) AS total_likes,
        ROUND(AVG(likes), 2) AS avg_likes
    FROM memory.main.models
),
datasets_stats AS (
    SELECT
        'datasets' AS asset_type,
        CAST(COUNT(*) AS INTEGER) AS repo_count,
        CAST(SUM(downloads) AS BIGINT) AS total_downloads,
        CAST(SUM(likes) AS BIGINT) AS total_likes,
        ROUND(AVG(likes), 2) AS avg_likes
    FROM memory.main.datasets
)
SELECT asset_type, repo_count, total_downloads, total_likes, avg_likes
FROM models_stats
UNION ALL
SELECT asset_type, repo_count, total_downloads, total_likes, avg_likes
FROM datasets_stats
ORDER BY asset_type ASC;
```

Result (exact match with reference query):

| asset_type | repo_count | total_downloads | total_likes | avg_likes |
| --- | ---: | ---: | ---: | ---: |
| `datasets` | 42 | 342,627 | 663 | 15.79 |
| `models` | 268 | 856,007 | 13,179 | 49.18 |

> Live Hugging Face Hub download and like counts drift continuously; re-running `analyze.mjs` compares both model-generated queries against the reference SQL on the same loaded snapshot.

## AI Usage Disclosure

- **Development & review**: Assisted by Antigravity AI coding agent for scaffolding the contract, loader, tests, and docs following the existing `gitlab` loader blueprint in this repository. All code was verified locally via Vitest, ESLint, TypeScript build, and live Hugging Face Hub API queries.
- **Example `ava.analyze()` run**: Executed using `deepseek/deepseek-v4.1-flash` via an OpenAI-compatible endpoint.
