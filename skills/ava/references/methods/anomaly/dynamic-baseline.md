# Anomaly detection with a dynamic baseline

Estimate a rolling reference interval from comparable historical days. Report standardized deviations, absolute differences and baseline reliability separately.

## When to use

Use for daily series with weekly seasonality and adequate history. Match holidays, campaigns and operating regimes to comparable reference periods.

## Data requirements

- `daily_metric(day DATE, value DOUBLE)` contains at most one finite observation per business date, in consistent units. Include the required historical weeks. Represent unknowns as null values or missing rows.
- Verify the cutoff date, metric definitions, coverage and rate denominators. Require at least two weeks of history. Set a positive screening threshold in standard deviations and a separate materiality threshold in business units.

## Method

Build a complete calendar of target dates. For each date, use a complete sample of prior observations from the same weekday to compute the mean and sample standard deviation. The descriptive range is the mean ± the threshold times the standard deviation. Compute a z-score only for positive variance. Flag departures from a constant baseline separately. Leave results unknown for missing observations or insufficient history.

## Limitations

These bounds support descriptive screening. Estimating false positive rates requires a model and independent validation. A rolling baseline can absorb a sustained level shift.

## SQL template

DuckDB. Set a half-open reporting window with an inclusive start and exclusive end, plus `history_weeks` and `screening_threshold`.
```sql
WITH inputs AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value
  FROM {{source_relation}}
), daily_metric AS (
  SELECT day, CASE WHEN isfinite(value) THEN value END AS value
  FROM inputs
), params AS (
  SELECT CAST({{display_start}} AS DATE) AS display_start, CAST({{display_end}} AS DATE) AS display_end,
         {{history_weeks}} AS raw_weeks, TRY_CAST(raw_weeks AS INTEGER) AS history_weeks,
         {{screening_threshold}} AS screening_threshold
), calendar AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(display_start, display_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), historical AS (
  SELECT c.day, t.value, COUNT(h.value) AS baseline_n,
         CASE WHEN MIN(h.value) = MAX(h.value) THEN MIN(h.value)
              ELSE AVG(h.value) END AS history_mean,
         STDDEV_SAMP(h.value) AS history_sd
  FROM calendar c CROSS JOIN params p
  LEFT JOIN daily_metric t ON t.day = c.day
  LEFT JOIN daily_metric h
    ON h.day >= c.day - (7 * p.history_weeks) * INTERVAL '1 day' AND h.day < c.day
   AND DATE_DIFF('day', h.day, c.day) % 7 = 0
  GROUP BY c.day, t.value
), baselines AS (
  SELECT day, value, baseline_n,
         CASE WHEN baseline_n = p.history_weeks THEN history_mean END AS baseline,
         CASE WHEN baseline_n = p.history_weeks THEN history_sd END AS baseline_sd
  FROM historical CROSS JOIN params p
), scored AS (
  SELECT *, value - baseline AS absolute_gap,
         (value - baseline) / NULLIF(baseline_sd, 0) AS screening_score
  FROM baselines
)
SELECT (SELECT count(*) = count(DISTINCT day)
                AND count(*) FILTER (WHERE NOT isfinite(value)) = 0 FROM inputs) AS ok_daily_grain,
       (p.history_weeks >= 2 AND p.history_weeks = p.raw_weeks
             AND p.screening_threshold > 0 AND isfinite(p.screening_threshold)) IS TRUE AS ok_reference,
       s.*,
       baseline - p.screening_threshold * baseline_sd AS lower_bound,
       baseline + p.screening_threshold * baseline_sd AS upper_bound,
       CASE WHEN value IS NULL OR baseline_n <> p.history_weeks THEN NULL
            WHEN baseline_sd = 0 THEN absolute_gap <> 0
            ELSE ABS(screening_score) >= p.screening_threshold END AS screening_flag,
       CASE WHEN value IS NULL THEN 'missing_observation'
            WHEN baseline_n <> p.history_weeks THEN 'insufficient_history'
            WHEN baseline_sd = 0 AND absolute_gap = 0 THEN 'constant_baseline_unchanged'
            WHEN baseline_sd = 0 THEN 'constant_baseline_departure'
            WHEN ABS(screening_score) >= p.screening_threshold THEN 'screening_flag'
            ELSE 'within_screening_threshold' END AS screening_status
FROM scored s CROSS JOIN params p
ORDER BY day;
```

## Interpretation and validation

Check historical sample size first. For observations outside the bounds, review adjacent days and the level in the comparable period. Beside the trend chart, list `screening_status` and `baseline_n` by date to distinguish missing observations, insufficient history and observed deviations.

Verify that every expected date appears and every baseline uses only earlier observations. Compare the z-score with the gap in the original units. For constant history, use the constant as the baseline and report the gap. The z-score is undefined. Investigate calendar effects, denominators, campaigns, definitions and changes in data collection.

## Further analysis

For material deviations, pass `day`, `value`, `baseline` and `screening_flag` to [persistent anomaly analysis](persistent-anomaly.md), including unflagged and missing days. Filtering to flagged days inflates run lengths. If the deviation persists across lookback windows, [localize it by dimension](multidimensional-anomaly.md).

## Report mapping

```ava-view
{"type":"line","x":"day","y":"value","labels":{"day":"Date","value":"Observed value","baseline":"Historical baseline","upper_bound":"Upper bound","lower_bound":"Lower bound","screening_status":"Screening status","baseline_n":"Historical sample size","screening_flag":"Flagged"},"evidenceColumns":["baseline_n","screening_flag","screening_status"],"series":["value","baseline","upper_bound","lower_bound"],"changes":[["baseline","value"]]}
```

## Chart design

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "08/03", "value": 927, "group": "Historical Mondays"},
    {"time": "08/10", "value": 1016, "group": "Historical Mondays"},
    {"time": "08/17", "value": 973, "group": "Historical Mondays"},
    {"time": "08/24", "value": 955, "group": "Historical Mondays"},
    {"time": "08/31", "value": 1003, "group": "Historical Mondays"},
    {"time": "09/07", "value": 932, "group": "Historical Mondays"},
    {"time": "09/14", "value": 988, "group": "Historical Mondays"},
    {"time": "09/21", "value": 982, "group": "Historical Mondays"},
    {"time": "09/28", "value": 811, "group": "Target Monday"}
  ],
  "axisYTitle": "Monday order volume (orders)",
  "annotations": [
    {"type": "rangeOutside", "range": [876, 1068], "data": {"group": "Target Monday"}, "label": "811 orders on the target Monday"},
    {"type": "thresholdY", "threshold": 972, "label": "Historical mean of 972"},
    {"type": "thresholdX", "threshold": "09/28", "label": ""}
  ],
  "title": "Orders on September 28 fell 65 below the historical lower bound for Mondays"
}
```

Map `day` to `time` in order and keep observed `value` in its original units. Retrieve the historical weekday matches from the same input, excluding the target. Here eight Mondays give `baseline = 972` and `baseline_sd = 32`; a threshold of 3 gives [876, 1068]. Select only the target with `data.group`. Bind `rangeOutside.range` to its finite `[lower_bound, upper_bound]`; the bounds expand the Y axis. Use `thresholdY` for the mean and `thresholdX` for the target date.

For varying bounds, use [daily tuples](persistent-anomaly.md#chart-design). Omit unknown limits and report insufficient history or missing observations. `rangeOutside` emphasizes strict departures only: retain `screening_flag` and `screening_status` as the authority. Mark a flagged boundary observation explicitly with `point`.
