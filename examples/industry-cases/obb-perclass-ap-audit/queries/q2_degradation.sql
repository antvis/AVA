-- 追问①：哪些类掉得最多？跨 5 组严格对照，退化是否总集中在同几类？
-- 数据源：data/per_class_comparison.csv
-- 口径说明：
--   1. 只取 comparable='strict' 的 100 行；每个类在 5 组中各出现一次，共 20 类 × 5 组
--   2. n_pairs 恒为 5，用于验证覆盖完整性
--   3. 按 avg_delta_ap50 升序，越靠前表示跨组平均退化越严重
--   4. 结果用 section 分段（UNION ALL）：'01_类别退化排名' 的 n_pairs = 该类跨组数（恒 5）；
--      '02_退化集中度' 的 n_pairs = 该分层内的类别数，rank_worst 统一置 0（不参与排名）
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q2_degradation.sql

WITH s AS (
  SELECT * FROM data WHERE comparable = 'strict'
),
by_class AS (
  SELECT
    class,
    COUNT(*) AS n_pairs,
    AVG(d_ap50) AS avg_delta_ap50,
    MIN(d_ap50) AS worst_delta_ap50,
    MAX(d_ap50) AS best_delta_ap50,
    AVG(d_ap5095) AS avg_delta_ap5095,
    SUM(CASE WHEN d_ap50 < 0 THEN 1 ELSE 0 END) AS n_down,
    SUM(CASE WHEN d_ap50 > 0 THEN 1 ELSE 0 END) AS n_up,
    SUM(CASE WHEN d_ap5095 < 0 THEN 1 ELSE 0 END) AS n_down_5095
  FROM s GROUP BY class
)
SELECT
  '01_类别退化排名' AS section,
  class AS item_label,
  n_pairs,
  ROUND(avg_delta_ap50, 6) AS avg_delta_ap50,
  ROUND(worst_delta_ap50, 6) AS worst_delta_ap50,
  ROUND(best_delta_ap50, 6) AS best_delta_ap50,
  ROUND(avg_delta_ap5095, 6) AS avg_delta_ap5095,
  n_down, n_up, n_down_5095,
  ROW_NUMBER() OVER (ORDER BY avg_delta_ap50 ASC) AS rank_worst
FROM by_class
UNION ALL
SELECT
  '02_退化集中度' AS section,
  CASE WHEN n_down >= 4 THEN '高频退化类(>=4/5组)'
       WHEN n_down <= 1 THEN '稳定或改善类(<=1/5组)'
       ELSE '中间类' END AS item_label,
  COUNT(*) AS n_pairs,
  ROUND(AVG(avg_delta_ap50), 6) AS avg_delta_ap50,
  ROUND(MIN(worst_delta_ap50), 6) AS worst_delta_ap50,
  ROUND(MAX(best_delta_ap50), 6) AS best_delta_ap50,
  ROUND(AVG(avg_delta_ap5095), 6) AS avg_delta_ap5095,
  SUM(n_down) AS n_down,
  SUM(n_up) AS n_up,
  SUM(n_down_5095) AS n_down_5095,
  0 AS rank_worst
FROM by_class
GROUP BY 1, 2
ORDER BY section, rank_worst, item_label;
