# 特殊分布分析

展示均值可能掩盖的零值堆积、偏态、长尾和离散。

## 适用场景

查看分布是否值得用中位数、分位点、尾部或潜在峰形进一步解释。

## 数据要求

`entity_metrics(entity_id VARCHAR, segment VARCHAR, metric_value DOUBLE)`，每个独立合格实体一行，分组稳定，有限观测同单位。校验实体唯一性和缺失，交易先按分析单位汇总。

## 分析逻辑

计算有效样本、零值占比、均值、中位数和分位数。比较中位数到 10%／90% 分位的距离，检查原始分布后再定形态。

## 限制

箱宽、抽样和混合人群会影响形态。复核时采用共同坐标及独立或可比切片。

## SQL 模板

DuckDB。
```sql
WITH entity_metrics AS (
  SELECT {{entity_id}} AS entity_id, {{segment}} AS segment, {{metric_value}} AS metric_value
  FROM {{source_relation}}
), stats AS (
  SELECT segment, COUNT(*) AS entity_rows, COUNT(metric_value) AS observed_n,
         COUNT(*) - COUNT(metric_value) AS missing_n,
         COUNT(*) FILTER (WHERE metric_value = 0) AS zero_n,
         AVG(metric_value) AS mean_value, MEDIAN(metric_value) AS median_value,
         QUANTILE_CONT(metric_value, 0.10) AS p10,
         QUANTILE_CONT(metric_value, 0.25) AS q25,
         QUANTILE_CONT(metric_value, 0.75) AS q75,
         QUANTILE_CONT(metric_value, 0.90) AS p90,
         QUANTILE_CONT(metric_value, 0.99) AS p99
  FROM entity_metrics GROUP BY segment
)
SELECT ((SELECT count(*) = count(DISTINCT entity_id) FROM entity_metrics)
             AND (SELECT count(*) FILTER (WHERE NOT isfinite(metric_value)) = 0 FROM entity_metrics)
             AND observed_n + missing_n = entity_rows) IS TRUE AS ok_population,
       *, zero_n * 1.0 / NULLIF(observed_n, 0) AS zero_share,
       q75 - q25 AS interquartile_range,
       CASE WHEN median_value > p10 THEN (p90 - median_value) / (median_value - p10) END AS tail_asymmetry
FROM stats ORDER BY segment NULLS LAST;
```

## 判读与复验

均值变化而中位数稳定时，检查尾部分位、零值和样本构成。

核对有效和缺失数量。小样本分位数不稳定；零值堆积可能使尾部指标失效。均值与中位数相差较大时排查高影响观测，潜在峰用几套合理箱宽复查。

## 后续分析

如需判断多峰或零聚集，按相同参数取 `detail-sql` 和 `detail-view`，将分箱与本表逐组对账。若峰形由分组混合造成，用[子群体发现](../segment/subgroup-discovery.md)追查差异，[群体稳定性](../segment/segment-stability.md)检查复现。

## 报告映射

用分组柱形图对比第十百分位、中位数和第九十百分位。分位数由有效样本计算，保留样本数、缺失数及零值占比。需要判断多峰时追加同范围分箱。

```ava-view
{"type":"table","columns":["segment","observed_n","missing_n","p10","median_value","p90","zero_share"],"labels":{"segment":"分组","observed_n":"有效样本","missing_n":"缺失数","p10":"第十百分位","median_value":"中位数","p90":"第九十百分位","zero_share":"零值占比（%）"},"scale100":["zero_share"],"companions":[{"type":"column","x":"segment","y":"p10","series":["p10","median_value","p90"],"caption":"各组的第十百分位、中位数和第九十百分位"}]}
```

## 图表表达

```gpt-vis
{
  "type": "column",
  "axisXTitle": "耗时（毫秒；正值标各箱上界）",
  "axisYTitle": "请求数",
  "label": false,
  "data": [
    {"category": "零值", "value": 96},
    {"category": "20", "value": 11},
    {"category": "40", "value": 74},
    {"category": "60", "value": 184},
    {"category": "80", "value": 109},
    {"category": "100", "value": 19},
    {"category": "120", "value": 0},
    {"category": "140", "value": 9},
    {"category": "160", "value": 14},
    {"category": "180", "value": 48},
    {"category": "200", "value": 58},
    {"category": "220", "value": 64},
    {"category": "240", "value": 42},
    {"category": "260", "value": 24},
    {"category": "280", "value": 15},
    {"category": "300", "value": 5},
    {"category": "320", "value": 0},
    {"category": "340", "value": 0},
    {"category": "360", "value": 1},
    {"category": "380", "value": 3},
    {"category": "400", "value": 2},
    {"category": "420", "value": 1},
    {"category": "440", "value": 2},
    {"category": "460", "value": 4},
    {"category": "480", "value": 3},
    {"category": "500", "value": 2},
    {"category": "520", "value": 2},
    {"category": "540", "value": 0},
    {"category": "560", "value": 3},
    {"category": "580", "value": 4},
    {"category": "600", "value": 1},
    {"category": "620", "value": 0}
  ],
  "annotations": [{"type": "highlight", "data": {"category": "零值"}, "label": "96 次零值"}]
}
```
从同一来源取有限值再分箱。已计算分箱频数用 `column`，原始观测可传 `histogram`。非负且零值明显聚集时可单列零并用 `zero_n` 标记，符号型指标保留负值。确定数值箱顺序和共同边界，空箱可写零，缺失另报，所有频数与 `observed_n` 对账。

## 同范围分箱

共用边界，按全体有效数平方根向上取整，展示至多 8 箱。左闭右开，末箱含最大值。常量只有一箱。无有效观测或组名缺失时回到汇总表，先说明覆盖。用其他箱宽复核形态，不能从一张图推断分布机制。

```detail-sql
WITH entity_metrics AS (
  SELECT {{entity_id}} AS entity_id, {{segment}} AS segment, {{metric_value}} AS metric_value
  FROM {{source_relation}}
), bounds AS (
  SELECT min(metric_value)::DOUBLE AS lo, max(metric_value)::DOUBLE AS hi,
         CASE WHEN lo = hi THEN 1 ELSE least(8, ceil(sqrt(count(metric_value))))::INTEGER END AS bins,
         count(*) = count(DISTINCT entity_id) AND count(*) FILTER (WHERE NOT isfinite(metric_value)) = 0 AS valid
  FROM entity_metrics
), grid AS (
  SELECT i + 1 AS bin_order, i + 1 = bins AS last_bin, valid,
         CASE WHEN i = 0 THEN lo ELSE lo + (hi - lo) * i / bins END AS left_edge,
         CASE WHEN i + 1 = bins THEN hi ELSE lo + (hi - lo) * (i + 1) / bins END AS right_edge
  FROM bounds, range(bins) AS ticks(i)
), counts AS (
  SELECT segment, bin_order, last_bin, valid, left_edge, right_edge,
         count(metric_value) AS observed_n, count(*) - count(metric_value) AS missing_n,
         count(*) FILTER (WHERE metric_value >= left_edge AND
                           (metric_value < right_edge OR (last_bin AND metric_value = right_edge))) AS bin_count
  FROM entity_metrics CROSS JOIN grid
  GROUP BY ALL
)
SELECT (valid AND segment IS NOT NULL AND observed_n > 0
         AND sum(bin_count) OVER (PARTITION BY segment) = observed_n) IS TRUE AS ok_bins,
       segment, bin_order, left_edge, right_edge,
       concat('[', left_edge, ', ', right_edge, CASE WHEN last_bin THEN ']' ELSE ')' END) AS interval_label,
       bin_count, observed_n, missing_n
FROM counts ORDER BY bin_order, segment;
```

```detail-view
{"type":"column","x":"interval_label","y":"bin_count","group":"segment","labels":{"segment":"分组","interval_label":"取值区间","bin_count":"实体数","observed_n":"有效样本","missing_n":"缺失数"},"evidenceColumns":["observed_n","missing_n"]}
```
