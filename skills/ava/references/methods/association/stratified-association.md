# 分层关联分析

对照总体与有业务意义分层内的数值关联，检查总体信号是否受群体构成影响。

## 适用场景

需要在事先定义的可比层内复核配对关系。

## 数据要求

- `stratified_pairs(entity_id VARCHAR, stratum VARCHAR, x DOUBLE, y DOUBLE)` 每独立实体一对一层，共同观测范围。空层保留。
- 分层依据避免结果泄漏。按层用完整配对。

## 分析逻辑

分别求分层和总体的支持数、方差与 Pearson 系数，显式范围字段区分总体和空层。

## 限制

范围变窄、样本稀疏和结果相关分层会影响解释，层内关系只适用于已观测范围。

## SQL 模板

DuckDB。设完整配对数的支持阈值。
```sql
WITH stratified_pairs AS (
  SELECT {{entity_id}} AS entity_id, {{stratum}} AS stratum, {{x}} AS x, {{y}} AS y
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_pairs}} AS minimum_pairs
), stats AS (
  SELECT CASE WHEN GROUPING(stratum) = 1 THEN 'overall' ELSE 'stratum' END AS scope,
         stratum, COUNT(*) AS source_n,
         COUNT(*) FILTER (WHERE x IS NOT NULL AND y IS NOT NULL) AS paired_n,
         STDDEV_SAMP(x) FILTER (WHERE y IS NOT NULL) AS sd_x,
         STDDEV_SAMP(y) FILTER (WHERE x IS NOT NULL) AS sd_y,
         CORR(y, x) AS raw_r
  FROM stratified_pairs GROUP BY GROUPING SETS ((stratum), ())
)
SELECT ((SELECT count(*) = count(DISTINCT entity_id) FROM stratified_pairs) AND p.minimum_pairs >= 3 AND paired_n <= source_n) IS TRUE AS ok_pairs,
       CASE WHEN s.scope = 'overall' THEN '总体' WHEN s.stratum IS NULL THEN '未分层'
            ELSE '分层 ' || CAST(s.stratum AS VARCHAR) END AS member,
       s.scope, s.stratum, s.source_n, s.paired_n, source_n - paired_n AS excluded_pairs,
       CASE WHEN paired_n >= p.minimum_pairs AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < p.minimum_pairs THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats s CROSS JOIN params p
ORDER BY scope, stratum NULLS LAST;
```

## 判读与复验

整体关系在分层后消失时，核实组间差异及各层样本覆盖。

分层与总体的源行、完整对和排除量对账。检查 x／y 在层间是否重叠，总体系数直接算。保留无配对层，解释前说明选择层的原因。

## 后续分析

若层内与总体符号相反，先用 detail-sql 比较各层 x 的重叠范围。层间没有共同支持时不外推。对两组率差做[辛普森悖论](simpsons-paradox.md)检查，层内有明显弯曲时用[非线性关联](nonlinear-association.md)。

## 报告映射

用 SQL 的 `member` 区分总体、分层和未分层样本。各项均可计算时画相关系数并列条形图。表中逐层给有效配对和排除数，需要核对共同支持时追加分层散点。

```ava-view
{"type":"table","columns":["scope","stratum","paired_n","excluded_pairs","pearson_r","status"],"labels":{"scope":"范围","stratum":"分层","paired_n":"有效配对","excluded_pairs":"未配对","pearson_r":"相关系数","status":"计算状态","member":"比较对象"},"companions":[{"type":"bar","x":"member","y":"pearson_r","caption":"总体与各层的相关方向及强度"}]}
```

## 图表表达

```gpt-vis
[
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "华东"},
      {"x": 5.41, "y": 109.9, "region": "华东"},
      {"x": 3.46, "y": 102.4, "region": "华东"},
      {"x": 9.25, "y": 123.2, "region": "华东"},
      {"x": 8.73, "y": 124.2, "region": "华东"},
      {"x": 5.6, "y": 105.5, "region": "华东"},
      {"x": 8.29, "y": 109, "region": "华东"},
      {"x": 8.95, "y": 118.9, "region": "华东"},
      {"x": 8.18, "y": 113.4, "region": "华东"},
      {"x": 8.92, "y": 129.9, "region": "华东"},
      {"x": 6.1, "y": 104.4, "region": "华东"},
      {"x": 3.66, "y": 93.3, "region": "华东"},
      {"x": 3.95, "y": 99.2, "region": "华东"},
      {"x": 6.87, "y": 118.1, "region": "华东"},
      {"x": 5.9, "y": 111.6, "region": "华东"},
      {"x": 8.32, "y": 124.5, "region": "华东"},
      {"x": 14.26, "y": 74.1, "region": "华南"},
      {"x": 15.04, "y": 85.3, "region": "华南"},
      {"x": 17.93, "y": 91.2, "region": "华南"},
      {"x": 14.68, "y": 74.1, "region": "华南"},
      {"x": 16.88, "y": 92.9, "region": "华南"},
      {"x": 13.36, "y": 76.4, "region": "华南"},
      {"x": 12.2, "y": 75.7, "region": "华南"},
      {"x": 14.73, "y": 83.8, "region": "华南"},
      {"x": 12.08, "y": 72.9, "region": "华南"},
      {"x": 14.11, "y": 86.5, "region": "华南"},
      {"x": 17.42, "y": 86.9, "region": "华南"},
      {"x": 14.15, "y": 81.6, "region": "华南"},
      {"x": 16.22, "y": 95, "region": "华南"},
      {"x": 14.37, "y": 85.8, "region": "华南"},
      {"x": 14.53, "y": 83.4, "region": "华南"},
      {"x": 17.14, "y": 94.4, "region": "华南"},
      {"x": 20.3, "y": 46.2, "region": "华北"},
      {"x": 23.02, "y": 58.2, "region": "华北"},
      {"x": 26.23, "y": 70.6, "region": "华北"},
      {"x": 23.13, "y": 48.6, "region": "华北"},
      {"x": 25.05, "y": 66.6, "region": "华北"},
      {"x": 22.27, "y": 56.1, "region": "华北"},
      {"x": 23.9, "y": 58, "region": "华北"},
      {"x": 20.89, "y": 50.8, "region": "华北"},
      {"x": 21.06, "y": 43.2, "region": "华北"},
      {"x": 24.04, "y": 56.2, "region": "华北"},
      {"x": 24.86, "y": 68.2, "region": "华北"},
      {"x": 22.32, "y": 46.7, "region": "华北"},
      {"x": 20.42, "y": 47.4, "region": "华北"},
      {"x": 22.74, "y": 61.5, "region": "华北"},
      {"x": 25.93, "y": 61.3, "region": "华北"},
      {"x": 25.24, "y": 63.6, "region": "华北"}
    ],
    "axisXTitle": "折扣率（%）",
    "axisYTitle": "销量（件/日）",
    "style": {"mark": {"point": {"fillOpacity": 0.85, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "华东"}, "style": {"dimOpacity": 0.3}}],
    "title": "华东的折扣率与销量呈正相关",
    "subtitle": "深色为本区 16 个样本，Pearson r 为 0.875"
  },
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "华东"},
      {"x": 5.41, "y": 109.9, "region": "华东"},
      {"x": 3.46, "y": 102.4, "region": "华东"},
      {"x": 9.25, "y": 123.2, "region": "华东"},
      {"x": 8.73, "y": 124.2, "region": "华东"},
      {"x": 5.6, "y": 105.5, "region": "华东"},
      {"x": 8.29, "y": 109, "region": "华东"},
      {"x": 8.95, "y": 118.9, "region": "华东"},
      {"x": 8.18, "y": 113.4, "region": "华东"},
      {"x": 8.92, "y": 129.9, "region": "华东"},
      {"x": 6.1, "y": 104.4, "region": "华东"},
      {"x": 3.66, "y": 93.3, "region": "华东"},
      {"x": 3.95, "y": 99.2, "region": "华东"},
      {"x": 6.87, "y": 118.1, "region": "华东"},
      {"x": 5.9, "y": 111.6, "region": "华东"},
      {"x": 8.32, "y": 124.5, "region": "华东"},
      {"x": 14.26, "y": 74.1, "region": "华南"},
      {"x": 15.04, "y": 85.3, "region": "华南"},
      {"x": 17.93, "y": 91.2, "region": "华南"},
      {"x": 14.68, "y": 74.1, "region": "华南"},
      {"x": 16.88, "y": 92.9, "region": "华南"},
      {"x": 13.36, "y": 76.4, "region": "华南"},
      {"x": 12.2, "y": 75.7, "region": "华南"},
      {"x": 14.73, "y": 83.8, "region": "华南"},
      {"x": 12.08, "y": 72.9, "region": "华南"},
      {"x": 14.11, "y": 86.5, "region": "华南"},
      {"x": 17.42, "y": 86.9, "region": "华南"},
      {"x": 14.15, "y": 81.6, "region": "华南"},
      {"x": 16.22, "y": 95, "region": "华南"},
      {"x": 14.37, "y": 85.8, "region": "华南"},
      {"x": 14.53, "y": 83.4, "region": "华南"},
      {"x": 17.14, "y": 94.4, "region": "华南"},
      {"x": 20.3, "y": 46.2, "region": "华北"},
      {"x": 23.02, "y": 58.2, "region": "华北"},
      {"x": 26.23, "y": 70.6, "region": "华北"},
      {"x": 23.13, "y": 48.6, "region": "华北"},
      {"x": 25.05, "y": 66.6, "region": "华北"},
      {"x": 22.27, "y": 56.1, "region": "华北"},
      {"x": 23.9, "y": 58, "region": "华北"},
      {"x": 20.89, "y": 50.8, "region": "华北"},
      {"x": 21.06, "y": 43.2, "region": "华北"},
      {"x": 24.04, "y": 56.2, "region": "华北"},
      {"x": 24.86, "y": 68.2, "region": "华北"},
      {"x": 22.32, "y": 46.7, "region": "华北"},
      {"x": 20.42, "y": 47.4, "region": "华北"},
      {"x": 22.74, "y": 61.5, "region": "华北"},
      {"x": 25.93, "y": 61.3, "region": "华北"},
      {"x": 25.24, "y": 63.6, "region": "华北"}
    ],
    "axisXTitle": "折扣率（%）",
    "axisYTitle": "销量（件/日）",
    "style": {"mark": {"point": {"fillOpacity": 0.85, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "华南"}, "style": {"dimOpacity": 0.3}}],
    "title": "华南的折扣率与销量呈正相关",
    "subtitle": "深色为本区 16 个样本，Pearson r 为 0.809"
  },
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "华东"},
      {"x": 5.41, "y": 109.9, "region": "华东"},
      {"x": 3.46, "y": 102.4, "region": "华东"},
      {"x": 9.25, "y": 123.2, "region": "华东"},
      {"x": 8.73, "y": 124.2, "region": "华东"},
      {"x": 5.6, "y": 105.5, "region": "华东"},
      {"x": 8.29, "y": 109, "region": "华东"},
      {"x": 8.95, "y": 118.9, "region": "华东"},
      {"x": 8.18, "y": 113.4, "region": "华东"},
      {"x": 8.92, "y": 129.9, "region": "华东"},
      {"x": 6.1, "y": 104.4, "region": "华东"},
      {"x": 3.66, "y": 93.3, "region": "华东"},
      {"x": 3.95, "y": 99.2, "region": "华东"},
      {"x": 6.87, "y": 118.1, "region": "华东"},
      {"x": 5.9, "y": 111.6, "region": "华东"},
      {"x": 8.32, "y": 124.5, "region": "华东"},
      {"x": 14.26, "y": 74.1, "region": "华南"},
      {"x": 15.04, "y": 85.3, "region": "华南"},
      {"x": 17.93, "y": 91.2, "region": "华南"},
      {"x": 14.68, "y": 74.1, "region": "华南"},
      {"x": 16.88, "y": 92.9, "region": "华南"},
      {"x": 13.36, "y": 76.4, "region": "华南"},
      {"x": 12.2, "y": 75.7, "region": "华南"},
      {"x": 14.73, "y": 83.8, "region": "华南"},
      {"x": 12.08, "y": 72.9, "region": "华南"},
      {"x": 14.11, "y": 86.5, "region": "华南"},
      {"x": 17.42, "y": 86.9, "region": "华南"},
      {"x": 14.15, "y": 81.6, "region": "华南"},
      {"x": 16.22, "y": 95, "region": "华南"},
      {"x": 14.37, "y": 85.8, "region": "华南"},
      {"x": 14.53, "y": 83.4, "region": "华南"},
      {"x": 17.14, "y": 94.4, "region": "华南"},
      {"x": 20.3, "y": 46.2, "region": "华北"},
      {"x": 23.02, "y": 58.2, "region": "华北"},
      {"x": 26.23, "y": 70.6, "region": "华北"},
      {"x": 23.13, "y": 48.6, "region": "华北"},
      {"x": 25.05, "y": 66.6, "region": "华北"},
      {"x": 22.27, "y": 56.1, "region": "华北"},
      {"x": 23.9, "y": 58, "region": "华北"},
      {"x": 20.89, "y": 50.8, "region": "华北"},
      {"x": 21.06, "y": 43.2, "region": "华北"},
      {"x": 24.04, "y": 56.2, "region": "华北"},
      {"x": 24.86, "y": 68.2, "region": "华北"},
      {"x": 22.32, "y": 46.7, "region": "华北"},
      {"x": 20.42, "y": 47.4, "region": "华北"},
      {"x": 22.74, "y": 61.5, "region": "华北"},
      {"x": 25.93, "y": 61.3, "region": "华北"},
      {"x": 25.24, "y": 63.6, "region": "华北"}
    ],
    "axisXTitle": "折扣率（%）",
    "axisYTitle": "销量（件/日）",
    "style": {"mark": {"point": {"fillOpacity": 0.85, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "华北"}, "style": {"dimOpacity": 0.3}}],
    "title": "华北的折扣率与销量呈正相关",
    "subtitle": "深色为本区 16 个样本，Pearson r 为 0.858"
  },
  {
    "title": "合并三个地区后，折扣率与销量呈负相关",
    "subtitle": "48 个样本的 Pearson r 为 −0.825",
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "group": "华东"},
      {"x": 5.41, "y": 109.9, "group": "华东"},
      {"x": 3.46, "y": 102.4, "group": "华东"},
      {"x": 9.25, "y": 123.2, "group": "华东"},
      {"x": 8.73, "y": 124.2, "group": "华东"},
      {"x": 5.6, "y": 105.5, "group": "华东"},
      {"x": 8.29, "y": 109, "group": "华东"},
      {"x": 8.95, "y": 118.9, "group": "华东"},
      {"x": 8.18, "y": 113.4, "group": "华东"},
      {"x": 8.92, "y": 129.9, "group": "华东"},
      {"x": 6.1, "y": 104.4, "group": "华东"},
      {"x": 3.66, "y": 93.3, "group": "华东"},
      {"x": 3.95, "y": 99.2, "group": "华东"},
      {"x": 6.87, "y": 118.1, "group": "华东"},
      {"x": 5.9, "y": 111.6, "group": "华东"},
      {"x": 8.32, "y": 124.5, "group": "华东"},
      {"x": 14.26, "y": 74.1, "group": "华南"},
      {"x": 15.04, "y": 85.3, "group": "华南"},
      {"x": 17.93, "y": 91.2, "group": "华南"},
      {"x": 14.68, "y": 74.1, "group": "华南"},
      {"x": 16.88, "y": 92.9, "group": "华南"},
      {"x": 13.36, "y": 76.4, "group": "华南"},
      {"x": 12.2, "y": 75.7, "group": "华南"},
      {"x": 14.73, "y": 83.8, "group": "华南"},
      {"x": 12.08, "y": 72.9, "group": "华南"},
      {"x": 14.11, "y": 86.5, "group": "华南"},
      {"x": 17.42, "y": 86.9, "group": "华南"},
      {"x": 14.15, "y": 81.6, "group": "华南"},
      {"x": 16.22, "y": 95, "group": "华南"},
      {"x": 14.37, "y": 85.8, "group": "华南"},
      {"x": 14.53, "y": 83.4, "group": "华南"},
      {"x": 17.14, "y": 94.4, "group": "华南"},
      {"x": 20.3, "y": 46.2, "group": "华北"},
      {"x": 23.02, "y": 58.2, "group": "华北"},
      {"x": 26.23, "y": 70.6, "group": "华北"},
      {"x": 23.13, "y": 48.6, "group": "华北"},
      {"x": 25.05, "y": 66.6, "group": "华北"},
      {"x": 22.27, "y": 56.1, "group": "华北"},
      {"x": 23.9, "y": 58, "group": "华北"},
      {"x": 20.89, "y": 50.8, "group": "华北"},
      {"x": 21.06, "y": 43.2, "group": "华北"},
      {"x": 24.04, "y": 56.2, "group": "华北"},
      {"x": 24.86, "y": 68.2, "group": "华北"},
      {"x": 22.32, "y": 46.7, "group": "华北"},
      {"x": 20.42, "y": 47.4, "group": "华北"},
      {"x": 22.74, "y": 61.5, "group": "华北"},
      {"x": 25.93, "y": 61.3, "group": "华北"},
      {"x": 25.24, "y": 63.6, "group": "华北"}
    ],
    "axisXTitle": "折扣率（%）",
    "axisYTitle": "销量（件/日）",
    "style": {"mark": {"point": {"fillOpacity": 0.3, "strokeOpacity": 0}}}
  }
]
```
各分面共用全部有效配对和相同刻度，`highlight` 突出当前层，其他层的点仍可见，便于检查横轴范围是否重叠。分层系数和样本量仅用当前层计算，总体图按真实层分组。系数与样本数来自查询，缺支持时省略系数。

## 分层散点视图

与汇总使用相同样本和层键。逐层对照 paired_n，缺失配对留在汇总表。空层标签和实际层名用不同前缀，避免把未知并入已有层。不输出实体标识。同坐标可能重合，样本量以表为准。

```detail-sql
WITH pairs AS (
  SELECT {{entity_id}} AS entity_id, {{stratum}} AS stratum, {{x}} AS x, {{y}} AS y
  FROM {{source_relation}}
), coverage AS (
  SELECT count(*) = count(DISTINCT entity_id) AS unique_subjects,
         count(*) FILTER (WHERE x IS NOT NULL AND y IS NOT NULL) AS paired_n
  FROM pairs
)
SELECT (unique_subjects AND {{minimum_pairs}} >= 3 AND count(*) OVER () = paired_n) IS TRUE AS ok_pairs,
       CASE WHEN stratum IS NULL THEN '未分层' ELSE '分层 ' || CAST(stratum AS VARCHAR) END AS layer,
       x, y, count(*) OVER (PARTITION BY stratum) AS layer_n
FROM pairs CROSS JOIN coverage
WHERE x IS NOT NULL AND y IS NOT NULL
ORDER BY layer, x, y;
```

```detail-view
{"type":"scatter","x":"x","y":"y","group":"layer","labels":{"x":"解释变量","y":"结果变量","layer":"分层","layer_n":"层内配对数"},"evidenceColumns":["layer_n"]}
```
