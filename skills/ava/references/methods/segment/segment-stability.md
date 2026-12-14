# 群体稳定性分析

在多个可比时期检查相对同类参照的表现是否持续，保留每期有效覆盖。

## 适用场景

验证先前发现的群体差异是否依赖特定月份。

## 数据要求

- `segment_period_rates(period_start DATE, segment VARCHAR, successes DOUBLE, eligible DOUBLE)` 每个预计月份及互斥组一行。保持规则与结果观察窗，已确认空组计两个零，未知留空。
- 月初界定左闭右开的验证窗，验证前固定规则。成功数在 0 至分母内；两侧最小分母为正，至少两个验证期，实质差阈值以比率小数设置。

## 分析逻辑

把全集对齐到每月，分别算群体与剩余人群率。所有预期月份均有支持且同方向超过阈值才判稳定；保留每期差和两侧分母。

## 限制

相同实体跨期观测相关。稳定差可伴随成员和构成变化，可用固定队列或稳定 ID 的流动查看。

## SQL 模板

DuckDB。设置 `minimum_support`、`minimum_periods`、`minimum_gap` 和时间范围。
```sql
WITH segment_period_rates AS (
  SELECT CAST({{period_start}} AS DATE) AS period_start, {{segment}} AS segment,
         {{successes}} AS successes, {{eligible}} AS eligible
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{start_month}} AS DATE) AS start_month, CAST({{end_month}} AS DATE) AS end_month,
         {{minimum_support}} AS minimum_support, {{minimum_periods}} AS minimum_periods, {{minimum_gap}} AS minimum_gap
), calendar AS (
  SELECT CAST(g.month AS DATE) AS period_start
  FROM params,
       generate_series(start_month, end_month - INTERVAL '1 month', INTERVAL '1 month') AS g(month)
), scoped AS (
  SELECT r.* FROM segment_period_rates r JOIN calendar c USING (period_start)
), segments AS (
  SELECT DISTINCT segment FROM scoped
), aligned AS (
  SELECT c.period_start, s.segment, r.eligible, r.successes,
         isfinite(r.successes) AND isfinite(r.eligible) AND r.successes BETWEEN 0 AND r.eligible AS valid_counts
  FROM calendar c CROSS JOIN segments s
  LEFT JOIN scoped r ON r.period_start = c.period_start AND r.segment IS NOT DISTINCT FROM s.segment
), totals AS (
  SELECT *, SUM(eligible) OVER per_month AS month_eligible,
         SUM(successes) OVER per_month AS month_successes,
         COUNT(*) FILTER (WHERE valid_counts IS NOT TRUE) OVER per_month AS unsupported_segments
  FROM aligned
  WINDOW per_month AS (PARTITION BY period_start)
), rates AS (
  SELECT t.*, month_eligible - eligible AS reference_eligible,
         CASE WHEN valid_counts THEN successes / NULLIF(eligible, 0) END AS segment_rate,
         CASE WHEN unsupported_segments = 0
              THEN (month_successes - successes) / NULLIF(month_eligible - eligible, 0) END AS reference_rate
  FROM totals t
), gaps AS (
  SELECT r.*, CASE WHEN eligible >= p.minimum_support AND reference_eligible >= p.minimum_support
                   THEN segment_rate - reference_rate END AS rate_gap
  FROM rates r CROSS JOIN params p
), repetitions AS (
  SELECT g.*, COUNT(*) OVER per_segment AS expected_periods,
         COUNT(rate_gap) OVER per_segment AS valid_periods,
         COUNT(*) FILTER (WHERE rate_gap > 0 AND rate_gap >= p.minimum_gap) OVER per_segment AS above_periods,
         COUNT(*) FILTER (WHERE rate_gap < 0 AND rate_gap <= -p.minimum_gap) OVER per_segment AS below_periods
  FROM gaps g CROSS JOIN params p
  WINDOW per_segment AS (PARTITION BY segment)
)
SELECT ((SELECT count(*) = count(DISTINCT (period_start, segment)) AND count(*) = count(segment) FROM scoped)
             AND day(p.start_month) = 1 AND day(p.end_month) = 1 AND p.minimum_support > 0
             AND p.minimum_periods >= 2 AND p.minimum_gap BETWEEN 0 AND 1
             AND ((eligible IS NULL AND successes IS NULL) OR valid_counts)) IS TRUE AS ok_period_grain,
       r.*, CASE WHEN valid_periods < expected_periods OR valid_periods < p.minimum_periods
                 THEN 'insufficient_support'
                 WHEN above_periods = expected_periods THEN 'consistently_above'
                 WHEN below_periods = expected_periods THEN 'consistently_below'
                 ELSE 'varies_or_small' END AS stability_status
FROM repetitions r CROSS JOIN params p
ORDER BY segment NULLS LAST, period_start;
```

## 判读与复验

检查差异是否超过实质阈值并具有一致方向，零差不算胜出。再固定同一批合格主体复验，若方向改变，先解释进入和退出造成的构成变化。

按月对账组人数、成功数与全集，另查从未出现的应有组。组状态只用一次。补集未知时该期无法比较，组自身率仍可呈现。

## 后续分析

结合[群体提升](segment-lift.md)、[分层关联](../association/stratified-association.md)和[进出分解](../contribution/entry-exit-decomposition.md)。

## 报告映射

```ava-view
{"type":"line","x":"period_start","y":"rate_gap","labels":{"period_start":"月份","rate_gap":"相对对照组的差距（个百分点）","segment":"群体","segment_rate":"群体成功率（%）","reference_rate":"对照组成功率（%）"},"group":"segment","scale100":["rate_gap","segment_rate","reference_rate"]}
```

## 图表表达

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "6 月", "value": 1.2, "group": "常规会员"},
    {"time": "6 月", "value": 6.2, "group": "新注册"},
    {"time": "6 月", "value": -28.5, "group": "沉睡会员"},
    {"time": "6 月", "value": 15.2, "group": "高频会员"},
    {"time": "7 月", "value": 2.5, "group": "常规会员"},
    {"time": "7 月", "value": -4.1, "group": "新注册"},
    {"time": "7 月", "value": -19.6, "group": "沉睡会员"},
    {"time": "7 月", "value": 17.2, "group": "高频会员"},
    {"time": "8 月", "value": 6.8, "group": "常规会员"},
    {"time": "8 月", "value": -8.1, "group": "新注册"},
    {"time": "8 月", "value": -26.7, "group": "沉睡会员"},
    {"time": "8 月", "value": 22, "group": "高频会员"},
    {"time": "9 月", "value": 1.6, "group": "常规会员"},
    {"time": "9 月", "value": 0.6, "group": "新注册"},
    {"time": "9 月", "value": -26, "group": "沉睡会员"},
    {"time": "9 月", "value": 18.5, "group": "高频会员"},
    {"time": "10 月", "value": 1.2, "group": "常规会员"},
    {"time": "10 月", "value": 4.8, "group": "新注册"},
    {"time": "10 月", "value": -24.5, "group": "沉睡会员"},
    {"time": "10 月", "value": 13.3, "group": "高频会员"},
    {"time": "11 月", "value": 5.7, "group": "常规会员"},
    {"time": "11 月", "value": -6.2, "group": "新注册"},
    {"time": "11 月", "value": -25.1, "group": "沉睡会员"},
    {"time": "11 月", "value": 19.9, "group": "高频会员"}
  ],
  "axisYTitle": "相对其余会员的续订率差（百分点）",
  "annotations": [{"type": "rangeY", "range": [-2, 2], "label": "无实质差异区 ±2 pp"}]
}
```
`period_start → time`、`segment → group`、`rate_gap × 100 → value`，按真实日期排序，以 `minimum_gap × 100` 的正负对称界限绘 `rangeY`。缺期断线并沿用同实体色，保留覆盖表。`varies_or_small` 包含小变动和其他状态，需看实际方向。
