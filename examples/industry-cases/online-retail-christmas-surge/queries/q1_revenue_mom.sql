-- 主问题：2011年11月相比10月销售额发生了什么变化（圣诞旺季增长），增长主要来自哪些国家与商品？
-- 数据源：data/online-retail/online_retail_oct_nov_2011.csv（UCI Online Retail 公开数据集，2011-10-01 ~ 2011-11-30）
-- 口径说明：
--   1. 时间范围：InvoiceDate 归属 2011-10 与 2011-11 两个完整自然月
--   2. 数据清洗：剔除 UnitPrice <= 0 或 UnitPrice IS NULL 的 490 行非货币记录（库存核销/零元赠品，金额为 0.00）
--   3. 净销售额口径（主口径）：包含正常销售行（Quantity > 0）与 C 开头取消发票（Quantity < 0），行金额 = CAST(Quantity AS BIGINT) * CAST(UnitPrice AS DECIMAL(18, 2))
--   4. 毛销售额口径（对照口径）：仅保留 InvoiceNo NOT LIKE 'C%' AND Quantity > 0 AND UnitPrice > 0
--   5. 货币单位：英镑（GBP，£）
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/online-retail-christmas-surge/queries/q1_revenue_mom.sql

WITH priced AS (
  SELECT
    SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) AS ym,
    InvoiceNo,
    StockCode,
    COALESCE(NULLIF(TRIM(CAST(Description AS VARCHAR)), ''), '(无品名)') AS description,
    Country,
    CASE WHEN CAST(InvoiceNo AS VARCHAR) LIKE 'C%' THEN 1 ELSE 0 END AS is_cancel,
    CASE
      WHEN StockCode IN ('DOT', 'POST', 'C2', 'M', 'D', 'AMAZONFEE', 'BANK CHARGES', 'CRUK', 'S')
        THEN '非商品费用'
      ELSE '实体商品'
    END AS sku_category,
    CAST(Quantity AS BIGINT) * CAST(UnitPrice AS DECIMAL(18, 2)) AS line_rev
  FROM data
  WHERE UnitPrice IS NOT NULL
    AND UnitPrice > 0
    AND SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) IN ('2011-10', '2011-11')
),
macro_totals AS (
  SELECT
    SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END) AS total_oct_net,
    SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END) AS total_nov_net,
    SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END) AS total_mom_net
  FROM priced
),
macro_summary AS (
  SELECT
    '01_宏观汇总' AS section,
    '全量净销售额(含取消)' AS dim_key,
    '全部口径' AS item_label,
    ROUND(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 2) AS oct_rev,
    ROUND(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END), 2) AS nov_rev,
    ROUND(
      SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 0),
      2
    ) AS mom_pct,
    100.00 AS oct_share_pct,
    100.00 AS nov_share_pct,
    100.00 AS growth_contrib_pct,
    COUNT(DISTINCT CASE WHEN ym = '2011-10' AND is_cancel = 0 THEN InvoiceNo END) AS oct_orders,
    COUNT(DISTINCT CASE WHEN ym = '2011-11' AND is_cancel = 0 THEN InvoiceNo END) AS nov_orders
  FROM priced

  UNION ALL

  SELECT
    '01_宏观汇总' AS section,
    '毛销售额(不含C取消单)' AS dim_key,
    '正向交易' AS item_label,
    ROUND(SUM(CASE WHEN ym = '2011-10' AND is_cancel = 0 THEN line_rev ELSE 0 END), 2) AS oct_rev,
    ROUND(SUM(CASE WHEN ym = '2011-11' AND is_cancel = 0 THEN line_rev ELSE 0 END), 2) AS nov_rev,
    ROUND(
      SUM(CASE WHEN ym = '2011-11' AND is_cancel = 0 THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' AND is_cancel = 0 THEN line_rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' AND is_cancel = 0 THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' AND is_cancel = 0 THEN line_rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN ym = '2011-10' AND is_cancel = 0 THEN line_rev ELSE 0 END), 0),
      2
    ) AS mom_pct,
    NULL AS oct_share_pct,
    NULL AS nov_share_pct,
    NULL AS growth_contrib_pct,
    COUNT(DISTINCT CASE WHEN ym = '2011-10' AND is_cancel = 0 THEN InvoiceNo END) AS oct_orders,
    COUNT(DISTINCT CASE WHEN ym = '2011-11' AND is_cancel = 0 THEN InvoiceNo END) AS nov_orders
  FROM priced
),
country_top AS (
  SELECT
    '02_国家拆解_Top10' AS section,
    Country AS dim_key,
    CASE WHEN Country = 'United Kingdom' THEN '本土核心市场' ELSE '海外市场' END AS item_label,
    ROUND(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 2) AS oct_rev,
    ROUND(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END), 2) AS nov_rev,
    ROUND(
      SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 0),
      2
    ) AS mom_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END) / MAX(t.total_oct_net), 2) AS oct_share_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END) / MAX(t.total_nov_net), 2) AS nov_share_pct,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END)
      ) / MAX(t.total_mom_net),
      2
    ) AS growth_contrib_pct,
    COUNT(DISTINCT CASE WHEN ym = '2011-10' AND is_cancel = 0 THEN InvoiceNo END) AS oct_orders,
    COUNT(DISTINCT CASE WHEN ym = '2011-11' AND is_cancel = 0 THEN InvoiceNo END) AS nov_orders
  FROM priced
  CROSS JOIN macro_totals t
  GROUP BY Country
  ORDER BY ABS(mom_diff) DESC
  LIMIT 10
),
sku_top AS (
  SELECT
    '03_商品拆解_Top10' AS section,
    StockCode AS dim_key,
    MAX(sku_category) || ' | ' || MAX(description) AS item_label,
    ROUND(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 2) AS oct_rev,
    ROUND(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END), 2) AS nov_rev,
    ROUND(
      SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 0),
      2
    ) AS mom_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END) / MAX(t.total_oct_net), 2) AS oct_share_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END) / MAX(t.total_nov_net), 2) AS nov_share_pct,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END)
      ) / MAX(t.total_mom_net),
      2
    ) AS growth_contrib_pct,
    COUNT(DISTINCT CASE WHEN ym = '2011-10' AND is_cancel = 0 THEN InvoiceNo END) AS oct_orders,
    COUNT(DISTINCT CASE WHEN ym = '2011-11' AND is_cancel = 0 THEN InvoiceNo END) AS nov_orders
  FROM priced
  CROSS JOIN macro_totals t
  GROUP BY StockCode
  ORDER BY mom_diff DESC
  LIMIT 10
)
SELECT * FROM macro_summary
UNION ALL
SELECT * FROM country_top
UNION ALL
SELECT * FROM sku_top
