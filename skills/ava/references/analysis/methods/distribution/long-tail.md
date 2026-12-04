# M13 Long-tail Value / 长尾价值分析

## Overview

Measure the combined value and population size beyond a defined head of the distribution. Use to assess whether many individually small groups form a material total.

## When to Use

Assess whether many individually small groups represent meaningful combined value.

## Data Requirements

- `segment_facts(segment VARCHAR, amount DOUBLE)`: complete, non-null, nonnegative additive amounts assigned to disjoint observed segments.
- Set `head_share` strictly between zero and one. The head contains the smallest ranked prefix reaching that share, including the crossing segment. The tail is the remainder.

## Analysis Logic

Rank segments, calculate the cumulative value share before each segment, and classify it as head while that share is below the cutoff. Keep cumulative value share and cumulative entity share to locate the boundary on the curve. Summarize the value and number of entities on each side.

## SQL Template

DuckDB. Set the illustrative `head_share` in `params`.

```sql
WITH params AS (
  SELECT 0.80 AS head_share
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ordered AS (
  SELECT *, SUM(amount) OVER () AS total_amount,
         COUNT(*) OVER () AS total_segments,
         ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COALESCE(SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0) AS preceding_amount
  FROM grouped
), labeled AS (
  SELECT *, CASE WHEN total_amount <= 0 THEN 'undefined_zero_total'
                 WHEN preceding_amount / total_amount < p.head_share THEN 'head' ELSE 'tail' END AS bucket
  FROM ordered CROSS JOIN params p
)
SELECT segment, position, amount, bucket,
       position * 1.0 / total_segments AS cumulative_segment_share,
       (preceding_amount + amount) / NULLIF(total_amount, 0) AS cumulative_amount_share,
       COUNT(*) OVER by_bucket AS bucket_segments,
       SUM(amount) OVER by_bucket AS bucket_amount,
       SUM(amount) OVER by_bucket / NULLIF(total_amount, 0) AS bucket_amount_share
FROM labeled
WINDOW by_bucket AS (PARTITION BY bucket)
ORDER BY position;
```

## Visualization

```gpt-vis
{
  "type": "line",
  "title": "长尾价值分析",
  "subtitle": "尾部 13 款仍贡献 18.0% 销售额",
  "axisXTitle": "累计商品数量占比（%）",
  "axisYTitle": "累计销售额占比（%）",
  "theme": "midnight",
  "style": {"palette": ["#57a4ff", "#b39cff"], "mark": {"line": {"lineWidth": 2.5}, "point": {"opacity": 0}}},
  "annotations": [
    {"type": "rangeX", "range": [45.83333, 100], "label": "", "style": {"fill": "#b39cff", "fillOpacity": 0.09, "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"time": 0, "value": 0}, {"time": 100, "value": 100}],
      "label": "等份参考",
      "style": {"stroke": "#637a97", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#637a97", "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"time": 45.83333, "value": 0}, {"time": 45.83333, "value": 82.02722}],
      "label": "",
      "style": {"stroke": "#ffc64f", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"time": 0, "value": 82.02722}, {"time": 45.83333, "value": 82.02722}],
      "label": "",
      "style": {"stroke": "#ffc64f", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {
      "type": "point",
      "data": {"time": 45.83333, "value": 82.02722},
      "label": "头部 11 款 · 82.0%",
      "pulse": false,
      "style": {
        "fill": "#ffc64f",
        "stroke": "#0d121b",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFill": "#ffc64f",
        "labelFontSize": 16
      }
    }
  ],
  "data": [
    {"time": 0, "value": 0, "group": "头部"},
    {"time": 4.16667, "value": 29.32563, "group": "头部"},
    {"time": 8.33333, "value": 43.16354, "group": "头部"},
    {"time": 12.5, "value": 52.13446, "group": "头部"},
    {"time": 16.66667, "value": 58.63065, "group": "头部"},
    {"time": 20.83333, "value": 63.76572, "group": "头部"},
    {"time": 25, "value": 68.03465, "group": "头部"},
    {"time": 29.16667, "value": 71.57146, "group": "头部"},
    {"time": 33.33333, "value": 74.66488, "group": "头部"},
    {"time": 37.5, "value": 77.43865, "group": "头部"},
    {"time": 41.66667, "value": 79.83089, "group": "头部"},
    {"time": 45.83333, "value": 82.02722, "group": "头部"},
    {"time": 45.83333, "value": 82.02722, "group": "尾部"},
    {"time": 50, "value": 84.06888, "group": "尾部"},
    {"time": 54.16667, "value": 85.85275, "group": "尾部"},
    {"time": 58.33333, "value": 87.54382, "group": "尾部"},
    {"time": 62.5, "value": 89.1524, "group": "尾部"},
    {"time": 66.66667, "value": 90.69911, "group": "尾部"},
    {"time": 70.83333, "value": 92.06022, "group": "尾部"},
    {"time": 75, "value": 93.39039, "group": "尾部"},
    {"time": 79.16667, "value": 94.68963, "group": "尾部"},
    {"time": 83.33333, "value": 95.82388, "group": "尾部"},
    {"time": 87.5, "value": 96.94782, "group": "尾部"},
    {"time": 91.66667, "value": 98.06146, "group": "尾部"},
    {"time": 95.83333, "value": 99.03073, "group": "尾部"},
    {"time": 100, "value": 100, "group": "尾部"}
  ]
}
```

Plot `cumulative_segment_share` against `cumulative_amount_share`. Mark the last head row with its attained share and shade the tail from that boundary. Keep its count and contribution in view, using the bucket summary once. The equality diagonal is a reference; an empty tail needs only the head result.

## Interpretation

Reconcile head plus tail to the observed total and segment count. The bucket totals repeat on member rows, so use them once per bucket. Report the achieved head share, which can exceed the cutoff because a segment is indivisible. State how ties were resolved. The tail can be empty and the partition is undefined when the total is zero.

## Limitations

Changing the head cutoff or entity grain changes tail membership. Service costs, profitability, and potential growth require additional evidence.

## Follow-up Analysis

Compare tail value against the effort or cost of serving it, using confirmed economics rather than assuming that every small segment is an opportunity.

- [Pareto Analysis](pareto.md)
- [Input/Output Efficiency](../opportunity/input-output-efficiency.md)
