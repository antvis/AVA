# Reports

`scripts/report.mjs` records AVA query evidence and assembles HTML. Invoke it by absolute path from the task directory; it uses `ava` from `PATH` and has no extra dependencies.

## Record queries

Execute report queries through the recorder so results and evidence come from the same call:

```sh
node /absolute/path/to/ava/scripts/report.mjs query "$DATASET_ID" \
  --dsl monthly.sql --source sales.csv --evidence evidence
```

Returns results, `queryId`, and `evidenceOutput`. Limit flags match `ava query`. Use a non-secret source label; evidence stores SQL, results, source, session, and time. Correct errors with a new query, not by editing evidence. List saved evidence with:

```sh
node /absolute/path/to/ava/scripts/report.mjs index --evidence evidence
```

Evidence survives session expiry/disposal. Keep it with deliverables, separate from reusable business definitions.

## Verify report claims

Once the analysis reconciles, draft the report spec. Use `facts` to bind numbers, period labels, or entity names directly into `title`, `summary`, and each section's `conclusion`. Put a `{{fact:<id>}}` token wherever a material figure is used in these fields. Each binding selects a recorded `queryId`, `field`, and optional zero-based `rowIndex` (default `0`). Use readable lowercase IDs. Prepare units and display precision in SQL where they matter, such as a formatted percentage string alongside the numeric value used in a chart.

For material claims about direction, order, or reconciliation, record a read-only check query with one Boolean column per assertion. Use complete comparison periods and the relevant population. For example, check that the current total exceeds the baseline, that a named entity ranks first across all eligible entities, or that the component deltas plus an explicit residual reconcile to an independently computed total change. Use an appropriate numeric tolerance for approximate values. In `checks`, bind each assertion label to its Boolean result. Conditions involving an unknown value should return `NULL`.

Rendering binds the fact tokens and requires every declared check to return `true`. An unknown token, incomplete evidence, or failed check stops rendering before any HTML or JSON is written. Review reported failures together, correct the evidence or revise the claim, and rerun. Review the remaining prose for scope, wording, and inferences that still need evidence. Use the final `checkCount` and chart results to describe what passed.

## Assemble a report

Reference recorded IDs. The total metric and monthly section below use separate queries:

```json
{
  "title": "Monthly sales",
  "summary": "Revenue reached {{fact:current-revenue}} CNY.",
  "facts": {
    "current-revenue": {"queryId": "q_<total-query-hash>", "field": "revenue"}
  },
  "checks": [
    {"label": "Monthly revenue reconciles to the published total", "queryId": "q_<check-query-hash>", "field": "reconciles"}
  ],
  "metrics": [
    {"label": "Revenue", "queryId": "q_<total-query-hash>", "field": "revenue", "rowIndex": 0, "unit": "CNY"}
  ],
  "sections": [{
    "id": "monthly-revenue",
    "question": "How did revenue change by month?",
    "conclusion": "Explain the measured change, its scope and limitations.",
    "queryId": "q_<monthly-query-hash>",
    "chartFields": {"time": "month", "value": "revenue"},
    "chart": {"chartType": "line", "config": {"axisYTitle": "Revenue (CNY)"}}
  }],
  "definitions": ["State confirmed metric definitions, eligible records and time range."],
  "limitations": ["State material data gaps and limits on interpretation."]
}
```

`rowIndex` selects a result row, not a total. Compute totals/ratios in SQL; `unit` only labels them. Numeric strings retain precision in tables/metrics; charts need numeric values.

`chartFields` maps native chart fields to result-column names ([field shapes](visualization.md)). For histogram/liquid/dual-axes, use `chartConfigField` instead to select a config object from a single result row. Bindings do not convert types or units. Inline chart data is rejected; omit chart/bindings for table-only sections.

```sh
node /absolute/path/to/ava/scripts/report.mjs render \
  --evidence evidence --spec report-spec.json --output report-v1.html
```

Produces HTML and matching JSON; the parent directory must exist and output files must be new. Empty/truncated results are not plotted; truncated results cannot supply metrics. CLI validation failures keep the table/code and appear in `chartErrors`; report actual `chartCount`. Browser loading/rendering failures show a message and keep the data and query views available.

Report assembly uses `ava viz --spec -` to validate and normalize each config without creating intermediate HTML. Use a CLI version that supports this mode; if it requires `--output`, update `@antv/ava` before generating reports.

HTML embeds query data and chart configs. Charts render directly in the page, with one shared GPT-Vis 1.4.1 script from registry.npmmirror.com and no iframe. Text/tables/SQL work offline, but the report still requires JavaScript; direct rendering does not enable script-disabled file previews. Account for this when sharing. Preview each chart in a browser when available; generation alone is not a preview.

## Layout and style

When using the bundled renderer, use its default layout. To customize the bundled template on explicit request, copy `assets/report.html` into the task directory and pass `--template report-template.html`. Preserve the binding code and single `<!-- ARTIFACT_DATA -->` slot; keep assets self-contained. `src="icon.svg"` is embedded automatically. Chart styles use `chart.config`; reuse the template on follow-ups. Older custom templates that read `chart.html` must be updated to render `chart.config`. Existing reports remain unchanged; regenerate with the current template to use direct rendering.

## Follow-up questions and revisions

Read the previous JSON and evidence index; query only for new computations. In a patch spec, omitted fields persist and supplied arrays replace prior arrays, except `sections`: matching `id` replaces the whole section, new IDs append, and omitted IDs remain. `facts` merge by ID. Retained text templates render again with the current facts.

When the previous report has checks, supply `checks` explicitly if a patch adds, removes, or changes the saved query, field, or row used by a fact, metric, or section. Use checks that cover the updated claims. Presentation edits that keep the same evidence bindings can reuse the previous checks. Update the summary and metrics when the scope or findings change.

```sh
node /absolute/path/to/ava/scripts/report.mjs render \
  --evidence evidence --spec follow-up.json \
  --previous report-v1.json --output report-v2.html
```

Previous JSON includes evidence, so presentation changes need no live session. Preserve earlier questions and deliver the new HTML and JSON.
