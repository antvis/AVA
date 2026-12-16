# 变动贡献分析

量化可加指标的变化来自哪些部分，同时保留正负变化。这是算术分解。

## 适用场景

按互斥且覆盖全集的地区、产品、渠道等拆解同一总变化。

## 数据要求

- `metric_facts(event_date DATE, segment VARCHAR, amount DOUBLE)`，模板用 `params` 提供两期完整可比的左闭右开窗口。
- 金额非空且可加，未知分类独立保留。两期覆盖和零活动语义均确认后，某组缺席才可以按零计算。交叠的去重人数、比率需用其他方法。人口、库存等存量按两期对齐的单个端点计算，各窗口只含所比较的快照。
- 贡献类模板按十进制表示转为 `DECIMAL(38,18)` 后再汇总金额。转换失真或合计溢出时，回到来源调整单位，优先用整数最小单位。净变动为零时，净贡献占比未定义。非零但很小的净额仍需保留。

## 分析逻辑

各组本期减基期，与独立总变化对账，分别计算带符号净贡献、绝对变动和下降额占比。

## 限制

多个分区会独立解释同一总变化。描述变化为何发生需额外证据。

## SQL 模板

DuckDB。比较窗口按时间递增，不能重叠。
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), scoped AS (
  SELECT f.segment, f.raw_amount, TRY_CAST(f.raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE (f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
     OR (f.event_date >= p.current_start AND f.event_date < p.current_end)
), by_segment AS (
  SELECT segment,
         SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_value,
         SUM(amount) FILTER (WHERE period = 'current') AS current_value,
         COUNT(*) FILTER (WHERE amount = raw_amount) = COUNT(*) AND COUNT(DISTINCT period) = 2 AS supported
  FROM scoped
  GROUP BY segment
), changes AS (
  SELECT *, CASE WHEN supported THEN current_value - baseline_value END AS delta,
         BOOL_AND(supported) OVER () AS complete
  FROM by_segment
), totals AS (
  SELECT *, CASE WHEN complete THEN SUM(baseline_value) OVER () END AS baseline_total,
         CASE WHEN complete THEN SUM(current_value) OVER () END AS current_total,
         CASE WHEN complete THEN SUM(delta) OVER () END AS net_change,
         CASE WHEN complete THEN SUM(ABS(delta)) OVER () END AS absolute_movement,
         CASE WHEN complete THEN SUM(GREATEST(delta, 0)) OVER () END AS gross_gains,
         CASE WHEN complete THEN SUM(GREATEST(-delta, 0)) OVER () END AS gross_losses
  FROM changes
)
SELECT (complete AND (SELECT baseline_start < baseline_end AND baseline_end <= current_start AND current_start < current_end FROM params)
             AND current_total - baseline_total = net_change AND net_change = gross_gains - gross_losses) IS TRUE AS ok_balance,
       *, delta / NULLIF(net_change, 0) AS net_contribution_share,
       ABS(delta) / NULLIF(absolute_movement, 0) AS absolute_movement_share,
       GREATEST(-delta, 0) / NULLIF(gross_losses, 0) AS loss_share,
       CASE WHEN baseline_value > 0 THEN delta / baseline_value END AS relative_change
FROM totals
ORDER BY ABS(delta) DESC, segment NULLS LAST;
```

## 判读与复验

净额小而总变动大时，分列正负贡献。换窗口看主导成员是否更替。

两期窗口须非空且不重叠。先查 supported 与 complete。缺任何一侧或有空值时停止整体分解，只有确认的业务零才可在上游补齐。单独对原始总体求两期合计，不能仅用分组窗口合计自证。截取排名前先验证 `SUM(delta) = current_total - baseline_total`，空结果不足以认定为零。净贡献可以为负或超过 100%；净变化小则展示总增、总减和绝对变动占比。绝对变动占比讲量级、`loss_share` 只讲下降额。不同分区各自与总量对账。

## 后续分析

- 贡献集中在少数组时，用[递归下钻](recursive-drilldown.md)锁定父范围，剔除头部成员复算剩余净变动。若方向翻转，分别报告头部与其余群体。
- 持续对象变化明显且有乘法恒等式时做[因素拆解](factor-decomposition.md)。若比较的是加权比率，回到原始分子、分母做[结构效应](structural-effect.md)。

## 报告映射

```ava-view
{"type":"waterfall","start":"baseline_total","end":"current_total","labels":{"baseline_total":"基期合计","current_total":"本期合计","segment":"分组","delta":"变化量","net_change":"净变化","baseline_value":"基期值","current_value":"本期值","net_contribution_share":"净贡献占比（%）","absolute_movement_share":"绝对变动占比（%）","relative_change":"相对增幅（%）","loss_share":"减量占比（%）"},"x":"segment","y":"delta","changes":[["baseline_total","current_total"],["baseline_value","current_value"]],"scale100":["net_contribution_share","absolute_movement_share","relative_change","loss_share"],"evidenceColumns":["segment","baseline_value","current_value","absolute_movement_share","loss_share"],"caption":"各组对净变化的贡献","companions":[{"caption":"两期规模对比","type":"column","x":"segment","y":"baseline_value","legend":{"baseline_value":"基期","current_value":"本期"},"series":["baseline_value","current_value"]}]}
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
瀑布图从 `baseline_total` 开始，逐项画互斥分组的带符号 `delta`，保留抵消主因的增减项。过密时把尾部分成「其余增项」和「其余减项」，分别加总并交代覆盖的组数。最后用 `isTotal: true` 省略 `value`，核对终值与 `current_total`、各步合计与 `net_change`。柱高使用差值，贡献比例在证据表呈现。
