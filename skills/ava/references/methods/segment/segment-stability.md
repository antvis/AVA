# 群体稳定性分析

在多个可比时期检查相对同类参照的表现是否持续，保留每期有效覆盖。

## 适用场景

验证先前发现的群体差异是否依赖特定月份。

## 数据要求

- `segment_period_rates(period_start DATE, segment VARCHAR, successes DOUBLE, eligible DOUBLE)` 每个预计月份及互斥组一行。保持规则与结果观察窗，已确认空组计两个零，未知留空。
- 月初界定左闭右开的验证窗，验证前固定规则。成功数与分母按同一单位计数，均为整数，成功数在 0 至分母内。两侧最小分母为正，至少两个验证期，实质差阈值以比率小数设置（最多 14 位小数）。

## 分析逻辑

把全集对齐到每月，分别算群体与剩余人群率。所有预期月份均有支持，且每期率差方向相同、非零、绝对值达到阈值（含等号）才判稳定。用原始计数通分后与定点阈值交叉相乘，避免两个浮点比率相减改变判断。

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
         {{minimum_support}} AS minimum_support, {{minimum_periods}} AS minimum_periods,
         {{minimum_gap}} AS raw_gap, TRY_CAST(raw_gap::VARCHAR AS DECIMAL(16,14)) AS minimum_gap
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
         r.successes = TRY_CAST(r.successes AS BIGINT) AND r.eligible = TRY_CAST(r.eligible AS BIGINT)
           AND r.successes BETWEEN 0 AND r.eligible AS valid_counts
  FROM calendar c CROSS JOIN segments s
  LEFT JOIN scoped r ON r.period_start = c.period_start AND r.segment IS NOT DISTINCT FROM s.segment
), totals AS (
  SELECT *, SUM(TRY_CAST(eligible AS BIGINT)) OVER per_month AS month_eligible,
         SUM(TRY_CAST(successes AS BIGINT)) OVER per_month AS month_successes,
         COUNT(*) FILTER (WHERE valid_counts IS NOT TRUE) OVER per_month AS unsupported_segments
  FROM aligned
  WINDOW per_month AS (PARTITION BY period_start)
), rates AS (
  SELECT t.*, month_eligible - TRY_CAST(eligible AS BIGINT) AS reference_eligible,
         CASE WHEN valid_counts THEN successes / NULLIF(eligible, 0) END AS segment_rate,
         CASE WHEN unsupported_segments = 0
              THEN (month_successes - successes::BIGINT) / NULLIF(month_eligible - eligible::BIGINT, 0) END AS reference_rate
  FROM totals t
), fractions AS (
  SELECT r.*,
         CASE WHEN reference_rate IS NOT NULL AND eligible >= p.minimum_support AND reference_eligible >= p.minimum_support
              THEN successes::HUGEINT * month_eligible - eligible::HUGEINT * month_successes END AS gap_n,
         TRY_CAST(eligible AS HUGEINT) * reference_eligible AS gap_d
  FROM rates r CROSS JOIN params p
), gaps AS (
  SELECT f.*, gap_n / NULLIF(gap_d, 0) AS rate_gap,
         TRY_CAST(gap_n AS DECIMAL(38,14)) AS comparison,
         TRY(p.minimum_gap * gap_d) AS cutoff
  FROM fractions f CROSS JOIN params p
), repetitions AS (
  SELECT g.*, COUNT(*) OVER per_segment AS expected_periods,
         COUNT(rate_gap) OVER per_segment AS valid_periods,
         COUNT(*) FILTER (WHERE gap_n > 0 AND comparison >= cutoff) OVER per_segment AS above_periods,
         COUNT(*) FILTER (WHERE gap_n < 0 AND comparison <= -cutoff) OVER per_segment AS below_periods
  FROM gaps g
  WINDOW per_segment AS (PARTITION BY segment)
)
SELECT ((SELECT count(*) = count(DISTINCT (period_start, segment)) AND count(*) = count(segment) FROM scoped)
             AND day(p.start_month) = 1 AND day(p.end_month) = 1 AND p.minimum_support > 0
             AND isfinite(p.minimum_support) AND isfinite(p.minimum_periods)
             AND p.minimum_periods >= 2 AND p.minimum_periods = floor(p.minimum_periods)
             AND p.minimum_gap BETWEEN 0 AND 1 AND p.minimum_gap = p.raw_gap
             AND (gap_n IS NULL OR (comparison IS NOT NULL AND cutoff IS NOT NULL))
             AND ((eligible IS NULL AND successes IS NULL) OR valid_counts)) IS TRUE AS ok_period_grain,
       r.* EXCLUDE (gap_n, gap_d, comparison, cutoff), CASE WHEN valid_periods < expected_periods OR valid_periods < p.minimum_periods
                 THEN 'insufficient_support'
                 WHEN above_periods = expected_periods THEN 'consistently_above'
                 WHEN below_periods = expected_periods THEN 'consistently_below'
                 ELSE 'varies_or_small' END AS stability_status
FROM repetitions r CROSS JOIN params p
ORDER BY segment NULLS LAST, period_start;
```

## 判读与复验

检查差异是否达到实质阈值并具有一致方向，零差不算胜出。再固定同一批合格主体复验，若方向改变，先解释进入和退出造成的构成变化。

按月对账各组分母、成功数与全集，另查从未出现的应有组。组状态只用一次。补集未知时该期无法比较，组自身率仍可呈现。

## 后续分析

结合[群体提升](segment-lift.md)、[分层关联](../association/stratified-association.md)和[进出分解](../contribution/entry-exit-decomposition.md)。

## 报告映射

```ava-view
{"type":"line","x":"period_start","y":"rate_gap","labels":{"period_start":"月份","rate_gap":"相对对照组的差距（个百分点）","segment":"群体","segment_rate":"群体成功率（%）","reference_rate":"对照组成功率（%）","eligible":"群体样本量","reference_eligible":"对照组样本量","stability_status":"跨期稳定性"},"group":"segment","scale100":["rate_gap","segment_rate","reference_rate"],"evidenceColumns":["eligible","reference_eligible","stability_status"]}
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
