# 多维异常定位

定位总体偏离由哪些互斥格子贡献，分别看异常程度和绝对影响。

## 适用场景

把某天或某期已确认的偏离拆到地区 × 渠道等能下钻的范围。

## 数据要求

- `cell_baselines(day DATE, region VARCHAR, channel VARCHAR, value DOUBLE, baseline DOUBLE, baseline_sd DOUBLE, baseline_n INTEGER)` 每个预期的可加单元一条；必要时先建完整网格，未知为 NULL。
- `region`、`channel` 分别绑定维度一、维度二。交付时在图注说明各自含义。格子和总体的参考用同一时间定义和历史口径，均值按同一组合法历史期可加时才汇总。给正的异常阈值和至少两个历史观测。

## 分析逻辑

计算带符号差值、标准化分数及当日绝对偏离中的份额。边际小计只用于对照或下钻。

## 限制

稀疏、重叠或不兼容参考会扭曲定位。

## SQL 模板

DuckDB。在 `params` 设置阈值和历史支持数。
```sql
WITH cell_baselines AS (
  SELECT CAST({{day}} AS DATE) AS day, {{region}} AS region, {{channel}} AS channel, {{value}} AS value,
         {{baseline}} AS baseline, {{baseline_sd}} AS baseline_sd, {{baseline_n}} AS baseline_n
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_history}} AS minimum_history, {{score_threshold}} AS score_threshold
), scored AS (
  SELECT c.*, CASE WHEN baseline_n >= p.minimum_history THEN value - baseline END AS gap,
         CASE WHEN baseline_n >= p.minimum_history AND baseline_sd > 0
              THEN (value - baseline) / baseline_sd END AS screening_score
  FROM cell_baselines c CROSS JOIN params p
), coverage AS (
  SELECT *, COUNT(*) FILTER (WHERE gap IS NULL) OVER (PARTITION BY day) AS missing_cells
  FROM scored
)
SELECT (SELECT count(*) = count(DISTINCT (day, region, channel))
                 AND count(*) = count(*) FILTER (WHERE day IS NOT NULL AND region IS NOT NULL AND channel IS NOT NULL)
          FROM cell_baselines) AS ok_cell,
       (minimum_history >= 2 AND score_threshold > 0 AND baseline_n >= 0
         AND (baseline_sd >= 0 OR (baseline_sd IS NULL AND baseline_n < minimum_history))) IS TRUE AS ok_reference,
       c.*, CASE WHEN gap IS NULL THEN NULL
                 WHEN baseline_sd = 0 THEN gap <> 0
                 ELSE ABS(screening_score) >= p.score_threshold END AS screening_flag,
       CASE WHEN missing_cells = 0
            THEN ABS(gap) / NULLIF(SUM(ABS(gap)) OVER (PARTITION BY day), 0) END AS movement_share,
       CASE WHEN missing_cells = 0 THEN SUM(gap) OVER (PARTITION BY day, region) END AS region_gap,
       CASE WHEN missing_cells = 0 THEN SUM(gap) OVER (PARTITION BY day) END AS total_gap
FROM coverage c CROSS JOIN params p
ORDER BY day, ABS(gap) DESC NULLS LAST, region NULLS LAST, channel NULLS LAST;
```

## 判读与复验

同向偏离查共同基线，方向相反时按格拆开并核对抵消。

独立验证实际和基线总计、预期网格和覆盖。缺失行不能仅靠空值计数识别。大分数可能对应小业务量，方向讲原单位差。恒定基线下分数未知，标志仅说明发生了偏离。

## 后续分析

若某格贡献集中，在保留父条件和同一基线后[下钻](../contribution/recursive-drilldown.md)。若正负相抵，用[异常影响量](anomaly-impact.md)分别汇总缺口与超出，不能再加地区小计。

## 报告映射

默认按日期和两个维度的组合比较偏差。保留各格基准、历史样本和筛查标志。有格子无法计算时只给表，缺口不能填零。

```ava-view
{"type":"table","columns":["day","region","channel","value","baseline","gap","movement_share","baseline_n","screening_flag","missing_cells"],"labels":{"day":"日期","region":"维度一","channel":"维度二","value":"实测","baseline":"基准","gap":"偏差","movement_share":"绝对偏差份额","baseline_n":"历史样本量","screening_flag":"触发筛查","missing_cells":"当日缺失格数"},"changes":[["baseline","value"]],"companions":[{"type":"bar","keys":["day","region","channel"],"y":"gap","caption":"各日交叉单元的偏差，按实测减基准计算"}]}
```

## 图表表达

```gpt-vis
{
  "type": "table",
  "title": "华东线上商城少了 112 单，华北合作渠道偏离基准最远",
  "data": [
    {"地区": "华东", "线上商城": "−112 / −3.5", "合作渠道": "−53 / −1.9", "直营门店": "−9 / −0.5"},
    {"地区": "华南", "线上商城": "+37 / +1.8", "合作渠道": "−9 / −0.6", "直营门店": "+1 / +0.1"},
    {"地区": "华北", "线上商城": "−9 / −0.8", "合作渠道": "−55 / −4.6", "直营门店": "+10 / +0.8"},
    {"地区": "西部", "线上商城": "−4 / −0.2", "合作渠道": "+10 / +0.6", "直营门店": "+20 / +1.3"}
  ],
  "subtitle": "每格为变化量（单）和 z 值。色域 −5 至 +5，蓝正粉负，颜色越深表示 z 的绝对值越大",
  "annotations": [
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.42, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.23, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "直营门店"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.06, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "线上商城"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.22, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.07, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.01, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.55, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.02, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "合作渠道"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.07, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.16, "dimOpacity": 1, "lineWidth": 0}
    }
  ]
}
```
选定日期，转成地区行和渠道列的 `table`。显示 `gap` 与有支持的 `screening_score`；用 `highlight` 的 `data.row`、`data.column` 着色，正负异色、同一对称强度尺度，零与未知分开。头部偏离单独标，整网格覆盖时才报告 `movement_share`，将份额和着色分数分别标注。
