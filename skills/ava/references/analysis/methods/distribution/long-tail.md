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
  "axisXTitle": "累计商品数量占比（%）",
  "axisYTitle": "累计销售额占比（%）",
  "annotations": [
    {"type": "point", "data": {"time": 45.83, "value": 82.03}, "label": "头部 11 款 · 销售额占比 82%", "pulse": false}
  ],
  "data": [
    {"time": 0, "value": 0},
    {"time": 4.17, "value": 29.33},
    {"time": 20.83, "value": 63.77},
    {"time": 45.83, "value": 82.03},
    {"time": 70.83, "value": 92.06},
    {"time": 100, "value": 100}
  ]
}
```

- Use a cumulative contribution curve with `cumulative_segment_share` on x and `cumulative_amount_share` on y, both expressed as percentages. Mark the head/tail boundary with the achieved value share and the number of entities on each side.
- In AVA, use `scatter` with the same x/y mapping or a ranked Pareto `dual-axes` view. Summarize with one table row per bucket or `bar` with `bucket → category`, `bucket_amount → value`.

## Interpretation

Reconcile head plus tail to the observed total and segment count. The bucket totals repeat on member rows, so use them once per bucket. Report the achieved head share, which can exceed the cutoff because a segment is indivisible. State how ties were resolved. The tail can be empty and the partition is undefined when the total is zero.

## Limitations

Changing the head cutoff or entity grain changes tail membership. Service costs, profitability, and potential growth require additional evidence.

## Follow-up Analysis

Compare tail value against the effort or cost of serving it, using confirmed economics rather than assuming that every small segment is an opportunity.

- [Pareto Analysis](pareto.md)
- [Input/Output Efficiency](../opportunity/input-output-efficiency.md)
