# Environment setup

Use Node.js ≥22.13 and the CLI from `@antv/ava`. Check `node --version`, `ava --help` and the relevant subcommand help first. Install only if no compatible version is available.

```sh
npm install -g @antv/ava
```

Add the compatible Node.js `bin` directory to the task's `PATH` so both `node` and `ava` use it. Report rendering requires a version of `ava viz --spec -` that returns a configuration without writing a file.

## PowerShell 7 on Windows

```powershell
ava source ".\sales.csv" > session.json
$datasetId = (Get-Content -Raw session.json | ConvertFrom-Json).datasetId
ava schema $datasetId > schema.json
# Inspect the fields and confirm metric definitions before writing SQL.
ava query $datasetId --dsl "@query.sql" > result.json
```

## Sessions

Use the same account and environment throughout a session. Read `datasetId` from the session JSON for subsequent calls. Sessions expire after 30 minutes of inactivity or on explicit disposal. If still authorized, reconnect, refresh the schema and reload applicable saved definitions. Distinguish session loss, client input errors and execution failures before retrying. Follow the environment's authorization rules for installations and upgrades.

## In-process queries for local files

If the CLI cannot create a local session, use the AVA SDK's DuckDB engine when `@antv/ava` resolves from the skill or task directory. This fallback supports one authorized local CSV, JSON, Parquet, Excel or SQLite file. Each invocation reopens the source. Verify the file version is unchanged. Disposal is automatic.

```sh
node "$AVA_SKILL/scripts/local.mjs" sales.csv > schema.json
node "$AVA_SKILL/scripts/local.mjs" sales.csv query.sql > result.json
# Pass a third argument to retain query evidence.
node "$AVA_SKILL/scripts/local.mjs" sales.csv query.sql evidence > recorded.json
```

Read-only SQL returns up to 10,000 rows. Check for truncation. Use the CLI for remote databases, session semantics and multi-table joins.

## Optional model calls

Use model assistance only when needed, `OPENAI_API_KEY` is configured and the data may be sent to the service. For the first three commands, configure access before creating the session. Skip this section when you can query or chart directly.

| Goal | Command and result |
| --- | --- |
| Suggest questions based on existing definitions | `ava suggest "$id" --count 3` |
| Review before execution | `ava translate "$id" "question"` returns the DSL only. Check definitions before running it |
| Analyze a natural-language question | `ava analyze "$id" "question" --strategy direct`. Use `loop` for multi-step exploration |
| Recommend a chart | `ava recommend --query "analytical objective" --data @rows.json`. Share only authorized rows as an array. Pass the configuration to `ava viz`. For a null result, use the [chart selection guide](visualization.md#choosing-a-chart) |
| Recommend and render a standalone page | `ava visualize --query "analytical objective" --data @rows.json --output chart.html` |

Verify the recommended fields, aggregations and units. Bind report claims to [query evidence](evidence.md).
