# Decomposing changes in absolute growth

When the total continues to rise but the increase is smaller than before, identify which segments contributed to the slowdown and which offset it.

## When to use

Compare changes in the original units over two consecutive intervals of equal length. For example, use year-end population counts for 2004, 2014 and 2024 to decompose the decline in population growth between the two decades. To compare levels at two points in time, use [contribution to change](change-contribution.md).

## Data requirements

- Require one consistently defined, additive value per segment at each of three endpoints. Use equally spaced integer period indices, such as years or consecutive month numbers. Segments must be mutually exclusive and exhaustive. Reconcile aggregate rows separately.
- For stocks, use snapshots taken at comparable points in time. For flows, aggregate over complete, comparable periods first. Prefer integer minor units for monetary amounts. Investigate missing segments, duplicate snapshots and changes in definitions before proceeding.

## Method

For each segment, subtract the initial value from the midpoint value to obtain the earlier gain. Subtract the midpoint value from the final value to obtain the later gain. The segment’s contribution is the later gain minus the earlier gain, the second difference. Verify that the contributions sum to the difference between the two aggregate gains.

## Limitations

A negative contribution can indicate slower growth even when the segment continues to expand. The absolute gain and the percentage growth rate can move in opposite directions. Rates and counts that duplicate entities across segments are nonadditive.

## SQL template

DuckDB. Set `start_period`, `middle_period` and `end_period` to the three period indices.

```sql
WITH points AS (
  SELECT {{period}} AS p, {{segment}} AS segment, {{amount}} AS raw_value
  FROM {{source_relation}}
), selected AS (
  SELECT *, TRY_CAST(raw_value::VARCHAR AS DECIMAL(38,18)) AS v
  FROM points WHERE p IN ({{start_period}}, {{middle_period}}, {{end_period}})
), endpoints AS (
  SELECT segment,
         MAX(v) FILTER (WHERE p = {{start_period}}) AS first_value,
         MAX(v) FILTER (WHERE p = {{middle_period}}) AS mid_value,
         MAX(v) FILTER (WHERE p = {{end_period}}) AS last_value,
         COUNT(*) = 3 AND COUNT(DISTINCT p) = 3 AND COUNT(*) FILTER (WHERE v = raw_value) = 3
           AND segment IS NOT NULL AND TRIM(segment::VARCHAR) <> '' AS valid
  FROM selected GROUP BY segment
), checked AS (
  SELECT *, BOOL_AND(valid) OVER () AND {{start_period}} < {{middle_period}}
         AND {{middle_period}} - {{start_period}} = {{end_period}} - {{middle_period}} AS complete
  FROM endpoints
), gains AS (
  SELECT *, CASE WHEN complete THEN mid_value - first_value END AS earlier_gain,
            CASE WHEN complete THEN last_value - mid_value END AS later_gain
  FROM checked
), totals AS (
  SELECT *, later_gain - earlier_gain AS contribution,
         SUM(earlier_gain) OVER () AS earlier_total, SUM(later_gain) OVER () AS later_total
  FROM gains
)
SELECT segment, first_value, mid_value, last_value, earlier_gain, later_gain, contribution,
       earlier_total, later_total, later_total - earlier_total AS gain_change,
       (complete AND SUM(contribution) OVER () = later_total - earlier_total) IS TRUE AS ok_balance
FROM totals ORDER BY ABS(contribution) DESC, segment;
```

## Interpretation and validation

Reconcile each endpoint to an independently computed total. Verify the segment roster because the input rows cannot reveal a segment absent at all three endpoints. Stop the decomposition if the result is empty or `ok_balance` fails. When contributions offset one another, report both positive and negative amounts. Avoid using a near-zero net change as the denominator.

## Further analysis

Inspect the period-by-period trajectory. If a temporary shock at the midpoint accounts for most of the difference, repeat the calculation with nearby endpoints before drawing conclusions about persistence.

## Report mapping

```ava-view
{"type":"waterfall","start":"earlier_total","end":"later_total","x":"segment","y":"contribution","caption":"Contributions to the change in absolute growth by segment","labels":{"segment":"Segment","first_value":"Initial value","mid_value":"Midpoint value","last_value":"Final value","earlier_gain":"Earlier gain","later_gain":"Later gain","contribution":"Contribution to the change in growth","earlier_total":"Earlier aggregate gain","later_total":"Later aggregate gain","gain_change":"Change in aggregate growth"},"changes":[["earlier_gain","later_gain"],["earlier_total","later_total"]],"evidenceColumns":["segment","earlier_gain","later_gain","contribution"]}
```

## Chart design

```gpt-vis
{"type":"waterfall","axisYTitle":"Population gain (people)","data":[{"category":"Earlier gain","value":30},{"category":"A","value":-15},{"category":"B","value":5},{"category":"Later gain","isTotal":true}]}
```
