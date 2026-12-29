# Chart fields and annotations

[Time series](#time-series) · [Comparisons and rankings](#comparisons-and-rankings) · [Change attribution](#change-attribution) · [Composition and concentration](#composition-and-concentration) · [Distributions and clusters](#distributions-and-clusters) · [Associations and cross-tabulations](#associations-and-cross-tabulations) · [Flows, retention, and transitions](#flows-retention-and-transitions) · [Progress and exact values](#progress-and-exact-values)

Choose a chart by the relationship to display. Sort time series chronologically. AVA accepts `{ "chartType": "…", "config": {…} }`. For `summary`, `config` is text. Unless specified otherwise, the fields below belong to each row of `config.data`. Supply numeric measures. For columns and bars, use either `group: true` or `stack: true`. Add supported annotations to `config.annotations`. On grouped or stacked charts, locate a single observation with `data: { category, group }`. See [rendering requirements](visualization.md#rendering-requirements) for native and specialized renderers.

## Time series

| Chart and configuration | Annotations |
| --- | --- |
| **Single-series line chart.** `line` with `time` and `value`. | Use `point` with `data: { time, value }` to mark the observations that explain the trajectory. Label the first threshold crossing with its observed date and value. Use `rangeX` with `highlight: true` to recolor a time window without splitting the series. Preserve missing periods as gaps or show actual time intervals. |
| **Multiseries line chart.** `line` with one `value` per `time` and `group`. Match granularity and units. To dash only the baseline, key `style.series` by its exact group name: `{"Baseline":{"line":{"type":"dashed"}}}`. | Use `{"type":"last"}` for endpoints in input order and `{"type":"event","data":{"time":"W3"}}` for visible intersections at a verified period. Limit a `thresholdY` mean to its window with `span: [start, end]`. |
| **Baseline comparison.** `line` with observed values in time order. | Select the observed series with `data.group` on `rangeOutside`. Supply `range` as `[lower, upper]` or dated `[time, lower, upper]` tuples in observed units. Do not infer missing limits. Verify boundary cases against the screening rule. |
| **Area chart.** `area` with `time` and `value`. | Label actual values at peaks, the endpoint, or a target crossing. Use a zero baseline. |
| **Aligned line charts or dual-axis chart.** Prefer two charts sharing a time axis. For `dual-axes`, supply top-level `categories` and `series`. Each series needs a `type` of `column` or `line`, an `axisYTitle`, and numeric `data` aligned to the categories. | Use `event` on the same date in aligned panels. For dual axes, specify units and key dates in axis titles and the `subtitle`. |
| **Aligned lines and a cross-correlation plot.** Use `line` to compare two series and `column` to plot the correlation coefficient at each lag. | Identify the strongest correlation, its lag, coefficient, and number of pairs. Define which series leads for each lag sign. |
| **Seasonal decomposition panels.** Use `line` with `time` and `value` for each aligned panel showing the observed series, trend, seasonal component, and residuals. | Mark cycle boundaries or shared events on the common time axis. Include a zero line and mark outliers on the residual panel. |
| **Forecast with intervals.** Use `line` with `time`, `value`, and `group` for observations, forecasts, and lower and upper bounds. | Use `event` to mark the forecast origin. Distinguish the four series in the legend and state the interval type in the caption. |
| **Calendar heatmap.** Use a specialized renderer with one date and metric value per day. | Mark holidays or anomalous dates and values. Distinguish zeros from missing days in the legend, share a color scale across periods, and state the time zone in the caption. |
| **Candlestick chart.** Use a specialized renderer with dates and open, high, low, and close prices. | Mark only relevant trading days and their high, low, or closing prices. State the frequency, price adjustment convention, and colors for gains and losses. |
| **Aligned net asset value and drawdown charts.** Use two `line` charts with `time` and `value` for net asset value and drawdown respectively. | Mark the preceding peak, maximum drawdown, and recovery date in sequence. If recovery is unobserved, mark the observation cutoff. |

## Comparisons and rankings

| Chart and configuration | Annotations |
| --- | --- |
| **Column chart.** `column` with `category` and `value`. Retain the natural category order and use a zero baseline. | Apply `highlight` to a key column and label its value. For a target line, use `thresholdY` and pass the target in `threshold`. |
| **Grouped column chart.** `column` with `category`, `value`, and `group` in each row and `group: true`. Keep group colors consistent across categories. | Label the difference between two key columns, such as a year-over-year change. Identify periods or observed, baseline, and scenario values in the legend. |
| **Ranked bar chart.** `bar` with `category` and `value`. | GPT-Vis transposes horizontal bar coordinates. Set `axisXTitle` to the category name and `axisYTitle` to the measure and unit. Include all comparable entities when feasible. Use `highlight` for the focus item. For a top-N subset, disclose the population size, tie rule, and small denominators. |
| **Grouped bar chart.** `bar` with `category`, `value`, and `group` in each row and `group: true`. | Annotate the change between periods or the gap to a clearly defined benchmark. |
| **Bullet chart.** `bullet` with one `category` per row, actuals in `measures` and optional `targets` in the same units. | Use `sideColumns` with `columns: [{field, title, align: "right"}]` for numeric details on horizontal bullets, bars and category scatter plots. Supply one value per field and category. Keep evidence available when narrow screens hide columns. |
| **Category dots and dumbbells.** `scatter` with numeric `x` and string `y`. Use `label.format` for numeric endpoints; reserve `data[].label` for custom text. Percent formats expect fractions, not percentage points. | Use `thresholdX` for a common benchmark. Use `dumbbell` to connect two distinct groups in each category. Do not invent missing endpoints. |
| **Dot-and-interval plot.** Show a point estimate, lower and upper bounds, and sample size for each group to compare effects and uncertainty. | Use zero as the reference for differences and one for ratios. Define the estimand and interval type. Distinguish adjusted and unadjusted estimates by marker and identify which estimate the interval covers. To assess a group difference, estimate the contrast and its interval directly. |
| **Bump chart.** Use a specialized renderer with period, entity, and consistently defined rank. | Place rank 1 at the top. Label final positions with entity names and ranks and mark crossovers. Explain ties and departures from the ranking in the caption. |
| **Radar chart.** `radar` with `name`, `value`, optional `group`, and optional `align: true`. | Label entities and raw scores on dimensions that show pronounced differences. Explain the direction and scale of normalization. |

## Change attribution

| Chart and configuration | Annotations |
| --- | --- |
| **Waterfall chart.** `waterfall` with `category` and signed `value`. For cumulative totals, use `"isTotal": true` and omit `value`. | Label the starting value, ending value, and residual by category. Summarize the main contributions and reconcile the net change. |
| **Diverging bar chart.** `bar` with `category` and signed `value`. | Separate directions at zero. Use `"label":{"format":"+.2f"}` for signed labels. Scale the changes and thresholds to the same units. |

## Composition and concentration

| Chart and configuration | Annotations |
| --- | --- |
| **Stacked column chart.** `column` with `category`, `value`, and `group` per row and `stack: true`. Use mutually exclusive, additive components in consistent order across periods. | Label totals above each column and values inside only the key components. |
| **100% stacked column chart.** `column` with `category`, `group`, precomputed percentage `value`, and `stack: true`. Each complete column totals 100. Use `%` on the value axis. | Label key shares and changes in percentage points across periods. Identify each period’s denominator in the caption. |
| **Stacked bar chart.** `bar` with `category`, `value`, and `group` per row and `stack: true`. Use mutually exclusive, additive components in consistent order across bars. | Label totals at the ends of bars and highlight supporting components within them. |
| **100% stacked bar chart.** `bar` with `category`, `group`, precomputed percentage `value`, and `stack: true`. Each complete bar totals 100. Use `%` on the value axis. | Use `subtitle` for the key category’s share and denominator. Native value labels suffice when the subtitle conveys the finding. |
| **Diverging stacked bar chart.** `bar` with `category`, `group`, signed counts or shares in `value`, and `stack: true`. Use a common denominator within each bar. | Separate directions at zero. Label actual counts or percentages and explain how neutral responses are handled. |
| **Stacked area chart.** `area` with `time`, `value`, `group`, and `stack: true`. Align all series by period. | Label the date, component, and value when the leading component changes. |
| **Streamgraph.** Use a specialized renderer with dates, topics, and nonnegative counts or shares. To compare totals over time, use a zero-baseline stacked area chart. | Label topics and stream magnitudes at peaks or changes of leader. |
| **Pie chart.** `pie` with `category` and nonnegative raw `value`. The total must be positive. Small categories may be combined into “Other.” | Use native percentage labels and optionally `highlight` a key slice. State the denominator and the categories included in “Other.” |
| **Donut chart.** `pie` with `category`, nonnegative raw `value`, and `innerRadius: 0.6`. Use bars for precise comparisons of similar shares. | Use native percentage labels or `highlight` for the focal share. State the total in the caption. |
| **Treemap.** `treemap` with `name`, nonnegative `value`, and optional nested `children`. Check parent-child relationships and aggregation rules. | Label parent categories and show the value or share of the parent for key child rectangles. |
| **Sunburst chart.** Use a specialized renderer with hierarchical nodes, parent-child relationships, and nonnegative values. | Highlight the selected path. Label parents and children and identify each child’s share of its parent or the full population. |
| **Pareto chart.** `column` with unique categories ranked by descending amount. Pass one ungrouped series of unrounded shares summing to 1. | Use `{"type":"pareto","threshold":0.8}` for 80% coverage. Verify the first qualifying rank against the full denominator. For a [long-tail curve](methods/distribution/pareto.md#showing-the-long-tail-boundary), project the verified boundary with `point.dropTo: ["x","y"]`. |

## Distributions and clusters

| Chart and configuration | Annotations |
| --- | --- |
| **Histogram.** `histogram` with raw numeric observations, not frequencies. Use `bin: {mode: "fixedWidth", width: 20, boundary: 0}` for common boundaries in axis units. | Use `separateZero` for an independent zero count and numeric `thresholdX` for reference lines. To color bins by their centers, supply increasing `binColor.thresholds` in axis units. A custom `style.palette` needs at least one color per band. |
| **Box plot.** `boxplot` with `category`, `value`, and optional `group`. Supply multiple observations per category and comparable scales across groups. | Use native boxes, whiskers, and outlier markers. Report the median and sample size for key groups. |
| **Violin plot.** `violin` with `category`, `value`, and optional `group`. Supply multiple observations per category. Consider a quantile table for small samples. | State group sample sizes and identify the density peaks or medians to compare. |
| **Kernel density estimate (KDE).** `line` with the numerical grid, estimated density, and group mapped to `time`, `value`, and `group`. Use a common grid and comparable bandwidth rules. | Mark the horizontal coordinate of a mode or a predefined threshold. Label the vertical axis as density. |
| **Clustering or dimensionality reduction scatter plot.** `scatter` with coordinates `x`, `y` and cluster or noise labels in `group`. | Label representative observations, outliers, or substantively meaningful clusters. Identify the original measures or projection dimensions on the axes. |
| **Scree plot.** Use `line` or `column` for ordered principal components and their explained variance ratios. | Mark the elbow or the first component count that reaches the cumulative explained variance target. |
| **Word cloud.** `word-cloud` with nonempty `text` and positive `value`. Keep at most 50 words by weight. | List actual frequencies or weights of key terms alongside the chart and define the metric. |

## Associations and cross-tabulations

| Chart and configuration | Annotations |
| --- | --- |
| **Scatter plot or quadrant chart.** `scatter` with finite `x`, `y`, and optional `group`. For bubble area, supply a positive raw count in each row's `size`. | Set `quadrant.data` to the cutoffs in axis units. Use `highlight: "bottomRight"` for high X and low Y. Keep borderline observations visible. |
| **Stratified scatter plot.** `facet` with `by` naming a string field, one row per numeric pair in `data`, and `chart: {type: "scatter"}`. Set `includeOverall: true` to compare strata with the pooled sample. | Use `{"type":"trendLine"}` in `chart.annotations` to fit each panel independently on shared scales. Use complete observations with at least two distinct X values per fitted panel. |
| **Paired before-and-after scatter plot.** `scatter` with one point per entity. Put the earlier value on the horizontal axis and the later value on the vertical axis, using the same units and scale. | Use the identity line to assess stability in levels and correlation to assess covariation. Distinguish selected entities from other matched pairs and state how many observations were unmatched. |
| **Matrix heatmap.** `heatmap` with one record per string `row` and `column` pair in display order. Color by one precomputed `value` (e.g. signed change or z-score). | Omit unknown pairs or use `null` to preserve categories. Keep real zeros numeric. Use `highlight` with both keys. Optional cell `label` text can disappear in narrow cells; retain exact values and support in the table. |
| **Correlation heatmap.** Use `heatmap` with the variables as `row` and `column`, correlation in [−1, 1] as `value` and formatted coefficient and pair count as `label`. | The scale depends on observed values and is symmetric about zero for mixed signs. Do not assume fixed color limits across matrices. Leave undefined coefficients blank. |
| **Network graph and adjacency matrix.** Use GPT-Vis `type: "network-graph"` directly. Supply `name` for each node in `data.nodes`, and `source`, `target`, and optional `name` for each edge in `data.edges`. Use `table` for a matrix, especially for dense networks. | Label hubs and key edges. Define edge direction or weight. Edge endpoints must match node names. |
| **Venn diagram.** `venn` with `sets` such as `["A", "B"]`, nonnegative `value`, and optional `label`. | Label key intersections with counts and shares. Specify the denominator for each share. |

## Flows, retention, and transitions

| Chart and configuration | Annotations |
| --- | --- |
| **Funnel chart.** `funnel` with `category` and `value` in stage order. Track the same cohort throughout the funnel. | Use native conversion labels and optionally rename them with `conversionRateLabel`. Identify the stage with the most dropouts, the dropout count, and its denominator. |
| **Cohort retention heatmap.** Use cohort, elapsed periods since entry, retention rate, and cohort size. Use `table` for a colored matrix or follow the rendering requirements for a specialized heatmap. | Mark starting cohort sizes and cells showing steep retention declines. Leave unobserved periods blank. |
| **Kaplan–Meier survival curve.** Use a specialized step plot with event times, estimated survival probabilities, censoring indicators, numbers at risk, and optional interval bounds. | Mark censored observations with ticks. Identify median survival where the curve reaches 0.5, if observed. Show numbers at risk below the time axis. |
| **Sankey diagram.** `sankey` with `source`, `target`, and nonnegative `value`. Distinguish identically named states at different stages. Reconcile flow volumes and keep the graph acyclic. | Label major nodes and the largest transition paths. Give flow volumes or shares with explicit denominators. |

## Progress and exact values

| Chart and configuration | Annotations |
| --- | --- |
| **Liquid fill chart or gauge.** For `liquid`, set top-level `percent` to a fraction from 0 to 1 and omit `data`. Use a dedicated gauge for graduated scales and threshold bands. Compare multiple progress measures with bars. | Label the current percentage and target. On a gauge with bands, mark thresholds on the scale. |
| **Table.** `table` with query fields in `data`. Identify period, metric, and units in column headings. | Highlight the relevant rows, columns, or cells. Define missing-value symbols and metric conventions in footnotes. |
| **Short statement, metric card, or sparkline.** Reference verified values directly. Use the corresponding chart fields for a sparkline. | Show the comparison period and change on each card. Mark the latest value or key turning point on a sparkline. Use comparable scales across a set. |
| **Text summary.** `summary` uses T8 text as `config`. It can start with a Markdown heading or paragraph. | State the comparison period, scope, and denominator next to key figures. |
