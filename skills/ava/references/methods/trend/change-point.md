# 变化点分析

扫描边界附近的平均水平变化，用于回顾性定位诊断窗口。

## 适用场景

适合需要大致确定水平在哪个时段出现变化的问题。

## 数据要求

- `daily_metric(day DATE, value DOUBLE)` 每个完整业务日一个有限非空值，候选日前后均需覆盖所选窗口。
- 候选范围左闭右开。星期组成重要时使用整周，另查节日、活动、已有趋势与定义变化。

## 分析逻辑

对每个候选日比较前窗与从候选日开始的同长后窗均值，只给完整窗口评分。按绝对变化找峰值，按日期顺序展示。相邻高分和重叠窗口视作候选区域。

## 限制

分数使用候选日之后的数据，适用于回顾判断。渐变、节日和口径变化也会给出同类信号。形式化推断需要额外假设和校准。

## SQL 模板

DuckDB。设候选范围与两侧正整数 `window_days` 并提供前后覆盖。
```sql
WITH daily_metric AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{candidate_start}} AS DATE) AS candidate_start, CAST({{candidate_end}} AS DATE) AS candidate_end,
         {{window_days}} AS raw_days, TRY_CAST(raw_days AS INTEGER) AS window_days
), candidates AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(candidate_start, candidate_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), windows AS (
  SELECT t.day AS candidate_day,
         COUNT(h.value) FILTER (WHERE h.day < t.day) AS before_n,
         COUNT(h.value) FILTER (WHERE h.day >= t.day) AS after_n,
         AVG(h.value) FILTER (WHERE h.day < t.day) AS before_mean,
         AVG(h.value) FILTER (WHERE h.day >= t.day) AS after_mean
  FROM candidates t CROSS JOIN params p
  LEFT JOIN daily_metric h ON h.day >= t.day - p.window_days * INTERVAL '1 day'
                         AND h.day < t.day + p.window_days * INTERVAL '1 day'
  GROUP BY t.day
)
SELECT (SELECT count(*) = count(DISTINCT day) FROM daily_metric) AS ok_daily_grain,
       (p.window_days > 0 AND p.window_days = p.raw_days) IS TRUE AS ok_window,
       w.*, CASE WHEN before_n = p.window_days AND after_n = p.window_days THEN after_mean - before_mean END AS level_shift,
       CASE WHEN before_n = p.window_days AND after_n = p.window_days AND before_mean > 0
            THEN (after_mean - before_mean) / before_mean END AS relative_shift,
       CASE WHEN before_n = p.window_days AND after_n = p.window_days THEN 'retrospective_candidate'
            ELSE 'incomplete_window' END AS status
FROM windows w CROSS JOIN params p
ORDER BY candidate_day;
```

## 判读与复验

换前后窗口并排除单次冲击。若变点漂移，报告候选区间。

检查原始路径，并用另一个合理窗长复核主边界。报告选取规则、适用窗口与前后水平。

## 后续分析

对照采集和业务事件，建立可比窗口，再做[持续趋势](sustained-trend.md)或[变化贡献](../contribution/change-contribution.md)。

## 报告映射

```ava-view
{"type":"line","x":"candidate_day","y":"level_shift","labels":{"candidate_day":"候选日期","level_shift":"窗口均值差","before_mean":"前窗均值","after_mean":"后窗均值","before_n":"前窗观测数","after_n":"后窗观测数","status":"窗口状态"},"changes":[["before_mean","after_mean"]],"evidenceColumns":["before_n","after_n","before_mean","after_mean","status"],"caption":"候选日期前后的均值差","companions":[{"caption":"变化前后各自的水平","type":"line","x":"candidate_day","y":"before_mean","series":["before_mean","after_mean"]}]}
```

## 图表表达

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "10/29", "value": 41.6, "group": "前段"},
    {"time": "10/30", "value": 55, "group": "前段"},
    {"time": "10/31", "value": 45.2, "group": "前段"},
    {"time": "11/01", "value": 44.7, "group": "前段"},
    {"time": "11/02", "value": 43.2, "group": "前段"},
    {"time": "11/03", "value": 42.1, "group": "前段"},
    {"time": "11/04", "value": 38.8, "group": "前段"},
    {"time": "11/05", "value": 40.8, "group": "前段"},
    {"time": "11/06", "value": 43.2, "group": "前段"},
    {"time": "11/07", "value": 44.4, "group": "前段"},
    {"time": "11/08", "value": 29.8, "group": "后段"},
    {"time": "11/08", "value": 29.8, "group": "前段"},
    {"time": "11/09", "value": 28.3, "group": "后段"},
    {"time": "11/10", "value": 27.2, "group": "后段"},
    {"time": "11/11", "value": 27.8, "group": "后段"},
    {"time": "11/12", "value": 29.8, "group": "后段"},
    {"time": "11/13", "value": 28.4, "group": "后段"},
    {"time": "11/14", "value": 29.5, "group": "后段"}
  ],
  "axisYTitle": "拣货耗时（分钟）",
  "annotations": [
    {"type": "rangeX", "range": ["11/08", "11/14"], "label": "", "style": {"fill": "#b82b70", "fillOpacity": 0.08}},
    {"type": "thresholdX", "threshold": "11/08", "label": "11/08 候选变化点"},
    {
      "type": "path",
      "data": [{"time": "11/01", "value": 42.5}, {"time": "11/07", "value": 42.5}],
      "label": "前段均值 42.5",
      "style": {"lineDash": [4, 3], "stroke": "#225ba7"}
    },
    {
      "type": "path",
      "data": [{"time": "11/08", "value": 28.7}, {"time": "11/14", "value": 28.7}],
      "label": "后段均值 28.7",
      "style": {"lineDash": [4, 3], "stroke": "#b82b70"}
    },
    {"type": "point", "data": {"time": "11/08", "group": "后段"}},
    {"type": "point", "data": {"time": "10/30", "group": "前段"}, "label": "单日尖峰"}
  ],
  "style": {"palette": ["#225ba7", "#b82b70"]}
}
```
默认曲线仅展示候选日的均值差。若展示原始走势，另取相同 daily_metric 的日值及前后窗口，按 `candidate_day` 将日值按阶段分组；用 `thresholdX` 标边界、`rangeX` 标可见后窗，用 `path` 分别绘前后窗均值和实际适用范围。用 `point` 标有观测的边界或尖峰。示例的七天窗可在两条线交接处重复边界观测用于连线，SQL 均值按不交叠窗口计算。缺窗时画可用观测并说明覆盖。
