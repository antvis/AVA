# Quadrant Opportunities / 四象限机会

## Purpose

Separate large underperforming populations from small high-performing niches. Use scale and a comparable performance metric to triage where a closer opportunity analysis may be useful.

## Input and Preconditions

- `segment_performance(segment VARCHAR, volume DOUBLE, performance DOUBLE)`: one scoped row per segment, nonnegative finite volume, and finite comparable performance where higher is better.
- Bind confirmed volume/performance cutoffs. If lower is better, adapt the classification deliberately. Cutoffs are task choices; do not silently treat the observed median as a business target.

## Analysis Logic

Classify every valid segment using two explicit cutoffs, with equality assigned to the high side. Retain invalid inputs as a separate status. The high-volume/low-performance quadrant is a diagnostic priority, not an investment decision.

## DuckDB SQL

```sql
WITH params AS (
  SELECT CAST($volume_cutoff AS DOUBLE) AS volume_cutoff,
         CAST($performance_cutoff AS DOUBLE) AS performance_cutoff
)
SELECT s.*, p.volume_cutoff, p.performance_cutoff,
       CASE WHEN volume IS NULL OR performance IS NULL OR volume < 0 THEN 'invalid_input'
            WHEN volume >= p.volume_cutoff AND performance < p.performance_cutoff THEN 'large_underperforming'
            WHEN volume >= p.volume_cutoff THEN 'large_high_performing'
            WHEN performance >= p.performance_cutoff THEN 'small_high_performing'
            ELSE 'small_underperforming' END AS quadrant
FROM segment_performance s CROSS JOIN params p
ORDER BY volume DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and Checks

Verify row uniqueness, volume denominators, and common performance definitions. Two adjacent points can receive different labels because of a cutoff; inspect the continuous values. A low rate can reflect population difficulty rather than poor execution. No incremental effect, feasibility, risk, or cost is estimated here. Avoid interpreting the high-performing small quadrant as scalable without additional evidence.

## Recommended Charts

- Default: `scatter`, `volume → x`, `performance → y`, `quadrant → group`; retain segment identity and cutoff values in a `table`.
- Reference lines can be added in a custom renderer, but do not invent unsupported native chart configuration. Keep axis units and the higher-is-better direction explicit.

## Next Step

For a material candidate, establish a justified benchmark, inspect cost/return, and quantify an explicit adoption scenario.
