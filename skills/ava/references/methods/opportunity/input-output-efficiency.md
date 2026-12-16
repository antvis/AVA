# 投入产出效率分析

在一致的归因和会计口径下比较投入产出，分别计算营收回报和利润率口径的 ROI。

## 适用场景

比较互斥分组的效率或单位经济性。

## 数据要求

- `segment_costs(segment VARCHAR, spend DOUBLE, attributed_revenue DOUBLE, other_cost DOUBLE)` 各组一行，统一货币和归因窗，已知成本非负。
- 营收可因调整为负。未知成本保留空，明确 `other_cost` 涵盖范围。

## 分析逻辑

投入为正、有归因收入就能算 ROAS。其他成本缺失时保留 ROAS，利润和 ROI 留空。投入或收入缺失需先核实。

## 限制

归因窗、成本缺失和小分母可能改变排序。资源追加后是否同样有效需验证。

## SQL 模板

DuckDB。金额转成同精度的 `DECIMAL(38,18)` 再加减，避免把浮点尾差当作亏损。倍数用同尺度的整数金额相除。超出精度或合计溢出时，调整单位后复算。
```sql
WITH inputs AS (
  SELECT {{segment}} AS segment, {{spend}} AS raw_spend, {{attributed_revenue}} AS raw_revenue,
         {{other_cost}} AS raw_other
  FROM {{source_relation}}
), segment_costs AS (
  SELECT *, TRY_CAST(raw_spend::VARCHAR AS DECIMAL(38,18)) AS spend,
         TRY_CAST(raw_revenue::VARCHAR AS DECIMAL(38,18)) AS attributed_revenue,
         TRY_CAST(raw_other::VARCHAR AS DECIMAL(38,18)) AS other_cost
  FROM inputs
), costs AS (
  SELECT segment, spend, attributed_revenue, other_cost, spend + other_cost AS total_cost,
         (spend = raw_spend AND attributed_revenue = raw_revenue AND spend >= 0
          AND (raw_other IS NULL OR (other_cost = raw_other AND other_cost >= 0))
          AND count(*) OVER () = count(DISTINCT segment) OVER ()) IS TRUE AS ok_costs,
         ok_costs AND other_cost IS NOT NULL AS complete_costs
  FROM segment_costs
)
SELECT *, CASE WHEN ok_costs AND spend > 0
               THEN REPLACE(attributed_revenue::VARCHAR, '.', '')::HUGEINT / REPLACE(spend::VARCHAR, '.', '')::HUGEINT END AS roas,
       CASE WHEN complete_costs THEN attributed_revenue - total_cost END AS included_cost_profit,
       CASE WHEN complete_costs AND total_cost > 0
            THEN REPLACE((attributed_revenue - total_cost)::VARCHAR, '.', '')::HUGEINT
                 / REPLACE(total_cost::VARCHAR, '.', '')::HUGEINT END AS included_cost_roi,
       CASE WHEN NOT ok_costs THEN 'invalid_costs'
            WHEN NOT complete_costs THEN 'missing_other_cost'
            WHEN total_cost = 0 THEN 'zero_cost_denominator' ELSE 'defined_under_supplied_cost_scope' END AS status
FROM costs ORDER BY included_cost_profit DESC NULLS LAST, segment NULLS LAST;
```

## 判读与复验

回报倍数高但净收益低时，补查其他成本和可扩张规模。保持收入和其他成本不变，以当前纳入成本后利润估计支出可增加多少才会触及盈亏平衡。利润已为负时给出需弥补的缺口。

金额与独立总计对账；总体 ROAS／ROI 用合计重算。比率旁给绝对金额、范围、归因窗口、时间滞后和成本。新增投入的边际效果需要独立证据。

## 后续分析

结合[基准差距](benchmark-gap.md)与[机会情景](../scenario/opportunity-impact.md)分析可行性和边际变化。

## 报告映射

并列比较营收回报倍数和纳入成本后的利润。若 included_cost_profit 小于零，在正文中指出对应分组和亏损额。底表用同一货币单位列收入、投放额、其他成本和利润。交付时注明币种及成本范围。

```ava-view
{"type":"bar","x":"segment","y":"roas","labels":{"segment":"分组","roas":"广告支出回报倍数","included_cost_roi":"纳入成本的投资回报率（%）","included_cost_profit":"纳入成本后的利润","spend":"投放额","attributed_revenue":"归因收入","other_cost":"其他成本"},"scale100":["included_cost_roi"],"evidenceColumns":["included_cost_profit","included_cost_roi","spend","attributed_revenue","other_cost"],"caption":"每单位投入带来的收入","companions":[{"caption":"计入相关成本后的利润","type":"column","x":"segment","y":"included_cost_profit"}]}
```

## 图表表达

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "站内推荐", "value": 4.62},
      {"category": "品牌搜索", "value": 4},
      {"category": "短信召回", "value": 3.5},
      {"category": "内容合作", "value": 3},
      {"category": "短视频", "value": 2.42},
      {"category": "信息流", "value": 2.2},
      {"category": "联盟广告", "value": 2.1}
    ],
    "axisYTitle": "归因收入 / 投放额（元/元）",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {"type": "thresholdY", "threshold": 2.95, "label": "组合基准 2.95×"},
      {"type": "point", "data": {"category": "站内推荐", "value": 4.62}, "label": "4.62×", "pulse": false},
      {"type": "point", "data": {"category": "品牌搜索", "value": 4}, "label": "4.00×", "pulse": false},
      {"type": "point", "data": {"category": "短信召回", "value": 3.5}, "label": "3.50×", "pulse": false},
      {"type": "point", "data": {"category": "内容合作", "value": 3}, "label": "3.00×", "pulse": false},
      {"type": "point", "data": {"category": "短视频", "value": 2.42}, "label": "2.42×", "pulse": false},
      {"type": "point", "data": {"category": "信息流", "value": 2.2}, "label": "2.20×", "pulse": false},
      {"type": "point", "data": {"category": "联盟广告", "value": 2.1}, "label": "2.10×", "pulse": false}
    ]
  },
  {
    "type": "table",
    "title": "短视频花费最多，品牌搜索收入最高",
    "data": [
      {"渠道": "站内推荐", "花费（万元）": 4.2, "收入（万元）": 19.4},
      {"渠道": "品牌搜索", "花费（万元）": 5.8, "收入（万元）": 23.2},
      {"渠道": "短信召回", "花费（万元）": 2.2, "收入（万元）": 7.7},
      {"渠道": "内容合作", "花费（万元）": 3.4, "收入（万元）": 10.2},
      {"渠道": "短视频", "花费（万元）": 8.6, "收入（万元）": 20.8},
      {"渠道": "信息流", "花费（万元）": 7.4, "收入（万元）": 16.3},
      {"渠道": "联盟广告", "花费（万元）": 5, "收入（万元）": 10.5}
    ]
  }
]
```
用透明条形定尺度，`point` 标各组实际 `roas`；总体 `thresholdY` 用营收之和除以投入之和。表保留投入、营收、零投入和不可比项，未定义比率不画零。
