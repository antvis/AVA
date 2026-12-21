# Analyze Langfuse Cloud model calls with AVA

The `langfuse` source loads a read-only snapshot of one project's model calls into DuckDB. A trace can contain several calls, so the unit of analysis is a `GENERATION` observation. The default window covers the last seven days.

- Which models reported the most tokens? How many calls lack a token total?
- How many calls and errors did each model have? What percentage of calls with a known level failed?

The [two examples](./cases.mjs) run against the same table. The [verification notes](./VERIFICATION.md) include the actual model-generated SQL and a comparison with the source records.

## Run without credentials

From the repository root, use Node.js 22.13 or newer.

```sh
npm install --legacy-peer-deps
npm run build
node examples/langfuse/analyze.mjs --fixture --verify-only
```

This runs the native loader and both reference queries on seven synthetic observations. The fixture includes a zero token count, an error without usage, missing levels and a model with no known totals. The script checks the results against hand-calculated rows.

## Connect a project

**Check the usage unit first.** Use this source only when every reported `usageDetails.total` for `GENERATION` observations in the selected window counts tokens. AVA copies each total into `total_tokens` without detecting or converting [usage units](https://langfuse.com/docs/observability/features/token-and-cost-tracking). Totals in seconds or mixed units can distort the ranking. For example, 60 seconds would rank above 27 tokens.

In **Project Settings → API Keys**, create a project key with [Viewer permissions](https://langfuse.com/faq/all/read-only-api-keys). Use the project ID from the project URL and the [regional origin](https://langfuse.com/security/data-regions) where the account lives. The supported origins are `https://cloud.langfuse.com`, `https://us.cloud.langfuse.com` and `https://jp.cloud.langfuse.com`. Omit the trailing slash.

Copy [source.json](./source.json) to a private file outside the repository. Set `options.baseUrl`, `options.projectId` and `options.secretKey` in that file. Use a separate file for each project. Keep credentials out of version control and command history.

```sh
# Create a private copy, then edit it before running the example.
(umask 077 && cp -n examples/langfuse/source.json ~/langfuse.local.json)
node examples/langfuse/analyze.mjs --source ~/langfuse.local.json --verify-only
```

The example needs at least one generation for comparison. The loader supports an empty project and returns a typed empty table. For a fresh project, see [how the test data was prepared](./VERIFICATION.md).

## Ask both questions

Set `OPENAI_MODEL` and `OPENAI_API_KEY` for an OpenAI-compatible Chat Completions provider. For a local model, also set `OPENAI_BASE_URL` to its API root, for example `http://127.0.0.1:8080/v1`. Use a local placeholder key only when your local server accepts it. The Langfuse Viewer key is separate from these model credentials.

```sh
node examples/langfuse/analyze.mjs --fixture
node examples/langfuse/analyze.mjs --source ~/langfuse.local.json
```

The first command uses the fixture with a real model. The second uses your project and a real model. The script loads once, calls `ava.analyze()` twice and compares each result against a separate reference query on the same snapshot. It exits with a failure for a truncated result or a mismatch in models, columns, values or ordering. `--verify-only` skips model calls. Choose a provider appropriate for the data you share with it.

## Use the SDK

Pass the same source object to `ava.source()`. This example reads the private file created above.

```js
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AVA } from '@antv/ava';

const source = JSON.parse(await readFile(join(homedir(), 'langfuse.local.json'), 'utf8'));
const ava = new AVA({ llm: { model: 'offline' } });
try {
  await ava.source(source);
  const result = await ava.query('SELECT model, count(*) AS calls FROM generations GROUP BY model');
  console.table(result.data);
} finally {
  await ava.dispose();
}
```

## Use the CLI

Pass the private source file with `@file` or pipe the same JSON to `ava source -`. Set `ID` to the returned dataset ID before running the remaining commands.

```sh
node lib/cli/index.js source "@$HOME/langfuse.local.json"
node lib/cli/index.js schema "$ID"
node lib/cli/index.js profile "$ID"
node lib/cli/index.js query "$ID" --dsl "SELECT model, sum(total_tokens) AS tokens FROM generations GROUP BY model"
node lib/cli/index.js dispose "$ID"
```

## Query options

| Option | Default | Meaning |
| --- | --- | --- |
| `fromStartTime` | Seven days before the upper bound | Inclusive call start |
| `toStartTime` | Time the load starts | Exclusive call start |
| `pageSize` | 100 | 1–1,000 observations per request |
| `maxRecords` | 10,000 | 1–100,000 distinct calls per load |
| `timeoutMs` | 60,000 | One network deadline for all pages, 1–110,000 ms |

Use ISO 8601 timestamps with a zone and at most millisecond precision, e.g. `2026-12-20T08:00:00+08:00`. The interval is fixed before the first request. A snapshot can change on reload as telemetry arrives. The API does not guarantee a transaction across pages.

## Table and counting rules

| Column | DuckDB type | Meaning |
| --- | --- | --- |
| `start_time` | TIMESTAMP | Observation start in UTC |
| `end_time` | TIMESTAMP | Observation end in UTC, nullable |
| `model` | VARCHAR | Reported name, including `''`. Missing or null names become `NULL`. |
| `total_tokens` | BIGINT | Nonnegative `usageDetails.total` (see [usage unit](#connect-a-project)). Missing totals become `NULL`. |
| `level` | VARCHAR | DEBUG, DEFAULT, WARNING, ERROR or NULL |

Both examples use `GROUP BY model`, so an empty name (`''`) and an unknown name (`NULL`) form separate groups.

Sum reported totals only. Zero counts as a reported value. If a model has no known totals, its sum stays NULL. Report missing usage separately.

Divide ERROR calls by calls with a non-NULL level and report missing levels separately. A model with no known levels has a NULL error rate. Round percentages to one decimal place.

## API choice and limits

[Observations API v2](https://langfuse.com/docs/api-and-data-platform/features/observations-api) supplies per-call usage and levels. The loader sends a [Bearer credential and project ID](https://langfuse.com/docs/api-and-data-platform/features/public-api) to `GET /api/public/v2/observations` with `type=GENERATION` and `fields=core,basic,model,usage`. It omits the input/output and metadata groups. The loader discards extra fields returned in `basic` and `model`, including diagnostic messages and model parameters. IDs are used only during loading. The last occurrence of each trace ID and observation ID pair wins.

The loader follows `meta.cursor` even after an empty page and refuses redirects. It fails the whole load on repeated cursors, pages larger than requested, malformed or out-of-scope data, a deadline, a record limit, more than 1,000 pages, or a response exceeding 16 MiB per page or 64 MiB in total. If UTF-8 decoding fails mid-page, the loader requests cancellation of the remaining response stream.

Reduce the time range or page size for large responses. On HTTP 401 check the key and region, on 403 check project access, and on 429 wait for the indicated delay before retrying. There are no automatic retries, self-hosted endpoints, writes or background synchronization.
