# Relationships and Statistical Inference

Use to quantify relationships or evaluate the effect estimated by an experiment or intervention study.

## Before You Start

**Confirm first.**

- Identify the study design, analysis unit, primary outcome, comparison group, and measurement window. For experiments, also identify the assignment unit and expected allocation.
- Check group sample sizes and missing outcomes. For experiments, compare assignment counts with the expected allocation.

**Then calculate.**

- Size an experiment before it runs, or report the minimum detectable effect after it, when a result is null or the decision depends on a small difference.
- Use an estimator and uncertainty interval suited to the design and analysis unit.
- For associations, match observations at the intended grain. Use a rank-based statistic for monotonic relationships. For networks, define the node, direction, and edge weight before aggregating edges.

## Rank Correlation

Estimate Spearman's rank correlation by averaging tied ranks and then correlating the ranks of complete pairs. The input `paired_values` has one row per observation.

```sql
WITH ranks AS (
  SELECT
    pair_id,
    x,
    y,
    RANK() OVER (ORDER BY x) + (COUNT(*) OVER (PARTITION BY x) - 1) / 2.0 AS x_rank,
    RANK() OVER (ORDER BY y) + (COUNT(*) OVER (PARTITION BY y) - 1) / 2.0 AS y_rank
  FROM paired_values
  WHERE x IS NOT NULL AND y IS NOT NULL
)
SELECT
  pair_id,
  x,
  y,
  x_rank,
  y_rank,
  COUNT(*) OVER () AS pairs,
  CASE WHEN MIN(x_rank) OVER () < MAX(x_rank) OVER ()
    AND MIN(y_rank) OVER () < MAX(y_rank) OVER ()
    THEN CORR(x_rank, y_rank) OVER () END AS spearman_r
FROM ranks
ORDER BY pair_id
```

**Check.** Compare `pairs` with the number of complete pairs in the source. Spot-check average ranks for ties and check that `spearman_r` is within rounding tolerance of the interval from −1 to 1.

**Interpret.** Report the effect or association size, interval, and sample sizes as appropriate to the question, and judge whether the association is strong enough to matter. For complete pairs with x values 1, 2, 2, 4 and y values 1, 4, 4, 16, the average ranks match and the observed Spearman correlation is 1. Report the four-pair sample size and the strong ordering in those pairs. Keep observational conclusions within the associations the evidence supports: a monotonic association here is a lead, not a causal effect.

**Chart.** Use a scatter of `x` against `y`. A rank statistic describes ordering, not a straight line, so add a monotone reference curve rather than a linear fit; a linear fit through a clearly curved cluster would contradict the reported coefficient. Label overlapping pairs, `pairs`, and `spearman_r`, and show points that share a rank so the reader can see how much of the association comes from ties.

## Relationship Network

Define the entities at both ends of an edge and the edge unit. Aggregate directed edges, then compute node degree and strength so that centrality is measured, not guessed from the picture. Apply an ordered endpoint convention first for an undirected graph.

```sql
WITH edges AS (
  SELECT from_node, to_node, COUNT(*) AS interactions, SUM(weight) AS edge_weight
  FROM network_events
  WHERE from_node IS NOT NULL AND to_node IS NOT NULL AND weight IS NOT NULL
  GROUP BY from_node, to_node
), endpoints AS (
  SELECT from_node AS node, 'out' AS direction, interactions, edge_weight FROM edges
  UNION ALL
  SELECT to_node, 'in', interactions, edge_weight FROM edges
), nodes AS (
  SELECT node,
    SUM(interactions) FILTER (WHERE direction = 'out') AS out_interactions,
    SUM(interactions) FILTER (WHERE direction = 'in') AS in_interactions,
    COUNT(*) FILTER (WHERE direction = 'out') AS out_degree,
    COUNT(*) FILTER (WHERE direction = 'in') AS in_degree,
    SUM(edge_weight) AS total_weight,
    SUM(edge_weight) FILTER (WHERE direction = 'out') AS out_weight,
    SUM(edge_weight) FILTER (WHERE direction = 'in') AS in_weight
  FROM endpoints
  GROUP BY node
)
SELECT node, COALESCE(out_degree, 0) AS out_degree, COALESCE(in_degree, 0) AS in_degree,
  COALESCE(out_degree, 0) + COALESCE(in_degree, 0) AS degree,
  in_weight, out_weight, total_weight,
  in_weight - out_weight AS net_weight,
  RANK() OVER (ORDER BY in_weight DESC) AS in_weight_rank
FROM nodes
ORDER BY in_weight DESC, node
```

**Check.** Compare `SUM(interactions)` and `SUM(edge_weight)` with the in-scope input count and total weight. Verify that `degree` equals `out_degree + in_degree` and that `net_weight` equals `in_weight - out_weight` for every node. Check direction on a sample with edges in both directions.

**Interpret.** Distinguish edge weight from interaction count. Read centrality from `in_weight_rank` and `in_weight`, not from the picture: a hub is a node whose in-weight is high relative to the distribution, and `net_weight` separates a net receiver from a net sender. A visually prominent node can still be a data-collection artifact, so check that its edges span the in-scope population before calling it a hub; a node with one heavy edge is a single relationship, not centrality.

**Chart.** Use a directed network with `edge_weight` as edge width and arrowheads for direction, then rank nodes by `in_weight` on a separate axis. The graph alone cannot show centrality, since a dense tangle makes a heavy node and a busy node look alike; put `degree` and `net_weight` in a node table beside it, sorted, and read the ranking rather than the picture. Filter edges below a stated weight so the layout is driven by real flows rather than background noise. Show `degree` and `net_weight` in a node table beside the graph.

## Between-Group Test

Use this Welch test for two independent sets of numeric observations with comparable measurement units. Confirm the assignment or sampling unit and the uncertainty assumptions. This template calls the Python UDF in the [model query runner](../../scripts/model-query.py) and reports the 95% confidence interval. In `model_input`, use one row per `observation_id` with `group_name` set to `control` or `treatment` and a numeric `score`.

```sql
WITH samples AS (
  SELECT
    COUNT(*) FILTER (WHERE group_name = 'control') AS control_input_n,
    COUNT(*) FILTER (WHERE group_name = 'treatment') AS treatment_input_n,
    COUNT(*) FILTER (WHERE group_name IS NULL OR group_name NOT IN ('control', 'treatment')) AS unknown_group_n,
    COUNT(*) FILTER (WHERE observation_id IS NULL OR TRIM(observation_id::VARCHAR) = '') AS missing_id_n,
    COUNT(observation_id) - COUNT(DISTINCT observation_id) AS duplicate_id_rows,
    LIST(score::DOUBLE ORDER BY observation_id) FILTER (WHERE group_name = 'control' AND score IS NOT NULL) AS control,
    LIST(score::DOUBLE ORDER BY observation_id) FILTER (WHERE group_name = 'treatment' AND score IS NOT NULL) AS treatment
  FROM model_input
), comparison AS (
  SELECT control_input_n, treatment_input_n,
    COALESCE(ARRAY_LENGTH(control), 0) AS control_n,
    COALESCE(ARRAY_LENGTH(treatment), 0) AS treatment_n,
    CASE
      WHEN unknown_group_n > 0 THEN error('Welch input requires control or treatment on every row')
      WHEN missing_id_n > 0 OR duplicate_id_rows > 0 THEN error('Welch input requires one nonempty, unique observation_id per row')
      ELSE ava_welch(COALESCE(control, []::DOUBLE[]), COALESCE(treatment, []::DOUBLE[]))
    END AS result
  FROM samples
)
SELECT control_input_n, treatment_input_n, control_n, treatment_n,
  control_input_n - control_n AS control_missing_n, treatment_input_n - treatment_n AS treatment_missing_n,
  result.effect AS effect, result.statistic AS statistic,
  result.p_value AS p_value, result.ci_low AS ci_low, result.ci_high AS ci_high
FROM comparison
```

**Check.** Reconcile each `*_input_n` to its `*_n` plus `*_missing_n`. Compare original group counts with the expected allocation when available. Check `ci_low <= effect <= ci_high` when the interval is available.

**Interpret.** Report treatment minus control with its interval and group sizes. A group with fewer than two scores, or two groups with zero variance, leaves the interval and p-value unavailable. If outcomes are missing, describe the estimate as a comparison of observed scores and assess how the missing outcomes could change it. Use a paired design when the same unit contributes both observations. Judge by whether the interval excludes zero and clears the smallest effect worth acting on; an interval that spans both is a lead, not a confident effect.

**Chart.** Use a dot with a horizontal interval: one mark per group comparison at `effect`, spanning `ci_low` to `ci_high`, with a zero reference line drawn behind it. The interval is the finding, so its width must stay visible; a bar from zero to `effect` would imply a magnitude the data does not support. Show input, valid, and missing counts beside the estimate, and draw the interval so a reader can see whether it crosses zero without reading the numbers.

## Paired Evaluation

Compare candidates on the same evaluation cases. This pattern keeps exactly one observed score per model and case. For repeated runs, agree on how to aggregate repeats before matching.

```sql
WITH pairs AS (
  SELECT case_id,
    MAX(score) FILTER (WHERE model_name = 'base') AS base_score,
    MAX(score) FILTER (WHERE model_name = 'candidate') AS candidate_score
  FROM evaluation_scores
  WHERE case_id IS NOT NULL AND score IS NOT NULL
  GROUP BY case_id
  HAVING COUNT(*) FILTER (WHERE model_name = 'base') = 1
     AND COUNT(*) FILTER (WHERE model_name = 'candidate') = 1
), deltas AS (
  SELECT *, candidate_score - base_score AS change FROM pairs
)
SELECT *, COUNT(*) OVER () AS matched_cases, AVG(change) OVER () AS mean_paired_change
FROM deltas
ORDER BY case_id
```

**Check.** Check that `matched_cases` agrees with the count of unique matched `case_id` values and compare `mean_paired_change` with the average of `change`. Report eligible and unmatched case counts when coverage affects interpretation.

**Interpret.** Report matching coverage, paired mean change, and which cases improved, tied, or regressed. If claiming a reliable difference, use uncertainty at the paired-case grain. Judge whether the mean change comes from broad movement or a few extreme cases; report the improved/tied/regressed split so a lopsided result is visible.

**Chart.** Use a slope chart: one point per `case_id` at `base_score` and another at `candidate_score`, connected by a line whose direction is the sign of `change`. The connection is what makes this a paired method; a scatter or grouped bar would drop the pairing and invite an unpaired comparison. Sort cases by `change` so the crossover and the outliers are both visible, and label the improved, tied, and regressed counts.

## Sample Size and Minimum Detectable Effect

Use before running a test to size an experiment, or after a completed test to judge whether it could have detected a meaningful effect. Both directions use the same two-sample formula: the required observations per arm, and the smallest effect that a fixed sample can detect at the stated confidence and power. `z_alpha` and `z_beta` are the standard normal quantiles for a two-sided test; the values shown match `alpha = 0.05` and `power = 0.80` and must be replaced when those change.

```sql
WITH params AS (
  SELECT 10.0 AS sd, 2.0 AS mde, 200 AS n_per_arm
), z AS (
  SELECT *, 1.959964 AS z_alpha, 0.841621 AS z_beta FROM params
)
SELECT
  sd, mde, n_per_arm,
  CEIL(2 * POWER(z_alpha + z_beta, 2) * POWER(sd, 2) / POWER(mde, 2)) AS n_per_arm_required,
  CEIL(2 * POWER(z_alpha + z_beta, 2) * POWER(sd, 2) / POWER(mde, 2)) * 2 AS n_total_required,
  (z_alpha + z_beta) * sd * SQRT(2.0 / n_per_arm) AS mde_at_observed_n
FROM z
```

**Check.** Recompute `n_per_arm_required` by hand for the stated `sd` and `mde`, and confirm that raising `mde` lowers the requirement. Confirm `sd`, `mde`, and `n_per_arm` are on the outcome's own scale, not on a rate. Confirm that `sd` comes from the observed variation of the same measure, since an inherited planning value can be wrong by a factor of two.

**Interpret.** Report the requirement next to the effect the business would act on, not next to an arbitrary value. A requirement far above the planned sample means the study as designed cannot resolve a decision-relevant effect, so report that before running it. After a test, report `mde_at_observed_n` beside a non-significant result: a null result from an underpowered sample is not evidence of no effect, only of no detected effect. Judge whether the requirement is achievable within the measurement window before recommending more traffic.

**Chart.** Draw required sample size against `mde` with both axes on a log scale, since the relationship is a hyperbola and a linear axis compresses the region where small effects become infeasible. Draw the planned sample as a horizontal reference line; the `mde` where the curve crosses it is the smallest effect the study can resolve. On a log-log plot this curve is a straight line, which makes the tradeoff readable without arithmetic.
