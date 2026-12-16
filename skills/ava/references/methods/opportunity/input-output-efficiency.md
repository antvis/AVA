# Input–output efficiency analysis

Compare spending and outcomes under consistent attribution and accounting rules. Distinguish return on ad spend (ROAS) from profit-based return on investment (ROI).

## When to use

Compare efficiency or unit economics across mutually exclusive segments.

## Data requirements

- Use one row per segment in `segment_costs(segment VARCHAR, spend DOUBLE, attributed_revenue DOUBLE, other_cost DOUBLE)`. Use a common currency and attribution window. Known costs must be nonnegative.
- Revenue may be negative after adjustments. Keep unknown costs null and specify what `other_cost` includes.

## Method

Compute ROAS when spend is positive and attributed revenue is known. If other costs are unknown, retain ROAS and leave profit and ROI null. Resolve missing spend or revenue before interpreting the results.

## Limitations

Attribution windows, missing costs, and small denominators can change the ranking. Test whether incremental spending would deliver similar returns.

## SQL template

In DuckDB, cast amounts to a common `DECIMAL(38,18)` scale before addition or subtraction to avoid spurious losses from floating-point error. Compute multiples by dividing integer amounts on the same scale. Rescale and recompute if precision is insufficient or sums overflow.
```sql
WITH inputs AS (
  SELECT {{segment}} AS segment, {{spend}} AS raw_spend, {{attributed_revenue}} AS raw_revenue,
         {{other_cost}} AS raw_other
  FROM {{source_relation}}
), segment_costs AS (
  SELECT *, TRY_CAST(raw_spend::VARCHAR AS DECIMAL(38,18)) AS spend,
         TRY_CAST(raw_revenue::VARCHAR AS DECIMAL(38,18)) AS attributed_revenue,
         TRY_CAST(raw_other::VARCHAR AS DECIMAL(38,18)) AS other_cost
  FROM inputs
), costs AS (
  SELECT segment, spend, attributed_revenue, other_cost, spend + other_cost AS total_cost,
         (spend = raw_spend AND attributed_revenue = raw_revenue AND spend >= 0
          AND (raw_other IS NULL OR (other_cost = raw_other AND other_cost >= 0))
          AND count(*) OVER () = count(DISTINCT segment) OVER ()) IS TRUE AS ok_costs,
         ok_costs AND other_cost IS NOT NULL AS complete_costs
  FROM segment_costs
)
SELECT *, CASE WHEN ok_costs AND spend > 0
               THEN REPLACE(attributed_revenue::VARCHAR, '.', '')::HUGEINT / REPLACE(spend::VARCHAR, '.', '')::HUGEINT END AS roas,
       CASE WHEN complete_costs THEN attributed_revenue - total_cost END AS included_cost_profit,
       CASE WHEN complete_costs AND total_cost > 0
            THEN REPLACE((attributed_revenue - total_cost)::VARCHAR, '.', '')::HUGEINT
                 / REPLACE(total_cost::VARCHAR, '.', '')::HUGEINT END AS included_cost_roi,
       CASE WHEN NOT ok_costs THEN 'invalid_costs'
            WHEN NOT complete_costs THEN 'missing_other_cost'
            WHEN total_cost = 0 THEN 'zero_cost_denominator' ELSE 'defined_under_supplied_cost_scope' END AS status
FROM costs ORDER BY included_cost_profit DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and validation

When ROAS is high but net profit is low, review other costs and potential scale. Holding revenue and other costs fixed, current profit after included costs equals the additional spend possible before breaking even. For a loss, report the shortfall to break-even.

Reconcile amounts to independent totals. Compute portfolio ROAS and ROI from totals. Alongside the ratios, give absolute amounts, scope, attribution window, lag, and costs. Marginal returns require independent evidence.

## Further analysis

Use [benchmark gap analysis](benchmark-gap.md) and [scenario analysis](../scenario/opportunity-impact.md) to assess feasibility and marginal effects.

## Report mapping

Compare ROAS and profit after included costs side by side. For each segment with a negative `included_cost_profit`, report the segment name and the loss in the narrative. Use the same currency unit for revenue, spend, other costs, and profit in the supporting table. Specify the currency and scope of included costs.

```ava-view
{"type":"bar","x":"segment","y":"roas","labels":{"segment":"Segment","roas":"ROAS (×)","included_cost_roi":"ROI on included costs (%)","included_cost_profit":"Profit after included costs","spend":"Ad spend","attributed_revenue":"Attributed revenue","other_cost":"Other costs"},"scale100":["included_cost_roi"],"evidenceColumns":["included_cost_profit","included_cost_roi","spend","attributed_revenue","other_cost"],"caption":"Revenue per unit of ad spend","companions":[{"caption":"Profit after included costs","type":"column","x":"segment","y":"included_cost_profit"}]}
```

## Chart design

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "On-site recommendations", "value": 4.62},
      {"category": "Branded search", "value": 4},
      {"category": "SMS reactivation", "value": 3.5},
      {"category": "Content partnerships", "value": 3},
      {"category": "Short videos", "value": 2.42},
      {"category": "In-feed ads", "value": 2.2},
      {"category": "Affiliate ads", "value": 2.1}
    ],
    "axisYTitle": "Attributed revenue / ad spend (CNY/CNY)",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {"type": "thresholdY", "threshold": 2.95, "label": "Portfolio benchmark 2.95×"},
      {"type": "point", "data": {"category": "On-site recommendations", "value": 4.62}, "label": "4.62×", "pulse": false},
      {"type": "point", "data": {"category": "Branded search", "value": 4}, "label": "4.00×", "pulse": false},
      {"type": "point", "data": {"category": "SMS reactivation", "value": 3.5}, "label": "3.50×", "pulse": false},
      {"type": "point", "data": {"category": "Content partnerships", "value": 3}, "label": "3.00×", "pulse": false},
      {"type": "point", "data": {"category": "Short videos", "value": 2.42}, "label": "2.42×", "pulse": false},
      {"type": "point", "data": {"category": "In-feed ads", "value": 2.2}, "label": "2.20×", "pulse": false},
      {"type": "point", "data": {"category": "Affiliate ads", "value": 2.1}, "label": "2.10×", "pulse": false}
    ]
  },
  {
    "type": "table",
    "title": "Short videos lead in spend and branded search leads in revenue",
    "data": [
      {"Channel": "On-site recommendations", "Spend (10,000 CNY)": 4.2, "Revenue (10,000 CNY)": 19.4},
      {"Channel": "Branded search", "Spend (10,000 CNY)": 5.8, "Revenue (10,000 CNY)": 23.2},
      {"Channel": "SMS reactivation", "Spend (10,000 CNY)": 2.2, "Revenue (10,000 CNY)": 7.7},
      {"Channel": "Content partnerships", "Spend (10,000 CNY)": 3.4, "Revenue (10,000 CNY)": 10.2},
      {"Channel": "Short videos", "Spend (10,000 CNY)": 8.6, "Revenue (10,000 CNY)": 20.8},
      {"Channel": "In-feed ads", "Spend (10,000 CNY)": 7.4, "Revenue (10,000 CNY)": 16.3},
      {"Channel": "Affiliate ads", "Spend (10,000 CNY)": 5, "Revenue (10,000 CNY)": 10.5}
    ]
  }
]
```
Use transparent bars to set the scale and `point` to mark each segment’s `roas`. Set the portfolio `thresholdY` to total revenue divided by total spend. Retain spend, revenue, zero-spend segments, and incomparable cases in the table. Leave undefined ratios unplotted.
