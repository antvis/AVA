# Reports

`scripts/report.mjs` records the query evidence used in reports and assembles the bundled HTML format. Invoke it by absolute path from the task directory with `ava` on `PATH`. Keep the same evidence when the user requests another format.

For a report built from discovered patterns, follow the [automatic scan, checked draft and rendering commands](discovery.md). Use the custom query-based spec below for specialist analyses and existing reports.

## Write around the report topic

Choose one main conclusion that answers the reader's question. Add a second line of argument when the report answers a separate material question. Put the decisive comparison first, then use each section to establish, explain, or qualify the answer. In a discovery draft, use `primaryInput` to identify the leading outcome and choose the verified findings that carry the argument. Keep a secondary finding when it changes the reader's interpretation or next step.

| Report part | What to write |
| --- | --- |
| **Title** | Name the topic and identifying scope, such as *Global population growth and its sources, 1960–2024*. Keep a user-supplied title verbatim. |
| **Summary** | Answer the user's core question in the first sentence. Give the comparison that makes the finding meaningful. If the answer is uncertain, state the strongest supported result and its limit. |
| **Sections** | Lead each section with its verified finding. Use it as the heading when the format permits. Put the supporting chart or table beside the claim and explain what to notice and why it matters. |
| **Close** | Return to the original question or decision. State an implication, or identify the evidence that could change the answer. |

Choose a sequence that fits the topic. For population growth, show how fast the total changed, which regions supplied the increase, then any country-level exception that qualifies the regional story. For a decision, lead with the choice, compare alternatives on the same basis, then test the assumption most likely to reverse it.

Write comparisons in the reader's language. “Half of tickets close within a day, while a few remain open for weeks” explains a long tail. Give consequential numbers their unit, window, and denominator at first use. Keep caveats with the findings they qualify. Label possible causes as hypotheses unless the data supports a causal claim.

Use a metric for one headline value, a figure for a relationship the reader should see, and a table for exact lookup. [Choose a view and mark its finding](visualization.md#choose-the-comparison-the-reader-should-see)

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

For material claims about direction, order, group membership, or reconciliation, record a read-only check query with one Boolean column per assertion. Use complete comparison periods and the relevant population. For example, check that the current total exceeds the baseline, that a named entity ranks first across all eligible entities, or that the component deltas plus an explicit residual reconcile to an independently computed total change. Use an appropriate numeric tolerance for approximate values. In `checks`, bind each assertion label to its Boolean result. Conditions involving an unknown value should return `NULL`.

Choose the assertion that matches the actual wording. “First crossed” needs the earliest observed crossing in the full aligned series, a consistent tie rule, and observations on both sides. A gap can limit the claim to “first observed above.” “Every group” needs the full eligible membership with a count of exceptions and unknowns. For “largest” and “top N,” verify the order and ties across all eligible rows before taking the display slice. In each case compare the plotted values and annotations with the same saved evidence.

Rendering binds the fact tokens and requires every declared check to return `true`. An unknown token, incomplete evidence, or failed check stops rendering before any HTML or JSON is written. Review reported failures together, correct the evidence or revise the claim, and rerun. Review the remaining prose for scope, wording, and inferences that still need evidence. Use the final `checkCount` and chart results to describe what passed.

## Assemble a report

In the bundled spec, `title` names the topic and `summary` gives the main answer. Each section uses `question` for its visible heading and `conclusion` for interpretation beside the evidence. A chart can carry its own finding in `chart.config.title`. Fact tokens expand only in the report title, summary, and section conclusions. Write section headings and chart labels as final text and recheck them after a data refresh. For a two-series line chart, use `"chartFields": {"time": "period", "value": "amount", "group": "entity"}` when the query returns those three columns. The keys are GPT-Vis fields and the values are exact query column names. Bar and column charts use `category` for the horizontal categories. If `render` lists a chart error, fix the mapping in the spec, reuse the recorded evidence, and render to a fresh output path. Verify the final HTML at the requested location.

In this illustrative snapshot, Billing, Returns, and Shipping have 48, 30, and 22 open tickets. The query returns all three queues in descending order and the lead over the next queue. A separate query tests for a unique leader. For another dataset, replace the IDs and rewrite literal headings to match the verified result.

```json
{
  "title": "Support queue backlog",
  "summary": "At {{fact:snapshot}}, {{fact:leading-queue}} led all queues with {{fact:open-count}} open tickets.",
  "facts": {
    "leading-queue": {"queryId": "q_<ranked-queues>", "field": "queue"},
    "open-count": {"queryId": "q_<ranked-queues>", "field": "open_tickets"},
    "snapshot": {"queryId": "q_<ranked-queues>", "field": "snapshot_date"},
    "gap": {"queryId": "q_<ranked-queues>", "field": "gap_to_next"}
  },
  "checks": [
    {"label": "The named queue has more open tickets than every other queue at this snapshot", "queryId": "q_<rank-check>", "field": "unique_leader"}
  ],
  "sections": [{
    "id": "queue-backlog",
    "question": "Billing has the largest open backlog",
    "conclusion": "{{fact:leading-queue}} has {{fact:gap}} more open tickets than the next queue at this snapshot.",
    "queryId": "q_<ranked-queues>",
    "chartFields": {"category": "queue", "value": "open_tickets"},
    "chart": {
      "chartType": "bar",
      "config": {
        "title": "Billing has 18 more open tickets than Returns",
        "axisYTitle": "Open tickets",
        "annotations": [{"type": "topN", "n": 1}]
      }
    }
  }]
}
```

`rowIndex` selects a result row, not a total. Compute totals/ratios in SQL; `unit` only labels them. Numeric strings retain precision in tables/metrics; charts need numeric values.

`chartFields` maps native chart fields to result-column names ([field shapes](visualization.md#cli-field-reference)). For histogram/liquid/dual-axes, use `chartConfigField` instead to select a config object from a single result row. Bindings do not convert types or units. Inline chart data is rejected; omit chart/bindings for table-only sections.

```sh
node /absolute/path/to/ava/scripts/report.mjs render \
  --evidence evidence --spec report-spec.json --output report-v1.html
```

Produces HTML and matching JSON; the parent directory must exist and output files must be new. Empty/truncated results are not plotted; truncated results cannot supply metrics. CLI validation failures keep the table/code and appear in `chartErrors`; report actual `chartCount`. Browser loading/rendering failures show a message and keep the data and query views available.

Report assembly uses `ava viz --spec -` to validate and normalize each config without creating intermediate HTML. Use a CLI version that supports this mode; if it requires `--output`, update `@antv/ava` before generating reports.

Use optional `metrics` for headline values that need a prominent reference. Each metric binds a label, query, field, and optional row and unit. `definitions` and `limitations` are arrays of strings. Use them for reusable scope details and broader evidence gaps, respectively.

HTML embeds query data and chart configs. Charts render directly in the page, with one shared GPT-Vis 1.4.1 script from registry.npmmirror.com and no iframe. Text/tables/SQL work offline, but the report still requires JavaScript; direct rendering does not enable script-disabled file previews. Account for this when sharing. Preview each chart in a browser when available; generation alone is not a preview.

## Layout and style

The default HTML reports use cream paper, serif headings and large numerals, with fine rules separating findings. A pale yellow gradient marks the main answer and a thin lilac highlight marks a verified qualification. Charts use the eight-class Set3 palette, with darkened outlines and annotations for legibility. Keep each named series consistent across views. Give figures a visible metric and unit, and use direct values and line patterns to support reading at a glance. Both layouts embed the shared `assets/report-style.css`.

When using the bundled renderer, use its default layout. To customize the bundled template on explicit request, copy `assets/report.html` into the task directory and pass `--template report-template.html`. Preserve the binding code and single `<!-- ARTIFACT_DATA -->` slot; keep assets self-contained. `src="icon.svg"` is embedded automatically. Chart styles use `chart.config`; reuse the template on follow-ups. Older custom templates that read `chart.html` must be updated to render `chart.config`. Existing reports remain unchanged; regenerate with the current template to use direct rendering.

## Review the delivered report

Read the topic title, summary, and section headings in order. Can a reader identify the subject, the answer, and how the evidence fits together? Inspect the main figures at the delivery width. On each main figure, check that the named group, gap, or turning point is visible, with legible units and a useful reference. Resolve a crowded or ambiguous view by simplifying it or using the supporting table.

Then work backwards from the most consequential claims. Match each value, direction, rank, and annotation in the rendered artifact to the recorded result, including its unit, window, denominator, and full comparison population. When evidence changes, update the summary, affected headings, figures, and implications together. Revisit the topic title when the scope changes. For an offline or script-disabled deliverable, embed the required findings and evidence in that format and verify it under the requested viewing conditions.

## Follow-up questions and revisions

Read the previous JSON and evidence index; query only for new computations. In a patch spec, omitted fields persist and supplied arrays replace prior arrays, except `sections`: matching `id` replaces the whole section, new IDs append, and omitted IDs remain. `facts` merge by ID. Retained text templates render again with the current facts.

When the previous report has checks, supply `checks` explicitly if a patch adds, removes, or changes the saved query, field, or row used by a fact, metric, or section. Use checks that cover the updated claims. Presentation edits that keep the same evidence bindings can reuse the previous checks. Update the summary and metrics when the scope or findings change.

```sh
node /absolute/path/to/ava/scripts/report.mjs render \
  --evidence evidence --spec follow-up.json \
  --previous report-v1.json --output report-v2.html
```

Previous JSON includes evidence, so presentation changes need no live session. Preserve earlier questions and deliver the new HTML and JSON.
