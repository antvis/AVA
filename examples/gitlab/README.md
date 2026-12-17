# GitLab Source Example

Load a GitLab project's `issues` and `merge_requests` into DuckDB (read-only) via the GitLab REST API v4.

## Why GitLab

- **Core R&D analytics data**: Issues and Merge Requests capture backlog growth, triage/closure pace, MR review load (`user_notes_count`), and merge lead time (`merged_at - created_at`).
- **Zero-config reproducibility**: Public projects on `gitlab.com` (such as `gitlab-org/cli`) work without authentication; private projects and self-hosted GitLab instances are supported via `token` / `GITLAB_TOKEN` (`read_api` scope) and `baseUrl`.

## Tables & Columns

| Table | Primary Key | Key Columns |
| --- | --- | --- |
| `issues` | `iid` | `title`, `state` (`opened`/`closed`), `issue_type`, `author`, `assignees`, `labels`, `milestone`, `comments`, `upvotes`, `confidential`, `created_at`, `updated_at`, `closed_at`, `web_url` |
| `merge_requests` | `iid` | `title`, `state` (`opened`/`closed`/`merged`/`locked`), `is_draft`, `is_merged`, `author`, `assignees`, `reviewers`, `labels`, `milestone`, `source_branch`, `target_branch`, `comments`, `upvotes`, `created_at`, `updated_at`, `closed_at`, `merged_at`, `web_url` |

## Reproducible Analytics Examples (`gitlab-org/cli`)

```typescript
import { AVA } from '@antv/ava';

const ava = new AVA({
  llm: { model: 'gpt-4o-mini', apiKey: process.env.OPENAI_API_KEY },
  engine: { type: 'duckdb' },
});

await ava.source({
  type: 'gitlab',
  options: {
    project: 'gitlab-org/cli',
    since: '2026-12-01',
    maxRecords: 3000,
  },
});

// 1. Issue backlog & closure breakdown
const issueBacklog = await ava.query(`
  SELECT CAST(state AS VARCHAR) AS state, COUNT(*)::INTEGER AS cnt
  FROM issues
  GROUP BY state
  ORDER BY state
`);

// 2. Merged MR lead time (hours) & review comment density
const mrVelocity = await ava.query(`
  SELECT
    COUNT(*)::INTEGER AS merged_cnt,
    ROUND(AVG(epoch(merged_at - created_at) / 3600.0), 2) AS avg_lead_hours,
    ROUND(AVG(comments), 2) AS avg_comments
  FROM merge_requests
  WHERE is_merged = true
`);

await ava.dispose();
```

### Live Verification Snapshot (2026-12-17, `since: '2026-12-01'`)

- `issues`: `opened = 260`, `closed = 66` (cross-checked against GitLab REST API `x-total` for `state=opened`: `260`)
- `merge_requests`: `opened = 88`, `closed = 44`, `merged = 153`, `avg_lead_hours = 174.99`, `avg_comments = 21.92` (cross-checked against GitLab REST API `x-total` for `state=opened`: `88`)

## CLI Usage

```sh
# Public gitlab.com project URL (auto-detected)
ava source https://gitlab.com/gitlab-org/cli

# Shorthand group/project or numeric project ID
ava source gitlab-org/cli --type gitlab

# Private or self-hosted GitLab via @file
export GITLAB_TOKEN="<read_api-token>"
ava source @gitlab.json
```

## Known Limitations

- Read-only snapshot at load time (`GET /projects/:id/issues` and `GET /projects/:id/merge_requests`), not continuous synchronization.
- Combined distinct `issues + merge_requests` is capped by `maxRecords` (default `10,000`, max `100,000`) and fails closed instead of silently truncating.
- Per-response body is capped at `16 MiB` and total read per load at `64 MiB`; HTTP redirects are refused to protect `PRIVATE-TOKEN`.
