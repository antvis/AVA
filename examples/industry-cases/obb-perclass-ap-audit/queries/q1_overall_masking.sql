-- 主问题：整体 mAP 几乎不变时，逐类变化有多大？平均值是否掩盖了个别类别的退化？
-- 数据源：data/per_class_comparison.csv（DIOR-R 旋转框检测真实实验结果，7 组两两对照 × 20 类 = 140 行）
-- 口径说明：
--   1. 宏观口径 macro = 20 类 AP50 的算术平均，逐类口径 = 单类 dAP50 = AP50_b - AP50_a
--   2. 主结论只取 comparable='strict'（100 轮 vs 100 轮、同超参）的 5 组共 100 行；
--      exploratory（50 轮或跨轮数）只单列展示，不进主结论
--   3. masking_ratio = 逐类平均绝对摆动 / |宏观变化|，越大说明平均值遮蔽越严重
--   4. 数值保留 6 位小数，与导出 CSV 精度一致
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q1_overall_masking.sql

WITH g AS (
  SELECT
    experiment_a, experiment_b, comparable,
    AVG(ap50_a) AS macro_a,
    AVG(ap50_b) AS macro_b,
    AVG(ap50_b) - AVG(ap50_a) AS macro_delta,
    AVG(d_ap50) AS mean_class_delta,
    MIN(d_ap50) AS worst_class,
    MAX(d_ap50) AS best_class,
    STDDEV_SAMP(d_ap50) AS std_class,
    AVG(ABS(d_ap50)) AS mean_abs_class,
    SUM(CASE WHEN d_ap50 < 0 THEN 1 ELSE 0 END) AS n_down,
    SUM(CASE WHEN d_ap50 > 0 THEN 1 ELSE 0 END) AS n_up,
    COUNT(*) AS n_class
  FROM data
  GROUP BY 1, 2, 3
),
by_group AS (
  SELECT
    '01_分组_宏观vs逐类' AS section,
    experiment_a, experiment_b, comparable, n_class,
    ROUND(macro_a, 6) AS macro_ap50_a,
    ROUND(macro_b, 6) AS macro_ap50_b,
    ROUND(macro_delta, 6) AS macro_delta,
    ROUND(mean_class_delta, 6) AS mean_class_delta,
    ROUND(worst_class, 6) AS worst_class_delta,
    ROUND(best_class, 6) AS best_class_delta,
    ROUND(std_class, 6) AS std_class_delta,
    ROUND(mean_abs_class, 6) AS mean_abs_class_delta,
    n_down, n_up,
    ROUND(mean_abs_class / NULLIF(ABS(macro_delta), 0), 2) AS masking_ratio
  FROM g
),
overall AS (
  SELECT
    '02_严格口径_全局汇总' AS section,
    'ALL_STRICT' AS experiment_a,
    'ALL_STRICT' AS experiment_b,
    'strict' AS comparable,
    COUNT(*) AS n_class,
    ROUND(AVG(ap50_a), 6) AS macro_ap50_a,
    ROUND(AVG(ap50_b), 6) AS macro_ap50_b,
    ROUND(AVG(ap50_b) - AVG(ap50_a), 6) AS macro_delta,
    ROUND(AVG(d_ap50), 6) AS mean_class_delta,
    ROUND(MIN(d_ap50), 6) AS worst_class_delta,
    ROUND(MAX(d_ap50), 6) AS best_class_delta,
    ROUND(STDDEV_SAMP(d_ap50), 6) AS std_class_delta,
    ROUND(AVG(ABS(d_ap50)), 6) AS mean_abs_class_delta,
    SUM(CASE WHEN d_ap50 < 0 THEN 1 ELSE 0 END) AS n_down,
    SUM(CASE WHEN d_ap50 > 0 THEN 1 ELSE 0 END) AS n_up,
    ROUND(AVG(ABS(d_ap50)) / NULLIF(ABS(AVG(ap50_b) - AVG(ap50_a)), 0), 2) AS masking_ratio
  FROM data WHERE comparable = 'strict'
)
SELECT * FROM by_group
UNION ALL
SELECT * FROM overall
ORDER BY section, experiment_a, experiment_b;
