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
    {"category": "1", "value": 29.33, "group": "Product share"},
    {"category": "1", "value": 29.33, "group": "Cumulative share"},
    {"category": "2", "value": 13.83, "group": "Product share"},
    {"category": "2", "value": 43.16, "group": "Cumulative share"},
    {"category": "3", "value": 8.97, "group": "Product share"},
    {"category": "3", "value": 52.13, "group": "Cumulative share"},
    {"category": "4", "value": 6.5, "group": "Product share"},
    {"category": "4", "value": 58.63, "group": "Cumulative share"},
    {"category": "5", "value": 5.14, "group": "Product share"},
    {"category": "5", "value": 63.77, "group": "Cumulative share"},
    {"category": "6", "value": 4.26, "group": "Product share"},
    {"category": "6", "value": 68.03, "group": "Cumulative share"},
    {"category": "7", "value": 3.54, "group": "Product share"},
    {"category": "7", "value": 71.57, "group": "Cumulative share"},
    {"category": "8", "value": 3.09, "group": "Product share"},
    {"category": "8", "value": 74.66, "group": "Cumulative share"},
    {"category": "9", "value": 2.78, "group": "Product share"},
    {"category": "9", "value": 77.44, "group": "Cumulative share"},
    {"category": "10", "value": 2.39, "group": "Product share"},
    {"category": "10", "value": 79.83, "group": "Cumulative share"},
    {"category": "11", "value": 2.2, "group": "Product share"},
    {"category": "11", "value": 82.03, "group": "Cumulative share"},
    {"category": "12", "value": 2.04, "group": "Product share"},
    {"category": "12", "value": 84.07, "group": "Cumulative share"},
    {"category": "13", "value": 1.78, "group": "Product share"},
    {"category": "13", "value": 85.85, "group": "Cumulative share"},
    {"category": "14", "value": 1.69, "group": "Product share"},
    {"category": "14", "value": 87.54, "group": "Cumulative share"},
    {"category": "15", "value": 1.61, "group": "Product share"},
    {"category": "15", "value": 89.15, "group": "Cumulative share"},
    {"category": "16", "value": 1.55, "group": "Product share"},
    {"category": "16", "value": 90.7, "group": "Cumulative share"},
    {"category": "17", "value": 1.36, "group": "Product share"},
    {"category": "17", "value": 92.06, "group": "Cumulative share"},
    {"category": "18", "value": 1.33, "group": "Product share"},
    {"category": "18", "value": 93.39, "group": "Cumulative share"},
    {"category": "19", "value": 1.3, "group": "Product share"},
    {"category": "19", "value": 94.69, "group": "Cumulative share"},
    {"category": "20", "value": 1.13, "group": "Product share"},
    {"category": "20", "value": 95.82, "group": "Cumulative share"},
    {"category": "21", "value": 1.13, "group": "Product share"},
    {"category": "21", "value": 96.95, "group": "Cumulative share"},
    {"category": "22", "value": 1.11, "group": "Product share"},
    {"category": "22", "value": 98.06, "group": "Cumulative share"},
    {"category": "23", "value": 0.97, "group": "Product share"},
    {"category": "23", "value": 99.03, "group": "Cumulative share"},
    {"category": "24", "value": 0.97, "group": "Product share"},
    {"category": "24", "value": 100, "group": "Cumulative share"}
  ],
  "style": {"palette": ["#225ba7", "#b82b70"]},
  "annotations": [
    {"type": "highlight", "data": {"group": "Cumulative share"}, "style": {"fillOpacity": 0}},
    {
      "type": "highlight",
      "data": [
        {"category": "1", "group": "Product share"},
        {"category": "2", "group": "Product share"},
        {"category": "3", "group": "Product share"},
        {"category": "4", "group": "Product share"},
        {"category": "5", "group": "Product share"},
        {"category": "6", "group": "Product share"},
        {"category": "7", "group": "Product share"},
        {"category": "8", "group": "Product share"},
        {"category": "9", "group": "Product share"},
        {"category": "10", "group": "Product share"},
        {"category": "11", "group": "Product share"}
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
    {"type": "thresholdY", "threshold": 80, "label": "80% threshold"},
    {
      "type": "path",
      "data": [{"category": "11", "value": 0}, {"category": "11", "value": 82.03}],
      "label": "",
      "style": {"lineDash": [4, 3]}
    },
    {"type": "point", "data": {"category": "11", "value": 82.03}, "label": "Top 11 products · 82.0%"}
  ]
}
```
Use `position` as the category and `amount_share × 100` as the column height. Keep cumulative percentages on the same scale, hide their columns with `highlight` and draw the cumulative curve with `path`. Only when a target is specified, mark it with `thresholdY` and use the first qualifying rank and its cumulative share to highlight and annotate the crossing. When displaying a subset, retain the full denominator, the crossing point and gaps in the ranking. Explain omissions. When shares are undefined, tabulate amounts.
