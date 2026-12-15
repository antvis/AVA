# 特殊子群体发现

在可解释的单维和有限交叉维度中寻找表现不同的群体，用样本规模、差值和受影响数决定先查谁。

## 适用场景

需要从合格总体发现有实际量级的特殊群体。

## 数据要求

- `entity_outcomes(entity_id VARCHAR, region VARCHAR, channel VARCHAR, success BOOLEAN)`，每个独立合格实体一行，属性稳定且在结果前可用，结果非空。
- 预先选候选维度和两侧的正支持下限。两个单维和交叉群体之间可以重叠，空属性单列。
- `region`、`channel` 是维度一、维度二的参数名，可绑定任意两个分类字段。图注写明实际名称。单维结果用 key1 存放所选维度的值，交叉结果按维度顺序使用 key1 和 key2。

## 分析逻辑

与互斥补集比较成功率，保留百分点差及按补集率计算的预期成功数差。按有支持的绝对影响再按率差排序。在另一批独立数据固定原条件复核。

## 限制

按结果挑属性、重叠规则和小样本易形成选择偏差，独立批次方能验证。

## SQL 模板

DuckDB。在 `params` 设下限，在 `candidates` 调整候选维度。
```sql
WITH entity_outcomes AS (
  SELECT {{entity_id}} AS entity_id, {{region}} AS region, {{channel}} AS channel,
         CAST({{success}} AS BOOLEAN) AS success
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_support}} AS minimum_support
), totals AS (
  SELECT COUNT(*) AS population_n, COUNT(*) FILTER (WHERE success) AS population_successes FROM entity_outcomes
), candidates AS (
  SELECT 'region' AS predicate_type, region AS key1, CAST(NULL AS VARCHAR) AS key2, success FROM entity_outcomes
  UNION ALL
  SELECT 'channel', channel, CAST(NULL AS VARCHAR), success FROM entity_outcomes
  UNION ALL
  SELECT 'region_channel', region, channel, success FROM entity_outcomes
), grouped AS (
  SELECT predicate_type, key1, key2, COUNT(*) AS support_n,
         COUNT(*) FILTER (WHERE success) AS successes
  FROM candidates GROUP BY 1, 2, 3
), rates AS (
  SELECT g.*, t.population_n, population_n - support_n AS complement_n,
         population_successes - successes AS complement_successes,
         successes * 1.0 / support_n AS subgroup_rate,
         (population_successes - successes) * 1.0 / NULLIF(population_n - support_n, 0) AS complement_rate
  FROM grouped g CROSS JOIN totals t
)
SELECT ((SELECT count(*) = count(DISTINCT entity_id) AND count(*) = count(success) FROM entity_outcomes)
             AND p.minimum_support > 0 AND isfinite(p.minimum_support)
             AND support_n + complement_n = population_n AND successes BETWEEN 0 AND support_n) IS TRUE AS ok_population,
       r.*, CASE predicate_type WHEN 'region' THEN '维度一' WHEN 'channel' THEN '维度二'
               WHEN 'region_channel' THEN '维度一 × 维度二' END AS dimension_role,
       subgroup_rate - complement_rate AS rate_gap,
       successes - complement_rate * support_n AS successes_relative_to_complement,
       support_n * 1.0 / population_n AS population_share,
       support_n >= p.minimum_support AND complement_n >= p.minimum_support AS sufficient_screening_support
FROM rates r CROSS JOIN params p
ORDER BY sufficient_screening_support DESC, ABS(successes_relative_to_complement) DESC NULLS LAST,
         ABS(rate_gap) DESC NULLS LAST, predicate_type, key1 NULLS LAST, key2 NULLS LAST;
```

## 判读与复验

冻结发现集的候选条件，再[左连接独立留出样本](../../statistics.md#冻结名单复验)。未命中、方向逆转与覆盖不足都保留。搜索多个条件时，报告尝试范围。若无法留出样本，将发现列为待检验线索。校正时计入完整比较族，只校正入选者不能消除选择偏差。

检查每个候选与补集的样本数和成功数对账。报告支持阈值。叠加估计前先确定互斥归属，避免同一实体多算。

## 后续分析

进一步算[群体提升幅度](segment-lift.md)，用[群体稳定性](segment-stability.md)比较另一时期。

## 报告映射

只画两侧样本均达标的候选。维度组合与条件共同标识候选，率差按群体减补集计算。保留全部搜索范围和样本量，未达标和待复核项不能当作验证结果。

```ava-view
{"type":"table","columns":["dimension_role","key1","key2","support_n","complement_n","rate_gap","sufficient_screening_support"],"labels":{"predicate_type":"分区代码","key1":"条件一","key2":"条件二","support_n":"群体样本量","complement_n":"对照样本量","rate_gap":"相对对照组的差距（个百分点）","sufficient_screening_support":"样本达标","subgroup_rate":"群体成功率（%）","complement_rate":"对照组成功率（%）","population_share":"覆盖比（%）","dimension_role":"维度组合"},"scale100":["rate_gap","subgroup_rate","complement_rate","population_share"],"companions":[{"type":"bar","where":{"sufficient_screening_support":true},"keys":["dimension_role","key1","key2"],"y":"rate_gap","caption":"样本达标的候选与各自补集的率差，候选可能重叠，不能相加"}]}
```

## 图表表达

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "华东 × App", "value": 19.4},
      {"category": "华东 × App", "value": 24.3},
      {"category": "华北 × 网页", "value": -16.1},
      {"category": "华北 × 网页", "value": -19.3},
      {"category": "App", "value": 8.7},
      {"category": "App", "value": 11.6},
      {"category": "沉默用户", "value": -17.3},
      {"category": "沉默用户", "value": -17.3}
    ],
    "axisYTitle": "相对其余用户的转化率差（百分点）",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {"type": "thresholdY", "threshold": 0, "label": "无差异"},
      {
        "type": "path",
        "data": [{"category": "华东 × App", "value": 19.4}, {"category": "华东 × App", "value": 24.3}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "华北 × 网页", "value": -16.1}, {"category": "华北 × 网页", "value": -19.3}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "App", "value": 8.7}, {"category": "App", "value": 11.6}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "point",
        "data": [
          {"category": "华东 × App", "value": 19.4},
          {"category": "华北 × 网页", "value": -16.1},
          {"category": "App", "value": 8.7},
          {"category": "沉默用户", "value": -17.3}
        ],
        "pulse": false,
        "style": {"fill": "#225ba7", "stroke": "#225ba7"}
      },
      {
        "type": "point",
        "data": [
          {"category": "华东 × App", "value": 24.3},
          {"category": "华北 × 网页", "value": -19.3},
          {"category": "App", "value": 11.6},
          {"category": "沉默用户", "value": -17.3}
        ],
        "pulse": false,
        "style": {"fill": "#b82b70", "stroke": "#b82b70"}
      }
    ],
    "title": "华东 App 用户在两批样本中的转化率优势都最大",
    "subtitle": "蓝色代表发现样本，粉色代表独立验证样本"
  },
  {
    "type": "table",
    "title": "四个子群体在两批样本中均达到人数门槛",
    "subtitle": "每格为转化率差（百分点）和样本数，样本量门槛为 120 人",
    "data": [
      {"子群体": "华东 × App", "发现：差 / n": "19.4 / 390", "验证：差 / n": "24.3 / 290"},
      {"子群体": "华北 × 网页", "发现：差 / n": "-16.1 / 338", "验证：差 / n": "-19.3 / 252"},
      {"子群体": "App", "发现：差 / n": "8.7 / 910", "验证：差 / n": "11.6 / 725"},
      {"子群体": "沉默用户", "发现：差 / n": "-17.3 / 300", "验证：差 / n": "-17.3 / 213"}
    ]
  }
]
```
用透明条形建立分类尺度、`thresholdY` 给零线，在有支持的 `rate_gap × 100` 画发现与复核两点，完整对用 `path` 连线。给两批的样本量与差值；独立复核缺失时只标探索数据。
