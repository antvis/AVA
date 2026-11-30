-- 主问题（财务口径）：2026年8月 vs 9月渠道结构变化与「门店×渠道×SKU」Top变化来源
-- 口径依据：data/retail-semantics/semantic-finance.json
--   1. 范围：order_kind = 'customer_sale' AND status = 'completed'
--   2. 时间归属：按 completed_at 自然月归属
--   3. 金额算法：每行先按分四舍五入再汇总，代销仅计佣金
--      ROUND(CAST(line_paid_amount AS DECIMAL(18,2)) * CAST(commission_rate AS DECIMAL(6,4)), 2)
--      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18,2)), 0) * CAST(commission_rate AS DECIMAL(6,4)), 2)
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/retail-channel-mix/queries/q1_channel_mix_finance.sql

WITH base AS (
  SELECT
    SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) AS ym,
    selling_store_id,
    selling_store_name,
    channel,
    product_id,
    product_name,
    business_model,
    order_id,
    ROUND(CAST(line_paid_amount AS DECIMAL(18, 2)) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      AS net_rev
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status = 'completed'
    AND completed_at IS NOT NULL
    AND SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) IN ('2026-08', '2026-09')
),
totals AS (
  SELECT
    SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END) AS total_aug,
    SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END) AS total_sep
  FROM base
),
channel_summary AS (
  SELECT
    '渠道汇总' AS section,
    channel AS dim_key,
    '' AS store_name,
    channel,
    '' AS product_name,
    '' AS business_model,
    ROUND(SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END), 2) AS aug_rev,
    ROUND(SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END), 2) AS sep_rev,
    ROUND(
      SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END), 0),
      2
    ) AS mom_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END) / MAX(t.total_aug), 2) AS aug_share_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END) / MAX(t.total_sep), 2) AS sep_share_pct,
    ROUND(
      100.0 * SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END) / MAX(t.total_sep)
      - 100.0 * SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END) / MAX(t.total_aug),
      2
    ) AS share_diff_pp,
    COUNT(DISTINCT CASE WHEN ym = '2026-08' THEN order_id END) AS aug_orders,
    COUNT(DISTINCT CASE WHEN ym = '2026-09' THEN order_id END) AS sep_orders
  FROM base
  CROSS JOIN totals t
  GROUP BY channel
),
combo_top AS (
  SELECT
    '门店×渠道×SKU Top10' AS section,
    selling_store_id || '/' || channel || '/' || product_id AS dim_key,
    selling_store_name AS store_name,
    channel,
    product_name,
    MAX(business_model) AS business_model,
    ROUND(SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END), 2) AS aug_rev,
    ROUND(SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END), 2) AS sep_rev,
    ROUND(
      SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END), 0),
      2
    ) AS mom_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END) / MAX(t.total_aug), 2) AS aug_share_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END) / MAX(t.total_sep), 2) AS sep_share_pct,
    ROUND(
      100.0 * SUM(CASE WHEN ym = '2026-09' THEN net_rev ELSE 0 END) / MAX(t.total_sep)
      - 100.0 * SUM(CASE WHEN ym = '2026-08' THEN net_rev ELSE 0 END) / MAX(t.total_aug),
      2
    ) AS share_diff_pp,
    COUNT(DISTINCT CASE WHEN ym = '2026-08' THEN order_id END) AS aug_orders,
    COUNT(DISTINCT CASE WHEN ym = '2026-09' THEN order_id END) AS sep_orders
  FROM base
  CROSS JOIN totals t
  GROUP BY selling_store_id, selling_store_name, channel, product_id, product_name
  ORDER BY ABS(mom_diff) DESC
  LIMIT 10
)
SELECT * FROM channel_summary
UNION ALL
SELECT * FROM combo_top
