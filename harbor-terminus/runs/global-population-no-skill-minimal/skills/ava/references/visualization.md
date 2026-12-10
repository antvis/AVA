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

Use the selected method's primary view for the question it answers. Add a companion panel when it shows different evidence, such as raw levels next to indexed trends or step losses next to a funnel scenario. Keep scales and units aligned wherever the comparison depends on them.

Bind the view to the verified result for that comparison. Keep full-scope totals, thresholds, and denominators when showing selected rows. Build the plotted values, titles, and annotations from the same result. Include the material support or coverage in the chart or adjacent table. For a series with missing dates or values, plot finite observations and split at gaps. If a date would disappear from a categorical axis, use a numeric elapsed-time axis to preserve the interval.

Derive the domain and label positions from the current data, including any reference mark and label columns. Use short category labels and format amounts, rates, and shares for display while keeping the calculation precision in the evidence. Use `threshold` for a numeric cutoff annotation, and `highlight` for rows in a simple bar or column chart. An annotation tied to a data point needs an observed anchor.

Method templates inherit the GPT-Vis default theme. Keep color roles consistent across panels and adapt explicit colors when the user asks for another theme. GPT-Vis 1.4.1 assigns ordinal colors in group order, so generate the palette after sorting and filtering.

```js
const colorByDirection = { '增加': '#5B6CFF', '减少': '#EF6A6A', '持平': '#667085' };
const groups = [...new Set(config.data.map((row) => row.group))];
config.style = { ...config.style, palette: groups.map((group) => colorByDirection[group]) };
```

Render each native object as `{ "chartType": config.type, "config": config }` with `ava viz --spec`. For a report, use `chartFields` or `chartConfigField` to bind the recorded result. Preview at the delivery width and check that the units, comparison, and visible marks agree with the evidence. If a chart cannot show the comparison faithfully, use the verified table and explain the unavailable view.

## Render and Inspect

```sh
ava viz --spec @chart.json --output chart.html
```

`viz` needs no dataset ID. With `--output`, it writes a new HTML file and returns its absolute `output` path. Without `--output`, it returns the validated `{ chartType, config }`, filling in a missing `config.type`.

For a custom HTML page with network access, load the [GPT-Vis 1.4.1 UMD bundle](https://registry.npmmirror.com/@antv/gpt-vis/1.4.1/files/dist/umd/index.min.js). Give the chart container a visible width and height and pass the validated `config` to `new GPTVis.GPTVis({ container }).render(config)`.

Check labels, ordering, units, values, and theme in a browser preview. If a browser preview is unavailable, state that in the handoff. For an offline or script-disabled deliverable, embed a static chart image or include the verified table directly in the HTML.
