# 群体 Lift 分析

## 概述

用同一比较范围给出率差和相对倍数，帮助理解一个群体相对参照高多少。

## 适用场景

明确参照后比较群体表现。

## 数据要求

`segment_outcomes(entity_id VARCHAR, segment VARCHAR, success BOOLEAN)` 每个独立合格实体一行，结果非空且互斥、完整地归组。模板用互斥补集为参照，另给总体背景。两侧有正的最小支持量。

## 分析逻辑

分别算群体和补集成功率，求百分点差与比值。参照率为零时比值未定义，仍可报告率差。

## SQL 模板

DuckDB。设置最小分母。
```sql
WITH segment_outcomes AS (
  SELECT {{entity_id}} AS entity_id, {{segment}} AS segment, CAST({{success}} AS BOOLEAN) AS success
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_support}} AS minimum_support
), grouped AS (
  SELECT segment, COUNT(*) AS group_n, COUNT(*) FILTER (WHERE success) AS group_successes
  FROM segment_outcomes GROUP BY segment
), totals AS (
  SELECT *, SUM(group_n) OVER () AS population_n, SUM(group_successes) OVER () AS population_successes
  FROM grouped
), rates AS (
  SELECT *, population_n - group_n AS reference_n, group_successes * 1.0 / group_n AS group_rate,
         (population_successes - group_successes) * 1.0 / NULLIF(population_n - group_n, 0) AS reference_rate,
         population_successes * 1.0 / population_n AS overall_rate
  FROM totals
)
SELECT r.*, group_rate - reference_rate AS rate_difference,
       100.0 * (group_rate - reference_rate) AS difference_percentage_points,
       CASE WHEN reference_rate > 0 THEN group_rate / reference_rate END AS lift,
       group_n >= p.minimum_support AND reference_n >= p.minimum_support AS sufficient_screening_support
FROM rates r CROSS JOIN params p
ORDER BY sufficient_screening_support DESC, ABS(rate_difference) DESC NULLS LAST, segment NULLS LAST;
```

## 图表表达

```gpt-vis
{
  "type": "bar",
  "data": [
    {"category": "高频会员 · 1.57×", "value": 26.2, "group": "高于其余会员"},
    {"category": "沉睡会员 · 0.55×", "value": -24.2, "group": "低于其余会员"},
    {"category": "轻度会员 · 0.82×", "value": -9.6, "group": "低于其余会员"},
    {"category": "常规会员 · 1.20×", "value": 9.5, "group": "高于其余会员"},
    {"category": "新注册 · 0.91×", "value": -4.5, "group": "低于其余会员"}
  ],
  "axisYTitle": "续订率差（百分点）",
  "style": {"palette": ["#225ba7", "#b82b70"]}
}
```
带符号条形画 `difference_percentage_points`，按其方向着色。参照率为正时另附 `lift`。证据保留两侧率与分母，倍数未定义时直接省略。

## 解读

核对合计与 0–1 范围。写明参照；用总体时说明它包含该群体。相对倍数大时检查绝对差和基数。

## 限制

小参照率会夸大倍数，人群和结果流行率随时期改变。

## 后续分析

用[群体稳定性](references/analysis/methods/segment/segment-stability.md)和[辛普森悖论检查](references/analysis/methods/association/simpsons-paradox.md)进一步验证。
