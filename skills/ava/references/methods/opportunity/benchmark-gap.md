# 基准差距分析

找到相对于可靠基准的缺口，按可改善规模排序。

## 适用场景

在业务目标或可比同类基准已确定时计算条件性新增成功数。

## 数据要求

- `segment_targets(segment VARCHAR, eligible DOUBLE, successes DOUBLE, target_rate DOUBLE)` 同期、互斥、资格与成功定义明确。
- 分母正、成功数在 0 至分母内、目标在 0–1 内。目标来自确认的业务目标或可比参照。缺目标时保留现状率，目标差距和新增量留空。

## 分析逻辑

用已核实的计数求现状率，将正差乘合格数。互斥同类对照可用（同类总成功数 − 本组成功数）／（同类总合格量 − 本组合格量）。参考缺失时保留现状，缺口和条件结果留空。

## 限制

可达性、采纳率、成本和因果提升另行验证。

## SQL 模板

DuckDB。
```sql
WITH segment_targets AS (
  SELECT {{segment}} AS segment, {{eligible}} AS eligible, {{successes}} AS successes,
         {{target_rate}} AS target_rate
  FROM {{source_relation}}
), observed AS (
  SELECT *, CASE WHEN ISFINITE(eligible) AND ISFINITE(successes)
                       AND eligible > 0 AND successes BETWEEN 0 AND eligible
                  THEN successes / eligible END AS observed_rate
  FROM segment_targets
), checked AS (
  SELECT *, observed_rate IS NOT NULL AND COALESCE(target_rate BETWEEN 0 AND 1, FALSE) AS valid_input
  FROM observed
), gaps AS (
  SELECT *, CASE WHEN valid_input THEN target_rate - observed_rate END AS rate_gap
  FROM checked
)
SELECT ((SELECT count(*) = count(DISTINCT segment) FROM segment_targets) AND observed_rate IS NOT NULL
        AND (target_rate IS NULL OR valid_input)) IS TRUE AS ok_target,
       *, CASE WHEN valid_input THEN GREATEST(rate_gap, 0) * eligible END AS scenario_additional_successes,
       CASE WHEN valid_input THEN 100.0 * rate_gap END AS gap_percentage_points,
       CASE WHEN target_rate IS NULL THEN 'missing_target'
            WHEN NOT valid_input THEN 'invalid_input'
            WHEN rate_gap <= 0 THEN 'at_or_above_target'
            ELSE 'below_target_scenario' END AS opportunity_status
FROM gaps
ORDER BY scenario_additional_successes DESC NULLS LAST, segment NULLS LAST;
```

## 判读与复验

区分率差和可改善总量。优先级不一致时核实资格分母和目标可达性。将覆盖率与采纳率代入可改善总量，求两个候选的收益排序在哪个采纳率处反转。

规模和混合构成固定、目标达成是情景假设。分数人数也是估算。对账各组规模并排查资格、生命周期、地域和难度差异；小分母的差距可能绝对机会小。缺目标时说明需要的参照。

## 后续分析

用[漏斗瓶颈](funnel-bottleneck.md)或[机会情景](../scenario/opportunity-impact.md)补足。

## 报告映射

```ava-view
{"type":"bar","x":"segment","y":"scenario_additional_successes","labels":{"segment":"分组","scenario_additional_successes":"按目标估计的新增成功数","observed_rate":"实际率（%）","target_rate":"目标率（%）","rate_gap":"目标与实际之差（个百分点）","eligible":"合格分母"},"scale100":["observed_rate","target_rate","rate_gap"],"evidenceColumns":["eligible","observed_rate","target_rate","rate_gap"],"caption":"达标时预计新增的成功数","companions":[{"caption":"各组实际率与目标率（%）","type":"column","x":"segment","y":"observed_rate","series":["observed_rate","target_rate"]}]}
```

## 图表表达

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "成都", "value": 28},
      {"category": "杭州", "value": 29},
      {"category": "广州", "value": 31},
      {"category": "苏州", "value": 34.3},
      {"category": "北京", "value": 39}
    ],
    "axisYTitle": "激活率（%）",
    "annotations": [
      {
        "type": "point",
        "data": [
          {"category": "成都", "value": 36},
          {"category": "杭州", "value": 34},
          {"category": "广州", "value": 36},
          {"category": "苏州", "value": 36},
          {"category": "北京", "value": 37}
        ],
        "label": "目标",
        "pulse": false
      }
    ]
  },
  {
    "type": "table",
    "title": "若补齐目标差距，成都和杭州预计各增加约 110 人",
    "data": [
      {"城市": "成都", "目标（%）": 36, "差距（百分点）": 8, "预计增量（人）": 112},
      {"城市": "杭州", "目标（%）": 34, "差距（百分点）": 5, "预计增量（人）": 110},
      {"城市": "广州", "目标（%）": 36, "差距（百分点）": 5, "预计增量（人）": 92},
      {"城市": "苏州", "目标（%）": 36, "差距（百分点）": 1.7, "预计增量（人）": 19},
      {"城市": "北京", "目标（%）": 37, "差距（百分点）": -2, "预计增量（人）": 0}
    ]
  }
]
```
`segment` 作类目，`observed_rate × 100` 为柱，`point` 标有效 `target_rate × 100`。证据表给 `gap_percentage_points`、`scenario_additional_successes` 和分母，按有支持的新增量排序，无效目标不作点。
