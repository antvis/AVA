# 同期群逐期留存

比较不同入组批次在相同随访期内再次满足条件的比例。使用前按[行为分析](../../playbooks/behavior-analysis.md)确认对象可跨期追踪。

## 数据要求

- 每行一条记录，entity 为稳定的对象键，period 是连续日历的整数序号。is_entry 与 is_return 分别绑定入组和回访的布尔条件。先核对历史范围，缺少更早历史时只能称为首次观测入组。
- last_complete 是已连续完整采集到的最后一期，含当期。horizon 是要比较的正整数期数，从入组后第 1 期开始。缺采不能用未回访代替，先限制到覆盖完整的区间。入组期和回访期使用同一日历。

## SQL 模板

DuckDB。每个对象只在最早符合条件的一期入组。每期独立判断回访，同一对象当期多次回访只计一次。

```sql
WITH events AS (
  SELECT {{entity}} AS member_id, {{period}} AS tick,
         {{is_entry}} AS enters, {{is_return}} AS returns
  FROM {{source_relation}}
), params AS (
  SELECT {{last_complete}} AS cutoff, {{horizon}} AS horizon
), members AS (
  SELECT member_id, min(tick) AS cohort
  FROM events WHERE enters GROUP BY member_id
), cohorts AS (
  SELECT cohort, count(*) AS cohort_size FROM members GROUP BY cohort
), activity AS (
  SELECT m.cohort, e.tick - m.cohort AS age, count(DISTINCT m.member_id) AS returned
  FROM members m JOIN events e USING (member_id)
  WHERE e.returns AND e.tick > m.cohort GROUP BY 1,2
), grid AS (
  SELECT c.*, age, cohort + age <= cutoff AS mature,
         (isfinite(cutoff) AND cutoff = trunc(cutoff) AND horizon = trunc(horizon)
          AND NOT EXISTS (SELECT 1 FROM events WHERE member_id IS NULL OR tick IS NULL
                          OR NOT isfinite(tick) OR tick <> trunc(tick)
                          OR enters IS NULL OR returns IS NULL)) IS TRUE AS ok_events
  FROM cohorts c CROSS JOIN params, generate_series(1, horizon::BIGINT) AS periods(age)
)
SELECT g.*, CASE WHEN mature THEN coalesce(a.returned, 0) END AS returning_members,
       returning_members / cohort_size AS retention
FROM grid g LEFT JOIN activity a USING (cohort, age)
ORDER BY cohort, age;
```

## 判读与复验

随访期尚未结束的格子保留空值，成熟且没有回访的格子为零。分母始终为该批次的入组对象数。各期留存可以回升，不能直接相加。跨批次合并时限定相同随访期的成熟批次，先合计回访数和分母再相除，同时检查固定批次集合下的结果。

若要判断连续留存、截至某期至少一次回访或达到特定不活跃时长，需另行定义事件条件和分母。不同批次差异可能来自日历时间和成员构成。

## 报告映射

```ava-view
{"type":"table","columns":["cohort","age","cohort_size","mature","returning_members","retention"],"labels":{"cohort":"入组期","age":"入组后期数","cohort_size":"入组对象数","mature":"观察完整","returning_members":"回访对象数","retention":"当期留存率（%）"},"scale100":["retention"]}
```

## 图表表达

```gpt-vis
{"type":"table","data":[{"入组期":1,"入组后期数":1,"入组对象数":20,"回访对象数":9,"当期留存率（%）":45},{"入组期":1,"入组后期数":2,"入组对象数":20,"回访对象数":7,"当期留存率（%）":35}]}
```
