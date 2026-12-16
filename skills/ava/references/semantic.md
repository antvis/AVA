# Metric definitions and business rules

## Confirm definitions

AVA uses session definitions for `analyze`, `translate` and `suggest`. `ava query` executes the supplied DSL verbatim. Implement confirmed formulas, filters and joins explicitly in SQL.

1. Inspect the session with `ava semantic "$id"`. New sessions start empty. Check project documentation, user-confirmed rules and `.ava/semantics/<source-key>.json`. Retrieve relevant metrics and related tables only. Verify provenance, version, scope and effective dates.
2. Align row grain, entity keys and join cardinality. Confirm reporting date, time zone, eligibility, formulas, missing values, currency and refund attribution. Validate against a known result. Uniqueness and reconciliation establish structural consistency only.
3. When definitions could change the decision, quantify their effects before seeking clarification. Continue independent work. Limit provisional assumptions to this analysis and keep unconfirmed rules out of session state.

## Make definitions testable

For each key metric specify the unit of observation, eligibility, numerator, denominator, time attribution, units, source version and exceptions. In multi-turn reports retain material definitions in the source's `basis`. See [revisions](validation.md#follow-up-questions-and-revisions). For ambiguous fields, apply two plausible definitions to identical records and quantify both the difference and the number of reclassified entities. If the decision reverses, report both and confirm the definition.

Count rows on each side by candidate key. An inner join produces the product of left and right counts for each matching key. Itemize unmatched keys, multiple matches and associated amounts. For order-level metrics, aggregate multiple refunds per order before joining and reconciling net revenue. Use identical refund attribution and maturity windows for amounts and growth.

## Mixed granularity and reporting periods

Distinguish totals, partitions and details by stable codes, hierarchy and source documentation. Reconcile each mutually exclusive partition against official period totals and quantify coverage differences. Compare stocks at aligned endpoints, aggregate flows across equal windows and recompute rates from counts.

## Reusable context

With authorization, retain stable rules, a known result and provenance. Put fields and metrics in the model below. Document date semantics, exceptions and representative queries in the corresponding descriptions. If the analysis only uses existing definitions, no further setup is required.

## JSON schema

Submit a complete object with a nonempty `models` array. Each model requires `name` and nonempty `datasets`. Each dataset needs `name` and `source` (table, view or defining SQL). Every field and metric requires `name` and `expression`. Use `{ "sql": "..." }` for OSSIE SQL or a nonempty `dialects` array of `dialect` and `expression` entries.

Fields reference source columns. Dataset metrics may use logical fields. Model metrics use `dataset.field` and may aggregate dataset metrics via `AGG(dataset.metric)`. Primary keys and relationships reference declared logical fields. Define relationships from the many side to the one side. Record scope, units and rules in `description` or `ai_context`. Mark time dimensions with `dimension.is_time`.

## Example of net revenue from paid orders

```json
{
  "models": [{
    "name": "sales",
    "description": "Revenue from paid orders in USD, net of refunds.",
    "datasets": [{
      "name": "eligible_orders",
      "source": "SELECT * FROM orders WHERE status = 'paid'",
      "primary_key": ["order_id"],
      "fields": [
        { "name": "order_id", "expression": { "sql": "order_id" } },
        { "name": "paid_at", "expression": { "sql": "paid_at" }, "dimension": { "is_time": true } },
        { "name": "customer_id", "expression": { "sql": "customer_id" } },
        { "name": "net_revenue", "expression": { "sql": "paid_amount - COALESCE(refund_amount, 0)" } }
      ],
      "metrics": [
        { "name": "revenue", "expression": { "sql": "SUM(net_revenue)" }, "datatype": "Decimal" },
        { "name": "paid_orders", "expression": { "sql": "COUNT(DISTINCT order_id)" }, "datatype": "Integer" }
      ]
    }, {
      "name": "customers",
      "source": "customers",
      "primary_key": ["customer_id"],
      "fields": [
        { "name": "customer_id", "expression": { "sql": "customer_id" } },
        { "name": "country", "expression": { "sql": "country" } },
        { "name": "region", "expression": { "sql": "region" } }
      ]
    }],
    "relationships": [{
      "name": "order_customer",
      "from": "eligible_orders",
      "to": "customers",
      "from_columns": ["customer_id"],
      "to_columns": ["customer_id"]
    }]
  }]
}
```

## Apply definitions in SQL

For direct `query` execution, expand logical fields and expressions in SQL and specify joins explicitly.

```sql
WITH eligible_orders AS (
  SELECT o.order_id, o.paid_at,
         o.paid_amount - COALESCE(o.refund_amount, 0) AS net_revenue,
         COALESCE(c.country, 'Unknown') AS country,
         COALESCE(c.region, 'Unknown') AS region
  FROM orders o
  LEFT JOIN customers c ON o.customer_id = c.customer_id
  WHERE o.status = 'paid'
)
SELECT DATE_TRUNC('month', paid_at) AS paid_month, country, region,
       SUM(net_revenue) AS net_revenue,
       COUNT(DISTINCT order_id) AS paid_orders,
       SUM(net_revenue) / NULLIF(COUNT(DISTINCT order_id), 0) AS average_order_value
FROM eligible_orders
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;
```

Verify customer key uniqueness before execution. Compare row counts and amounts across the join. If a new rule applies only to later periods, retain both definitions with their effective dates.

## Load and maintain definitions

Persist confirmed reusable definitions with authorization. Follow the user or project's storage conventions. The default is `.ava/semantics/<source-key>.json` with a stable source and scope key. Record provenance and exclude credentials, personal records, temporary filters, hypotheses and task results.

Reread the saved file and `ava semantic "$id"` before writing. Merge confirmed changes by object and member name. Preserve unrelated definitions and provenance. Resolve conflicts first and skip unchanged writes. Save the full candidate and pass a plain file path.

```sh
ava semantic "$id" --file semantic-candidate.json
```

`--file` replaces all session semantics. Update the persistent file only after successful loading. Preserve the previous file if loading fails. If saving fails, disclose that the change is session-only. Without a session, save the confirmed candidate if authorized and state its validation status. Loading validates structure. Check formulas and business meaning against actual data.

## From definitions to conclusions

Calibrate the metric against a concrete decision. A lower refund rate could describe cash flow by refund date or mature refunds attributed to order cohorts. Calculate both for the same comparable cohort. If they diverge, quantify the difference and explain which decision each supports.

- Record the business name, numerator, eligible denominator, unit, period roles and version. Divide aggregate counts for overall rates. For per-capita values distinguish active, registered and all eligible users.
- Retain raw counts. Map baseline and current columns to [ordered comparison pairs](evidence.md#express-claims-with-fact). Derive values, units, axes and headers from the same result. A share and a success rate cannot form a time comparison even if expressed in the same units.
- When definitions change, compute both over an overlap window to separate the definition effect from comparable change. Without bridging data, mark a series break and avoid attributing the discontinuity to business activity.

## Joins and historical versions

Distinguish snapshots, replacement corrections and incremental transactions. For full replacements, apply an as-of cutoff based on information available at decision time, select the latest version per business key, then filter status. Filtering for active status before selecting the latest version can incorrectly reinstate canceled records. Use separate cutoffs for each release. Today's final state cannot reconstruct an earlier decision.

This DuckDB example assumes each revision in `changes` fully replaces its predecessor for the same `event_id`. Set the exclusive cutoff to midnight of the next day in the business time zone. `rank` preserves ties for review.

```sql
WITH visible AS (
  SELECT * FROM changes WHERE posted_at < TIMESTAMP '2026-03-01 00:00:00'
), latest AS (
  SELECT * FROM visible
  QUALIFY rank() OVER (PARTITION BY event_id ORDER BY posted_at DESC, version DESC) = 1
)
SELECT *, count(*) OVER (PARTITION BY event_id) = 1 AS ok_latest
FROM latest
```

Check source keys, timestamps and versions for nulls and confirm the version ordering. If ordering is unreliable, retain ties and suspend consolidation. Verify attribution, filter active events and aggregate detail to the parent grain. Use an anti-join to list orphaned detail and amounts. Remove subtotals, verify parent keys, then left join. Reconcile key counts, parent totals and matched detail totals. Fill missing matches with zero only when absence confirms no activity.
