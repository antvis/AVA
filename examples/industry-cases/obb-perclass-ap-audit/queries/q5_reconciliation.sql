-- 对账校验（验收门槛）：逐类差值恒等式、预期结构、类别完整性、外部参考值核对、元数据一致性
-- 验证项（6 项）：
--   1. dAP50   == AP50_b   - AP50_a   （允许误差 2e-6：CSV 保留 6 位小数 + IEEE754 浮点表示误差）
--   2. dAP5095 == AP5095_b - AP5095_a （允许误差 2e-6，同上）
--   3. 03_预期结构：预期 7 组（5 strict + 2 exploratory）、140 行（100 strict + 40 exploratory）；
--      缺组、多组、轮数分层计数不符都会 FAIL
--   4. 03b_类别完整性：每组 20 行且 20 个不同类别；7 个预期组、20 个预期类别都必须存在，
--      类别重复/缺失/多了不认识的类别都会 FAIL
--   5. 04_宏观口径外部核对：逐类 AP50 算术平均 vs tables/main_summary.md 的官方 mAP50（允许误差 1e-4，
--      差异来自 COCO 式 mAP 的插值/舍入与逐类算术平均的口径差别，不是错误）
--   6. 05_参数量元数据一致性：同一实验在所有行中的 params_m / gflops 取值唯一
-- 用法：ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q5_reconciliation.sql

WITH expected_groups AS (
  SELECT * FROM (VALUES
    ('dior_baseline_n',   'dior_full_n_100',        'exploratory'),
    ('dior_baseline_n',   'dior_rmsa_n',            'exploratory'),
    ('dior_baseline_n_100', 'dior_lskdsc_n_100',    'strict'),
    ('dior_baseline_n_100', 'dior_lskdscooa_n_100', 'strict'),
    ('dior_baseline_n_100', 'dior_slimlsimam_wiou_n_100', 'strict'),
    ('dior_full_n_100',   'dior_lskdscooa_n_100',   'strict'),
    ('dior_lskdsc_n_100', 'dior_lskdscooa_n_100',   'strict')
  ) AS t(experiment_a, experiment_b, comparable)
),
expected_classes AS (
  SELECT * FROM (VALUES
    ('Expressway-Service-area'), ('Expressway-toll-station'), ('airplane'),
    ('airport'), ('baseballfield'), ('basketballcourt'), ('bridge'), ('chimney'),
    ('dam'), ('golffield'), ('groundtrackfield'), ('harbor'), ('overpass'),
    ('ship'), ('stadium'), ('storagetank'), ('tenniscourt'), ('trainstation'),
    ('vehicle'), ('windmill')
  ) AS t(class)
),
c1 AS (
  SELECT '01_差值恒等式_AP50' AS check_name, COUNT(*) AS n_rows,
         MAX(ABS(d_ap50 - (ap50_b - ap50_a))) AS max_abs_err, 0.000002 AS tolerance
  FROM data
),
c2 AS (
  SELECT '02_差值恒等式_AP5095' AS check_name, COUNT(*) AS n_rows,
         MAX(ABS(d_ap5095 - (ap5095_b - ap5095_a))) AS max_abs_err, 0.000002 AS tolerance
  FROM data
),
c3 AS (
  SELECT '03_预期结构_7组_140行' AS check_name, COUNT(*) AS n_rows,
         CAST(GREATEST(
           ABS(COUNT(*) - 140),
           ABS(SUM(CASE WHEN comparable = 'strict' THEN 1 ELSE 0 END) - 100),
           ABS(SUM(CASE WHEN comparable = 'exploratory' THEN 1 ELSE 0 END) - 40),
           ABS(COUNT(DISTINCT experiment_a || '~' || experiment_b) - (SELECT COUNT(*) FROM expected_groups)),
           (SELECT COUNT(*) FROM expected_groups eg
            WHERE NOT EXISTS (
              SELECT 1 FROM data d
              WHERE d.experiment_a = eg.experiment_a
                AND d.experiment_b = eg.experiment_b
                AND d.comparable = eg.comparable
            )),
           (SELECT COUNT(*) FROM data d
            JOIN expected_groups eg
              ON d.experiment_a = eg.experiment_a
             AND d.experiment_b = eg.experiment_b
            WHERE d.comparable <> eg.comparable)
         ) AS DOUBLE) AS max_abs_err,
         0::DOUBLE AS tolerance
  FROM data
),
c3b AS (
  SELECT '03b_每组20个不同类别' AS check_name, COUNT(*) AS n_rows,
         CAST(GREATEST(
           COALESCE(MAX(ABS(n_rows - 20)), 0),
           COALESCE(MAX(ABS(n_classes - 20)), 0),
           (SELECT COUNT(*) FROM expected_groups eg
            WHERE NOT EXISTS (
              SELECT 1 FROM data d
              WHERE d.experiment_a = eg.experiment_a
                AND d.experiment_b = eg.experiment_b
                AND d.comparable = eg.comparable
            )),
           (SELECT COUNT(*) FROM (
              SELECT eg.experiment_a, eg.experiment_b, ec.class
              FROM expected_groups eg CROSS JOIN expected_classes ec
              WHERE NOT EXISTS (
                SELECT 1 FROM data d
                WHERE d.experiment_a = eg.experiment_a
                  AND d.experiment_b = eg.experiment_b
                  AND d.comparable = eg.comparable
                  AND d.class = ec.class
              )
            ) miss),
           (SELECT COUNT(*) FROM (
              SELECT DISTINCT class FROM data
              WHERE class NOT IN (SELECT class FROM expected_classes)
            ) u)
         ) AS DOUBLE) AS max_abs_err,
         0::DOUBLE AS tolerance
  FROM (
    SELECT experiment_a, experiment_b,
           COUNT(*) AS n_rows, COUNT(DISTINCT class) AS n_classes
    FROM data GROUP BY 1, 2
  ) t
),
c4 AS (
  SELECT '04_宏观口径外部核对' AS check_name, COUNT(*) AS n_rows,
         MAX(ABS(macro - ref)) AS max_abs_err, 0.0001 AS tolerance
  FROM (
    SELECT 'dior_baseline_n_100' AS exp, AVG(ap50_a) AS macro, 0.8720 AS ref FROM data WHERE experiment_a = 'dior_baseline_n_100'
    UNION ALL
    SELECT 'dior_lskdsc_n_100', AVG(ap50_b), 0.8731 FROM data WHERE experiment_b = 'dior_lskdsc_n_100'
    UNION ALL
    SELECT 'dior_lskdscooa_n_100', AVG(ap50_b), 0.8724 FROM data WHERE experiment_b = 'dior_lskdscooa_n_100'
  ) t
),
c5 AS (
  SELECT '05_参数量元数据一致性' AS check_name, COUNT(*) AS n_rows,
         (COUNT(*) - SUM(CASE WHEN n_param = 1 AND n_gflops = 1 THEN 1 ELSE 0 END))::DOUBLE AS max_abs_err,
         0::DOUBLE AS tolerance
  FROM (
    SELECT experiment,
           COUNT(DISTINCT params_m) AS n_param,
           COUNT(DISTINCT gflops) AS n_gflops
    FROM (
      SELECT experiment_a AS experiment, params_m_a AS params_m, gflops_a AS gflops FROM data WHERE params_m_a IS NOT NULL
      UNION ALL
      SELECT experiment_b, params_m_b, gflops_b FROM data WHERE params_m_b IS NOT NULL
    ) u GROUP BY experiment
  ) t
),
all_checks AS (
  SELECT * FROM c1 UNION ALL SELECT * FROM c2 UNION ALL SELECT * FROM c3
  UNION ALL SELECT * FROM c3b UNION ALL SELECT * FROM c4 UNION ALL SELECT * FROM c5
)
SELECT check_name, n_rows, ROUND(max_abs_err, 9) AS max_abs_err, tolerance,
       CASE WHEN max_abs_err <= tolerance THEN 'PASS' ELSE 'FAIL' END AS status
FROM all_checks
ORDER BY check_name;
