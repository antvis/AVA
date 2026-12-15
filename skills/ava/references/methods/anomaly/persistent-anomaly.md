# 持续异常分析

在已经建立只用过去数据的兼容基线后，识别连续同方向偏离。

## 适用场景

把单日异常和持续事件的业务影响分开看。

## 数据要求

- `anomaly_daily(day DATE, value DOUBLE, baseline DOUBLE, screening_flag BOOLEAN)` 每个业务日一条，记录上游筛查方法，保留范围内缺失日期。
- `minimum_run` 为正。缺期、未知或无基线、未触发或方向改变时中断，覆盖缺口另留证据。

## 分析逻辑

先按连续日期、方向和状态划出边界，再只对有效标志聚成持续区间并应用最短期。

## 限制

结果受粒度、缺失、输入边界和上游标志影响；单日冲击若重要仍需分析。

## SQL 模板

DuckDB。示例按公历日期相邻；工作日用明确的业务日历索引。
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

## 判读与复验

连续性中断时区分恢复、缺报和方向反转。影响量按同一事件窗口复核。

核对每段天数与跨度、区间互斥及数据边界；典型偏离可用日均差值，连同阈值及持续期说明。

## 后续分析

总偏差集中在短时冲击时，单列该日并重算其余区间。跨日持续时保留 start_day 和 end_day 两端，按[多维异常](multidimensional-anomaly.md)检查分组，再用[异常影响量](anomaly-impact.md)量化缺口。无合格事件时用 detail-sql 查历史与采集支持，不把空结果当作无风险。

## 报告映射

多段事件用条形图比较带符号的累计偏差，表中同时给持续天数、结束日与日均偏差。单段事件直接读表，查看过程时取逐日视图。

```ava-view
{"type":"table","columns":["start_day","end_day","flagged_days","total_gap","mean_daily_gap"],"labels":{"start_day":"开始日","end_day":"结束日","flagged_days":"持续天数","total_gap":"累计偏差","mean_daily_gap":"日均偏差"},"companions":[{"type":"bar","x":"start_day","y":"total_gap","caption":"按开始日区分事件，比较各段累计偏差"}]}
```

## 图表表达

```gpt-vis
{
  "type": "line",
  "data": [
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
用同一范围的 `value` 与 `baseline` 绘曲线。上游提供逐日界限才同时画上下界。用 `rangeX` 标 `start_day` 至 `end_day`，标方向与 `flagged_days`，`point` 标实际可见观测。缺失观测与基线分开断线；即使无达标区间也核对预期日历。报告 `total_gap` 或 `mean_daily_gap` 及单位。

## 逐日视图

沿用事件查询的输入和日历。用起止日、方向、连续天数和差额合计回查事件，核对首尾覆盖。日历仅能补齐已观测边界内的缺日。图中缺值若触发底表，保留空格，不能插值后计算持续期。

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
{"type":"line","x":"day","y":"value","series":["value","baseline"],"labels":{"day":"日期","value":"实测值","baseline":"历史基准","gap":"偏差","screening_flag":"是否触发"},"changes":[["baseline","value"]],"evidenceColumns":["gap","screening_flag"]}
```
