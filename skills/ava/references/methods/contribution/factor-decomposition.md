# 指标因素拆解

对总量 = 数量 × 单位产出做对称分解。两个因素平分交互项。

## 适用场景

用业务认可的乘法关系解释两期总变化。

## 数据要求

- `units` 绑定可加的数量，`revenue` 绑定同粒度的可加总量。图注写明各自的业务含义和单位。以销售额为例，统一币种并确认退款、折让和取消的口径。
- 两期总数量需正且可比。`P = SUM(revenue) / SUM(units)` 同时受单价、折扣和构成影响；拆解成功数时以合格量为数量，单位产出为成功率的小数值。

## 分析逻辑

基期 `Q0, P0` 与本期 `Q1, P1`。数量项为 `(Q1 - Q0) × (P0 + P1) / 2`，单位价值项为 `(P1 - P0) × (Q0 + Q1) / 2`。和为两期指标差，与独立结果对账，未定义因素保留为空。

## 限制

单位和定义不兼容时无法拆解。价格或政策的因果效果需另行识别。

## SQL 模板

DuckDB。比较窗口按时间递增，不能重叠。
```sql
WITH sales_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{units}} AS raw_units, {{revenue}} AS raw_revenue
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), periods AS (
  SELECT 'baseline' AS period UNION ALL SELECT 'current'
), scoped AS (
  SELECT f.raw_units, f.raw_revenue,
         TRY_CAST(f.raw_units::VARCHAR AS DECIMAL(38,18)) AS units,
         TRY_CAST(f.raw_revenue::VARCHAR AS DECIMAL(38,18)) AS revenue,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM sales_facts f CROSS JOIN params p
  WHERE (f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
     OR (f.event_date >= p.current_start AND f.event_date < p.current_end)
), totals AS (
  SELECT p.period, COUNT(s.period) AS fact_rows, SUM(s.units) AS quantity,
         SUM(s.revenue) AS revenue
  FROM periods p LEFT JOIN scoped s ON p.period = s.period
  GROUP BY p.period
), factors AS (
  SELECT *, CASE WHEN quantity > 0 THEN revenue / quantity END AS unit_value FROM totals
), paired AS (
  SELECT MAX(quantity) FILTER (WHERE period = 'baseline') AS q0,
         MAX(quantity) FILTER (WHERE period = 'current') AS q1,
         MAX(unit_value) FILTER (WHERE period = 'baseline') AS p0,
         MAX(unit_value) FILTER (WHERE period = 'current') AS p1,
         MAX(fact_rows) FILTER (WHERE period = 'baseline') AS baseline_rows,
         MAX(fact_rows) FILTER (WHERE period = 'current') AS current_rows,
         MAX(revenue) FILTER (WHERE period = 'baseline') AS revenue0,
         MAX(revenue) FILTER (WHERE period = 'current') AS revenue1
  FROM factors
), effects AS (
  SELECT *, revenue1 - revenue0 AS total_change,
         (q1 - q0) * (p0 + p1) / 2.0 AS quantity_effect,
         (p1 - p0) * (q0 + q1) / 2.0 AS unit_value_effect
  FROM paired
)
SELECT (q0 > 0 AND q1 > 0
             AND (SELECT baseline_start < baseline_end AND baseline_end <= current_start AND current_start < current_end FROM params)
             AND (SELECT count(*) = count(*) FILTER (WHERE units = raw_units AND revenue = raw_revenue) FROM scoped)
             AND abs(total_change - quantity_effect - unit_value_effect) <= 1e-10 * greatest(1, abs(revenue0), abs(revenue1))) IS TRUE AS ok_balance,
       *, total_change - quantity_effect - unit_value_effect AS reconciliation_residual,
       CASE WHEN q0 > 0 AND q1 > 0 THEN 'defined' ELSE 'undefined_quantity' END AS status
FROM effects;
```

## 判读与复验

两项相抵时并列贡献。单位价值上升时，固定各产品基期销量份额重算本期单位价值。若升幅消失，优先解释组合变化，暂缓提价判断。

按精度选择对账容差。多个因素需单独推导，逐步替换法需披露顺序和交互分配。结论表述为已观测变化在恒等式上的分配。

## 后续分析

[递归下钻](recursive-drilldown.md)查看产品或渠道；分析比率的权重变化前，先读[结构效应](structural-effect.md)。

## 报告映射

```ava-view
{"type":"waterfall","start":"revenue0","end":"revenue1","labels":{"revenue0":"基期总量","revenue1":"本期总量","quantity_effect":"数量影响","unit_value_effect":"单位产出影响","total_change":"净变化","q0":"基期数量","q1":"本期数量","p0":"基期单位产出","p1":"本期单位产出"},"steps":["quantity_effect","unit_value_effect"],"changes":[["q0","q1"],["p0","p1"],["revenue0","revenue1"]],"evidenceColumns":["q0","q1","p0","p1"]}
```

## 图表表达

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "销售额（万元）",
  "data": [
    {"category": "基准期", "value": 17},
    {"category": "销量：327 → 103 件", "value": -11.14},
    {"category": "单价：520 → 475 元", "value": -0.97},
    {"category": "对比期", "isTotal": true}
  ]
}
```
`status = 'defined'` 时用 `revenue0`、带符号 `quantity_effect` 与 `unit_value_effect`，结尾总计行 `isTotal: true` 不手填 `value`，与 `revenue1` 及 `reconciliation_residual` 对账。数量和单位价值的前后值用作注释，柱用同单位金额并只在显示时舍入。因素未定义时，呈现已观测的两期金额和限制。
