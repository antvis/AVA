# Data visualization

For formal reports, prefer [method views](reports.md#binding-method-results) bound to actual results. Identify the comparison the reader needs before choosing a chart. For a standalone chart, replace the sample data and annotations in the method’s “Chart design” section.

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

After the overview, identify the missing evidence before adding another chart or table. Mark turning points, crossovers, and recoveries directly on the original series. Each additional view should distinguish competing explanations, test a conclusion, or inform an action.

- **Explaining change.** When growth slows, align growth rates and absolute changes vertically on a common time axis. Use the baseline level to explain why their peaks might differ. To identify sources of growth, compare signed contributions by group. Where useful, include denominators and shares in a table with matching row order.
- **Assessing robustness.** Compare the aggregate difference with group estimates and their intervals. Examine cumulative contributions if a few entities may dominate the result. Before selecting entities, evaluate the same candidates on a holdout period and explain how the results inform selection.

Use consistent names, colors, and category order to track entities across charts. Match units and scales for side-by-side comparisons of the same measure. Flag any period-specific reranking, magnification, or change of denominator where it occurs. On mobile, adjacent charts stack vertically. Refer to them by entity or measure so readers can identify them without spatial cues.

State the verified finding in the chart title. Use the caption to locate evidence and the body to explain why it matters. Panels sharing a section heading may need only a measure and unit. When sharing a chart on its own, include the title and caption with the entity, time span, units, and benchmark. Place each chart with the relevant paragraph in the [report narrative](reports.md#organizing-the-argument).

## Choosing a chart

| Analytical task | Chart types, fields, and annotations |
| --- | --- |
| Identify turning points, differences between periods, or contributions to change | [Time series](chart-types.md#time-series) · [Comparisons and rankings](chart-types.md#comparisons-and-rankings) · [Change attribution](chart-types.md#change-attribution) |
| Distinguish scale, composition, distribution, and covariation | [Composition and concentration](chart-types.md#composition-and-concentration) · [Distributions and clusters](chart-types.md#distributions-and-clusters) · [Associations and cross-tabulations](chart-types.md#associations-and-cross-tabulations) |
| Track transitions, cohort maturity, or exact values | [Flows, retention, and transitions](chart-types.md#flows-retention-and-transitions) · [Progress and exact values](chart-types.md#progress-and-exact-values) |

## Converting method examples to AVA specifications

The `gpt-vis` blocks in method files contain native configurations. Map one object to `{ "chartType": config.type, "config": config }`. For an array, map each item separately and use one container per chart. Replace the sample data, save the object as `config.json`, and validate it.

```sh
node -e 'const config=require("./config.json"); console.log(JSON.stringify({chartType:config.type,config}))' | ava viz --spec -
```

## Default chart style

Use GPT-Vis `theme: "light"`, a white background, dark text, and neutral gridlines and references. For categorical series, assign ColorBrewer Set2 colors in legend order using `style.palette`. Keep entity colors stable across charts. Reorder the palette by entity when a panel omits or reorders groups. Use sequential scales for continuous quantities and diverging scales centered on the benchmark for signed deviations. Combine color with other cues to distinguish observations, baselines, and scenarios.

## Rendering requirements

- **Renderer.** Validate supported `chartType` values with `ava viz` first. Prefer GPT-Vis for HTML reports and share one runtime across charts. Pass `type` directly for charts supported only by native GPT-Vis. Use [custom layouts or specialized renderers](#custom-html) when necessary for a key comparison.
- **Annotations.** Locate observations in line, area, column, bar, and scatter charts by source fields. For a single observation, prefer a `point` annotation with a leader line so text stays clear of the data. For multiple series, identify both the time or category and group. Pie charts and tables support `highlight`. Use native labels or captions for dual-axis charts, histograms, box plots, funnels, and Sankey diagrams. Recheck anchors after filtering and sorting. Move ambiguous labels outside the plot.
- **Comparison integrity.** Start bar and column charts at zero. Disclose any zoomed line-chart range and break lines at missing observations. Apply downsampling only for display. Document the method and preserve key extrema. Compute first occurrences, extrema, and trends on the full range. Avoid collapsible controls below charts. If a chart cannot render, display its source table directly.

## Standalone charts

Save the specification as `chart.json`. For standalone delivery, put the finding in `config.title` and the benchmark or reading instructions in `config.subtitle`. Omit `--output` to validate only. Write to a new path when generating a file.

```json
{"chartType":"line","config":{"theme":"light","style":{"palette":["#66C2A5"]},"title":"Orders exceeded the daily target on Tuesday and fell below it on Wednesday","subtitle":"Both weekend days also exceeded the daily target of 10 orders","axisYTitle":"Orders","data":[{"time":"Mon","value":8},{"time":"Tue","value":12},{"time":"Wed","value":7},{"time":"Thu","value":9},{"time":"Fri","value":10},{"time":"Sat","value":15},{"time":"Sun","value":13}],"annotations":[{"type":"thresholdY","threshold":10,"label":"Target of 10 orders"},{"type":"point","pulse":false,"data":{"time":"Tue","value":12},"label":"2 orders above target"}]}}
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

Open the final output in desktop and narrow viewports. Check runtime loading, canvas rendering, titles, legends, axes, units, overlaps, and annotation positions for every chart. Disconnect the network to verify offline dependencies and reopen the file after fixes. If preview is unavailable, state exactly what you verified.

Ignore annotations briefly and inspect other series for crossovers, persistent deviations, or offsetting changes that could alter the finding. [Check the underlying data](playbooks/insight-discovery.md#follow-up-on-visual-patterns) after ruling out artifacts from scaling, gaps, and downsampling.

In dashboards, label global and local filters, default scope, and empty states. Test filtering, reset, and linked interactions across charts. Before publication, verify access permissions for embedded records and live connections.

## Custom HTML

For row-aligned charts and tables or chart groups of different widths, reuse validated charts in custom HTML and follow the [report layout](reports.md#report-layout). Give long time series and dense group comparisons a full row. Place complementary views side by side when each is intelligible independently. On narrow screens, stack them in the order of the argument.

Use inline SVG or a dedicated charting library for shared coordinates, estimate overlays, or precise control over leader lines. Derive points, lines, intervals, ticks, and annotations from verified results using a common coordinate mapping. Provide readable text descriptions and inspect labels and interval endpoints on narrow screens. Verify the data mapping and rendered output of each custom component separately.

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

  <script src="https://registry.npmmirror.com/@antv/gpt-vis/1.4.1/files/dist/umd/index.min.js"></script>
  <script>
    new GPTVis.GPTVis({ container: "#chart" }).render({
      type: "line",
      theme: "light",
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
      ],
      style: {
        palette: ["#66C2A5", "#FC8D62", "#8DA0CB", "#E78AC3", "#A6D854", "#FFD92F", "#E5C494", "#B3B3B3"]
      }
    });
  </script>
</body>
</html>
```

## Making selection criteria explicit

- When an entity has multiple identifiers, anchor annotations by unique key and reference the same record in the caption. When highlighting the largest difference, include its denominator and eligibility criteria. Show raw values for undersampled entities without designating them as winners.
- To convey a feasible range, show bounds and the threshold in the same units and on the same scale. Distinguish extreme scenarios for pending outcomes from sampling intervals. If the chart cannot bind the endpoints, include a [validation table](reports.md#statistical-validation) that preserves nulls and explains infeasible targets.
- For a composition decomposition, reconcile the initial value, contributions, and final value in a waterfall. For discrete reallocations, use a separate chart of gaps to target and a scenario table comparing the smallest feasible transfer with one fewer unit. Keep hypothetical results separate from observed time series.
