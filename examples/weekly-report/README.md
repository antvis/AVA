# Weekly repository report with AVA

This example builds a reusable weekly report for repository maintainers. It reads issues, pull requests and repository metadata through AVA's GitHub data source, runs fixed read-only DuckDB SQL, and writes a Markdown report. No model is called at runtime.

The default repository is `antvis/AVA` and the default window is the previous complete Monday 00:00 UTC to Monday 00:00 UTC week (start inclusive, end exclusive).

## What the report contains

- Repository name and the UTC reporting window
- Pull requests merged in the window, with number, title, author, merge time and a link to GitHub
- Issues opened in the window, with number, title, author, open time and a link
- Issues closed in the window, with number, title, author, close time and a link
- The five oldest currently open issues without an assignee
- A character bar chart of merged pull requests per UTC day (all seven days are shown, including zero days)
- Explicit placeholders for a week with no activity
- The data source, window and GitHub links for checking the numbers

The window activity and the unassigned open issue snapshot have separate rules:

| Section | Rule |
| --- | --- |
| Merged pull requests | `pull_requests.is_merged = true` and `merged_at` in the window |
| New issues | `issues.created_at` in the window |
| Closed issues | `issues.closed_at` in the window |
| Unassigned open issues | Current snapshot where `state = 'open'` and `array_length(assignees) = 0`, ordered by `created_at` and limited to 5; not filtered by the window |
| Daily merged pull requests | Merged pull requests grouped by the UTC date of `merged_at`, zero-filled for every day in the window |

An issue can appear in both the new and closed lists when it was opened and closed in the same window. Pull requests are stored in the `pull_requests` table and are not counted as issues.

## Run manually

From the repository root, with Node.js 22.13 or newer and a GitHub token in `GH_TOKEN` or `GITHUB_TOKEN`:

```sh
npm install --legacy-peer-deps
npm run build
node examples/weekly-report/scripts/generate.mjs --repository antvis/AVA
```

The report is written to `examples/weekly-report/reports/<UTC window start>.md`, for example `reports/2026-12-07.md`.

Options:

| Option | Default | Meaning |
| --- | --- | --- |
| `-r, --repository` | `antvis/AVA` | Repository in `owner/name` format; URLs are rejected |
| `--week-start` | Previous complete UTC week | Inclusive start of a 7-day UTC window, `YYYY-MM-DD` |
| `-o, --out` | `examples/weekly-report/reports` | Output directory; created if missing |
| `-h, --help` | | Print usage |

`GH_TOKEN` is preferred over `GITHUB_TOKEN`. Public data still uses the GitHub API rate limit, so a token is recommended. Set `--week-start` to a historical date to check a known week or confirm an empty-week report.

## GitHub Actions workflow

The root workflow [`.github/workflows/weekly-report.yml`](../../.github/workflows/weekly-report.yml) runs:

- Scheduled every Monday at 01:30 UTC
- Manually with `workflow_dispatch`

Manual inputs:

| Input | Default | Meaning |
| --- | --- | --- |
| `repository` | `antvis/AVA` | Repository in `owner/name` format |
| `week_start` | Previous complete UTC week | Optional `YYYY-MM-DD` window start |

The workflow installs dependencies with `npm install --legacy-peer-deps` because this repository does not commit a lockfile, builds AVA, runs the generator with `GITHUB_TOKEN`, uploads `examples/weekly-report/reports` as an artifact, and commits the report only when its content changes. Permissions are limited to `contents: write` for the report commit.

## Reuse for another repository

In this repository, pass a different `--repository` or workflow input. To use it in another repository, copy `examples/weekly-report/` and `.github/workflows/weekly-report.yml`, add `@antv/ava` (Node.js 22.13+) and run the build before generating. The generator uses `@antv/ava` and loads these GitHub tables:

- `issues`
- `pull_requests`
- `repository`

The GitHub source is loaded with `since` set to the window start, so it keeps all open items and closed or merged items updated in the window. The queries request at most 10,000 rows and 8 MiB per query; the generator stops with an error instead of writing a truncated report. Set a later `week_start`, or analyze a smaller window, if the API record limit is reached.

## Verify the report

All statistics come directly from the fixed SQL files in [`queries/`](./queries). The report contains clickable GitHub links for every listed issue and pull request.

To check at least one number against GitHub, compare the report with GitHub's search for the same window. For example, for the window starting `2026-12-07` and ending `2026-12-14`:

- Merged pull requests: search `repo:antvis/AVA is:pr is:merged merged:2026-12-07..2026-12-13`
- New issues: search `repo:antvis/AVA is:issue created:2026-12-07..2026-12-13`
- Closed issues: search `repo:antvis/AVA is:issue closed:2026-12-07..2026-12-13`

GitHub search date ranges are inclusive; this example's query ranges use an exclusive end at Monday 00:00 UTC. Confirm individual items through the report links.

The report content depends only on the repository, window and query results - it has no generation timestamp - so rerunning the same window does not create a diff unless the data changed. For a week with no activity, the report still includes the window, placeholders and zero-filled chart.

## Files

| Path | Purpose |
| --- | --- |
| [`scripts/generate.mjs`](./scripts/generate.mjs) | Validate inputs, load the GitHub source, run queries, render Markdown and write the report |
| [`queries/repository.sql`](./queries/repository.sql) | Canonical repository name and link |
| [`queries/merged-prs.sql`](./queries/merged-prs.sql) | Pull requests merged in the window |
| [`queries/issue-activity.sql`](./queries/issue-activity.sql) | Issues opened or closed in the window, separated by `kind` |
| [`queries/unassigned-open-issues.sql`](./queries/unassigned-open-issues.sql) | Oldest five open unassigned issues |
| [`queries/daily-merged-prs.sql`](./queries/daily-merged-prs.sql) | Merged pull request counts per UTC day |
| [`reports/sample.md`](./reports/sample.md) | Sample active-week and empty-week reports |
| [`AI_USAGE.md`](./AI_USAGE.md) | How AI was used and how results are verified |
