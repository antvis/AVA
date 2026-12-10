# Compose and verify a data report

Use this workflow for a report with several material questions. Record the analysis evidence first. Compose the reader-facing deliverable separately.

## 1. Turn questions into visible answers

Before querying, map each material question to a comparison, a scope, and the figure, table, or sentence that will answer it. Include explicitly required outputs such as a marked event or a named peer. An outline entry for a topic needs a finding and evidence that answer the question. Keep the question map in working notes.

| If asked about | Work out |
| --- | --- |
| How something changed | Compute levels, absolute changes, and rates when they tell different stories. Find each series' extrema and check whether the latest window repeats or changes the long-run pattern. |
| Where growth came from | Measure each group's signed change against the same total change and window. Reconcile eligible groups with an independently queried total. Separate structural shares from shares of change. Show a meaningful residual or an offset that affects the result. |
| Who contributed | Rank eligible entities on the actual outcome change. Compare a small number of comparable windows for changes in the leaders. Verify the rank over the full eligible set before displaying the leading rows. Concentration and counterexamples can explain what the rank alone misses. |
| When a turn mattered | Identify the turn from observed data, quantify what changed on each side, and test how much a relevant group or component accounts for. Explain what persists, what recovered, and what the evidence implies for the reader. |

When the question asks both where change came from and which entities contributed, answer each at its own grain. Rank the full eligible set separately in each earlier and later window before selecting the leading rows. Display the two ranked lists side by side, or show the union of early and late leaders with their respective ranks and contributions in both windows. Keep the entity eligibility consistent. Use equal-length windows for raw differences and use an annualized measure or contribution shares for windows of different lengths. A full-period ranking can supplement those comparisons.

For a turning point, quantify the adjacent values and the subsequent direction. For an additive change with group data, quantify the largest contributors to the shift in the change itself. Use separate columns for the before and after changes and reconcile their difference to the overall movement. Explain what that comparison implies and qualify any explanation that the observed measures cannot isolate.

Use the relevant playbook for computation details. Scope each comparison with its dates, grain, denominator, and coverage. Compare equal windows for absolute changes. For an intentionally shorter window, use a per-period measure or compare contribution shares within each window. Mark the window length. Distinguish a snapshot grouping applied historically from classification at the time. Explain meaningful gaps between the displayed groups and the total.

### Derive the timeline before sampling

Query every observed period for the overall series. Calculate increments, rates and extrema on that result once. Select snapshot rows only after deriving the metrics. Use the full-series extrema and latest row in prose and annotations, and use the same fields when rendering the chart and snapshots. Keep the zero change from equal observations distinct from an undefined first interval or a data gap.

When summarizing adjacent time bins, assign each increment to its ending observation. For example, a bin for calendar years 2010–2019 includes the change from 2009 to 2010 when both observations exist. Report the number of increments in each bin and reconcile disjoint bin totals to the full change. Use a per-interval average or comparable rate to compare partial bins with full ones.

For regularly spaced observations, map the saved result to `{ key, index, value }`. Use the display period as `key` and one integer step per expected interval as `index`. For example, use the calendar year for annual data or `year * 12 + month - 1` for monthly data. Check the scope and ordering of the AVA query before using the result. The helper returns decimal rates, signed absolute increments and the actual rows for the key extrema.

With any report builder, write those observations as a JSON array, then run:

```sh
node "$SKILL_DIR/scripts/report-metrics.mjs" timeline observations.json > timeline.json
```

```js
const { seriesFacts } = await import(`${skillPath}/scripts/series-facts.mjs`);
const trend = seriesFacts(observations);
const snapshots = trend.rows.filter(({ key }) => featuredPeriods.has(key));
// Pass trend.rows to the chart, snapshots to the table, and the same rate to the formatter.
// Use trend.lowRate and trend.latest to compare the low with the current direction.
```

### Reconcile the classification before ranking

When a set of groups is expected to cover the total, query the total and group values independently for the same periods. For each period compute `residual = total - sum(selected groups)` using the source units. Verify the group inventory using the source definitions and observed labels. If a residual is material, compare it with omitted candidate groups for the same time keys, test any plausible overlap, and correct a missing or duplicate group before ranking. Check the corrected coverage across every displayed period. If the data truly cannot account for the residual, quantify it and scope the conclusion to the covered groups.

Use the same coverage check for annual changes and for any decomposition of changes in the annual increments. In a chart of before and after changes, a group that offsets the overall movement should keep its opposite sign.

### Explain a shift in an additive increment

If the overall metric has an interesting slowdown or rebound, compare the observation before the turn, the turning point, and a recent observation. Track the level, absolute change per interval, and rate separately. State the size of the rebound from the low and the gap versus the earlier baseline when both matter.

For a sharp change in the absolute increment, take three consecutive observations with equal spacing and query the same three endpoints for the independent total and its disjoint groups. Use `compareIncrements` to calculate the two increments, their difference, and the signed components. Include the largest contributors and an offset if one is material. Give the broad trend and the local turn separate sentences so both statements stay valid.

Save `{ total, groups }` as JSON using `start`, `middle`, and `end` fields for the three endpoint values. Include each group's `name`. Then run `node "$SKILL_DIR/scripts/report-metrics.mjs" increments endpoints.json > increment-shift.json`.

```js
const { compareIncrements } = await import(`${skillPath}/scripts/compare-increments.mjs`);
// Map the independently queried rows to { start, middle, end } in time order.
// Group rows also carry their unique name. Provide a tolerance only for rounded inputs.
const shift = compareIncrements(totalRow, groupRows);
// Use shift.before, shift.after and shift.difference, then the matching rows in shift.contributions.
```

For example, if the total grows by 150 units in one period and 110 in the next, the slowdown is 40 units. A group whose increment moves from 70 to 40 explains 30 of the 40 units. A second group whose increment rises by 10 units offsets some of the decline. This comparison locates the observed shift. Evidence about its causes requires other measures or a suitable design. If the overall measure is a weighted rate, use the [structural effect method](analysis/methods/contribution/structural-effect.md) instead.

## 2. Check the findings you plan to publish

Use saved AVA results to produce a compact set of facts for the report builder. Use those same facts for headlines, tables, charts, and captions. Compute repeated or derived values from the recorded rows before formatting or rounding them.

Run independent spot checks for claims that carry the answer. Query the relevant raw or aggregate rows through AVA, check a second calculation or component sum, and compare the resulting values to the draft. In particular:

- For words such as first, peak, lowest, largest, and continued, check the full eligible series and the adjacent observations. Compute the date or rank from the data. Check directional wording against its own measure. A level rising, an absolute increase shrinking, and a percentage rate slowing are three separate observations. If absolute change or rate rebounds after a low, give both the latest direction and the longer-term comparison.
- Check ratio denominators, eligible groups, signs, exact windows, and unit conversions. Define one rounding rule for each displayed measure. Verify that lists used in the headline, chart, and explanation use the same eligibility and sort rules.
- For a change of leader, keep the last pre-crossing and first post-crossing observations together. Use the same observed period and values in the summary and the chart annotation.
- Explain observed mechanisms with comparisons the data can support. Present causes that need different variables or a stronger design as hypotheses near the claim. Place implications in the context of the measured population and period.

Resolve material discrepancies before drafting further. Where the data cannot settle a core question, say which result can be supported and identify the missing evidence.

If you independently checked material results, state how and what matched in a short methods note. For example, compare the counts, sums, and event dates from a saved query with a second calculation from the source rows. State the scope that was checked and link to the separate evidence when the files are delivered together.

Write the evidence spec before drafting the report. Make each section conclusion a short answer with the measured magnitude and time or comparison basis. For rankings, pull the leading group name and magnitude from the ordered result. For turning points, query the same measure at the adjacent observations, compute the difference, and reconcile the signed group changes to that difference when the question calls for an explanation. Distinguish recovery from a trough from recovery to the former level. Use `checks` to verify consequential comparisons and `facts` to populate repeated numbers and labels. Read the resolved statements from `evidence.json` when building the report.

## 3. Compose the reader-facing case

### Write the outline before rendering

Use the verified evidence to draft the title, opening and analytical headings in plain text. Choose the answer the reader most needs to remember. Give each section a distinct job in making that answer understandable or credible.

- **Title.** State one main finding in a short sentence. Name the subject and what the data shows, keeping any qualifier that changes the meaning. Move secondary findings to their sections and context such as the period or source to a subtitle. For a contribution, name the group, outcome and share or amount it accounts for when these are central to the headline. For example, “Weekends account for most of the increase in library visits.” Use causal language only when the evidence identifies a cause.
- **Opening.** Give the headline scale or significance with the key comparison and set up the next question. Include any answer explicitly required in the summary. Put supporting breakdowns in the relevant sections.
- **Sections.** For each section, identify what the reader needs to understand next, then write the heading as the finding that answers it. Put the supporting comparison, chart or table beside the explanation. For a change analysis, this might mean establishing what shifted, locating where it shifted, then testing whether an apparent exception changes the interpretation. Use the sequence that fits the findings and include actions when the user needs a decision. Use plain labels for methods, sources and appendices.

Read the title and analytical headings alone before building the artifact. A reader should learn the main answer, see distinct findings that support it and understand why they are in that order. Revise headings that only name a topic. Merge sections that answer the same question. Move details that serve only as lookup material to an appendix or the evidence files. Verify each headline against the exact comparison it claims, including the metric, group labels, time scope and strength of attribution. Keep a group's verified label when shortening it would change the scope. If that makes the title too long, move the comparison to the opening or a section.

Use one clear comparison per figure. Add a second figure only when it changes the interpretation. Use short paragraphs for separate comparisons and give each table one caption with its scope and units. Put the leading rows from the key windows in one aligned comparison when the question asks how leaders changed. Keep expanded ranks in the supporting evidence or a collapsible detail. Use a supporting table for exact values that a reader needs to look up.

### Build from named fields

Use one small column definition array per comparison. Each column has a field key and a reader-facing label. Take the header from the label, each cell from the row at that key, and the corresponding chart series from that same column and rows. This keeps values with their labels when display order changes. Print the final keys, labels and a sample row to verify the mapping before rendering.

```js
const columns = [
  { key: 'standard', label: 'Standard', color: '#8dd3c7' },
  { key: 'expedited', label: 'Expedited', color: '#80b1d3' },
];
const headers = ['Period', ...columns.map(({ label }) => label)];
const cells = rows.map((row) => [row.period, ...columns.map(({ key }) => row[key])]);
const series = columns.map(({ key, label, color }) => ({
  name: label,
  color,
  values: rows.map((row) => row[key]),
}));
```

Keep exact tables in the source unit with digit grouping. When a compact chart or summary uses another unit, define the divisor and unit label together and check a displayed value against its source. In Chinese reports, 万 is 10,000 and 亿 is 100,000,000. Use the same input for any chart, table, headline or annotation about that comparison. Organize time-series measures in aligned panels when using one axis would obscure a smaller series. Use accurately named measures in figure titles and captions, such as level, share of level, or share of change.

For report charts, follow the [default style and visualization guidance](visualization.md). Use headline numbers for a few verified findings. Put detailed source, scope, denominators, and data limitations after the main argument. Keep the separate [evidence files](evidence.md) with the query and calculation record.

## 4. Review the delivered artifact

Reopen the finished report as a reader. Read only the visible title, opening and analytical headings first. Confirm they still state the main answer and its supporting findings in a coherent order. Fix vague or repeated claims, unclear wording, and group labels that change the scope. Then check the actual output before claiming completion.

1. **Coverage.** Run `verify-html` with the final report and `evidence.json`. Match each row of the coverage note to a visible claim and its evidence. Confirm that every requested group or entity grain has the requested comparison, including any change across time. Check that the main turning point has measured values on both sides and an interpretation grounded in those values. Read the summary, headings and captions against the supporting numbers and observed dates. Keep descriptions of when a trend occurred inside the observed period.
2. **Facts.** Find the visible dates, ranks, numbers, and units in the final HTML or other delivered format. Compare them with the recorded checks, including captions, metric cards, and footnotes. Read a first and last value under each displayed table heading and verify the labeled cell against its named source field. Match sampled increments and rates to the same period keys in the full timeline. Recalculate the largest contributions and any stated reconciliation difference. Correct a contradiction everywhere it appears.
3. **Chart data.** Bind each mark to its observed time or category key. If the library expects positional arrays, join each series to the same ordered axis keys, retaining nulls for missing values. Assert unique axis keys, matching array lengths, and the exact first and last plotted key-value pairs. Check a turning point or annotation against its plotted value and category.
4. **Rendering.** At the delivery width, let charts finish loading. Check runtime errors, the chart count, axis units, legend symbols and plotted marks. Inspect the first and last labels and annotations for clipping. Give bars a zero baseline and make time or category ordering evident. Where a browser is unavailable, use the tested embed for ECharts, inspect the final embedded configuration and run the data alignment checks. Record any outstanding preview limitation.

Fix an incorrect value, claim, or rendered mark at its source and repeat the relevant checks on the final file.

## Revise a reviewed report

Open the prior report and read the findings from the review. Work through each finding against the source. Confirm the exact metric, time keys and units when verifying an inconsistency. Reuse verified sections and their styling. For a coverage gap, run the missing comparison and put the measured answer in its relevant section. Update the summary and annotations if the result changes the main conclusion. Repair any repeated calculation at its source and refresh the figures, table cells and prose that depend on it. Regenerate the evidence spec for the revised claims and run the final artifact review on the revised HTML.

For a localized revision, keep the prior report as the base. Identify the validated tables, series and conclusions that should be preserved. Compare their rows, keys and values before and after the edit. For a narrative revision, reorder verified findings and their visuals to follow the reader's outline. When adapting a section from another draft, bring in only the verified comparison or figure and check its units and labels in the receiving report.
