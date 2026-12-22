# Analyze ThingSpeak sensor reports with AVA

An environmental monitor can report a reading of zero, omit a sensor value or stop reporting altogether. These are different observations. This example uses ThingSpeak because its channel feed carries both a timestamp and an entry ID per report, and a public channel can be checked without a device or an account. The loader reads one channel once per load. See the [Read Data endpoint](https://www.mathworks.com/help/thingspeak/readdata.html) and [REST API](https://www.mathworks.com/help/thingspeak/rest-api.html).

## Run the two checks

Use Node.js 22.13+ from the repository root.

```powershell
npm install --legacy-peer-deps
npm run build
node examples/thingspeak/analyze.mjs --fixture --verify-only
node examples/thingspeak/analyze.mjs --verify-only
```

The first command after the build loads six synthetic reports. The second requests the latest 100 reports from channel 9. Each run compares an independent traversal of the same raw JSON with two queries issued through `ava.query()`.

1. For each UTC date and hour with reports, how many reports and valid outdoor temperature readings were there? What were the minimum, maximum and mean? Mark every hour tied for the highest non-null mean. Hourly edge buckets may be partial.
2. What were the median and maximum intervals between successive reports? How many intervals exceeded 900 seconds? Identify both entry IDs for the earliest maximum interval. All reports count, including those with missing readings. With fewer than two reports, the count is zero and both statistics and endpoints are null. A long interval measures elapsed time between observed reports. The threshold is specific to this example and does not establish device failure or data loss.

Channel 9 labels `field1` as Light and `field2` as Outside Temperature in the observed snapshot. The metadata specifies no temperature unit. Check current labels before interpreting a different snapshot. [Recorded results](./VERIFICATION.md)

The interval example subtracts integer millisecond timestamps, compares each gap with 900000 ms and converts the median and maximum to seconds at the end. A gap of 900.001 seconds therefore counts. The model prompt specifies the same precision. The verification record includes the generated SQL and its replay on subsecond inputs.

## SDK and CLI

```js
import { AVA } from '@antv/ava';

const ava = new AVA({ llm: { model: 'offline' } });
try {
  await ava.source({ type: 'thingspeak', options: { channelId: 9, results: 100 } });
  console.table((await ava.query('SELECT * FROM thingspeak_fields ORDER BY field')).data);
  console.table((await ava.query('SELECT entry_id, created_at, field2 FROM thingspeak_feeds ORDER BY created_at, entry_id')).data);
} finally {
  await ava.dispose();
}
```

For an authorized private channel, pass its channel ID and its channel-specific Read API Key as the SDK option `readApiKey`. The CLI accepts `readApiKeyEnv` in the JSON config. Set the named environment variable in the calling shell. Its name must start with `THINGSPEAK_`. Omit the reference for public channels. Only an explicitly selected secret is sent as the official `api_key` query parameter. Requests reject redirects and partial HTTP responses.

```json
{ "type": "thingspeak", "options": { "channelId": 123, "readApiKeyEnv": "THINGSPEAK_READ_API_KEY" } }
```

For the supplied public config, use PowerShell:

```powershell
$cli = './lib/cli/index.js'
$id = (node $cli source '@examples/thingspeak/source.json' | ConvertFrom-Json).datasetId
try {
  node $cli query $id --dsl 'SELECT count(*) AS reports FROM thingspeak_feeds'
} finally {
  node $cli dispose $id
}
```

## Data contract

- Node.js / DuckDB. Positive safe integer channel ID. Integer `results` from 1 to 8000 inclusive, default 100. One read-only snapshot of up to N reports. No fixed duration, history pagination, polling or writes.
- `thingspeak_feeds` has one row per report, with BIGINT `channel_id` and `entry_id`, UTC `created_at` (TIMESTAMP), and DOUBLE `field1` through `field8`. Queries that need stable order should use `ORDER BY created_at, entry_id`.
- ISO timestamps must include a timezone and have at most millisecond precision. Invalid timestamps, duplicate IDs, a different channel ID or excess rows fail the load. An empty feed array produces the same typed schema.
- Numeric fields accept finite numbers and decimal strings with optional sign, fraction and exponent. Blank, missing, text and non-finite values become SQL NULL. Zero remains zero. Text sensor content is outside this numeric snapshot.
- `thingspeak_fields(field, label)` stores channel-defined labels separately as data. The loader binds both rows and labels as parameters and uses fixed SQL identifiers.
- The GET and body read share a 30-second deadline. The loader caps the decoded response at 32 MiB and returns a scoped error on failure. Reload explicitly after a transient failure or rate limit.

## Verify model-generated SQL

With a model you are authorized to use, set `OPENAI_MODEL`, `OPENAI_API_KEY` and optionally `OPENAI_BASE_URL` in the process environment. For example, in PowerShell 7:

```powershell
$env:OPENAI_MODEL = Read-Host 'Model ID'
$env:OPENAI_API_KEY = Read-Host 'Model API key' -MaskInput
try {
  node examples/thingspeak/analyze.mjs --fixture
} finally {
  Remove-Item Env:OPENAI_API_KEY
}
```

Omit `--fixture` to analyze the public channel. Each case calls `ava.analyze()`, prints its generated SQL and returned rows, and checks names, row order and values against the independent calculation. Means allow relative floating-point error of 1e-10 (absolute tolerance 1e-10 near zero). The reference and model paths use one loaded AVA session. Verification status and limitations are in the [run record](./VERIFICATION.md).
