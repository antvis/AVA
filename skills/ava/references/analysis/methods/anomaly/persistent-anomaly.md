# M16 Persistent Anomaly / 持续异常分析

## Overview

Distinguish isolated flags from consecutive same-direction departures. Use to prioritize sustained episodes after a suitable past-only baseline has already been established.

## When to Use

Determine whether departures recur on adjacent dates in the same direction.

## Data Requirements

- `anomaly_daily(day DATE, value DOUBLE, baseline DOUBLE, screening_flag BOOLEAN)`: one row per business day from a documented screening method. The dynamic baseline output has these fields. Feed all days from the scoped period or preserve their dates when joining screened results.
- Set a positive `minimum_run` in days. Missing dates, unknown flags, unavailable values/baselines, observations within the range, and direction reversals break an episode. Record unknown days as coverage gaps.

## Analysis Logic

Assign run boundaries on changes of flag, direction, or calendar adjacency. Group only valid flagged days after boundary assignment, then retain runs meeting the duration rule.

## SQL Template

DuckDB. Set the illustrative minimum number of consecutive business dates in `params`. The example tests calendar-day adjacency. For a working-day schedule use an explicit calendar index.

```sql
WITH params AS (
  SELECT 3 AS minimum_run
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
         COUNT(*) AS flagged_days, AVG(value - baseline) AS mean_daily_gap
  FROM runs WHERE flagged GROUP BY run_id, direction
)
SELECT e.* FROM episodes e CROSS JOIN params p
WHERE flagged_days >= p.minimum_run
ORDER BY flagged_days DESC, start_day;
```

## Visualization

```gpt-vis
{
  "type": "line",
  "title": "持续异常分析",
  "axisXTitle": "日期",
  "axisYTitle": "日支付量（笔）",
  "annotations": [
    {
      "type": "rangeX",
      "range": ["11/05", "11/08"],
      "label": "连续偏低 4 天",
      "style": {"fill": "#be185d", "fillOpacity": 0.12}
    },
    {"type": "point", "data": {"time": "11/11", "value": 869}, "label": "单日异常", "pulse": false}
  ],
  "data": [
    {"time": "11/04", "value": 1042, "group": "实际支付"},
    {"time": "11/04", "value": 1017.5, "group": "同星期均值"},
    {"time": "11/05", "value": 790, "group": "实际支付"},
    {"time": "11/05", "value": 1000.5, "group": "同星期均值"},
    {"time": "11/06", "value": 773, "group": "实际支付"},
    {"time": "11/06", "value": 977.6, "group": "同星期均值"},
    {"time": "11/07", "value": 756, "group": "实际支付"},
    {"time": "11/07", "value": 954.8, "group": "同星期均值"},
    {"time": "11/08", "value": 739, "group": "实际支付"},
    {"time": "11/08", "value": 931.9, "group": "同星期均值"},
    {"time": "11/09", "value": 1071, "group": "实际支付"},
    {"time": "11/09", "value": 1064.1, "group": "同星期均值"},
    {"time": "11/10", "value": 1054, "group": "实际支付"},
    {"time": "11/10", "value": 1041.2, "group": "同星期均值"},
    {"time": "11/11", "value": 869, "group": "实际支付"},
    {"time": "11/11", "value": 1018.4, "group": "同星期均值"}
  ]
}
```

Repeat the `rangeX` annotation for each additional supported episode.

- Draw observed and baseline series against date. Shade or label each supported start–end interval and distinguish isolated material points from runs. In native AVA use grouped `line` plus a table of episodes labeled with the same dates.
- Show start, end, duration, direction, and mean daily gap. For a cumulative amount, use [Anomaly Impact](anomaly-impact.md) over disjoint additive cells.

## Interpretation

Verify that each episode spans exactly its counted calendar days and is disjoint from the others. Use the mean daily gap for a description of the episode's typical magnitude. Keep the chosen minimum run and any boundary truncation visible.

## Limitations

The episode rule is sensitive to granularity, missingness, input boundaries, and the upstream flag definition. A single material departure may still warrant investigation.

## Follow-up Analysis

Locate the relevant cells and quantify disjoint episode impact before prioritizing investigation.

- [Multidimensional Anomaly](multidimensional-anomaly.md)
- [Anomaly Impact](anomaly-impact.md)
