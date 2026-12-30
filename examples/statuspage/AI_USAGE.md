# AI Usage Strategy Report

## Tools & Workflow

- **Coding assistant**: Used AI coding assistance to study merged DuckDB SaaS connectors (`#1180` GitLab, `#1198` ThingSpeak, `#1203` Hugging Face Hub, `#1205` Sentry Cloud), draft the `statuspage` contract, loader, CLI integration, unit tests, example harness, and bilingual docs.
- **Human & empirical verification**: Inspected live public Atlassian Statuspage API v2 responses across three production status pages (GitHub `kctbh9vrtdwd`, Cloudflare `yh6f0r4529hb`, Discord `srhpyqt94yxb`) before finalizing conversion rules and tests.

## Specific Issues Caught & Corrected During Review

1. **Backdated incident timestamps (`resolved_at < started_at`)**: Live inspection of GitHub Statuspage (`kctbh9vrtdwd`) revealed 2 real resolved incidents where `resolved_at` precedes `started_at` (manual backdating). Rather than emitting negative durations or silently coercing them to `0`, `duration_minutes` stays `NULL` whenever `resolved_at` is missing or precedes the effective start time (`started_at ?? created_at`), while legitimately instantaneous resolutions (`resolved_at === start`) preserve `0`.
2. **No silent truncation on public Statuspage endpoints**: Live testing confirmed `/api/v2/incidents.json?limit=5` still returns 50 items. Accordingly, `maxIncidents` and `maxMaintenances` enforce strict fail-closed upper bounds rather than silently slicing responses.
3. **Pre-`new URL()` validation and error redaction**: Added raw-string checks before `new URL()` to reject `.`, `..`, `%2e`, `\`, ASCII control characters, userinfo, query strings, fragments, and trailing DNS dots; added `redirect: 'manual'` 3xx refusal, streaming per-response and cumulative `maxBytes` caps, and diagnostic redaction stripping query params and credentials.
4. **Strict scalar semantics**: Replaced permissive coercions with strict checks—`is_group` and `only_show_if_degraded` reject non-booleans like `"false"` or `1`, nullable `position` and durations stay `NULL`, enums reject unrecognized values, and timestamps preserve UTC millisecond precision.
5. **Single-snapshot reconciliation**: `examples/statuspage/analyze.mjs` captures the exact raw JSON responses returned during the single `ava.source()` load so raw API counts, `ava.profile()`, reference SQL (`CAST(SUM(...) AS BIGINT)`), and `ava.analyze()` outputs are reconciled against the identical snapshot without live drift.
6. **CLI sub-path, host boundary, and URL/client hardening caught during review**: Initial tests and adversarial review caught subtle edge cases: (a) `https://<pageId>.statuspage.io/api/v2/incidents.json` and `:port`/trailing-dot variants could fall through to `.json` file inference while unrelated domains like `mystatuspage.io` needed to stay unaffected (`isStatuspageHostUrl`); (b) WHATWG `new URL()` normalizes empty `@` userinfo and `:443` away, and `baseUrl` contract/loader validation was unified to reject IP literals, `localhost`/internal hosts, explicit ports, and mismatched `*.statuspage.io` hosts; (c) out-of-range UTC-adjusted timestamps (`> 9999` / `< 0000`) and `Date.UTC` two-digit year quirks were fixed in `parseTimestamp`; and (d) `StatuspageClient` was hardened for overflowing numeric `Retry-After`, unredacted `statusText`, abort handling during error summary reads, and mid-stream retry byte accounting.

## Live `ava.analyze()` Model & Endpoint

- **Model**: `ark-code-latest`
- **Endpoint**: `https://ark.cn-beijing.volces.com/api/coding/v3` (OpenAI-compatible Chat Completions API)
- **Verification**: Executed `node examples/statuspage/analyze.mjs` on 2026-12-30 against live GitHub Statuspage (`pageId: "kctbh9vrtdwd"`), passing all 3 natural-language cases (`incident-sla-mttr-by-impact`, `scheduled-maintenance-monthly-trend`, `component-status-health`), `ava.profile()`, and raw API count assertions.
