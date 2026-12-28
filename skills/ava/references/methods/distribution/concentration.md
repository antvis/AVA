# Concentration analysis

Measure dependence on a few entities using the top-N share, the Herfindahl–Hirschman Index (HHI), and its reciprocal.

## When to use

Compare snapshots or populations that use consistent definitions.

## Data requirements

- Use `segment_facts(segment VARCHAR, amount DOUBLE)` with mutually exclusive, exhaustive segments, a fixed scope, consistent units, and nonnegative, non-null amounts. Aggregate multiple rows per segment first.
- Require a positive total. Verify coverage of the population. When relevant, join to an authoritative roster to include segments with verified zero activity.

## Method

Rank segments by amount and compute their shares. HHI is the sum of squared shares and ranges from 1 divided by the segment count to 1. Its reciprocal is the effective number of segments, the number of equally sized segments that would yield the same concentration.

## Limitations

Interpret dependence in the context of the business, the level of aggregation, and coverage. The effective number of segments is undefined when the total is zero.

## SQL template

In DuckDB, set `top_n` to the desired positive number of leading segments. Cast decimal representations to `DECIMAL(38,18)` before aggregation. If the cast loses precision or the sum overflows, rescale the units and recompute. Break ties by segment key in ascending order.
```sql
WITH inputs AS (
  SELECT {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), segment_facts AS (
  SELECT *, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount
  FROM inputs
), params AS (
  SELECT {{top_n}} AS top_n
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), shares AS (
  SELECT *, REPLACE(amount::VARCHAR, '.', '')::HUGEINT
           / NULLIF(REPLACE((SUM(amount) OVER ())::VARCHAR, '.', '')::HUGEINT, 0) AS share,
         ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count
  FROM grouped
), metrics AS (
  SELECT s.*, p.top_n, SUM(share * share) OVER () AS hhi,
         MAX(share) OVER () AS top1_share,
         SUM(CASE WHEN position <= p.top_n THEN share END) OVER () AS top_n_share
  FROM shares s CROSS JOIN params p
)
SELECT ((SELECT count(*) FILTER (WHERE (amount = raw_amount AND amount >= 0) IS NOT TRUE) = 0 FROM segment_facts)
             AND sum(amount) OVER () > 0 AND top_n > 0 AND isfinite(top_n) AND top_n = floor(top_n)
             AND abs(sum(share) OVER () - 1) <= 1e-10) IS TRUE AS ok_positive_total,
       *, 1.0 / NULLIF(hhi, 0) AS effective_segments,
       CASE WHEN segment_count > 1 THEN (hhi - 1.0 / segment_count) / (1.0 - 1.0 / segment_count) END
         AS normalized_hhi
FROM metrics ORDER BY position;
```

## Interpretation and validation

If the top-N share and HHI move in opposite directions, examine the composition of the leading segments and changes in membership. Exclude the largest segment and recompute shares using the remaining total to assess its influence. If the remainder is zero, report complete dependence on that segment.

Reconcile the total and sum of shares. Verify that shares use a 0–1 scale and that entity definitions are consistent. Normalized HHI is undefined for a single segment.

## Further analysis

Use [Pareto and long-tail analysis](pareto.md), then test whether the leading segments also account for the change.

## Report mapping

```ava-view
{"type":"line","x":"position","y":"share","labels":{"position":"Rank","share":"Share (%)","top1_share":"Largest segment share (%)","top_n_share":"Top-N share (%)","segment":"Segment","amount":"Segment total"},"scale100":["share","top1_share","top_n_share"],"evidenceColumns":["segment","amount"],"caption":"Share by rank","companions":[{"caption":"Share of total by segment","type":"pie","x":"segment","y":"share","innerRadius":0.6}]}
```

## Chart design

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": 0, "value": 0, "group": "Previous quarter"},
    {"time": 0, "value": 0, "group": "Current quarter"},
    {"time": 1, "value": 17, "group": "Previous quarter"},
    {"time": 1, "value": 27, "group": "Current quarter"},
    {"time": 2, "value": 31, "group": "Previous quarter"},
    {"time": 2, "value": 44, "group": "Current quarter"},
    {"time": 3, "value": 42, "group": "Previous quarter"},
    {"time": 3, "value": 57, "group": "Current quarter"},
    {"time": 4, "value": 52, "group": "Previous quarter"},
    {"time": 4, "value": 66, "group": "Current quarter"},
    {"time": 5, "value": 61, "group": "Previous quarter"},
    {"time": 5, "value": 73, "group": "Current quarter"},
    {"time": 6, "value": 69, "group": "Previous quarter"},
    {"time": 6, "value": 79, "group": "Current quarter"},
    {"time": 7, "value": 76, "group": "Previous quarter"},
    {"time": 7, "value": 83, "group": "Current quarter"},
    {"time": 8, "value": 82, "group": "Previous quarter"},
    {"time": 8, "value": 87, "group": "Current quarter"},
    {"time": 9, "value": 87, "group": "Previous quarter"},
    {"time": 9, "value": 90, "group": "Current quarter"},
    {"time": 10, "value": 91, "group": "Previous quarter"},
    {"time": 10, "value": 93, "group": "Current quarter"},
    {"time": 11, "value": 94, "group": "Previous quarter"},
    {"time": 11, "value": 95, "group": "Current quarter"},
    {"time": 12, "value": 96, "group": "Previous quarter"},
    {"time": 12, "value": 97, "group": "Current quarter"},
    {"time": 13, "value": 98, "group": "Previous quarter"},
    {"time": 13, "value": 98, "group": "Current quarter"},
    {"time": 14, "value": 99, "group": "Previous quarter"},
    {"time": 14, "value": 99, "group": "Current quarter"},
    {"time": 15, "value": 100, "group": "Previous quarter"},
    {"time": 15, "value": 100, "group": "Current quarter"}
  ],
  "axisYTitle": "Cumulative share of sales (%)",
  "annotations": [
    {"type": "event", "data": {"time": 3}, "label": "Top three"}
  ],
  "axisXTitle": "Cumulative customer count"
}
```

Map `position` to numeric `time` and the running sum of `share` in rank order times 100 to `value`. Start at zero segments and zero share. For multiple periods, rank the full population separately in each period, use period-specific denominators, and label each `group` by date. Bind `top_n` to `event.data.time` to mark visible intersections. Verify each against `top_n_share × 100` and keep the percentage unit on the Y axis. If a period has fewer than `top_n` observed segments, stop at its observed count and give its actual share in the table. Omit the event if no series reaches that rank. Show HHI and the effective segment count alongside the chart.
