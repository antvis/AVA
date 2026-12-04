# M11 Pareto Analysis / 帕累托分析

## Overview

Measure how much of a nonnegative additive total is concentrated in a small number of segments. Use the observed distribution to prioritize inspection or assess dependency.

## When to Use

Find how many observed entities or groups account for a stated share of an additive total.

## Data Requirements

- `segment_facts(segment VARCHAR, amount DOUBLE)`: non-null, nonnegative additive values for a confirmed scope, assigned to mutually exclusive, exhaustive groups.
- Keep zero-value segments when they belong to the population. Null segment labels remain a group. If amounts include negative net values, use signed change contributions instead of concentration shares.
- The template ranks observed segments. Include an authoritative segment universe when groups with no fact rows count toward the population.

## Analysis Logic

Rank grouped nonnegative amounts and accumulate value and segment shares in deterministic order. Read the observed concentration from this curve instead of imposing an 80/20 relationship.

## SQL Template

DuckDB.

```sql
WITH grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ranked AS (
  SELECT *, ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count, SUM(amount) OVER () AS total_amount,
         SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS cumulative_amount
  FROM grouped
)
SELECT *, amount / NULLIF(total_amount, 0) AS amount_share,
       cumulative_amount / NULLIF(total_amount, 0) AS cumulative_share,
       position * 1.0 / segment_count AS cumulative_segment_share
FROM ranked
ORDER BY position;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "帕累托分析",
  "axisXTitle": "商品排名",
  "axisYTitle": "销售额占比（%）",
  "style": {"mark": {"point": {"opacity": 0}}},
  "annotations": [
    {"type": "range", "data": {"x": [0.68, 1.32], "y": [0, 29.33]}, "style": {"fill": "#2563eb", "fillOpacity": 0.8, "lineWidth": 0}},
    {"type": "range", "data": {"x": [1.68, 2.32], "y": [0, 13.84]}, "style": {"fill": "#2563eb", "fillOpacity": 0.8, "lineWidth": 0}},
    {"type": "range", "data": {"x": [9.68, 10.32], "y": [0, 2.39]}, "style": {"fill": "#2563eb", "fillOpacity": 0.8, "lineWidth": 0}},
    {"type": "range", "data": {"x": [10.68, 11.32], "y": [0, 2.2]}, "style": {"fill": "#2563eb", "fillOpacity": 0.8, "lineWidth": 0}},
    {"type": "range", "data": {"x": [23.68, 24.32], "y": [0, 0.97]}, "style": {"fill": "#2563eb", "fillOpacity": 0.8, "lineWidth": 0}},
    {
      "type": "path",
      "data": [
        {"x": 1, "y": 29.33},
        {"x": 2, "y": 43.16},
        {"x": 10, "y": 79.83},
        {"x": 11, "y": 82.03},
        {"x": 24, "y": 100}
      ],
      "label": "累计占比"
    },
    {"type": "thresholdY", "threshold": 80, "label": "80% 门槛"}
  ],
  "data": [{"x": 0, "y": 0}, {"x": 25, "y": 100}]
}
```

The example shows selected ranks, including the first to reach 80% at rank 11. Compute cumulative shares across all ranks before choosing which points to display.

- Sort categories by descending amount. For a shared percentage axis, show `amount_share` in columns and `cumulative_share` as a line. When showing absolute amounts, use `dual-axes` and label both units. Mark the first rank reaching the selected cumulative share.
- Use ranked `bar` plus a cumulative-share table for a simpler view. When showing Top N, combine omitted amounts into “Other” and keep the full scoped total as the share denominator.

## Interpretation

Check that the total reconciles before selecting Top N. Shares are undefined when the total is zero. Ties are ordered by segment label. State that convention if the cutoff determines which groups to investigate.

Report the observed statement, such as “the top K observed groups account for X%,” using computed values only. Concentration can indicate exposure or prioritization, but high concentration alone is neither good nor bad. Do not confuse contribution to a total with contribution to a change.

## Limitations

Group grain and coverage determine the curve. A target share requires a positive nonnegative-valued total, and ties at the boundary may need a business rule.

## Follow-up Analysis

- [Concentration](concentration.md) to quantify business dependency.
- [Long-tail Value](long-tail.md) for the combined value outside the head.
- [Change Contribution](../contribution/change-contribution.md) to see which groups account for movement between periods.
