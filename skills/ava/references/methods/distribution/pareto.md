# 帕累托分析

找少数分组占非负可加总量的多少，观察依赖与排查优先级。

## 适用场景

回答前多少组累积达到某个份额。

## 数据要求

- `segment_facts(segment VARCHAR, amount DOUBLE)`，在互斥完整分组内取非空非负金额。
- 合格零额和未知分类保留。若需计入无事实实体，连接权威实体全集。负净额使用带符号变化。

## 分析逻辑

汇总、确定性排序，计算累计金额和累计分组份额；阈值是任务设定。

## 限制

分组粒度与覆盖会改变曲线。并列恰在边界时可能需要业务规则。

## SQL 模板

DuckDB。
```sql
WITH segment_facts AS (
  SELECT {{segment}} AS segment, {{amount}} AS amount
  FROM {{source_relation}}
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ranked AS (
  SELECT *, ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count, SUM(amount) OVER () AS total_amount,
         SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS cumulative_amount
  FROM grouped
)
SELECT ((SELECT count(*) FILTER (WHERE (isfinite(amount) AND amount >= 0) IS NOT TRUE) = 0 FROM segment_facts)
             AND total_amount > 0 AND cumulative_amount BETWEEN 0 AND total_amount + 1e-10 * abs(total_amount)) IS TRUE AS ok_positive_total,
       *, amount / NULLIF(total_amount, 0) AS amount_share,
       cumulative_amount / NULLIF(total_amount, 0) AS cumulative_share,
       position * 1.0 / segment_count AS cumulative_segment_share
FROM ranked
ORDER BY position;
```

## 判读与复验

检查首次达标及前一位的累计份额。若资源只够覆盖部分头部，按实际可服务组数重算可覆盖份额。数量足够时再核实下期名单是否稳定。

截取前独立对账，总量零时份额未定义。并列按标签排序，阈值边界有业务影响时说明。集中度解读为规模或依赖，贡献存量与贡献变化分别计算。

## 后续分析

[集中度](concentration.md)量化依赖，[长尾价值](long-tail.md)查看余量，[变化贡献](../contribution/change-contribution.md)解释两期差值。

## 报告映射

```ava-view
{"type":"column","x":"segment","y":"amount","labels":{"segment":"分组","amount":"规模","cumulative_share":"累计份额（%）","cumulative_segment_share":"累计组数占比（%）","amount_share":"组内金额占总金额（%）"},"scale100":["cumulative_share","cumulative_segment_share","amount_share"]}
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
按 `position` 作类目，柱为 `amount_share × 100`。将累计值留在比例尺度中，用 `highlight` 隐藏其柱并以 `path` 绘累计曲线。首个达到阈值的位置与累计值驱动高亮、`thresholdY` 和标注。截取展示仍用完整分母，保留交叉点并说明省略项；省略的排名间隔在图上保留。份额未定义时用量值表。
