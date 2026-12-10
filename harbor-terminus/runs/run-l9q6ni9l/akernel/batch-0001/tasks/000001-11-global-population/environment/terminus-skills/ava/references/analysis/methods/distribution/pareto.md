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
WITH segment_facts AS (
  SELECT {{segment}} AS segment, {{amount}} AS amount
  FROM {{source_relation}}
), grouped AS (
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
  "type": "column",
  "axisXTitle": "商品排名",
  "axisYTitle": "销售额占比（%）",
  "label": false,
  "data": [
    {"category": "1", "value": 29.33, "group": "单品占比"},
    {"category": "1", "value": 29.33, "group": "累计占比"},
    {"category": "2", "value": 13.83, "group": "单品占比"},
    {"category": "2", "value": 43.16, "group": "累计占比"},
    {"category": "3", "value": 8.97, "group": "单品占比"},
    {"category": "3", "value": 52.13, "group": "累计占比"},
    {"category": "4", "value": 6.5, "group": "单品占比"},
    {"category": "4", "value": 58.63, "group": "累计占比"},
    {"category": "5", "value": 5.14, "group": "单品占比"},
    {"category": "5", "value": 63.77, "group": "累计占比"},
    {"category": "6", "value": 4.26, "group": "单品占比"},
    {"category": "6", "value": 68.03, "group": "累计占比"},
    {"category": "7", "value": 3.54, "group": "单品占比"},
    {"category": "7", "value": 71.57, "group": "累计占比"},
    {"category": "8", "value": 3.09, "group": "单品占比"},
    {"category": "8", "value": 74.66, "group": "累计占比"},
    {"category": "9", "value": 2.78, "group": "单品占比"},
    {"category": "9", "value": 77.44, "group": "累计占比"},
    {"category": "10", "value": 2.39, "group": "单品占比"},
    {"category": "10", "value": 79.83, "group": "累计占比"},
    {"category": "11", "value": 2.2, "group": "单品占比"},
    {"category": "11", "value": 82.03, "group": "累计占比"},
    {"category": "12", "value": 2.04, "group": "单品占比"},
    {"category": "12", "value": 84.07, "group": "累计占比"},
    {"category": "13", "value": 1.78, "group": "单品占比"},
    {"category": "13", "value": 85.85, "group": "累计占比"},
    {"category": "14", "value": 1.69, "group": "单品占比"},
    {"category": "14", "value": 87.54, "group": "累计占比"},
    {"category": "15", "value": 1.61, "group": "单品占比"},
    {"category": "15", "value": 89.15, "group": "累计占比"},
    {"category": "16", "value": 1.55, "group": "单品占比"},
    {"category": "16", "value": 90.7, "group": "累计占比"},
    {"category": "17", "value": 1.36, "group": "单品占比"},
    {"category": "17", "value": 92.06, "group": "累计占比"},
    {"category": "18", "value": 1.33, "group": "单品占比"},
    {"category": "18", "value": 93.39, "group": "累计占比"},
    {"category": "19", "value": 1.3, "group": "单品占比"},
    {"category": "19", "value": 94.69, "group": "累计占比"},
    {"category": "20", "value": 1.13, "group": "单品占比"},
    {"category": "20", "value": 95.82, "group": "累计占比"},
    {"category": "21", "value": 1.13, "group": "单品占比"},
    {"category": "21", "value": 96.95, "group": "累计占比"},
    {"category": "22", "value": 1.11, "group": "单品占比"},
    {"category": "22", "value": 98.06, "group": "累计占比"},
    {"category": "23", "value": 0.97, "group": "单品占比"},
    {"category": "23", "value": 99.03, "group": "累计占比"},
    {"category": "24", "value": 0.97, "group": "单品占比"},
    {"category": "24", "value": 100, "group": "累计占比"}
  ],
  "style": {"palette": ["#225ba7", "#b82b70"]},
  "annotations": [
    {"type": "highlight", "data": {"group": "累计占比"}, "style": {"fillOpacity": 0}},
    {
      "type": "highlight",
      "data": [
        {"category": "1", "group": "单品占比"},
        {"category": "2", "group": "单品占比"},
        {"category": "3", "group": "单品占比"},
        {"category": "4", "group": "单品占比"},
        {"category": "5", "group": "单品占比"},
        {"category": "6", "group": "单品占比"},
        {"category": "7", "group": "单品占比"},
        {"category": "8", "group": "单品占比"},
        {"category": "9", "group": "单品占比"},
        {"category": "10", "group": "单品占比"},
        {"category": "11", "group": "单品占比"}
      ]
    },
    {
      "type": "path",
      "data": [
        {"category": "1", "value": 29.33},
        {"category": "2", "value": 43.16},
        {"category": "3", "value": 52.13},
        {"category": "4", "value": 58.63},
        {"category": "5", "value": 63.77},
        {"category": "6", "value": 68.03},
        {"category": "7", "value": 71.57},
        {"category": "8", "value": 74.66},
        {"category": "9", "value": 77.44},
        {"category": "10", "value": 79.83},
        {"category": "11", "value": 82.03},
        {"category": "12", "value": 84.07},
        {"category": "13", "value": 85.85},
        {"category": "14", "value": 87.54},
        {"category": "15", "value": 89.15},
        {"category": "16", "value": 90.7},
        {"category": "17", "value": 92.06},
        {"category": "18", "value": 93.39},
        {"category": "19", "value": 94.69},
        {"category": "20", "value": 95.82},
        {"category": "21", "value": 96.95},
        {"category": "22", "value": 98.06},
        {"category": "23", "value": 99.03},
        {"category": "24", "value": 100}
      ],
      "style": {"stroke": "#b82b70"}
    },
    {"type": "thresholdY", "threshold": 80, "label": "80% 门槛"},
    {
      "type": "path",
      "data": [{"category": "11", "value": 0}, {"category": "11", "value": 82.03}],
      "label": "",
      "style": {"lineDash": [4, 3]}
    },
    {"type": "point", "data": {"category": "11", "value": 82.03}, "label": "前 11 款 · 82.0%"}
  ]
}
```

Sort by `position` and use its string value as `category`. For each rank, bind `amount_share × 100` to the visible column and `cumulative_share × 100` to the cumulative series. Keep the cumulative rows in `data` for the scale, hide their columns with `highlight`, and draw a `path` through those same cumulative values. Highlight the visible columns through the first rank that meets the chosen cumulative cutoff. Bind the cutoff to `thresholdY` and derive the guide and point label from that rank; 80% is only the example cutoff.

Calculate shares on the full ranked population before reducing the display. If the tail is too long, retain the cutoff crossing and summarize omitted ranks explicitly; do not renormalize the visible ranks or connect across omitted ranks as if they were adjacent. Use the evidence table when cumulative shares are undefined.

## Interpretation

Check that the total reconciles before selecting Top N. Shares are undefined when the total is zero. Ties are ordered by segment label. State that convention if the cutoff determines which groups to investigate.

Report the observed statement, such as “the top K observed groups account for X%,” using computed values only. Concentration can indicate exposure or prioritization, but high concentration alone is neither good nor bad. Do not confuse contribution to a total with contribution to a change.

## Limitations

Group grain and coverage determine the curve. A target share requires a positive nonnegative-valued total, and ties at the boundary may need a business rule.

## Follow-up Analysis

- [Concentration](concentration.md) to quantify business dependency.
- [Long-tail Value](long-tail.md) for the combined value outside the head.
- [Change Contribution](../contribution/change-contribution.md) to see which groups account for movement between periods.
