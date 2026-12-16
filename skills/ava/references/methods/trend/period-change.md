# 相邻期间的增量与增速

比较每一期与上一期的差异。要看增长最快与增加最多是否发生在同一期，分别比较增速和增量，保留所有并列期。

## 适用场景

用于一个或多个同频序列。只比较两个指定窗口时可以直接用[两期变化](significant-change.md)。分析整段的波动、回撤与恢复时，另看[正值多序列](trajectories.md)。

## 数据要求

先汇总到每个对象每期一行。series 是稳定的对象键，单序列可以传 SQL 常量 `'总体'`。period 必须是连续日历的整数序号，例如年、从固定起点算出的月序号或已核对的交易日序号。不要用观测行号代替日历。value 取同单位的有限数值，未知时保留空值。

start_period 和 end_period 都包含在内。若要计算首个报告期的增速，输入范围向前多取一期。先核实范围和对象数，结果行数为范围内出现过的对象数乘期数。全期缺席的对象需要独立名单。

例如对一张已经按年汇总的表，参数可写为下列内容。表名和字段按实际 schema 替换。

```json
{"source_relation":"data","series":"area","period":"year_index","value":"amount","start_period":2021,"end_period":2025}
```

## SQL 模板

```sql
WITH observations AS (
  SELECT {{series}} AS entity, {{period}} AS period_index, {{value}} AS observed
  FROM {{source_relation}}
), params AS (
  SELECT {{start_period}} AS first_index, {{end_period}} AS last_index
), cells AS (
  SELECT entity, period_index, MAX(observed) AS level_value, COUNT(*) AS records
  FROM observations CROSS JOIN params
  WHERE period_index BETWEEN first_index AND last_index
  GROUP BY entity, period_index
), calendar AS (
  SELECT tick AS period_index
  FROM params, generate_series(first_index::BIGINT, last_index::BIGINT) AS dates(tick)
), aligned AS (
  SELECT e.entity, c.period_index, m.level_value, COALESCE(m.records, 0) AS records
  FROM (SELECT DISTINCT entity FROM cells) e CROSS JOIN calendar c
  LEFT JOIN cells m ON m.entity = e.entity AND m.period_index = c.period_index
), compared AS (
  SELECT *, LAG(level_value) OVER (PARTITION BY entity ORDER BY period_index) AS previous_value
  FROM aligned
)
SELECT (first_index < last_index AND first_index = trunc(first_index) AND last_index = trunc(last_index)
        AND NOT EXISTS (SELECT 1 FROM observations WHERE period_index IS NULL OR NOT isfinite(period_index)
                        OR period_index <> trunc(period_index))) IS TRUE AS ok_calendar,
       (entity IS NOT NULL AND records <= 1 AND (level_value IS NULL OR isfinite(level_value))) IS TRUE AS ok_cell,
       entity, period_index::VARCHAR AS period, records, previous_value, level_value,
       level_value - previous_value AS increment,
       CASE WHEN previous_value > 0 THEN (level_value - previous_value) / previous_value * 100 END AS growth_pct
FROM compared CROSS JOIN params
ORDER BY period_index, entity
```

## 判读与复验

先补齐日历，再逐组取前一期。records 为零表示缺行，为一且指标为空表示已记录但值未知。两者都让相邻两侧的增量和增速留空。基数为零或负数时仍可读绝对增量。核对完整序列各期增量之和与首尾之差，遇到缺口只在连续可比区间内对账。选择极值时注明有效比较对数。

## 报告映射

```ava-view
{"type":"line","x":"period","y":"level_value","group":"entity","labels":{"entity":"对象","period":"期序","records":"记录数","level_value":"当期值","previous_value":"上期值","increment":"增量","growth_pct":"增速（%）"},"changes":[["previous_value","level_value"]],"evidenceColumns":["records","previous_value","increment","growth_pct"]}
```

## 图表表达

```gpt-vis
{"type":"line","data":[{"time":"2023","value":100,"group":"甲"},{"time":"2024","value":120,"group":"甲"},{"time":"2025","value":130,"group":"甲"}]}
```
