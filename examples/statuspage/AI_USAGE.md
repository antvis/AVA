# AI Usage Strategy Report

## Tools & Workflow

- **Coding assistant**: Used AI coding assistance to study merged DuckDB SaaS connectors (`#1180` GitLab, `#1198` ThingSpeak, `#1203` Hugging Face Hub, `#1205` Sentry Cloud), draft the `statuspage` contract, loader, CLI integration, unit tests, example harness, and bilingual docs.
- **Human & empirical verification**: Inspected live public Atlassian Statuspage API v2 responses across three production status pages (GitHub `kctbh9vrtdwd`, Cloudflare `yh6f0r4529hb`, Discord `srhpyqt94yxb`) before finalizing conversion rules and tests.

## Specific Issues Caught & Corrected During Review

1. **Backdated incident timestamps (`resolved_at < started_at`)**: Live inspection of GitHub Statuspage (`kctbh9vrtdwd`) revealed 2 real resolved incidents where `resolved_at` precedes `started_at` (manual backdating). Rather than emitting negative durations or silently coercing them to `0`, `duration_minutes` stays `NULL` whenever `resolved_at` is missing or precedes the effective start time (`started_at ?? created_at`), while legitimately instantaneous resolutions (`resolved_at === start`) preserve `0`.
2. **No silent truncation on public Statuspage endpoints**: Live testing confirmed `/api/v2/incidents.json?limit=5` still returns 50 items. Accordingly, `maxIncidents` and `maxMaintenances` enforce strict fail-closed upper bounds rather than silently slicing responses.
3. **Pre-`new URL()` validation and error redaction**: Added raw-string checks before `new URL()` to reject `.`, `..`, `%2e`, `\`, ASCII control characters, userinfo, query strings, fragments, and trailing DNS dots; added `redirect: 'manual'` 3xx refusal, streaming per-response and cumulative `maxBytes` caps, and diagnostic redaction stripping query params and credentials.
4. **Strict scalar semantics**: Replaced permissive coercions with strict checks—`is_group` and `only_show_if_degraded` reject non-booleans like `"false"` or `1`, nullable `position` and durations stay `NULL`, enums reject unrecognized values, and timestamps preserve UTC millisecond precision.
5. **Single-snapshot reconciliation.** The example captures the bytes requested by the loader with no read-ahead and parses the snapshot after the load succeeds. Mock streams cover cancellation before reading a declared oversized body and cancellation partway through a chunked response.
6. **URL and CLI review.** The CLI tests cover encoded separators, Unicode dots, credentials, malformed ports and unrelated hosts. Since a custom hostname can resolve to a private address, the contract and Node loader now accept only the canonical origin for the supplied page ID.
7. **Regression tests from the PR review.** The tests reproduced the original 35-minute average for one 60-minute resolution and one monitoring row with a 10-minute span. The DuckDB query and raw fixture checks now expect 60 minutes. Interrupted streams and HTTP error summaries consume the same byte budget as successful reads. A 700-byte attempt leaves exactly 324 bytes of a 1,024-byte budget. Duplicate errors include only the resource and row number, even for a long ID containing a newline and a synthetic query value.

## Live `ava.analyze()` Model & Endpoint

- **Model**: `ark-code-latest`
- **Endpoint**: `https://ark.cn-beijing.volces.com/api/coding/v3` (OpenAI-compatible Chat Completions API)
- **Verification**: Executed `node examples/statuspage/analyze.mjs` on 2026-12-30 against live GitHub Statuspage (`pageId: "kctbh9vrtdwd"`), passing all 3 natural-language cases (`incident-sla-mttr-by-impact`, `scheduled-maintenance-monthly-trend`, `component-status-health`), `ava.profile()`, and raw API count assertions.
