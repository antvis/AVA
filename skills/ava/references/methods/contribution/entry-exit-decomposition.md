# 新增流失存量分解

将可加指标的变化分为仅本期出现、仅基期出现和两期都出现的实体贡献。

## 适用场景

检查用户、门店、产品或账户的流入流出与持续对象的变化。

## 数据要求

- `entity_facts(period VARCHAR, entity_id VARCHAR, amount DOUBLE)`：完整可比两期，实体键稳定且非空，金额非空可加。
- 至少一个合格记录就算有出现，包含金额为零的记录。确认缺席代表没有合格活动；两窗出现状态和生命周期定义分别确认。

## 分析逻辑

先分别汇总实体，再按出现情况分类并汇总带符号差值。仅本期值减仅基期值，加持续对象差值，为整体变化。

## 限制

迟报和 ID 变化会制造假进出；生命周期通常需要更长历史。

## SQL 模板

DuckDB。
```sql
WITH entity_facts AS (
  SELECT CASE {{period}} WHEN {{baseline_period}} THEN 'baseline'
                    WHEN {{current_period}} THEN 'current' END AS period,
         {{entity_id}} AS entity_id, {{amount}} AS raw_amount
  FROM {{source_relation}}
), scoped AS (
  SELECT entity_id, period, raw_amount, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount
  FROM entity_facts
  WHERE period IN ('baseline', 'current')
), totals AS (
  SELECT COALESCE(SUM(amount) FILTER (WHERE period = 'baseline'), 0) AS baseline_total,
         COALESCE(SUM(amount) FILTER (WHERE period = 'current'), 0) AS current_total
  FROM scoped
), entities AS (
  SELECT entity_id,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM scoped GROUP BY entity_id
), labeled AS (
  SELECT *, CASE WHEN baseline_rows = 0 THEN 'current_only'
                 WHEN current_rows = 0 THEN 'baseline_only' ELSE 'existing' END AS population_class
  FROM entities
), components AS (
  SELECT population_class, COUNT(*) AS entities, SUM(baseline_value) AS baseline_value,
         SUM(current_value) AS current_value, SUM(current_value - baseline_value) AS contribution
  FROM labeled GROUP BY population_class
), classes(step_order, population_class) AS (
  VALUES (1, 'current_only'), (2, 'baseline_only'), (3, 'existing')
), complete AS (
  SELECT k.*, COALESCE(c.entities, 0) AS entities,
         COALESCE(c.baseline_value, 0) AS baseline_value,
         COALESCE(c.current_value, 0) AS current_value,
         COALESCE(c.contribution, 0) AS contribution
  FROM classes k LEFT JOIN components c USING (population_class)
)
SELECT ((SELECT count(*) FILTER (WHERE (entity_id IS NOT NULL AND amount = raw_amount) IS NOT TRUE) = 0 FROM scoped)
             AND (SELECT count(DISTINCT period) = 2 FROM scoped)
             AND current_total - baseline_total = sum(contribution) OVER ()) IS TRUE AS ok_balance,
       c.*, t.*,
       current_total - baseline_total AS net_change,
       current_total - baseline_total - SUM(contribution) OVER () AS reconciliation_residual
FROM complete c CROSS JOIN totals t
ORDER BY step_order;
```
固定返回三类，核实空类使用零。若需单行汇总，可用 `MAX(entities) FILTER (WHERE population_class = 'current_only') AS entry_n` 一类一次，图和摘要引用同一结果。

## 判读与复验

若新增与退出同时升高，先查标识迁移，再延长回看窗区分首次出现与沉默后回归。仅有两期时用“本期独有”和“基期独有”。

对齐类人数与并集、数值与两期独立总量。退出负贡献实体可能提高总量。要写拉新或流失时复核资格与所需回看期。

## 后续分析

查持续对象的[因素拆解](factor-decomposition.md)，或用[群体稳定性](../segment/segment-stability.md)与更多观察期复核。

## 报告映射

```ava-view
{"type":"waterfall","start":"baseline_total","end":"current_total","labels":{"baseline_total":"基期合计","current_total":"本期合计","population_class":"成员类型","contribution":"贡献量","net_change":"净变化","baseline_value":"基期值","current_value":"本期值","entities":"成员数"},"x":"population_class","y":"contribution","changes":[["baseline_total","current_total"],["baseline_value","current_value"]],"evidenceColumns":["population_class","entities","baseline_value","current_value"],"caption":"各类成员的净贡献","companions":[{"caption":"各类成员的数量","type":"column","x":"population_class","y":"entities"}]}
```

## 图表表达

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "销售额（万元）",
  "data": [
    {"category": "基期", "value": 125},
    {"category": "新增 · 37 人", "value": 35},
    {"category": "流失 · 28 人", "value": -24},
    {"category": "存量变化 · 134 人", "value": 11},
    {"category": "本期", "isTotal": true}
  ]
}
```
从 `baseline_total` 起画，按 `step_order` 使用带符号的 `contribution`，分类人数标 `entities`，末项使用计算后的总计。对账 `current_total`、`net_change`。缺期保留未知。
