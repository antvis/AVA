# M28 Stratified Association / 分层关联分析

## Overview

Compare a numeric association within meaningful groups with the association in the full population. Use to inspect whether an aggregate relationship reflects between-group composition.

## When to Use

Check whether a pairwise relationship is similar within relevant, predefined groups.

## Data Requirements

- `stratified_pairs(entity_id VARCHAR, stratum VARCHAR, x DOUBLE, y DOUBLE)`: one independent entity/pair with one established stratum and common measurement scope. Null stratum remains a group.
- Choose relevant strata defined without outcome leakage. Compute the statistics on complete x/y pairs within each stratum.

## Analysis Logic

Compute complete-pair support, variances, and Pearson correlation separately by stratum and for the overall population. Distinguish the overall row from a genuine null-valued stratum with an explicit scope field.

## SQL Template

DuckDB. Set the illustrative complete-pair support in `params`.

```sql
WITH params AS (
  SELECT 3 AS minimum_pairs
), stats AS (
  SELECT CASE WHEN GROUPING(stratum) = 1 THEN 'overall' ELSE 'stratum' END AS scope,
         stratum, COUNT(*) AS source_n,
         COUNT(*) FILTER (WHERE x IS NOT NULL AND y IS NOT NULL) AS paired_n,
         STDDEV_SAMP(x) FILTER (WHERE y IS NOT NULL) AS sd_x,
         STDDEV_SAMP(y) FILTER (WHERE x IS NOT NULL) AS sd_y,
         CORR(y, x) AS raw_r
  FROM stratified_pairs GROUP BY GROUPING SETS ((stratum), ())
)
SELECT s.scope, s.stratum, s.source_n, s.paired_n, source_n - paired_n AS excluded_pairs,
       CASE WHEN paired_n >= p.minimum_pairs AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < p.minimum_pairs THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats s CROSS JOIN params p
ORDER BY scope, stratum NULLS LAST;
```

## Visualization

```gpt-vis
[
  {
    "type": "scatter",
    "title": "新手",
    "subtitle": "r +0.97 · n=6 · 整体 r +0.67, n=18",
    "axisXTitle": "练习时长（分钟）",
    "axisYTitle": "完成得分（分）",
    "style": {"mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}}},
    "data": [{"x": 0, "y": 40}, {"x": 80, "y": 100}],
    "annotations": [
      {
        "type": "point",
        "data": [
          {"x": 8, "y": 50},
          {"x": 16, "y": 63},
          {"x": 25, "y": 61},
          {"x": 34, "y": 76},
          {"x": 45, "y": 85},
          {"x": 62, "y": 91}
        ],
        "label": "",
        "pulse": false,
        "style": {
          "fill": "#57a4ff",
          "stroke": "#0d121b",
          "lineWidth": 1,
          "size": 3,
          "labelFill": "#57a4ff",
          "labelFontSize": 15
        }
      },
      {
        "type": "path",
        "data": [{"x": 8, "y": 52.89863}, {"x": 62, "y": 94.20034}],
        "label": "",
        "style": {"stroke": "#57a4ff", "lineDash": [0, 0], "lineWidth": 1.8, "labelFill": "#57a4ff", "labelFontSize": 15}
      }
    ],
    "theme": "midnight"
  },
  {
    "type": "scatter",
    "title": "熟练",
    "subtitle": "r +0.88 · n=6",
    "axisXTitle": "练习时长（分钟）",
    "axisYTitle": "完成得分（分）",
    "style": {"mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}}},
    "data": [{"x": 0, "y": 40}, {"x": 80, "y": 100}],
    "annotations": [
      {
        "type": "point",
        "data": [
          {"x": 11, "y": 67},
          {"x": 23, "y": 82},
          {"x": 28, "y": 74},
          {"x": 42, "y": 80},
          {"x": 53, "y": 91},
          {"x": 67, "y": 90}
        ],
        "label": "",
        "pulse": false,
        "style": {
          "fill": "#29f0b4",
          "stroke": "#0d121b",
          "lineWidth": 1,
          "size": 3,
          "labelFill": "#29f0b4",
          "labelFontSize": 15
        }
      },
      {
        "type": "path",
        "data": [{"x": 11, "y": 70.31438}, {"x": 67, "y": 92.32937}],
        "label": "",
        "style": {"stroke": "#29f0b4", "lineDash": [0, 0], "lineWidth": 1.8, "labelFill": "#29f0b4", "labelFontSize": 15}
      }
    ],
    "theme": "midnight"
  },
  {
    "type": "scatter",
    "title": "专家",
    "subtitle": "r -0.26 · n=6",
    "axisXTitle": "练习时长（分钟）",
    "axisYTitle": "完成得分（分）",
    "style": {"mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}}},
    "data": [{"x": 0, "y": 40}, {"x": 80, "y": 100}],
    "annotations": [
      {
        "type": "point",
        "data": [
          {"x": 16, "y": 91},
          {"x": 27, "y": 88},
          {"x": 32, "y": 90},
          {"x": 41, "y": 94},
          {"x": 52, "y": 89},
          {"x": 62, "y": 88}
        ],
        "label": "",
        "pulse": false,
        "style": {
          "fill": "#ff67c5",
          "stroke": "#0d121b",
          "lineWidth": 1,
          "size": 3,
          "labelFill": "#ff67c5",
          "labelFontSize": 15
        }
      },
      {
        "type": "path",
        "data": [{"x": 16, "y": 90.78565}, {"x": 62, "y": 89.16745}],
        "label": "",
        "style": {"stroke": "#ff67c5", "lineDash": [0, 0], "lineWidth": 1.8, "labelFill": "#ff67c5", "labelFontSize": 15}
      }
    ],
    "theme": "midnight"
  }
]
```

Create one scatter per stratum with the same x/y domains and one title per group. Plot scoped complete pairs and display the query coefficients and sample counts, including the overall comparison. Show a fitted line only when the fit is supported, within that stratum’s observed x range.

## Interpretation

Reconcile source rows, complete pairs, and exclusions across strata with the overall totals. Inspect x/y overlap across strata because restricted ranges can weaken a coefficient. Use the overall coefficient computed on the overall pairs. Keep strata with no complete pairs visible and review why strata were chosen before discussing confounding.

## Limitations

Restricted ranges, sparse groups, and outcome-dependent strata can distort comparisons. A within-stratum coefficient describes only the observed stratum and range.

## Follow-up Analysis

- [Simpson’s Paradox](simpsons-paradox.md) for a binary comparison with different overall and within-group directions.
- [Nonlinear Association](nonlinear-association.md) to compare relationship shapes within supported strata.
