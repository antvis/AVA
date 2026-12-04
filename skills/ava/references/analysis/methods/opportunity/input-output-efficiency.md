# M21 Input/Output Efficiency / 投入产出效率分析

## Overview

Compare output per unit of spend while distinguishing revenue return from profit-based ROI. Use to inspect unit economics under consistent attribution and accounting definitions.

## When to Use

Compare productivity or unit economics across segments using comparable inputs and outputs.

## Data Requirements

- `segment_costs(segment VARCHAR, spend DOUBLE, attributed_revenue DOUBLE, other_cost DOUBLE)`: one aggregated row per disjoint scoped segment, common currency and attribution window, and nonnegative known spend/costs.
- Revenue can be signed if adjustments require it. Keep unknown costs null. Record which remaining cost components `other_cost` covers and use that scope when reporting profit or ROI.

## Analysis Logic

Compute revenue/spend (ROAS) where spend is positive. Separately compute profit and ROI using total included costs. Retain cost-completeness and zero-denominator status.

## SQL Template

DuckDB.

```sql
WITH costs AS (
  SELECT *, spend + other_cost AS total_cost,
         spend IS NOT NULL AND other_cost IS NOT NULL AND attributed_revenue IS NOT NULL
           AND spend >= 0 AND other_cost >= 0 AS complete_costs
  FROM segment_costs
)
SELECT *, CASE WHEN spend > 0 AND attributed_revenue IS NOT NULL THEN attributed_revenue / spend END AS roas,
       CASE WHEN complete_costs THEN attributed_revenue - total_cost END AS included_cost_profit,
       CASE WHEN complete_costs AND total_cost > 0
            THEN (attributed_revenue - total_cost) / total_cost END AS included_cost_roi,
       CASE WHEN NOT COALESCE(complete_costs, FALSE) THEN 'incomplete_or_invalid_costs'
            WHEN total_cost = 0 THEN 'zero_cost_denominator' ELSE 'defined_under_supplied_cost_scope' END AS status
FROM costs ORDER BY included_cost_profit DESC NULLS LAST, segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "投入产出效率分析",
  "subtitle": "站内推荐 4.62× · 同一归因窗口 · 组合基准 3.10×",
  "theme": "midnight",
  "axisXTitle": "投放额（万元）",
  "axisYTitle": "归因收入（万元）",
  "style": {"mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}}},
  "annotations": [
    {
      "type": "path",
      "data": [{"x": 0, "y": 0}, {"x": 9.34925, "y": 29}],
      "label": "组合收入投放比 3.10×",
      "style": {"stroke": "#ffc64f", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {
      "type": "point",
      "data": [{"x": 5.8, "y": 22.9}, {"x": 3.3, "y": 13.4}, {"x": 2.1, "y": 8.4}],
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#57a4ff",
        "stroke": "#0d121b",
        "lineWidth": 1.2,
        "size": 3.4,
        "labelFill": "#57a4ff",
        "labelFontSize": 16
      }
    },
    {
      "type": "point",
      "data": [{"x": 5.3, "y": 15}, {"x": 8.7, "y": 22.3}, {"x": 7.1, "y": 15.6}, {"x": 4.54, "y": 10.3}],
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#ff67c5",
        "stroke": "#0d121b",
        "lineWidth": 1.2,
        "size": 3.4,
        "labelFill": "#ff67c5",
        "labelFontSize": 16
      }
    },
    {"type": "text", "data": {"x": 5.8, "y": 23.81}, "label": "品牌搜索", "style": {"labelFill": "#57a4ff", "labelFontSize": 14}},
    {
      "type": "point",
      "data": {"x": 4.2, "y": 19.4},
      "label": "站内推荐  4.62×",
      "pulse": false,
      "style": {
        "fill": "#57a4ff",
        "stroke": "#0d121b",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFill": "#57a4ff",
        "labelFontSize": 16
      }
    },
    {"type": "text", "data": {"x": 3.3, "y": 14.31}, "label": "内容合作", "style": {"labelFill": "#57a4ff", "labelFontSize": 14}},
    {"type": "text", "data": {"x": 5.3, "y": 15.91}, "label": "线下引流", "style": {"labelFill": "#ff67c5", "labelFontSize": 14}},
    {"type": "text", "data": {"x": 8.7, "y": 23.21}, "label": "短视频", "style": {"labelFill": "#ff67c5", "labelFontSize": 14}},
    {"type": "text", "data": {"x": 2.1, "y": 9.31}, "label": "短信召回", "style": {"labelFill": "#57a4ff", "labelFontSize": 14}},
    {"type": "text", "data": {"x": 7.1, "y": 16.51}, "label": "信息流", "style": {"labelFill": "#ff67c5", "labelFontSize": 14}},
    {"type": "text", "data": {"x": 4.54, "y": 11.21}, "label": "联盟广告", "style": {"labelFill": "#ff67c5", "labelFontSize": 14}}
  ],
  "data": [{"x": 0, "y": 0}, {"x": 10, "y": 29}]
}
```

Position points by `spend` and `attributed_revenue`. Use summed revenue divided by summed spend for the reference ray, with above and below colors based on position relative to it. Label relevant supported ratios and show zero-spend cases separately. Keep absolute profit and the included-cost scope available when the question concerns economics.

## Interpretation

Reconcile spend, revenue, and included costs to independently computed totals. Recompute portfolio ROAS/ROI from summed amounts. Show absolute value alongside ratios to put small spending levels in context. Label the attribution rule, included margin and cost components, currency, and time lag. Estimating incremental returns requires evidence about what changes when spending changes.

## Limitations

Attribution windows, omitted costs, volume, and denominator support shape the observed ratios. Incremental returns and the response to added resources require separate evidence.

## Follow-up Analysis

Assess feasibility, diminishing returns, and incremental evidence before recommending spend reallocation. Model opportunity scenarios with explicit adoption and costs.

- [Benchmark Gap](benchmark-gap.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
