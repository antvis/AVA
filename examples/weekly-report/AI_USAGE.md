# AI assistance and verification

For [#1131](https://github.com/antvis/AVA/issues/1131), AI assistance was used to draft the report generator, fixed DuckDB queries, tests and documentation. The implementation was checked against the existing GitHub data source contract (`issues`, `pull_requests` and `repository` columns such as `is_merged`, `merged_at`, `created_at`, `closed_at`, `assignees`, `author` and `html_url`) and the repository test suite.

## Runtime behavior

Runtime report generation does not call a model. AVA is created with an offline placeholder model only to satisfy the engine configuration; the generator calls `ava.source()` for the GitHub data source and `ava.query()` for the fixed SQL files in `queries/`. Every number and list item in the Markdown report comes from those query results. The report contains no model-generated summary.

## How results can be verified

- Each merged pull request and issue in the report links to its GitHub page, so a reader can open the source record directly.
- The window is explicit in the report: a 7-day interval in UTC, start inclusive and end exclusive. Query files use the same bounds through `{{window_start}}` and `{{window_end}}`.
- The merged pull request count can be compared with GitHub's search for the same dates, for example `repo:antvis/AVA is:pr is:merged merged:2026-12-07..2026-12-13` for the window ending `2026-12-14` (the search date range is inclusive; the SQL end is exclusive).
- New and closed issues are separated by `created_at` and `closed_at`. An issue closed in the window can be listed in both sections when it was also created in the window.
- Unassigned open issues are a current snapshot (`state = 'open'`, empty `assignees`) and are not restricted to the reporting window. The report labels them separately from weekly activity.
- The report is deterministic for the same repository, window and data; it has no generation timestamp, so unchanged data does not create a new diff. A week with no activity writes placeholders and a zero-filled chart instead of failing.
- Maintainers can rerun `node examples/weekly-report/scripts/generate.mjs --week-start <YYYY-MM-DD>` or the workflow with the same `week_start` and compare the report with GitHub.

## Safeguards added during review

- Report output is written only after every query succeeds; query failures or truncated results exit non-zero without writing a partial report, and AVA is always disposed.
- Repository input accepts only `owner/name`; week starts must be valid UTC calendar dates.
- Issue and pull request titles, authors and URLs are escaped for Markdown, and non-HTTP(S) links fall back to the canonical GitHub URL.
- The GitHub token is passed to the source only, is never written to the report, and is not logged.
