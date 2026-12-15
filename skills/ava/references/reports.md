# Data analysis reports

## Organizing the argument

Write a short answer for the reader before choosing charts. Lead with the finding, the magnitude of its impact, and the main explanation or limitation. If the question remains open, state what the evidence rules out and what additional observation would resolve it.

**State the answer in the title.** Put the main conclusion in the report title, supporting findings in section headings, and the most informative contrast in each standalone chart title. Readers who skim the titles should be able to summarize the conclusion and its support. Use concrete subjects and verbs. Include an effect size, benchmark, or qualifying condition when it matters. Avoid questions, method names, and generic headings such as “Trend analysis” or “Root causes.” State what the evidence cannot establish. Distinguish associations from causal effects and scenarios from commitments.

**Use the reader’s questions to order the findings.** A reader might ask where a problem arose. After checking the data, write “Only after-sales support added to the backlog. Every other queue shrank.” If hours worked are missing, write “The records cannot establish how many more staff we need.” Put metric definitions, legends, and reading instructions in subtitles or captions. Retain only the analytical steps that affect the conclusion. Stop where the evidence ends.

| Reader’s question | How to connect the findings |
| --- | --- |
| Why did the metric change? | Start with the discrepancy that needs explaining. Identify positive and offsetting contributions, then test explanations by holding relevant factors constant. Distinguish the arithmetic decomposition from the underlying business drivers that remain unknown. |
| Should we be concerned? | Show the expected range and the impact of the deviation. Address potential undercoverage or random variation immediately with checks on completeness, persistence, or independent replication. |
| Which groups deserve attention? | Pair each difference with the number of people affected. Show the strongest counterexample or performance on a holdout sample so the reader can judge whether the ranking is robust. |
| What action should we take? | Give the best option under the known constraints and its cost. Identify the assumption that could change the choice and explain how to test it. A descriptive question can end with an explanation. |

**Keep the comparisons visible and explain the key differences in prose.** For the backlog example, plot the net change in every queue and highlight after-sales support. If other queues offset part of the increase, explain why the overall net change understates the shortfall in after-sales support. A staffing decision also requires comparing outstanding work hours with available staff time. Include supporting prose for each group of charts. Charts that establish one point can share a paragraph.

**Keep assumptions next to estimates.** In the [channel example](worked-example.md), both channels improved while the aggregate conversion rate fell. Show the observed rate gap and the shift in traffic mix first. Then quantify the composition effect. “At current channel conversion rates, retaining the baseline traffic mix would yield a 93% conversion rate, 56 percentage points above the observed 37%.”

**Make the opening of a long report self-contained.** State the conclusion in the title and specify the period and scope in the subtitle. The summary should convey the magnitude, what the evidence suggests, and which limitation could change the decision. Pair complementary figures in metric cards, such as actual and benchmark values, or total loss and the share attributable to its largest contributor. Develop the supporting evidence in the body. Omit the cards and summary when a short paragraph suffices.

Add a chart only if it reveals a new comparison. Avoid filler such as “As the chart shows” and repetition across titles, captions, and paragraphs. Put shared sources, coverage, and definitions at the end. State any limitation that could reverse a conclusion next to that conclusion.

## Report layout

Follow the user’s format and style preferences. By default, use a responsive single column with dark text on white. On desktop, use 30–36 px for the main title, 18–22 px for section headings, 15–16 px for body text, and slightly smaller text for data notes. Establish hierarchy with font weight, white space, and fine rules. Reserve a subtle gradient for one focal point and keep text dark. Reduce margins on small screens and confine horizontal scrolling to wide tables. Single-row transfer and statistics views default to a vertical layout so readers can see thresholds and bounds together. Any single-row table can use `"layout":"fields"` for vertical display. Multirow tables remain horizontal. For a single row, use `"layout":"rows"` or specify only `columns` to retain a horizontal table.

Use short sentences or metric cards with periods and units for a few figures. Place the primary chart next to its finding. Show complementary views side by side on wide screens and sequentially on narrow ones. Provide a compact inline table when readers need exact values. Avoid expand buttons and duplicate tables below charts. Follow the [default chart style](visualization.md#default-chart-style) for consistent colors. Keep the same sequence of evidence in Markdown, documents, and custom pages, placing images and captions with the relevant paragraphs.

## Metrics and definitions

Use the same query result for each occurrence of a fact in titles, text, and charts. Define units, comparisons, and denominators at first use. Show raw counts alongside key rates. If one outcome could change a ranking, explain its sensitivity to small samples. Use consistent entity names and precision. Distinguish percentages from percentage points, absolute changes from growth rates, and observations from intervals. Convert units programmatically. Increase precision around ties or thresholds. Cite sources for external explanations.

## Generating HTML

Read this guide in full before writing HTML or a report generator. State the main conclusion, magnitude, and conditions first. Then choose charts that make the relevant differences and counterexamples visible for each finding.

Build `report.json` from [recorded queries](evidence.md). Set the top-level `lang` to the requested language, for example `"lang":"zh-CN"` for Chinese. English is the default. Use the same language for headings, captions, units and field labels. Check generated labels and notices in the rendered page. Revise the spec and rebuild from evidence to preserve verification.

In this example, Q aggregates sales by region after a join and sorts the rows by descending sales. P aggregates the original transactions independently. Substitute the actual `queryId` values.

```json
{
  "title":"@leader",
  "sources":{"sales":{"queryId":"Q","scope":{"queryId":"P","by":"Region","totals":["Sales (USD)"]}}},
  "claims":{"leader":{"source":"sales","fact":{"op":"argmax","by":"Region","field":"Sales (USD)"}}},
  "subtitle":"Completed orders by calendar month",
  "sections":[{
    "heading":"The regional sales lead leaves per-store performance unresolved",
    "blocks":[
      {"text":"Total sales identify the largest regional contributor. The number of stores in each region also affects that ranking."},
      {"visual":{"source":"sales","type":"bar","x":"Region","y":"Sales (USD)","xTitle":"Region","unit":"USD","caption":"Regions are ranked by sales over the same settlement period."}},
      {"text":"Before adopting another region’s operating practices, compare sales per store among stores of similar size with the same number of trading days."}
    ]
  }],
  "sourceNote":"Internal order records. Refunds are recognized in the period when the funds arrive."
}
```

```sh
node "$S/report.mjs" report.json proof report.html
node "$S/evidence.mjs" check --evidence proof --spec report.json --html report.html
```

`report.mjs` runs checks before writing and stops on confirmed errors. For custom HTML, run `node "$S/preflight.mjs" report.html`. If structured evidence is available, also run the command above with `--custom` in place of `--html` to verify quoted claims. Substitute the actual file paths. Follow the [automated checks](validation.md#automated-checks) to resolve warnings and inspect the rendered page in a browser.

- **References.** List claim IDs in a section’s `claims`. Use `@claimId` in titles, notes, or captions. Generate quantitative statements with [fact](evidence.md#structured-facts) and explain implications and actions in prose. Put dates and versions in `subtitle` or `sourceNote`.
- **Summary.** The optional `summary` array accepts claim IDs and the same `text` paragraphs used in the body. For example, `"summary":[{"text":["@leader","Store counts vary by region, so sales per store require a separate calculation."]}]`. Interpretations appear in `review`. When `changedHeader` flags a title, summary, or metric card during revision, check that the prior explanation still holds.
- **Key metrics.** To compare magnitudes at a glance, define a value claim such as `"total":{"source":"sales","fact":{"field":"Total (USD)"}}` in `claims` and add `"highlights":["total"]` at the top level. Use metric labels that identify the period and unit. Values update with the evidence. Use the summary to explain the difference without repeating the cards.
- **Sequence.** Prefer `blocks` to interleave `{"claim":"leader"}`, `{"text":"…"}`, and `{"visual":{…}}`. Write the surrounding paragraphs first and insert the chart where it resolves a question. Simple sections may instead present `claims`, `note`, and `visual` or `visuals` in order. Use one structure per section.
- **Paragraphs.** Combine a complete verified statement and its interpretation with `{"text":["@leader","The number of stores in each region also influences this ranking."]}`. Explicit references retain their exact text. Avoid repetition with the summary and verify explanations against the evidence.
- **Verification.** Write to a new output path. For offline rendering, append the path to a trusted local GPT-Vis UMD bundle to the generation command and use `--runtime` with that same file during verification. Inspect `coverage`, `review`, and `excluded` before [manual review](validation.md).

## Binding method results

For a source that declares `method`, specifying only `source` and `caption` uses the method’s default mapping. Its `companions` provide complementary views of the same result, such as net contributions alongside both periods’ totals. Adding `mark` to a main chart that supports annotations preserves companion views. Explicit chart types, row filters, or column selections display only the requested content. To insert an explanation between charts, specify the type and fields for each chart in separate `blocks`, as in the [runnable channel example](worked-example.md). If data are missing or categories are too dense, check which charts remain visible and revise the text accordingly.

When a method needs two levels of aggregation, record both queries. For example, use these sources for a table of persistent anomaly episodes and a daily time series.

```json
{
  "events":{"method":"anomaly/persistent-anomaly","queryId":"Q","params":{"source_relation":"data","day":"d","value":"actual","baseline":"expected","screening_flag":"flag","minimum_run":2}},
  "days":{"queryId":"D","detailOf":"events"}
}
```

Run the [method command](analysis.md#read-a-method-in-stages) with `sql` and `detail-sql` using the same `params.json`. Replace Q and D with actual query IDs. Provide `source` and `caption` for each visual. The verifier checks the dataset and SQL parameters across queries. Also check data refreshes, date boundaries, grouping, and totals. If no episode qualifies, query coverage and episode counts independently. Never invent an event to populate a chart.

## Statistical validation

For pending binary outcomes, use `"statistics":{"mode":"bounds","familySize":1,"minimumPP":8}` and `"view":"statistics"`. Reference `lowerPP`, `upperPP`, or the number of additional successes required. Read the [count requirements](statistics.md#pending-outcomes) first. In the summary, distinguish targets the current cohort is guaranteed to meet, may still meet, or cannot meet. For complete outcomes, `differencePP` facts include individual intervals and, when specified, the position of each interval relative to the threshold.

After verifying the [counts and validation design](statistics.md), build the view from the original query. Add `"statistics":{"mode":"independent","familySize":2,"minimumPP":5}` to the relevant entry in `sources`. For a single proportion, use only `{"mode":"rate"}`. To compare each segment with its complement, use `lift` with the full number of planned comparisons. The view recalculates the entire comparison family before selecting items for display. Supply raw counts. The template does not accept manually entered intervals or p-values. In this example, the observed rate difference for A exceeds the threshold but its interval straddles it. Rewrite the title and explanation to reflect the actual results.

```json
{
  "title":"Group A’s observed advantage may fall short of the target",
  "sources":{"test":{"queryId":"Q","statistics":{"mode":"independent","familySize":2,"minimumPP":5}}},
  "claims":{"observed":{"source":"test","view":"statistics","fact":{"field":"differencePP","by":"segment","key":"A"}}},
  "summary":["observed"],
  "sections":[{"heading":"The interval includes effects below the business threshold","note":"The sample shows a gap, but the underlying difference could fall short of the requirement. Validate it independently before rollout.","visual":{"source":"test","view":"statistics","caption":"Compare each interval with the threshold. The adjusted p-values test equality of the two rates."}}],
  "sourceNote":"Based on independent binary outcomes. Small samples support descriptive comparisons only."
}
```

Replace Q with the count query’s `queryId`. Use `lowPP` and `highPP` for rate differences, or `lowPct` and `highPct` for one rate. With complete estimates for multiple groups, the default view places a dot-and-interval plot before the counts table. If endpoints are missing, it retains the original table and status. Avoid claiming that a target is assured when the interval crosses its threshold. Observational differences cannot establish the benefit of an intervention.

## Combining charts

When several types of evidence support one claim, keep them close together. In each `visual`, use `title` for the finding and `caption` for units, benchmarks, or sample details. Both can reference facts. Stack long time series vertically with matching windows, granularity, ordering, and endpoints. Pair two short, independently readable charts or a chart and table in `blocks`. On narrow screens they appear in array order. Here both estimates come from the same cohort and have been independently recalculated.

```json
{"pair":[
  {"source":"groups","type":"scatter","x":"Sample size","y":"Difference (pp)","name":"Entity","title":"Groups of similar size show both positive and negative differences","caption":"Each point represents one eligible entity."},
  {"source":"groups","type":"scatter","x":"Sample size","y":"Standard error (pp)","name":"Entity","title":"Some small samples yield less precise estimates","caption":"The vertical axis shows uncertainty for the same entities."}
]}
```

For the same grouping field, assign colors by category name across charts. Give different fields representing the same dimension a shared `colorScope`. Use separate scopes when identical field names have different meanings. Use [custom HTML](visualization.md#custom-html) for exact scale alignment, shared coordinates, or specialized overlays.

## Selecting data for display

First establish the [comparison scope](visualization.md#comparison-scope). `fact.key` can reference a single row while `visual.mark` highlights it in the full chart. For example, reference Tuesday’s online order count in the text and plot every channel for the entire week. Use `visual.select` only when the chart should isolate one record.

Method tables use `evidenceColumns` to retain denominators, support flags, and other checks. If a chart fails to load, its table appears in place. State consequential denominators, small sample sizes, and limitations in the body. When selecting a subset or changing the chart type, measure, or grouping, inspect `review` and preserve the necessary population comparison. A caption that references `@claimId` should share the chart’s query and view. Explain comparisons across sources in a separate paragraph and verify the selected entities.

| Visual | Field mapping |
| --- | --- |
| Trends and comparisons | `line`, `area`, `column`, `bar`, and `scatter` take `x`, `y`, and optional `group`. For wide-format lines and grouped columns or bars, list numeric columns with the same units in `series` and point `y` to one of them. For long-format grouped columns, bars, and areas, use `stack` with `amount` or `percent`. For `percent`, each category totals 100. |
| Composition | For `pie` and `treemap`, map mutually exclusive, exhaustive categories to `x` and nonnegative additive values to `y`. Add `"innerRadius":0.6` for a donut chart. The report renderer supports one treemap level. Check the denominator and scope, and remove total rows. Use bars for close shares. |
| Calendar coverage | For regularly spaced `line`, `area`, and `column` charts, declare `"calendar":{"unit":"day","start":"2026-01-01","end":"2026-01-31"}`. Use YYYY-MM-DD for `day` and `week`, anchoring weeks on the same weekday, YYYY-MM for `month`, and YYYY for `year`. Without explicit boundaries, checks cover only the observed range and cannot detect missing periods outside it. Verify expected dates separately for irregular sampling. |
| Highlights | For a caption referencing a unique observation, use `"caption":"@peak","mark":true` to locate it automatically. For manual placement, use `"mark":{"x":"Tuesday","group":"Online"}`. Omit `group` for a single series. For multiple points use an array, such as `"mark":[true,{"x":"Friday","group":"Online","note":"Retest"}]`. Preserve the original types of `x` and group values. The renderer retrieves numeric values. Review `note` manually. |
| Reference lines | Unstacked `line`, `area`, `column`, and `scatter` views accept `"reference":"Target (s)"`. The column must contain a constant value and have the same explicit unit as the `y` label. Use a separate series for a time-varying baseline. |
| Dot-and-interval plots | Use `"type":"interval","x":"Group","y":"Estimate (s)","low":"Lower bound (s)","high":"Upper bound (s)"`. Optionally bind `adjusted` to adjusted estimates in the same units. Use one unique key per group. Rows appear in query order. Explain the interval type, confidence level, and independent sampling unit in the caption. The built-in SVG uses zero as the reference. Ratios and other reference values require a custom chart. |
| Waterfalls and funnels | A `waterfall` takes `start`, `end`, and signed `steps` (prefix subtractions with `-`), or row-level contributions from `x` and `y`. A `funnel` takes `x`, `y`, and a consecutive stage index in `order`. Keep each decomposition within one entity. To select one episode, use `"select":{"by":"episode_id","key":1}`. |
| Exact values | For a `table`, specify `columns` as an array to use declared field labels. For custom headings, supply a field-to-heading object and keep field meanings and units unambiguous. |
| Multiple series | Configure [trajectories](operators.md#multiple-time-series) on the source. Set `view` to `metrics`, `monthly`, or `annual` in claims and visuals. For derived metric comparisons, match `scope.view` to the claim’s `view`. |

The renderer first hides value labels on crowded single-series time columns and stacked charts. If comparisons remain too dense, it retains a matrix or the full visible table. When a declared calendar has gaps, the report flags them and displays the available records. Check `review` and align the narrative with the rendered result.

## Traffic reallocation

Traffic is the denominator volume available for redistribution among groups. This scenario models a one-way transfer at fixed total volume and fixed group rates. If marginal traffic performs differently, model existing and incremental volume separately.

For example, add `"transfer":{"from":"B","to":"A","target":0.83,"capacity":0.8}` to a structural-effect source. The `scope` query must independently reconcile `n0`, `d0`, `n1`, and `d1` by `segment`. The `target` is the minimum overall rate. The `capacity` is the receiving group’s maximum final traffic share and defaults to 1. Hold total traffic, current group rates, and all other groups’ shares constant. Transfer only in the specified direction.

Use `"view":"transfer"` for scenario comparisons or `value` facts. If a transfer is needed and improvement is possible, the continuous view shows a target line and the discrete view compares feasible allocations with the target. `slopePP` gives the change in overall rate per percentage point of traffic transferred. `maxRatePct` is the highest feasible rate, `shiftPP` the minimum transfer in percentage points, and `requiredSharePct` the required final share of the receiving group. If the target is already met, `shiftPP` is zero. If the target is infeasible, the last two fields are null. Report the upper bound and constraints and preserve the nulls. Confirm the target, capacity, and expected performance at scale with the business owner.

For indivisible units, add `"discrete":true` to `transfer` and use raw integer counts. Supply a count unit such as `"unit":"items"` or omit it for neutral wording. The unit affects display only. Check `availableUnits` before reading `requiredUnits`, `rateAtRequiredPct`, and `rateBeforeRequiredPct`. If the original allocation already meets the target, zero transfers are required and the result for one fewer unit is null. If the target is infeasible, report `maxRatePct` and the capacity constraint.

## Follow-up questions and revisions

Reuse source names from the previous version. For sources likely to change, add a concise `basis` such as “Paid orders in the East region by payment month, net of refunds within 30 days.” Exclude raw records and credentials.

| Requested change | What to update |
| --- | --- |
| Colors, narrative, layout, or display precision | Reuse evidence, rebuild, and preview the output. |
| Capacity, business threshold, or statistical display | Change only the relevant scenario or statistical parameters. Recalculate from raw counts and reassess the conclusion. |
| Metric, filter, denominator, or time window | Update `basis`. Rerun affected queries, population totals, and detail queries. Retain independent sources. |
| Data refresh | Refresh all linked queries from the same snapshot together. Use [version labels](evidence.md#snapshots-and-versions) when explicitly comparing releases. |

```sh
node "$S/report.mjs" next.json proof next.html
node "$S/evidence.mjs" check --evidence proof --previous report.json --spec next.json --html next.html
```

`revision` lists newly referenced queries, affected sources and facts, and section numbers to reread in the new version. `supersededClaims` compares old and new claim text. A null `current` means a claim was removed. A null list means the prior evidence could not be recomputed and needs a separate check. Inspect `changedClaims` even when a definition changes without a change in the displayed value. When `basis` changes under a stable source name, also update references to the old query, population, and details in other aliases and charts. The verifier compares declared dependencies and cannot infer undeclared changes in business definitions from prose. Review every title, summary, and recommendation, especially those based on retracted findings.
