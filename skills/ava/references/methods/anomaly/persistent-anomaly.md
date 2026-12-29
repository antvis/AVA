# Persistent anomaly detection

Detect runs of consecutive deviations in the same direction against a comparable baseline estimated from prior data only.

## When to use

Separate the business impact of isolated daily shocks from that of sustained episodes.

## Data requirements

- `anomaly_daily(day DATE, value DOUBLE, baseline DOUBLE, screening_flag BOOLEAN)` contains one row per business date. Document the upstream screening method and retain dates with missing observations.
- Set `minimum_run` to a positive value. End the run at a missing period, an unknown value, an absent baseline, an unflagged day or a change in direction. Document coverage gaps separately.
- A reference band is optional. It requires upstream lower and upper limits with the same grain and units as the actual series; the episode SQL does not estimate these limits.

## Method

Identify run boundaries from date continuity, direction and screening status. Group valid flagged days into episodes and apply the minimum duration.

## Limitations

Results depend on time granularity, missingness, observation boundaries and the upstream flags. Investigate material single-day shocks separately.

## SQL template

DuckDB. The example uses consecutive calendar dates. Use an explicit business calendar index for working days.
```sql
WITH anomaly_daily AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value, {{baseline}} AS baseline,
         CAST({{screening_flag}} AS BOOLEAN) AS screening_flag
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_run}} AS minimum_run
), prepared AS (
  SELECT *, screening_flag IS TRUE AND value IS NOT NULL AND baseline IS NOT NULL
            AND value <> baseline AS flagged,
         SIGN(value - baseline) AS direction
  FROM anomaly_daily
), boundaries AS (
  SELECT *, CASE WHEN flagged AND LAG(flagged) OVER w
                       AND direction = LAG(direction) OVER w
                       AND DATE_DIFF('day', LAG(day) OVER w, day) = 1
                  THEN 0 ELSE 1 END AS new_run
  FROM prepared WINDOW w AS (ORDER BY day)
), runs AS (
  SELECT *, SUM(new_run) OVER (ORDER BY day ROWS UNBOUNDED PRECEDING) AS run_id FROM boundaries
), episodes AS (
  SELECT run_id, direction, MIN(day) AS start_day, MAX(day) AS end_day,
         COUNT(*) AS flagged_days, SUM(value - baseline) AS total_gap, AVG(value - baseline) AS mean_daily_gap
  FROM runs WHERE flagged GROUP BY run_id, direction
)
SELECT ((SELECT count(*) = count(DISTINCT day) FROM anomaly_daily)
          AND p.minimum_run > 0 AND p.minimum_run = floor(p.minimum_run)
          AND flagged_days = date_diff('day', start_day, end_day) + 1) IS TRUE AS ok_continuous_days,
       e.* FROM episodes e CROSS JOIN params p
WHERE flagged_days >= p.minimum_run
ORDER BY flagged_days DESC, start_day;
```

## Interpretation and validation

Distinguish recovery, missing reports and direction reversals when a run ends. Recalculate impact over the same episode window.

Verify each run’s day count against its date span. Check that episodes are disjoint and review the observation boundaries. Report the mean daily gap as a measure of typical deviation alongside the threshold and duration.

## Further analysis

If a brief shock dominates the total gap, isolate that day and recompute the remainder. For a sustained episode, include both `start_day` and `end_day`. [Compare segments](multidimensional-anomaly.md) and [quantify the shortfall](anomaly-impact.md). When no episode qualifies, use `detail-sql` to check history and collection coverage. An empty result cannot rule out risk.

## Report mapping

Use diverging bars to compare cumulative gaps across episodes. Tabulate the duration, end date and mean daily gap. For a single episode, use the table directly. Use the daily view to inspect its progression.

```ava-view
{"type":"table","columns":["start_day","end_day","flagged_days","total_gap","mean_daily_gap"],"labels":{"start_day":"Start date","end_day":"End date","flagged_days":"Duration (days)","total_gap":"Cumulative gap","mean_daily_gap":"Mean daily gap"},"companions":[{"type":"bar","x":"start_day","y":"total_gap","caption":"Cumulative gap by episode start date"}]}
```

## Chart design

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "11/08", "value": 990, "group": "Actual orders"},
    {"time": "11/08", "value": 1001, "group": "Historical mean"},
    {"time": "11/09", "value": 908, "group": "Actual orders"},
    {"time": "11/09", "value": 979, "group": "Historical mean"},
    {"time": "11/10", "value": 977, "group": "Actual orders"},
    {"time": "11/10", "value": 959, "group": "Historical mean"},
    {"time": "11/11", "value": 954, "group": "Actual orders"},
    {"time": "11/11", "value": 964, "group": "Historical mean"},
    {"time": "11/12", "value": 1018, "group": "Actual orders"},
    {"time": "11/12", "value": 989, "group": "Historical mean"},
    {"time": "11/13", "value": 1002, "group": "Actual orders"},
    {"time": "11/13", "value": 1027, "group": "Historical mean"},
    {"time": "11/14", "value": 1017, "group": "Actual orders"},
    {"time": "11/14", "value": 1009, "group": "Historical mean"},
    {"time": "11/15", "value": 989, "group": "Actual orders"},
    {"time": "11/15", "value": 1001, "group": "Historical mean"},
    {"time": "11/16", "value": 871, "group": "Actual orders"},
    {"time": "11/16", "value": 979, "group": "Historical mean"},
    {"time": "11/17", "value": 837, "group": "Actual orders"},
    {"time": "11/17", "value": 959, "group": "Historical mean"},
    {"time": "11/18", "value": 855, "group": "Actual orders"},
    {"time": "11/18", "value": 964, "group": "Historical mean"},
    {"time": "11/19", "value": 859, "group": "Actual orders"},
    {"time": "11/19", "value": 989, "group": "Historical mean"},
    {"time": "11/20", "value": 877, "group": "Actual orders"},
    {"time": "11/20", "value": 1027, "group": "Historical mean"}
  ],
  "axisYTitle": "Order volume (orders)",
  "style": {"series": {"Historical mean": {"line": {"type": "dashed"}}}},
  "annotations": [
    {
      "type": "rangeOutside",
      "data": {"group": "Actual orders"},
      "range": [
        ["11/08", 941, 1061], ["11/09", 919, 1039], ["11/10", 901, 1017], ["11/11", 910, 1018],
        ["11/12", 929, 1049], ["11/13", 954, 1100], ["11/14", 938, 1080], ["11/15", 936, 1066],
        ["11/16", 917, 1041], ["11/17", 901, 1017], ["11/18", 907, 1021], ["11/19", 926, 1052],
        ["11/20", 957, 1097]
      ],
      "label": ""
    },
    {"type": "rangeX", "range": ["11/16", "11/20"], "label": "5 consecutive days below the lower bound"}
  ]
}
```

Use daily detail, not episode totals. Map `day` to chronological `time` and plot `value` and `baseline` in distinct groups with the same units. The detail query does not return limits. Join verified upstream bounds by day, one `[time, lower_bound, upper_bound]` tuple per matched actual, with finite ordered limits and the same time value and type. Select only the actual group with `data.group`.

Use `rangeOutside` for strict departures. When the screening rule differs, use `range` for the band and mark verified flags explicitly. `screening_flag` decides episode membership. Split at gaps instead of connecting across missing observations or limits. Without supplied limits, omit the band. Use verified `start_day`, `end_day` and `flagged_days` for `rangeX`, and report `total_gap` or `mean_daily_gap` in business units.

## Daily view

Reuse the episode query inputs and calendar. Reconcile episodes by start and end dates, direction, run length and total gap. Verify coverage at both endpoints. The calendar can fill dates only within observed boundaries. If missing values trigger a fallback table, preserve blank cells. Never interpolate to compute run lengths.

```detail-sql
WITH daily AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value, {{baseline}} AS baseline,
         CAST({{screening_flag}} AS BOOLEAN) AS screening_flag
  FROM {{source_relation}}
), coverage AS (
  SELECT min(day) AS first_day, max(day) AS last_day, count(*) = count(DISTINCT day) AS unique_days
  FROM daily
), calendar AS (
  SELECT g.day::DATE AS day, unique_days
  FROM coverage, generate_series(first_day, last_day, INTERVAL '1 day') g(day)
)
SELECT (unique_days AND {{minimum_run}} > 0 AND {{minimum_run}} = floor({{minimum_run}})) IS TRUE AS ok_daily,
       c.day, d.value, d.baseline, d.screening_flag, d.value - d.baseline AS gap
FROM calendar c LEFT JOIN daily d USING (day)
ORDER BY c.day;
```

```detail-view
{"type":"line","x":"day","y":"value","series":["value","baseline"],"labels":{"day":"Date","value":"Observed value","baseline":"Historical baseline","gap":"Gap","screening_flag":"Flagged"},"changes":[["baseline","value"]],"evidenceColumns":["gap","screening_flag"]}
```
