# Verification on Langfuse Cloud

## Live run on 2026-12-20

I used the US Hobby region, an isolated project with five synthetic generations, a project Viewer key, Node.js 24.22.3 and DuckDB through AVA. The loader used its default seven-day window. The model ran locally with llama.cpp b13532 and Qwen2.5-Coder-1.5B-Instruct GGUF Q4_K_M, temperature 0, seed 42 and a 4,096-token context. The test used the OpenAI-compatible Chat Completions endpoint.

The records below can be reproduced with the [Langfuse Python SDK](https://langfuse.com/docs/observability/sdk/overview). For an optional live reproduction, use an empty test project, a temporary Application key and the regional configuration from the [README](./README.md). This one-time setup sends five synthetic observations. The AVA data source itself only reads observations. Do not repeat the setup against a populated project. The offline fixture requires no writes.

```python
# Tested with langfuse==5.3.0. Run as a local script with an interactive terminal.
from getpass import getpass
from langfuse import Langfuse

client = Langfuse(
    base_url=input("Cloud region URL  ").strip(),
    public_key=input("Project ID  ").strip(),
    secret_key=getpass("Temporary Application key  "),
)
for model, total in [("demo-a", 120), ("demo-a", 80), ("demo-a", None), ("demo-b", 260), ("demo-b", 60)]:
    with client.start_as_current_observation(
        name="ava-demo", as_type="generation", model=model,
        level="ERROR" if total is None else "DEFAULT",
        usage_details={"total": total} if total is not None else None,
    ):
        pass
client.flush()
```

Allow time for ingestion before reading. I saw an initial empty response, then all five rows without resending. The records contain no prompts or completions.

## Natural language results

I ran the example with a Viewer key. To repeat it with the current configuration, run `node examples/langfuse/analyze.mjs --source ~/langfuse.local.json`. One `ava.source()` call populated the snapshot. Two sequential `ava.analyze()` calls on the same AVA instance generated and executed SQL. The direct strategy allowed one correction retry, with text summaries disabled. [cases.mjs](./cases.mjs) contains the full English questions, metric definitions, output aliases, ordering rules and separate reference SQL. No reference rows or queries were passed to the model. The statements below are the generated SQL with whitespace normalized.

### Which models reported the most tokens and how many calls lacked usage?

Every reported total in the five synthetic calls and the offline fixture counts tokens. Check the [usage unit](./README.md#connect-a-project) before applying this query to another project.

```sql
SELECT model, SUM(total_tokens) AS reported_tokens,
       COUNT(*) - COUNT(total_tokens) AS missing_usage
FROM generations
GROUP BY model
ORDER BY reported_tokens DESC NULLS LAST, model ASC
```

| Model | Reported tokens | Missing usage | Source check |
| --- | ---: | ---: | --- |
| demo-b | 320 | 0 | 260 + 60 |
| demo-a | 200 | 1 | 120 + 80 and one unreported total |

### How often did each model fail?

```sql
SELECT model, COUNT(*) AS calls,
       SUM(CASE WHEN level = 'ERROR' THEN 1 ELSE 0 END) AS errors,
       SUM(CASE WHEN level IS NULL THEN 1 ELSE 0 END) AS missing_levels,
       ROUND(100.0 * SUM(CASE WHEN level = 'ERROR' THEN 1 ELSE 0 END)
             / NULLIF(COUNT(level), 0), 1) AS error_pct
FROM generations
GROUP BY model
ORDER BY error_pct DESC NULLS LAST, model ASC
```

| Model | Calls | Errors | Missing levels | Error % | Source check |
| --- | ---: | ---: | ---: | ---: | --- |
| demo-a | 3 | 1 | 0 | 33.3 | One ERROR and two DEFAULT |
| demo-b | 2 | 0 | 0 | 0 | Two DEFAULT |

Both result sets matched the reference queries exactly. A second run with `--fixture` and the same local model also passed. The fixture adds an unlabelled zero-token call for demo-a and one call without usage or level for demo-c. The first model's error rate stays at 33.3% despite four calls, and demo-c has a NULL rate and token sum.

## Other checks

- Both package entry points, CommonJS and ESM, read the live project with `pageSize: 2`. All five model, usage and level triples matched the seed across three pages.
- The CLI loaded [source.json](./source.json), described the five columns, profiled five rows, returned totals of 200 and 320 and disposed the session.
- The following regression tests run without any external keys. They use simulated HTTP responses and a real in-memory DuckDB.

```sh
npx vitest run __tests__/duckdb/loaders/langfuse.test.ts __tests__/cli/langfuse-source.test.ts __tests__/langfuse-example.test.ts
```
