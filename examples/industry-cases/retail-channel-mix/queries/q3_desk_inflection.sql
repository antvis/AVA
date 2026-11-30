-- 追问②：线上渠道电动升降桌（DESK01）2026年9月按日趋势与时间拐点
-- 同时输出交易口径（按 paid_at，识别 2026-09-28 爆发增长拐点与 2026-09-14 下行拐点）
-- 及财务口径（按 completed_at，识别 2026-09-16 履约下行拐点）
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/retail-channel-mix/queries/q3_desk_inflection.sql

WITH trading_daily AS (
  SELECT
    CAST(paid_at AS VARCHAR) AS report_date,
    ROUND(SUM(CAST(line_paid_amount AS DECIMAL(18, 2)) - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0)), 2) AS trading_all_desk_rev,
    ROUND(SUM(CASE WHEN selling_store_id = 'BJ01' THEN CAST(line_paid_amount AS DECIMAL(18, 2)) - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) ELSE 0 END), 2) AS trading_bj01_rev,
    ROUND(SUM(CASE WHEN selling_store_id = 'SZ01' THEN CAST(line_paid_amount AS DECIMAL(18, 2)) - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) ELSE 0 END), 2) AS trading_sz01_rev,
    ROUND(SUM(CASE WHEN status = 'paid' THEN CAST(line_paid_amount AS DECIMAL(18, 2)) - COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) ELSE 0 END), 2) AS trading_presale_paid_rev,
    COUNT(DISTINCT order_id) AS trading_orders
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status IN ('completed', 'shipped', 'paid')
    AND channel = '线上商城'
    AND product_id = 'DESK01'
    AND paid_at IS NOT NULL
    AND SUBSTR(CAST(paid_at AS VARCHAR), 1, 7) = '2026-09'
  GROUP BY CAST(paid_at AS VARCHAR)
),
finance_daily AS (
  SELECT
    CAST(completed_at AS VARCHAR) AS report_date,
    ROUND(SUM(
      ROUND(CAST(line_paid_amount AS DECIMAL(18, 2)) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
    ), 2) AS finance_all_desk_rev,
    ROUND(SUM(CASE WHEN selling_store_id = 'SZ01' THEN
      ROUND(CAST(line_paid_amount AS DECIMAL(18, 2)) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
      - ROUND(COALESCE(CAST(refund_amount AS DECIMAL(18, 2)), 0) * CAST(commission_rate AS DECIMAL(6, 4)), 2)
    ELSE 0 END), 2) AS finance_sz01_rev,
    COUNT(DISTINCT order_id) AS finance_orders
  FROM data
  WHERE order_kind = 'customer_sale'
    AND status = 'completed'
    AND channel = '线上商城'
    AND product_id = 'DESK01'
    AND completed_at IS NOT NULL
    AND SUBSTR(CAST(completed_at AS VARCHAR), 1, 7) = '2026-09'
  GROUP BY CAST(completed_at AS VARCHAR)
)
SELECT
  COALESCE(t.report_date, f.report_date) AS report_date,
  COALESCE(t.trading_all_desk_rev, 0) AS trading_all_desk_rev,
  COALESCE(t.trading_bj01_rev, 0) AS trading_bj01_rev,
  COALESCE(t.trading_sz01_rev, 0) AS trading_sz01_rev,
  COALESCE(t.trading_presale_paid_rev, 0) AS trading_presale_paid_rev,
  COALESCE(t.trading_orders, 0) AS trading_orders,
  COALESCE(f.finance_all_desk_rev, 0) AS finance_all_desk_rev,
  COALESCE(f.finance_sz01_rev, 0) AS finance_sz01_rev,
  COALESCE(f.finance_orders, 0) AS finance_orders
FROM trading_daily t
FULL OUTER JOIN finance_daily f
  ON t.report_date = f.report_date
ORDER BY report_date
