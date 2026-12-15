# 四象限机会分析

用两个决策轴筛选值得调查的候选，例如规模高覆盖低、投入高产出低。

## 适用场景

快速识别候选和边界例外。

## 数据要求

- `segment_performance(segment VARCHAR, volume DOUBLE, performance DOUBLE)` 每组一行，规模有限且非负，绩效口径和分母可比。
- 两轴界限和好坏方向明确。中位数可以作探索分界；目标值需要自己的依据。

## 分析逻辑

按双阈值给有效分组归类，等于阈值归高侧，无效项留状态。先验证高规模低绩效场景的适用性。

## 限制

阈值轻微变化可能把边界项划到另一象限；行动还要看不确定性和实施约束。

## SQL 模板

DuckDB。两阈值分别使用对应轴单位；示例绩效轴为比率小数。
```sql
WITH segment_performance AS (
  SELECT {{segment}} AS segment, {{volume}} AS volume, {{performance}} AS performance
  FROM {{source_relation}}
), params AS (
  SELECT {{volume_cutoff}} AS volume_cutoff, {{performance_cutoff}} AS performance_cutoff
)
SELECT ((SELECT count(*) = count(DISTINCT segment) FROM segment_performance) AND volume >= 0 AND isfinite(volume) AND isfinite(performance) AND isfinite(volume_cutoff) AND isfinite(performance_cutoff)) IS TRUE AS ok_metrics,
       s.*, p.volume_cutoff, p.performance_cutoff,
       CASE WHEN ISFINITE(volume) IS NOT TRUE OR ISFINITE(performance) IS NOT TRUE
                  OR volume < 0 THEN 'invalid_input'
            WHEN volume >= p.volume_cutoff AND performance < p.performance_cutoff THEN 'large_underperforming'
            WHEN volume >= p.volume_cutoff THEN 'large_high_performing'
            WHEN performance >= p.performance_cutoff THEN 'small_high_performing'
            ELSE 'small_underperforming' END AS quadrant
FROM segment_performance s CROSS JOIN params p
ORDER BY volume DESC NULLS LAST, segment NULLS LAST;
```

## 判读与复验

按测量误差或目标范围移动分割线，单列跨象限的临界对象。若资源排序依赖微小的阈值差，用连续的可改善规模排序，并回看原始分子与分母。

核对唯一、分母与口径；检查界限附近的连续值、人群难度与小群体的可扩展性。

## 后续分析

结合[基准差距](benchmark-gap.md)、[投入产出](input-output-efficiency.md)和[机会情景](../scenario/opportunity-impact.md)。

## 报告映射

```ava-view
{"type":"scatter","x":"performance","y":"volume","labels":{"performance":"表现","volume":"规模","segment":"对象","quadrant":"象限","performance_cutoff":"表现分界","volume_cutoff":"规模分界"},"group":"quadrant","name":"segment","evidenceColumns":["performance_cutoff","volume_cutoff"]}
```

## 图表表达

```gpt-vis
{
  "type": "scatter",
  "axisXTitle": "90 天客均净贡献（元）",
  "axisYTitle": "已覆盖客户（%）",
  "data": [
    {"name": "高潜老客", "x": 870, "y": 23, "count": 1450, "group": "待优先覆盖"},
    {"name": "沉睡高额", "x": 722, "y": 18, "count": 950, "group": "待优先覆盖"},
    {"name": "常规会员", "x": 420, "y": 45, "count": 2100, "group": "其他群体"},
    {"name": "促销访客", "x": 233, "y": 16, "count": 2900, "group": "其他群体"},
    {"name": "新付费", "x": 655, "y": 55, "count": 1300, "group": "其他群体"},
    {"name": "轻度复购", "x": 488, "y": 31, "count": 1800, "group": "其他群体"},
    {"name": "核心会员", "x": 1012, "y": 73, "count": 700, "group": "其他群体"}
  ],
  "style": {
    "palette": ["#a66000", "#225ba7"],
    "mark": {"point": {"fillOpacity": 0, "strokeOpacity": 0, "pointerEvents": "none"}}
  },
  "annotations": [
    {
      "type": "quadrant",
      "data": {"x": 600, "y": 40},
      "labels": {"topLeft": "", "topRight": "", "bottomLeft": "", "bottomRight": "高价值 · 低覆盖"}
    },
    {
      "type": "point",
      "data": {"x": 870, "y": 23},
      "label": "高潜老客 · 1,450 人",
      "pulse": false,
      "style": {"size": 5.76, "fill": "#a66000", "stroke": "#a66000"}
    },
    {
      "type": "point",
      "data": {"x": 722, "y": 18},
      "label": "沉睡高额 · 950 人",
      "pulse": false,
      "style": {"size": 4.66, "fill": "#a66000", "stroke": "#a66000"}
    },
    {
      "type": "point",
      "data": {"x": 420, "y": 45},
      "label": "常规会员 · 2,100 人",
      "pulse": false,
      "style": {"size": 6.93, "fill": "#225ba7", "stroke": "#225ba7"}
    },
    {
      "type": "point",
      "data": {"x": 233, "y": 16},
      "label": "促销访客 · 2,900 人",
      "pulse": false,
      "style": {"size": 8.14, "fill": "#225ba7", "stroke": "#225ba7"}
    },
    {
      "type": "point",
      "data": {"x": 655, "y": 55},
      "label": "新付费 · 1,300 人",
      "pulse": false,
      "style": {"size": 5.45, "fill": "#225ba7", "stroke": "#225ba7"}
    },
    {
      "type": "point",
      "data": {"x": 488, "y": 31},
      "label": "轻度复购 · 1,800 人",
      "pulse": false,
      "style": {"size": 6.41, "fill": "#225ba7", "stroke": "#225ba7"}
    },
    {
      "type": "point",
      "data": {"x": 1012, "y": 73},
      "label": "核心会员 · 700 人",
      "pulse": false,
      "style": {"size": 4, "fill": "#225ba7", "stroke": "#225ba7"}
    }
  ]
}
```
绑定数值 `x`、`y`，在 `quadrant` 用对应阈值与业务标签。底层散点设透明以建立轴，用真实点配 `point` 标注。需要第三维且有计数时，标记大小按平方根缩放，使面积与数量成比例；否则同大小。当前配置用注释构造标记，未知项仍在证据表。
