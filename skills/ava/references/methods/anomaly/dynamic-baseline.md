# 动态基线异常检测

用同类历史日滚动估计参考区间，分别说明偏离程度、偏离的绝对量和参考质量。

## 适用场景

适合有周节律且历史充分的日序列；节日、活动或不同经营阶段需可比参考。

## 数据要求

- `daily_metric(day DATE, value DOUBLE)` 每个业务日最多一个有限同单位值。提供所需前置周，未知值保留空或缺行。
- 核对日期截止、定义、覆盖和比率的分母。至少两周历史，筛查阈值以正标准差倍数计，另设业务量级门槛。

## 分析逻辑

补全目标日清单，以目标日之前同星期的完整历史样本计算均值和样本标准差，形成均值 ± 倍数 × 标准差的描述性范围。有正方差才标准化；恒定基线的偏离另记，缺目标值或历史不足保留未知。

## 限制

范围用于描述性筛查；误报概率需要模型与独立验证。新水平进入滚动历史后可能被基线吸收。

## SQL 模板

DuckDB。设左闭右开的展示期、`history_weeks` 与 `screening_threshold`。
```sql
WITH inputs AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value
  FROM {{source_relation}}
), daily_metric AS (
  SELECT day, CASE WHEN isfinite(value) THEN value END AS value
  FROM inputs
), params AS (
  SELECT CAST({{display_start}} AS DATE) AS display_start, CAST({{display_end}} AS DATE) AS display_end,
         {{history_weeks}} AS raw_weeks, TRY_CAST(raw_weeks AS INTEGER) AS history_weeks,
         {{screening_threshold}} AS screening_threshold
), calendar AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(display_start, display_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), historical AS (
  SELECT c.day, t.value, COUNT(h.value) AS baseline_n,
         CASE WHEN MIN(h.value) = MAX(h.value) THEN MIN(h.value)
              ELSE AVG(h.value) END AS history_mean,
         STDDEV_SAMP(h.value) AS history_sd
  FROM calendar c CROSS JOIN params p
  LEFT JOIN daily_metric t ON t.day = c.day
  LEFT JOIN daily_metric h
    ON h.day >= c.day - (7 * p.history_weeks) * INTERVAL '1 day' AND h.day < c.day
   AND DATE_DIFF('day', h.day, c.day) % 7 = 0
  GROUP BY c.day, t.value
), baselines AS (
  SELECT day, value, baseline_n,
         CASE WHEN baseline_n = p.history_weeks THEN history_mean END AS baseline,
         CASE WHEN baseline_n = p.history_weeks THEN history_sd END AS baseline_sd
  FROM historical CROSS JOIN params p
), scored AS (
  SELECT *, value - baseline AS absolute_gap,
         (value - baseline) / NULLIF(baseline_sd, 0) AS screening_score
  FROM baselines
)
SELECT (SELECT count(*) = count(DISTINCT day)
                AND count(*) FILTER (WHERE NOT isfinite(value)) = 0 FROM inputs) AS ok_daily_grain,
       (p.history_weeks >= 2 AND p.history_weeks = p.raw_weeks
             AND p.screening_threshold > 0 AND isfinite(p.screening_threshold)) IS TRUE AS ok_reference,
       s.*,
       baseline - p.screening_threshold * baseline_sd AS lower_bound,
       baseline + p.screening_threshold * baseline_sd AS upper_bound,
       CASE WHEN value IS NULL OR baseline_n <> p.history_weeks THEN NULL
            WHEN baseline_sd = 0 THEN absolute_gap <> 0
            ELSE ABS(screening_score) >= p.screening_threshold END AS screening_flag,
       CASE WHEN value IS NULL THEN 'missing_observation'
            WHEN baseline_n <> p.history_weeks THEN 'insufficient_history'
            WHEN baseline_sd = 0 AND absolute_gap = 0 THEN 'constant_baseline_unchanged'
            WHEN baseline_sd = 0 THEN 'constant_baseline_departure'
            WHEN ABS(screening_score) >= p.screening_threshold THEN 'screening_flag'
            ELSE 'within_screening_threshold' END AS screening_status
FROM scored s CROSS JOIN params p
ORDER BY day;
```

## 判读与复验

先看历史支持。超出边界时检查相邻日与同期基数。报告筛查结果时，在趋势图旁按日期列出 screening_status 和 baseline_n，区分缺测、历史不足和真实偏离。

逐点验证历史早于目标且预期日期出现。分开看标准化分数与绝对差；恒定历史直接用原值作基线，报告差值，分数未定义。排查日历、分母、活动、口径与采集变化。

## 后续分析

偏离超过业务门槛时，将 day、value、baseline、screening_flag 连同未触发和缺测日交给[持续异常](persistent-anomaly.md)。只保留异常日会夸大连续性。换历史长度后仍存在的偏离再做[多维异常](multidimensional-anomaly.md)。

## 报告映射

```ava-view
{"type":"line","x":"day","y":"value","labels":{"day":"日期","value":"实测值","baseline":"历史基准","upper_bound":"上界","lower_bound":"下界","screening_status":"筛查状态","baseline_n":"历史样本数","screening_flag":"是否触发筛查"},"evidenceColumns":["baseline_n","screening_flag","screening_status"],"series":["value","baseline","upper_bound","lower_bound"],"changes":[["baseline","value"]]}
```

## 图表表达

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "08/03", "value": 928, "group": "历史周一"},
    {"time": "08/10", "value": 1016, "group": "历史周一"},
    {"time": "08/17", "value": 972, "group": "历史周一"},
    {"time": "08/24", "value": 955, "group": "历史周一"},
    {"time": "08/31", "value": 1004, "group": "历史周一"},
    {"time": "09/07", "value": 932, "group": "历史周一"},
    {"time": "09/14", "value": 988, "group": "历史周一"},
    {"time": "09/21", "value": 983, "group": "历史周一"},
    {"time": "09/28", "value": 811, "group": "目标周一"}
  ],
  "axisYTitle": "周一订单量（单）",
  "annotations": [
    {"type": "rangeY", "range": [876, 1068], "label": ""},
    {"type": "thresholdY", "threshold": 972, "label": "历史均值 972"},
    {"type": "thresholdY", "threshold": 876, "label": "历史下限 876"},
    {"type": "thresholdX", "threshold": "09/28", "label": ""},
    {"type": "point", "data": {"time": "09/28", "value": 811}, "label": "目标周一 811 单"}
  ],
  "title": "9 月 28 日订单量比历史周一下限少 65 单",
  "subtitle": "同星期基线的上限为 1,068 单，超出当前绘图区"
}
```
将选定目标日与用于该点基线的同星期历史用不同 `group` 画在同一尺度上。`rangeY` 使用该点的 `lower_bound` 与 `upper_bound`，`thresholdY` 标基线或实际界限，`thresholdX` 和 `point` 锚在真实日期和值。界限超出可见范围时在表或图注列出。逐日带状范围需要每期上下界；缺值与历史不足保留已知覆盖。
