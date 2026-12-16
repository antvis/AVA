# 漏斗瓶颈分析

定位合格对象在哪个有序环节流失，并比较相同改善幅度下各环节对最终结果的潜在贡献。

## 适用场景

适合随访完整的进入批次，观察层层转化和阶段损失。

## 数据要求

- `user_id` 绑定贯穿各阶段的唯一对象键，如用户、工单或设备。用 `event_name` 和 `event_at` 绑定事件名和时刻，明确观察单位。
- 模板针对三个有序阶段。按左闭右开进入窗内首次合格事件入组，跟踪 `followup_days` 个自然日（正整数）。`complete_before` 须覆盖全组跟踪期。取严格晚于上一阶段的第一个合格事件，需区分同一时间时用可靠次序键。
- 确认是否允许跨会话、等待上限、环节和资格。只看实际转化时将 step_improvement 绑定为 SQL 表达式 `NULL`。测算情景时传入 0–1 的转化率绝对增量。

## 分析逻辑

构建成熟队列，逐级求最早合格事件、嵌套数量、损失和转化。单阶段增量限制在该步流失数中，再乘实际下游完成率。最后一步下游为 1，其他环节假定下游转化固定。

## 限制

分支路径和下游构成变化需要新模型。

## SQL 模板

DuckDB。设置进入期、截止边界、正的跟踪天数、事件顺序与假定改善。
```sql
WITH funnel_events AS (
  SELECT {{user_id}} AS user_id, {{event_name}} AS event_name,
         CAST({{event_at}} AS TIMESTAMP) AS event_at
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{entry_start}} AS TIMESTAMP) AS entry_start,
         CAST({{entry_end}} AS TIMESTAMP) AS entry_end,
         CAST({{complete_before}} AS TIMESTAMP) AS complete_before,
         {{followup_days}} AS followup_days,
         TRY_CAST(followup_days AS INTEGER) * INTERVAL '1 day' AS followup,
         CAST({{entry_event}} AS VARCHAR) AS entry_event,
         CAST({{second_event}} AS VARCHAR) AS second_event,
         CAST({{final_event}} AS VARCHAR) AS final_event,
         {{step_improvement}} AS step_improvement
), cohort AS (
  SELECT *, CASE WHEN entry_start IS NULL OR entry_end IS NULL OR complete_before IS NULL
                      OR followup IS NULL OR followup_days <> floor(followup_days)
                      OR entry_start >= entry_end OR followup <= INTERVAL '0 days'
                      OR entry_event IS NULL OR second_event IS NULL OR final_event IS NULL
                 THEN 'invalid_cohort_settings'
                 WHEN entry_end + followup > complete_before THEN 'incomplete_followup'
                 ELSE 'mature' END AS cohort_status
  FROM params
), entrants AS (
  SELECT e.user_id, MIN(e.event_at) AS entered_at
  FROM funnel_events e CROSS JOIN cohort p
  WHERE e.event_name = p.entry_event AND e.user_id IS NOT NULL
    AND e.event_at >= p.entry_start AND e.event_at < p.entry_end
    AND p.cohort_status = 'mature'
  GROUP BY e.user_id
), second_stage AS (
  SELECT v.user_id, v.entered_at, MIN(e.event_at) AS second_at
  FROM entrants v CROSS JOIN params p
  LEFT JOIN funnel_events e ON e.user_id = v.user_id AND e.event_name = p.second_event
    AND e.event_at > v.entered_at AND e.event_at < v.entered_at + p.followup
  GROUP BY v.user_id, v.entered_at
), final_stage AS (
  SELECT s.user_id, s.entered_at, s.second_at, MIN(e.event_at) AS final_at
  FROM second_stage s CROSS JOIN params p
  LEFT JOIN funnel_events e ON e.user_id = s.user_id AND e.event_name = p.final_event
    AND e.event_at > s.second_at AND e.event_at < s.entered_at + p.followup
  GROUP BY s.user_id, s.entered_at, s.second_at
), stage_counts AS (
  SELECT COUNT(*) AS entry_n, COUNT(second_at) AS second_n, COUNT(final_at) AS final_n
  FROM final_stage
), stages AS (
  SELECT 1 AS stage_order, p.entry_event AS stage, c.entry_n AS users
  FROM stage_counts c CROSS JOIN cohort p
  UNION ALL
  SELECT 2, p.second_event, c.second_n FROM stage_counts c CROSS JOIN cohort p
  UNION ALL
  SELECT 3, p.final_event, c.final_n FROM stage_counts c CROSS JOIN cohort p
), compared AS (
  SELECT *, LAG(users) OVER (ORDER BY stage_order) AS previous_users,
         FIRST_VALUE(users) OVER (ORDER BY stage_order) AS entry_users,
         LAST_VALUE(users) OVER (ORDER BY stage_order ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
           AS final_users
  FROM stages
), downstream AS (
  SELECT *, CASE WHEN stage_order = (SELECT MAX(stage_order) FROM stages) THEN 1.0
                 ELSE final_users * 1.0 / NULLIF(users, 0) END AS downstream_rate
  FROM compared
)
SELECT (p.cohort_status = 'mature' AND entry_users > 0 AND users BETWEEN 0 AND coalesce(previous_users, entry_users)
             AND (p.step_improvement IS NULL OR p.step_improvement BETWEEN 0 AND 1)
             AND count(DISTINCT stage) OVER () = count(*) OVER ()) IS TRUE AS ok_cohort,
       stage_order, stage,
       CASE WHEN p.cohort_status = 'mature' THEN users END AS users,
       CASE WHEN p.cohort_status = 'mature' THEN previous_users END AS previous_users,
       CASE WHEN p.cohort_status = 'mature' THEN entry_users END AS entry_users,
       CASE WHEN p.cohort_status = 'mature' THEN final_users END AS final_users,
       CASE WHEN p.cohort_status = 'mature' THEN downstream_rate END AS downstream_rate,
       users * 1.0 / NULLIF(previous_users, 0) AS step_conversion,
       users * 1.0 / NULLIF(entry_users, 0) AS overall_conversion,
       CASE WHEN p.cohort_status = 'mature' THEN previous_users - users END AS lost_users,
       CASE WHEN previous_users > 0 AND downstream_rate IS NOT NULL AND p.step_improvement BETWEEN 0 AND 1
            THEN LEAST((previous_users - users) * 1.0, previous_users * p.step_improvement)
                 * downstream_rate END AS scenario_additional_completions,
       CASE WHEN p.cohort_status = 'mature' THEN entry_users END AS entrant_count,
       CASE WHEN p.cohort_status <> 'mature' THEN p.cohort_status
            WHEN entry_users = 0 THEN 'no_observed_entrants'
            ELSE 'complete_after_coverage_check' END AS coverage_status
FROM downstream CROSS JOIN cohort p
ORDER BY stage_order;
```

## 判读与复验

采用历史完成率时，检查新增人群能否达到同等水平。将其调低后复算，若最优阶段变化，先通过小规模实验估计下游完成率。

检查各阶段数量非增、对象唯一、数据完整及观察成熟。比较时固定规则和随访。观察流失最多的阶段与情景影响最大阶段可能不同。下游未知的情景不可估，重叠情景独立排序。检查记录缺口、资格和时序再解释瓶颈。

## 后续分析

可按进入前的群体做[子群体发现](../segment/subgroup-discovery.md)，再结合[基准差距](benchmark-gap.md)和[机会情景](../scenario/opportunity-impact.md)。

## 报告映射

```ava-view
{"type":"funnel","x":"stage","y":"users","labels":{"stage":"阶段","users":"到达对象数","step_conversion":"本步转化率（%）","overall_conversion":"累计转化率（%）","downstream_rate":"后续完成率（%）","lost_users":"本步流失数","scenario_additional_completions":"情景新增完成数"},"order":"stage_order","scale100":["step_conversion","overall_conversion","downstream_rate"],"evidenceColumns":["lost_users","step_conversion","overall_conversion","scenario_additional_completions"],"caption":"各阶段到达对象数","companions":[{"caption":"各步流失的对象数","type":"column","x":"stage","y":"lost_users","exclude":{"stage_order":1}}]}
```

## 图表表达

```gpt-vis
{
  "type": "funnel",
  "title": "访问到注册这一步流失人数最多",
  "subtitle": "访问到注册流失 380 人，注册到购买流失 320 人",
  "data": [{"category": "访问", "value": 1000}, {"category": "注册", "value": 620}, {"category": "购买", "value": 300}]
}
```
成熟且已核验时按 `stage_order` 用 `stage → category` 与 `users → value`，把 `lost_users` 写在旁边。环节率分母用上一阶段，总转化用 `entry_users`，首阶段或分母为零时环节率未定义。各情景 `scenario_additional_completions` 单列，明确下游假设。不成熟、无有效记录或零进入时用带 `coverage_status` 的表。
