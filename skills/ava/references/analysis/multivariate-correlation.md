# Multivariate Correlation Screening / 多变量相关

## Purpose

Screen several numeric features for pairwise linear associations. This correlation-matrix method identifies candidate relationships; it is not multiple regression or an adjusted multivariate effect estimate.

## Input and Preconditions

- `numeric_features(entity_id VARCHAR, feature VARCHAR, value DOUBLE)`: unique entity/feature rows at a common independent-entity grain and time scope, with finite observed values.
- Use a predefined small feature set. Supply an explicit null-valued row for an expected but missing feature so pairwise exclusions are visible. Every selected entity must have a row for every selected feature.
- Missingness can make pairs cover different populations; at least three complete pairs and nonzero variance permit this descriptive screen but do not establish adequate statistical power.

## Analysis Logic

Join features by entity, retain each unordered feature pair once, and compute Pearson correlation only on complete pairs. Preserve pair-specific support, exclusions, and constant-variable status.

## DuckDB SQL

```sql
WITH pairs AS (
  SELECT a.feature AS feature_x, b.feature AS feature_y, a.value AS x, b.value AS y
  FROM numeric_features a JOIN numeric_features b
    ON a.entity_id = b.entity_id AND a.feature < b.feature
), stats AS (
  SELECT feature_x, feature_y, COUNT(*) AS matched_entities,
         COUNT(*) FILTER (WHERE x IS NOT NULL AND y IS NOT NULL) AS paired_n,
         STDDEV_SAMP(x) FILTER (WHERE y IS NOT NULL) AS sd_x,
         STDDEV_SAMP(y) FILTER (WHERE x IS NOT NULL) AS sd_y,
         CORR(y, x) AS raw_r
  FROM pairs GROUP BY feature_x, feature_y
)
SELECT *, matched_entities - paired_n AS excluded_pairs,
       CASE WHEN paired_n >= 3 AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < 3 THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats ORDER BY ABS(pearson_r) DESC NULLS LAST, feature_x, feature_y;
```

## Interpretation and Checks

Check rectangular feature coverage and unique keys before joining; otherwise pair rows can multiply or missing entities disappear. Report support for every pair, inspect outliers and nonlinear shapes, and validate selected relationships on separate data. Multiple feature screening creates selection bias. Correlation does not establish causation, predictive usefulness, or independence from the other features.

## Recommended Charts

- Default: `scatter` for the most decision-relevant supported pair, original paired values `→ x/y`, with units and pair count in the caption.
- Keep all pair coefficients and support in a `table`. AVA has no native correlation heatmap; do not invent one. A custom renderer may draw an explicitly labeled matrix from these same coefficients.

## Next Step

Inspect nonlinear profiles, recheck associations within relevant strata, and design a separate predictive or causal validation if the decision requires it.
