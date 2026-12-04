# Visualization

AVA renders with the published `@antv/gpt-vis` **1.4.1** package. Use the [official chart reference](https://gpt-vis.antv.vision/docs/charts) for native options. AVA accepts a JSON spec; use GPT-Vis summary text as `config` when `chartType` is `summary`.

Before choosing the chart type for an analysis question, check the [analysis methods](../SKILL.md#methods) for a match. For a match, open its `Visualization` section and use its `gpt-vis` template as the starting point. The field mapping below describes how to render the resulting chart.

## Spec and Field Mapping

A chart spec uses `{ "chartType": "…", "config": {…} }`. Put the fields below directly in `config`; most types use `config.data` as an array of row objects. `value`, `x`, and `y` must be numbers. Map a second dimension to row field `group`.

AVA can recommend the 19 chart types below and `summary`, which uses `{ "chartType": "summary", "config": "# Sales report" }`.

| `chartType` | Data fields or structure |
| --- | --- |
| `column`, `bar` | `category`, `value`, optional `group`; `config.stack: true` or `config.group: true` |
| `line` | `time`, `value`, optional `group` |
| `area` | `time`, `value`, optional `group`; `config.stack: true` for stacked area |
| `pie` | `category`, nonnegative `value` with positive total; `innerRadius` 0.6 creates a donut chart |
| `scatter` | `x`, `y`, optional `group` |
| `histogram` | Array of raw numeric observations |
| `boxplot`, `violin` | `category`, `value`, optional `group`; multiple observations per category |
| `radar` | `name`, `value`, optional `group`; `align: true` uses a shared scale |
| `funnel` | `category`, `value`, ordered by stage |
| `waterfall` | `category`, `value`; a total has `"isTotal": true` and no `value` |
| `liquid` | Top-level `percent`, from 0 to 1; no `data` array |
| `word-cloud` | Nonempty `text`, positive `value`; up to the 50 highest-weight words |
| `venn` | `sets`, `value`, optional `label`; use arrays such as `["A", "B"]` for report compatibility |
| `treemap` | `name`, `value`, optionally nested in a `children` array |
| `sankey` | `source`, `target`, `value` |
| `table` | Fields from the original rows |
| `dual-axes` | Top-level `categories` and `series` arrays; each series has `type` (`column` or `line`), `axisYTitle`, and numeric `data` aligned with `categories` |

For grouped columns/bars, every row needs `group` and the config needs `group: true`; use `stack: true` for stacking. Do not enable both. Row `group` alone does not select a layout. `label: false` hides column/bar value labels.

Sankey flows must be acyclic. `config.type` is filled from `chartType`. Put units in titles/axis labels. `width`, `height`, and `wrapper` are SDK constructor options, not chart config; AVA supplies the container.

## Themes and Styles

`config.theme` accepts `default`/`light`, `dark`, `academy`, `gpt-vis`, `midnight`, `paper`, `product`, `neon-circuit`, `terra-print`, `mono-signal`, `candy-pop`, `pop`, or `bauhaus`. Use `default` without a style request. For custom branding, pass a complete ThemeSpec object (supported since 1.3.0): required `id` and `label`, optional `description`, `baseTheme`, `tokens`, `style`, and `charts`.

`id` does not register a custom theme name: reuse the full object in each chart's `config.theme`. Overrides resolve as built-in defaults → `tokens` → theme `style` → `charts[type].style` → chart `config.style`. Nested objects merge; arrays replace. In a report, set each section's `chart.config.theme`.

Tokens cover shared colors, palettes, fonts, spacing, and radius. Style namespaces include `backgroundColor`, `palette`, `title`, `axis`, `legend`, `label`, `mark`, `node`, `edge`, `table`, `summary`, and `texture`; each chart consumes supported fields. Use `style.mark.line.lineWidth` instead of deprecated `style.lineWidth`. Check the [theme field reference](https://gpt-vis.antv.vision/docs/reference/theme-spec) for exact properties; unknown fields may be ignored. Colors are CSS values, not token-name strings.

Data, grouping, layout, and mark visibility stay in chart config. In particular, `style.startAtZero` is a per-chart numeric-axis option for `boxplot`, `violin`, and `dual-axes`, not a ThemeSpec field. Waterfall `style.palette` order is positive, negative, total.

## JSON Examples

Dual-axes `config` fragment (wrap it in a Spec with `chartType: "dual-axes"`):

```json
{
  "categories": ["Jan", "Feb"],
  "series": [
    { "type": "column", "axisYTitle": "Sales", "data": [820, 650] },
    { "type": "line", "axisYTitle": "Profit", "data": [12, 10] }
  ]
}
```

For result rows `[{"region":"East","total":25},{"region":"West","total":20}]`, map `region → category` and `total → value`. This complete `chart.json` includes a reusable ThemeSpec:

```json
{
  "chartType": "column",
  "config": {
    "data": [
      { "category": "East", "value": 25 },
      { "category": "West", "value": 20 }
    ],
    "theme": {
      "id": "regional-sales",
      "label": "Regional sales",
      "baseTheme": "default",
      "tokens": {
        "colorDefault": "#2563eb",
        "category10": ["#2563eb", "#0f766e", "#b45309"],
        "fontFamily": "Arial, sans-serif",
        "fontSize": 12
      }
    },
    "title": "Total by region",
    "axisXTitle": "Region",
    "axisYTitle": "Total"
  }
}
```

## Build a Method Chart

Use the template's primary view for the question it answers, and add a companion view when it supplies evidence for another part of the question. For example, a signed bar shows how much each group changed, and a waterfall shows how those changes add up to the overall movement. Keep the method's essential comparisons and visual cues when adapting the view to the requested format or available evidence.

Run the selected method and keep the result columns that support the requested comparison. Fetch scoped raw points, a companion series, or additional support counts when the method uses them. Compute totals, ranks, thresholds, and denominators at the analysis scope before reducing the rows drawn.

Build fresh `data`, titles, and data-dependent `annotations` from those results. Keep the method's visual roles such as a dashed reference, a shaded qualifying interval, a focal outline, and distinct colors for signed movement or comparison groups. Derive label anchors and axis or grid bounds for the resulting domain. Coordinate-only scatter rows in diagram examples set the bounds. The intervals, points, and text in `annotations` carry the evidence in those diagrams.

Method templates inherit the GPT-Vis default theme. When the user requests a different theme, set `config.theme` and adapt any explicit series, reference, or annotation colors to the same roles in that theme. Keep those color roles consistent across companion charts and check the contrast of labels drawn over marks.

GPT-Vis 1.4.1 assigns ordinal colors in the order groups appear. When colors represent fixed roles, generate `style.palette` from the final rows in that order. This signed-bar example uses colors from the default theme and palette.

```js
const colorByDirection = { '增加': '#5B6CFF', '减少': '#EF6A6A', '持平': '#667085' };
const groups = [...new Set(config.data.map((row) => row.group))];
config.style = { ...config.style, palette: groups.map((group) => colorByDirection[group]) };
```

Render each native `gpt-vis` object as `{ "chartType": config.type, "config": config }` through `ava viz --spec`. An array in an example defines companion panels. Render the objects individually, keep them adjacent in the report, and match scales where the panels are meant to be compared. For reports, bind query results with `chartFields` or `chartConfigField` and build the remaining annotation and presentation options from the same recorded evidence. See [Reports](reports.md#assemble-a-report).

Check the rendered chart at its delivery size. The focal conclusion, its decisive reference or denominator, units, and any unavailable evidence that changes the conclusion should be visible with the chart. Use the accompanying table for full rows and supporting figures.

## Render and Inspect

```sh
ava viz --spec @chart.json --output chart.html
```

`viz` needs no dataset ID. With `--output`, it writes HTML, returns an absolute `output` path and does not overwrite existing files. Without `--output`, it returns the validated `{ chartType, config }`, filling in a missing `config.type`, for direct rendering in a page. The CLI validates the native chart contract; it does not execute browser rendering. Charts load GPT-Vis from the internet. Preview labels, ordering, units, values, and theme when a browser is available; otherwise disclose that no preview was performed. On failure, correct the cause or deliver the table with the error explained.
