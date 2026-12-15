# 多维贡献分析

按多个单维与交叉维度复算同一可加变化，找被边际汇总掩盖的重要交叉项。

## 适用场景

检查某地区的下滑是否集中在特定渠道等。

## 数据要求

- `metric_facts(event_date DATE, region VARCHAR, channel VARCHAR, amount DOUBLE)`，两期左闭右开，完整且可比，金额非空可加、未知类别单列。
- 每行归到一个交叉格子。验证连接没有放大金额，覆盖完整并确认零语义后才将缺组计零。
- `region`、`channel` 是维度一、维度二的参数名，可绑定任意两个分类字段。图注写明实际名称。单维结果用 key1 存放所选维度的值，交叉结果按维度顺序使用 key1 和 key2。

## 分析逻辑

分别按两个单维和一个交叉维度计算，各自与同一总变化对账。

## 限制

维度增加会扩大候选数量。保持搜索范围可解释，用绝对量和支持量复核小群体。

## SQL 模板

DuckDB。比较窗口按时间递增，不能重叠。
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{region}} AS region, {{channel}} AS channel,
         {{amount}} AS raw_amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), scoped AS (
  SELECT f.region, f.channel, f.raw_amount, TRY_CAST(f.raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE (f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
     OR (f.event_date >= p.current_start AND f.event_date < p.current_end)
), partitions AS (
  SELECT 'region' AS partition_name, region AS key1, CAST(NULL AS VARCHAR) AS key2, period, amount
  FROM scoped
  UNION ALL
  SELECT 'channel', channel, CAST(NULL AS VARCHAR), period, amount FROM scoped
  UNION ALL
  SELECT 'region_channel', region, channel, period, amount FROM scoped
), grouped AS (
  SELECT partition_name, key1, key2,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM partitions WHERE period IN ('baseline', 'current') GROUP BY 1, 2, 3
), changes AS (
  SELECT *, current_value - baseline_value AS delta FROM grouped
), totals AS (
  SELECT SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_total,
         SUM(amount) FILTER (WHERE period = 'current') AS current_total,
         COUNT(*) FILTER (WHERE amount = raw_amount) = COUNT(*) AS valid
  FROM scoped
)
SELECT (baseline_rows > 0 AND current_rows > 0 AND delta IS NOT NULL
             AND (SELECT baseline_start < baseline_end AND baseline_end <= current_start AND current_start < current_end FROM params)
             AND valid AND SUM(baseline_value) OVER w = baseline_total
             AND SUM(current_value) OVER w = current_total) IS TRUE AS ok_partition,
       c.*, CASE partition_name WHEN 'region' THEN '维度一' WHEN 'channel' THEN '维度二'
               WHEN 'region_channel' THEN '维度一 × 维度二' END AS dimension_role,
       SUM(delta) OVER w AS partition_net_change,
       SUM(baseline_value) OVER w AS partition_baseline,
       SUM(current_value) OVER w AS partition_current,
       ABS(delta) / NULLIF(SUM(ABS(delta)) OVER w, 0) AS movement_share
FROM changes c CROSS JOIN totals
WINDOW w AS (PARTITION BY partition_name)
ORDER BY partition_name, ABS(delta) DESC, key1 NULLS LAST, key2 NULLS LAST;
```

## 判读与复验

主导单元格在边际分组中被抵消时，保留交叉明细。不同分区不得叠加。

各分区的两期合计及净变化都须独立对账。保留两个原始键以区分拼接显示名相似的格子。下钻前检查涉及实体数和两期记录。

**算出被单维汇总隐藏的减量。** 对每种分区分别把负 delta 的绝对值加总。交叉分区减量减去某单维分区减量，等于按该维度汇总时被组内增加抵消的减量。在同范围、相同净额下，也等于两分区绝对变动总和之差的一半。若差额为负，回查覆盖与分区。分别对两个单维计算，两份结果不能相加。交叉格的减量也不能直接当作可挽回损失。

## 后续分析

选中一个重要交叉项，把范围传给[递归下钻](recursive-drilldown.md)。对照其他维度前，先读[变化贡献](change-contribution.md)。

## 报告映射

条形图只取交叉分区，用两列原始键标识每个单元。单维边际和交叉分区在表中分别核对。组合名称发生冲突时只保留原键表。

```ava-view
{"type":"table","columns":["dimension_role","key1","key2","baseline_value","current_value","delta","movement_share"],"labels":{"partition_name":"分区代码","key1":"条件一","key2":"条件二","baseline_value":"基期","current_value":"本期","delta":"带符号贡献","partition_baseline":"分区基期合计","partition_current":"分区本期合计","movement_share":"绝对变动占比（%）","dimension_role":"维度组合"},"changes":[["baseline_value","current_value"],["partition_baseline","partition_current"]],"scale100":["movement_share"],"companions":[{"type":"bar","where":{"partition_name":"region_channel"},"keys":["key1","key2"],"y":"delta","caption":"仅比较交叉项的带符号贡献"}]}
```

## 图表表达

```gpt-vis
{
  "type": "table",
  "title": "华东线上商城销售额减少 14.81 万元，减额最大",
  "data": [
    {"地区": "华东", "线上商城": -14.81, "合作渠道": -2.94, "直营门店": -0.73},
    {"地区": "华南", "线上商城": 3.8, "合作渠道": 3.7, "直营门店": 3.6},
    {"地区": "华北", "线上商城": -0.8, "合作渠道": -5.9, "直营门店": -0.7},
    {"地区": "西部", "线上商城": 1.5, "合作渠道": 1.5, "直营门店": 7.9}
  ],
  "subtitle": "销售额变化以万元计。色域 −15 至 +15，蓝正粉负，颜色越深表示变化的绝对值越大",
  "annotations": [
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.59, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.12, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "直营门店"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "线上商城"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.15, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "合作渠道"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.15, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.14, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.24, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "直营门店"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "线上商城"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.06, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "合作渠道"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.06, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    }
  ]
}
```
将一组比较的 `delta` 转成地区行、渠道列的 `table`。通过单元格 `highlight` 的 `data.row` 与 `data.column` 着色，对正负用不同色且共用对称量级；已确认的零与未知分开。高亮前对账整张网格，证据保留两轴合计、带分母的占比和两期支持量。
