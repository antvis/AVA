-- 对账校验（验收门槛）：互斥细分维度汇总 vs 宏观总净销售额零误差对账
-- 验证项：
--   1. 宏观恒等式：毛销售额 + C取消金额 - 净销售额 = 0.00
--   2. 互斥维度组 A（Country × 客户识别度 × 交易方向）：细分求和 = 宏观总净销售额（允许误差：0.00 GBP）
--   3. 互斥维度组 B（StockCode × 品类主题）：细分求和 = 宏观总净销售额（允许误差：0.00 GBP）
--   4. 原始行数守恒：正常销售行 + C取消行 + 零元异常行 - 全表总行数 = 0
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/online-retail-christmas-surge/queries/q5_reconciliation.sql

WITH priced AS (
  SELECT
    SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) AS ym,
    Country,
    StockCode,
    CASE WHEN CustomerID IS NULL THEN '未识别客户' ELSE '已识别客户' END AS id_tier,
    CASE WHEN CAST(InvoiceNo AS VARCHAR) LIKE 'C%' THEN 'C取消单' ELSE '正向销售' END AS txn_dir,
    CASE
      WHEN StockCode IN ('DOT', 'POST', 'C2', 'M', 'D', 'AMAZONFEE', 'BANK CHARGES', 'CRUK', 'S')
        THEN '非商品费用'
      WHEN UPPER(COALESCE(Description, '')) LIKE '%CHRISTMAS%'
        OR UPPER(COALESCE(Description, '')) LIKE '%XMAS%'
        OR UPPER(COALESCE(Description, '')) LIKE '%SANTA%'
        OR UPPER(COALESCE(Description, '')) LIKE '%REINDEER%'
        OR UPPER(COALESCE(Description, '')) LIKE '%SNOWMAN%'
        OR UPPER(COALESCE(Description, '')) LIKE '%ADVENT%'
        OR UPPER(COALESCE(Description, '')) LIKE '%BAUBLE%'
        OR UPPER(COALESCE(Description, '')) LIKE '%WREATH%'
        OR UPPER(COALESCE(Description, '')) LIKE '%TINSEL%'
        OR UPPER(COALESCE(Description, '')) LIKE '%LIGHT%'
        OR UPPER(COALESCE(Description, '')) LIKE '%DECORATION%'
        OR UPPER(COALESCE(Description, '')) LIKE '%GARLAND%'
        OR UPPER(COALESCE(Description, '')) LIKE '%STOCKING%'
        OR UPPER(COALESCE(Description, '')) LIKE '%NOEL%'
        OR UPPER(COALESCE(Description, '')) LIKE '%TREE%'
        THEN '圣诞与节庆主题'
      ELSE '常规实体商品'
    END AS theme_group,
    CAST(Quantity AS BIGINT) * CAST(UnitPrice AS DECIMAL(18, 2)) AS line_rev
  FROM data
  WHERE UnitPrice IS NOT NULL
    AND UnitPrice > 0
    AND SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) IN ('2011-10', '2011-11')
),
macro_total AS (
  SELECT
    ROUND(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 2) AS oct_net,
    ROUND(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END), 2) AS nov_net,
    ROUND(SUM(CASE WHEN ym = '2011-10' AND txn_dir = '正向销售' THEN line_rev ELSE 0 END), 2) AS oct_gross,
    ROUND(SUM(CASE WHEN ym = '2011-11' AND txn_dir = '正向销售' THEN line_rev ELSE 0 END), 2) AS nov_gross,
    ROUND(SUM(CASE WHEN ym = '2011-10' AND txn_dir = 'C取消单' THEN line_rev ELSE 0 END), 2) AS oct_cancel,
    ROUND(SUM(CASE WHEN ym = '2011-11' AND txn_dir = 'C取消单' THEN line_rev ELSE 0 END), 2) AS nov_cancel
  FROM priced
),
dim_a_country_customer AS (
  SELECT
    Country,
    id_tier,
    txn_dir,
    ROUND(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 2) AS oct_rev,
    ROUND(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END), 2) AS nov_rev
  FROM priced
  GROUP BY Country, id_tier, txn_dir
),
dim_b_sku_theme AS (
  SELECT
    StockCode,
    theme_group,
    ROUND(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 2) AS oct_rev,
    ROUND(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END), 2) AS nov_rev
  FROM priced
  GROUP BY StockCode, theme_group
),
row_conservation AS (
  SELECT
    COUNT(*) AS raw_total_rows,
    SUM(CASE WHEN UnitPrice > 0 AND NOT (CAST(InvoiceNo AS VARCHAR) LIKE 'C%') AND Quantity > 0 THEN 1 ELSE 0 END) AS gross_rows,
    SUM(CASE WHEN UnitPrice > 0 AND CAST(InvoiceNo AS VARCHAR) LIKE 'C%' THEN 1 ELSE 0 END) AS cancel_rows,
    SUM(CASE WHEN UnitPrice <= 0 OR UnitPrice IS NULL THEN 1 ELSE 0 END) AS zero_price_rows
  FROM data
)
SELECT
  '01_宏观恒等式(毛额+取消=净额)' AS check_name,
  2 AS group_count,
  ROUND(oct_gross + oct_cancel, 2) AS grouped_sum_oct,
  oct_net AS macro_total_oct,
  ROUND((oct_gross + oct_cancel) - oct_net, 2) AS diff_oct,
  ROUND(nov_gross + nov_cancel, 2) AS grouped_sum_nov,
  nov_net AS macro_total_nov,
  ROUND((nov_gross + nov_cancel) - nov_net, 2) AS diff_nov,
  ROUND(((nov_gross + nov_cancel) - (oct_gross + oct_cancel)) - (nov_net - oct_net), 2) AS diff_mom
FROM macro_total

UNION ALL

SELECT
  '02_互斥维度A(Country×客户识别度×交易方向)' AS check_name,
  COUNT(*) AS group_count,
  ROUND(SUM(a.oct_rev), 2) AS grouped_sum_oct,
  MAX(t.oct_net) AS macro_total_oct,
  ROUND(SUM(a.oct_rev) - MAX(t.oct_net), 2) AS diff_oct,
  ROUND(SUM(a.nov_rev), 2) AS grouped_sum_nov,
  MAX(t.nov_net) AS macro_total_nov,
  ROUND(SUM(a.nov_rev) - MAX(t.nov_net), 2) AS diff_nov,
  ROUND(SUM(a.nov_rev - a.oct_rev) - (MAX(t.nov_net) - MAX(t.oct_net)), 2) AS diff_mom
FROM dim_a_country_customer a
CROSS JOIN macro_total t

UNION ALL

SELECT
  '03_互斥维度B(StockCode×品类主题)' AS check_name,
  COUNT(*) AS group_count,
  ROUND(SUM(b.oct_rev), 2) AS grouped_sum_oct,
  MAX(t.oct_net) AS macro_total_oct,
  ROUND(SUM(b.oct_rev) - MAX(t.oct_net), 2) AS diff_oct,
  ROUND(SUM(b.nov_rev), 2) AS grouped_sum_nov,
  MAX(t.nov_net) AS macro_total_nov,
  ROUND(SUM(b.nov_rev) - MAX(t.nov_net), 2) AS diff_nov,
  ROUND(SUM(b.nov_rev - b.oct_rev) - (MAX(t.nov_net) - MAX(t.oct_net)), 2) AS diff_mom
FROM dim_b_sku_theme b
CROSS JOIN macro_total t

UNION ALL

SELECT
  '04_全表行数守恒(正向+取消+零元=总行数)' AS check_name,
  3 AS group_count,
  CAST(gross_rows + cancel_rows + zero_price_rows AS DECIMAL(18, 2)) AS grouped_sum_oct,
  CAST(raw_total_rows AS DECIMAL(18, 2)) AS macro_total_oct,
  CAST((gross_rows + cancel_rows + zero_price_rows) - raw_total_rows AS DECIMAL(18, 2)) AS diff_oct,
  CAST(gross_rows + cancel_rows AS DECIMAL(18, 2)) AS grouped_sum_nov,
  CAST(raw_total_rows - zero_price_rows AS DECIMAL(18, 2)) AS macro_total_nov,
  CAST((gross_rows + cancel_rows) - (raw_total_rows - zero_price_rows) AS DECIMAL(18, 2)) AS diff_nov,
  0.00 AS diff_mom
FROM row_conservation
