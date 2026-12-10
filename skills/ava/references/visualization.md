# GPT-Vis charts for AVA

**Start with the finding.** Write the comparison in one sentence, pick a view below, and mark the observation that supports it. Use the chart title to tell the reader what to look for. If a value or table answers the question on its own, use it directly.

Use the [checked discovery evidence](discovery.md#check-and-save-evidence) to choose what the figure should show. Bind each chart to the relevant saved query and inspect the final display at the requested size.

## Default data report style

Use Google style for reader-facing reports by default. Use a white page, Roboto or a system sans-serif, dark text and restrained gray dividers. Give the headline and key findings a clear hierarchy and leave room around charts. Use blue for links or a small reading cue. Follow an explicit style or template supplied by the user.

Use [ColorBrewer Set3](https://colorbrewer2.org/?n=8&scheme=Set3&type=qualitative) for categorical marks. Keep each category's swatch consistent across figures. Use the Set3 swatches for fills and darker outlines, direct labels or line patterns for fine marks against white. For GPT-Vis charts in the report, set `config.theme` using the light base and the palette below.

```json
{
  "id": "ava-google-set3",
  "label": "Google style with Set3",
  "baseTheme": "light",
  "tokens": {
    "colorDefault": "#8dd3c7",
    "colorBackground": "#ffffff",
    "colorSurface": "#ffffff",
    "colorText": "#202124",
    "colorTextSecondary": "#5f6368",
    "colorStroke": "#dadce0",
    "fontFamily": "Roboto, Arial, 'PingFang SC', sans-serif",
    "category10": ["#8dd3c7", "#ffffb3", "#bebada", "#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#fccde5"]
  }
}
```

This product includes color specifications and designs developed by Cynthia Brewer. Copyright 2002 Cynthia Brewer, Mark Harrower, and The Pennsylvania State University. [Palette license](https://colorbrewer2.org/export/LICENSE.txt)

## Embed ECharts in a standalone HTML report

For a new HTML report using ECharts, write a JSON array of `{ id, label, option, height }` entries. The option uses the ECharts JSON shape and height is optional. Run `node "$SKILL_DIR/scripts/chart-embed.mjs" charts.json > chart-snippets.json`. Insert `figures[id]` where the chart belongs and insert `runtime` once, below all charts. The embed generates separate IDs for chart containers. Keep the main result visible in a caption, sentence, or supporting table.

In a Node.js builder, you can import the functions directly:

```js
const { chartMarkup, chartRuntime } = await import(`${skillPath}/scripts/chart-embed.mjs`);
const plot = chartMarkup('volume', 'Monthly order volume', {
  xAxis: { type: 'category', data: rows.map(({ month }) => month) },
  yAxis: { type: 'value', name: 'Orders' },
  series: [{ type: 'bar', data: rows.map(({ count }) => count) }],
});
// Insert plot in the report body and chartRuntime before </body>.
```

Use the actual observed category key for an annotation. ECharts can interpret a numeric calendar year as a category index. The embed converts numeric category labels and matching marker keys to strings, and uses the line color for its legend symbol when no symbol color is supplied. Verify that the visible annotation appears at the intended point and the legend matches the line in the rendered report. Give each chart its own ID and prefer a few clearly labeled series and concise tick labels.

Use aligned panels for series with different units so each measure gets its own axis and annotations. When shares sum to 100%, show a 0–100% scale and retain a real residual where coverage is incomplete. Use the higher-contrast Set3 colors for small marks and thin lines on white. Keep event labels horizontal when space permits, and place them clear of axis titles and other marks.

## Choose the comparison the reader should see

| Finding | Choose | Keep visible |
| --- | --- | --- |
| A trend turns, slows, or crosses another | `line` over sorted periods | Show both sides of the change. Keep series in the same units and split at missing observations. Separate level and growth rate when both matter. |
| One group leads or trails | Sorted `bar` for a snapshot, grouped `column` for comparisons across periods | Include the runner-up or baseline. Start bar lengths at zero. For rates, give the denominator. |
| Some groups add to growth and others offset it | Signed `bar` for sizes; `waterfall` for a bridge from opening to closing total | Use additive changes in one unit. Include offsets and the residual required to reconcile the bridge. |
| A few parts dominate a whole | `pie` for a few distinct shares, sorted `bar` for close shares, stacked `area` for a changing mix | Identify the whole. For a top-N display, include the remainder or show shares already calculated against the full population. |
| Typical values or tails differ | `histogram` for one distribution, `boxplot` or `violin` for groups | Use raw observations and include group sizes. For precomputed bins, plot the counts as bars in bin order. |
| Two measures move together, with exceptions | `scatter` | Use one measured pair per point, label both units, and identify the relevant peers. |
| A cohort shrinks or flows between groups | Ordered `funnel` for successive stages; `sankey` for acyclic flows | Use the same eligible cohort across stages, or measured weights on each flow. |

For a named [analysis method](analysis/methods.md), adapt its query and chart example together. Add another figure only when it answers another part of the reader's question.

## Mark the finding

Put the selected object in `config.annotations`. Choose one primary cue. Parameters such as `n` and `threshold` go beside `type`. A `data` selector uses the actual plotted fields and values. Omit `label` for the default text or supply the literal label the reader should see.

| If the claim is about… | Use this annotation object | Check |
| --- | --- | --- |
| The highest-ranked category | `{"type":"topN","n":1}` | A tie can still produce a single label. Verify uniqueness over the full eligible population before naming a sole leader. |
| A specific observed category | `{"type":"highlight","data":{"category":"Billing"}}` | The selected value must match a plotted row. Use `group` to emphasize an entire named series. |
| A peak or a known event | `{"type":"maxY"}` for the highest value, `{"type":"peak"}` for local peaks, or `{"type":"event","data":{"time":"2026-06"},"label":"Launch"}` for a documented date | An event line identifies timing. A causal claim needs separate evidence. |
| One series overtakes another | `{"type":"crossing","data":{"series":[{"group":"Actual"},{"group":"Plan"}]}}` | Use two distinct series on an unstacked line or area chart. Check observations on either side before assigning a date. |
| A target or exception | `{"type":"thresholdY","threshold":40}` for the reference, or `{"type":"thresholdHighlight","threshold":40,"direction":"below"}` for values below it | Use the same units as the value axis. |
| A group's share of the whole | `{"type":"contribution","data":{"category":"Billing"}}` | The denominator is the sum of **all plotted values**. Use nonnegative, additive values. A filtered chart can answer a different question from the full query. |

**Label an observed change of leader.** If the text names the first period with a new leader, use that observed period as the anchor. Retrieve the period from the recorded query that supplies the summary fact. On the unstacked line chart, put an `event` at the matching `time` value (same type as the series) and include the period in its literal `label`, e.g. `{"type":"event","data":{"time":"Q3"},"label":"Q3: Actual first exceeds Plan"}`. Build the label from the query result when composing the spec. A `crossing` marker can locate an intersection between observations; a dated event shows which observation first confirmed it.

**Example.** The illustrative open-ticket counts are Billing 48, Returns 30, Shipping 22. A sorted bar chart shows the 18-ticket gap and keeps the runner-up visible. `topN` marks the leader from the rows.

```json
{
  "chartType": "bar",
  "config": {
    "title": "Billing has 18 more open tickets than Returns",
    "axisYTitle": "Open tickets",
    "data": [
      {"category": "Billing", "value": 48},
      {"category": "Returns", "value": 30},
      {"category": "Shipping", "value": 22}
    ],
    "annotations": [{"type": "topN", "n": 1}]
  }
}
```

Validate standalone charts with `ava viz --spec @chart.json` and write the HTML with `ava viz --spec @chart.json --output chart.html`. Reuse the saved query rows for charts that support a report. Keep each group’s color consistent across views. For a requested theme, use `baseTheme` and `tokens` for common settings such as `category10` and `fontFamily`.

Preview at delivery width after the chart settles. For a shared axis, build each series from the same ordered time or category keys. Keep missing values as null so later values retain their positions. Check first and last plotted points, the annotated event, the legend colors, and label clearance against the delivered figure. Follow the [final artifact review](report-workflow.md#4-review-the-delivered-artifact) for a multi-chart report.

## CLI field reference

Use these types with `ava viz`. Values must be finite numbers. AVA fills in `config.type` from `chartType`.

| CLI type | Native configuration |
| --- | --- |
| `bar`, `column`; `line`, `area` | Rows with `category, value` or `time, value` respectively, plus optional `group`. Grouped bars/columns also need `group: true`; use `stack: true` for a stack. |
| `pie`, `funnel`, `waterfall` | Rows with `category, value`. Pie values form a positive whole. Funnel rows follow stage order. Waterfall deltas are signed; a computed total row can use `isTotal: true` without a value. |
| `scatter`, `histogram`, `boxplot`, `violin` | Scatter rows use `x, y` and optional `group`. Histogram takes a flat array of raw numbers. Boxplot and violin take repeated `category, value` rows. |
| `radar`, `treemap`, `sankey`, `venn`, `word-cloud` | Respectively `name, value[, group]`; `name, value[, children]`; `source, target, value`; `sets, value`; `text, value`. |
| `liquid`, `dual-axes` | A top-level `percent` in [0, 1]; or ordered `categories` with `series` of type `line` or `column` and aligned numeric `data`. Label each series' units. |
| `table`, `summary` | Table uses the original rows. Standalone `summary` takes GPT-Vis summary text as its entire `config`. |

## Annotation support in GPT-Vis 1.4.1

Read this table when choosing beyond the common cases above. Each row lists the chart types supported by that family in AVA. With other chart types, put the finding in the figure title or nearby text.

| Family | Chart types | Parameters and conditions |
| --- | --- | --- |
| `topN`, `bottomN`, `contribution` | line, area, column, bar, scatter, pie, table | Rank with positive integer `n`. For contribution select the part in `data`. A table calculation also needs `data.field`; table contribution selects rows in `data.row`. |
| `minX`, `maxX`, `minY`, `maxY`, `first`, `last` | line, area, column, bar, scatter | X extrema require numeric or ISO-date X values. First and last follow input order. |
| `mean`, `median`, `quantile`, `thresholdX`, `thresholdY`, `rangeX`, `rangeY`, `target` | line, area, column, bar, scatter | Use `p` in [0, 1] for quantile, `threshold` for a cutoff, `range:[low,high]` for an interval, or `target` for a fixed target. A baseline path needs two or more ordered positions in `data`. |
| `thresholdHighlight`, `rangeInside`, `rangeOutside`, `outlier` | line, area, column, bar, scatter, table | Supply a threshold or range as applicable. Table calculations need `data.field`. Outliers use IQR fences and need at least four finite values per candidate series. |
| `group` | line, area, column, bar, scatter | Set `data:{"group":"Actual"}`. Bars and columns also need `group:true` or `stack:true`. |
| `event`; `peak`, `valley`, `crossing` | event on line, area, column, bar; others on line and area | Use an axis position for an event. Peaks and valleys use ordered observations. Crossings require unstacked data and unique X values per series. |
| `quadrant`, `centroid` | scatter | Set `data:{"x":3,"y":40}` for the two quadrant dividers. Centroid uses the observed pairs and accepts a numeric weight field name in `weight`. |

For a known location, line, area, column, bar, and scatter also support drawing primitives. Use `point` for an anchor, `text` for an anchor and literal label, `connector` for two anchors, `range` for a band, and `path` for a reference line or sequence of anchors. `highlight` selects existing marks on these charts, pie slices, or GPT-Vis table cells. For a table, use `data:{"row":{"queue":"Billing"},"column":"open_tickets"}`. The bundled report's ordinary result table is HTML; these options apply to a GPT-Vis `table` chart.
