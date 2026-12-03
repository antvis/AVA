# Stratified Association / 分层关联

## Purpose

Compare a numeric association within meaningful groups with the association in the full population. Use to inspect whether an aggregate relationship reflects between-group composition.

## Input and Preconditions

- `stratified_pairs(entity_id VARCHAR, stratum VARCHAR, x DOUBLE, y DOUBLE)`: one independent entity/pair with one established stratum and common measurement scope. Null stratum remains a group.
- Strata must be relevant and defined without outcome leakage. Pairwise nulls are excluded from both x/y statistics; no regression adjustment is performed.

## Analysis Logic

Compute complete-pair support, variances, and Pearson correlation separately by stratum and for the overall population. Distinguish the overall row from a genuine null-valued stratum with an explicit scope field.

## DuckDB SQL

```sql
WITH paired AS (
  SELECT * FROM stratified_pairs WHERE x IS NOT NULL AND y IS NOT NULL
), stats AS (
  SELECT 'stratum' AS scope, stratum, COUNT(*) AS paired_n,
         STDDEV_SAMP(x) AS sd_x, STDDEV_SAMP(y) AS sd_y, CORR(y, x) AS raw_r
  FROM paired GROUP BY stratum
  UNION ALL
  SELECT 'overall', CAST(NULL AS VARCHAR), COUNT(*), STDDEV_SAMP(x), STDDEV_SAMP(y), CORR(y, x)
  FROM paired
)
SELECT *, CASE WHEN paired_n >= 3 AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < 3 THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats ORDER BY scope, stratum NULLS LAST;
```

## Interpretation and Checks

Reconcile the sum of stratum pair counts to the overall count and separately report excluded input rows. Inspect x/y overlap across strata; restricted within-stratum ranges can weaken a correlation mechanically. Do not average stratum correlation coefficients or treat them as adjusted effects. A stratum omitted because it has no complete pairs still needs a missingness report. Conditioning on an inappropriate variable can itself mislead causal interpretation.

## Recommended Charts

- Default: `scatter`, raw paired `x → x`, `y → y`, `stratum → group`, with a `table` of within-group/overall coefficients and support.
- A coefficient `bar` is useful context, but retain original observations to reveal range differences and group separation. No fitted regression is implied.

## Next Step

For binary comparisons, explicitly check Simpson reversals; for any proposed intervention, use domain knowledge to choose an appropriate causal design.
