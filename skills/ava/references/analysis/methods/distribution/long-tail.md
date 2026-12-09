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
WITH segment_facts AS (
  SELECT {{segment}} AS segment, {{amount}} AS amount
  FROM {{source_relation}}
), params AS (
  SELECT {{head_share}} AS head_share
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
  "data": [
    {"time": 0, "value": 0, "group": "头部"},
    {"time": 4.17, "value": 29.33, "group": "头部"},
    {"time": 8.33, "value": 43.16, "group": "头部"},
    {"time": 12.5, "value": 52.13, "group": "头部"},
    {"time": 16.67, "value": 58.63, "group": "头部"},
    {"time": 20.83, "value": 63.77, "group": "头部"},
    {"time": 25, "value": 68.03, "group": "头部"},
    {"time": 29.17, "value": 71.57, "group": "头部"},
    {"time": 33.33, "value": 74.66, "group": "头部"},
    {"time": 37.5, "value": 77.44, "group": "头部"},
    {"time": 41.67, "value": 79.83, "group": "头部"},
    {"time": 45.83, "value": 82.03, "group": "头部"},
    {"time": 45.83, "value": 82.03, "group": "尾部"},
    {"time": 50, "value": 84.07, "group": "尾部"},
    {"time": 54.17, "value": 85.85, "group": "尾部"},
    {"time": 58.33, "value": 87.54, "group": "尾部"},
    {"time": 62.5, "value": 89.15, "group": "尾部"},
    {"time": 66.67, "value": 90.7, "group": "尾部"},
    {"time": 70.83, "value": 92.06, "group": "尾部"},
    {"time": 75, "value": 93.39, "group": "尾部"},
    {"time": 79.17, "value": 94.69, "group": "尾部"},
    {"time": 83.33, "value": 95.82, "group": "尾部"},
    {"time": 87.5, "value": 96.95, "group": "尾部"},
    {"time": 91.67, "value": 98.06, "group": "尾部"},
    {"time": 95.83, "value": 99.03, "group": "尾部"},
    {"time": 100, "value": 100, "group": "尾部"}
  ],
  "axisYTitle": "累计销售额占比（%）",
  "annotations": [
    {"type": "rangeX", "range": [45.83, 100], "label": "尾部 · 18.0%"},
    {
      "type": "path",
      "data": [{"time": 0, "value": 0}, {"time": 100, "value": 100}],
      "label": "等份参考",
      "style": {"lineDash": [4, 3]}
    },
    {
      "type": "path",
      "data": [{"time": 0, "value": 82.03}, {"time": 45.83, "value": 82.03}],
      "label": "",
      "style": {"lineDash": [4, 3]}
    },
    {
      "type": "path",
      "data": [{"time": 45.83, "value": 0}, {"time": 45.83, "value": 82.03}],
      "label": "",
      "style": {"lineDash": [4, 3]}
    },
    {"type": "point", "data": {"time": 45.83, "value": 82.03}, "label": "头部 11 款 · 82.0%"}
  ],
  "axisXTitle": "累计商品数量占比（%）"
}
```

In `position` order, bind `cumulative_segment_share × 100` to `time` and `cumulative_amount_share × 100` to `value`. Use `bucket` for head and tail colors. Start at (0, 0) and repeat the last head point as the first tail point only to join the two visible parts of the same cumulative curve. Do not duplicate it in the evidence or totals.

Draw the equal-share diagonal with `path`, and derive the shaded `rangeX`, point and guides from the observed head boundary. Label the actual head rank and share and the remaining tail share; do not hard-code the example cutoff. If shares are undefined, show only supported counts and amounts.

## Interpretation

Reconcile head plus tail to the observed total and segment count. The bucket totals repeat on member rows, so use them once per bucket. Report the achieved head share, which can exceed the cutoff because a segment is indivisible. State how ties were resolved. The tail can be empty and the partition is undefined when the total is zero.

## Limitations

Changing the head cutoff or entity grain changes tail membership. Service costs, profitability, and potential growth require additional evidence.

## Follow-up Analysis

Compare tail value against the effort or cost of serving it, using confirmed economics rather than assuming that every small segment is an opportunity.

- [Pareto Analysis](pareto.md)
- [Input/Output Efficiency](../opportunity/input-output-efficiency.md)
