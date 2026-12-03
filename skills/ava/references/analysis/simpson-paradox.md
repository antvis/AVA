# Simpson Reversal Check / 辛普森悖论检查

## Purpose

Check whether the overall B-minus-A success-rate difference reverses the direction observed in every stratum. This strict arithmetic reversal screen helps identify a composition-sensitive comparison.

## Input and Preconditions

- `stratum_rates(stratum VARCHAR, exposure VARCHAR, successes DOUBLE, eligible DOUBLE)`: additive valid counts for exposure labels `A`/`B`, a common scope, and exhaustive disjoint strata.
- Require non-null counts, `0 <= successes <= eligible`, and positive denominators for both exposures in every stratum. Missing support suppresses reversal classification. Exposure is a comparison label, not evidence of random assignment.

## Analysis Logic

Compute stratum and overall rate differences. Flag a strict reversal only if all supported stratum differences have the same nonzero sign and the overall difference has the opposite sign.

## DuckDB SQL

```sql
WITH grouped AS (
  SELECT stratum,
         SUM(CASE WHEN exposure = 'A' THEN successes ELSE 0 END) AS n_a,
         SUM(CASE WHEN exposure = 'A' THEN eligible ELSE 0 END) AS d_a,
         SUM(CASE WHEN exposure = 'B' THEN successes ELSE 0 END) AS n_b,
         SUM(CASE WHEN exposure = 'B' THEN eligible ELSE 0 END) AS d_b
  FROM stratum_rates WHERE exposure IN ('A', 'B') GROUP BY stratum
), differences AS (
  SELECT *, n_a / NULLIF(d_a, 0) AS rate_a, n_b / NULLIF(d_b, 0) AS rate_b,
         n_b / NULLIF(d_b, 0) - n_a / NULLIF(d_a, 0) AS stratum_difference
  FROM grouped
), summary AS (
  SELECT *, SUM(n_b) OVER () / NULLIF(SUM(d_b) OVER (), 0)
              - SUM(n_a) OVER () / NULLIF(SUM(d_a) OVER (), 0) AS overall_difference,
         SUM(CASE WHEN d_a <= 0 OR d_b <= 0 THEN 1 ELSE 0 END) OVER () AS unsupported_strata,
         MIN(stratum_difference) OVER () AS minimum_difference,
         MAX(stratum_difference) OVER () AS maximum_difference
  FROM differences
)
SELECT *, CASE WHEN unsupported_strata > 0 THEN 'undefined_support'
               WHEN minimum_difference > 0 AND overall_difference < 0 THEN 'strict_reversal'
               WHEN maximum_difference < 0 AND overall_difference > 0 THEN 'strict_reversal'
               ELSE 'no_strict_reversal' END AS reversal_status
FROM summary ORDER BY stratum NULLS LAST;
```

## Interpretation and Checks

Independently reconcile A/B numerator and denominator totals. Report weights and rates to explain the reversal; do not declare one aggregate or stratum view causally correct solely from this arithmetic. Mixed stratum directions or zero differences fail this strict screen but still merit inspection. Choose conditioning variables using domain/causal knowledge; controlling for an outcome-dependent variable can introduce bias. See [Pearl, Understanding Simpson's Paradox](https://ftp.cs.ucla.edu/pub/stat_ser/r414.pdf).

## Recommended Charts

- Default: grouped `column`, stratum plus an explicitly labeled overall category `→ category`, A/B rates `→ value`, exposure `→ group`, `config.group: true`.
- Include denominators and exposure-specific stratum weights in a `table`; compute overall chart rates from summed counts, never average the stratum rates.

## Next Step

Use mix-effect decomposition for comparable-period composition changes and choose a domain-informed causal design before recommending a treatment or policy.
