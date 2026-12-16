# 辛普森悖论检查

检查总体 B 减 A 的成功率方向，是否与每个可比层内方向严格相反。

## 适用场景

发现受权重和构成影响的二组对比。

## 数据要求

- `stratum_rates(stratum VARCHAR, exposure VARCHAR, successes DOUBLE, eligible DOUBLE)`，统一范围、互斥完整分层、A 和 B 两个对比标签。
- 计数非空、`0 <= successes <= eligible`，每层两组分母都为正。缺少共同支持时保留未分类状态。暴露标签仅供对比。

## 分析逻辑

先求各层和总体的率差与两组的层权重。每层差值非零且同方向、总体反向时才标严格反转。标准化时两组共用一套权重（示例用合并合格人群）；某层不可比则不产出调整率。

## 限制

严格判定依赖共同支持与同方向。因果调整要有独立设计依据。

## SQL 模板

DuckDB。用 exposure_a、exposure_b 绑定两个不同的实际组键。结果保留原键，差值按 B 减 A。
```sql
WITH stratum_rates AS (
  SELECT {{stratum}} AS stratum, {{exposure}} AS exposure, {{successes}} AS successes,
         {{eligible}} AS eligible
  FROM {{source_relation}}
), params AS (
  SELECT {{exposure_a}} AS exposure_a, {{exposure_b}} AS exposure_b
), grouped AS (
  SELECT stratum,
         SUM(CASE WHEN exposure = p.exposure_a THEN successes ELSE 0 END) AS n_a,
         SUM(CASE WHEN exposure = p.exposure_a THEN eligible ELSE 0 END) AS d_a,
         SUM(CASE WHEN exposure = p.exposure_b THEN successes ELSE 0 END) AS n_b,
         SUM(CASE WHEN exposure = p.exposure_b THEN eligible ELSE 0 END) AS d_b
  FROM stratum_rates r CROSS JOIN params p
  WHERE exposure IN (p.exposure_a, p.exposure_b) GROUP BY stratum
), differences AS (
  SELECT *, n_a / NULLIF(d_a, 0) AS rate_a, n_b / NULLIF(d_b, 0) AS rate_b,
         n_b / NULLIF(d_b, 0) - n_a / NULLIF(d_a, 0) AS stratum_difference
  FROM grouped
), summary AS (
  SELECT *, SUM(n_a) OVER () / NULLIF(SUM(d_a) OVER (), 0) AS overall_rate_a,
         SUM(n_b) OVER () / NULLIF(SUM(d_b) OVER (), 0) AS overall_rate_b,
         d_a / NULLIF(SUM(d_a) OVER (), 0) AS weight_a,
         d_b / NULLIF(SUM(d_b) OVER (), 0) AS weight_b,
         (d_a + d_b) / NULLIF(SUM(d_a + d_b) OVER (), 0) AS pooled_weight,
         SUM(CASE WHEN d_a <= 0 OR d_b <= 0 THEN 1 ELSE 0 END) OVER () AS unsupported_strata,
         MIN(stratum_difference) OVER () AS minimum_difference,
         MAX(stratum_difference) OVER () AS maximum_difference
  FROM differences
)
SELECT ((SELECT count(*) FILTER (WHERE stratum IS NULL OR exposure IS NULL OR
                     (successes BETWEEN 0 AND eligible AND eligible >= 0) IS NOT TRUE) = 0 FROM stratum_rates)
         AND unsupported_strata = 0 AND p.exposure_a <> p.exposure_b
         AND abs(sum(pooled_weight) OVER () - 1) <= 1e-10) IS TRUE AS ok_support,
       s.*, p.exposure_a, p.exposure_b, overall_rate_b - overall_rate_a AS overall_difference,
       CASE WHEN unsupported_strata = 0 THEN SUM(pooled_weight * rate_a) OVER () END AS standardized_rate_a,
       CASE WHEN unsupported_strata = 0 THEN SUM(pooled_weight * rate_b) OVER () END AS standardized_rate_b,
       CASE WHEN unsupported_strata > 0 THEN 'undefined_support'
               WHEN minimum_difference > 0 AND overall_difference < 0 THEN 'strict_reversal'
               WHEN maximum_difference < 0 AND overall_difference > 0 THEN 'strict_reversal'
               ELSE 'no_strict_reversal' END AS reversal_status
FROM summary s CROSS JOIN params p ORDER BY stratum NULLS LAST;
```

## 判读与复验

整体和各层方向相反时对照统一权重后的差值。缺少共同支持的层单列。

独立对账分子分母，用权重与层内差解释总体。若严格反转取决于小样本层，固定分母，把一次成功改为失败或反向调整一次，在计数允许的范围内复算，检查是否变为持平或方向混合。该检验只说明结论对计数变化的敏感性。检查分层是否受结果或暴露影响，标准化明确参考人群且权重和为一。[辛普森悖论资料](https://ftp.cs.ucla.edu/pub/stat_ser/r414.pdf)

## 后续分析

标准化后方向反转或效应缩小时，将 exposure 当作两期标签交给[结构效应](../contribution/structural-effect.md)，核实组内与构成项。若各层本身异向，报告异质性，避免用单一调整率替代各层判断。

## 报告映射

每层并列展示层内差和总体差。总体差来自所有层的合计，每行重复同一参照值，不能相加。正文写明 exposure_b 减 exposure_a 的实际组名，列出两组总体率、关键层的成功数和分母。对照标准化率时说明共同权重来自两组合并后的样本。

```ava-view
{"type":"bar","x":"stratum","y":"stratum_difference","labels":{"stratum":"分层","stratum_difference":"层内差（百分点）","overall_difference":"总体差（百分点）","rate_a":"A 组率（%）","rate_b":"B 组率（%）","standardized_rate_a":"A 组标准化率（%）","standardized_rate_b":"B 组标准化率（%）","weight_a":"A 组内权重（%）","weight_b":"B 组内权重（%）","d_a":"A 组分母","d_b":"B 组分母","n_a":"A 组成功数","n_b":"B 组成功数","exposure_a":"A 组","exposure_b":"B 组","overall_rate_a":"A 组总体率（%）","overall_rate_b":"B 组总体率（%）"},"scale100":["stratum_difference","overall_difference","rate_a","rate_b","standardized_rate_a","standardized_rate_b","weight_a","weight_b","overall_rate_a","overall_rate_b"],"changes":[["rate_a","rate_b"],["standardized_rate_a","standardized_rate_b"],["weight_a","weight_b"],["overall_rate_a","overall_rate_b"]],"evidenceColumns":["exposure_a","exposure_b","n_a","d_a","n_b","d_b","rate_a","rate_b","weight_a","weight_b","overall_rate_a","overall_rate_b","standardized_rate_a","standardized_rate_b"],"companions":[{"caption":"各层在两组中的权重（%）","type":"bar","x":"stratum","y":"weight_a","legend":{"weight_a":"A 组","weight_b":"B 组"},"series":["weight_a","weight_b"]},{"caption":"同一层内的比率（%）","type":"column","x":"stratum","y":"rate_a","legend":{"rate_a":"A 组","rate_b":"B 组"},"series":["rate_a","rate_b"]}],"series":["stratum_difference","overall_difference"],"legend":{"stratum_difference":"层内差","overall_difference":"总体差"}}
```

## 图表表达

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "整体", "value": 74},
      {"category": "整体", "value": 33.8},
      {"category": "低意向", "value": 20},
      {"category": "低意向", "value": 28},
      {"category": "高意向", "value": 80},
      {"category": "高意向", "value": 86}
    ],
    "axisYTitle": "转化率（%）",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {
        "type": "path",
        "data": [{"category": "整体", "value": 74}, {"category": "整体", "value": 33.8}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "低意向", "value": 20}, {"category": "低意向", "value": 28}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "高意向", "value": 80}, {"category": "高意向", "value": 86}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "point",
        "data": [{"category": "整体", "value": 74}, {"category": "低意向", "value": 20}, {"category": "高意向", "value": 80}],
        "pulse": false,
        "style": {"fill": "#225ba7", "stroke": "#225ba7"}
      },
      {
        "type": "point",
        "data": [{"category": "整体", "value": 33.8}, {"category": "低意向", "value": 28}, {"category": "高意向", "value": 86}],
        "pulse": false,
        "style": {"fill": "#b82b70", "stroke": "#b82b70"}
      }
    ],
    "title": "方案 B 在两层的转化率都更高，总体却更低",
    "subtitle": "蓝色代表方案 A，粉色代表方案 B"
  },
  {
    "type": "table",
    "title": "方案 B 的低意向样本占九成，方案 A 仅占一成",
    "data": [
      {"意向层": "整体", "A：转化率 / n": "74% / 1000", "B：转化率 / n": "33.8% / 1000"},
      {"意向层": "低意向", "A：转化率 / n": "20% / 100", "B：转化率 / n": "28% / 900"},
      {"意向层": "高意向", "A：转化率 / n": "80% / 900", "B：转化率 / n": "86% / 100"}
    ]
  }
]
```
透明条形填总体和分层内 A、B 的 `rate × 100` 设定共同百分比坐标；每组用稳定颜色画 `point`，有完整对才用 `path` 相连。表列总体与各层的两率及分母；分别呈现观测率和标准化率，按 `reversal_status` 陈述。
