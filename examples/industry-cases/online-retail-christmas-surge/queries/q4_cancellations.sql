-- 追问③：负 Quantity 与 C 开头取消发票对净销售额的侵蚀有多大？毛额 vs 净额双口径下 MoM 结论是否稳健？
-- 口径说明：
--   1. 区分两类负数量记录：
--      - C 开头取消发票（InvoiceNo LIKE 'C%' AND UnitPrice > 0）：产生真实货币冲减
--      - 非 C 开头负数量记录（Quantity < 0 AND InvoiceNo NOT LIKE 'C%'）：全部为 UnitPrice = 0 的库存报损/核销，货币侵蚀为 £0.00
--   2. 取消侵蚀率 = ABS(取消金额) / 毛销售额 * 100%
--   3. 进一步将取消金额拆解为「实体商品退货/取消」与「非商品费用/手工调账」(AMAZONFEE / M / CRUK / D / BANK CHARGES / POST / S / C2)
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/online-retail-christmas-surge/queries/q4_cancellations.sql

WITH classified AS (
  SELECT
    SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) AS ym,
    InvoiceNo,
    StockCode,
    COALESCE(NULLIF(TRIM(CAST(Description AS VARCHAR)), ''), '(无品名)') AS description,
    CAST(Quantity AS BIGINT) AS qty,
    CAST(UnitPrice AS DECIMAL(18, 2)) AS unit_price,
    CAST(Quantity AS BIGINT) * CAST(UnitPrice AS DECIMAL(18, 2)) AS line_rev,
    CASE
      WHEN CAST(InvoiceNo AS VARCHAR) LIKE 'C%' AND UnitPrice > 0 THEN 'C开头取消发票(有单价)'
      WHEN Quantity < 0 AND NOT (CAST(InvoiceNo AS VARCHAR) LIKE 'C%') THEN '非C负数量行(单价为0库存核销)'
      WHEN Quantity > 0 AND UnitPrice = 0 THEN '正数量零元行(赠品/调账)'
      ELSE '正常正向销售行'
    END AS row_type,
    CASE
      WHEN StockCode IN ('DOT', 'POST', 'C2', 'M', 'D', 'AMAZONFEE', 'BANK CHARGES', 'CRUK', 'S')
        THEN '非商品费用/手工调账'
      ELSE '实体商品退货/取消'
    END AS cancel_nature
  FROM data
  WHERE SUBSTR(CAST(InvoiceDate AS VARCHAR), 1, 7) IN ('2011-10', '2011-11')
),
robustness AS (
  SELECT
    '01_毛净双口径稳健性' AS section,
    '毛销售额(不含C取消单)' AS item,
    COUNT(CASE WHEN ym = '2011-10' AND row_type = '正常正向销售行' THEN 1 END) AS oct_rows,
    COUNT(CASE WHEN ym = '2011-11' AND row_type = '正常正向销售行' THEN 1 END) AS nov_rows,
    ROUND(SUM(CASE WHEN ym = '2011-10' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END), 2) AS oct_amt,
    ROUND(SUM(CASE WHEN ym = '2011-11' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END), 2) AS nov_amt,
    ROUND(
      SUM(CASE WHEN ym = '2011-11' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN ym = '2011-10' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END), 0),
      2
    ) AS mom_pct,
    NULL AS oct_erosion_pct,
    NULL AS nov_erosion_pct
  FROM classified

  UNION ALL

  SELECT
    '01_毛净双口径稳健性',
    'C取消发票侵蚀额',
    COUNT(CASE WHEN ym = '2011-10' AND row_type = 'C开头取消发票(有单价)' THEN 1 END),
    COUNT(CASE WHEN ym = '2011-11' AND row_type = 'C开头取消发票(有单价)' THEN 1 END),
    ROUND(SUM(CASE WHEN ym = '2011-10' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END), 2),
    ROUND(SUM(CASE WHEN ym = '2011-11' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END), 2),
    ROUND(
      SUM(CASE WHEN ym = '2011-11' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END),
      2
    ),
    ROUND(
      100.0 * (
        ABS(SUM(CASE WHEN ym = '2011-11' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END))
        - ABS(SUM(CASE WHEN ym = '2011-10' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END))
      ) / NULLIF(ABS(SUM(CASE WHEN ym = '2011-10' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END)), 0),
      2
    ),
    ROUND(
      100.0 * ABS(SUM(CASE WHEN ym = '2011-10' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END))
      / NULLIF(SUM(CASE WHEN ym = '2011-10' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END), 0),
      2
    ),
    ROUND(
      100.0 * ABS(SUM(CASE WHEN ym = '2011-11' AND row_type = 'C开头取消发票(有单价)' THEN line_rev ELSE 0 END))
      / NULLIF(SUM(CASE WHEN ym = '2011-11' AND row_type = '正常正向销售行' THEN line_rev ELSE 0 END), 0),
      2
    )
  FROM classified

  UNION ALL

  SELECT
    '01_毛净双口径稳健性',
    '净销售额(毛额+取消)',
    COUNT(CASE WHEN ym = '2011-10' AND unit_price > 0 THEN 1 END),
    COUNT(CASE WHEN ym = '2011-11' AND unit_price > 0 THEN 1 END),
    ROUND(SUM(CASE WHEN ym = '2011-10' AND unit_price > 0 THEN line_rev ELSE 0 END), 2),
    ROUND(SUM(CASE WHEN ym = '2011-11' AND unit_price > 0 THEN line_rev ELSE 0 END), 2),
    ROUND(
      SUM(CASE WHEN ym = '2011-11' AND unit_price > 0 THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' AND unit_price > 0 THEN line_rev ELSE 0 END),
      2
    ),
    ROUND(
      100.0 * (
        SUM(CASE WHEN ym = '2011-11' AND unit_price > 0 THEN line_rev ELSE 0 END)
        - SUM(CASE WHEN ym = '2011-10' AND unit_price > 0 THEN line_rev ELSE 0 END)
      ) / NULLIF(SUM(CASE WHEN ym = '2011-10' AND unit_price > 0 THEN line_rev ELSE 0 END), 0),
      2
    ),
    NULL,
    NULL
  FROM classified

  UNION ALL

  SELECT
    '01_毛净双口径稳健性',
    '非C负数量行(单价0核销)',
    COUNT(CASE WHEN ym = '2011-10' AND row_type = '非C负数量行(单价为0库存核销)' THEN 1 END),
    COUNT(CASE WHEN ym = '2011-11' AND row_type = '非C负数量行(单价为0库存核销)' THEN 1 END),
    ROUND(SUM(CASE WHEN ym = '2011-10' AND row_type = '非C负数量行(单价为0库存核销)' THEN line_rev ELSE 0 END), 2),
    ROUND(SUM(CASE WHEN ym = '2011-11' AND row_type = '非C负数量行(单价为0库存核销)' THEN line_rev ELSE 0 END), 2),
    0.00,
    NULL,
    0.00,
    0.00
  FROM classified
),
cancel_nature_decomp AS (
  SELECT
    '02_取消侵蚀性质拆解' AS section,
    cancel_nature AS item,
    COUNT(CASE WHEN ym = '2011-10' THEN 1 END) AS oct_rows,
    COUNT(CASE WHEN ym = '2011-11' THEN 1 END) AS nov_rows,
    ROUND(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 2) AS oct_amt,
    ROUND(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END), 2) AS nov_amt,
    ROUND(
      SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END),
      2
    ) AS mom_diff,
    ROUND(
      100.0 * (
        ABS(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END))
        - ABS(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END))
      ) / NULLIF(ABS(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END)), 0),
      2
    ) AS mom_pct,
    ROUND(
      100.0 * ABS(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END))
      / NULLIF(SUM(ABS(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END))) OVER (), 0),
      2
    ) AS oct_erosion_pct,
    ROUND(
      100.0 * ABS(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END))
      / NULLIF(SUM(ABS(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END))) OVER (), 0),
      2
    ) AS nov_erosion_pct
  FROM classified
  WHERE row_type = 'C开头取消发票(有单价)'
  GROUP BY cancel_nature
),
top_cancel_items AS (
  SELECT
    '03_取消侵蚀Top8代码' AS section,
    StockCode || ' | ' || MAX(description) AS item,
    COUNT(CASE WHEN ym = '2011-10' THEN 1 END) AS oct_rows,
    COUNT(CASE WHEN ym = '2011-11' THEN 1 END) AS nov_rows,
    ROUND(SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END), 2) AS oct_amt,
    ROUND(SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END), 2) AS nov_amt,
    ROUND(
      SUM(CASE WHEN ym = '2011-11' THEN line_rev ELSE 0 END)
      - SUM(CASE WHEN ym = '2011-10' THEN line_rev ELSE 0 END),
      2
    ) AS mom_diff,
    NULL AS mom_pct,
    NULL AS oct_erosion_pct,
    NULL AS nov_erosion_pct
  FROM classified
  WHERE row_type = 'C开头取消发票(有单价)'
  GROUP BY StockCode
  ORDER BY (oct_amt + nov_amt) ASC
  LIMIT 8
)
SELECT * FROM robustness
UNION ALL
SELECT * FROM cancel_nature_decomp
UNION ALL
SELECT * FROM top_cancel_items
