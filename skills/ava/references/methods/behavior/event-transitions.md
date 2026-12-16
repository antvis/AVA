# 相邻事件转移

用[行为分析](../../playbooks/behavior-analysis.md)比较已观测到的前后状态。需要遵循指定阶段时改用[有序漏斗](../opportunity/funnel-bottleneck.md)。

## 数据要求

一行一个事件。path_id 标识独立过程，position 是过程内可靠、唯一的次序键，state 是此步的状态。三个字段均不可为空。先核对采集范围、顺序缺口、事件去重与过程边界。同一时刻多条记录没有可信先后时，保留为共现。只在明确允许时跨过程追踪。

## SQL 模板

DuckDB。保留重复状态，用过程内的下一个观测构造转移。末次观测没有后继，只有一个事件的过程计入总过程数。

```sql
WITH events AS (
  SELECT {{path_id}} AS path_key, {{position}} AS step_key, {{state}} AS state_from
  FROM {{source_relation}}
), ordered AS (
  SELECT *, lead(state_from) OVER (PARTITION BY path_key ORDER BY step_key) AS state_to
  FROM events
), paths AS (
  SELECT path_key, count(*) AS steps, count(DISTINCT state_from) AS states,
         path_key IS NOT NULL AND count(*) = count(DISTINCT step_key)
         AND count(*) = count(state_from) AS valid_path
  FROM events GROUP BY path_key
), totals AS (
  SELECT bool_and(valid_path) AS ok_order, count(*) AS paths_total,
         countif(states > 1) AS paths_changing, sum(steps - 1) AS pairs_total
  FROM paths
), edges AS (
  SELECT state_from, state_to, count(*) AS transitions, count(DISTINCT path_key) AS paths_with_pair,
         sum(count(*)) OVER (PARTITION BY state_from) AS outgoing
  FROM ordered WHERE state_to IS NOT NULL GROUP BY state_from, state_to
)
SELECT t.*, e.*, transitions / outgoing AS transition_rate,
       sum(transitions) OVER () = pairs_total AS ok_pairs
FROM edges e CROSS JOIN totals t
ORDER BY state_from, transitions DESC, state_to;
```

## 判读与复验

- 对同一起点，transition_rate 的分母是有后继的事件次数，所有去向占比之和为 1。包含重复状态，无法据此估计退出概率。若过程都只有一次观测，结果为空，只描述起点覆盖。
- paths_with_pair 是出现过该转移的去重过程数。一个过程可出现多种转移，不能跨行相加。paths_changing / paths_total 给出经过多个状态的过程比例。三个总体字段在每行重复，只取一次。
- 核对转移总数等于事件数减过程数。若少量长过程权重很大，再按过程分别算比例，比较有此起点且有后继的过程等权平均。需要完整路径时回到原始有序事件。

## 报告映射

```ava-view
{"type":"table","columns":["state_from","state_to","transitions","outgoing","transition_rate","paths_with_pair"],"labels":{"state_from":"起点","state_to":"下一状态","transitions":"转移次数","paths_with_pair":"涉及过程数","outgoing":"起点有后继的次数","transition_rate":"转移占比（%）","paths_total":"过程总数","paths_changing":"跨状态过程数","pairs_total":"相邻事件对总数"},"scale100":["transition_rate"]}
```

## 图表表达

```gpt-vis
{"type":"table","data":[{"起点":"甲","下一状态":"乙","转移次数":6,"起点有后继的次数":10,"转移占比（%）":60,"涉及过程数":4},{"起点":"甲","下一状态":"甲","转移次数":4,"起点有后继的次数":10,"转移占比（%）":40,"涉及过程数":3}]}
```
