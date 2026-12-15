# 非线性关联分析

将散点与分箱结果配合使用，查看阈值、饱和、U 形等线性相关可能掩盖的关系。

## 适用场景

适合对业务假设或筛查结果查看形状。

## 数据要求

`paired_metrics(entity_id VARCHAR, x DOUBLE, y DOUBLE)` 每合格实体一对，有限观测同范围，缺失保留；二元结果用 0／1。选择正箱数和每箱支持下限。等宽箱保持相同 x 同箱；范围被离群值拉伸时比较固定阈值或按不同 x 值确定的分位边界。

## 分析逻辑

按完整配对 x 的范围分箱，计算含空箱的数、均值、中位与波动。有支持才画概况点，常量 x 无法得出形状。

## 限制

离群、稀疏、共同趋势和混合构成影响形状；预测拟合或因果阈值需进一步验证。

## SQL 模板

DuckDB。设置 `bin_count` 与 `minimum_pairs_per_bin`。
```sql
WITH paired_metrics AS (
  SELECT {{entity_id}} AS entity_id, {{x}} AS x, {{y}} AS y
  FROM {{source_relation}}
), params AS (
  SELECT {{bin_count}} AS bin_count, {{minimum_pairs_per_bin}} AS minimum_pairs_per_bin
), coverage AS (
  SELECT COUNT(*) AS source_rows,
         COUNT(*) FILTER (WHERE x IS NULL OR y IS NULL) AS excluded_rows,
         MIN(x) FILTER (WHERE y IS NOT NULL) AS min_x,
         MAX(x) FILTER (WHERE y IS NOT NULL) AS max_x
  FROM paired_metrics
), binned AS (
  SELECT m.x, m.y,
         CASE WHEN max_x > min_x
              THEN LEAST(bin_count - 1, FLOOR((x - min_x) / (max_x - min_x) * bin_count)::BIGINT)
              ELSE 0 END AS bin_id
  FROM paired_metrics m CROSS JOIN coverage CROSS JOIN params
  WHERE x IS NOT NULL AND y IS NOT NULL
), profiles AS (
  SELECT bin_id, COUNT(*) AS paired_n, AVG(x) AS mean_x, AVG(y) AS mean_y,
         MEDIAN(y) AS median_y, STDDEV_SAMP(y) AS sd_y
  FROM binned GROUP BY bin_id
)
SELECT ((SELECT count(*) = count(DISTINCT entity_id) FROM paired_metrics)
          AND bin_count > 0 AND minimum_pairs_per_bin > 0
          AND sum(paired_n) OVER () + excluded_rows = source_rows) IS TRUE AS ok_pairs,
       b.bin_id,
       min_x + (max_x - min_x) * b.bin_id / bin_count AS lower_x,
       min_x + (max_x - min_x) * (b.bin_id + 1) / bin_count AS upper_x,
       COALESCE(paired_n, 0) AS paired_n, mean_x, mean_y, median_y, sd_y,
       CASE WHEN max_x > min_x AND paired_n >= minimum_pairs_per_bin THEN mean_y END AS profile_value,
       source_rows, excluded_rows,
       CASE WHEN min_x IS NULL THEN 'no_complete_pairs'
            WHEN max_x = min_x THEN 'constant_x'
            WHEN paired_n IS NULL THEN 'empty_bin'
            WHEN paired_n < minimum_pairs_per_bin THEN 'thin_bin'
            ELSE 'supported_bin' END AS status
FROM coverage CROSS JOIN params
CROSS JOIN LATERAL range(0, CASE WHEN max_x > min_x THEN bin_count ELSE 1 END) b(bin_id)
LEFT JOIN profiles USING (bin_id)
ORDER BY b.bin_id;
```

## 判读与复验

相邻分箱出现转折时换箱宽和最低样本量，检验位置能否复现。

核对箱计数与排除量。左闭右开，末箱含最大值。用合理替代分箱和独立范围复验。二元 y 的均值是完整对的成功率。

## 后续分析

同一区间在不同箱宽下仍出现拐点时，用[分层关联](stratified-association.md)检查是否混入新客群。若只在稀疏箱出现，不给行动阈值，改列 bin_id、paired_n 与 status。

## 报告映射

```ava-view
{"type":"scatter","x":"mean_x","y":"profile_value","fallbackColumns":["bin_id","lower_x","upper_x","paired_n","mean_x","profile_value","status"],"labels":{"bin_id":"分箱","lower_x":"下界","upper_x":"上界","paired_n":"有效配对","status":"支持情况","mean_x":"分箱自变量均值","profile_value":"分箱结果均值"},"evidenceColumns":["bin_id","paired_n","status"]}
```

## 图表表达

```gpt-vis
{
  "type": "scatter",
  "data": [
    {"x": 2.95, "y": 86.8},
    {"x": 3.29, "y": 93.3},
    {"x": 3.04, "y": 109.9},
    {"x": 1.54, "y": 67.7},
    {"x": 1.44, "y": 82.1},
    {"x": 0.96, "y": 82.9},
    {"x": 2.77, "y": 84.5},
    {"x": 5.28, "y": 101.5},
    {"x": 1.71, "y": 76.2},
    {"x": 8.37, "y": 107.5},
    {"x": 11.84, "y": 134.7},
    {"x": 7, "y": 121.4},
    {"x": 8.12, "y": 129.5},
    {"x": 6.05, "y": 111.5},
    {"x": 8.09, "y": 118.9},
    {"x": 9.74, "y": 129.9},
    {"x": 7.64, "y": 98.5},
    {"x": 10.96, "y": 138.6},
    {"x": 15.81, "y": 141.8},
    {"x": 14.86, "y": 142},
    {"x": 17.52, "y": 147.2},
    {"x": 12.91, "y": 130.2},
    {"x": 15.56, "y": 152.8},
    {"x": 14.55, "y": 140.6},
    {"x": 12.72, "y": 146.5},
    {"x": 16.1, "y": 150},
    {"x": 15.62, "y": 143.6},
    {"x": 23.94, "y": 155.8},
    {"x": 23.84, "y": 150.3},
    {"x": 18.58, "y": 149.3},
    {"x": 21.03, "y": 151.7},
    {"x": 22.76, "y": 154.7},
    {"x": 23.07, "y": 155},
    {"x": 22.8, "y": 157.5},
    {"x": 20.72, "y": 169.7},
    {"x": 21.29, "y": 152.7},
    {"x": 25.31, "y": 156.2},
    {"x": 25.58, "y": 157.8},
    {"x": 26.25, "y": 152.1},
    {"x": 29.21, "y": 145.3},
    {"x": 25.99, "y": 166.8},
    {"x": 25.18, "y": 149.9},
    {"x": 24.24, "y": 138.3},
    {"x": 29.97, "y": 156.5},
    {"x": 25.17, "y": 157.1},
    {"x": 35.63, "y": 157.7},
    {"x": 34.87, "y": 154.3},
    {"x": 34.46, "y": 156.7},
    {"x": 30.19, "y": 165.3},
    {"x": 35.22, "y": 147},
    {"x": 30.19, "y": 157.6},
    {"x": 34.25, "y": 160.7},
    {"x": 31.79, "y": 152.9},
    {"x": 33.95, "y": 168.7},
    {"x": 41.58, "y": 159.4},
    {"x": 38.2, "y": 157.9},
    {"x": 40.49, "y": 147.8},
    {"x": 37.65, "y": 148.6},
    {"x": 40.96, "y": 154.1},
    {"x": 37.47, "y": 166.8},
    {"x": 41.58, "y": 147.7},
    {"x": 41.67, "y": 155.9},
    {"x": 38.72, "y": 164.1}
  ],
  "axisXTitle": "折扣率（%）",
  "axisYTitle": "销量（件/日）",
  "style": {"mark": {"point": {"fillOpacity": 0.3, "strokeOpacity": 0}}},
  "annotations": [
    {
      "type": "path",
      "data": [
        {"x": 3, "y": 84.5},
        {"x": 9, "y": 121.4},
        {"x": 15, "y": 143.6},
        {"x": 21, "y": 154.7},
        {"x": 27, "y": 156.2},
        {"x": 33, "y": 157.6},
        {"x": 39, "y": 155.9}
      ],
      "label": "分箱中位销量",
      "style": {"stroke": "#b82b70"}
    },
    {"type": "rangeX", "range": [24, 42], "label": "高折扣段（≥ 24%）"}
  ]
}
```
散点用同范围的完整 x／y 对。大表可只对展示抽样并说明，概况仍用全集。散点淡化，保持 `style.mark.point.fillOpacity: 0.3` 和 `strokeOpacity: 0`；遮挡多可更淡或更小。以 `bin_id` 排序，在同 x 单位上连箱中点与 `median_y`，每段至少有两个连续 `supported_bin`。缺箱或支持不足处断开，`rangeX` 只标有根据的区间。
