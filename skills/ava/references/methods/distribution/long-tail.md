# Long-tail analysis

Measure the number and aggregate value of segments beyond a cumulative share threshold.

## When to use

Determine whether individually small segments warrant attention as a group.

## Data requirements

- Use `segment_facts(segment VARCHAR, amount DOUBLE)` with mutually exclusive, exhaustive segments and nonnegative, non-null, additive amounts.
- Set `head_share` strictly between 0 and 1. Include the first segment that reaches the threshold in the head. The remaining segments form the tail. Sort by descending amount and break ties by ascending segment name.

Use fixed-point decimals before grouping. The template supports eight decimal places and fails validation if conversion loses precision. For greater precision, convert the original amounts to integer minor units.

## Method

Compare the cumulative amount before the current segment directly with the total multiplied by the threshold. Rounded display shares can misclassify boundary cases. The threshold supports 14 decimal places. If precision is insufficient or the product overflows, revise the scale and recompute.

## Limitations

The threshold and level of aggregation affect membership. Costs, benefits, and growth potential require separate evidence.

## SQL template

In DuckDB, set `head_share` in `params`.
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
), ordered AS (
  SELECT *, SUM(amount) OVER () AS total_amount,
         COUNT(*) OVER () AS total_segments,
         ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COALESCE(SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0) AS preceding_amount
  FROM grouped
), limits AS (
  SELECT *, TRY(total_amount * head_share) AS cutoff_amount,
         NULLIF((total_amount * 100000000)::HUGEINT, 0) AS total_units
  FROM ordered CROSS JOIN params
), labeled AS (
  SELECT *, CASE WHEN total_amount <= 0 THEN 'undefined_zero_total'
                 WHEN TRY_CAST(preceding_amount AS DECIMAL(38,22)) < cutoff_amount THEN 'head' ELSE 'tail' END AS bucket
  FROM limits
)
SELECT ((SELECT count(*) FILTER (WHERE (amount >= 0 AND amount = raw_amount) IS NOT TRUE) = 0 FROM segment_facts)
             AND total_amount > 0 AND head_share > 0 AND head_share < 1
             AND raw_share = head_share AND cutoff_amount IS NOT NULL
             AND TRY_CAST(preceding_amount AS DECIMAL(38,22)) IS NOT NULL) IS TRUE AS ok_positive_total,
       segment, position, amount, bucket,
       position * 1.0 / total_segments AS cumulative_segment_share,
       ((preceding_amount + amount) * 100000000)::HUGEINT / total_units AS cumulative_amount_share,
       COUNT(*) OVER by_bucket AS bucket_segments,
       SUM(amount) OVER by_bucket AS bucket_amount,
       (SUM(amount) OVER by_bucket * 100000000)::HUGEINT / total_units AS bucket_amount_share
FROM labeled
WINDOW by_bucket AS (PARTITION BY bucket)
ORDER BY position;
```

## Interpretation and validation

Vary the cutoff to check whether a few segments just below it account for most of the tail. Then include all boundary ties in the head. If that changes the assessment of tail size, report a range.

Reconcile the amounts and counts in the head and tail to population totals. Count the repeated bucket share only once per `head` or `tail` bucket. State the share actually attained and how ties were resolved. The tail can be empty. A zero total makes the cutoff undefined.

## Further analysis

Use [Pareto analysis](pareto.md) to locate the tail and [input–output efficiency](../opportunity/input-output-efficiency.md) to assess the cost of serving it.

## Report mapping

```ava-view
{"type":"line","x":"position","y":"cumulative_amount_share","labels":{"position":"Cumulative segment count","cumulative_amount_share":"Cumulative contribution (%)","bucket_amount_share":"Bucket share (%)","cumulative_segment_share":"Cumulative share of segments (%)","segment":"Segment","bucket":"Head or tail"},"scale100":["cumulative_amount_share","bucket_amount_share","cumulative_segment_share"],"evidenceColumns":["segment","bucket","bucket_amount_share"]}
```

## Chart design

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": 0, "value": 0, "group": "Head"},
    {"time": 4.17, "value": 29.33, "group": "Head"},
    {"time": 8.33, "value": 43.16, "group": "Head"},
    {"time": 12.5, "value": 52.13, "group": "Head"},
    {"time": 16.67, "value": 58.63, "group": "Head"},
    {"time": 20.83, "value": 63.77, "group": "Head"},
    {"time": 25, "value": 68.03, "group": "Head"},
    {"time": 29.17, "value": 71.57, "group": "Head"},
    {"time": 33.33, "value": 74.66, "group": "Head"},
    {"time": 37.5, "value": 77.44, "group": "Head"},
    {"time": 41.67, "value": 79.83, "group": "Head"},
    {"time": 45.83, "value": 82.03, "group": "Head"},
    {"time": 45.83, "value": 82.03, "group": "Tail"},
    {"time": 50, "value": 84.07, "group": "Tail"},
    {"time": 54.17, "value": 85.85, "group": "Tail"},
    {"time": 58.33, "value": 87.54, "group": "Tail"},
    {"time": 62.5, "value": 89.15, "group": "Tail"},
    {"time": 66.67, "value": 90.7, "group": "Tail"},
    {"time": 70.83, "value": 92.06, "group": "Tail"},
    {"time": 75, "value": 93.39, "group": "Tail"},
    {"time": 79.17, "value": 94.69, "group": "Tail"},
    {"time": 83.33, "value": 95.82, "group": "Tail"},
    {"time": 87.5, "value": 96.95, "group": "Tail"},
    {"time": 91.67, "value": 98.06, "group": "Tail"},
    {"time": 95.83, "value": 99.03, "group": "Tail"},
    {"time": 100, "value": 100, "group": "Tail"}
  ],
  "axisYTitle": "Cumulative share of sales (%)",
  "annotations": [
    {"type": "rangeX", "range": [45.83, 100], "label": "Tail · 18.0%"},
    {
      "type": "path",
      "data": [{"time": 0, "value": 0}, {"time": 100, "value": 100}],
      "label": "Line of equality",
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
    {"type": "point", "data": {"time": 45.83, "value": 82.03}, "label": "Top 11 products · 82.0%"}
  ],
  "axisXTitle": "Cumulative share of products (%)"
}
```
In `position` order, map the cumulative percentage of entities to `time` and the cumulative percentage of amount to `value`. Color by `bucket` and start at (0, 0). Repeat the last point of the head at the start of the tail to connect the lines, counting it only once in calculations. Use `path` for the line of equality. Place `rangeX`, reference lines, and share annotations at the observed cutoff. When shares are undefined, report counts and amounts.
