# AI usage strategy report

## Scope

AI assistance was used to inspect issue #1015 and the repository's existing DuckDB snapshot loaders, compare the official Figma REST API objects (file document, components, component sets, styles, comments, versions), draft the connector/tests/docs, and investigate validation failures.

## Guardrails

- Ground the implementation in the existing `DataSourceConfig` → loader → DuckDB flow used by GitHub and Notion; do not introduce a new remote SQL engine or agent framework.
- Read the official Figma REST API documentation before implementing field conversion; do not infer node, comment, or version shapes.
- Permit only three read endpoints inside the connector: file JSON, comments, and version history. Do not expose comment posting, file editing, deletion, or an arbitrary request surface to the analysis model.
- Treat the fetched response as untrusted input. Validate required fields, reject duplicate IDs, bound response and snapshot sizes, and fail closed instead of loading partial data.
- Keep the fixture synthetic and checked in. Do not include credentials, real file keys, or private source records in tracked artifacts. Redact the configured token from diagnostics.
- Do not implement an embedded write or fixture script against Figma. The connector is strictly read-only; the example's `--fixture` mode serves a local synthetic response only.

## Verification strategy

- Exercise the URL/key parser, authentication header, fixed API paths, retry/backoff, `Retry-After`, redirect refusal, deadline, and token redaction over mocked `fetch` responses.
- Test conversion edge cases independently: hidden/locked nodes, null bounding boxes, nested component definitions, remote components missing from the component map, text and typography, style references, comment threads, replies, resolved/unresolved roots, region and frame-relative positions, paginated versions, duplicates, unsupported editors, and malformed required fields.
- Test record limits and snapshot budgets for nodes, comments, versions, response bytes, and expanded cells; assert that exceeding a limit fails without partial data.
- Run the real loader against the checked-in fixture with a real in-memory DuckDB, not only intermediate JavaScript objects. Assert the two business SQL results, empty-table schemas, cleanup idempotence, and failed-load disposal.
- Verify CLI URL detection, `--type figma`, `FIGMA_TOKEN` fallback, and DuckDB-only engine routing.
- Keep the deterministic fixture assertions independent of an LLM's assessment of its own answer. The optional natural-language run checks the model's SQL result against the same deterministic query.

## Review still required

The contributor and maintainers should review the code and supporting evidence before merge and confirm the public source/config contract (option names, `file`/`FIGMA_TOKEN`, table names, and field mapping). Static TypeScript checks, the offline test suite, lint, and the build pass. On 2026-12-09 a Starter-scale live session against an authorized test file verified the full loader, component/version SQL, live comment conversion, and the CLI source/schema/query/dispose path. v1 is intentionally scoped to one small file, one file snapshot, and one comment/version read per session; repeated reloads and files above the 64 MiB/node limits are outside that target. The two natural-language examples are offline fixture assertions; a live model run is an optional extension when separate model credentials are available. Large public design files that exceed the response cap fail closed; no universal-file or transactional-snapshot guarantee is inferred.