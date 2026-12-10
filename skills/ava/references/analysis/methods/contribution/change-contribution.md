# 变动贡献分析

## 概述

量化可加指标的变化来自哪些部分，同时保留正负变化。这是算术分解。

## 适用场景

按互斥且覆盖全集的地区、产品、渠道等拆解同一总变化。

## 数据要求

- `metric_facts(event_date DATE, segment VARCHAR, amount DOUBLE)`，模板用 `params` 提供两期完整可比的左闭右开窗口。
- 金额非空且可加，未知分类独立保留。两期覆盖和零活动语义均确认后，某组缺席才可以按零计算。交叠的去重人数、比率需用其他方法。人口、库存等存量按两期对齐的单个端点计算，各窗口只含所比较的快照。

## 分析逻辑

各组本期减基期，与独立总变化对账，分别计算带符号净贡献、绝对变动和下降额占比。

## SQL 模板

DuckDB。
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{segment}} AS segment, {{amount}} AS amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), scoped AS (
  SELECT f.segment, f.amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE (f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
     OR (f.event_date >= p.current_start AND f.event_date < p.current_end)
), by_segment AS (
  SELECT segment,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM scoped
  GROUP BY segment
), changes AS (
  SELECT *, current_value - baseline_value AS delta FROM by_segment
), totals AS (
  SELECT *, SUM(baseline_value) OVER () AS baseline_total,
         SUM(current_value) OVER () AS current_total,
         SUM(delta) OVER () AS net_change,
         SUM(ABS(delta)) OVER () AS absolute_movement,
         SUM(GREATEST(delta, 0)) OVER () AS gross_gains,
         SUM(GREATEST(-delta, 0)) OVER () AS gross_losses
  FROM changes
)
SELECT *, delta / NULLIF(net_change, 0) AS net_contribution_share,
       ABS(delta) / NULLIF(absolute_movement, 0) AS absolute_movement_share,
       GREATEST(-delta, 0) / NULLIF(gross_losses, 0) AS loss_share,
       CASE WHEN baseline_value > 0 THEN delta / baseline_value END AS relative_change
FROM totals
ORDER BY ABS(delta) DESC, segment NULLS LAST;
```

## 图表表达

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "销售额（万元）",
  "data": [
    {"category": "基准期", "value": 442.63},
    {"category": "华东", "value": -18.48},
    {"category": "华南", "value": 11.07},
    {"category": "西部", "value": 10.92},
    {"category": "华北", "value": -7.38},
    {"category": "对比期", "isTotal": true}
  ]
}
```
瀑布图从 `baseline_total` 开始，逐项画互斥分组的带符号 `delta`，必要时把尾部合并为已对账的「其他」。最后用 `isTotal: true` 省略 `value`，核对终值与 `current_total`、各步合计与 `net_change`。柱高使用差值，贡献比例在证据表呈现。

## 解读

截取排名前先验证 `SUM(delta) = current_total - baseline_total`，空结果不足以认定为零。净贡献可以为负或超过 100%；净变化小则展示总增、总减和绝对变动占比。绝对变动占比讲量级、`loss_share` 只讲下降额。不同分区各自与总量对账。

## 限制

多个分区会独立解释同一总变化。描述变化为何发生需额外证据。

## 后续分析

- [递归下钻](references/analysis/methods/contribution/recursive-drilldown.md)
- [因素拆解](references/analysis/methods/contribution/factor-decomposition.md)
- [结构效应](references/analysis/methods/contribution/structural-effect.md)
