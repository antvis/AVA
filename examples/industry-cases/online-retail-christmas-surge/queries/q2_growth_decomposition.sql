-- 追问①：11月增长主要由订单量驱动还是客单价驱动？新老客户与未识别客户各自贡献多少？
-- 口径说明：
--   1. 量价拆解基于正向有效订单（InvoiceNo NOT LIKE 'C%' AND Quantity > 0 AND UnitPrice > 0），避免取消单扭曲订单数与客单价（AOV）
--   2. 严格乘法分解：
--        ΔRev = (Nov_Orders - Oct_Orders) * Oct_AOV                 [订单量拉动]
--             + (Nov_AOV - Oct_AOV) * Oct_Orders                    [客单价拉动]
--             + (Nov_Orders - Oct_Orders) * (Nov_AOV - Oct_AOV)     [量价交互项]
--   3. 新老客识别口径：按 CustomerID 在当前数据窗口（2011-10 ~ 2011-11）内首次出现月份划分：
--        - 老客复购：CustomerID 在 10 月与 11 月均有正向消费
--        - 11月窗口新客：CustomerID 在本窗口内首次出现于 11 月
--        - 未识别客户：CustomerID IS NULL（单独列示，不强行归入新客或老客）
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/online-retail-christmas-surge/queries/q2_growth_decomposition.sql

WITH valid_sales AS (
  SELECT
    SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) AS ym,
    InvoiceNo,
    CustomerID,
    Country,
    CAST(Quantity AS BIGINT) AS qty,
    CAST(Quantity AS BIGINT) * CAST(UnitPrice AS DECIMAL(18, 2)) AS rev
  FROM data
  WHERE UnitPrice IS NOT NULL
    AND UnitPrice > 0
    AND Quantity > 0
    AND NOT (CAST(InvoiceNo AS VARCHAR) LIKE 'C%')
    AND SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) IN ('2011-10', '2011-11')
),
monthly_kpi AS (
  SELECT
    ym,
    COUNT(DISTINCT InvoiceNo) AS orders,
    COUNT(DISTINCT CustomerID) AS identified_customers,
    SUM(qty) AS total_units,
    ROUND(SUM(rev), 2) AS gross_rev,
    SUM(rev) / NULLIF(COUNT(DISTINCT InvoiceNo), 0) AS aov_exact,
    SUM(rev) / NULLIF(SUM(qty), 0) AS avg_unit_price_exact
  FROM valid_sales
  GROUP BY ym
),
pivoted_kpi AS (
  SELECT
    MAX(CASE WHEN ym = '2011-10' THEN orders END) AS oct_orders,
    MAX(CASE WHEN ym = '2011-11' THEN orders END) AS nov_orders,
    MAX(CASE WHEN ym = '2011-10' THEN total_units END) AS oct_units,
    MAX(CASE WHEN ym = '2011-11' THEN total_units END) AS nov_units,
    MAX(CASE WHEN ym = '2011-10' THEN gross_rev END) AS oct_rev,
    MAX(CASE WHEN ym = '2011-11' THEN gross_rev END) AS nov_rev,
    MAX(CASE WHEN ym = '2011-10' THEN aov_exact END) AS oct_aov,
    MAX(CASE WHEN ym = '2011-11' THEN aov_exact END) AS nov_aov,
    MAX(CASE WHEN ym = '2011-10' THEN avg_unit_price_exact END) AS oct_price,
    MAX(CASE WHEN ym = '2011-11' THEN avg_unit_price_exact END) AS nov_price
  FROM monthly_kpi
),
volume_price_decomp AS (
  SELECT
    '01_量价拆解' AS section,
    '总毛销售额(GBP)' AS metric_group,
    '全量正向订单' AS ym_scope,
    oct_orders AS oct_val,
    nov_orders AS nov_val,
    ROUND(oct_rev, 2) AS oct_rev,
    ROUND(nov_rev, 2) AS nov_rev,
    ROUND(nov_rev - oct_rev, 2) AS mom_diff,
    ROUND(100.0 * (nov_rev - oct_rev) / NULLIF(oct_rev, 0), 2) AS mom_pct,
    100.00 AS contrib_pct
  FROM pivoted_kpi

  UNION ALL

  SELECT
    '01_量价拆解',
    '订单量驱动效应(Orders×Oct_AOV)',
    '订单数: ' || CAST(oct_orders AS VARCHAR) || ' -> ' || CAST(nov_orders AS VARCHAR),
    oct_orders,
    nov_orders,
    ROUND(oct_aov, 2),
    ROUND(nov_aov, 2),
    ROUND((nov_orders - oct_orders) * oct_aov, 2),
    ROUND(100.0 * (nov_orders - oct_orders) / NULLIF(oct_orders, 0), 2),
    ROUND(100.0 * ((nov_orders - oct_orders) * oct_aov) / NULLIF(nov_rev - oct_rev, 0), 2)
  FROM pivoted_kpi

  UNION ALL

  SELECT
    '01_量价拆解',
    '客单价驱动效应(ΔAOV×Oct_Orders)',
    'AOV(£): ' || CAST(ROUND(oct_aov, 2) AS VARCHAR) || ' -> ' || CAST(ROUND(nov_aov, 2) AS VARCHAR),
    oct_orders,
    nov_orders,
    ROUND(oct_aov, 2),
    ROUND(nov_aov, 2),
    ROUND((nov_aov - oct_aov) * oct_orders, 2),
    ROUND(100.0 * (nov_aov - oct_aov) / NULLIF(oct_aov, 0), 2),
    ROUND(100.0 * ((nov_aov - oct_aov) * oct_orders) / NULLIF(nov_rev - oct_rev, 0), 2)
  FROM pivoted_kpi

  UNION ALL

  SELECT
    '01_量价拆解',
    '量价交互效应(ΔOrders×ΔAOV)',
    '件均价(£): ' || CAST(ROUND(oct_price, 2) AS VARCHAR) || ' -> ' || CAST(ROUND(nov_price, 2) AS VARCHAR),
    oct_units,
    nov_units,
    ROUND(oct_price, 2),
    ROUND(nov_price, 2),
    ROUND((nov_orders - oct_orders) * (nov_aov - oct_aov), 2),
    ROUND(100.0 * (nov_units - oct_units) / NULLIF(oct_units, 0), 2),
    ROUND(100.0 * ((nov_orders - oct_orders) * (nov_aov - oct_aov)) / NULLIF(nov_rev - oct_rev, 0), 2)
  FROM pivoted_kpi
),
first_seen AS (
  SELECT
    CustomerID,
    MIN(ym) AS first_ym
  FROM valid_sales
  WHERE CustomerID IS NOT NULL
  GROUP BY CustomerID
),
cohort_labeled AS (
  SELECT
    v.ym,
    v.InvoiceNo,
    v.CustomerID,
    v.rev,
    CASE WHEN v.CustomerID IS NULL THEN '未识别客户(CustomerID为空)' ELSE '已识别客户(CustomerID非空)' END AS id_tier,
    CASE
      WHEN v.CustomerID IS NULL THEN '未识别客户(CustomerID为空)'
      WHEN v.ym = '2011-10' THEN '10月基准已识别客户'
      WHEN f.first_ym = '2011-10' AND v.ym = '2011-11' THEN '11月老客复购(10月已购)'
      WHEN f.first_ym = '2011-11' AND v.ym = '2011-11' THEN '11月窗口新客(首次出现)'
    END AS cohort_name
  FROM valid_sales v
  LEFT JOIN first_seen f ON v.CustomerID = f.CustomerID
),
tier_summary AS (
  SELECT
    '02_客户识别度对比' AS section,
    c.id_tier AS metric_group,
    '10月 vs 11月' AS ym_scope,
    COUNT(DISTINCT CASE WHEN c.ym = '2011-10' THEN c.InvoiceNo END) AS oct_val,
    COUNT(DISTINCT CASE WHEN c.ym = '2011-11' THEN c.InvoiceNo END) AS nov_val,
    ROUND(SUM(CASE WHEN c.ym = '2011-10' THEN c.rev ELSE 0 END), 2) AS oct_rev,
    ROUND(SUM(CASE WHEN c.ym = '2011-11' THEN c.rev ELSE 0 END), 2) AS nov_rev,
    ROUND(
      SUM(CASE WHEN c.ym = '2011-11' THEN c.rev ELSE 0 END)
      - SUM(CASE WHEN c.ym = '2011-10' THEN c.rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        SUM(CASE WHEN c.ym = '2011-11' THEN c.rev ELSE 0 END)
        - SUM(CASE WHEN c.ym = '2011-10' THEN c.rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN c.ym = '2011-10' THEN c.rev ELSE 0 END), 0),
      2
    ) AS mom_pct,
    ROUND(
      100.0 * (
        SUM(CASE WHEN c.ym = '2011-11' THEN c.rev ELSE 0 END)
        - SUM(CASE WHEN c.ym = '2011-10' THEN c.rev ELSE 0 END)
      ) / NULLIF(MAX(p.nov_rev) - MAX(p.oct_rev), 0),
      2
    ) AS contrib_pct
  FROM cohort_labeled c
  CROSS JOIN pivoted_kpi p
  GROUP BY c.id_tier
),
nov_cohort_detail AS (
  SELECT
    '03_新老客月度明细' AS section,
    cohort_name AS metric_group,
    ym AS ym_scope,
    COUNT(DISTINCT CustomerID) AS oct_val,
    COUNT(DISTINCT InvoiceNo) AS nov_val,
    ROUND(SUM(rev) / NULLIF(COUNT(DISTINCT InvoiceNo), 0), 2) AS oct_rev,
    ROUND(SUM(rev), 2) AS nov_rev,
    NULL AS mom_diff,
    NULL AS mom_pct,
    ROUND(
      100.0 * SUM(rev) / NULLIF(
        SUM(SUM(rev)) OVER (PARTITION BY ym),
        0
      ),
      2
    ) AS contrib_pct
  FROM cohort_labeled
  GROUP BY ym, cohort_name
  ORDER BY ym, nov_rev DESC
)
SELECT * FROM volume_price_decomp
UNION ALL
SELECT * FROM tier_summary
UNION ALL
SELECT * FROM nov_cohort_detail
