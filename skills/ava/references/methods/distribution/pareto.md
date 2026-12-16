# 帕累托与长尾分析

按分组规模从大到小计算累计份额。已知覆盖目标时，找出至少需要多少组，以及其余长尾合计有多大。

## 数据要求

- segment 是互斥且完整的分组，amount 是同单位、非空、非负的可加量。同组多行先汇总。若要计入无活动对象，先核对实体全集，再补已确认的零值。
- head_share 是任务指定的头部覆盖比例，严格介于 0 和 1 之间，例如 0.8。只看帕累托分布时将参数写成 `"head_share":"NULL"`，保留累计结果，分桶相关列留空。
- 金额支持小数点后 8 位，比例支持 14 位。超出精度或乘积溢出时调整计量单位后重算。负净额改用[变化贡献](../contribution/change-contribution.md)。

## SQL 模板

DuckDB。金额降序，同额按组键升序。用前一位的累计金额和精确分界比较，首次达到目标的组仍在头部。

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
), ranked AS (
  SELECT *, ROW_NUMBER() OVER ranking AS position,
         COUNT(*) OVER () AS segment_count, SUM(amount) OVER () AS total_amount,
         SUM(amount) OVER (ranking ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cumulative_amount
  FROM grouped
  WINDOW ranking AS (ORDER BY amount DESC, segment NULLS LAST)
), thresholds AS (
  SELECT *, TRY(total_amount * head_share) AS cutoff_amount,
         TRY_CAST(cumulative_amount - amount AS DECIMAL(38,22)) AS preceding_amount,
         NULLIF(REPLACE(total_amount::VARCHAR, '.', '')::HUGEINT, 0) AS total_units
  FROM ranked CROSS JOIN params
), labeled AS (
  SELECT *, CASE WHEN head_share IS NOT NULL AND total_amount > 0
                 THEN IF(preceding_amount < cutoff_amount, 'head', 'tail') END AS bucket
  FROM thresholds
)
SELECT ((SELECT count(*) FROM segment_facts WHERE (amount >= 0 AND amount = raw_amount) IS NOT TRUE) = 0
        AND total_amount > 0 AND cumulative_amount BETWEEN 0 AND total_amount
        AND (raw_share IS NULL OR (raw_share = head_share AND head_share > 0 AND head_share < 1
             AND cutoff_amount IS NOT NULL AND preceding_amount IS NOT NULL))) IS TRUE AS ok_positive_total,
       segment, position, segment_count, amount, total_amount, cumulative_amount,
       REPLACE(amount::VARCHAR, '.', '')::HUGEINT / total_units AS amount_share,
       REPLACE(cumulative_amount::VARCHAR, '.', '')::HUGEINT / total_units AS cumulative_share,
       position * 1.0 / segment_count AS cumulative_segment_share, head_share, bucket,
       CASE WHEN bucket IS NOT NULL THEN COUNT(*) OVER by_bucket END AS bucket_segments,
       CASE WHEN bucket IS NOT NULL THEN SUM(amount) OVER by_bucket END AS bucket_amount,
       REPLACE(bucket_amount::VARCHAR, '.', '')::HUGEINT / total_units AS bucket_amount_share
FROM labeled
WINDOW by_bucket AS (PARTITION BY bucket)
ORDER BY position;
```

## 判读与复验

累计份额最后一行应为 1。截取展示前核对总量与分母。要衡量对少数对象的依赖，可再看[集中度](concentration.md)。

### 长尾价值

head 是头部，tail 是余下的分组。每个桶的组数、金额和份额在成员行上重复，按桶只取一次。核对头尾合计，尾部可能为空。报告分界、实际覆盖份额和首次达标位置。不要用四舍五入后的份额决定归属。

换用有依据的分界，并将边界同额对象整批划入头部复算。若结论改变，说明可行范围。服务成本和收益另查[投入产出效率](../opportunity/input-output-efficiency.md)。

## 报告映射

```ava-view
{"type":"column","x":"segment","y":"amount","labels":{"segment":"分组","amount":"规模","cumulative_share":"累计份额（%）","cumulative_segment_share":"累计组数占比（%）","amount_share":"分组份额（%）","head_share":"头部分界（%）","bucket":"头尾归属","bucket_amount":"桶内总量","bucket_segments":"桶内组数","bucket_amount_share":"分桶份额（%）","position":"名次","total_amount":"总体规模","segment_count":"总组数","cumulative_amount":"累计规模"},"scale100":["cumulative_share","cumulative_segment_share","amount_share","head_share","bucket_amount_share"],"evidenceColumns":["cumulative_share","bucket","bucket_amount_share"],"caption":"各组规模，按降序排列","companions":[{"caption":"按相同顺序累计的贡献（%）","type":"line","x":"segment","y":"cumulative_share"}]}
```

## 图表表达

```gpt-vis
{
  "type": "column",
  "axisXTitle": "商品排名",
  "axisYTitle": "销售额占比（%）",
  "label": false,
  "data": [
    {"category": "1", "value": 29.33, "group": "单品占比"},
    {"category": "1", "value": 29.33, "group": "累计占比"},
    {"category": "2", "value": 13.83, "group": "单品占比"},
    {"category": "2", "value": 43.16, "group": "累计占比"},
    {"category": "3", "value": 8.97, "group": "单品占比"},
    {"category": "3", "value": 52.13, "group": "累计占比"},
    {"category": "4", "value": 6.5, "group": "单品占比"},
    {"category": "4", "value": 58.63, "group": "累计占比"},
    {"category": "5", "value": 5.14, "group": "单品占比"},
    {"category": "5", "value": 63.77, "group": "累计占比"},
    {"category": "6", "value": 4.26, "group": "单品占比"},
    {"category": "6", "value": 68.03, "group": "累计占比"},
    {"category": "7", "value": 3.54, "group": "单品占比"},
    {"category": "7", "value": 71.57, "group": "累计占比"},
    {"category": "8", "value": 3.09, "group": "单品占比"},
    {"category": "8", "value": 74.66, "group": "累计占比"},
    {"category": "9", "value": 2.78, "group": "单品占比"},
    {"category": "9", "value": 77.44, "group": "累计占比"},
    {"category": "10", "value": 2.39, "group": "单品占比"},
    {"category": "10", "value": 79.83, "group": "累计占比"},
    {"category": "11", "value": 2.2, "group": "单品占比"},
    {"category": "11", "value": 82.03, "group": "累计占比"},
    {"category": "12", "value": 2.04, "group": "单品占比"},
    {"category": "12", "value": 84.07, "group": "累计占比"},
    {"category": "13", "value": 1.78, "group": "单品占比"},
    {"category": "13", "value": 85.85, "group": "累计占比"},
    {"category": "14", "value": 1.69, "group": "单品占比"},
    {"category": "14", "value": 87.54, "group": "累计占比"},
    {"category": "15", "value": 1.61, "group": "单品占比"},
    {"category": "15", "value": 89.15, "group": "累计占比"},
    {"category": "16", "value": 1.55, "group": "单品占比"},
    {"category": "16", "value": 90.7, "group": "累计占比"},
    {"category": "17", "value": 1.36, "group": "单品占比"},
    {"category": "17", "value": 92.06, "group": "累计占比"},
    {"category": "18", "value": 1.33, "group": "单品占比"},
    {"category": "18", "value": 93.39, "group": "累计占比"},
    {"category": "19", "value": 1.3, "group": "单品占比"},
    {"category": "19", "value": 94.69, "group": "累计占比"},
    {"category": "20", "value": 1.13, "group": "单品占比"},
    {"category": "20", "value": 95.82, "group": "累计占比"},
    {"category": "21", "value": 1.13, "group": "单品占比"},
    {"category": "21", "value": 96.95, "group": "累计占比"},
    {"category": "22", "value": 1.11, "group": "单品占比"},
    {"category": "22", "value": 98.06, "group": "累计占比"},
    {"category": "23", "value": 0.97, "group": "单品占比"},
    {"category": "23", "value": 99.03, "group": "累计占比"},
    {"category": "24", "value": 0.97, "group": "单品占比"},
    {"category": "24", "value": 100, "group": "累计占比"}
  ],
  "style": {"palette": ["#225ba7", "#b82b70"]},
  "annotations": [
    {"type": "highlight", "data": {"group": "累计占比"}, "style": {"fillOpacity": 0}},
    {
      "type": "highlight",
      "data": [
        {"category": "1", "group": "单品占比"},
        {"category": "2", "group": "单品占比"},
        {"category": "3", "group": "单品占比"},
        {"category": "4", "group": "单品占比"},
        {"category": "5", "group": "单品占比"},
        {"category": "6", "group": "单品占比"},
        {"category": "7", "group": "单品占比"},
        {"category": "8", "group": "单品占比"},
        {"category": "9", "group": "单品占比"},
        {"category": "10", "group": "单品占比"},
        {"category": "11", "group": "单品占比"}
      ]
    },
    {
      "type": "path",
      "data": [
        {"category": "1", "value": 29.33},
        {"category": "2", "value": 43.16},
        {"category": "3", "value": 52.13},
        {"category": "4", "value": 58.63},
        {"category": "5", "value": 63.77},
        {"category": "6", "value": 68.03},
        {"category": "7", "value": 71.57},
        {"category": "8", "value": 74.66},
        {"category": "9", "value": 77.44},
        {"category": "10", "value": 79.83},
        {"category": "11", "value": 82.03},
        {"category": "12", "value": 84.07},
        {"category": "13", "value": 85.85},
        {"category": "14", "value": 87.54},
        {"category": "15", "value": 89.15},
        {"category": "16", "value": 90.7},
        {"category": "17", "value": 92.06},
        {"category": "18", "value": 93.39},
        {"category": "19", "value": 94.69},
        {"category": "20", "value": 95.82},
        {"category": "21", "value": 96.95},
        {"category": "22", "value": 98.06},
        {"category": "23", "value": 99.03},
        {"category": "24", "value": 100}
      ],
      "style": {"stroke": "#b82b70"}
    },
    {"type": "thresholdY", "threshold": 80, "label": "80% 门槛"},
    {
      "type": "path",
      "data": [{"category": "11", "value": 0}, {"category": "11", "value": 82.03}],
      "label": "",
      "style": {"lineDash": [4, 3]}
    },
    {"type": "point", "data": {"category": "11", "value": 82.03}, "label": "前 11 款 · 82.0%"}
  ]
}
```
按 `position` 作类目，柱为 `amount_share × 100`。将累计值留在比例尺度中，用 `highlight` 隐藏其柱并以 `path` 绘累计曲线。仅在已指定阈值时用首次达标的位置与累计值驱动高亮、`thresholdY` 和标注。截取展示仍用完整分母，保留交叉点并说明省略项；省略的排名间隔在图上保留。份额未定义时用量值表。
