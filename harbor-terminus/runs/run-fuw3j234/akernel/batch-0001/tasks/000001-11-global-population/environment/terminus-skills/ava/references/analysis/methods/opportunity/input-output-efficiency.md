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
WITH segment_costs AS (
  SELECT {{segment}} AS segment, {{spend}} AS spend, {{attributed_revenue}} AS attributed_revenue,
         {{other_cost}} AS other_cost
  FROM {{source_relation}}
), costs AS (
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
[
  {
    "type": "bar",
    "data": [
      {"category": "站内推荐", "value": 4.62},
      {"category": "品牌搜索", "value": 4},
      {"category": "短信召回", "value": 3.5},
      {"category": "内容合作", "value": 3},
      {"category": "短视频", "value": 2.42},
      {"category": "信息流", "value": 2.2},
      {"category": "联盟广告", "value": 2.1}
    ],
    "axisYTitle": "归因收入 / 投放额（元/元）",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {"type": "thresholdY", "threshold": 2.95, "label": "组合基准 2.95×"},
      {"type": "point", "data": {"category": "站内推荐", "value": 4.62}, "label": "4.62×", "pulse": false},
      {"type": "point", "data": {"category": "品牌搜索", "value": 4}, "label": "4.00×", "pulse": false},
      {"type": "point", "data": {"category": "短信召回", "value": 3.5}, "label": "3.50×", "pulse": false},
      {"type": "point", "data": {"category": "内容合作", "value": 3}, "label": "3.00×", "pulse": false},
      {"type": "point", "data": {"category": "短视频", "value": 2.42}, "label": "2.42×", "pulse": false},
      {"type": "point", "data": {"category": "信息流", "value": 2.2}, "label": "2.20×", "pulse": false},
      {"type": "point", "data": {"category": "联盟广告", "value": 2.1}, "label": "2.10×", "pulse": false}
    ]
  },
  {
    "type": "table",
    "title": "渠道规模",
    "data": [
      {"渠道": "站内推荐", "花费（万元）": 4.2, "收入（万元）": 19.4},
      {"渠道": "品牌搜索", "花费（万元）": 5.8, "收入（万元）": 23.2},
      {"渠道": "短信召回", "花费（万元）": 2.2, "收入（万元）": 7.7},
      {"渠道": "内容合作", "花费（万元）": 3.4, "收入（万元）": 10.2},
      {"渠道": "短视频", "花费（万元）": 8.6, "收入（万元）": 20.8},
      {"渠道": "信息流", "花费（万元）": 7.4, "收入（万元）": 16.3},
      {"渠道": "联盟广告", "花费（万元）": 5, "收入（万元）": 10.5}
    ]
  }
]
```

For supported positive spend, bind the segment and `roas` to a transparent `bar` and draw labeled `point` annotations at the actual ratios. Use `thresholdY` for the combination benchmark: full-scope summed attributed revenue divided by summed comparable spend, not the mean of row ratios. Keep spend and attributed revenue in the companion table. Report unavailable ratios and zero-spend rows there, not as zero-return marks. Keep revenue return distinct from cost-scoped profit and ROI.

## Interpretation

Reconcile spend, revenue, and included costs to independently computed totals. Recompute portfolio ROAS/ROI from summed amounts. Show absolute value alongside ratios to put small spending levels in context. Label the attribution rule, included margin and cost components, currency, and time lag. Estimating incremental returns requires evidence about what changes when spending changes.

## Limitations

Attribution windows, omitted costs, volume, and denominator support shape the observed ratios. Incremental returns and the response to added resources require separate evidence.

## Follow-up Analysis

Assess feasibility, diminishing returns, and incremental evidence before recommending spend reallocation. Model opportunity scenarios with explicit adoption and costs.

- [Benchmark Gap](benchmark-gap.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
