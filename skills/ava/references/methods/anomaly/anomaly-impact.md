# 异常影响量分析

以已说明的基线量化事件差值，分开统计正向抵消与缺口。

## 适用场景

比较一个或多个互斥、覆盖可验证的异常区间。

## 数据要求

- `episode_cells(episode_id VARCHAR, cell_id VARCHAR, observed DOUBLE, expected DOUBLE)` 唯一互斥格子，可表示日期与分组组合，只归一个事件。
- 基线与实际同单位，保留所有预期格子及未知值。若把比率差值换成成功数，用实际分母 × 可比基准率作期望。

## 分析逻辑

在格子都有两侧数值时计算每事件的带符号净差、正缺口和超出量。先用日期与分组生成预期网格，再左联两侧。observed_net_gap 仅统计已配对格，net_gap 要求全覆盖。重复或无标识的格子需先排查。

## 限制

差额取决于基线，原因与可追回的数额仍需证据。

## SQL 模板

DuckDB。
```sql
WITH episode_cells AS (
  SELECT {{episode_id}} AS episode_id, {{cell_id}} AS cell_id, {{observed}} AS observed,
         {{expected}} AS expected
  FROM {{source_relation}}
), grouped AS (
  SELECT episode_id, COUNT(*) AS cells, COUNT(DISTINCT cell_id) AS unique_cells, COUNT(observed) AS observed_cells, COUNT(expected) AS expected_cells,
         COUNT(*) FILTER (WHERE observed IS NULL OR expected IS NULL) AS missing_cells,
         SUM(observed) AS observed_total, SUM(expected) AS expected_total,
         SUM(observed - expected) AS raw_gap,
         SUM(GREATEST(expected - observed, 0)) AS raw_shortfall,
         SUM(GREATEST(observed - expected, 0)) AS raw_excess
  FROM episode_cells GROUP BY episode_id
)
SELECT episode_id, cells, observed_cells, expected_cells, missing_cells,
       episode_id IS NOT NULL AND unique_cells = cells AS ok_unique,
       (missing_cells > 0 OR abs(raw_gap - (raw_excess - raw_shortfall))
         <= 1e-10 * greatest(1, raw_shortfall + raw_excess)) IS TRUE AS ok_balance,
       cells - missing_cells AS matched_cells,
       CASE WHEN unique_cells = cells THEN raw_gap END AS observed_net_gap,
       CASE WHEN unique_cells = cells AND observed_cells = cells THEN observed_total END AS observed_total,
       CASE WHEN unique_cells = cells AND expected_cells = cells THEN expected_total END AS expected_total,
       CASE WHEN unique_cells = cells AND missing_cells = 0 THEN raw_gap END AS net_gap,
       CASE WHEN unique_cells = cells AND missing_cells = 0 THEN raw_shortfall END AS baseline_shortfall,
       CASE WHEN unique_cells = cells AND missing_cells = 0 THEN raw_excess END AS baseline_excess
FROM grouped ORDER BY ABS(net_gap) DESC NULLS LAST, episode_id;
```

## 判读与复验

净差接近零时对照缺口和超额。缺格时只解释可配对部分，改用表格列出 matched_cells、cells 与 observed_net_gap，不能用局部差补齐瀑布图。

检查净差等于超出减缺口，跨事件求和限于互斥日期与人群。比率用实际和可比基准，或注明转换所用分母。按替代参照检查敏感性。

## 后续分析

改变参照后差值变号时，先用[动态基线](dynamic-baseline.md)复查历史。仅当有可比对象和可达目标时，再用[基准差距](../opportunity/benchmark-gap.md)讨论可改善空间。

## 报告映射

```ava-view
{"type":"waterfall","start":"expected_total","end":"observed_total","labels":{"expected_total":"基准总量","observed_total":"实测总量","baseline_shortfall":"低于基准的缺口","baseline_excess":"超出基准的量","net_gap":"净差","episode_id":"事件","matched_cells":"可配对格数","cells":"应核对格数","observed_net_gap":"已配对部分净差","missing_cells":"未配对格数"},"steps":["-baseline_shortfall","baseline_excess"],"columns":["episode_id","expected_total","baseline_shortfall","baseline_excess","observed_total","net_gap"],"changes":[["expected_total","observed_total"]],"evidenceColumns":["episode_id","matched_cells","cells"],"fallbackColumns":["episode_id","matched_cells","cells","missing_cells","observed_net_gap"]}
```

## 图表表达

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "履约量（单）",
  "data": [
    {"category": "历史基准", "value": 8567},
    {"category": "短缺小计", "value": -745},
    {"category": "超出小计", "value": 270},
    {"category": "实际履约", "isTotal": true}
  ]
}
```
从 `expected_total` 出发，画 `-baseline_shortfall` 和 `baseline_excess`，末行总计无 `value`，检查与 `observed_total`、`net_gap` 一致；多个事件可用带符号条形比较有支持的差，明确列出缺失。
