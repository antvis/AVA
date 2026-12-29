# Pareto and long-tail analysis

Rank segments by amount in descending order and compute their cumulative share of the total. For a specified coverage target, identify the minimum number of segments needed to meet it and quantify the combined contribution of the remaining segments.

## Data requirements

- Bind `segment` to mutually exclusive, exhaustive groups. Bind `amount` to a nonnegative, non-null, additive measure in consistent units. Aggregate multiple rows per segment. To include inactive entities, verify the full roster and fill in confirmed zeros.
- Set `head_share` to the requested coverage target as a fraction strictly between 0 and 1, such as 0.8. For a Pareto curve without a cutoff, pass `"head_share":"NULL"`. The query retains cumulative results and leaves the head and tail fields null.
- The template supports eight decimal places for amounts and fourteen for the target share. If precision is insufficient or multiplication overflows, rescale the amounts and recompute. For negative net amounts, use [contribution to change](../contribution/change-contribution.md).

## SQL template

DuckDB. Sort by amount in descending order and break ties by segment key in ascending order. Compare the cumulative amount through the preceding rank with the exact cutoff amount. This includes the first segment that reaches or exceeds the target in the head.

```sql
WITH inputs AS (
  SELECT {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), segment_facts AS (
  SELECT *, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,8)) AS amount
  FROM inputs
), params AS (
  SELECT {{head_share}} AS raw_share, TRY_CAST(raw_share::VARCHAR AS DECIMAL(16,14)) AS head_share
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ranked AS (
  SELECT *, ROW_NUMBER() OVER ranking AS position,
         COUNT(*) OVER () AS segment_count, SUM(amount) OVER () AS total_amount,
         SUM(amount) OVER (ranking ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cumulative_amount
  FROM grouped
  WINDOW ranking AS (ORDER BY amount DESC, segment NULLS LAST)
), thresholds AS (
  SELECT *, TRY(total_amount * head_share) AS cutoff_amount,
         TRY_CAST(cumulative_amount - amount AS DECIMAL(38,22)) AS preceding_amount,
         NULLIF(REPLACE(total_amount::VARCHAR, '.', '')::HUGEINT, 0) AS total_units
  FROM ranked CROSS JOIN params
), labeled AS (
  SELECT *, CASE WHEN head_share IS NOT NULL AND total_amount > 0
                 THEN IF(preceding_amount < cutoff_amount, 'head', 'tail') END AS bucket
  FROM thresholds
)
SELECT ((SELECT count(*) FROM segment_facts WHERE (amount >= 0 AND amount = raw_amount) IS NOT TRUE) = 0
        AND total_amount > 0 AND cumulative_amount BETWEEN 0 AND total_amount
        AND (raw_share IS NULL OR (raw_share = head_share AND head_share > 0 AND head_share < 1
             AND cutoff_amount IS NOT NULL AND preceding_amount IS NOT NULL))) IS TRUE AS ok_positive_total,
       segment, position, segment_count, amount, total_amount, cumulative_amount,
       REPLACE(amount::VARCHAR, '.', '')::HUGEINT / total_units AS amount_share,
       REPLACE(cumulative_amount::VARCHAR, '.', '')::HUGEINT / total_units AS cumulative_share,
       position * 1.0 / segment_count AS cumulative_segment_share, head_share, bucket,
       CASE WHEN bucket IS NOT NULL THEN COUNT(*) OVER by_bucket END AS bucket_segments,
       CASE WHEN bucket IS NOT NULL THEN SUM(amount) OVER by_bucket END AS bucket_amount,
       REPLACE(bucket_amount::VARCHAR, '.', '')::HUGEINT / total_units AS bucket_amount_share
FROM labeled
WINDOW by_bucket AS (PARTITION BY bucket)
ORDER BY position;
```

## Interpretation and validation

Verify that the final cumulative share equals 1. Reconcile totals and denominators before truncating the ranking for display. Use [concentration analysis](concentration.md) to assess dependence on a few entities.

### Contribution of the long tail

The `head` bucket includes all segments through the first rank that meets the target. The `tail` bucket contains the remaining segments and may be empty. Each bucket’s segment count, total amount and share repeat on every member row. Use each summary once per bucket and reconcile both buckets to the overall totals. Report the target, the actual share covered and the first qualifying rank. Always classify segments using unrounded amounts.

Test sensitivity to alternative, defensible cutoffs and to including all segments tied at the boundary in the head. If the conclusion changes, report the range of plausible outcomes. Assess costs and benefits separately using [input-output efficiency](../opportunity/input-output-efficiency.md).

## Report mapping

```ava-view
{"type":"column","x":"segment","y":"amount","labels":{"segment":"Segment","amount":"Amount","cumulative_share":"Cumulative share (%)","cumulative_segment_share":"Cumulative share of segments (%)","amount_share":"Segment share (%)","head_share":"Target coverage (%)","bucket":"Head or tail","bucket_amount":"Bucket total","bucket_segments":"Segments in bucket","bucket_amount_share":"Bucket share (%)","position":"Rank","total_amount":"Overall total","segment_count":"Total segments","cumulative_amount":"Cumulative amount"},"scale100":["cumulative_share","cumulative_segment_share","amount_share","head_share","bucket_amount_share"],"evidenceColumns":["cumulative_share","bucket","bucket_amount_share"],"caption":"Segment totals in descending order","companions":[{"caption":"Cumulative contribution in rank order (%)","type":"line","x":"segment","y":"cumulative_share"}]}
```

## Chart design

```gpt-vis
{
  "type": "column",
  "axisXTitle": "Product rank",
  "axisYTitle": "Share of sales (%)",
  "label": false,
  "data": [
    {"category": "1", "value": 0.2933}, {"category": "2", "value": 0.1383},
    {"category": "3", "value": 0.0897}, {"category": "4", "value": 0.065},
    {"category": "5", "value": 0.0514}, {"category": "6", "value": 0.0426},
    {"category": "7", "value": 0.0354}, {"category": "8", "value": 0.0309},
    {"category": "9", "value": 0.0278}, {"category": "10", "value": 0.0239},
    {"category": "11", "value": 0.022}, {"category": "12", "value": 0.0204},
    {"category": "13", "value": 0.0178}, {"category": "14", "value": 0.0169},
    {"category": "15", "value": 0.0161}, {"category": "16", "value": 0.0155},
    {"category": "17", "value": 0.0136}, {"category": "18", "value": 0.0133},
    {"category": "19", "value": 0.013}, {"category": "20", "value": 0.0113},
    {"category": "21", "value": 0.0113}, {"category": "22", "value": 0.0111},
    {"category": "23", "value": 0.0097}, {"category": "24", "value": 0.0097}
  ],
  "annotations": [
    {"type": "pareto", "threshold": 0.8, "format": ".2~%"}
  ]
}
```

Pass the complete ranked set in `position` order, with unique string categories, no grouping or stacking, and the unrounded `amount_share` in [0, 1] as `value`. The shares must sum to 1; do not multiply by 100 or renormalize the visible subset. Bind `pareto.threshold` to the requested `head_share` (here `0.8`). Verify the first qualifying rank against the SQL `bucket` result: rank 10 covers 79.83% and rank 11 reaches 82.03%.

If there is no requested target, a subset is necessary, or the floating-point crossing differs from the verified cutoff, plot the verified ranks and cumulative shares explicitly. For a nonpositive total, tabulate amounts instead.

### Showing the long-tail boundary

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": 0, "value": 0}, {"time": 20, "value": 54}, {"time": 40, "value": 81},
    {"time": 60, "value": 91}, {"time": 80, "value": 97}, {"time": 100, "value": 100}
  ],
  "axisXTitle": "Cumulative share of segments (%)",
  "axisYTitle": "Cumulative share of sales (%)",
  "annotations": [
    {"type": "rangeX", "range": [40, 100], "highlight": true, "label": "Tail: 19% of sales"},
    {"type": "path", "data": [{"time": 0, "value": 0}, {"time": 100, "value": 100}], "label": "Equal shares", "style": {"lineDash": [4, 3]}},
    {"type": "point", "data": {"time": 40, "value": 81}, "dropTo": ["x", "y"], "label": "Head: 81% of sales"}
  ]
}
```

This separate example has five segments and an 80% target. Map `cumulative_segment_share × 100` to `time` and `cumulative_share × 100` to `value`, starting at (0, 0). Bind the point to the actual last `head` row and project it to both axes with `dropTo`. Use `rangeX` only when the tail exists. Do not bridge omitted ranks or shade a tail without a verified cutoff.
