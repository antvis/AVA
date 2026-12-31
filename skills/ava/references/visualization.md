# Data visualization

In reports, bind charts to query results with a `visual` or `pair` entry in `blocks`. Reuse a [method view](worked-example.md#binding-method-results) when available. Identify the comparison the reader needs before choosing a chart. For a standalone chart, replace the sample data and annotations in the method’s “Chart design” section.

## Comparison scope

Define the comparison set using the requested scope, metric definition, and eligibility criteria. Then choose the observations to emphasize. Whenever a common scale allows, show the magnitude, prevalence, and exceptions in one chart. Annotate key observations and keep the remaining data legible even when deemphasized.

| Focus of the title | What to keep in view |
| --- | --- |
| A peak or turning point | The complete series over the requested period, including fluctuations before and after the event, reversals, and recurring peaks. |
| A leader or negative contributor | Every eligible entity, sorted by value, with ties, near ties, zeros, and offsetting contributions. For two periods, show both values for each entity. |
| A group difference or an outlier | The other groups measured on the same basis, or the entire point cloud, so the distribution, overlap, and other outliers remain visible. |

Choose a reference that serves the decision. Use the actual target for attainment, historical ranges for comparable seasonal periods for anomaly detection, and comparable peers for relative performance. Identify the source and definition of the benchmark. Distinguish the unweighted mean of group rates from the overall rate weighted by each group’s denominator.

When a chart is crowded, first reduce text labels, reorder categories, or try a matrix. If necessary, retain the overview and add small multiples on a common scale or a detailed view. If a subset is essential, disclose the displayed scope, population size, inclusion rule, and consequential exceptions omitted. Honor user filters and disclosure restrictions. Preserve gaps for missing values.

## Coordinating multiple views

A report `pair` controls layout, not scales. For independent datasets, use `concat` with a `charts` array. Set `shareScales: ["value"]` only for comparable bar, column, line or area measures. To split one dataset on shared scales, use `facet` with a nonblank string field named by `by`, top-level `data` and a `chart` template without `title` or `data`. Set `includeOverall` only for numeric scatter. Put annotations on the child charts.

After the overview, identify the missing evidence before adding another chart or table. Mark turning points, crossovers, and recoveries directly on the original series. Each additional view should distinguish competing explanations, test a conclusion, or inform an action.

- **Explaining change.** When growth slows, align growth rates and absolute changes vertically on a common time axis. Use the baseline level to explain why their peaks might differ. To identify sources of growth, compare signed contributions by group. Where useful, include denominators and shares in a table with matching row order.
- **Assessing robustness.** Compare the aggregate difference with group estimates and their intervals. Examine cumulative contributions if a few entities may dominate the result. Before selecting entities, evaluate the same candidates on a holdout period and explain how the results inform selection.

Use consistent names, colors, and category order to track entities across charts. Match units and scales for side-by-side comparisons of the same measure. Flag any period-specific reranking, magnification, or change of denominator where it occurs. On mobile, adjacent charts stack vertically. Refer to them by entity or measure so readers can identify them without spatial cues.

[Place each chart alongside the relevant discussion](reports.md#integrating-charts-and-text). Use side-by-side panels only when readers can compare them without an intervening explanation. If the first chart motivates a change of scope or scale in the second, present them in sequence and explain the change between them. Consider combining or removing a chart if readers can still make the same comparison without it.

## Titles, captions, and annotations

- **Titles.** State the main relationship visible in the data. For exploratory charts, identify the entities and measure being compared. If the section heading already states the finding, distinguish the views by their titles. Check that the evidence supports any causal claim or recommendation in a title and explain the reasoning in the text.
- **Captions.** Supply context the plot cannot convey, such as scope, sample selection, denominators, and the source of reference lines. Explain error bars and shaded bands, distinguishing individual variation, estimation uncertainty, and scenario ranges. When sharing a chart independently, include the period, units, source, and material limitations. Make it clear which charts a shared note applies to.
- **Annotations.** Identify a specific observation, interval, or difference. When readers need to compare two values, label both or give the difference and baseline. Use direct labels when comparing many entities. Move longer explanations to the caption so neighboring observations remain visible.

## Choosing a chart

| Analytical task | Chart types, fields, and annotations |
| --- | --- |
| Identify turning points, differences between periods, or contributions to change | [Time series](chart-types.md#time-series) · [Comparisons and rankings](chart-types.md#comparisons-and-rankings) · [Change attribution](chart-types.md#change-attribution) |
| Distinguish scale, composition, distribution, and covariation | [Composition and concentration](chart-types.md#composition-and-concentration) · [Distributions and clusters](chart-types.md#distributions-and-clusters) · [Associations and cross-tabulations](chart-types.md#associations-and-cross-tabulations) |
| Track transitions, cohort maturity, or exact values | [Flows, retention, and transitions](chart-types.md#flows-retention-and-transitions) · [Progress and exact values](chart-types.md#progress-and-exact-values) |

## Converting method examples to AVA specifications

The `gpt-vis` blocks in method files contain native GPT-Vis configurations. Use strict JSON without callbacks. Map one object to `{ "chartType": config.type, "config": config }`. Use one container for a `concat` or `facet` object. For an array, map each item separately and use one container per chart. Replace sample data, annotation anchors, thresholds and narrative together. Save each object as `config.json` and validate it.

Use raw query results for these examples. Standard reports use `ava-view` or `detail-view` mappings, which may select a different chart or already multiply fractions by 100. Do not rescale projected values or pass report field bindings as native configuration. Keep source precision for calculations and round only for display.

```sh
node -e 'const config=require("./config.json"); console.log(JSON.stringify({chartType:config.type,config}))' | ava viz --spec -
```

## Default chart style

Inherit the GPT-Vis theme by default. Use `style.palette` for a requested color scheme or to keep meanings consistent across charts. Use sequential scales for continuous quantities and diverging scales centered on the benchmark for signed deviations.

For opposite directions, choose two colors that contrast with each other and the background. The bar examples use rose for decreases and blue for increases, not for bad and good. Substitute another pair to suit the theme. Keep signed labels and use a neutral color for changes below the threshold.

Match the palette to the order in which distinct `group` values first appear in the plotted data. After filtering or sorting, adjust the palette, not the row order. Check each `concat` panel separately, even when only one group remains.

Give the data and direct labels the strongest visual contrast. Subdue gridlines, borders, and backgrounds. Assign each accent color a specific meaning. For overlapping series, try different line styles, symbols, direct labels, or small multiples. Check light marks against the background and darken their outlines if necessary. Use consistent entity names and units in the narrative, legends, and annotations.

## Rendering requirements

- **Render all charts with GPT-Vis.** In standard reports, `report.mjs` maps query columns to chart data and validates the result. For standalone charts and custom pages, run `ava viz` first for every supported `chartType`. Share one runtime across charts. If a chart type cannot convey the comparison accurately, choose a suitable alternative, split the view, or use a data table.
- **Annotations.** Locate observations in line, area, column, bar, and scatter charts by source fields. For a single observation, prefer a `point` annotation with a leader line so text stays clear of the data. For multiple series, identify both the time or category and group. Pie charts and tables support `highlight`. For histograms, distinguish numeric `thresholdX` reference lines from `binColor` bands. Use native labels or captions for dual-axis charts, box plots, funnels, and Sankey diagrams. Recheck anchors after filtering and sorting. Move ambiguous labels outside the plot.
- **Axes and scales.** Start bars and columns at zero and disclose the range of any zoomed line chart. Preserve irregular time intervals and break lines at missing observations. For measures with different units, prefer separate panels aligned on a common dimension. Explain the reference values and interpretation of log scales, indexed series, or dual axes. A crossover on different axes does not imply equal values.
- **Comparison scope.** Downsample only for display. Document the method and preserve key peaks and troughs. Compute first occurrences, extrema, and trends on the complete series. Avoid collapsible controls below charts. If a chart fails to render, display its source table directly.
- **Text alternatives.** Give each chart a concise accessible name. Convey the main relationship, key values, and exceptions in adjacent text, a caption, or a linked description. For exact values, provide a table with row and column headers and units. Make essential information accessible without hover interactions or color cues.

## Standalone charts

Save the specification as `chart.json`. For standalone delivery, put the finding in `config.title` and the benchmark or reading instructions in `config.subtitle`. Omit `--output` to validate only. Write to a new path when generating a file.

```json
{"chartType":"line","config":{"title":"Orders exceeded the daily target on Tuesday and fell below it on Wednesday","subtitle":"Both weekend days also exceeded the daily target of 10 orders","axisYTitle":"Orders","data":[{"time":"Mon","value":8},{"time":"Tue","value":12},{"time":"Wed","value":7},{"time":"Thu","value":9},{"time":"Fri","value":10},{"time":"Sat","value":15},{"time":"Sun","value":13}],"annotations":[{"type":"thresholdY","threshold":10,"label":"Target of 10 orders"},{"type":"point","pulse":false,"data":{"time":"Tue","value":12},"label":"2 orders above target"}]}}
```

```sh
ava viz --spec @chart.json --output chart.html
```

## Matching charts to evidence

| Claim to assess | Preferred comparison | Misleading presentation |
| --- | --- | --- |
| A composition shift explains most of the decline | Use a waterfall from the observed baseline to the final value. Show denominator weights and group rates for both periods alongside it. | Presenting a fixed-weight counterfactual as observed or double-counting net change. |
| A deviation persists | Show actuals and the historical baseline on one axis. Use episode boundaries from the event table and verify them against a complete calendar. | Treating episode summaries as daily values or connecting lines over missing dates. |
| An aggregate association reverses within strata | Use a common-scale scatter plot colored by stratum. List sample sizes and coefficients for each stratum. | Replacing observations with stratum means or overlooking different horizontal ranges across strata. |
| A tail shift is widespread | Use common bin boundaries and reconcile group sizes. Compare within-group shares when appropriate. | Comparing raw frequencies alone for unequal groups or reconstructing a distribution from a few quantiles. |

## Previewing the output

Open the final output in desktop and narrow viewports. For each chart, verify the series count and category or time coverage against the query results. Spot-check endpoints and key differences. A canvas that loads without runtime errors can still display incorrect data. Inspect titles, legends, axes, units, overlaps, and annotation positions. When panels stack vertically, check that readers can match each paragraph to its chart. Enlarge the text and check for clipped labels, minus signs, interval endpoints, and footnotes. Disconnect the network to test offline dependencies and fallback content. Reopen the file after fixes. If preview is unavailable, state exactly what you verified.

Temporarily ignore the annotations. Inspect other series for crossovers, persistent deviations, or offsetting changes that could alter the finding. Rule out artifacts from scaling, gaps, and downsampling, then [investigate material patterns in the underlying data](playbooks/insight-discovery.md#investigate-patterns-in-charts).

In dashboards, label global and local filters, default scope, and empty states. Test filtering, reset, and linked interactions across charts. Before publication, verify access permissions for embedded records and live connections.

## Custom HTML

Use custom HTML only when the user explicitly requests it or when the [report specification](worked-example.md#report-specification) cannot accommodate the required layout or interaction. Follow the [report guidelines](reports.md) and retain query evidence. Standard `blocks` already support side-by-side comparisons, explanatory text, and reordered sections.

Render charts with GPT-Vis. Map every row to the native schema for its chart type. Use `time` and `value` for lines, `category` and `value` for bars, and `group` for grouped series. Do not pass the report specification’s `x`, `y`, or `series` mappings directly to the renderer or substitute hand-coded SVG, Canvas, or CSS for GPT-Vis charts. Keep the underlying table readable if rendering fails.

This native example identifies a point by group and shows a target line. Preserve the fields of a validated configuration when embedding it. Keep a visible title and explanation outside the plot.

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Online orders first exceeded the target on Tuesday, in-store orders on Friday</title>
<body style="margin:16px; background:#fff; color:#222; font:16px system-ui">
  <figure style="margin:0">
    <figcaption id="chart-title">Online orders first exceeded the target on Tuesday, in-store orders on Friday</figcaption>
    <p id="chart-note">Each channel had a daily target of 10 orders. Online orders dipped on Wednesday, and stores led on Friday.</p>
    <div id="chart" style="height:240px" aria-labelledby="chart-title" aria-describedby="chart-note"></div>
  </figure>

  <script src="https://cdn.jsdmirror.com/npm/@antv/gpt-vis@1.6.2/dist/umd/index.min.js" integrity="sha256-C2AbuEB9xBLVt8LZiOs3AoagqYTPBw4GAUpMaZ4134w=" crossorigin="anonymous"></script>
  <script>
    new GPTVis.GPTVis({ container: "#chart" }).render({
      type: "line",
      axisYTitle: "Orders",
      data: [
        { time: "Mon", group: "Online", value: 8 },
        { time: "Mon", group: "In store", value: 6 },
        { time: "Tue", group: "Online", value: 12 },
        { time: "Tue", group: "In store", value: 9 },
        { time: "Wed", group: "Online", value: 7 },
        { time: "Wed", group: "In store", value: 8 },
        { time: "Thu", group: "Online", value: 9 },
        { time: "Thu", group: "In store", value: 10 },
        { time: "Fri", group: "Online", value: 10 },
        { time: "Fri", group: "In store", value: 12 },
        { time: "Sat", group: "Online", value: 15 },
        { time: "Sat", group: "In store", value: 13 },
        { time: "Sun", group: "Online", value: 13 },
        { time: "Sun", group: "In store", value: 11 }
      ],
      annotations: [
        { type: "thresholdY", threshold: 10, label: "Target of 10 orders" },
        { type: "point", pulse: false, data: { time: "Tue", group: "Online" }, label: "12 online orders" }
      ]
    });
  </script>
</body>
</html>
```

## Making selection criteria explicit

- When an entity has multiple identifiers, anchor annotations by unique key and reference the same record in the caption. When highlighting the largest difference, include its denominator and eligibility criteria. Show raw values for undersampled entities without designating them as winners.
- To convey a feasible range, show bounds and the threshold in the same units and on the same scale. Distinguish extreme scenarios for pending outcomes from sampling intervals. If the chart cannot bind the endpoints, include a [validation table](methods/statistics/binary-rates.md#report-mapping) that preserves nulls and explains infeasible targets.
- For a composition decomposition, reconcile the initial value, contributions, and final value in a waterfall. For discrete reallocations, use a separate chart of gaps to target and a scenario table comparing the smallest feasible transfer with one fewer unit. Keep hypothetical results separate from observed time series.
