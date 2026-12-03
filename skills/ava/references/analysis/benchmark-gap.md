# Benchmark Gap / 对标差距与机会量化

## Purpose

Prioritize a potential improvement by its affected volume, not only by its rate gap. Estimate the additional successes if an explicitly supplied target rate were achieved at the observed eligible volume.

## Input and Preconditions

- `segment_targets(segment VARCHAR, eligible DOUBLE, successes DOUBLE, target_rate DOUBLE)`: one row per non-overlapping segment for the same window, with confirmed eligibility and success definitions.
- The target must come from an authorized business target or a justified comparable benchmark. Do not silently choose the best segment as an attainable target for everyone.
- Require non-null inputs, `eligible > 0`, `0 <= successes <= eligible`, and `0 <= target_rate <= 1`. The query preserves unsupported rows with a status rather than hiding them.

## Analysis Logic

Compute the observed success rate, subtract it from the supplied target, and apply a positive gap to the eligible volume. Retain the original signed rate gap and invalid-input status alongside the conditional volume estimate.

## DuckDB SQL

```sql
WITH checked AS (
  SELECT *, CASE WHEN eligible IS NOT NULL AND successes IS NOT NULL AND target_rate IS NOT NULL
                       AND eligible > 0 AND successes BETWEEN 0 AND eligible
                       AND target_rate BETWEEN 0 AND 1
                  THEN TRUE ELSE FALSE END AS valid_input
  FROM segment_targets
), gaps AS (
  SELECT *, CASE WHEN valid_input THEN successes / eligible END AS observed_rate,
         CASE WHEN valid_input THEN target_rate - successes / eligible END AS rate_gap
  FROM checked
)
SELECT *, CASE WHEN valid_input THEN GREATEST(rate_gap, 0) * eligible END AS scenario_additional_successes,
       CASE WHEN valid_input THEN 100.0 * rate_gap END AS gap_percentage_points,
       CASE WHEN NOT valid_input THEN 'invalid_or_missing_input'
            WHEN rate_gap <= 0 THEN 'at_or_above_target'
            ELSE 'below_target_scenario' END AS opportunity_status
FROM gaps
ORDER BY scenario_additional_successes DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and Checks

The estimate holds volume and population mix fixed and assumes the target is reached. It does not estimate probability of success, implementation cost, incremental profit, or causally recoverable demand. Do not call it expected uplift. Fractional successes are scenario arithmetic, not observed people.

Reconcile segment volumes to the scoped population. Keep above-target segments and invalid rows visible. Check that the gap is not explained by different eligibility, lifecycle, product, geography, or risk. If targets are unavailable, return the missing target requirement rather than inventing one. A low rate with a tiny denominator may be a low-priority opportunity.

## Recommended Charts

- Default: `bar`, `segment → category`, `scenario_additional_successes → value`, sorted by potential volume; put scenario assumptions in the title or caption.
- Use `scatter` with `eligible → x`, `observed_rate → y` to distinguish scale from performance when enough segments exist. These are two separate quantities and need labeled units.
- Include a `table` of observed/target rates, denominator, gap, and scenario estimate; never hide invalid inputs in the visualization.

## Next Step

Inspect high-volume gaps with funnel or group comparisons, assess feasibility and costs, and propose a targeted experiment before making an investment recommendation.
