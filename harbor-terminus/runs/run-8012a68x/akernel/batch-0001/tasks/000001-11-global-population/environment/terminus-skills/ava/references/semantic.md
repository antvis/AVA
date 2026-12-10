# Semantic

## Establish Definitions

Read existing session definitions and saved files alongside the actual schema. Confirm source identity, scope, effective period, and fields. Resolve the relevant business choices:

- Row grain and keys; join cardinality and whether joins can multiply amounts.
- Eligible records, formulas, numerator/denominator, null handling, currency, and units.
- Business timestamp, timezone, aggregation grain, and attribution of refunds or adjustments.

Use user-confirmed or authoritative documented definitions within their applicable scope. A value appearing in a saved file or session alone does not establish that it was confirmed. Data checks can verify uniqueness or reconcile totals but do not establish business meaning.

## Mixed Grain and Periods

- Check whether a file includes leaf records, subtotals, or grand totals in the same columns. Use entity codes, known categories, and source definitions to classify rows. Test each proposed set of leaves for overlap and reconcile it to the published total on the same dates. Keep the total series and disjoint leaf series separate. For example, use the published World series for overall population and country rows for contributions. Report the difference where the leaf series has different coverage.
- Classify the metric before aggregating over time. For a stock such as population or inventory, compare like-for-like snapshots. For a flow such as sales, sum over equivalent complete windows. For a rate, recompute it from its numerator and denominator at the comparison grain.
- Check completeness on both sides of a comparison. Distinguish an absent period, a null measurement, and a measured zero. If the last period is incomplete, restrict the comparison to equivalent coverage or label the partial period and limit the conclusion. Keep the source period and comparison grain with the recorded result.

Before an important comparison, resolve material quality signals such as an unexpected jump, a repeated total, mixed units, or an incomplete window. Inspect the affected records and reconcile a plausible correction against the source definition. Keep the handling decision, affected scope, and its effect on the result with the evidence. If the signal remains unexplained, retain that uncertainty when interpreting the finding.

## Resolve and Confirm

```text
Read request + schema + saved/session Semantic
  |
  +-- Confirmed and applicable ----------> Reuse -> SQL
  |
  +-- Missing / unclear / conflicting
        |
        v
      Propose definition + scope; ask user
        |
        +-- Confirmed for reuse --------> Merge -> load/save -> SQL
        +-- Authorized for this task ---> Task context only -> SQL
        +-- Unresolved / no reply ------> Wait; no Semantic writes
```

- A clear, scoped user instruction counts as confirmation. Recheck applicability when the source, schema, or reporting period changes.
- Ask only about unresolved choices, showing their consequences and whether the rule is task-only or reusable.
- Partial confirmation resolves only the agreed parts. Without a clear answer, continue independent data checks but wait on dependent analysis. Pending rules stay in the conversation, never in session Semantic, saved files, or candidate JSON.
- Temporary filters, task-only definitions, and authorized provisional assumptions stay in task context, labeled in results. Do not load or save them as Semantic; honor requests not to save.

## JSON Contract

Use a complete object with a non-empty `models` array. Each model requires `name` and a non-empty `datasets` array. A dataset requires `name` and `source`, which can name the source table or view or contain its defining SQL. Each declared field and metric needs `name` and `expression`. Use `{ "sql": "..." }` for OSSIE SQL or a non-empty `dialects` array with `dialect` and `expression` entries.

Dataset fields reference source columns. Dataset metrics can use the dataset's own fields by name. Model metrics use `dataset.field` and can evaluate dataset metrics with `AGG(dataset.metric)`. Keys and relationship column lists reference declared logical fields. Relationships run from the many-side dataset to the one-side dataset.

Record scope, units, and business rules in `description` and `ai_context` where they apply. Use `dimension.is_time` to mark a time grouping field.

## Example: Paid-Order Sales

```json
{
  "models": [{
    "name": "sales",
    "description": "Revenue in USD for paid orders after refunds.",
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

## Apply Definitions in SQL

For a direct `query`, expand logical fields and expressions in SQL and write the join explicitly.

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

Check customer-key uniqueness and reconcile counts/amounts before and after joins. Keep prior-period definitions separately scoped when a new rule does not replace them.

## Load and Maintain

Save established reusable definitions in the user's/project's location, otherwise `.ava/semantics/<source-key>.json`, keyed by stable source and scope. Keep definitions and provenance outside disposable outputs and the installed skill; exclude pending assumptions, results, temporary filters, credentials, and personal records.

After confirmation, re-read saved files and `ava semantic "$DATASET_ID"`. Merge agreed changes by object/member name, preserving unrelated definitions and provenance. Record source, scope, and any confirmed effective period in the model or dataset description. Resolve new conflicts before writing; skip unchanged files.

Keep different source/reporting scopes distinct. Save a complete merged candidate containing only established definitions, then load it with a plain path (no `@`):

```sh
ava semantic "$DATASET_ID" --file semantic-candidate.json
```

`--file` replaces the entire session value. Check the response before updating the durable file; retain the old file if loading fails. If saving fails after loading, report that only the session was updated. Without an active session, save confirmed JSON for later loading and disclose that it has not been loaded or execution-validated.

New sessions start empty; reload applicable saved definitions. Loading validates structure, not formulas or business meaning.
