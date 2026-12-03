# Correlation Screening / 相关关系与候选驱动因素

## Purpose

Screen whether two numeric variables move together across paired observations. Use Pearson correlation for linear association and a scatterplot to inspect shape and influential observations. Use confirmed metric identities instead when the relationship is arithmetic by definition.

## Input and Preconditions

- `paired_metrics(entity_id VARCHAR, x DOUBLE, y DOUBLE)`: one pair per independent analysis entity at the same confirmed grain and time scope.
- Verify uniqueness and pairing; do not join unrelated rows or correlate aggregates with mismatched windows. Exclude null pairs explicitly and report their count.
- An eligible sample needs at least three pairs and nonzero variance in both variables for this screening template. This minimum only makes the descriptive calculation possible; it does not establish adequate power or reliable generalization.

## DuckDB SQL

```sql
WITH paired AS (
  SELECT entity_id, x, y FROM paired_metrics WHERE x IS NOT NULL AND y IS NOT NULL
), coverage AS (
  SELECT COUNT(*) AS source_rows,
         COUNT(*) FILTER (WHERE x IS NULL OR y IS NULL) AS excluded_rows
  FROM paired_metrics
), stats AS (
  SELECT COUNT(*) AS paired_n, AVG(x) AS mean_x, AVG(y) AS mean_y,
         STDDEV_SAMP(x) AS sd_x, STDDEV_SAMP(y) AS sd_y,
         CORR(y, x) AS raw_pearson_r
  FROM paired
)
SELECT c.*, s.paired_n, s.mean_x, s.mean_y, s.sd_x, s.sd_y,
       CASE WHEN paired_n >= 3 AND sd_x > 0 AND sd_y > 0 THEN raw_pearson_r END AS pearson_r,
       CASE WHEN paired_n < 3 THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined_variable'
            ELSE 'descriptive_association' END AS association_status
FROM stats s CROSS JOIN coverage c;
```

## Interpretation and Checks

Check `paired_n + excluded_rows = source_rows`; inspect missing-pair selection. Report paired sample size and the measurement units. Plot the pairs: Pearson correlation can hide nonlinear patterns, clusters, or a result dominated by one point. A value near zero does not establish no relationship.

Recheck within relevant groups or time strata and, when available, on a separate period. Aggregate associations can reverse within groups. Time trends, autocorrelation, repeated entities, confounding, and leakage can create misleading associations. Screening many candidate features also creates selection bias. This template provides no p-values, adjusted effects, prediction validation, or causal identification.

## Recommended Charts

- Default: `scatter`, original paired `x → x`, `y → y`; use an established segment as `group` when rechecking composition. Retrieve the correctly scoped paired rows separately rather than mapping the single summary row to a scatterplot.
- Include a `table` of sample size, exclusions, variance, correlation, and status. If sampling points for display, state that fact and compute the summary on the full eligible population.
- Do not imply a fitted regression or confidence band exists when only a correlation has been computed.

## Next Step

Frame the association as a candidate explanation, inspect confounders, and choose an appropriate follow-up design. A recommendation to change X requires additional evidence about its effect on Y.
