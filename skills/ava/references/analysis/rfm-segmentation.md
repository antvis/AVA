# RFM Segmentation / 最近购买、购买频次与金额分群

## Purpose

Build interpretable purchase-behavior segments from Recency, Frequency, and Monetary value. Use to identify recently active repeat buyers, inactive buyers, and customers with one observed recent order. This template uses explicit business rules, not clustering or predictive lifetime value.

## Input and Preconditions

- `paid_orders(order_id VARCHAR, customer_id VARCHAR, paid_date DATE, net_amount DOUBLE)`: one row per eligible paid order with non-null keys, business dates, and net amounts in one currency.
- Validate unique order IDs; aggregate line items to orders before use. Confirm refund handling and eligible order status.
- The example measures a fixed 365-day window ending at exclusive `as_of`. It covers observed buyers only; customers who never purchased need a separate customer universe. An order outside this window is not part of frequency or monetary value.
- The 30-day, 90-day, three-order, and 1,000-currency-unit thresholds are illustrative parameters. Adapt them to the user's confirmed rules and units; never save these examples as business definitions.

## DuckDB SQL

```sql
WITH params AS (
  SELECT DATE '2026-12-01' AS as_of, 365 AS lookback_days,
         30 AS recent_days, 90 AS inactive_days,
         3 AS repeat_orders, 1000.0 AS high_monetary
), rfm AS (
  SELECT o.customer_id, DATE_DIFF('day', MAX(o.paid_date), p.as_of) AS recency_days,
         COUNT(*) AS frequency_orders, SUM(o.net_amount) AS monetary_value
  FROM paid_orders o CROSS JOIN params p
  WHERE o.paid_date >= p.as_of - p.lookback_days * INTERVAL '1 day' AND o.paid_date < p.as_of
  GROUP BY o.customer_id, p.as_of
), labeled AS (
  SELECT r.*,
         CASE WHEN recency_days > p.inactive_days THEN 'inactive_observed_buyer'
              WHEN recency_days <= p.recent_days AND frequency_orders >= p.repeat_orders
                   AND monetary_value >= p.high_monetary THEN 'recent_repeat_high_value'
              WHEN recency_days <= p.recent_days AND frequency_orders = 1 THEN 'recent_single_observed_order'
              ELSE 'other_observed_buyer' END AS segment
  FROM rfm r CROSS JOIN params p
)
SELECT segment, COUNT(*) AS buyers, SUM(frequency_orders) AS orders,
       SUM(monetary_value) AS monetary_value,
       MEDIAN(recency_days) AS median_recency_days,
       MEDIAN(frequency_orders) AS median_frequency,
       MEDIAN(monetary_value) AS median_monetary,
       COUNT(*) * 1.0 / SUM(COUNT(*)) OVER () AS buyer_share
FROM labeled
GROUP BY segment
ORDER BY buyers DESC, segment;
```

## Interpretation and Checks

Reconcile buyer counts to distinct in-window buyers, and order counts/monetary totals to eligible order facts. Segment rules must be disjoint and exhaustive within that universe. One observed order does not establish a newly acquired customer; inactive purchasing does not establish product churn.

Report the snapshot date, window, thresholds, and currency. Recent cohorts have less opportunity to accumulate purchases; compare within tenure/cohort before recommending action. Monetary value is net sales under the supplied rule, not profit or lifetime value. Avoid naming a segment “high potential” without evidence of future behavior.

## Recommended Charts

- Default: `bar`, `segment → category`, `buyers → value`, paired with a `table` of order/monetary totals and medians.
- For individual behavior, use `scatter` with `frequency_orders → x`, `monetary_value → y`, `segment → group` from the `labeled` CTE, subject to output limits and privacy requirements. Disclose sampling.
- Keep recency days, order counts, and currency in separate comparisons with explicit units.

## Next Step

Validate segment stability across snapshots and compare behavior within acquisition cohorts. Propose a segment-specific intervention as a hypothesis to test.
