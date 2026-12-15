# 多变量相关分析

筛查多个数值特征之间的线性关联，找与目标有关或彼此冗余的候选。

## 适用场景

适合少量有业务意义、同尺度范围内的预先选定变量。

## 数据要求

- `numeric_features(entity_id VARCHAR, feature VARCHAR, value DOUBLE)` 每个实体与特征唯一，同观察范围、独立单位，有限数值。
- 包含目标及明确特征全集。每实体都有每特征行，缺失值显式保留；二元结果编码 0／1。至少三个完整配对且双方方差非零。

## 分析逻辑

按实体连接，保留每个无序配对一次，从完整配对计算 Pearson 相关，记录各自支持、排除量与常量状态。

## 限制

异常值、共同时间趋势、非线性和配对缺失会改变结果。方向与独立作用需更强证据。

## SQL 模板

DuckDB。设置目标标签与支持阈值，示例下限用于描述性系数。
```sql
WITH numeric_features AS (
  SELECT {{entity_id}} AS entity_id, {{feature}} AS feature, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{target_feature}} AS VARCHAR) AS target_feature, {{minimum_pairs}} AS minimum_pairs
), pairs AS (
  SELECT a.feature AS feature_x, b.feature AS feature_y, a.value AS x, b.value AS y
  FROM numeric_features a JOIN numeric_features b
    ON a.entity_id = b.entity_id AND a.feature < b.feature
), stats AS (
  SELECT feature_x, feature_y, COUNT(*) AS matched_entities,
         COUNT(*) FILTER (WHERE x IS NOT NULL AND y IS NOT NULL) AS paired_n,
         STDDEV_SAMP(x) FILTER (WHERE y IS NOT NULL) AS sd_x,
         STDDEV_SAMP(y) FILTER (WHERE x IS NOT NULL) AS sd_y,
         CORR(y, x) AS raw_r
  FROM pairs GROUP BY feature_x, feature_y
)
SELECT ((SELECT count(*) = count(DISTINCT (entity_id, feature))
                 AND count(*) = count(DISTINCT entity_id) * count(DISTINCT feature)
                 AND count(*) FILTER (WHERE entity_id IS NULL OR feature IS NULL) = 0
                 AND count(*) FILTER (WHERE feature = p.target_feature) > 0
          FROM numeric_features) AND p.minimum_pairs >= 3 AND paired_n <= matched_entities) IS TRUE AS ok_pairs,
       s.feature_x, s.feature_y, s.matched_entities, s.paired_n,
       matched_entities - paired_n AS excluded_pairs,
       p.target_feature IN (feature_x, feature_y) AS involves_target,
       CASE WHEN paired_n >= p.minimum_pairs AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < p.minimum_pairs THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats s CROSS JOIN params p
ORDER BY involves_target DESC, ABS(pearson_r) DESC NULLS LAST, feature_x, feature_y;
```

## 判读与复验

先对照每对指标的有效样本。换成共同样本后再比较强弱。将关键两列按原始观测单位对齐，用[compare](../../operators.md#从扫描结果追查)复验单点影响和相邻变化。若结论依赖被剔除对象，核实记录后同时保留两种结果。

复查每实体每特征唯一且占齐，报告成对支持、离群和非线性，核对候选是否度量同一行为。独立数据复核重要发现。

## 后续分析

若极端点决定符号，报告剔除前后的差异。总体弱但有转折假设时用[非线性关联](nonlinear-association.md)看形状。总体强且类别间水平不同，用[分层关联](stratified-association.md)核对构成。多次筛出的高相关在留出实体上复算。

## 报告映射

至少有两对涉及目标的指标，且这些指标对均有有效系数时，用条形图比较方向与大小。表中保留全部指标对的配对数量和计算状态。只比较同一批实体上的强弱时，先限定共同样本。

```ava-view
{"type":"table","columns":["feature_x","feature_y","paired_n","excluded_pairs","pearson_r","status","involves_target"],"labels":{"feature_x":"指标一","feature_y":"指标二","paired_n":"有效配对","excluded_pairs":"未配对","pearson_r":"相关系数","status":"计算状态","involves_target":"含目标指标"},"companions":[{"type":"bar","where":{"involves_target":true},"keys":["feature_x","feature_y"],"y":"pearson_r","caption":"与目标指标的成对相关系数，配对样本可能不同"}]}
```

## 图表表达

```gpt-vis
{
  "type": "table",
  "title": "商品件数与浏览页数的相关性最强，r 为 0.79",
  "data": [
    {
      "变量": "客单价",
      "客单价": "—",
      "商品件数": "+0.70 / 250",
      "单件标价": "+0.58 / 250",
      "折扣率": "-0.16 / 236",
      "浏览页数": "+0.54 / 242"
    },
    {
      "变量": "商品件数",
      "客单价": "+0.70 / 250",
      "商品件数": "—",
      "单件标价": "-0.06 / 250",
      "折扣率": "0.00 / 236",
      "浏览页数": "+0.79 / 242"
    },
    {
      "变量": "单件标价",
      "客单价": "+0.58 / 250",
      "商品件数": "-0.06 / 250",
      "单件标价": "—",
      "折扣率": "-0.02 / 236",
      "浏览页数": "-0.04 / 242"
    },
    {
      "变量": "折扣率",
      "客单价": "-0.16 / 236",
      "商品件数": "0.00 / 236",
      "单件标价": "-0.02 / 236",
      "折扣率": "—",
      "浏览页数": "0.00 / 228"
    },
    {
      "变量": "浏览页数",
      "客单价": "+0.54 / 242",
      "商品件数": "+0.79 / 242",
      "单件标价": "-0.04 / 242",
      "折扣率": "0.00 / 228",
      "浏览页数": "—"
    }
  ],
  "subtitle": "每格为 Pearson r 和有效样本数。色域 −1 至 +1，蓝正粉负，颜色越深表示相关性越强",
  "annotations": [
    {
      "type": "highlight",
      "data": {"row": {"变量": "客单价"}, "column": "商品件数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.42, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "客单价"}, "column": "单件标价"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.35, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "客单价"}, "column": "折扣率"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "客单价"}, "column": "浏览页数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "商品件数"}, "column": "客单价"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.42, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "商品件数"}, "column": "单件标价"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.04, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "商品件数"}, "column": "折扣率"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "商品件数"}, "column": "浏览页数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.47, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "单件标价"}, "column": "客单价"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.35, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "单件标价"}, "column": "商品件数"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.04, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "单件标价"}, "column": "折扣率"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.01, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "单件标价"}, "column": "浏览页数"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.02, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "折扣率"}, "column": "客单价"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "折扣率"}, "column": "商品件数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "折扣率"}, "column": "单件标价"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.01, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "折扣率"}, "column": "浏览页数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "浏览页数"}, "column": "客单价"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "浏览页数"}, "column": "商品件数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.47, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "浏览页数"}, "column": "单件标价"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.02, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "浏览页数"}, "column": "折扣率"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    }
  ]
}
```
矩阵行列用同一排序镜像填充，单元显示 `pearson_r` 与 `paired_n`，使用 `highlight` 按符号着色且强度共用 −1 到 +1。对角、未知和真实零明确区分，侧重目标配对及其排除量。
