# 两段增量的变化归因

总体仍在增长，但增量变小了。哪些组贡献了放缓，哪些组抵消了它？

## 适用场景

比较相邻等长时段的绝对增量。例如用 2004、2014、2024 年末人口，拆解后十年比前十年少增的人数。只比较两期水平用[变化贡献](change-contribution.md)。

## 数据要求

- 每个分组在三个端点各有一个可加、同口径的值。期间用等距整数序号，如年份或连续月份编号。分组互斥且覆盖总体，总计行单独核对。
- 存量取同一时点的快照，流量先汇总为可比的完整期间。金额优先用整数最小单位。缺失组、重复快照或口径变动应先核实。

## 分析逻辑

先算中点减起点、终点减中点。后段增量减前段增量就是该组贡献。各组贡献之和应等于总体的两段增量之差。

## 限制

负贡献可能表示仍在增长但增量缩小。增量差与增速变化可能方向不同。比率及跨组重复计数不能直接相加。

## SQL 模板

DuckDB。用 `start_period`、`middle_period`、`end_period` 指定三个期间序号。

```sql
WITH points AS (
  SELECT {{period}} AS p, {{segment}} AS segment, {{amount}} AS raw_value
  FROM {{source_relation}}
), selected AS (
  SELECT *, TRY_CAST(raw_value::VARCHAR AS DECIMAL(38,18)) AS v
  FROM points WHERE p IN ({{start_period}}, {{middle_period}}, {{end_period}})
), endpoints AS (
  SELECT segment,
         MAX(v) FILTER (WHERE p = {{start_period}}) AS first_value,
         MAX(v) FILTER (WHERE p = {{middle_period}}) AS mid_value,
         MAX(v) FILTER (WHERE p = {{end_period}}) AS last_value,
         COUNT(*) = 3 AND COUNT(DISTINCT p) = 3 AND COUNT(*) FILTER (WHERE v = raw_value) = 3
           AND segment IS NOT NULL AND TRIM(segment::VARCHAR) <> '' AS valid
  FROM selected GROUP BY segment
), checked AS (
  SELECT *, BOOL_AND(valid) OVER () AND {{start_period}} < {{middle_period}}
         AND {{middle_period}} - {{start_period}} = {{end_period}} - {{middle_period}} AS complete
  FROM endpoints
), gains AS (
  SELECT *, CASE WHEN complete THEN mid_value - first_value END AS earlier_gain,
            CASE WHEN complete THEN last_value - mid_value END AS later_gain
  FROM checked
), totals AS (
  SELECT *, later_gain - earlier_gain AS contribution,
         SUM(earlier_gain) OVER () AS earlier_total, SUM(later_gain) OVER () AS later_total
  FROM gains
)
SELECT segment, first_value, mid_value, last_value, earlier_gain, later_gain, contribution,
       earlier_total, later_total, later_total - earlier_total AS gain_change,
       (complete AND SUM(contribution) OVER () = later_total - earlier_total) IS TRUE AS ok_balance
FROM totals ORDER BY ABS(contribution) DESC, segment;
```

## 判读与复验

先与独立总体逐个端点对账，核对成员名单。整组缺失无法从现有行判断。空结果或 ok_balance 未通过时停止归因。正负贡献相抵时保留两侧的量，不用接近零的净变化作分母。

## 后续分析

回看逐期路径。若差异主要来自中点的短期冲击，换相邻端点复算后再判断是否持续。

## 报告映射

```ava-view
{"type":"waterfall","start":"earlier_total","end":"later_total","x":"segment","y":"contribution","caption":"各组对增量变化的贡献","labels":{"segment":"分组","first_value":"起点值","mid_value":"中点值","last_value":"终点值","earlier_gain":"前段增量","later_gain":"后段增量","contribution":"增量变化贡献","earlier_total":"前段总增量","later_total":"后段总增量","gain_change":"总增量变化"},"changes":[["earlier_gain","later_gain"],["earlier_total","later_total"]],"evidenceColumns":["segment","earlier_gain","later_gain","contribution"]}
```

## 图表表达

```gpt-vis
{"type":"waterfall","axisYTitle":"新增人数（人）","data":[{"category":"前段增量","value":30},{"category":"甲","value":-15},{"category":"乙","value":5},{"category":"后段增量","isTotal":true}]}
```
