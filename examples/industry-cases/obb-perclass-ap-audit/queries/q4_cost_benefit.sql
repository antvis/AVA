-- 追问③：参数量与算力代价换来的收益落在哪些类？"更轻且更准"是否成立？
-- 数据源：data/per_class_comparison.csv
-- 口径说明：
--   1. 参数量/GFLOPs 仅 3 个实验有公开记录（tables/main_summary.md，fused modules @640x640）；
--      其余实验在 CSV 中为 NULL，本查询一律跳过，绝不用推断值填充
--   2. 只取 comparable='strict' 且两侧参数量均非空的分组
--   3. cost_per_0.001_map = 每获得 0.001 宏观 mAP50 所需增加的参数量(M)，负值表示宏观收益为负
--   4. 组内参数量/算力为恒定元数据，用 MAX 取值；其唯一性由 q5 第 5 项对账保证
--   5. 结果用 section 分段（UNION ALL）：'01_成本收益对照' 的 n_class = 该组类别数（恒 20）；
--      '02_有参数记录实验汇总' 的 n_class = 有参数记录的分组数（3），experiment_b 留空作占位
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q4_cost_benefit.sql

WITH s AS (
  SELECT * FROM data
  WHERE comparable = 'strict'
    AND params_m_a IS NOT NULL AND params_m_b IS NOT NULL
    AND gflops_a IS NOT NULL AND gflops_b IS NOT NULL
),
g AS (
  SELECT
    experiment_a, experiment_b,
    MAX(params_m_b - params_m_a) AS delta_params_m,
    MAX(gflops_b - gflops_a) AS delta_gflops,
    AVG(ap50_b) - AVG(ap50_a) AS macro_delta,
    AVG(ABS(d_ap50)) AS mean_abs_class,
    MIN(d_ap50) AS worst_class,
    MAX(d_ap50) AS best_class,
    SUM(CASE WHEN d_ap50 < 0 THEN 1 ELSE 0 END) AS n_down,
    COUNT(*) AS n_class
  FROM s GROUP BY 1, 2
)
SELECT
  '01_成本收益对照' AS section,
  experiment_a, experiment_b, n_class,
  ROUND(delta_params_m, 3) AS delta_params_m,
  ROUND(delta_gflops, 3) AS delta_gflops,
  ROUND(macro_delta, 6) AS macro_delta,
  ROUND(mean_abs_class, 6) AS mean_abs_class_delta,
  ROUND(worst_class, 6) AS worst_class_delta,
  ROUND(best_class, 6) AS best_class_delta,
  n_down,
  ROUND(delta_params_m / NULLIF(macro_delta / 0.001, 0), 3) AS cost_per_0_001_map
FROM g
UNION ALL
SELECT
  '02_有参数记录实验汇总' AS section,
  'PARAM_RECORDED' AS experiment_a,
  '' AS experiment_b,
  COUNT(DISTINCT experiment_a || '|' || experiment_b) AS n_class,
  ROUND(AVG(delta_params_m), 3) AS delta_params_m,
  ROUND(AVG(delta_gflops), 3) AS delta_gflops,
  ROUND(AVG(macro_delta), 6) AS macro_delta,
  ROUND(AVG(mean_abs_class), 6) AS mean_abs_class_delta,
  ROUND(MIN(worst_class), 6) AS worst_class_delta,
  ROUND(MAX(best_class), 6) AS best_class_delta,
  SUM(n_down) AS n_down,
  NULL AS cost_per_0_001_map
FROM g
ORDER BY section, experiment_a, experiment_b;
