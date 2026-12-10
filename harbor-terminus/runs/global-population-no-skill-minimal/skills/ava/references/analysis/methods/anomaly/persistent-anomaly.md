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
  "title": "持续异常分析",
  "subtitle": "同向相邻 ≥3 日成段 · 偏低 4 天，偏高 5 天",
  "axisXTitle": "日期",
  "axisYTitle": "日支付量（笔）",
  "style": {"mark": {"line": {"lineWidth": 2}, "point": {"opacity": 0}}},
  "annotations": [
    {
      "type": "path",
      "data": [
        {"time": "11/01", "value": 931},
        {"time": "11/02", "value": 1063.25},
        {"time": "11/03", "value": 1040.375},
        {"time": "11/04", "value": 1017.5},
        {"time": "11/05", "value": 1000.5},
        {"time": "11/06", "value": 977.625},
        {"time": "11/07", "value": 954.75},
        {"time": "11/08", "value": 931.875},
        {"time": "11/09", "value": 1064.125},
        {"time": "11/10", "value": 1041.25},
        {"time": "11/11", "value": 1018.375},
        {"time": "11/12", "value": 972},
        {"time": "11/13", "value": 955},
        {"time": "11/14", "value": 932.125},
        {"time": "11/15", "value": 909.25},
        {"time": "11/16", "value": 1065},
        {"time": "11/17", "value": 1042.125},
        {"time": "11/18", "value": 998.25},
        {"time": "11/19", "value": 972.875},
        {"time": "11/20", "value": 950},
        {"time": "11/21", "value": 933},
        {"time": "11/22", "value": 910.125},
        {"time": "11/23", "value": 1065.875},
        {"time": "11/24", "value": 1043},
        {"time": "11/25", "value": 999.125},
        {"time": "11/26", "value": 973.75},
        {"time": "11/27", "value": 982.625},
        {"time": "11/28", "value": 959.75},
        {"time": "11/29", "value": 942.75},
        {"time": "11/30", "value": 1098.5}
      ],
      "label": "同星期均值",
      "style": {"stroke": "#667085", "lineDash": [4, 3], "lineWidth": 1.4, "labelFontSize": 16}
    },
    {"type": "rangeX", "range": ["11/05", "11/08"], "label": "", "style": {"fill": "#EF6A6A", "fillOpacity": 0.16, "lineWidth": 0}},
    {
      "type": "path",
      "data": [
        {"time": "11/05", "value": 790},
        {"time": "11/06", "value": 773},
        {"time": "11/07", "value": 756},
        {"time": "11/08", "value": 739}
      ],
      "label": "11/05–11/08 · 4 天 · 均差 -202 笔",
      "style": {"stroke": "#EF6A6A", "lineDash": [0, 0], "lineWidth": 2.8, "labelFontSize": 16}
    },
    {"type": "rangeX", "range": ["11/20", "11/24"], "label": "", "style": {"fill": "#5B6CFF", "fillOpacity": 0.16, "lineWidth": 0}},
    {
      "type": "path",
      "data": [
        {"time": "11/20", "value": 1252},
        {"time": "11/21", "value": 1188},
        {"time": "11/22", "value": 1171},
        {"time": "11/23", "value": 1315},
        {"time": "11/24", "value": 1298}
      ],
      "label": "11/20–11/24 · 5 天 · 均差 +264 笔",
      "style": {"stroke": "#5B6CFF", "lineDash": [0, 0], "lineWidth": 2.8, "labelFontSize": 16}
    },
    {
      "type": "point",
      "data": {"time": "11/11", "value": 869},
      "label": "单日异常",
      "pulse": false,
      "style": {
        "fill": "#F2B84B",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFontSize": 16
      }
    }
  ],
  "data": [
    {"time": "11/01", "value": 932, "group": "实际支付"},
    {"time": "11/02", "value": 1076, "group": "实际支付"},
    {"time": "11/03", "value": 1059, "group": "实际支付"},
    {"time": "11/04", "value": 1042, "group": "实际支付"},
    {"time": "11/05", "value": 790, "group": "实际支付"},
    {"time": "11/06", "value": 773, "group": "实际支付"},
    {"time": "11/07", "value": 756, "group": "实际支付"},
    {"time": "11/08", "value": 739, "group": "实际支付"},
    {"time": "11/09", "value": 1071, "group": "实际支付"},
    {"time": "11/10", "value": 1054, "group": "实际支付"},
    {"time": "11/11", "value": 869, "group": "实际支付"},
    {"time": "11/12", "value": 1020, "group": "实际支付"},
    {"time": "11/13", "value": 956, "group": "实际支付"},
    {"time": "11/14", "value": 939, "group": "实际支付"},
    {"time": "11/15", "value": 922, "group": "实际支付"},
    {"time": "11/16", "value": 1066, "group": "实际支付"},
    {"time": "11/17", "value": 1049, "group": "实际支付"},
    {"time": "11/18", "value": 1032, "group": "实际支付"},
    {"time": "11/19", "value": 1015, "group": "实际支付"},
    {"time": "11/20", "value": 1252, "group": "实际支付"},
    {"time": "11/21", "value": 1188, "group": "实际支付"},
    {"time": "11/22", "value": 1171, "group": "实际支付"},
    {"time": "11/23", "value": 1315, "group": "实际支付"},
    {"time": "11/24", "value": 1298, "group": "实际支付"},
    {"time": "11/25", "value": 1027, "group": "实际支付"},
    {"time": "11/26", "value": 1010, "group": "实际支付"},
    {"time": "11/27", "value": 993, "group": "实际支付"},
    {"time": "11/28", "value": 929, "group": "实际支付"},
    {"time": "11/29", "value": 912, "group": "实际支付"},
    {"time": "11/30", "value": 1056, "group": "实际支付"}
  ]
}
```

Retrieve daily observations and baseline for the same scope as the episode results. Shade `start_day → end_day` by `direction`, and label `flagged_days` and the signed `total_gap` or `mean_daily_gap` with their respective units. Mark supported isolated flags separately.

Check coverage against the expected calendar, even when no episode qualifies. In the evidence table, distinguish an absent date, missing measurement or reference, and an unknown screening flag. Split observation and baseline paths at their own missing values using the [gap mapping](../../../visualization.md#build-a-method-chart). Anchor episode and isolated-flag labels to supported dates.

## Interpretation

Verify that each episode spans exactly its counted calendar days and is disjoint from the others. Use the mean daily gap for a description of the episode's typical magnitude. Keep the chosen minimum run and any boundary truncation visible.

## Limitations

The episode rule is sensitive to granularity, missingness, input boundaries, and the upstream flag definition. A single material departure may still warrant investigation.

## Follow-up Analysis

Locate the relevant cells and quantify disjoint episode impact before prioritizing investigation.

- [Multidimensional Anomaly](multidimensional-anomaly.md)
- [Anomaly Impact](anomaly-impact.md)
