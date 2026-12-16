# 结构效应分析

区分总比率变动中各组自身比率的变化与分母权重的迁移。

## 适用场景

比较加权的转化、留存或成功率，当各组水平与构成变化可能同时起作用时使用。

## 数据要求

- `rate_facts(period VARCHAR, segment VARCHAR, successes DOUBLE, eligible DOUBLE)`，计数非空、`eligible >= successes >= 0`，分母可加、组互斥、两期人群可比。
- 每组两期分母须为正。新进或消失组的反事实比率缺少支持时停止该分解；仍可报告总体，或明示共同支持范围后重算。

## 分析逻辑

按合计计数重算组比率 `r` 和分母权重 `w`。组内项为 `SUM((w0+w1)/2 × (r1-r0))`，结构项为 `SUM((r0+r1)/2 × (w1-w0))`；和等于总体差，乘 100 后是百分点。任何必要组缺少支持时保留总体但省略分解。

## 限制

分组方式会改变分配。限制到共同人群时说明覆盖和对总体结论的影响。

## SQL 模板

DuckDB。
```sql
WITH rate_facts AS (
  SELECT CASE {{period}} WHEN {{baseline_period}} THEN 'baseline'
                    WHEN {{current_period}} THEN 'current' END AS period,
         {{segment}} AS segment, {{successes}} AS successes, {{eligible}} AS eligible
  FROM {{source_relation}}
), grouped AS (
  SELECT segment,
         COUNT(*) FILTER (WHERE successes IS NULL OR eligible IS NULL
                          OR NOT isfinite(successes) OR NOT isfinite(eligible)
                          OR successes < 0 OR eligible < successes) AS invalid_rows,
         SUM(CASE WHEN period = 'baseline' THEN successes ELSE 0 END) AS n0,
         SUM(CASE WHEN period = 'baseline' THEN eligible ELSE 0 END) AS d0,
         SUM(CASE WHEN period = 'current' THEN successes ELSE 0 END) AS n1,
         SUM(CASE WHEN period = 'current' THEN eligible ELSE 0 END) AS d1
  FROM rate_facts
  WHERE period IN ('baseline', 'current')
  GROUP BY segment
), rates AS (
  SELECT *, CASE WHEN invalid_rows = 0 THEN n0 / NULLIF(d0, 0) END AS r0,
         CASE WHEN invalid_rows = 0 THEN n1 / NULLIF(d1, 0) END AS r1,
         d0 / NULLIF(SUM(d0) OVER (), 0) AS w0,
         d1 / NULLIF(SUM(d1) OVER (), 0) AS w1,
         SUM(CASE WHEN invalid_rows > 0 OR d0 <= 0 OR d1 <= 0 THEN 1 ELSE 0 END) OVER () AS unsupported_segments,
         CASE WHEN SUM(invalid_rows) OVER () = 0 THEN SUM(n0) OVER () / NULLIF(SUM(d0) OVER (), 0) END AS baseline_overall_rate,
         CASE WHEN SUM(invalid_rows) OVER () = 0 THEN SUM(n1) OVER () / NULLIF(SUM(d1) OVER (), 0) END AS current_overall_rate
  FROM grouped
), effects AS (
  SELECT *, CASE WHEN unsupported_segments = 0 THEN (w0 + w1) / 2.0 * (r1 - r0) END AS within_effect,
         CASE WHEN unsupported_segments = 0 THEN (r0 + r1) / 2.0 * (w1 - w0) END AS mix_effect,
         CASE WHEN unsupported_segments = 0 THEN SUM(w0 * r1) OVER () END AS fixed_weight_rate
  FROM rates
)
SELECT (invalid_rows = 0 AND unsupported_segments = 0
             AND abs(sum(w0) OVER () - 1) <= 1e-10 AND abs(sum(w1) OVER () - 1) <= 1e-10
             AND fixed_weight_rate BETWEEN -1e-10 AND 1 + 1e-10
             AND abs(current_overall_rate - baseline_overall_rate - sum(within_effect + mix_effect) OVER ()) <= 1e-10) IS TRUE AS ok_balance,
       *, SUM(within_effect) OVER () AS total_within_effect,
       SUM(mix_effect) OVER () AS total_mix_effect,
       current_overall_rate - baseline_overall_rate AS overall_rate_change,
       current_overall_rate - baseline_overall_rate
         - SUM(within_effect + mix_effect) OVER () AS reconciliation_residual
FROM effects
ORDER BY segment NULLS LAST;
```

## 判读与复验

独立汇总原始分子、分母，核实组定义、权重和与残差。总体与组内方向相反时，检查人群转向哪些组。用基期权重搭配本期组率计算 `fixed_weight_rate = Σ w0 × r1`，回答“若构成不变，总体率会是多少”。其与基期的差是按旧权重算的组内变化，通常不同于对称分解的组内项，不能混用两套贡献。

若两种分配下主导项不同，披露对权重选择的敏感性。调流会改变人群构成或承载压力时，固定组率只是一种情景。

## 后续分析

分别找影响组内项和结构项的分组。必要时查[辛普森悖论](../association/simpsons-paradox.md)与[新增、流失和存续](entry-exit-decomposition.md)。

## 报告映射

报告使用[计数复核脚本](structural-effect.mjs)独立核对 SQL 的比率、权重和贡献。若还要估算分配方案，按需使用[固定总量再分配](../scenario/reallocation.md)。


```ava-view
{"type":"waterfall","start":"baseline_overall_rate","end":"current_overall_rate","labels":{"baseline_overall_rate":"基期总体率（%）","current_overall_rate":"本期总体率（%）","total_within_effect":"组内变化（个百分点）","total_mix_effect":"结构影响（个百分点）","overall_rate_change":"总体变化（个百分点）","segment":"分组","r0":"基期比率（%）","r1":"本期比率（%）","w0":"基期权重（%）","w1":"本期权重（%）","fixed_weight_rate":"基期权重下的本期总体率（%）","n0":"基期成功数","n1":"本期成功数","d0":"基期合格数","d1":"本期合格数","within_effect":"该组组内贡献（个百分点）","mix_effect":"该组结构贡献（个百分点）"},"steps":["total_within_effect","total_mix_effect"],"axisLabels":{"基期总体率（%）":"基期","组内变化（个百分点）":"组内","结构影响（个百分点）":"结构","本期总体率（%）":"本期"},"unit":"比率（%），变动以百分点计","scale100":["baseline_overall_rate","current_overall_rate","total_within_effect","total_mix_effect","overall_rate_change","r0","r1","w0","w1","fixed_weight_rate","within_effect","mix_effect"],"optional":["fixed_weight_rate"],"changes":[["baseline_overall_rate","current_overall_rate"],["w0","w1"],["r0","r1"],["n0","n1"],["d0","d1"]],"evidenceColumns":["segment","d0","d1","r0","r1","w0","w1"],"companions":[{"caption":"各组在总体中的权重（%）","type":"bar","x":"segment","y":"w0","legend":{"w0":"基期","w1":"本期"},"series":["w0","w1"]},{"caption":"各组自身的比率（%）","type":"column","x":"segment","y":"r0","legend":{"r0":"基期","r1":"本期"},"series":["r0","r1"]}]}
```

## 图表表达

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "转化率（%）；变动为百分点",
  "data": [
    {"category": "基准转化率", "value": 28},
    {"category": "组内表现", "value": 2.18},
    {"category": "群体构成", "value": -10.88},
    {"category": "当前转化率", "isTotal": true}
  ]
}
```
瀑布起点 `baseline_overall_rate × 100` 为百分比水平；两步 `total_within_effect`、`total_mix_effect` 乘 100 为百分点，末行总计无 `value`，与 `current_overall_rate` 和残差对账。分层不足时画总体比率和覆盖。
