# M29 Simpson’s Paradox / 辛普森悖论检查

## Overview

Check whether the overall B-minus-A success-rate difference reverses the direction observed in every stratum. This strict arithmetic reversal screen helps identify a composition-sensitive comparison.

## When to Use

Check whether an aggregate success-rate comparison reverses within every comparable stratum.

## Data Requirements

- `stratum_rates(stratum VARCHAR, exposure VARCHAR, successes DOUBLE, eligible DOUBLE)`: additive valid counts for two distinct exposure labels, a common scope, and exhaustive disjoint strata. Bind the labels to reference A and comparison B.
- Require non-null counts, `0 <= successes <= eligible`, and positive denominators for both exposures in every stratum. Missing support suppresses reversal classification. Exposure is a comparison label, not evidence of random assignment.

## Analysis Logic

Compute stratum and overall rate differences. Keep the share of exposure A and B in each stratum. Flag a strict reversal only if all strata have support, each stratum difference has the same nonzero sign, and the overall difference has the opposite sign. To compare like with like, weight each group's stratum rates using the same reference distribution. The example uses the combined eligible population as the reference and leaves the standardized rates undefined if any stratum lacks common support.

## SQL Template

DuckDB. Set the two distinct exposure labels. The reported difference is comparison B minus reference A.

```sql
WITH stratum_rates AS (
  SELECT {{stratum}} AS stratum, {{exposure}} AS exposure, {{successes}} AS successes,
         {{eligible}} AS eligible
  FROM {{source_relation}}
), params AS (
  SELECT {{exposure_a}} AS exposure_a, {{exposure_b}} AS exposure_b
), grouped AS (
  SELECT stratum,
         SUM(CASE WHEN exposure = p.exposure_a THEN successes ELSE 0 END) AS n_a,
         SUM(CASE WHEN exposure = p.exposure_a THEN eligible ELSE 0 END) AS d_a,
         SUM(CASE WHEN exposure = p.exposure_b THEN successes ELSE 0 END) AS n_b,
         SUM(CASE WHEN exposure = p.exposure_b THEN eligible ELSE 0 END) AS d_b
  FROM stratum_rates r CROSS JOIN params p
  WHERE exposure IN (p.exposure_a, p.exposure_b) GROUP BY stratum
), differences AS (
  SELECT *, n_a / NULLIF(d_a, 0) AS rate_a, n_b / NULLIF(d_b, 0) AS rate_b,
         n_b / NULLIF(d_b, 0) - n_a / NULLIF(d_a, 0) AS stratum_difference
  FROM grouped
), summary AS (
  SELECT *, SUM(n_b) OVER () / NULLIF(SUM(d_b) OVER (), 0)
              - SUM(n_a) OVER () / NULLIF(SUM(d_a) OVER (), 0) AS overall_difference,
         d_a / NULLIF(SUM(d_a) OVER (), 0) AS weight_a,
         d_b / NULLIF(SUM(d_b) OVER (), 0) AS weight_b,
         (d_a + d_b) / NULLIF(SUM(d_a + d_b) OVER (), 0) AS pooled_weight,
         SUM(CASE WHEN d_a <= 0 OR d_b <= 0 THEN 1 ELSE 0 END) OVER () AS unsupported_strata,
         MIN(stratum_difference) OVER () AS minimum_difference,
         MAX(stratum_difference) OVER () AS maximum_difference
  FROM differences
)
SELECT *, CASE WHEN unsupported_strata = 0 THEN SUM(pooled_weight * rate_a) OVER () END AS standardized_rate_a,
       CASE WHEN unsupported_strata = 0 THEN SUM(pooled_weight * rate_b) OVER () END AS standardized_rate_b,
       CASE WHEN unsupported_strata > 0 THEN 'undefined_support'
               WHEN minimum_difference > 0 AND overall_difference < 0 THEN 'strict_reversal'
               WHEN maximum_difference < 0 AND overall_difference > 0 THEN 'strict_reversal'
               ELSE 'no_strict_reversal' END AS reversal_status
FROM summary ORDER BY stratum NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "辛普森悖论检查",
  "data": [{"x": -21, "y": 0}, {"x": 107, "y": 4.1}],
  "style": {
    "mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}},
    "axis": {"line": false, "tick": false, "grid": false, "labelFillOpacity": 0, "titleOpacity": 0}
  },
  "annotations": [
    {"type": "range", "data": {"x": [0, 100], "y": [2.62, 3.38]}, "label": "", "style": {"fill": "#F2B84B", "fillOpacity": 0.09, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": 25, "y": 3.86}, "label": "● 方案 A", "style": {"labelFill": "#4655B9", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 72, "y": 3.86}, "label": "● 方案 B", "style": {"labelFill": "#28807A", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 0, "y": 0.38}, {"x": 100, "y": 0.38}],
      "label": "",
      "style": {"stroke": "#667085", "lineDash": [0, 0], "lineWidth": 1.8, "labelFontSize": 15}
    },
    {"type": "text", "data": {"x": 0, "y": 0.18}, "label": "0%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"x": 20, "y": 0.18}, "label": "20%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"x": 40, "y": 0.18}, "label": "40%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"x": 60, "y": 0.18}, "label": "60%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"x": 80, "y": 0.18}, "label": "80%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"x": 100, "y": 0.18}, "label": "100%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"x": -10, "y": 3}, "label": "整体", "style": {"labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 74, "y": 3}, {"x": 33.8, "y": 3}],
      "label": "",
      "style": {"stroke": "#667085", "lineDash": [0, 0], "lineWidth": 1.8, "labelFontSize": 15}
    },
    {"type": "text", "data": {"x": 74, "y": 3.24}, "label": "74.0% · n=1,000", "style": {"labelFill": "#4655B9", "labelFontSize": 13}},
    {"type": "text", "data": {"x": 33.8, "y": 2.76}, "label": "33.8% · n=1,000", "style": {"labelFill": "#28807A", "labelFontSize": 13}},
    {"type": "text", "data": {"x": -10, "y": 2}, "label": "低意向", "style": {"labelFontSize": 15}},
    {"type": "path", "data": [{"x": 20, "y": 2}, {"x": 28, "y": 2}], "label": "", "style": {"stroke": "#667085", "lineDash": [0, 0], "lineWidth": 1.8, "labelFontSize": 15}},
    {"type": "text", "data": {"x": 20, "y": 2.24}, "label": "20.0% · n=100", "style": {"labelFill": "#4655B9", "labelFontSize": 13}},
    {"type": "text", "data": {"x": 28, "y": 1.76}, "label": "28.0% · n=900", "style": {"labelFill": "#28807A", "labelFontSize": 13}},
    {"type": "text", "data": {"x": -10, "y": 1}, "label": "高意向", "style": {"labelFontSize": 15}},
    {"type": "path", "data": [{"x": 80, "y": 1}, {"x": 86, "y": 1}], "label": "", "style": {"stroke": "#667085", "lineDash": [0, 0], "lineWidth": 1.8, "labelFontSize": 15}},
    {"type": "text", "data": {"x": 80, "y": 1.24}, "label": "80.0% · n=900", "style": {"labelFill": "#4655B9", "labelFontSize": 13}},
    {"type": "text", "data": {"x": 86, "y": 0.76}, "label": "86.0% · n=100", "style": {"labelFill": "#28807A", "labelFontSize": 13}},
    {
      "type": "point",
      "data": [{"x": 74, "y": 3}, {"x": 20, "y": 2}, {"x": 80, "y": 1}],
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#5B6CFF",
        "lineWidth": 1,
        "size": 4,
        "labelFontSize": 15
      }
    },
    {
      "type": "point",
      "data": [{"x": 33.8, "y": 3}, {"x": 28, "y": 2}, {"x": 86, "y": 1}],
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#2DAF9E",
        "lineWidth": 1,
        "size": 4,
        "labelFontSize": 15
      }
    }
  ],
  "subtitle": "B 分层均领先 · 汇总落后 40.2 pp · 高意向流量 A 90% / B 10%"
}
```

Compute overall rates from summed successes and eligibility, and put overall and stratum comparisons on the same percent scale. Keep A/B colors fixed and place the rate and denominator labels on opposite sides of each connector so close results stay readable. Show the exposure-specific weights. Apply the overall emphasis when `reversal_status` supports strict reversal. Preserve missing group support visibly.

## Interpretation

Independently reconcile A/B numerator and denominator totals. Use weights and rates to explain the aggregate result. Inspect mixed directions or near-zero differences even if the strict test shows no reversal. Choose any conditioning variables using domain knowledge and check whether they could be affected by the exposure or outcome. See [Pearl, Understanding Simpson’s Paradox](https://ftp.cs.ucla.edu/pub/stat_ser/r414.pdf).

Label the reference population when reporting the standardized rates. Use one weight per stratum for both groups and check that the weights sum to one. Present the adjusted comparison as descriptive evidence for the populations and strata observed.

## Limitations

The strict screen requires common support and a consistent within-stratum direction. A tie or mixed direction can still warrant a composition review. Causal interpretation requires a justified adjustment design.

## Follow-up Analysis

- [Structural Effect](../contribution/structural-effect.md) to quantify composition changes over comparable periods.
- [Stratified Association](stratified-association.md) to examine continuous relationships within relevant groups.
