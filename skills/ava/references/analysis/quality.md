# Data Preparation and Quality

Use for initial profiling, publication checks, or reconciliation after joins and transformations.

## Before You Start

**Confirm first.**

- Establish what one row represents, the expected unique key, and the latest complete period.
- For joins, identify the expected match coverage and number of matches per key on each side.

**Then calculate.**

- Inspect the schema and profile missing values, duplicate keys, invalid values, and coverage across relevant dates or groups.
- Check row counts, distinct keys, and unmatched records before and after joins. Compare the observed changes with the expected join cardinality.

## Data Profiling

Start with `ava schema` for types and keys. For a targeted profile, count records, check key coverage and time range, and measure completeness for fields the analysis needs. This query profiles one order table.

```sql
SELECT
  COUNT(*) AS rows_seen,
  COUNT(order_id) AS present_keys,
  COUNT(DISTINCT order_id) AS distinct_keys,
  COUNT(amount) AS present_amounts,
  COUNT(DISTINCT order_day) AS observed_days,
  MIN(order_day) AS first_observed_day,
  MAX(order_day) AS last_observed_day
FROM orders_quality
```

**Check.** Compare `rows_seen` with an unfiltered `COUNT(*)` on the profiled scope. Verify `distinct_keys <= present_keys <= rows_seen` and reconcile each nonempty field count to its missing count.

**Interpret.** Compare the distinct-key count with the intended grain and use the row count as the completeness denominator. Observed dates describe coverage present in the table. Use a source watermark or published schedule to establish freshness. Judge readiness by coverage: a table missing recent days or key fields should block publication until the gap is explained.

**Chart.** Use horizontal bars with one row per check from `rows_seen`, `present_keys`, `distinct_keys`, and `present_amounts`, so gaps between a total and a present count are read as losses. Show the observed date span beside the counts, since coverage and completeness are separate findings and a complete table over a short window is still unusable. Keep each check on its own line rather than combining them into a score.ate coverage separately.

## Missing Values and Duplicate Keys

Choose the business key and fields that affect the answer. Detect duplicates among present keys and keep missing keys as a separate finding. Use all key columns for a composite key.

```sql
WITH duplicates AS (
  SELECT order_id, COUNT(*) AS copies
  FROM orders_quality
  WHERE order_id IS NOT NULL
  GROUP BY order_id
  HAVING COUNT(*) > 1
)
SELECT
  COUNT(*) AS rows_seen,
  COUNT(*) FILTER (WHERE order_id IS NULL) AS missing_keys,
  COUNT(*) FILTER (WHERE amount IS NULL) AS missing_amounts,
  (SELECT COUNT(*) FROM duplicates) AS duplicate_keys,
  (SELECT COALESCE(SUM(copies - 1), 0) FROM duplicates) AS excess_key_rows
FROM orders_quality
```

**Check.** Recount a sample of the duplicate keys in the input. Compare `excess_key_rows` with the sum of `copies - 1` and divide missing row counts by `rows_seen` when reporting shares.

**Interpret.** Report affected rows with their denominators. A duplicate at the wrong grain can inflate sums. Repeated keys at an intentional line-item grain call for a different key. Judge impact as affected share of total rows: a handful of duplicates rarely moves a headline metric, but duplicates concentrated in one segment can hide inside a healthy total.

**Chart.** Use one bar for each of `missing_keys`, `missing_amounts`, `duplicate_keys`, and `excess_key_rows`, on separate axis labels rather than a shared scale, because a row count and a key count are not comparable quantities. The finding is whether any check is nonzero at all, so a reader should be able to see four zeros or four fat bars without reading values. State for each bar whether it counts rows or keys.

## Join Cardinality

This check assumes a unique `order_id` in `source_orders` and an intended many-to-one customer join. Confirm the source key first. The query shows how many rows a left join would produce and identifies coverage and duplication separately.

```sql
WITH matches AS (
  SELECT o.order_id, COUNT(c.customer_id) AS matches_per_order
  FROM source_orders AS o
  LEFT JOIN customer_dimension AS c ON c.customer_id = o.customer_id
  GROUP BY o.order_id
)
SELECT
  COUNT(*) AS input_orders,
  COALESCE(SUM(GREATEST(matches_per_order, 1)), 0) AS joined_rows,
  COUNT(*) FILTER (WHERE matches_per_order = 0) AS unmatched_orders,
  COUNT(*) FILTER (WHERE matches_per_order > 1) AS multiplied_orders
FROM matches
```

**Check.** Compare `input_orders` with the original row count and run the duplicate-key check on the source first. For an intended many-to-one left join, require `joined_rows = input_orders` and `multiplied_orders = 0`. Report the unmatched share separately.

**Interpret.** Four orders producing six rows can inflate a sales sum. Resolve multiple dimension matches using the confirmed matching rule before using affected metrics. Compare unmatched coverage with the intended scope. Judge whether the inflation is material by recomputing the metric with and without the affected rows.

**Chart.** Use bars for `input_orders` and `joined_rows` with `unmatched_orders` and `multiplied_orders` shown as their own bars rather than folded into a difference. The two failure modes go in opposite directions, missing rows and repeated rows that can cancel in a total, so a single net bar would hide a join that both drops and duplicates. Color the two failure bars to separate them from the input and output counts.

## Category Normalization

Apply an approved alias mapping with one row per normalized alias. Keep raw labels for audit and keep unmapped values visible. This pattern trims whitespace and folds case before applying the mapping.

```sql
SELECT
  m.category,
  m.category IS NULL AS needs_review,
  COUNT(*) AS transactions,
  SUM(t.amount) AS amount
FROM category_transactions AS t
LEFT JOIN category_aliases AS m ON LOWER(TRIM(t.raw_category)) = m.alias_key
GROUP BY m.category
ORDER BY needs_review, category
```

**Check.** Check that each `alias_key` maps once. Compare `SUM(transactions)` and `SUM(amount)` with the corresponding counts and amounts before the join.

**Interpret.** Review unmapped labels by frequency or amount. Treat the approved mapping as a scoped business definition. Judge by frequency and amount share: unmapped labels that carry little volume are acceptable; ones covering a material share must be resolved before the metric is used.

**Chart.** Sort categories by the chosen measure, `transactions` or `amount`, rather than alphabetically, so the labels that carry material volume sit at the top. Draw `needs_review` bars in a distinct color: the finding is whether unmapped labels cover a share that matters, and a reader must see at a glance whether that share is negligible or large. State which of the two measures is drawn, since counts and amounts can rank categories differently.

## Word Frequency

Define how to tokenize, normalize case, and remove stop words. This template takes space-delimited tokens. Use a verified segmentation step first for text without spaces between words.

```sql
WITH tokens AS (
  SELECT note_id, term
  FROM notes
  CROSS JOIN UNNEST(STRING_SPLIT(LOWER(tokenized_text), ' ')) AS terms(term)
  WHERE term <> ''
)
SELECT term, COUNT(*) AS occurrences, COUNT(DISTINCT note_id) AS documents
FROM tokens
GROUP BY term
ORDER BY occurrences DESC, term
LIMIT 20
```

**Check.** Verify `documents <= occurrences` for every term. For a headline term, recount token occurrences and distinct `note_id` values in the same input scope.

**Interpret.** Repeated use in a single document and broad use across documents are different signals. Show both counts and state the text scope and tokenization rules. Judge by document coverage: a term with many occurrences in few documents is boilerplate, while wide `documents` coverage indicates a genuine theme.

**Chart.** Use grouped bars by `term` with `occurrences` and `documents` side by side. The gap between the two bars is the finding: a long `occurrences` bar with a short `documents` bar is repetition in one document, while two similar bars mean a term is broadly used. Sort by `documents` so genuine themes settle at the top. A word cloud would show weight but hide this ratio.