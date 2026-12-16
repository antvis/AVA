# 显著变化分析

用指标原单位衡量值得解释的变化，同时保留相对变化作参考。

## 适用场景

比较同等完整的两期，筛出有业务影响的整体和分组变化。

## 数据要求

- `metric_facts(event_date DATE, segment VARCHAR, amount DOUBLE)` 每行一个合格记录，金额有限、非空、可加且单位一致。不分组可用常量。
- 对齐业务时区、覆盖、持续长度与季节暴露；窗口采用互斥的左闭右开区间。覆盖需独立于记录数核对。
- 比率从各期各组分子和分母重算，比较百分点。示例 SQL 计算金额。
- 金额和门槛优先用整数最小单位或定点小数。模板按输入的十进制表示转为 `DECIMAL(38,18)` 后再求和与比较。超过精度、合计溢出或原始浮点数已丢失精度时，回到来源调整单位后复算。

## 分析逻辑

按总计和组别汇总两期。两期有效时算本期减基期，正基期才算相对变化。按绝对差排序并保留符号，原单位的阈值决定业务上的实质变化。缺期组保留以核查覆盖和进出。

## 限制

季节、缺期和定义变化会主导比较。此方法筛选业务量级，统计显著性需单独的推断设计。

## SQL 模板

DuckDB。替换四个期界和以指标原单位计的 `minimum_amount_change`。
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end,
         {{minimum_amount_change}} AS raw_threshold,
         TRY_CAST(raw_threshold::VARCHAR AS DECIMAL(38,18)) AS minimum_amount_change
), scoped AS (
  SELECT f.*, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount,
         CASE WHEN event_date >= baseline_start AND event_date < baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params
  WHERE (event_date >= baseline_start AND event_date < baseline_end)
     OR (event_date >= current_start AND event_date < current_end)
), paired AS (
  SELECT CASE WHEN GROUPING(segment) = 1 THEN 'overall' ELSE 'segment' END AS scope,
         segment,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_value,
         SUM(amount) FILTER (WHERE period = 'current') AS current_value
  FROM scoped
  GROUP BY GROUPING SETS ((segment), ())
), changes AS (
  SELECT *, current_value - baseline_value AS absolute_change
  FROM paired
)
SELECT ((SELECT count(*) FILTER (WHERE (raw_amount = amount) IS NOT TRUE) = 0 FROM scoped)
         AND baseline_rows + current_rows > 0 AND raw_threshold = minimum_amount_change
         AND minimum_amount_change >= 0) IS TRUE AS ok_measure,
       (baseline_start < baseline_end AND baseline_end <= current_start
         AND current_start < current_end) IS TRUE AS ok_periods,
       c.*,
       CASE WHEN baseline_value > 0 THEN absolute_change / baseline_value END AS relative_change,
       ABS(absolute_change) > 0 AND ABS(absolute_change) >= minimum_amount_change AS material_change_flag,
       CASE WHEN baseline_rows = 0 OR current_rows = 0 THEN 'missing_period'
            WHEN baseline_value = 0 THEN 'zero_baseline'
            WHEN baseline_value < 0 THEN 'negative_baseline'
            ELSE 'comparable_after_coverage_check' END AS comparison_status
FROM changes c CROSS JOIN params
ORDER BY scope, ABS(absolute_change) DESC NULLS LAST, segment NULLS LAST;
```

## 判读与复验

绝对变化和相对变化排序不同时，检查低基数、新增组和暴露差异。

总计和未知分组分开。即使零或负基期使相对增幅难以解释，仍可报告绝对变化。观测零与覆盖为空需核实；能证实零活动时可继续算贡献或进出。

## 后续分析

若变化只见于某一端点，换相邻窗口做[持续趋势](sustained-trend.md)。持续变化的金额用[变化贡献](../contribution/change-contribution.md)拆分，去掉总体行。率的变化回取分子、分母做[结构效应](../contribution/structural-effect.md)。

## 报告映射

可配对时用分组柱形图比较各组基期与本期，汇总表保留总体、绝对变化和门槛判断。缺期时只给表。对零或负基期避免按相对增幅着色。

```ava-view
{"type":"table","columns":["scope","segment","baseline_value","current_value","absolute_change","comparison_status","material_change_flag"],"labels":{"scope":"范围","segment":"分组","baseline_value":"基期","current_value":"本期","absolute_change":"绝对变化","comparison_status":"比较条件","material_change_flag":"达到实质变化门槛"},"changes":[["baseline_value","current_value"]],"companions":[{"type":"column","where":{"scope":"segment"},"x":"segment","y":"baseline_value","series":["baseline_value","current_value"],"caption":"各组在两个时期的实际量级"}]}
```

## 图表表达

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "华东", "value": -18.48, "group": "下降达标"},
      {"category": "华南", "value": 11.07, "group": "上升达标"},
      {"category": "西部", "value": 10.91, "group": "上升达标"},
      {"category": "华北", "value": -7.38, "group": "未达双门槛"}
    ],
    "axisYTitle": "销售额变动（万元）",
    "style": {"palette": ["#b82b70", "#225ba7", "#626a75"]},
    "annotations": [
      {"type": "thresholdY", "threshold": -8, "label": "−8 万元"},
      {"type": "thresholdY", "threshold": 8, "label": "+8 万元"}
    ]
  },
  {
    "type": "table",
    "title": "四个地区中，只有华北未达到双门槛",
    "subtitle": "金额变化和相对变化均取绝对值，需分别达到 8 万元和 8%",
    "data": [
      {"地区": "华东", "相对变化（%）": -16.9, "双门槛": "达标"},
      {"地区": "华南", "相对变化（%）": 9.8, "双门槛": "达标"},
      {"地区": "西部", "相对变化（%）": 9.8, "双门槛": "达标"},
      {"地区": "华北", "相对变化（%）": -6.8, "双门槛": "未达标"}
    ]
  }
]
```
摘要引用总体值及两期名称。条形用 `segment → category`、`absolute_change → value`，围绕零轴，以 `thresholdY` 标金额阈值。配套表按同序给百分比、支持量和分类，按确认的符号及阈值着色。示例可展示双阈值，SQL 的 `material_change_flag` 只检查金额；相对阈值需有业务依据，保留零／负基期、缺期和无法计算项。
