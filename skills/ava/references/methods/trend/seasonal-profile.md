# Seasonal profiles

Compare observations at the same position in a known cycle and assess whether peaks and troughs recur across cycles. Align months within years, weekdays within weeks or hours within days. To assess how unusual a specific deviation is, use a [dynamic baseline](../anomaly/dynamic-baseline.md).

## Data requirements

Use at most one row per combination of `series`, `cycle` and `slot`. Assign an entity identifier to `series` and a distinct identifier to each occurrence of the cycle. Set `slots` to the known cycle length, an integer of at least two. Set `slot` to the integer position within that cycle, from 1 through `slots`. Aggregate `value` consistently across cycles and leave missing measurements null.

Verify the calendar, time zone, exposure duration at each position and data coverage. If an entire cycle is missing, use the expected calendar to insert rows with null measurements for that cycle before analysis.

## SQL template

For each cycle, check that all positions have valid observations. The DuckDB template weights complete cycles equally. It calculates the deviation at each position by subtracting the cycle mean from the observed value. Incomplete cycles contribute only to coverage counts.

```sql
WITH cells AS (
  SELECT {{series}} AS entity, {{cycle}} AS cycle_id, {{slot}} AS phase, {{value}} AS level_value
  FROM {{source_relation}}
), params AS (
  SELECT {{slots}} AS span
), cycles AS (
  SELECT entity, cycle_id, count(*) = count(DISTINCT phase) AND entity IS NOT NULL
         AND cycle_id IS NOT NULL AND bool_and(phase BETWEEN 1 AND span AND phase = trunc(phase)
             AND (level_value IS NULL OR isfinite(level_value))) AS valid_cycle,
         count(level_value) = span AS complete, avg(level_value) AS cycle_mean
  FROM cells CROSS JOIN params GROUP BY entity, cycle_id, span
), coverage AS (
  SELECT entity, bool_and(valid_cycle) AS valid_input,
         count(*) AS observed_cycles, countif(complete) AS complete_cycles
  FROM cycles GROUP BY entity
), profile AS (
  SELECT entity, phase, avg(level_value) AS mean_value, median(level_value) AS median_value,
         avg(level_value - cycle_mean) AS mean_deviation, countif(level_value > cycle_mean) AS above_mean
  FROM cells JOIN cycles USING (entity, cycle_id)
  WHERE complete GROUP BY entity, phase
)
SELECT (valid_input AND span >= 2 AND span = trunc(span)) IS TRUE AS ok_calendar,
       c.entity, s.phase, observed_cycles, complete_cycles,
       mean_value, median_value, mean_deviation, above_mean
FROM coverage c CROSS JOIN params CROSS JOIN generate_series(1, span::BIGINT) AS s(phase)
LEFT JOIN profile p ON p.entity = c.entity AND p.phase = s.phase
ORDER BY c.entity, s.phase;
```

## Interpretation and validation

- Report the number of complete cycles and the number observed. With no complete cycles, all estimates by position are null. One complete cycle supports a description of that cycle alone. Systematic gaps at particular times can make complete cycles unrepresentative.
- For each position, inspect the mean, the median and the number of cycles in which the value exceeded the cycle mean. For each entity, the mean deviations across all positions should sum to approximately zero. Recompute the profile separately for earlier and later cycles to check whether peak positions and the direction of deviations persist.
- A trend within each cycle, holidays or changes in composition can also produce differences. Detrend or stratify where appropriate. The profile describes a prespecified cycle. Use separate analyses to detect unknown frequencies, establish statistical significance or forecast future values.

## Report mapping

```ava-view
{"type":"table","columns":["entity","phase","observed_cycles","complete_cycles","mean_value","median_value","mean_deviation","above_mean"],"labels":{"entity":"Entity","phase":"Position in cycle","observed_cycles":"Observed cycles","complete_cycles":"Complete cycles","mean_value":"Mean at position","median_value":"Median at position","mean_deviation":"Mean deviation from cycle mean","above_mean":"Cycles with an above-average value"}}
```

## Chart design

Plot means in order of position within the cycle. Preserve positions with no observations and include coverage counts in the supporting table.

```gpt-vis
{"type":"line","data":[{"time":"1","value":10},{"time":"2","value":14},{"time":"3","value":12}]}
```
