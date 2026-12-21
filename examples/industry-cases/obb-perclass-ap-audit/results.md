# DIOR-R 旋转框检测逐类精度核对：参考结果（Results）

本文件完整记录 `queries/q1_overall_masking.sql` 至 `queries/q5_reconciliation.sql` 在 `data/per_class_comparison.csv`（140 行，7 组对照 × 20 类）上经 **duckdb 2.0.1** 逐条真实运行得到的查询输出与核心解读。数值统一保留 6 位小数（与导出 CSV 精度一致），`masking_ratio` 保留 2 位。所有数值为 DIOR-R 验证集上的检测评测结果，不代表真实地物精度。

> **结论边界（必读）**：本文件的结论只针对这 7 组内部消融的本批样本，不单凭其中某一组断言对更广模型族的普适判断。每个配置仅单次训练，且各对照共享 baseline / 部分模型权重，不是独立重复实验；不能排除随机波动，也不能做独立样本显著性推断。若需外推结论，需要多种子、多数据集或独立模型复现。

---

## 1. 主问题：整体 mAP 几乎不变时，逐类变化有多大？

- **对应查询**：`queries/q1_overall_masking.sql`（返回 8 行）
- **口径说明**：宏观 `macro` = 20 类 AP50 的算术平均；`masking_ratio` = 逐类平均绝对摆动 / |宏观变化|。主结论只取 `comparable='strict'` 的 5 组（100 轮 vs 100 轮同超参）；`exploratory` 两组仅单列展示。

### 1.1 分组宏观变化与遮蔽比（`01_分组_宏观vs逐类`）

| experiment_a | experiment_b | comparable | macro_ap50_a | macro_ap50_b | macro_delta | mean_class_delta | n_down | n_up | mean_abs_class_delta | masking_ratio |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| dior_baseline_n | dior_full_n_100 | exploratory | 0.869795 | 0.869638 | -0.000157 | -0.000157 | 11 | 9 | 0.006381 | 40.65 |
| dior_baseline_n | dior_rmsa_n | exploratory | 0.869795 | 0.857746 | -0.012049 | -0.012049 | 18 | 2 | 0.01507 | 1.25 |
| **dior_baseline_n_100** | **dior_lskdsc_n_100** | **strict** | **0.872031** | **0.873052** | **+0.001021** | **+0.001021** | **11** | **9** | **0.008113** | **7.94** |
| dior_baseline_n_100 | dior_lskdscooa_n_100 | strict | 0.872031 | 0.872444 | +0.000413 | +0.000413 | 10 | 10 | 0.012954 | 31.37 |
| dior_baseline_n_100 | dior_slimlsimam_wiou_n_100 | strict | 0.872031 | 0.867991 | -0.00404 | -0.004039 | 13 | 7 | 0.010737 | 2.66 |
| dior_full_n_100 | dior_lskdscooa_n_100 | strict | 0.869638 | 0.872444 | +0.002806 | +0.002806 | 9 | 11 | 0.009076 | 3.23 |
| dior_lskdsc_n_100 | dior_lskdscooa_n_100 | strict | 0.873052 | 0.872444 | -0.000608 | -0.000608 | 8 | 12 | 0.008423 | 13.85 |

### 1.2 分组逐类摆动明细（同一结果集的其余列）

| experiment_a -> experiment_b | worst_class_delta | best_class_delta | std_class_delta | n_class |
| :--- | ---: | ---: | ---: | ---: |
| dior_baseline_n -> dior_full_n_100 | -0.011591 | 0.02825 | 0.009326 | 20 |
| dior_baseline_n -> dior_rmsa_n | -0.050008 | 0.026396 | 0.018781 | 20 |
| **dior_baseline_n_100 -> dior_lskdsc_n_100** | **-0.017052** | **0.02538** | **0.011652** | **20** |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 | -0.061919 | 0.068717 | 0.023581 | 20 |
| dior_baseline_n_100 -> dior_slimlsimam_wiou_n_100 | -0.054109 | 0.025982 | 0.017641 | 20 |
| dior_full_n_100 -> dior_lskdscooa_n_100 | -0.029876 | 0.045406 | 0.014431 | 20 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 | -0.045346 | 0.043456 | 0.016174 | 20 |

### 1.3 严格口径全局汇总（`02_严格口径_全局汇总`，100 行）

| macro_ap50_a | macro_ap50_b | macro_delta | mean_class_delta | worst | best | std | mean_abs | n_down | n_up | masking_ratio |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.871757 | 0.871675 | -8.2e-05 | -8.1e-05 | -0.061919 | 0.068717 | 0.016967 | 0.009861 | 51 | 49 | **120.91** |

> **解读**：宏观变化仅 `−0.000082`，逐类平均绝对摆动却是 `0.009861`（120.91 倍），近一半行在下降。只看官方 `mAP50` 从 `0.8720` 到 `0.8731`，完全看不出 11 个类在退化。

---

## 2. 追问①：类别退化排名与集中度

- **对应查询**：`queries/q2_degradation.sql`（返回 23 行 = 20 类排名 + 3 类分层）
- **口径说明**：只取 `strict` 的 100 行，每类在 5 组各出现一次，故 `n_pairs` 恒为 5；按 `avg_delta_ap50` 升序。

### 2.1 20 类退化排名（`01_类别退化排名`）

| rank_worst | class | avg_delta_ap50 | worst_delta_ap50 | best_delta_ap50 | avg_delta_ap5095 | n_down | n_up | n_down_5095 |
| ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | trainstation | -0.037476 | -0.061919 | -0.009432 | 0.005891 | **5** | 0 | 2 |
| 2 | airport | -0.023931 | -0.04107 | -0.007302 | 0.003368 | **5** | 0 | 2 |
| 3 | windmill | -0.006258 | -0.014015 | -0.000837 | -0.003087 | **5** | 0 | 4 |
| 4 | chimney | -0.00446 | -0.017239 | 0.005288 | -0.007091 | 3 | 2 | 5 |
| 5 | golffield | -0.003423 | -0.028102 | 0.017713 | 0.015871 | 3 | 2 | 0 |
| 6 | Expressway-toll-station | -0.001792 | -0.007807 | 0.004223 | 0.004527 | 3 | 2 | 2 |
| 7 | airplane | -0.001491 | -0.003148 | -0.000348 | -0.002031 | **5** | 0 | 3 |
| 8 | baseballfield | -0.001443 | -0.0049 | 0.004543 | -0.004307 | 4 | 1 | 3 |
| 9 | groundtrackfield | -0.000604 | -0.003617 | 0.001605 | -0.000246 | 2 | 3 | 1 |
| 10 | basketballcourt | -0.00036 | -0.003322 | 0.001805 | -0.000689 | 3 | 2 | 2 |
| 11 | vehicle | -3.6e-05 | -0.008903 | 0.008049 | -0.000338 | 2 | 3 | 2 |
| 12 | storagetank | 0.000377 | -0.000361 | 0.001276 | -0.001828 | 2 | 3 | 4 |
| 13 | tenniscourt | 0.000973 | -0.00635 | 0.007253 | -5.2e-05 | 3 | 2 | 3 |
| 14 | ship | 0.001501 | -0.000204 | 0.00723 | 0.000883 | 2 | 3 | 1 |
| 15 | stadium | 0.002985 | -0.002348 | 0.006789 | 0.004933 | 1 | 4 | 2 |
| 16 | harbor | 0.003639 | -0.003543 | 0.008699 | 0.007594 | 1 | 4 | 0 |
| 17 | Expressway-Service-area | 0.004089 | 0.001432 | 0.010211 | 0.005246 | **0** | 5 | 2 |
| 18 | bridge | 0.011689 | -0.004465 | 0.023329 | 0.000276 | 1 | 4 | 3 |
| 19 | overpass | 0.012628 | -0.003066 | 0.02538 | 0.008564 | 1 | 4 | 2 |
| 20 | dam | **0.041764** | 0.025261 | 0.068717 | -0.011026 | **0** | 5 | 4 |

### 2.2 退化集中度分层（`02_退化集中度`）

> 注意：本小节 `n_pairs` 列表示**该分层包含的类别数**（因 UNION ALL 沿用上一小节列名），非对照组数。

| item_label | n_pairs(类数) | avg_delta_ap50 | worst | best | sum(n_down) | sum(n_up) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| 高频退化类(>=4/5组) | 5 | -0.01412 | -0.061919 | 0.004543 | **24** | 1 |
| 中间类 | 9 | -0.000869 | -0.028102 | 0.017713 | 23 | 22 |
| 稳定或改善类(<=1/5组) | 6 | 0.012799 | -0.004465 | 0.068717 | 4 | 26 |

> **解读**：在本批样本中，退化集中在 5 个高频退化类（24/25 次下降），呈现出方向一致性；但这只是单次训练、对照共享模型的有限样本观察，不能据此判定已排除随机波动。`dam` 是 AP50 口径下的最大赢家（5/5 上升），但 `avg_delta_ap5095 = -0.011026` 提示其换口径后转弱。

---

## 3. 追问②：AP50 与 AP50-95 口径差异（宏观方向不变、逐类翻转 40/100 行）

- **对应查询**：`queries/q3_metric_switch.sql`（返回 48 行 = 3 行汇总 + 5 行分组 + 40 行明细）
- **口径说明**：翻转定义 = 同一行 `d_ap50` 与 `d_ap5095` 符号相反且均非 0；只取 `strict`。

### 3.1 逐类口径翻转汇总（`01_口径翻转汇总`）

| flip_type | n_rows | avg_d_ap50 | avg_d_ap5095 | worst_d_ap5095 | best_d_ap5095 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| AP50升_AP5095降 | **18** | 0.015372 | -0.006633 | -0.024572 | -0.000545 |
| 同向 | 60 | -0.000638 | 0.001151 | -0.018976 | 0.030903 |
| AP50降_AP5095升 | **22** | -0.011206 | 0.008303 | 5.8e-05 | 0.029489 |

> **宏观与逐类的区别**：40 次翻转全部发生在**逐类对照**中；5 组模型对的宏观方向（见 3.2 的 `avg_d_ap50` 与 `avg_d_ap5095`）均未翻转——正负号一致。因此，本批样本里口径切换改变的是逐类判断，不是模型对的宏观排序。

### 3.2 分组口径对照（`02_分组口径对照`）

| experiment_a -> experiment_b | n_rows | avg_d_ap50 | avg_d_ap5095 | worst_d_ap5095 | best_d_ap5095 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| dior_baseline_n_100 -> dior_slimlsimam_wiou_n_100 | 20 | -0.004039 | -0.005655 | -0.024572 | 0.030903 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 | 20 | -0.000608 | -0.001117 | -0.018141 | 0.024958 |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 | 20 | 0.000413 | 0.003042 | -0.015005 | 0.019257 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 | 20 | 0.001021 | 0.004159 | -0.011625 | 0.019394 |
| dior_full_n_100 -> dior_lskdscooa_n_100 | 20 | 0.002806 | 0.006186 | -0.008852 | 0.029489 |

### 3.3 40 行翻转明细（`03_翻转明细`）

> 该结果集的 `worst_d_ap5095` 与 `best_d_ap5095` 均等于该行的 `avg_d_ap5095`（单行明细），故下表只列三个有效列。

| item_label | d_ap50 | d_ap5095 |
| :--- | ---: | ---: |
| dior_baseline_n_100 -> dior_slimlsimam_wiou_n_100 / dam | 0.025982 | -0.024572 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / dam | 0.043456 | -0.015152 |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 / dam | 0.068717 | -0.015005 |
| dior_baseline_n_100 -> dior_slimlsimam_wiou_n_100 / Expressway-Service-area | 0.003137 | -0.014511 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / bridge | 0.006256 | -0.006968 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / stadium | 0.005892 | -0.006861 |
| dior_baseline_n_100 -> dior_slimlsimam_wiou_n_100 / ship | 0.00723 | -0.006021 |
| dior_baseline_n_100 -> dior_slimlsimam_wiou_n_100 / storagetank | 0.000823 | -0.005963 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / chimney | 0.005288 | -0.005757 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / basketballcourt | 0.001805 | -0.005444 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / tenniscourt | 0.005363 | -0.00299 |
| dior_baseline_n_100 -> dior_slimlsimam_wiou_n_100 / overpass | 0.007747 | -0.002966 |
| dior_full_n_100 -> dior_lskdscooa_n_100 / chimney | 0.002057 | -0.002228 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / Expressway-Service-area | 0.002116 | -0.001151 |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 / bridge | 0.01979 | -0.001151 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / storagetank | 0.000253 | -0.001129 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / overpass | 0.02538 | -0.000976 |
| dior_full_n_100 -> dior_lskdscooa_n_100 / dam | 0.045406 | -0.000545 |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 / airplane | -0.00162 | 5.8e-05 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / ship | -0.000204 | 0.00031 |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 / trainstation | -0.061919 | 0.000468 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / airplane | -0.001273 | 0.001053 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / tenniscourt | -0.00635 | 0.001829 |
| dior_baseline_n_100 -> dior_slimlsimam_wiou_n_100 / basketballcourt | -0.001845 | 0.003334 |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 / airport | -0.024354 | 0.004532 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / baseballfield | -0.003888 | 0.004888 |
| dior_full_n_100 -> dior_lskdscooa_n_100 / ship | -0.000106 | 0.00507 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / windmill | -0.010337 | 0.005097 |
| dior_full_n_100 -> dior_lskdscooa_n_100 / groundtrackfield | -0.002615 | 0.00544 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / basketballcourt | -0.000122 | 0.006481 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / golffield | -0.028102 | 0.006758 |
| dior_full_n_100 -> dior_lskdscooa_n_100 / airport | -0.029876 | 0.008256 |
| dior_full_n_100 -> dior_lskdscooa_n_100 / golffield | -0.010317 | 0.009937 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / airport | -0.017052 | 0.010831 |
| dior_full_n_100 -> dior_lskdscooa_n_100 / harbor | -0.003543 | 0.01232 |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 / Expressway-toll-station | -0.001692 | 0.013332 |
| dior_lskdsc_n_100 -> dior_lskdscooa_n_100 / overpass | -0.003066 | 0.015312 |
| dior_baseline_n_100 -> dior_lskdsc_n_100 / trainstation | -0.016573 | 0.018609 |
| dior_baseline_n_100 -> dior_lskdscooa_n_100 / golffield | -0.012255 | 0.019257 |
| dior_full_n_100 -> dior_lskdscooa_n_100 / trainstation | -0.009432 | 0.029489 |

> **解读**：在本批严格口径的 100 行逐类对照中，40 行符号相反。`dam` 在 4/5 组中 AP50 上升但 AP50-95 下降（+0.025982 ~ +0.068717 对 −0.000545 ~ −0.024572），是逐类口径翻转的典型样本；`trainstation` 反向，AP50 大跌但 AP50-95 微涨。需要注意：这 40 次翻转均发生在逐类对照；5 组模型对的宏观方向均未翻转（见 3.2）。以上是单次训练、对照共享模型的有限样本观察，结论仅限本批样本，不能据此排除随机波动。

---

## 4. 追问③：参数/算力成本收益

- **对应查询**：`queries/q4_cost_benefit.sql`（返回 4 行）
- **口径说明**：仅 3 个实验有 `tables/main_summary.md` 的参数量记录（fused modules @640x640），其余实验为 `NULL` 一律跳过，不用推断值填充。`cost_per_0_001_map` = ΔParams / (macro_delta / 0.001)。

| section | experiment_a | experiment_b | n_class | ΔParams(M) | ΔGFLOPs | macro_delta | mean_abs | worst | best | n_down | cost_per_0_001_map |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 01_成本收益对照 | dior_baseline_n_100 | dior_lskdsc_n_100 | 20 | 0.113 | 0.1 | 0.001021 | 0.008113 | -0.017052 | 0.02538 | 11 | 0.111 |
| 01_成本收益对照 | dior_baseline_n_100 | dior_lskdscooa_n_100 | 20 | 0.202 | 0.3 | 0.000413 | 0.012954 | -0.061919 | 0.068717 | 10 | 0.489 |
| 01_成本收益对照 | dior_lskdsc_n_100 | dior_lskdscooa_n_100 | 20 | 0.089 | 0.2 | -0.000608 | 0.008423 | -0.045346 | 0.043456 | 8 | -0.146 |
| 02_有参数记录实验汇总 | PARAM_RECORDED | | 3 | 0.135 | 0.2 | 0.000275 | 0.00983 | -0.061919 | 0.068717 | 29 | |

> **解读**：3 组参数量全部增加，没有"更轻"；宏观收益（+0.000275 平均）远小于逐类摆动（0.00983）。再加 OOA 的那组甚至宏观倒退，`cost` 为负。

---

## 5. 验收对账：6 项检查

- **对应查询**：`queries/q5_reconciliation.sql`（返回 6 行，全部 `PASS`）
- **口径说明**：差值恒等式容差 2e-6（6 位小数 + IEEE754 表示误差），宏观口径外部核对容差 1e-4（COCO 式 mAP 插值/舍入与逐类算术平均的口径差异），其余为绝对零误差。`03` 核对预期 7 组 / 100 strict / 40 exploratory / 140 行；`03b` 核对每组 20 行且 20 个不同类别、7 个预期组和 20 个预期类别集合都存在。

| check_name | n_rows | max_abs_err | tolerance | status |
| :--- | ---: | ---: | ---: | :--- |
| 01_差值恒等式_AP50 | 140 | 1e-06 | 2e-06 | **PASS** |
| 02_差值恒等式_AP5095 | 140 | 1e-06 | 2e-06 | **PASS** |
| 03_预期结构_7组_140行 | 140 | 0.0 | 0.0 | **PASS** |
| 03b_每组20个不同类别 | 7 | 0.0 | 0.0 | **PASS** |
| 04_宏观口径外部核对 | 3 | 4.775e-05 | 0.0001 | **PASS** |
| 05_成本字段完整性与一致性 | 7 | 0.0 | 0.0 | **PASS** |

> `05` 的 `n_rows=7` 表示逐一检查全部 7 个模型（3 个有成本记录模型 + 4 个允许整组留空的模型）。

**q5 负向测试（已实测）**：从 CSV 删除整组 20 行 `dior_baseline_n -> dior_full_n_100` 探索对照后，`03_预期结构_7组_140行` 与 `03b_每组20个不同类别` 均 **FAIL**（总行数变 120、组数变 6、缺 20 个类别）；把 strict 组中一行的 `class` 改成同组另一个类别（造成重复/缺失）后，`03b` **FAIL**（max_abs_err=1）；把 strict 组与 exploratory 组两条 `overpass` 的 `comparable` 互换后，`03` 与 `03b` 均 **FAIL**（max_abs_err=2，缺 2 条预期记录）；只清空主对照第 6 行 `overpass` 的 `gflops_b` 或 `params_m_b` 后，`05_成本字段完整性与一致性` **FAIL**（Q4 主对照类数由 20 变 19、宏观变化由 +0.001021 变为 −0.000261）；只清空 `lskdsc→lskdscooa` 组第 131 行 `tenniscourt` 的 `ap50_a`（或 `ap5095_a`）后，`01`（或 `02`）**FAIL**（Q4 仍显示 20 类，但单侧均值会被 AVG 忽略空值而改变，`ap50_a` 场景该组变为 +0.005114）。恢复正常 CSV 后六项全部 PASS。

### 5.1 人工独立核对路径（不依赖任何工具）

以 `dior_baseline_n_100 -> dior_lskdsc_n_100` 的 `airport` 行为例，原始数据 `ap50_a = 0.829119`、`ap50_b = 0.812067`：

1. **逐行手算**：`0.812067 - 0.829119 = -0.017052`，与 CSV 中 `d_ap50 = -0.017052` 一致；
2. **与原始汇总表对账**：`tables/main_per_class.md` 记该行为 `0.829 -> 0.812 / -0.017`，三位小数四舍五入一致；
3. **换方法重算**：用 `AVG(ap50_a)` 得宏观 `0.872031`，与 `tables/main_summary.md` 官方 `mAP50 = 0.8720` 差 `3.1e-05`，在 `1e-4` 允许误差内（口径差异，非错误）。

三条路径互不依赖，分别验证"数值算对、聚合对得上、口径说得清"。
