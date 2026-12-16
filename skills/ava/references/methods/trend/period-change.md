# Period-over-period changes and growth rates

Compare each period with the one immediately preceding it. Rank growth rates and changes in the original units separately to determine whether they peak in the same period. Retain all ties.

## When to use

Use this method for one or more series with a common frequency. For two prespecified windows, use [material change analysis](significant-change.md). For volatility, drawdown and recovery over an entire time series, see [trajectory analysis for positive series](trajectories.md).

## Data requirements

Aggregate to one row per entity and period. Bind `series` to a stable entity identifier. For a single series, a SQL constant such as `'Overall'` is sufficient. Use a consecutive integer calendar index for `period`, such as a year, a month offset from a fixed origin or a verified trading-day index. Row numbers would conceal gaps in the calendar. Use finite values in common units for `value` and leave unknowns null.

Both `start_period` and `end_period` are inclusive. To calculate growth for the first reporting period, extend the input range back one period. Verify the range and entity count before running the query. The output has one row per period for every entity observed at least once in the range. An independent roster is needed to identify entities absent throughout.

The following parameters assume annual aggregates. Substitute the table and column names from the actual schema.

```json
{"source_relation":"data","series":"area","period":"year_index","value":"amount","start_period":2021,"end_period":2025}
```

## SQL template

```sql
WITH observations AS (
  SELECT {{series}} AS entity, {{period}} AS period_index, {{value}} AS observed
  FROM {{source_relation}}
), params AS (
  SELECT {{start_period}} AS first_index, {{end_period}} AS last_index
), cells AS (
  SELECT entity, period_index, MAX(observed) AS level_value, COUNT(*) AS records
  FROM observations CROSS JOIN params
  WHERE period_index BETWEEN first_index AND last_index
  GROUP BY entity, period_index
), calendar AS (
  SELECT tick AS period_index
  FROM params, generate_series(first_index::BIGINT, last_index::BIGINT) AS dates(tick)
), aligned AS (
  SELECT e.entity, c.period_index, m.level_value, COALESCE(m.records, 0) AS records
  FROM (SELECT DISTINCT entity FROM cells) e CROSS JOIN calendar c
  LEFT JOIN cells m ON m.entity = e.entity AND m.period_index = c.period_index
), compared AS (
  SELECT *, LAG(level_value) OVER (PARTITION BY entity ORDER BY period_index) AS previous_value
  FROM aligned
)
SELECT (first_index < last_index AND first_index = trunc(first_index) AND last_index = trunc(last_index)
        AND NOT EXISTS (SELECT 1 FROM observations WHERE period_index IS NULL OR NOT isfinite(period_index)
                        OR period_index <> trunc(period_index))) IS TRUE AS ok_calendar,
       (entity IS NOT NULL AND records <= 1 AND (level_value IS NULL OR isfinite(level_value))) IS TRUE AS ok_cell,
       entity, period_index::VARCHAR AS period, records, previous_value, level_value,
       level_value - previous_value AS increment,
       CASE WHEN previous_value > 0 THEN (level_value - previous_value) / previous_value * 100 END AS growth_pct
FROM compared CROSS JOIN params
ORDER BY period_index, entity
```

## Interpretation and validation

Complete the calendar before taking the lag within each series. A `records` count of zero indicates a missing row. A count of one with a null value indicates a recorded observation of unknown magnitude. In either case, both comparisons involving that period have undefined changes and growth rates. For a zero or negative baseline, report the change in original units.

For a complete series, verify that the sum of the increments equals the final value minus the initial value. With gaps, reconcile each uninterrupted run of comparable observations separately. Report the number of valid period pairs when identifying extremes.

## Report mapping

```ava-view
{"type":"line","x":"period","y":"level_value","group":"entity","labels":{"entity":"Entity","period":"Period index","records":"Record count","level_value":"Current value","previous_value":"Previous value","increment":"Change in original units","growth_pct":"Growth rate (%)"},"changes":[["previous_value","level_value"]],"evidenceColumns":["records","previous_value","increment","growth_pct"]}
```

## Chart design

```gpt-vis
{"type":"line","data":[{"time":"2023","value":100,"group":"A"},{"time":"2024","value":120,"group":"A"},{"time":"2025","value":130,"group":"A"}]}
```
