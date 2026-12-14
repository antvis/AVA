# 机会影响量估算

把可信基准上的缺口转换为明确的行动情景，写出覆盖、增益和成本假设。

## 适用场景

对比一个或多个明确情景的条件收益和实施规模。

## 数据要求

- `opportunity_segments(segment VARCHAR, eligible DOUBLE, successes DOUBLE, target_rate DOUBLE, adoption_fraction DOUBLE, unit_benefit DOUBLE, unit_targeting_cost DOUBLE, fixed_cost DOUBLE)` 每个互斥行动人群一行。
- 合格量正、成功数合法，目标与覆盖在 0–1，收益成本非负且同币种。每个触达对象承担单位触达成本，每个额外成功贡献单位收益，固定成本每个行动一次。
- 目标、覆盖与经济参数用已经确认的假设，另作可达性验证。

## 分析逻辑

从合法计数求现状率；假设不足时仍保留现状。以当前人群比率为基线，若有目标人群基线则按其重算。触达量 = 合格数 × 覆盖率，新增成功数 = 触达量 × 正向率差，净值 = 新增成功收益 − 触达成本 − 固定成本。无行动的对照设为零增益零成本。

## 限制

静态情景固定规模、未干预表现和单位经济；时间、机会相互作用、需求响应和真实可达效果需要额外证据。

## SQL 模板

DuckDB。
```sql
WITH opportunity_segments AS (
  SELECT {{segment}} AS segment, {{eligible}} AS eligible, {{successes}} AS successes,
         {{target_rate}} AS target_rate, {{adoption_fraction}} AS adoption_fraction,
         {{unit_benefit}} AS unit_benefit, {{unit_targeting_cost}} AS unit_targeting_cost,
         {{fixed_cost}} AS fixed_cost
  FROM {{source_relation}}
), observed AS (
  SELECT *, CASE WHEN ISFINITE(eligible) AND ISFINITE(successes)
                       AND eligible > 0 AND successes BETWEEN 0 AND eligible
                  THEN successes / eligible END AS observed_rate
  FROM opportunity_segments
), checked AS (
  SELECT *, observed_rate IS NOT NULL AND ISFINITE(target_rate) IS TRUE
         AND ISFINITE(adoption_fraction) IS TRUE AND ISFINITE(unit_benefit) IS TRUE
         AND ISFINITE(unit_targeting_cost) IS TRUE AND ISFINITE(fixed_cost) IS TRUE
         AND target_rate BETWEEN 0 AND 1 AND adoption_fraction BETWEEN 0 AND 1 AND unit_benefit >= 0
         AND unit_targeting_cost >= 0 AND fixed_cost >= 0 AS valid_scenario
  FROM observed
), amounts AS (
  SELECT *, CASE WHEN valid_scenario THEN eligible * adoption_fraction END AS targeted_entities,
         CASE WHEN valid_scenario
              THEN GREATEST(target_rate - observed_rate, 0) * eligible * adoption_fraction END AS additional_successes
  FROM checked
)
SELECT ((SELECT count(*) = count(DISTINCT segment) FROM opportunity_segments) AND valid_scenario) IS TRUE AS ok_scenario,
       *, additional_successes * unit_benefit AS scenario_benefit,
       CASE WHEN valid_scenario THEN targeted_entities * unit_targeting_cost + fixed_cost END AS scenario_cost,
       additional_successes * unit_benefit - targeted_entities * unit_targeting_cost - fixed_cost AS scenario_net_value
FROM amounts ORDER BY scenario_net_value DESC NULLS LAST, segment NULLS LAST;
```

## 判读与复验

试算盈亏平衡覆盖率。只有不重复计入共同成本时才合并情景。

新增数不能超过可纳入的未成功人群。目标不高于现状时增益零，成本仍可能存在。覆盖率指触达比例。互斥后才汇总，公共成本一次计。用授权的替代设定分析敏感性。

## 后续分析

用[基准差距](../opportunity/benchmark-gap.md)与[投入产出效率](../opportunity/input-output-efficiency.md)校验，必要时用试点或实验验证。

## 报告映射

```ava-view
{"type":"waterfall","start":"scenario_benefit","end":"scenario_net_value","labels":{"scenario_benefit":"情景收益","scenario_cost":"情景成本","scenario_net_value":"情景净值","segment":"人群"},"steps":["-scenario_cost"],"columns":["segment","scenario_benefit","scenario_cost","scenario_net_value"]}
```

## 图表表达

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "条件金额（千元）",
  "data": [
    {"category": "新增转化价值", "value": 37.632},
    {"category": "触达成本", "value": -8.96},
    {"category": "固定成本", "value": -3.872},
    {"category": "净收益", "isTotal": true}
  ]
}
```
瀑布从 `scenario_benefit` 起画负的触达成本和固定成本，末项用无 `value` 的总计，与 `scenario_net_value` 对账。成本无法拆分时用整体一步，旁边交代目标、覆盖和单位收益。
