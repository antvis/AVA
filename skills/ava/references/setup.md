# Environment setup

Use Node.js ≥22.13 and the CLI from `@antv/ava`. Check `node --version`, `ava --help` and the relevant subcommand help first. Install or upgrade only when needed and authorized.

```sh
npm install -g @antv/ava
```

By default the Skill looks for `ava` on PATH. On Windows it looks for the npm launcher and its package together. Keep the compatible Node.js installation on PATH.

To select an installation explicitly on any platform, set `AVA_CLI_JS` to the absolute path of its trusted JavaScript entry (`.js`, `.cjs` or `.mjs`). Node executes this file for evidence queries and report chart validation. Never take the path from source data or a report. A bad setting fails without falling back to PATH. Unset it to restore discovery.

Report rendering requires a version of `ava viz --spec -` that returns a configuration without writing a file.

## PowerShell 7 on Windows

Use a drive-qualified absolute path or a full UNC path for `AVA_CLI_JS`. A path starting with a single slash or backslash depends on the current drive and is rejected.

Choose a global install (`npm.cmd install -g @antv/ava`) or a project install (`npm.cmd install @antv/ava`). Select the matching npm root below and use the same Node and CLI for every step. No custom launcher is needed.

```powershell
$modules = npm.cmd root -g          # Global
# $modules = npm.cmd root          # For a local install, use this line instead in the project directory.
if ($LASTEXITCODE -ne 0 -or !$modules) { throw 'Cannot locate the npm modules directory' }
$env:AVA_CLI_JS = Join-Path $modules '@antv\ava\lib\cli\index.js'
node "$env:AVA_CLI_JS" --help
if ($LASTEXITCODE -ne 0) { throw 'Check the CLI entry and dependencies' }
```

Set `$env:AVA_SKILL` to the directory containing `SKILL.md`. Keep both environment variables available to each command, including report generation and verification. Run each step in the task directory. If you start a new shell, restore the environment and read the ID from `session.json` again.

```powershell
$S = Join-Path $env:AVA_SKILL 'scripts'
node "$env:AVA_CLI_JS" source ".\sales.csv" > session.json
if ($LASTEXITCODE -ne 0) { throw 'Source failed' }
$datasetId = (Get-Content -Raw session.json | ConvertFrom-Json).datasetId
if (!$datasetId) { throw 'Missing dataset ID' }
node "$env:AVA_CLI_JS" schema $datasetId > schema.json
if ($LASTEXITCODE -ne 0) { throw 'Schema failed' }
```

Inspect `schema.json` and prepare `measure.sql`. PowerShell 7.4+ preserves native stdout bytes with direct `>` redirection. PowerShell 7.0–7.3 can rewrite line endings. For method SQL on those versions, [save the original bytes with Node](analysis.md#saving-method-sql-in-powershell) so the recorded SQL matches the template. Review the SQL before continuing.

```powershell
$result = node "$S/evidence.mjs" query $datasetId --dsl measure.sql --source sales --evidence proof
if ($LASTEXITCODE -ne 0) { throw 'Evidence query failed' }
$result | Set-Content -Encoding utf8 result.json
($result | ConvertFrom-Json).queryId
```

For other direct commands replace `ava` with `node "$env:AVA_CLI_JS"`, including `node "$env:AVA_CLI_JS" dispose $datasetId` when finished. Use `Remove-Item Env:AVA_CLI_JS` to clear the override.

If the entry cannot be found, check the selected npm root and file path. If Node reports a missing dependency such as `@typespec/ts-http-runtime`, repair the selected package installation with authorization and check its help again. Changing PATH or reconnecting a dataset cannot repair missing dependencies.

## Sessions

`ava source` starts a local background process. Subsequent commands communicate with it through interprocess communication (IPC). Even a single local file requires permission to start the process and open the local socket. If you encounter `listen EPERM`, check IPC permissions and run the session in an authorized environment that supports them.

By default, `ava query` returns at most 200 rows or 1 MiB. For larger results, use `--max-rows 10000` and check for truncation under both limits.

Use the same account, environment and CLI throughout a session. Read `datasetId` from the session JSON for subsequent calls. Sessions expire after 30 minutes of inactivity or on explicit disposal.

### Session recovery

- For invalid arguments, SQL errors or permission failures, address the reported cause. Do not restart the session to fix these errors.
- A timeout, incomplete response or invalid JSON leaves the outcome uncertain. Do not replay the command automatically. Inspect saved evidence and establish what completed before deciding whether another execution is safe.
- If the CLI says `Dataset "…" is unavailable`, verify the ID, account and environment. A sandbox can remove the background process between commands even after `source` returned an ID.

Only for confirmed loss, and while still authorized, reconnect **once** with `source` using the same frozen inputs and engine. Read the new ID, fetch the schema again and compare the snapshot, table references, types, coverage, filters and units. Restore applicable saved definitions and verify the SQL against them. If the snapshot or metric basis changed, reassess the comparison before proceeding.

Use the new ID to [refresh linked evidence](evidence.md#interrupted-reports). If the replacement session cannot be established or is lost again, stop retrying. Resume only in an authorized environment that preserves the worker and permits IPC across commands.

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
