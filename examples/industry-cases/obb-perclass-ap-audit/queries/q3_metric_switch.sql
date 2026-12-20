-- 追问②：把评价口径从 AP50 换成 AP50-95，"哪套模型更好"的结论会不会翻转？
-- 数据源：data/per_class_comparison.csv
-- 口径说明：
--   1. AP50（IoU=0.50 单阈值）与 AP50-95（IoU 0.50:0.95 多阈值平均）是两种常用口径
--   2. 翻转定义：同一行 d_ap50 与 d_ap5095 符号相反且均不为 0
--   3. 只取 comparable='strict'；含口径翻转明细与按组汇总
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q3_metric_switch.sql

WITH s AS (
  SELECT * FROM data WHERE comparable = 'strict'
),
flagged AS (
  SELECT *,
    CASE
      WHEN d_ap50 > 0 AND d_ap5095 < 0 THEN 'AP50升_AP5095降'
      WHEN d_ap50 < 0 AND d_ap5095 > 0 THEN 'AP50降_AP5095升'
      ELSE '同向' END AS flip_type
  FROM s
),
summary AS (
  SELECT
    '01_口径翻转汇总' AS section,
    flip_type AS item_label,
    COUNT(*) AS n_rows,
    ROUND(AVG(d_ap50), 6) AS avg_d_ap50,
    ROUND(AVG(d_ap5095), 6) AS avg_d_ap5095,
    ROUND(MIN(d_ap5095), 6) AS worst_d_ap5095,
    ROUND(MAX(d_ap5095), 6) AS best_d_ap5095
  FROM flagged GROUP BY flip_type
),
by_group AS (
  SELECT
    '02_分组口径对照' AS section,
    experiment_a || ' -> ' || experiment_b AS item_label,
    COUNT(*) AS n_rows,
    ROUND(AVG(d_ap50), 6) AS avg_d_ap50,
    ROUND(AVG(d_ap5095), 6) AS avg_d_ap5095,
    ROUND(MIN(d_ap5095), 6) AS worst_d_ap5095,
    ROUND(MAX(d_ap5095), 6) AS best_d_ap5095
  FROM flagged GROUP BY 1, 2
),
detail AS (
  SELECT
    '03_翻转明细' AS section,
    experiment_a || ' -> ' || experiment_b || ' / ' || class AS item_label,
    1 AS n_rows,
    ROUND(d_ap50, 6) AS avg_d_ap50,
    ROUND(d_ap5095, 6) AS avg_d_ap5095,
    d_ap5095 AS worst_d_ap5095,
    d_ap5095 AS best_d_ap5095
  FROM flagged WHERE flip_type <> '同向'
)
SELECT * FROM summary
UNION ALL SELECT * FROM by_group
UNION ALL SELECT * FROM detail
ORDER BY section, avg_d_ap5095, item_label;
