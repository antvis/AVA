# 趋势分化分析

在同一区间比较总体与分组路径，找方向相反的对象和首末相似但中间走势不同的对象。

## 适用场景

检查总体走势能否代表地区、产品或渠道。

## 数据要求

- `series_daily(day DATE, series VARCHAR, is_overall BOOLEAN, value DOUBLE)` 每日每系列唯一，键稳定非空，单位相同。恰有一个总体系列，另查预期系列集合。
- 总体取合格全集；日比率从总成功数和总分母重算。用共同左闭右开区间，设观测数下限和每天原单位的斜率阈值。
- 区间日值必须齐全。基期指数比较需共同起点且各组起点为正。

## 分析逻辑

对完整系列按经过天数拟合描述性最小二乘斜率，低于绝对阈值为平。比较方向，结合真实水平与组间差距决定下钻。

## 限制

斜率概括整个区间，分化可能受规模、非线性、病例构成和选窗影响。统计交互效应需另检验。

## SQL 模板

DuckDB。在 `params` 中设置共同观察窗与阈值。
```sql
WITH series_daily AS (
  SELECT CAST({{day}} AS DATE) AS day, {{series}} AS series,
         CAST({{is_overall}} AS BOOLEAN) AS is_overall, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{start_date}} AS DATE) AS start_date, CAST({{end_date}} AS DATE) AS end_date,
         {{minimum_days}} AS minimum_days, {{minimum_slope}} AS minimum_slope
), scoped AS (
  SELECT d.*, DATE_DIFF('day', p.start_date, d.day) AS day_index
  FROM series_daily d CROSS JOIN params p
  WHERE d.day >= p.start_date AND d.day < p.end_date
), stats AS (
  SELECT series, is_overall, COUNT(*) AS scoped_rows,
         COUNT(DISTINCT day) FILTER (WHERE value IS NOT NULL) AS observed_days,
         MIN(day) AS first_day, MAX(day) AS last_day,
         ARG_MIN(value, day) AS first_value, ARG_MAX(value, day) AS last_value,
         REGR_SLOPE(value, day_index) AS raw_slope
  FROM scoped GROUP BY series, is_overall
), coverage AS (
  SELECT s.*, observed_days = DATE_DIFF('day', p.start_date, p.end_date)
                 AND scoped_rows = observed_days AS complete_calendar
  FROM stats s CROSS JOIN params p
), scored AS (
  SELECT c.*, CASE WHEN complete_calendar AND observed_days >= GREATEST(p.minimum_days, 2)
                   THEN raw_slope END AS daily_slope
  FROM coverage c CROSS JOIN params p
), directions AS (
  SELECT s.*, CASE WHEN daily_slope IS NULL THEN NULL
                   WHEN daily_slope >= p.minimum_slope THEN 1
                   WHEN daily_slope <= -p.minimum_slope THEN -1 ELSE 0 END AS direction,
         COUNT(*) FILTER (WHERE is_overall) OVER () AS overall_rows,
         MAX(daily_slope) FILTER (WHERE is_overall) OVER () AS overall_daily_slope
  FROM scored s CROSS JOIN params p
)
SELECT ((SELECT count(*) = count(DISTINCT (series, day)) AND count(*) = count(*) FILTER (WHERE series IS NOT NULL AND day IS NOT NULL) FROM series_daily) AND overall_rows = 1) IS TRUE AS ok_series,
       d.*,
       CASE WHEN complete_calendar AND first_value > 0 THEN 100.0 * last_value / first_value END AS endpoint_index,
       CASE WHEN is_overall THEN 'overall'
            WHEN overall_rows <> 1 OR overall_daily_slope IS NULL OR direction IS NULL THEN 'insufficient_support'
            WHEN direction = 1 AND overall_daily_slope <= -p.minimum_slope
              OR direction = -1 AND overall_daily_slope >= p.minimum_slope THEN 'opposite_direction'
            WHEN direction <> 0 AND ABS(overall_daily_slope) < p.minimum_slope THEN 'segment_moving_overall_flat'
            WHEN direction = 0 AND ABS(overall_daily_slope) >= p.minimum_slope THEN 'segment_flat_overall_moving'
            ELSE 'same_direction_or_flat' END AS comparison_status
FROM directions d CROSS JOIN params p
ORDER BY is_overall DESC, daily_slope DESC NULLS LAST, series;
```

## 判读与复验

分组和总体反向时检查成员覆盖和权重，再看共同区间的斜率。

比较斜率方向和大小后，回到原路径核对急转、离群与初始水平。同窗口与总体人群须一致；加总指标中反向分组的影响可能被其他分组抵消。

## 后续分析

- [变化贡献](../contribution/change-contribution.md)
- [结构效应](../contribution/structural-effect.md)

## 报告映射

```ava-view
{"type":"table","columns":["series","observed_days","first_value","last_value","daily_slope","comparison_status"],"labels":{"series":"序列","observed_days":"观测天数","first_value":"期初值","last_value":"期末值","daily_slope":"日斜率","comparison_status":"趋势判断"}}
```

## 图表表达

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "11/01", "value": 100, "group": "整体"},
    {"time": "11/01", "value": 100, "group": "华东"},
    {"time": "11/01", "value": 100, "group": "华南"},
    {"time": "11/01", "value": 100, "group": "华北"},
    {"time": "11/02", "value": 101.5, "group": "整体"},
    {"time": "11/02", "value": 99.5, "group": "华东"},
    {"time": "11/02", "value": 104, "group": "华南"},
    {"time": "11/02", "value": 101.7, "group": "华北"},
    {"time": "11/03", "value": 103.8, "group": "整体"},
    {"time": "11/03", "value": 96.2, "group": "华东"},
    {"time": "11/03", "value": 111.3, "group": "华南"},
    {"time": "11/03", "value": 107.6, "group": "华北"},
    {"time": "11/04", "value": 106.1, "group": "整体"},
    {"time": "11/04", "value": 92.9, "group": "华东"},
    {"time": "11/04", "value": 118.7, "group": "华南"},
    {"time": "11/04", "value": 113.4, "group": "华北"},
    {"time": "11/05", "value": 108.4, "group": "整体"},
    {"time": "11/05", "value": 94.8, "group": "华东"},
    {"time": "11/05", "value": 126, "group": "华南"},
    {"time": "11/05", "value": 110.1, "group": "华北"},
    {"time": "11/06", "value": 110.6, "group": "整体"},
    {"time": "11/06", "value": 91.4, "group": "华东"},
    {"time": "11/06", "value": 133.3, "group": "华南"},
    {"time": "11/06", "value": 116, "group": "华北"},
    {"time": "11/07", "value": 112.9, "group": "整体"},
    {"time": "11/07", "value": 88.1, "group": "华东"},
    {"time": "11/07", "value": 140.7, "group": "华南"},
    {"time": "11/07", "value": 121.8, "group": "华北"},
    {"time": "11/08", "value": 115.2, "group": "整体"},
    {"time": "11/08", "value": 84.8, "group": "华东"},
    {"time": "11/08", "value": 148, "group": "华南"},
    {"time": "11/08", "value": 127.7, "group": "华北"},
    {"time": "11/09", "value": 117.5, "group": "整体"},
    {"time": "11/09", "value": 86.7, "group": "华东"},
    {"time": "11/09", "value": 155.3, "group": "华南"},
    {"time": "11/09", "value": 124.4, "group": "华北"},
    {"time": "11/10", "value": 119.8, "group": "整体"},
    {"time": "11/10", "value": 83.3, "group": "华东"},
    {"time": "11/10", "value": 162.7, "group": "华南"},
    {"time": "11/10", "value": 130.3, "group": "华北"},
    {"time": "11/11", "value": 122.1, "group": "整体"},
    {"time": "11/11", "value": 80, "group": "华东"},
    {"time": "11/11", "value": 170, "group": "华南"},
    {"time": "11/11", "value": 136.1, "group": "华北"},
    {"time": "11/12", "value": 122.1, "group": "整体"},
    {"time": "11/12", "value": 76.7, "group": "华东"},
    {"time": "11/12", "value": 177.3, "group": "华南"},
    {"time": "11/12", "value": 132.8, "group": "华北"},
    {"time": "11/13", "value": 126.7, "group": "整体"},
    {"time": "11/13", "value": 78.6, "group": "华东"},
    {"time": "11/13", "value": 184.7, "group": "华南"},
    {"time": "11/13", "value": 138.7, "group": "华北"},
    {"time": "11/14", "value": 129, "group": "整体"},
    {"time": "11/14", "value": 75.2, "group": "华东"},
    {"time": "11/14", "value": 192, "group": "华南"},
    {"time": "11/14", "value": 144.5, "group": "华北"}
  ],
  "axisYTitle": "订单量指数（11/01 = 100）",
  "annotations": [
    {"type": "thresholdY", "threshold": 100, "label": "基期 = 100"},
    {"type": "last", "data": {"group": "整体"}, "label": "整体 129.0", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "华东"}, "label": "华东 75.2", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "华南"}, "label": "华南 192.0", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "华北"}, "label": "华北 144.5", "style": {"dimOpacity": 1}}
  ]
}
```
用与斜率相同范围的日值；`time` 为日期，`group` 为系列，按共同起点指数化到 100；用 `thresholdY` 和 `last` 标基期与选中系列的 `endpoint_index`。图旁给实际量级和单位。按 `comparison_status`、斜率和业务影响筛选，缺失系列另画有效原始段并保留缺期。
