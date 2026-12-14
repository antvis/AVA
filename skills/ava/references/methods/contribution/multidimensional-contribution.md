# 多维贡献分析

按多个单维与交叉维度复算同一可加变化，找被边际汇总掩盖的重要交叉项。

## 适用场景

检查某地区的下滑是否集中在特定渠道等。

## 数据要求

- `metric_facts(event_date DATE, region VARCHAR, channel VARCHAR, amount DOUBLE)`，两期左闭右开，完整且可比，金额非空可加、未知类别单列。
- 每行归到一个交叉格子。验证连接没有放大金额，覆盖完整并确认零语义后才将缺组计零。

## 分析逻辑

按地区、渠道、地区 × 渠道分别分区计算并各自与同一总变化对账。

## 限制

维度增加会扩大候选数量。保持搜索范围可解释，用绝对量和支持量复核小群体。

## SQL 模板

DuckDB。比较窗口按时间递增，不能重叠。
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{region}} AS region, {{channel}} AS channel,
         {{amount}} AS amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), scoped AS (
  SELECT f.region, f.channel, f.amount,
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
)
SELECT (baseline_rows > 0 AND current_rows > 0 AND delta IS NOT NULL
             AND (SELECT baseline_start < baseline_end AND baseline_end <= current_start AND current_start < current_end FROM params)
             AND (SELECT count(*) = count(*) FILTER (WHERE isfinite(amount)) FROM scoped)) IS TRUE AS ok_partition,
       *, SUM(delta) OVER (PARTITION BY partition_name) AS partition_net_change,
       SUM(baseline_value) OVER (PARTITION BY partition_name) AS partition_baseline,
       SUM(current_value) OVER (PARTITION BY partition_name) AS partition_current,
       ABS(delta) / NULLIF(SUM(ABS(delta)) OVER (PARTITION BY partition_name), 0) AS movement_share
FROM changes
ORDER BY partition_name, ABS(delta) DESC, key1 NULLS LAST, key2 NULLS LAST;
```

## 判读与复验

主导单元格在边际分组中被抵消时，保留交叉明细。不同分区不得叠加。

各分区的两期合计及净变化都须独立对账。保留两个原始键以区分拼接显示名相似的格子。下钻前检查涉及实体数和两期记录。若边际变化很小，比较交叉项绝对变化之和与边际绝对变化之和，差值量化被抵消的变动。

## 后续分析

选中一个重要交叉项，把范围传给[递归下钻](recursive-drilldown.md)。对照其他维度前，先读[变化贡献](change-contribution.md)。

## 报告映射

```ava-view
{"type":"table","columns":["partition_name","key1","key2","baseline_value","current_value","delta"],"labels":{"partition_name":"分区方式","key1":"维度一","key2":"维度二","baseline_value":"基期","current_value":"本期","delta":"带符号贡献","partition_baseline":"分区基期合计","partition_current":"分区本期合计","movement_share":"绝对变动占比（%）"},"changes":[["baseline_value","current_value"],["partition_baseline","partition_current"]],"scale100":["movement_share"]}
```

## 图表表达

```gpt-vis
{
  "type": "table",
  "title": "销售额变化（万元）；色域 −15 至 +15",
  "data": [
    {"地区": "华东", "线上商城": -14.81, "合作渠道": -2.94, "直营门店": -0.73},
    {"地区": "华南", "线上商城": 3.8, "合作渠道": 3.7, "直营门店": 3.6},
    {"地区": "华北", "线上商城": -0.8, "合作渠道": -5.9, "直营门店": -0.7},
    {"地区": "西部", "线上商城": 1.5, "合作渠道": 1.5, "直营门店": 7.9}
  ],
  "subtitle": "蓝色为正，粉色为负，颜色越深代表绝对值越大",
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
