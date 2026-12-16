# 持续趋势分析

用短期滚动比较识别持续运动，保留原始观测便于查单日极值。

## 适用场景

用于观测长度足够、时间间隔均匀的近期趋势。

## 数据要求

- `daily_metric(day DATE, value DOUBLE)` 每个完整业务日一个有限同单位值，需要预热历史。比率按确认分母求得，分母变化时用窗口分子和分母之和重算。
- 展示范围左闭右开。缺失日期、空值为未知，确认覆盖才记真实零。
- 日窗口长度、业务单位差值和最短持续期均为正。周节律明显时使用两边各完整周；模板内每天等权。

## 分析逻辑

比较最新窗口与紧邻的同长前窗，要求日值齐全。将两窗的总和之差与「阈值 × 窗长」比较，等于阈值也达标。连续同向形成区间，低于阈值、缺期或反向会断开。检查原序列是否由少数极端点驱动。

日值和门槛使用同一单位，按输入的十进制表示转为 `DECIMAL(38,18)`。转换失真或窗口总和、门槛乘积溢出时，换单位复算。金额从来源取整数最小单位或定点小数，避免先做浮点运算。

## 限制

相邻滚动窗共享观测，结果为描述性。达到输入边界的持续期可能更长，节假日、缺日与窗长会改变起点。

## SQL 模板

DuckDB。设置展示范围、`window_days`、`minimum_gap`、`minimum_run`，日历包括两窗及判定持续期所需预热。
```sql
WITH daily_metric AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS raw_value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{display_start}} AS DATE) AS display_start, CAST({{display_end}} AS DATE) AS display_end,
         {{window_days}} AS raw_days, CAST(raw_days AS INTEGER) AS window_days,
         {{minimum_gap}} AS raw_gap, TRY_CAST(raw_gap::VARCHAR AS DECIMAL(38,18)) AS minimum_gap,
         {{minimum_run}} AS minimum_run
), measured AS (
  SELECT *, TRY_CAST(raw_value::VARCHAR AS DECIMAL(38,18)) AS value FROM daily_metric
), calendar AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(display_start - (2 * window_days + minimum_run - 2) * INTERVAL '1 day',
                       display_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), rolling AS (
  SELECT c.day, d.value,
         COUNT(d.value) OVER recent AS recent_days,
         COUNT(d.value) OVER prior AS prior_days,
         SUM(d.value) OVER recent AS recent_sum,
         SUM(d.value) OVER prior AS prior_sum
  FROM calendar c LEFT JOIN measured d ON c.day = d.day
  CROSS JOIN params p
  WINDOW recent AS (ORDER BY c.day ROWS BETWEEN (p.window_days - 1) PRECEDING AND CURRENT ROW),
         prior AS (ORDER BY c.day ROWS BETWEEN (2 * p.window_days - 1) PRECEDING AND p.window_days PRECEDING)
), compared AS (
  SELECT r.*, CASE WHEN recent_days = p.window_days AND prior_days = p.window_days
                   THEN recent_sum - prior_sum END AS sum_gap
  FROM rolling r CROSS JOIN params p
), directions AS (
  SELECT c.*, CASE WHEN sum_gap >= minimum_gap * window_days THEN 1
                   WHEN sum_gap <= -minimum_gap * window_days THEN -1 ELSE 0 END AS direction
  FROM compared c CROSS JOIN params
), boundaries AS (
  SELECT *, CASE WHEN direction = LAG(direction) OVER (ORDER BY day) THEN 0 ELSE 1 END AS new_run
  FROM directions
), runs AS (
  SELECT *, SUM(new_run) OVER (ORDER BY day ROWS UNBOUNDED PRECEDING) AS run_id
  FROM boundaries
), persistence AS (
  SELECT *, CASE WHEN direction <> 0 THEN ROW_NUMBER() OVER (PARTITION BY run_id ORDER BY day)
                 ELSE 0 END AS run_days,
         CASE WHEN direction <> 0 THEN MIN(day) OVER (PARTITION BY run_id) END AS run_start
  FROM runs
)
SELECT (SELECT count(*) = count(DISTINCT day)
          AND count(*) FILTER (WHERE raw_value IS NOT NULL AND (raw_value = value) IS NOT TRUE) = 0 FROM measured) AS ok_daily_grain,
       (window_days > 0 AND raw_days = window_days AND minimum_gap > 0 AND minimum_gap = raw_gap
          AND minimum_run > 0 AND minimum_run = floor(minimum_run)) IS TRUE AS ok_window,
       day, value, recent_days, prior_days,
       CASE WHEN recent_days = window_days THEN recent_sum / window_days END AS recent_mean,
       CASE WHEN prior_days = window_days THEN prior_sum / window_days END AS prior_mean,
       sum_gap / window_days AS window_gap, direction, run_id, run_days, run_start,
       CASE WHEN sum_gap IS NOT NULL THEN run_days >= minimum_run END AS sustained_flag
FROM persistence CROSS JOIN params
WHERE day >= display_start AND day < display_end
ORDER BY day;
```

## 判读与复验

单日冲击可能连续影响多个重叠窗口。移除极端日后再判持续。

按范围用日值对账，核查极端值对滚动窗的影响，报原单位的差值和持续时长。比较无法支持时保留未定义的标志。

## 后续分析

连续达标后用[趋势分化](trend-divergence.md)检查哪些组逆向。怀疑一次水平切换时，用[变点](change-point.md)回溯。预警只使用当时可见信息，改用[动态基线](../anomaly/dynamic-baseline.md)。

## 报告映射

```ava-view
{"type":"line","x":"day","y":"value","labels":{"day":"日期","value":"实测值","recent_mean":"近期均值","prior_mean":"前期均值","recent_days":"近期天数","prior_days":"前期天数","run_days":"同向天数","sustained_flag":"达到持续门槛"},"series":["value","recent_mean","prior_mean"],"changes":[["prior_mean","recent_mean"]],"evidenceColumns":["recent_days","prior_days","run_days","sustained_flag"]}
```

## 图表表达

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "11/13", "value": 970, "group": "每日观测"},
    {"time": "11/13", "value": 970.7, "group": "最近 7 日均值"},
    {"time": "11/13", "value": 982.3, "group": "此前 7 日均值"},
    {"time": "11/14", "value": 1031, "group": "每日观测"},
    {"time": "11/14", "value": 977.1, "group": "最近 7 日均值"},
    {"time": "11/14", "value": 986.4, "group": "此前 7 日均值"},
    {"time": "11/15", "value": 1021, "group": "每日观测"},
    {"time": "11/15", "value": 985.1, "group": "最近 7 日均值"},
    {"time": "11/15", "value": 988.1, "group": "此前 7 日均值"},
    {"time": "11/16", "value": 1011, "group": "每日观测"},
    {"time": "11/16", "value": 994.7, "group": "最近 7 日均值"},
    {"time": "11/16", "value": 979.7, "group": "此前 7 日均值"},
    {"time": "11/17", "value": 1001, "group": "每日观测"},
    {"time": "11/17", "value": 995.7, "group": "最近 7 日均值"},
    {"time": "11/17", "value": 968.6, "group": "此前 7 日均值"},
    {"time": "11/18", "value": 1079, "group": "每日观测"},
    {"time": "11/18", "value": 1010.9, "group": "最近 7 日均值"},
    {"time": "11/18", "value": 970.3, "group": "此前 7 日均值"},
    {"time": "11/19", "value": 1069, "group": "每日观测"},
    {"time": "11/19", "value": 1026, "group": "最近 7 日均值"},
    {"time": "11/19", "value": 973.6, "group": "此前 7 日均值"},
    {"time": "11/20", "value": 1059, "group": "每日观测"},
    {"time": "11/20", "value": 1038.7, "group": "最近 7 日均值"},
    {"time": "11/20", "value": 970.7, "group": "此前 7 日均值"},
    {"time": "11/21", "value": 1049, "group": "每日观测"},
    {"time": "11/21", "value": 1041.3, "group": "最近 7 日均值"},
    {"time": "11/21", "value": 977.1, "group": "此前 7 日均值"},
    {"time": "11/22", "value": 1110, "group": "每日观测"},
    {"time": "11/22", "value": 1054, "group": "最近 7 日均值"},
    {"time": "11/22", "value": 985.1, "group": "此前 7 日均值"},
    {"time": "11/23", "value": 1100, "group": "每日观测"},
    {"time": "11/23", "value": 1066.7, "group": "最近 7 日均值"},
    {"time": "11/23", "value": 994.7, "group": "此前 7 日均值"},
    {"time": "11/24", "value": 1107, "group": "每日观测"},
    {"time": "11/24", "value": 1081.9, "group": "最近 7 日均值"},
    {"time": "11/24", "value": 995.7, "group": "此前 7 日均值"},
    {"time": "11/25", "value": 1097, "group": "每日观测"},
    {"time": "11/25", "value": 1084.4, "group": "最近 7 日均值"},
    {"time": "11/25", "value": 1010.9, "group": "此前 7 日均值"},
    {"time": "11/26", "value": 1158, "group": "每日观测"},
    {"time": "11/26", "value": 1097.1, "group": "最近 7 日均值"},
    {"time": "11/26", "value": 1026, "group": "此前 7 日均值"},
    {"time": "11/27", "value": 1148, "group": "每日观测"},
    {"time": "11/27", "value": 1109.9, "group": "最近 7 日均值"},
    {"time": "11/27", "value": 1038.7, "group": "此前 7 日均值"},
    {"time": "11/28", "value": 1138, "group": "每日观测"},
    {"time": "11/28", "value": 1122.6, "group": "最近 7 日均值"},
    {"time": "11/28", "value": 1041.3, "group": "此前 7 日均值"},
    {"time": "11/29", "value": 1128, "group": "每日观测"},
    {"time": "11/29", "value": 1125.1, "group": "最近 7 日均值"},
    {"time": "11/29", "value": 1054, "group": "此前 7 日均值"},
    {"time": "11/30", "value": 1206, "group": "每日观测"},
    {"time": "11/30", "value": 1140.3, "group": "最近 7 日均值"},
    {"time": "11/30", "value": 1066.7, "group": "此前 7 日均值"}
  ],
  "axisYTitle": "活跃人数（人）",
  "annotations": [
    {"type": "rangeX", "range": ["11/16", "11/30"], "label": "持续上升 · 15 天"},
    {"type": "point", "data": {"time": "11/19", "group": "最近 7 日均值"}, "label": "达到持续标准"}
  ],
  "style": {"palette": ["#A7B3C5", "#225BA7", "#84652F"]}
}
```
`day → time`，绘制日值、`recent_mean`、`prior_mean`，用浅色保留日值，强调近期均值。原生 JSON 省略需要 JavaScript 回调的系列虚线。以 `run_id`、`run_start` 和观测日期用 `rangeX` 标观察到的区间，近期均值上标首个有支持的 `sustained_flag`。已在展示边界达标要说明。缺期按系列断开，表保留未知均值与有效日值，图注交代窗及支持标准。
