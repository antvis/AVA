# Segmentation and Dimensionality Reduction

Use to group entities by explicit rules or observed similarity, or to summarize variation across many features.

## Before You Start

**Confirm first.**

- Define the entity and observation cutoff before constructing features. For RFM, confirm how to count orders, calculate net spend, and set thresholds.
- For clustering or projection, select interpretable features and handle missing values and scale differences. Use a verified runtime for model-based calculations and record the method and settings.

**Then calculate.**

- For RFM, compute each component at the customer grain over one stated window, then apply explicit thresholds rather than fixed labels that could be read as industry norms.
- For clustering or projection, fit on the checked input in [Clustering and Projection Inputs](#clustering-and-projection-inputs) and report the settings, feature list, and sample scope with any groups.

## RFM

Calculate recent purchase activity, distinct orders, and net spend, then apply explicit RFM segmentation rules. This example uses order-line amounts in one currency and excludes activity on or after February 1.

```sql
WITH rfm AS (
  SELECT
    customer_id,
    DATE_DIFF('day', MAX(order_day), DATE '2026-02-01') AS recency_days,
    COUNT(DISTINCT order_id) AS frequency,
    SUM(net_amount) AS monetary
  FROM purchases
  WHERE order_day >= DATE '2026-01-01' AND order_day < DATE '2026-02-01'
    AND customer_id IS NOT NULL AND order_id IS NOT NULL
  GROUP BY customer_id
)
SELECT
  *,
  CASE
    WHEN recency_days <= 14 AND frequency >= 2 AND monetary >= 100 THEN 'recent_high_value'
    WHEN recency_days <= 14 THEN 'recent'
    ELSE 'less_recent'
  END AS segment
FROM rfm
ORDER BY customer_id
```

**Check.** Reconcile the distinct output `customer_id` count to the eligible population. Spot-check recency and distinct order counts and compare summed `monetary` with scoped purchases.

**Interpret.** Check one row per customer and reconcile the segment counts to the eligible population, then judge whether each segment is large enough to act on relative to the population and the thresholds used. An order with two distinct lines contributes once to frequency and contributes both line amounts to spend. Use the three component values to explain any label and state the cutoff and thresholds. A segment holding a trivial share of the population is a description, not a targeting basis.

**Chart.** Use a scatter with `recency_days` and `frequency` as coordinates, `monetary` as bubble size, and `segment` as color. All three components must be visible at once, since the method's claim is that they separate together; one axis plus a bar would reduce it to a single ranking. Put band thresholds as reference lines and state them, so bands are read as a stated rule rather than as natural clusters.

## Clustering and Projection Inputs

The four templates below call Python UDFs through the [model query runner](../../scripts/model-query.py). Each uses the same `model_input` convention with a stable, unique `entity_id` and a set of complete numeric feature columns. The examples use three features `x`, `y`, and `z` for brevity, but the UDFs take a variable-length matrix: add feature columns and extend both the `LIST([...])` and the `SELECT` list to fit any number of features. The templates check entity keys before the runner standardizes and fits the features. Use representative input, set any sampling scope deliberately, and record the settings.

Before fitting one of the feature models, run this input check on `model_input`.

```sql
SELECT
  COUNT(*) AS rows_seen,
  COUNT(DISTINCT entity_id) AS distinct_entities,
  COUNT(*) FILTER (WHERE entity_id IS NULL OR TRIM(entity_id::VARCHAR) = '') AS missing_entity_id,
  COUNT(*) FILTER (WHERE x IS NULL OR y IS NULL OR z IS NULL) AS rows_with_missing_feature,
  MIN(x) AS x_min, MAX(x) AS x_max,
  MIN(y) AS y_min, MAX(y) AS y_max,
  MIN(z) AS z_min, MAX(z) AS z_max
FROM model_input
```

**Check.** Reconcile `distinct_entities` with `rows_seen` and the fitted population. Resolve missing keys, repeated keys, and missing features before fitting. Check feature ranges for inconsistent units within a feature.

**Interpret.** State the fitted row count, the exact feature list, and the sampling scope. When using more than three features, replace the `x`, `y`, and `z` columns above with one `MIN`/`MAX` pair per feature, and add every feature to the `LIST([...])` in the chosen template. Do not silently drop a feature from the fit: a cluster or projection is only comparable to another run with the same feature set. A model run on a partial, filtered, or reduced feature set describes that run, not the population.

**Chart.** This block has no result to chart on its own; use the profiling counts above as a small input table and choose the visual in the K-Means, DBSCAN, PCA, or t-SNE block that consumes the input. Include the profiling counts, sampling scope, and the exact feature list in the fit evidence.

## K-Means

Choose a cluster count and record the seed. Compare the cluster composition and centers in the original feature units.

```sql
WITH ordered AS (
  SELECT entity_id, x, y, z, ROW_NUMBER() OVER (ORDER BY entity_id) AS idx FROM model_input
), fit AS (
  SELECT CASE
    WHEN COUNT(DISTINCT CASE WHEN TRIM(entity_id::VARCHAR) <> '' THEN entity_id END) <> COUNT(*)
      THEN error('Model input requires one nonempty, unique entity_id per fitted row')
    ELSE ava_kmeans(LIST([x::DOUBLE, y::DOUBLE, z::DOUBLE] ORDER BY idx), 2, 42)
  END AS labels
  FROM ordered
)
SELECT o.entity_id, o.x, o.y, o.z, fit.labels[o.idx] AS cluster,
  'Cluster ' || cluster::VARCHAR AS cluster_label
FROM ordered AS o CROSS JOIN fit
ORDER BY o.entity_id
```

**Check.** Check nonempty, unique entity identifiers before fitting. Verify the output count equals the number of fitted entities and the distinct cluster count matches the intended result.

**Interpret.** Compare cluster sizes and original feature profiles, and test sensitivity to feature choice or seed. Cluster numbers identify groups within this run. Judge a cluster as a real segment only if it survives a seed or feature change and holds enough members to act on.

**Chart.** Use a scatter on two original-feature coordinates with `cluster_label` as `group`, so each cluster can be described in the business's own terms rather than as an abstract id. Label cluster sizes and state which features were fitted, since a boundary drawn on two visible features comes from all of them. Where more than two features were used, show the pair that separates the clusters best and say that the plot is a projection.

## DBSCAN

Choose a neighborhood radius, metric, and minimum sample count in the standardized space. The example uses Euclidean distance.

```sql
WITH ordered AS (
  SELECT entity_id, x, y, z, ROW_NUMBER() OVER (ORDER BY entity_id) AS idx FROM model_input
), fit AS (
  SELECT CASE
    WHEN COUNT(DISTINCT CASE WHEN TRIM(entity_id::VARCHAR) <> '' THEN entity_id END) <> COUNT(*)
      THEN error('Model input requires one nonempty, unique entity_id per fitted row')
    ELSE ava_dbscan(LIST([x::DOUBLE, y::DOUBLE, z::DOUBLE] ORDER BY idx), 0.6, 3)
  END AS labels
  FROM ordered
)
SELECT o.entity_id, o.x, o.y, o.z, fit.labels[o.idx] AS cluster,
  CASE WHEN cluster = -1 THEN 'Noise' ELSE 'Cluster ' || cluster::VARCHAR END AS cluster_label
FROM ordered AS o CROSS JOIN fit
ORDER BY o.entity_id
```

**Check.** Check nonempty, unique entity identifiers before fitting. Reconcile the cluster members plus the `cluster = -1` rows to the number of fitted entities.

**Interpret.** Report the number of clusters and the count assigned label `-1` as noise at the selected scale. Judge the noise share before reading clusters: noise far above a small fraction means `eps` is too small for the local density, so report the scale as unsuitable rather than describing the clusters. Review whether that scale fits the task, since DBSCAN recovers one density level and a nested segmentation needs a different `eps` per level.

**Chart.** Use a scatter on two original-feature coordinates with `cluster_label` as `group`, and draw the noise group in a muted color away from the clusters instead of hiding it. The noise share is this method's central reading, so a plot that drops noise would overstate how much of the population was segmented. Label cluster sizes and the noise count, and state `eps` and the chosen scale in the title.

## PCA

Use PCA for a linear projection. Report explained variance and inspect loadings in the feature order passed to the model.

```sql
WITH ordered AS (
  SELECT entity_id, x, y, z, ROW_NUMBER() OVER (ORDER BY entity_id) AS idx FROM model_input
), fit AS (
  SELECT CASE
    WHEN COUNT(DISTINCT CASE WHEN TRIM(entity_id::VARCHAR) <> '' THEN entity_id END) <> COUNT(*)
      THEN error('Model input requires one nonempty, unique entity_id per fitted row')
    ELSE ava_pca(LIST([x::DOUBLE, y::DOUBLE, z::DOUBLE] ORDER BY idx), 2)
  END AS result
  FROM ordered
)
SELECT o.entity_id, fit.result.points[o.idx][1] AS pc1, fit.result.points[o.idx][2] AS pc2,
  fit.result.explained[1] AS pc1_variance, fit.result.explained[2] AS pc2_variance,
  fit.result.loadings[1] AS pc1_loadings, fit.result.loadings[2] AS pc2_loadings
FROM ordered AS o CROSS JOIN fit
ORDER BY o.entity_id
```

**Check.** Check one row per fitted `entity_id` and finite coordinates. Verify the explained variance fractions are ordered and add to at most one within rounding tolerance.

**Interpret.** State how much variance the displayed axes retain. Use loading magnitudes to describe the axes and account for the arbitrary sign orientation of eigenvectors. Judge the projection by retained variance: two axes covering a small fraction of total variance cannot support strong statements about entity differences.

**Chart.** Use a scatter of `pc1` and `pc2` with axis titles carrying `pc1_variance` and `pc2_variance`, so a plot that explains little variance cannot be read as the structure. Add `pc1_loadings` and `pc2_loadings` beside it as a signed bar chart, which turns an unlabeled axis into a named one. Never show more components as separate scatters without stating total variance explained. and show `pc1_loadings` and `pc2_loadings` in a feature table.

## t-SNE

Use a fixed seed and choose perplexity below the number of observations. The template makes a two-dimensional exploration of local neighbors.

```sql
WITH ordered AS (
  SELECT entity_id, x, y, z, ROW_NUMBER() OVER (ORDER BY entity_id) AS idx FROM model_input
), fit AS (
  SELECT CASE
    WHEN COUNT(DISTINCT CASE WHEN TRIM(entity_id::VARCHAR) <> '' THEN entity_id END) <> COUNT(*)
      THEN error('Model input requires one nonempty, unique entity_id per fitted row')
    ELSE ava_tsne(LIST([x::DOUBLE, y::DOUBLE, z::DOUBLE] ORDER BY idx), 5.0, 42)
  END AS points
  FROM ordered
)
SELECT o.entity_id, fit.points[o.idx][1] AS map_x, fit.points[o.idx][2] AS map_y
FROM ordered AS o CROSS JOIN fit
ORDER BY o.entity_id
```

**Check.** Check one finite coordinate pair per fitted `entity_id` and a perplexity below the fitted sample size. Compare example neighborhoods with distances in the original standardized features.

**Interpret.** Inspect the preservation of local neighbors and check sensitivity to settings. Confirm proposed groups or separations in the original features or with a separate clustering analysis. Judge neighborhoods only qualitatively: distances between distant clusters in a t-SNE plot are not meaningful, so never compare two groups by map distance.

**Chart.** Use a scatter of `map_x` and `map_y` with `entity_id` on point detail, colored by a confirmed input group when the reader wants to check clusters against a known label. Mark the neighborhoods that appear in the plot, because t-SNE preserves local neighbors and distorts global distance: cluster sizes and gaps between clusters are not readable from this chart. State that the axes carry no units and that repeated runs can rotate the layout.
