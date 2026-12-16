# 递归下钻分析

在已证实的重要分组内做条件贡献分析。固定父范围，用一个剩余维度划分互斥子组。

## 适用场景

把大范围的发现细化到可进一步调查或采取行动。

## 数据要求

- `metric_facts(event_date DATE, region VARCHAR, product VARCHAR, amount DOUBLE)`，两期完整可比，左闭右开，指标非空可加。
- `region` 和 `selected_region` 绑定父维度及选中的父组，`product` 绑定待拆解的子维度。保留下钻链中全部父条件。
- 验证覆盖及零活动语义后再给缺席子组填零；未知分类单列。对账前保留小组及下降组。

## 分析逻辑

固定父条件，算该范围内各组差值并与独立的父组变化对账，再决定沿哪一条线深入。

## 限制

多个维度的路径可能交叠。解释对层级敏感时，用其他分区复核。

## SQL 模板

DuckDB，`min_parent_net_for_share` 为原单位的正数量级阈值。
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{region}} AS region, {{product}} AS product,
         {{amount}} AS raw_amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{selected_region}} AS VARCHAR) AS selected_region,
         CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end,
         {{min_parent_net_for_share}} AS raw_threshold,
         TRY_CAST(raw_threshold::VARCHAR AS DECIMAL(38,18)) AS min_parent_net_for_share
), scoped AS (
  SELECT f.product, f.raw_amount, TRY_CAST(f.raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE f.region IS NOT DISTINCT FROM p.selected_region
    AND ((f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
      OR (f.event_date >= p.current_start AND f.event_date < p.current_end))
), parent_totals AS (
  SELECT SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_amount,
         SUM(amount) FILTER (WHERE period = 'current') AS current_amount
  FROM scoped
), parent AS (
  SELECT COALESCE(current_amount, 0) - COALESCE(baseline_amount, 0) AS parent_delta
  FROM parent_totals
), children AS (
  SELECT product,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM scoped
  GROUP BY product
), changes AS (
  SELECT *, current_value - baseline_value AS delta FROM children
)
SELECT (baseline_rows > 0 AND current_rows > 0 AND p.min_parent_net_for_share > 0
             AND p.baseline_start < p.baseline_end AND p.baseline_end <= p.current_start AND p.current_start < p.current_end
             AND p.raw_threshold = p.min_parent_net_for_share
             AND (SELECT count(*) = count(*) FILTER (WHERE amount = raw_amount) FROM scoped)
             AND parent_delta = sum(delta) OVER ()) IS TRUE AS ok_parent,
       c.*, a.parent_delta,
       CASE WHEN ABS(a.parent_delta) >= p.min_parent_net_for_share
            THEN c.delta / NULLIF(a.parent_delta, 0) END AS parent_net_share,
       ABS(c.delta) / NULLIF(SUM(ABS(c.delta)) OVER (), 0) AS parent_movement_share,
       a.parent_delta - SUM(c.delta) OVER () AS reconciliation_residual
FROM changes c CROSS JOIN parent a CROSS JOIN params p
ORDER BY ABS(c.delta) DESC, c.product NULLS LAST;
```
后续每层把父条件（含空键）写入 `scoped`；差值在分组后另一个 CTE 计算，避免与连接输入的同名列冲突。

## 判读与复验

下钻后若子组对不上父组，先排查继承条件、未分组项和连接基数。

报告完整路径和贡献分母（父组或整体）。纳入空类与新进／消失类别。业务相关性和支持量决定下一层；当差额不影响决策、支持不足或已找到行动点时收束。记录数与独立人数及显著性分别判断。

## 后续分析

若同一产品在不同渠道方向相反，固定父条件进入[多维贡献](multidimensional-contribution.md)。若单个产品已主导变化，检查其量价[因素拆解](factor-decomposition.md)。

## 报告映射

```ava-view
{"type":"bar","x":"product","y":"delta","labels":{"product":"子组","delta":"增减量","baseline_value":"基期值","current_value":"本期值","parent_net_share":"父组净变动占比（%）","parent_movement_share":"父组绝对变动占比（%）"},"changes":[["baseline_value","current_value"]],"scale100":["parent_net_share","parent_movement_share"],"evidenceColumns":["baseline_value","current_value","parent_movement_share","parent_net_share"],"caption":"各子组的增减量","companions":[{"caption":"两期规模对比","type":"column","x":"product","y":"baseline_value","legend":{"baseline_value":"基期","current_value":"本期"},"series":["baseline_value","current_value"]}]}
```

## 图表表达

```gpt-vis
{
  "type": "bar",
  "data": [
    {"category": "地区 · 华东", "value": -18.48, "group": "下降"},
    {"category": "地区 · 华北", "value": -7.38, "group": "下降"},
    {"category": "地区 · 西部", "value": 10.91, "group": "上升"},
    {"category": "地区 · 华南", "value": 11.07, "group": "上升"},
    {"category": "华东 › 线上商城", "value": -14.81, "group": "下降"},
    {"category": "华东 › 合作渠道", "value": -2.94, "group": "下降"},
    {"category": "华东 › 直营门店", "value": -0.73, "group": "下降"}
  ],
  "axisYTitle": "销售额变动（万元）",
  "style": {"palette": ["#b82b70", "#225ba7"]},
  "annotations": [{"type": "highlight", "data": [{"category": "地区 · 华东"}, {"category": "华东 › 线上商城"}]}]
}
```
用 `delta` 作带符号条形，类目加上维度或父路径，颜色区分正负，`highlight` 标已核实的分支。父与直系子代表不同层次的同一金额，分别读；保留余下分支和支持量。
