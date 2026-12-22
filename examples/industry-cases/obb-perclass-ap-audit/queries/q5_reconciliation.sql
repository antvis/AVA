-- 对账校验（验收门槛）：逐类差值恒等式、预期结构、类别完整性、外部参考值核对、成本字段完整性与一致性
-- 验证项（6 项）：
--   1. dAP50   == AP50_b   - AP50_a   （A/B/差值三列均须 COUNT(字段)=COUNT(*)，缺值 FAIL；允许误差 2e-6：
--      CSV 保留 6 位小数 + IEEE754 浮点表示误差）
--   2. dAP5095 == AP5095_b - AP5095_a （A/B/差值三列均须完整；允许误差 2e-6，同上）
--   3. 03_预期结构：预期 7 组（5 strict + 2 exploratory）、140 行（100 strict + 40 exploratory）；
--      缺组、多组、轮数分层计数不符都会 FAIL
--   4. 03b_类别完整性：每组 20 行且 20 个不同类别；7 个预期组、20 个预期类别都必须存在，
--      类别重复/缺失/多了不认识的类别都会 FAIL
--   5. 04_宏观口径外部核对：逐类 AP50 算术平均 vs tables/main_summary.md 的官方 mAP50（允许误差 1e-4，
--      差异来自 COCO 式 mAP 的插值/舍入与逐类算术平均的口径差别，不是错误）
--   6. 05_成本字段完整性与一致性：合并 A/B 两侧时保留 NULL；有成本记录的 3 个模型
--      （dior_baseline_n_100 / dior_lskdsc_n_100 / dior_lskdscooa_n_100）要求 params_m、gflops
--      两项均满足 COUNT(字段)=COUNT(*) 且 COUNT(DISTINCT 字段)=1；其余模型允许两项整组留空，
--      但不允许只填一半或缺单行；任何模型的成本字段缺失/不一致/部分为空都会 FAIL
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
expected_cost_models AS (
  SELECT * FROM (VALUES
    ('dior_baseline_n_100'), ('dior_lskdsc_n_100'), ('dior_lskdscooa_n_100')
  ) AS t(experiment)
),
c1 AS (
  SELECT '01_差值恒等式_AP50' AS check_name, COUNT(*) AS n_rows,
         CAST(GREATEST(
           COALESCE(MAX(ABS(d_ap50 - (ap50_b - ap50_a))), 0),
           COUNT(*) - COUNT(ap50_a),
           COUNT(*) - COUNT(ap50_b),
           COUNT(*) - COUNT(d_ap50)
         ) AS DOUBLE) AS max_abs_err,
         0.000002 AS tolerance
  FROM data
),
c2 AS (
  SELECT '02_差值恒等式_AP5095' AS check_name, COUNT(*) AS n_rows,
         CAST(GREATEST(
           COALESCE(MAX(ABS(d_ap5095 - (ap5095_b - ap5095_a))), 0),
           COUNT(*) - COUNT(ap5095_a),
           COUNT(*) - COUNT(ap5095_b),
           COUNT(*) - COUNT(d_ap5095)
         ) AS DOUBLE) AS max_abs_err,
         0.000002 AS tolerance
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
  SELECT '05_成本字段完整性与一致性' AS check_name, COUNT(*) AS n_rows,
         SUM(CASE
               WHEN e.experiment IS NOT NULL THEN
                 CASE WHEN p.n_rows > 0
                           AND p.n_params = p.n_rows
                           AND p.n_gflops = p.n_rows
                           AND p.d_params = 1
                           AND p.d_gflops = 1
                      THEN 0 ELSE 1 END
               ELSE
                 CASE WHEN (p.n_rows > 0
                            AND p.n_params = p.n_rows
                            AND p.n_gflops = p.n_rows
                            AND p.d_params = 1
                            AND p.d_gflops = 1)
                           OR (p.n_rows > 0 AND p.n_params = 0 AND p.n_gflops = 0)
                      THEN 0 ELSE 1 END
             END)::DOUBLE AS max_abs_err,
         0::DOUBLE AS tolerance
  FROM (
    SELECT m.experiment,
           COALESCE(p.n_rows, 0) AS n_rows,
           COALESCE(p.n_params, 0) AS n_params,
           COALESCE(p.n_gflops, 0) AS n_gflops,
           COALESCE(p.d_params, 0) AS d_params,
           COALESCE(p.d_gflops, 0) AS d_gflops
    FROM (
      SELECT experiment FROM expected_cost_models
      UNION
      SELECT experiment_a AS experiment FROM data
      UNION
      SELECT experiment_b FROM data
    ) m
    LEFT JOIN (
      SELECT experiment,
             COUNT(*) AS n_rows,
             COUNT(params_m) AS n_params,
             COUNT(gflops) AS n_gflops,
             COUNT(DISTINCT params_m) AS d_params,
             COUNT(DISTINCT gflops) AS d_gflops
      FROM (
        SELECT experiment_a AS experiment, params_m_a AS params_m, gflops_a AS gflops FROM data
        UNION ALL
        SELECT experiment_b, params_m_b, gflops_b FROM data
      ) sides
      GROUP BY experiment
    ) p ON m.experiment = p.experiment
  ) p
  LEFT JOIN expected_cost_models e ON p.experiment = e.experiment
),
all_checks AS (
  SELECT * FROM c1 UNION ALL SELECT * FROM c2 UNION ALL SELECT * FROM c3
  UNION ALL SELECT * FROM c3b UNION ALL SELECT * FROM c4 UNION ALL SELECT * FROM c5
)
SELECT check_name, n_rows, ROUND(max_abs_err, 9) AS max_abs_err, tolerance,
       CASE WHEN max_abs_err <= tolerance THEN 'PASS' ELSE 'FAIL' END AS status
FROM all_checks
ORDER BY check_name;
