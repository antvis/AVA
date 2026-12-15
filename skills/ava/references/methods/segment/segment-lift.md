# 群体 Lift 分析

用同一比较范围给出率差和相对倍数，帮助理解一个群体相对参照高多少。

## 适用场景

明确参照后比较群体表现。

## 数据要求

`segment_outcomes(entity_id VARCHAR, segment VARCHAR, success BOOLEAN)` 每个独立合格实体一行，结果非空且互斥、完整地归组。模板用互斥补集为参照，另给总体背景。两侧有正的最小支持量。

## 分析逻辑

分别算群体和补集成功率，求百分点差与比值。参照率为零时比值未定义，仍可报告率差。

## 限制

小参照率会夸大倍数，人群和结果流行率随时期改变。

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
SELECT ((SELECT count(*) = count(DISTINCT entity_id) AND count(*) = count(success) FROM segment_outcomes)
             AND p.minimum_support > 0 AND isfinite(p.minimum_support)
             AND group_n + reference_n = population_n AND group_successes BETWEEN 0 AND group_n) IS TRUE AS ok_population,
       r.*, group_rate - reference_rate AS rate_difference,
       100.0 * (group_rate - reference_rate) AS difference_percentage_points,
       CASE WHEN reference_rate > 0 THEN group_rate / reference_rate END AS lift,
       group_n >= p.minimum_support AND reference_n >= p.minimum_support AS sufficient_screening_support
FROM rates r CROSS JOIN params p
ORDER BY sufficient_screening_support DESC, ABS(rate_difference) DESC NULLS LAST, segment NULLS LAST;
```

## 判读与复验

高倍数与小绝对差并存时，同时核查基准率、分母和实际影响人数。两侧支持未达标时，标出样本量，仅呈现描述性差异，避免从筛选结果直接推断增益。

核对合计与 0–1 范围。写明参照；用总体时说明它包含该群体。相对倍数大时检查绝对差和基数。

## 后续分析

用[群体稳定性](segment-stability.md)和[辛普森悖论检查](../association/simpsons-paradox.md)进一步验证。

## 报告映射

默认图以其余合格对象为对照。任一侧样本不足时，图前列出相关群体和两侧样本量，底表保留全部群体及达标状态。

```ava-view
{"type":"bar","x":"segment","y":"difference_percentage_points","labels":{"segment":"群体","difference_percentage_points":"相对对照组的差距（个百分点）","group_rate":"群体成功率（%）","reference_rate":"对照组成功率（%）","overall_rate":"总体成功率（%）","rate_difference":"群体与对照组率差（个百分点）","group_n":"群体样本量","reference_n":"对照样本量","sufficient_screening_support":"样本量达标","lift":"相对倍数"},"scale100":["group_rate","reference_rate","overall_rate","rate_difference"],"evidenceColumns":["group_n","reference_n","sufficient_screening_support","group_rate","reference_rate","lift"],"caption":"相对对照的率差","companions":[{"caption":"各群体的样本量","type":"column","x":"segment","y":"group_n"}]}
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
