# 集中度分析

用头部占比、份额平方和（HHI）及其倒数衡量对少数实体的依赖。

## 适用场景

比较定义一致的快照或总体。

## 数据要求

- `segment_facts(segment VARCHAR, amount DOUBLE)`，互斥完整、单位一致、固定范围和非空非负数；同组多行先汇总。
- 总量需为正。确认观测全集，业务需要时从权威全集补入已核实的零活动组。

## 分析逻辑

排序并计算各组份额。HHI 是份额平方和，范围为 1／组数到 1。倒数是得到同样集中度所需的等份组数。

## 限制

依赖强弱需结合业务、粒度和覆盖。总量为零时有效组数未知。

## SQL 模板

DuckDB，`top_n` 是所需前 N 组数，须为正。按输入的十进制表示转为 `DECIMAL(38,18)` 再汇总，转换失真或合计溢出时调整单位后复算。同额按分组键升序排列。
```sql
WITH inputs AS (
  SELECT {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), segment_facts AS (
  SELECT *, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount
  FROM inputs
), params AS (
  SELECT {{top_n}} AS top_n
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), shares AS (
  SELECT *, REPLACE(amount::VARCHAR, '.', '')::HUGEINT
           / NULLIF(REPLACE((SUM(amount) OVER ())::VARCHAR, '.', '')::HUGEINT, 0) AS share,
         ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count
  FROM grouped
), metrics AS (
  SELECT s.*, p.top_n, SUM(share * share) OVER () AS hhi,
         MAX(share) OVER () AS top1_share,
         SUM(CASE WHEN position <= p.top_n THEN share END) OVER () AS top_n_share
  FROM shares s CROSS JOIN params p
)
SELECT ((SELECT count(*) FILTER (WHERE (amount = raw_amount AND amount >= 0) IS NOT TRUE) = 0 FROM segment_facts)
             AND sum(amount) OVER () > 0 AND top_n > 0 AND isfinite(top_n) AND top_n = floor(top_n)
             AND abs(sum(share) OVER () - 1) <= 1e-10) IS TRUE AS ok_positive_total,
       *, 1.0 / NULLIF(hhi, 0) AS effective_segments,
       CASE WHEN segment_count > 1 THEN (hhi - 1.0 / segment_count) / (1.0 - 1.0 / segment_count) END
         AS normalized_hhi
FROM metrics ORDER BY position;
```

## 判读与复验

头部份额与 HHI 方向不一致时，复核头部内部结构和成员进出。剔除最大成员后按剩余总量重算，判断集中是否由单一对象造成。若剔除后总量为零，直接报告完全依赖该成员。

检查总量、份额之和、0–1 尺度和同一实体定义。只有一组时规范化 HHI 未定义。

## 后续分析

查看[帕累托](pareto.md)和[长尾价值](long-tail.md)，再评估头部是否也解释了变化。

## 报告映射

```ava-view
{"type":"line","x":"position","y":"share","labels":{"position":"名次","share":"份额（%）","top1_share":"最大组份额（%）","top_n_share":"头部份额（%）","segment":"分组","amount":"分组总量"},"scale100":["share","top1_share","top_n_share"],"evidenceColumns":["segment","amount"],"caption":"从头部到尾部的份额变化","companions":[{"caption":"各组在总量中的占比","type":"pie","x":"segment","y":"share","innerRadius":0.6}]}
```

## 图表表达

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": 0, "value": 0, "group": "上季度"},
    {"time": 0, "value": 0, "group": "本季度"},
    {"time": 1, "value": 17, "group": "上季度"},
    {"time": 1, "value": 27, "group": "本季度"},
    {"time": 2, "value": 31, "group": "上季度"},
    {"time": 2, "value": 44, "group": "本季度"},
    {"time": 3, "value": 42, "group": "上季度"},
    {"time": 3, "value": 57, "group": "本季度"},
    {"time": 4, "value": 52, "group": "上季度"},
    {"time": 4, "value": 66, "group": "本季度"},
    {"time": 5, "value": 61, "group": "上季度"},
    {"time": 5, "value": 73, "group": "本季度"},
    {"time": 6, "value": 69, "group": "上季度"},
    {"time": 6, "value": 79, "group": "本季度"},
    {"time": 7, "value": 76, "group": "上季度"},
    {"time": 7, "value": 83, "group": "本季度"},
    {"time": 8, "value": 82, "group": "上季度"},
    {"time": 8, "value": 87, "group": "本季度"},
    {"time": 9, "value": 87, "group": "上季度"},
    {"time": 9, "value": 90, "group": "本季度"},
    {"time": 10, "value": 91, "group": "上季度"},
    {"time": 10, "value": 93, "group": "本季度"},
    {"time": 11, "value": 94, "group": "上季度"},
    {"time": 11, "value": 95, "group": "本季度"},
    {"time": 12, "value": 96, "group": "上季度"},
    {"time": 12, "value": 97, "group": "本季度"},
    {"time": 13, "value": 98, "group": "上季度"},
    {"time": 13, "value": 98, "group": "本季度"},
    {"time": 14, "value": 99, "group": "上季度"},
    {"time": 14, "value": 99, "group": "本季度"},
    {"time": 15, "value": 100, "group": "上季度"},
    {"time": 15, "value": 100, "group": "本季度"}
  ],
  "axisYTitle": "累计销售额占比（%）",
  "annotations": [
    {"type": "thresholdX", "threshold": 3, "label": "前三名"},
    {"type": "point", "data": {"time": 3, "value": 42}, "label": "42%"},
    {"type": "point", "data": {"time": 3, "value": 57}, "label": "57%"}
  ],
  "axisXTitle": "累计客户数"
}
```
`position → time`，累计 `share × 100 → value`，从零组零占比开始。多期分别按各期全集排序和分母求份额，用日期区分系列。`thresholdX` 标 `top_n`，标注来自各期 `top_n_share` 的实际点。组数不足时保留真实范围。HHI 与有效组数写在图旁。
