# 长尾价值分析

计算头部分界以外的分组数量与累计价值。

## 适用场景

判断单个规模小的组加起来是否值得关注。

## 数据要求

- `segment_facts(segment VARCHAR, amount DOUBLE)`，互斥、覆盖完整、非空非负可加。
- `head_share` 在 0 和 1 之间。头部包括达到阈值的首个组，余下为长尾。按金额降序、组名升序打破并列。

金额在分组前以十进制定点数计算。模板支持小数点后 8 位，转换失真时检查失败。更高精度时从原始数据换用整数最小单位。

## 分析逻辑

将当前组之前的累计金额与总额乘阈值直接比较，不用显示份额划界。阈值支持 14 位小数，超过精度或乘积溢出时需调整单位后复算。

## 限制

阈值和粒度会影响成员。成本、收益与增长潜力需额外证据。

## SQL 模板

DuckDB，在 `params` 设置 `head_share`。
```sql
WITH inputs AS (
  SELECT {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), segment_facts AS (
  SELECT *, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,8)) AS amount
  FROM inputs
), params AS (
  SELECT {{head_share}} AS raw_share, TRY_CAST(raw_share::VARCHAR AS DECIMAL(16,14)) AS head_share
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ordered AS (
  SELECT *, SUM(amount) OVER () AS total_amount,
         COUNT(*) OVER () AS total_segments,
         ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COALESCE(SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0) AS preceding_amount
  FROM grouped
), limits AS (
  SELECT *, TRY(total_amount * head_share) AS cutoff_amount,
         NULLIF((total_amount * 100000000)::HUGEINT, 0) AS total_units
  FROM ordered CROSS JOIN params
), labeled AS (
  SELECT *, CASE WHEN total_amount <= 0 THEN 'undefined_zero_total'
                 WHEN TRY_CAST(preceding_amount AS DECIMAL(38,22)) < cutoff_amount THEN 'head' ELSE 'tail' END AS bucket
  FROM limits
)
SELECT ((SELECT count(*) FILTER (WHERE (amount >= 0 AND amount = raw_amount) IS NOT TRUE) = 0 FROM segment_facts)
             AND total_amount > 0 AND head_share > 0 AND head_share < 1
             AND raw_share = head_share AND cutoff_amount IS NOT NULL
             AND TRY_CAST(preceding_amount AS DECIMAL(38,22)) IS NOT NULL) IS TRUE AS ok_positive_total,
       segment, position, amount, bucket,
       position * 1.0 / total_segments AS cumulative_segment_share,
       ((preceding_amount + amount) * 100000000)::HUGEINT / total_units AS cumulative_amount_share,
       COUNT(*) OVER by_bucket AS bucket_segments,
       SUM(amount) OVER by_bucket AS bucket_amount,
       (SUM(amount) OVER by_bucket * 100000000)::HUGEINT / total_units AS bucket_amount_share
FROM labeled
WINDOW by_bucket AS (PARTITION BY bucket)
ORDER BY position;
```

## 判读与复验

换头部切点，检查尾部价值是否集中在刚过界的少量成员。再把边界同额对象整批划入头部，若尾部规模判断随之改变，只报告区间。

头尾金额和组数与总体对账。成员行上的分桶份额按桶只取一次，head 为头部，tail 为尾部。说明达到的真实比例、并列方式；尾部可能为空，总量为零时无法分界。

## 后续分析

用[帕累托](pareto.md)定位长尾，再按[投入产出效率](../opportunity/input-output-efficiency.md)核实服务成本。

## 报告映射

```ava-view
{"type":"line","x":"position","y":"cumulative_amount_share","labels":{"position":"累计分组数","cumulative_amount_share":"累计贡献（%）","bucket_amount_share":"分桶份额（%）","cumulative_segment_share":"累计组数占比（%）","segment":"分组","bucket":"头尾归属"},"scale100":["cumulative_amount_share","bucket_amount_share","cumulative_segment_share"],"evidenceColumns":["segment","bucket","bucket_amount_share"]}
```

## 图表表达

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": 0, "value": 0, "group": "头部"},
    {"time": 4.17, "value": 29.33, "group": "头部"},
    {"time": 8.33, "value": 43.16, "group": "头部"},
    {"time": 12.5, "value": 52.13, "group": "头部"},
    {"time": 16.67, "value": 58.63, "group": "头部"},
    {"time": 20.83, "value": 63.77, "group": "头部"},
    {"time": 25, "value": 68.03, "group": "头部"},
    {"time": 29.17, "value": 71.57, "group": "头部"},
    {"time": 33.33, "value": 74.66, "group": "头部"},
    {"time": 37.5, "value": 77.44, "group": "头部"},
    {"time": 41.67, "value": 79.83, "group": "头部"},
    {"time": 45.83, "value": 82.03, "group": "头部"},
    {"time": 45.83, "value": 82.03, "group": "尾部"},
    {"time": 50, "value": 84.07, "group": "尾部"},
    {"time": 54.17, "value": 85.85, "group": "尾部"},
    {"time": 58.33, "value": 87.54, "group": "尾部"},
    {"time": 62.5, "value": 89.15, "group": "尾部"},
    {"time": 66.67, "value": 90.7, "group": "尾部"},
    {"time": 70.83, "value": 92.06, "group": "尾部"},
    {"time": 75, "value": 93.39, "group": "尾部"},
    {"time": 79.17, "value": 94.69, "group": "尾部"},
    {"time": 83.33, "value": 95.82, "group": "尾部"},
    {"time": 87.5, "value": 96.95, "group": "尾部"},
    {"time": 91.67, "value": 98.06, "group": "尾部"},
    {"time": 95.83, "value": 99.03, "group": "尾部"},
    {"time": 100, "value": 100, "group": "尾部"}
  ],
  "axisYTitle": "累计销售额占比（%）",
  "annotations": [
    {"type": "rangeX", "range": [45.83, 100], "label": "尾部 · 18.0%"},
    {
      "type": "path",
      "data": [{"time": 0, "value": 0}, {"time": 100, "value": 100}],
      "label": "等份参考",
      "style": {"lineDash": [4, 3]}
    },
    {
      "type": "path",
      "data": [{"time": 0, "value": 82.03}, {"time": 45.83, "value": 82.03}],
      "label": "",
      "style": {"lineDash": [4, 3]}
    },
    {
      "type": "path",
      "data": [{"time": 45.83, "value": 0}, {"time": 45.83, "value": 82.03}],
      "label": "",
      "style": {"lineDash": [4, 3]}
    },
    {"type": "point", "data": {"time": 45.83, "value": 82.03}, "label": "头部 11 款 · 82.0%"}
  ],
  "axisXTitle": "累计商品数量占比（%）"
}
```
按 `position` 用实体累计百分比作 `time`，金额累计百分比作 `value`，以 `bucket` 着色。从 (0, 0) 起，绘制衔接时把头部末点作为尾部画线起点，计算仅使用一次。用 `path` 画等份对角线，按真实头部阈值点加 `rangeX`、参考线和份额标注。份额未定义时改报数量和金额。
