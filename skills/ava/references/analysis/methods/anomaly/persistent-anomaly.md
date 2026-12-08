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
SELECT e.* FROM episodes e CROSS JOIN params p
WHERE flagged_days >= p.minimum_run
ORDER BY flagged_days DESC, start_day;
```

## Visualization

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "11/01", "value": 1009, "group": "实际订单"},
    {"time": "11/01", "value": 1063, "group": "历史上限"},
    {"time": "11/01", "value": 1001, "group": "历史均值"},
    {"time": "11/01", "value": 939, "group": "历史下限"},
    {"time": "11/02", "value": 993, "group": "实际订单"},
    {"time": "11/02", "value": 1042, "group": "历史上限"},
    {"time": "11/02", "value": 979, "group": "历史均值"},
    {"time": "11/02", "value": 916, "group": "历史下限"},
    {"time": "11/03", "value": 961, "group": "实际订单"},
    {"time": "11/03", "value": 1016, "group": "历史上限"},
    {"time": "11/03", "value": 959, "group": "历史均值"},
    {"time": "11/03", "value": 902, "group": "历史下限"},
    {"time": "11/04", "value": 960, "group": "实际订单"},
    {"time": "11/04", "value": 1019, "group": "历史上限"},
    {"time": "11/04", "value": 964, "group": "历史均值"},
    {"time": "11/04", "value": 909, "group": "历史下限"},
    {"time": "11/05", "value": 1012, "group": "实际订单"},
    {"time": "11/05", "value": 1051, "group": "历史上限"},
    {"time": "11/05", "value": 989, "group": "历史均值"},
    {"time": "11/05", "value": 927, "group": "历史下限"},
    {"time": "11/06", "value": 1034, "group": "实际订单"},
    {"time": "11/06", "value": 1099, "group": "历史上限"},
    {"time": "11/06", "value": 1027, "group": "历史均值"},
    {"time": "11/06", "value": 955, "group": "历史下限"},
    {"time": "11/07", "value": 1004, "group": "实际订单"},
    {"time": "11/07", "value": 1078, "group": "历史上限"},
    {"time": "11/07", "value": 1009, "group": "历史均值"},
    {"time": "11/07", "value": 940, "group": "历史下限"},
    {"time": "11/08", "value": 990, "group": "实际订单"},
    {"time": "11/08", "value": 1061, "group": "历史上限"},
    {"time": "11/08", "value": 1001, "group": "历史均值"},
    {"time": "11/08", "value": 941, "group": "历史下限"},
    {"time": "11/09", "value": 908, "group": "实际订单"},
    {"time": "11/09", "value": 1039, "group": "历史上限"},
    {"time": "11/09", "value": 979, "group": "历史均值"},
    {"time": "11/09", "value": 919, "group": "历史下限"},
    {"time": "11/10", "value": 977, "group": "实际订单"},
    {"time": "11/10", "value": 1017, "group": "历史上限"},
    {"time": "11/10", "value": 959, "group": "历史均值"},
    {"time": "11/10", "value": 901, "group": "历史下限"},
    {"time": "11/11", "value": 954, "group": "实际订单"},
    {"time": "11/11", "value": 1018, "group": "历史上限"},
    {"time": "11/11", "value": 964, "group": "历史均值"},
    {"time": "11/11", "value": 910, "group": "历史下限"},
    {"time": "11/12", "value": 1018, "group": "实际订单"},
    {"time": "11/12", "value": 1049, "group": "历史上限"},
    {"time": "11/12", "value": 989, "group": "历史均值"},
    {"time": "11/12", "value": 929, "group": "历史下限"},
    {"time": "11/13", "value": 1002, "group": "实际订单"},
    {"time": "11/13", "value": 1100, "group": "历史上限"},
    {"time": "11/13", "value": 1027, "group": "历史均值"},
    {"time": "11/13", "value": 954, "group": "历史下限"},
    {"time": "11/14", "value": 1017, "group": "实际订单"},
    {"time": "11/14", "value": 1080, "group": "历史上限"},
    {"time": "11/14", "value": 1009, "group": "历史均值"},
    {"time": "11/14", "value": 938, "group": "历史下限"},
    {"time": "11/15", "value": 989, "group": "实际订单"},
    {"time": "11/15", "value": 1066, "group": "历史上限"},
    {"time": "11/15", "value": 1001, "group": "历史均值"},
    {"time": "11/15", "value": 936, "group": "历史下限"},
    {"time": "11/16", "value": 871, "group": "实际订单"},
    {"time": "11/16", "value": 1041, "group": "历史上限"},
    {"time": "11/16", "value": 979, "group": "历史均值"},
    {"time": "11/16", "value": 917, "group": "历史下限"},
    {"time": "11/17", "value": 837, "group": "实际订单"},
    {"time": "11/17", "value": 1017, "group": "历史上限"},
    {"time": "11/17", "value": 959, "group": "历史均值"},
    {"time": "11/17", "value": 901, "group": "历史下限"},
    {"time": "11/18", "value": 855, "group": "实际订单"},
    {"time": "11/18", "value": 1021, "group": "历史上限"},
    {"time": "11/18", "value": 964, "group": "历史均值"},
    {"time": "11/18", "value": 907, "group": "历史下限"},
    {"time": "11/19", "value": 859, "group": "实际订单"},
    {"time": "11/19", "value": 1052, "group": "历史上限"},
    {"time": "11/19", "value": 989, "group": "历史均值"},
    {"time": "11/19", "value": 926, "group": "历史下限"},
    {"time": "11/20", "value": 877, "group": "实际订单"},
    {"time": "11/20", "value": 1097, "group": "历史上限"},
    {"time": "11/20", "value": 1027, "group": "历史均值"},
    {"time": "11/20", "value": 957, "group": "历史下限"}
  ],
  "axisYTitle": "订单量（单）",
  "annotations": [
    {"type": "rangeX", "range": ["11/16", "11/20"], "label": "连续偏低 5 天"},
    {
      "type": "point",
      "data": {"time": "11/09", "value": 908},
      "label": "单日偏低",
      "pulse": false,
      "style": {"fill": "#b82b70", "stroke": "#b82b70"}
    },
    {
      "type": "point",
      "data": [
        {"time": "11/16", "value": 871},
        {"time": "11/17", "value": 837},
        {"time": "11/18", "value": 855},
        {"time": "11/19", "value": 859},
        {"time": "11/20", "value": 877}
      ],
      "pulse": false,
      "style": {"fill": "#b82b70", "stroke": "#b82b70"}
    }
  ]
}
```

Retrieve daily observations and the baseline inputs from the same scope as the episode query. Plot actual `value` and `baseline` as lines. When the screening input has daily lower and upper bounds, include each as its own reference line on the same scale; do not invent bounds from a boolean flag. Shade each supported `start_day → end_day` with `rangeX`, label direction and `flagged_days`, and use `point` for actual observations in the run or supported isolated flags. Report the signed `total_gap` or `mean_daily_gap` with its units.

Check the expected calendar even when no episode qualifies. Split the observation and reference lines at their respective missing values; distinguish missing observations, reference values and screening flags in the evidence.

## Interpretation

Verify that each episode spans exactly its counted calendar days and is disjoint from the others. Use the mean daily gap for a description of the episode's typical magnitude. Keep the chosen minimum run and any boundary truncation visible.

## Limitations

The episode rule is sensitive to granularity, missingness, input boundaries, and the upstream flag definition. A single material departure may still warrant investigation.

## Follow-up Analysis

Locate the relevant cells and quantify disjoint episode impact before prioritizing investigation.

- [Multidimensional Anomaly](multidimensional-anomaly.md)
- [Anomaly Impact](anomaly-impact.md)
