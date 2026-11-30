-- 追问①：财务口径 vs 交易口径 8月/9月净销售额总览与差异根因拆解
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/retail-channel-mix/queries/q2_semantics_comparison.sql

WITH finance_rows AS (
  SELECT
    SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) AS ym,
    order_id,
    business_model,
    status,
    ROUND(CAST(line_paid_amount AS DECIMAL(18, 2)) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      AS net_rev
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status = 'completed'
    AND completed_at IS NOT NULL
    AND SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) IN ('2026-08', '2026-09')
),
trading_rows AS (
  SELECT
    SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) AS ym,
    order_id,
    business_model,
    status,
    CAST(line_paid_amount AS DECIMAL(18, 2))
      - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0)
      AS net_rev
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status IN ('completed', 'shipped', 'paid')
    AND paid_at IS NOT NULL
    AND SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) IN ('2026-08', '2026-09')
),
summary AS (
  SELECT
    '财务口径（履约月/代销佣金）' AS semantic_name,
    '总计' AS breakdown,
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
    COUNT(DISTINCT CASE WHEN ym = '2026-08' THEN order_id END) AS aug_orders,
    COUNT(DISTINCT CASE WHEN ym = '2026-09' THEN order_id END) AS sep_orders
  FROM finance_rows

  UNION ALL

  SELECT
    '交易口径（支付月/代销全额/含预售）' AS semantic_name,
    '总计' AS breakdown,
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
    COUNT(DISTINCT CASE WHEN ym = '2026-08' THEN order_id END) AS aug_orders,
    COUNT(DISTINCT CASE WHEN ym = '2026-09' THEN order_id END) AS sep_orders
  FROM trading_rows

  UNION ALL

  SELECT
    '交易口径拆解' AS semantic_name,
    business_model || '/' || status AS breakdown,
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
    COUNT(DISTINCT CASE WHEN ym = '2026-08' THEN order_id END) AS aug_orders,
    COUNT(DISTINCT CASE WHEN ym = '2026-09' THEN order_id END) AS sep_orders
  FROM trading_rows
  GROUP BY business_model, status
)
SELECT * FROM summary
