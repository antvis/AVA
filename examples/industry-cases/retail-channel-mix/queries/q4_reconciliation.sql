-- 追问③：逐行按「门店×渠道×SKU」汇总并与双口径汇总对账
-- 验证：所有互斥「门店×渠道×SKU」分组的8月/9月净销售额加总 = 口径总净销售额（允许误差：0.00元）
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/retail-channel-mix/queries/q4_reconciliation.sql

WITH finance_combo AS (
  SELECT
    selling_store_id,
    channel,
    product_id,
    ROUND(SUM(CASE WHEN SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) = '2026-08' THEN
      ROUND(CAST(line_paid_amount AS DECIMAL(18, 2)) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
    ELSE 0 END), 2) AS aug_rev,
    ROUND(SUM(CASE WHEN SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) = '2026-09' THEN
      ROUND(CAST(line_paid_amount AS DECIMAL(18, 2)) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
    ELSE 0 END), 2) AS sep_rev
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status = 'completed'
    AND completed_at IS NOT NULL
    AND SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) IN ('2026-08', '2026-09')
  GROUP BY selling_store_id, channel, product_id
),
finance_total AS (
  SELECT
    ROUND(SUM(CASE WHEN SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) = '2026-08' THEN
      ROUND(CAST(line_paid_amount AS DECIMAL(18, 2)) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
    ELSE 0 END), 2) AS aug_rev,
    ROUND(SUM(CASE WHEN SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) = '2026-09' THEN
      ROUND(CAST(line_paid_amount AS DECIMAL(18, 2)) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
    ELSE 0 END), 2) AS sep_rev
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status = 'completed'
    AND completed_at IS NOT NULL
    AND SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) IN ('2026-08', '2026-09')
),
trading_combo AS (
  SELECT
    selling_store_id,
    channel,
    product_id,
    ROUND(SUM(CASE WHEN SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) = '2026-08' THEN
      CAST(line_paid_amount AS DECIMAL(18, 2)) - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0)
    ELSE 0 END), 2) AS aug_rev,
    ROUND(SUM(CASE WHEN SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) = '2026-09' THEN
      CAST(line_paid_amount AS DECIMAL(18, 2)) - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0)
    ELSE 0 END), 2) AS sep_rev
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status IN ('completed', 'shipped', 'paid')
    AND paid_at IS NOT NULL
    AND SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) IN ('2026-08', '2026-09')
  GROUP BY selling_store_id, channel, product_id
),
trading_total AS (
  SELECT
    ROUND(SUM(CASE WHEN SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) = '2026-08' THEN
      CAST(line_paid_amount AS DECIMAL(18, 2)) - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0)
    ELSE 0 END), 2) AS aug_rev,
    ROUND(SUM(CASE WHEN SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) = '2026-09' THEN
      CAST(line_paid_amount AS DECIMAL(18, 2)) - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0)
    ELSE 0 END), 2) AS sep_rev
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status IN ('completed', 'shipped', 'paid')
    AND paid_at IS NOT NULL
    AND SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) IN ('2026-08', '2026-09')
)
SELECT
  '财务口径' AS semantic_name,
  COUNT(*) AS combo_count,
  ROUND(SUM(c.aug_rev), 2) AS combo_sum_aug,
  MAX(t.aug_rev) AS total_aug,
  ROUND(SUM(c.aug_rev) - MAX(t.aug_rev), 2) AS diff_aug,
  ROUND(SUM(c.sep_rev), 2) AS combo_sum_sep,
  MAX(t.sep_rev) AS total_sep,
  ROUND(SUM(c.sep_rev) - MAX(t.sep_rev), 2) AS diff_sep,
  ROUND(SUM(c.sep_rev - c.aug_rev), 2) AS combo_sum_mom_diff,
  ROUND(MAX(t.sep_rev) - MAX(t.aug_rev), 2) AS total_mom_diff,
  ROUND(SUM(c.sep_rev - c.aug_rev) - (MAX(t.sep_rev) - MAX(t.aug_rev)), 2) AS diff_mom
FROM finance_combo c
CROSS JOIN finance_total t

UNION ALL

SELECT
  '交易口径' AS semantic_name,
  COUNT(*) AS combo_count,
  ROUND(SUM(c.aug_rev), 2) AS combo_sum_aug,
  MAX(t.aug_rev) AS total_aug,
  ROUND(SUM(c.aug_rev) - MAX(t.aug_rev), 2) AS diff_aug,
  ROUND(SUM(c.sep_rev), 2) AS combo_sum_sep,
  MAX(t.sep_rev) AS total_sep,
  ROUND(SUM(c.sep_rev) - MAX(t.sep_rev), 2) AS diff_sep,
  ROUND(SUM(c.sep_rev - c.aug_rev), 2) AS combo_sum_mom_diff,
  ROUND(MAX(t.sep_rev) - MAX(t.aug_rev), 2) AS total_mom_diff,
  ROUND(SUM(c.sep_rev - c.aug_rev) - (MAX(t.sep_rev) - MAX(t.aug_rev)), 2) AS diff_mom
FROM trading_combo c
CROSS JOIN trading_total t
