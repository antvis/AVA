# Figma file → AVA

Read one authorized Figma Design or FigJam file into AVA's DuckDB engine, then analyze its pages, layers, components, styles, comments, and version history with natural language. The connector calls only the Figma REST read endpoints `GET /v1/files/:key`, `GET /v1/files/:key/comments`, and `GET /v1/files/:key/versions`. It never exposes a write, comment-post, or delete operation, so a model routed through AVA cannot modify the source file.

## Platform research and authorization

Figma is a design collaboration workspace. A file contains pages and a node tree; instances reference reusable components and component sets; nodes reference local styles; comments carry review threads and resolution state; versions record file history. These objects support design-system adoption and design-review analysis.

Official references:

- [Figma REST API](https://developers.figma.com/docs/rest-api/)
- [Authentication](https://developers.figma.com/docs/rest-api/authentication/)
- [Scopes](https://developers.figma.com/docs/rest-api/scopes/)
- [Rate limits](https://developers.figma.com/docs/rest-api/rate-limits/)
- [File endpoints](https://developers.figma.com/docs/rest-api/file-endpoints/)
- [Comments](https://developers.figma.com/docs/rest-api/comments-endpoints/)
- [Version history](https://developers.figma.com/docs/rest-api/version-history-endpoints/)

Create a personal or plan access token with these scopes:

| Scope | Used for |
| --- | --- |
| `file_content:read` | File JSON, pages, nodes, components, styles |
| `file_comments:read` | Comment threads |
| `file_versions:read` | Version history |

The token's user must have access to the target file. A token with write scopes is still read-only through this connector because only the three GET endpoints above are called. The connector does not implement an OAuth callback or automatic refresh; pass a personal or plan access token.

**Rate limits matter for Figma.** Tier 1 file reads are limited to about 20 requests per month for Viewer/Collaborator seats (Starter-plan files can be lower), while Dev/Full seats receive per-minute limits. This connector makes one file request, one optional comment request, and a bounded number of version-history requests per load. Use a Dev or Full seat for repeated work; avoid loading the same file repeatedly during development.

### v1 target: one Starter-scale snapshot

v1 is intentionally bounded to what a small Starter-plan file can support in one verification session:

- one small Figma Design or FigJam file, one `GET /v1/files/:key` request;
- one comments read and one version-history read, either of which can be disabled;
- component usage, comment health, and version cadence from that session;
- comments and versions should exist before the load; do not add data and repeatedly reload the same file;
- files above the response/node limits, repeated reloads, and high-volume workspaces are outside this target.

The two natural-language questions are required for #1015 acceptance and were run live on 2026-12-09 against a read-only public template; see the verification record below.

## Setup

Requires Node.js 22.13+. From the repository root:

```sh
npm install
npm run build
```

If npm fails while resolving the existing development peer dependency tree, the tested local workaround is `npm install --legacy-peer-deps`.

Create an untracked `.env.local` at the repository root:

```dotenv
FIGMA_FILE=<file-key-or-figma-url>
FIGMA_TOKEN=<personal-or-plan-access-token>
OPENAI_API_KEY=<model API key>
OPENAI_MODEL=<model available from your provider>
OPENAI_BASE_URL=<optional OpenAI-compatible endpoint>
```

`.env.local` is ignored by Git. AVA does not implicitly load it: the commands below use Node's explicit `--env-file`. A token in `options.token` overrides `FIGMA_TOKEN`. The file can be a key, a branch key, or a `figma.com/design|file|proto|board` URL; the URL's `node-id` parameter is ignored because the whole file is loaded. A branch link of the form `/design/<main-key>/branch/<branch-key>/<name>` resolves to the branch key, and all three read endpoints use that key.

### SDK

```javascript
import { AVA } from '@antv/ava';

const ava = new AVA({ llm: {
  model: process.env.OPENAI_MODEL,
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: process.env.OPENAI_BASE_URL,
} });
try {
  await ava.source({ type: 'figma', options: { file: process.env.FIGMA_FILE } });
  console.log(await ava.schema());
  const result = await ava.analyze('统计每个组件被实例化的次数，并找出从未使用的组件');
  console.table(result.data);
} finally {
  await ava.dispose();
}
```

The model is required for natural-language analysis, but loading, schema discovery, and direct SQL do not call a model. The connector works with the Node.js DuckDB engine, not the browser, Python, or JavaScript engines.

### CLI

Replace the file in `source.json` with your own, leaving the token in the environment:

```sh
node --env-file=.env.local lib/cli/index.js source @examples/figma/source.json
node lib/cli/index.js schema <datasetId>
node lib/cli/index.js analyze <datasetId> "统计每个组件被实例化的次数"
node lib/cli/index.js dispose <datasetId>
```

A Figma file link is detected automatically:

```sh
node --env-file=.env.local lib/cli/index.js source "https://www.figma.com/design/<key>/<name>"
```

## Supported objects and data semantics

The source exposes eight DuckDB tables. `nodes` excludes the document root and pages; page rows live in `pages`.

| Table | Columns | Meaning |
| --- | --- | --- |
| `file_info` | `file_key`, `name`, `version`, `last_modified`, `editor_type`, `role`, `link_access`, `schema_version`, `main_file_key` | One row for the loaded file or branch. |
| `pages` | `page_id`, `name`, `page_index` | One row per page. |
| `nodes` | `node_id`, `page_id`, `page_name`, `parent_id`, `depth`, `frame_id`, `frame_name`, `name`, `node_type`, `visible`, `locked`, `x`, `y`, `width`, `height`, `component_id`, `component_key`, `component_name`, `component_set_id`, `component_set_name`, `in_component_definition`, `characters`, `font_family`, `font_size`, `font_weight`, `fill_style_id`, `stroke_style_id`, `text_style_id`, `effect_style_id`, `grid_style_id` | Every scene node. `depth` starts at 1 for a page's top-level objects. `frame_id/name` is the nearest FRAME/COMPONENT/COMPONENT_SET ancestor, falling back to the page's top-level object. |
| `components` | `node_id`, `component_key`, `name`, `description`, `component_set_id`, `component_set_name`, `remote`, `page_id`, `page_name` | Component definitions and referenced remote components. Unused local components are included. |
| `component_sets` | `node_id`, `set_key`, `name`, `description`, `remote`, `page_id`, `page_name` | Component sets (variant groups). |
| `styles` | `style_id`, `style_key`, `name`, `description`, `style_type`, `remote` | Local and referenced styles: `FILL`, `TEXT`, `EFFECT`, `GRID`. |
| `comments` | `comment_id`, `parent_id`, `thread_id`, `is_reply`, `message`, `author_id`, `author_handle`, `created_at`, `resolved_at`, `is_resolved`, `resolution_hours`, `order_id`, `node_id`, `node_name`, `page_id`, `page_name`, `x`, `y`, `reactions` | Comment threads. `resolution_hours` is derived for resolved root comments; replies have null. |
| `versions` | `version_id`, `created_at`, `label`, `description`, `author_id`, `author_handle` | Paginated version history. |

Conversion rules:

- `INSTANCE.componentId` is resolved through the file's component map; `component_name`, `component_key`, and component-set fields are null when a referenced remote component is absent from that map.
- `in_component_definition` is true for descendants of `COMPONENT` and `COMPONENT_SET`. Component usage queries should exclude those nodes to avoid counting a design system's internal structure as product usage.
- `nodes.name` is the layer name; `component_name` is the component definition name. They can differ when an instance layer is renamed.
- Text nodes expose `characters` and basic typography (`font_family`, `font_size`, `font_weight`). FigJam sticky notes expose `characters` without text-style fields.
- Style references are IDs into `styles`; fill colors, gradients, and effect parameters are not expanded into separate columns.
- Comment positions use `client_meta`: frame-relative comments expose `node_id` plus x/y; canvas and region comments expose x/y. `node_name`, `page_id`, and `page_name` are resolved from the node table when possible.
- Timestamps are UTC `TIMESTAMP` values. `lastModified`, comment times, and version times are normalized from ISO 8601.
- Unknown node types are preserved as text; categorical columns use DuckDB `ENUM` values plus any type observed in the file.
- Editor types other than `figma` and `figjam` fail the load. FigJam files expose the same generic node, text, comment, and version tables; connector relationships are not modeled.

## Reliability and limits

| Option | Default | Range / behavior |
| --- | --- | --- |
| `file` | Required | File key, branch key, or a `figma.com/design|file|proto|board` URL. |
| `token` | `FIGMA_TOKEN` | Personal or plan access token. |
| `includeComments` | `true` | Set false to skip the comment request and leave `comments` empty. |
| `includeVersions` | `true` | Set false to skip version history and leave `versions` empty. |
| `maxNodes` | 50,000 | 1–200,000. Exceeding it fails the load. |
| `maxComments` | 10,000 | 1–50,000. The comments endpoint is not paginated; exceeding it fails. |
| `maxVersions` | 500 | 1–5,000. Version history is followed through `pagination.next_page`. |
| `timeoutMs` | 60,000 | 1–110,000 ms for the whole load, including retries and pagination. |
| `maxRetries` | 2 | 0–5 for transient failures only. |

Limits and failure behavior:

- A single response is capped at 64 MiB and the whole load at 128 MiB. The expanded snapshot is capped at 64 MiB of UTF-8 JSON and 2,000,000 cells. Exceeding a limit cancels the read and fails the load; rows are never silently truncated.
- Duplicate node, comment, or version IDs fail the load. Missing required fields, invalid timestamps, non-finite geometry, and unsupported editor types fail closed.
- HTTP 429 honors `Retry-After` within the overall deadline and reports Figma's plan tier and seat-limit type. 5xx and network failures receive bounded backoff. 400/401/403/404 are not retried and include status-specific guidance.
- The configured token is redacted from diagnostic strings and nested error properties. Redirects are refused so the token is never sent to another host.
- Comments are returned as one array by the official API; the connector applies a record cap rather than assuming pagination. Versions are paginated with the documented `next_page` link.
- This is a load-time snapshot, not live synchronization. The file, comments, and versions are read sequentially, so avoid editing the source while loading. `file_info.version` can be used to compare loads.

## Reproduce the two business examples

The checked-in `fixture.json` contains a synthetic Figma response with three pages, 22 nodes, six components, one component set, four styles, eight comments, and three versions. Run the full loader → DuckDB path without a Figma account:

```sh
npm run build
node examples/figma/analyze.mjs --fixture
```

This mode replaces `fetch` only inside the example process, serves the checked-in fixture, and asserts exact SQL results. It does not require a token or network. With a model configured, it also runs the two natural-language examples and compares their results with the direct SQL results; without a model it performs deterministic checks only. Pass `--verify-only` to force deterministic checks.

To run against a real file, set `FIGMA_FILE` and `FIGMA_TOKEN`, then use:

```sh
node --env-file=.env.local examples/figma/analyze.mjs --verify-only
```

The real-file mode prints the component usage, comment health, author distribution, and version months; expected values depend on your file. With a model configured, omit `--verify-only` to run the two natural-language examples. Each natural-language result is compared with the direct SQL result before `PASS` is printed: exact semantic columns, exact row counts, exact ordering, integer counts, a 0.1 tolerance for the resolution rate and average duration, and a no-truncation check. A wrong or partially projected result fails the script.

1. **Component usage:** how many times is each component instantiated on product pages, excluding instances inside component definitions? Which defined components are never used?
2. **Comment health:** how many root comments are there, how many are resolved, what is the resolution rate, and what is the average resolution duration? Who comments most?

The fixture's verified results:

| Example | Result |
| --- | --- |
| Component usage | `1:1 Button/Primary` 4, `1:30 Card` 2, `1:20 Input` 2, `1:40 Badge` 0, `1:10 Button/Secondary` 0, `9:9 Icon` 0 |
| Comment health | 6 root comments, 2 resolved, 33.3% resolution rate, 12.0 hours average |
| Comment authors | Alice 3, Bob 2, Carol 1 |
| Version months | 2026-01 1, 2026-02 1, 2026-03 1 |

Component usage groups by `components.node_id`, not by name. Two components can share a display name while remaining distinct definitions, so the stable id is part of the identity and result ordering.

## Tests

Offline tests use mocked Figma REST responses and a real in-memory DuckDB; no network or credentials are needed:

```sh
npx vitest run figma
```

They cover URL parsing (including branch links), authentication headers, retry/backoff, `Retry-After`, redirect refusal, token redaction, node/component/style conversion, comment threads and resolution, version pagination, record limits, empty tables, CLI routing, same-named components with different ids, the two business queries, and the natural-language result comparator.

## Starter-scale verification (completed)

### Primary live session: public component file

On 2026-12-09, the public Community file `Sample Privy UIs (Community)` (`https://www.figma.com/design/WpfsCP3U8m38cTcsbBJlds`) was loaded read-only and one `source()` load produced 152 component groups, 0 comments, and 3 versions. The direct component SQL returned 152 groups; top rows: `1:422 outline/x-mark` 105, `36:2519 Type=Protected by privy` 77, `1:1977` 54, `1:428` 46, `1:990 circle` 46.

### Public comment file

The public `Bürokratt` file (`https://www.figma.com/design/JYnmhsKixyUSCSUXXfwTAA`) was read through the comments endpoint and converted to a local DuckDB table without loading the full file. It returned 249 comments, 218 root comments, 65 resolved roots, a 29.8% resolution rate, and an average resolution time of about 1193.0 hours. The full file exceeds the 64 MiB response cap, so only the comment module is used.

### Two live natural-language cases

The two live `analyze()` cases were run against a read-only business file that is intentionally not named or linked in public documentation. The component-usage and comment-health results both matched their direct SQL results and printed `PASS`.

### Quota observation

A Starter-plan file returned 429 with `Retry-After` about 4.6 days after repeated reads, and a public Pro-plan file returned a similar 429 after repeated reads. The one-snapshot/one-comment-read scope is intentional.

The generated component SQL:

```sql
SELECT c.node_id AS component_id, c.name AS component, COUNT(n.node_id) AS instances
FROM components c
LEFT JOIN nodes n
  ON n.component_id = c.node_id
 AND n.node_type = 'INSTANCE'
 AND n.in_component_definition = false
GROUP BY c.node_id, c.name
ORDER BY instances DESC, component ASC, component_id ASC;
```

The generated comment SQL:

```sql
SELECT COUNT(*) AS total_comments,
       COUNT(*) FILTER (WHERE is_resolved = true) AS resolved_comments,
       CASE WHEN COUNT(*) = 0 THEN NULL
            ELSE 100.0 * COUNT(*) FILTER (WHERE is_resolved = true) / COUNT(*) END AS resolved_pct,
       AVG(resolution_hours) FILTER (WHERE is_resolved = true) AS avg_resolution_hours
FROM comments
WHERE is_reply = false;
```

### Supplementary checks

A private read-only business file verified the full CLI `source` → `schema` → `query` → `dispose` path and a non-empty comment check; it is intentionally not named or linked in public documentation. No private file key, design id, or token is recorded here.

## Starter-scale runbook

1. Prepare a small test file with known pages, components, instances, comments, and versions. Keep it under the node and response limits.
2. Confirm the token has `file_content:read`, `file_comments:read`, and `file_versions:read`, and that its user can open the file.
3. Run one deterministic session:

```sh
node --env-file=.env.local examples/figma/analyze.mjs --verify-only
```

4. Run the CLI path:

```sh
node --env-file=.env.local lib/cli/index.js source @examples/figma/source.json
node lib/cli/index.js schema <datasetId>
node lib/cli/index.js query <datasetId> --dsl "SELECT count(*) FROM nodes"
node lib/cli/index.js dispose <datasetId>
```

5. Run the two natural-language examples with the configured model: `node --env-file=.env.local examples/figma/analyze.mjs`. Both results are compared with direct SQL and must print `PASS`; this is the #1015 acceptance step.
6. Record the file key or link, run time, generated SQL, actual results, and direct SQL comparison. Do not record the token or private business data.

### Starter-scale verification record

| Item | Value |
| --- | --- |
| Date and runtime | 2026-12-09, Windows, Node 22.17.0 |
| Public component file | `Sample Privy UIs (Community)`, `WpfsCP3U8m38cTcsbBJlds` |
| Component snapshot | 152 component groups, 0 comments, 3 versions |
| Public comment file | `Bürokratt`, `JYnmhsKixyUSCSUXXfwTAA` |
| Comment snapshot | 249 comments, 218 roots, 65 resolved roots, 29.8% resolution, ≈1193.0 hours average; full file above 64 MiB, so the comment endpoint and converter are used without a full snapshot |
| Component usage result | Direct SQL returned 152 groups; top rows: `1:422 outline/x-mark` 105, `36:2519 Type=Protected by privy` 77, `1:1977` 54, `1:428` 46, `1:990 circle` 46 |
| Comment health result | SQL over the live comment rows: 249 total comments, 218 roots, 65 resolved, 29.8%, ≈1193.0 hours average |
| Model | Configured OpenAI-compatible endpoint, `deepseek/deepseek-v4.1-flash` |
| Two natural-language cases | Run against a private read-only business file; both component-usage and comment-health results matched direct SQL and printed `PASS`. The file is intentionally not named or linked. |
| CLI | Verified on the same private read-only business file: `source`, `schema`, `query`, `dispose` passed; not named or linked. |
| Writes | None on the public files; only file, comments, and versions GET requests. The private file was read-only. |
| Quota observation | Starter 429 with `Retry-After` ≈ 398,901 seconds; public Pro file 429 with `Retry-After` ≈ 358,697 seconds after repeated reads. One snapshot plus one comments/version read is the target. |

Do not record the token or private business data in this table.

Do not commit credentials, real file keys, or private source records. In a real deployment, confirm which data/schema/profile the configured model receives before using business data; these examples use only synthetic records.

## Known limitations

- v1 targets one small file and one Starter-scale session. Repeated reloads of the same file, files above the 64 MiB/node limits, and high-volume workspaces are outside the target.
- Public comment files that exceed 64 MiB can be read only through the comments endpoint; their full component snapshot is outside the response limit.
- One file per source; no team, project, folder, or multi-file discovery.
- No writes, comment posting, deletion, or synchronization.
- Variables and cross-file library analytics require Enterprise plan features and are not part of this version.
- Images, screenshots, Dev resources, webhooks, and activity logs are not read.
- Slides, Make, and Sites files are not supported by the file JSON endpoint used here.
- Large files fail closed at the node/response/snapshot limits; page- or frame-scoped loading is not implemented.
- Remote/library component names and keys can be unavailable when the file's component map does not include them.
- Fill colors, gradients, and effect parameters are not expanded; only style references are exposed.
- FigJam diagrams expose generic nodes and text, not connector semantics.
- Comments and versions are read separately from the file snapshot and are not version-scoped.