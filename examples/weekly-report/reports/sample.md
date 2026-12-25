# Weekly report samples

These are illustrations of the Markdown written by `examples/weekly-report/scripts/generate.mjs`. Real runs write `reports/<UTC window start>.md`.

## Example: active week

````markdown
# Weekly report: antvis/AVA

- Repository: [antvis/AVA](https://github.com/antvis/AVA)
- Window (UTC): 2026-12-07T00:00:00Z to 2026-12-14T00:00:00Z (7 days, start inclusive, end exclusive)
- Data source: AVA GitHub data source (`issues`, `pull_requests`, `repository`) with fixed read-only DuckDB SQL
- Check on GitHub: [repository](https://github.com/antvis/AVA) · [issues](https://github.com/antvis/AVA/issues) · [pull requests](https://github.com/antvis/AVA/pulls)

## Weekly activity

### Merged pull requests (2)

- [#1128](https://github.com/antvis/AVA/pull/1128) Fix CLI session lifecycle — @yvonneyx, merged 2026-12-08T09:15:00Z
- [#1123](https://github.com/antvis/AVA/pull/1123) Ignore a leading UTF-8 BOM in JSON input — @qcjySONG, merged 2026-12-10T12:30:00Z

### New issues (1)

- [#1131](https://github.com/antvis/AVA/issues/1131) Weekly repository report with GitHub Actions — @yvonneyx, opened 2026-12-08T03:02:00Z

### Closed issues (1)

- [#1090](https://github.com/antvis/AVA/issues/1090) Document GitHub source fields — @someone, closed 2026-12-11T08:00:00Z

## Unassigned open issues (oldest 5)

- [#1042](https://github.com/antvis/AVA/issues/1042) Clarify GitHub source maxRecords limit — @someone, opened 2026-10-01T00:00:00Z

## Daily merged pull requests (UTC)

```text
2026-12-07 | ·                        | 0
2026-12-08 | ████████████████████████ | 1
2026-12-09 | ·                        | 0
2026-12-10 | ████████████████████████ | 1
2026-12-11 | ·                        | 0
2026-12-12 | ·                        | 0
2026-12-13 | ·                        | 0
```
````

## Example: week with no activity

````markdown
# Weekly report: antvis/AVA

- Repository: [antvis/AVA](https://github.com/antvis/AVA)
- Window (UTC): 2026-11-30T00:00:00Z to 2026-12-07T00:00:00Z (7 days, start inclusive, end exclusive)
- Data source: AVA GitHub data source (`issues`, `pull_requests`, `repository`) with fixed read-only DuckDB SQL
- Check on GitHub: [repository](https://github.com/antvis/AVA) · [issues](https://github.com/antvis/AVA/issues) · [pull requests](https://github.com/antvis/AVA/pulls)

## Weekly activity

### Merged pull requests (0)

_No pull requests were merged in this window._

### New issues (0)

_No issues were opened in this window._

### Closed issues (0)

_No issues were closed in this window._

## Unassigned open issues (oldest 5)

_No open unassigned issues._

## Daily merged pull requests (UTC)

```text
2026-11-30 | ·                        | 0
2026-12-01 | ·                        | 0
2026-12-02 | ·                        | 0
2026-12-03 | ·                        | 0
2026-12-04 | ·                        | 0
2026-12-05 | ·                        | 0
2026-12-06 | ·                        | 0
```
````
