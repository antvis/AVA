# Figma source research notes

## Why Figma

Figma is a core design collaboration SaaS. A single file contains pages, a layer tree, component instances, component and component-set definitions, style references, review comments, and version history. Those objects answer practical questions that AVA's DuckDB analysis can serve:

- Which components are actually used, and which are defined but never instantiated?
- Which screens carry the most layers, hidden layers, or text?
- Are review comments being resolved, and how long do they take?
- How often is the design refreshed?

The official REST API exposes these objects through read-only GET endpoints with explicit scopes and rate limits. A personal or plan access token is enough; no OAuth callback or write scope is required for this version.

## Authorization

| Scope | Purpose |
| --- | --- |
| `file_content:read` | File JSON, pages, nodes, components, styles |
| `file_comments:read` | Comment threads |
| `file_versions:read` | Version history |

The token's user must have access to the file. The connector never sends a write request, even if the token has write scopes. Tokens are read from `options.token` or `FIGMA_TOKEN` and redacted from diagnostics.

## Scope

In scope:

- One Figma Design or FigJam file, current snapshot (a branch key is accepted; `/branch/<branch-key>` links resolve to the branch key for all three reads).
- Pages, scene nodes, hierarchy, visibility/lock, geometry, component instances, component/component-set definitions, style references, text and basic typography.
- Comment threads, replies, resolution state and duration, authors, positions, reactions.
- Paginated version history.

Out of scope:

- Writes, comment posting, deletion, synchronization.
- Variables and cross-file library analytics (Enterprise plan features).
- Team, project, folder, or multi-file discovery.
- Images/screenshots, Dev resources, webhooks, activity logs.
- Slides, Make, and Sites files.
- Page- or frame-scoped partial loading.
- Full color/gradient/effect value expansion.

## Technical route

`ava.source({ type: 'figma', options })` uses the existing DuckDB snapshot flow:

1. Parse the file key or supported Figma URL.
2. Read the file JSON, optional comments, and optional version pages through the fixed `https://api.figma.com` base.
3. Validate and flatten the document into eight tables.
4. Create typed DuckDB tables with primary keys and parameterized inserts.
5. Use `schema`, `profile`, `query`, and `analyze` exactly as with any other AVA source.

The connector exposes only `getFile`, `getComments`, and `getVersions`; there is no generic request method and no write operation.

## Data model

| Table | Main content |
| --- | --- |
| `file_info` | File key, name, version, last-modified time, editor type, role, link access, schema version, main file key |
| `pages` | Page id, name, index |
| `nodes` | One row per scene node with page/frame context, type, visibility, geometry, component reference, text, and style references |
| `components` | Component definitions plus referenced remote components |
| `component_sets` | Component sets (variant groups) |
| `styles` | `FILL`, `TEXT`, `EFFECT`, and `GRID` style references |
| `comments` | Thread id, reply flag, message, author, created/resolved times, derived resolution hours, node/page context, position, reaction count |
| `versions` | Version id, creation time, label, description, author |

Derived semantics:

- `in_component_definition` marks descendants of `COMPONENT`/`COMPONENT_SET`; component usage queries exclude them.
- Component usage groups by `components.node_id`, not by name: different components can share a display name while remaining separate definitions.
- `component_id` is the instance's referenced component node id. Component key/name/component-set fields are resolved from the file's component map; unresolved remote components keep only the id.
- `frame_id/name` is the nearest FRAME/COMPONENT/COMPONENT_SET ancestor, falling back to the page's top-level object.
- `resolution_hours` is computed only for resolved root comments; replies have null.
- Timestamps are UTC `TIMESTAMP` values.

## Rate limits and reliability

Figma's Tier 1 file endpoints are heavily limited for Viewer/Collaborator seats: about 20 requests per month, with lower limits for some Starter-plan files. Dev/Full seats receive per-minute limits. The connector therefore makes one file request, one optional comment request, and a bounded number of version pages per load. A load-time snapshot avoids repeated polling.

Reliability rules:

- One response is capped at 64 MiB; the load is capped at 128 MiB; the expanded snapshot is capped at 64 MiB and 2,000,000 cells.
- Node, comment, and version counts are bounded; exceeding a bound fails instead of truncating.
- Duplicate ids, missing required fields, invalid timestamps/geometry, and unsupported editor types fail closed.
- 429 honors `Retry-After` within the deadline and reports plan tier/seat-limit headers. 5xx and network errors receive bounded backoff. 400/401/403/404 are not retried.
- Redirects are refused, and the token is redacted from error strings/causes.
- File, comments, and versions are read sequentially; this is not a transactional snapshot.

## Verification performed here

- Offline mocked-REST tests over the real loader and a real in-memory DuckDB.
- Checked-in synthetic fixture with three pages, 22 nodes, six components, one component set, four styles, eight comments, and three versions.
- Deterministic SQL assertions for component usage, comment resolution, author distribution, and version months.
- A branch-link case asserting that `/design/<main-key>/branch/<branch-key>/<name>` sends all three requests with the branch key.
- A same-name regression: all fixture components are renamed to one shared display name; the query still returns separate rows by `node_id` with their original counts.
- Natural-language result comparator tests: correct results pass; unrelated, merged, reordered, over-projected, non-integer, out-of-tolerance, and truncated results fail.
- Empty-table/schema tests, limit failures, cleanup idempotence, and failed-load disposal.
- CLI detection, token fallback, invalid option rejection, and DuckDB-only routing.
- URL parsing for `design`, `file`, `proto`, and `board`; rejection of Slides/Make/Sites and non-Figma hosts.
- Response/redirect/rate-limit/timeout/token-redaction tests at the HTTP client layer.

The v1 verification target is one Starter-scale session: one small file snapshot plus one comments read and one version read, with either optional read disabled when needed.

On 2026-12-09 that target was completed against the `App Clips (Community)` test file (`Y4DJ…9HO`, full link in the PR discussion): the full loader, component/version SQL, and CLI source/schema/query/dispose path passed with 266 nodes, 20 components, and one version. Live comments were verified after temporary test comments were added: two roots, one reply, one resolved root, 50% resolution, and a 0.06-hour average; those comments were deleted afterward. The file's Starter-plan Tier 1 limit then returned 429 with `Retry-After` about 4.6 days, confirming the documented quota warning and why v1 is scoped to one snapshot rather than repeated reloads.

The two natural-language examples are verified against the checked-in fixture. A live model run is an optional extension when model credentials are available, not part of the Starter-scale acceptance target.

## Known limitations

- v1 targets one small file and one Starter-scale session; repeated reloads, files above the response/node limits, and high-volume workspaces are outside the target.
- The two natural-language examples are offline fixture assertions; a live model run requires separate credentials and is optional.
- Single file; no team/project/multi-file discovery.
- No Variables or Library Analytics; those require Enterprise plan features.
- No writes or synchronization.
- No image/screenshot or full paint/effect expansion.
- Slides/Make/Sites unsupported.
- Large files fail at the configured bounds; page/frame-scoped loading is future work.
- Remote component metadata may be unresolved.
- Comments are not version-scoped.