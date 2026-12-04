-- 追问②：哪些单品贡献了最大增量？圣诞/节庆主题商品占比如何？Top N 单品集中度在11月是否上升？
-- 口径说明：
--   1. 为准确评估商品结构，显式区分「实体商品 SKU」与「非商品费用代码」(DOT/POST/C2/M/D/AMAZONFEE/BANK CHARGES/CRUK/S)
--   2. 圣诞/节庆主题基于数据集真实 Description 关键词识别（不臆造）：
--      CHRISTMAS / XMAS / SANTA / REINDEER / SNOWMAN / ADVENT / BAUBLE / WREATH / TINSEL / LIGHT / DECORATION / GARLAND / STOCKING / NOEL / TREE
--   3. 净销售额口径（含 C 取消单，UnitPrice > 0），同时在单品集中度（CR10 / CR20 / CR50）中基于实体商品正向毛销售额排名计算，避免负值影响分母解释
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/online-retail-christmas-surge/queries/q3_top_products.sql

WITH priced AS (
  SELECT
    SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) AS ym,
    StockCode,
    COALESCE(NULLIF(TRIM(CAST(Description AS VARCHAR)), ''), '(无品名)') AS description,
    CASE WHEN CAST(InvoiceNo AS VARCHAR) LIKE 'C%' THEN 1 ELSE 0 END AS is_cancel,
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
    CAST(Quantity AS BIGINT) AS qty,
    CAST(Quantity AS BIGINT) * CAST(UnitPrice AS DECIMAL(18, 2)) AS line_rev
  FROM data
  WHERE UnitPrice IS NOT NULL
    AND UnitPrice > 0
    AND SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) IN ('2011-10', '2011-11')
),
theme_totals AS (
  SELECT
    SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END) AS total_oct,
    SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END) AS total_nov
  FROM priced
),
theme_summary AS (
  SELECT
    '01_主题结构(净额)' AS section,
    theme_group AS dim_key,
    'SKU数=' || CAST(COUNT(DISTINCT StockCode) AS VARCHAR) AS label,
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
    ROUND(100.0 * SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END) / MAX(t.total_oct), 2) AS oct_share_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END) / MAX(t.total_nov), 2) AS nov_share_pct,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END)
      ) / NULLIF(MAX(t.total_nov) - MAX(t.total_oct), 0),
      2
    ) AS growth_contrib_pct
  FROM priced
  CROSS JOIN theme_totals t
  GROUP BY theme_group
),
merch_gross_sku AS (
  SELECT
    ym,
    StockCode,
    SUM(line_rev) AS sku_gross_rev,
    ROW_NUMBER() OVER (PARTITION BY ym ORDER BY SUM(line_rev) DESC) AS rn
  FROM priced
  WHERE is_cancel = 0
    AND theme_group <> '非商品费用'
  GROUP BY ym, StockCode
),
merch_month_total AS (
  SELECT
    ym,
    COUNT(*) AS active_sku_cnt,
    SUM(sku_gross_rev) AS merch_gross_total
  FROM merch_gross_sku
  GROUP BY ym
),
concentration AS (
  SELECT
    '02_实体商品集中度(毛额)' AS section,
    tier AS dim_key,
    '按各月实体SKU毛销售额降序Top N占比' AS label,
    ROUND(MAX(CASE WHEN ym = '2011-10' THEN top_rev END), 2) AS oct_rev,
    ROUND(MAX(CASE WHEN ym = '2011-11' THEN top_rev END), 2) AS nov_rev,
    ROUND(MAX(CASE WHEN ym = '2011-11' THEN top_rev END) - MAX(CASE WHEN ym = '2011-10' THEN top_rev END), 2) AS mom_diff,
    ROUND(
      100.0 * (MAX(CASE WHEN ym = '2011-11' THEN top_rev END) - MAX(CASE WHEN ym = '2011-10' THEN top_rev END))
      / NULLIF(MAX(CASE WHEN ym = '2011-10' THEN top_rev END), 0),
      2
    ) AS mom_pct,
    ROUND(100.0 * MAX(CASE WHEN ym = '2011-10' THEN top_rev / merch_gross_total END), 2) AS oct_share_pct,
    ROUND(100.0 * MAX(CASE WHEN ym = '2011-11' THEN top_rev / merch_gross_total END), 2) AS nov_share_pct,
    ROUND(
      100.0 * MAX(CASE WHEN ym = '2011-11' THEN top_rev / merch_gross_total END)
      - 100.0 * MAX(CASE WHEN ym = '2011-10' THEN top_rev / merch_gross_total END),
      2
    ) AS growth_contrib_pct
  FROM (
    SELECT m.ym, 'CR10 (Top 10 SKU)' AS tier, SUM(CASE WHEN m.rn <= 10 THEN m.sku_gross_rev ELSE 0 END) AS top_rev, MAX(t.merch_gross_total) AS merch_gross_total
    FROM merch_gross_sku m JOIN merch_month_total t ON m.ym = t.ym GROUP BY m.ym
    UNION ALL
    SELECT m.ym, 'CR20 (Top 20 SKU)' AS tier, SUM(CASE WHEN m.rn <= 20 THEN m.sku_gross_rev ELSE 0 END) AS top_rev, MAX(t.merch_gross_total) AS merch_gross_total
    FROM merch_gross_sku m JOIN merch_month_total t ON m.ym = t.ym GROUP BY m.ym
    UNION ALL
    SELECT m.ym, 'CR50 (Top 50 SKU)' AS tier, SUM(CASE WHEN m.rn <= 50 THEN m.sku_gross_rev ELSE 0 END) AS top_rev, MAX(t.merch_gross_total) AS merch_gross_total
    FROM merch_gross_sku m JOIN merch_month_total t ON m.ym = t.ym GROUP BY m.ym
  ) c
  GROUP BY tier
  ORDER BY tier
),
top_merch_skus AS (
  SELECT
    '03_实体爆品增量_Top10' AS section,
    StockCode AS dim_key,
    MAX(theme_group) || ' | ' || MAX(description) AS label,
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
    ROUND(100.0 * SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END) / MAX(t.total_oct), 2) AS oct_share_pct,
    ROUND(100.0 * SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END) / MAX(t.total_nov), 2) AS nov_share_pct,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END)
      ) / NULLIF(MAX(t.total_nov) - MAX(t.total_oct), 0),
      2
    ) AS growth_contrib_pct
  FROM priced
  CROSS JOIN theme_totals t
  WHERE theme_group <> '非商品费用'
  GROUP BY StockCode
  ORDER BY mom_diff DESC
  LIMIT 10
)
SELECT * FROM theme_summary
UNION ALL
SELECT * FROM concentration
UNION ALL
SELECT * FROM top_merch_skus
