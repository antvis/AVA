# 季节性分析

比较已知周期中相同位置的水平，并核对高低差异能否跨周期复现。例如按年对齐月份、按周对齐星期或按日对齐小时。若问题是某次偏离是否罕见，再用[动态基线](../anomaly/dynamic-baseline.md)。

## 数据要求

每个 series、cycle 和 slot 至多一行。series 是对象，cycle 是一个完整周期的标识，slot 是周期内 1 到 slots 的整数位置。slots 是已知周期的长度，至少为 2。value 是已按同一口径汇总的可比数值，缺测留空。核实日历、时区、不同位置的暴露时长和覆盖。一个周期完全缺席时须先据日历补出该周期的空记录。

## SQL 模板

DuckDB。先核实每个周期各位置都有有效观测。完整周期等权参与比较，位置偏差为该位置观测减去所在周期的均值。部分周期只用于报告覆盖。

```sql
WITH cells AS (
  SELECT {{series}} AS entity, {{cycle}} AS cycle_id, {{slot}} AS phase, {{value}} AS level_value
  FROM {{source_relation}}
), params AS (
  SELECT {{slots}} AS span
), cycles AS (
  SELECT entity, cycle_id, count(*) = count(DISTINCT phase) AND entity IS NOT NULL
         AND cycle_id IS NOT NULL AND bool_and(phase BETWEEN 1 AND span AND phase = trunc(phase)
             AND (level_value IS NULL OR isfinite(level_value))) AS valid_cycle,
         count(level_value) = span AS complete, avg(level_value) AS cycle_mean
  FROM cells CROSS JOIN params GROUP BY entity, cycle_id, span
), coverage AS (
  SELECT entity, bool_and(valid_cycle) AS valid_input,
         count(*) AS observed_cycles, countif(complete) AS complete_cycles
  FROM cycles GROUP BY entity
), profile AS (
  SELECT entity, phase, avg(level_value) AS mean_value, median(level_value) AS median_value,
         avg(level_value - cycle_mean) AS mean_deviation, countif(level_value > cycle_mean) AS above_mean
  FROM cells JOIN cycles USING (entity, cycle_id)
  WHERE complete GROUP BY entity, phase
)
SELECT (valid_input AND span >= 2 AND span = trunc(span)) IS TRUE AS ok_calendar,
       c.entity, s.phase, observed_cycles, complete_cycles,
       mean_value, median_value, mean_deviation, above_mean
FROM coverage c CROSS JOIN params CROSS JOIN generate_series(1, span::BIGINT) AS s(phase)
LEFT JOIN profile p ON p.entity = c.entity AND p.phase = s.phase
ORDER BY c.entity, s.phase;
```

## 判读与复验

- 报告完整周期数与观察到的周期数。无完整周期时各位置估计为空。只有一个完整周期时只能描述该次形状。缺测集中于特定时段时，完整周期可能缺乏代表性。
- 查看位置均值、中位数及高于本周期均值的次数。每个对象各位置的平均偏差之和应接近零。将周期分成前后两段复算，检查峰值位置和差异方向是否稳定。
- 周期内长期趋势、节假日或构成变化也可能产生差异。必要时先去趋势或分层。此方法用于描述已知周期，不能据此断言发现未知频率、独立显著性或未来表现。

## 报告映射

```ava-view
{"type":"table","columns":["entity","phase","observed_cycles","complete_cycles","mean_value","median_value","mean_deviation","above_mean"],"labels":{"entity":"对象","phase":"周期内位置","observed_cycles":"观测周期数","complete_cycles":"完整周期数","mean_value":"位置均值","median_value":"位置中位数","mean_deviation":"相对周期均值的平均偏差","above_mean":"高于周期均值的次数"}}
```

## 图表表达

可按周期内位置顺序画均值曲线，保留未观测的位置，在底表列出覆盖。

```gpt-vis
{"type":"line","data":[{"time":"1","value":10},{"time":"2","value":14},{"time":"3","value":12}]}
```
