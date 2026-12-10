# data_insights.py — 洞察提取（统一入口，第三步 3b 必跑）

实现：`<Base directory>/templates/algorithms/data_insights.py`，内部调度 data_analyze / data_timeseries / data_business / data_eval / data_ledger，输出统一 schema。**core 自动档（21 subtype，一次调用全出）必须执行**，它是报告的主骨架；场景档 / 预测档只跑第二步规划选中的模块。core 中仅 temporal_outlier 依赖 numpy（缺失时该 subtype 自动跳过并记入 `warnings`），其余纯标准库；business 的 RFM 需 numpy。

## 洞察 schema 与 subtype 全表

每条含 type / subtype / score / scope / summary / evidence / viz_hint / evidence_strength / strength_reasons。统一 `score = significance × (0.5 + 0.5 × impact)`，evidence 里保留两者明细，跨 subtype 可比；CLI 输出已按 score 降序。subtype → 首选构件见 `templates/report_components.md`「洞察目录 → 构件映射」。

| 大类         | subtype                                                                          | 模块     |
| ------------ | -------------------------------------------------------------------------------- | -------- |
| **point**    | dominance / top2 / outlier / temporal_outlier                                    | core     |
| **shape**    | trend / skewness / kurtosis / evenness / bimodality / calendar_pattern           | core     |
| **compound** | correlation / temporal_correlation / spearman_gap / group_diff / cross_cell      | core     |
| **change**   | changepoint / period_compare / streak / rank_shift / distribution_shift / pareto | core     |
| **scene**    | contribution / mix_effect / root_cause / simpson / rfm_segment / funnel / cohort_retention | business |
| **scene**    | drawdown / volatility_regime / risk_ratio                                        | finance  |
| **scene**    | survival / stratified_benchmark                                                  | hr       |
| **scene**    | model_gap / version_regression / dimension_weakness / hard_case / rater_disagreement / unstable_case / cost_quality / rare_class | eval |
| **scene**    | recurring_charge / duplicate_charge / cashflow_health / spending_anomaly / category_structure | ledger |
| **scene**    | benford_deviation / split_order / price_dispersion / duplicate_payment / overdue_payables / period_end_spike | procurement |
| **scene**    | panel_ranking / panel_crossing / panel_growth / panel_peak / panel_shock          | panel    |
| **forecast** | forecast / lead_lag                                                              | forecast |

## CLI

```bash
# 自动档（默认 core）：推断 numeric/categorical/date 列，21 个 subtype 一次全出
# --top 默认 20（0=不限）；每个 subtype 默认最多保留 3 条（--max-per-subtype 调整）
python3 <Base directory>/templates/algorithms/data_insights.py /path/to/file.csv --top 10 --out ./analysis/insights.json

# 显式指定关键列加速（与第二步规划一致）
python3 <Base directory>/templates/algorithms/data_insights.py /path/to/file.csv \
  --value-col revenue --group-col region --date-col date --top 10

# 按规划附加场景档 / 预测档（各模块必给的列参数见下面「各模块必给的列参数」）
python3 <Base directory>/templates/algorithms/data_insights.py orders.csv \
  --modules core,business --value-col amount --date-col date --id-col user_id
python3 <Base directory>/templates/algorithms/data_insights.py stock.csv \
  --modules core,finance --value-col close --date-col date --period D
python3 <Base directory>/templates/algorithms/data_insights.py roster.csv \
  --modules core,hr --group-col department --level-col level \
  --start-col start_date --end-col end_date   # 对标指标列自动推断，可 --value-col 显式指定
python3 <Base directory>/templates/algorithms/data_insights.py sales.csv \
  --modules core,forecast --date-col date --value-col amount --horizon 6
python3 <Base directory>/templates/algorithms/data_insights.py pop.detail.csv \
  --modules core,panel --group-col "Country Name" --date-col Year --value-col Value   # 面板：明细文件；年份列自动按年聚合
python3 <Base directory>/templates/algorithms/data_insights.py critic.json \
  --modules core,eval --model-col engine --case-col task --value-col overall \
  --pass-col gatingPass --cost-col tokensOut   # 宽表务必 --value-col 指定总分列
python3 <Base directory>/templates/algorithms/data_insights.py labels.jsonl \
  --modules eval   # 打标表（label+confidence+note）：稀有类/置信度分层自动触发
python3 <Base directory>/templates/algorithms/data_insights.py runs.csv \
  --modules eval --model-col version --case-col task --pass-col passed \
  --baseline v1 --target v2   # 版本回归必须显式给 baseline/target
python3 <Base directory>/templates/algorithms/data_insights.py 账单.csv \
  --modules core,ledger --value-col 金额 --date-col 交易时间 --merchant-col 交易对方 \
  --direction-col 收/支 --category-col 交易分类   # 个人账单：方向列必给，否则全部按支出、结余率不可用
python3 <Base directory>/templates/algorithms/data_insights.py po.csv \
  --modules core,procurement --value-col amount --date-col invoice_date --entity-col supplier \
  --threshold 50000 --item-col item --price-col unit_price --qty-col qty \
  --paid-date-col paid_date --due-col due_date   # 采购：拆单需 --threshold，价格需 item/price，账期需 paid/due

# 截面宽表（实体 × 类别计数，无时间列）：melt 后的长表自动识别为截面，见下文「截面宽表」
python3 <Base directory>/templates/algorithms/data_insights.py ./analysis/long.csv \
  --value-col 数量 --group-col 类别 --wide-file ./crime.csv --top 10 --out ./analysis/insights.json

# 多时序对比（temporal_correlation / lead_lag）
python3 <Base directory>/templates/algorithms/data_insights.py /path/to/stocks.csv \
  --date-col date --value-col-multi apple --value-col-multi google

# 过滤子类型与最小分数
python3 <Base directory>/templates/algorithms/data_insights.py file.csv \
  --subtypes trend,dominance,outlier --min-score 0.5
```

## 各模块必给的列参数（modules: core business panel finance hr eval ledger procurement forecast；漏给会整段跳过、或在噪声列上产出洞察）

| 模块 | 对应场景 | 必给 / 建议参数 |
| --- | --- | --- |
| `core` | 所有 | `--value-col --group-col --date-col` 显式给（与第二步一致），避免自动推断跑偏；**宽表（几十个数值列）务必 `--value-col` 指定主指标**，否则在所有数值列上产出大量相关性噪声稀释主线 |
| `business` | `transaction`，或任何分组 + 时间 | `--value-col --group-col --date-col`；**RFM / cohort 只在有可信用户 ID 时才跑**：显式 `--id-col`，或列名含 user / customer / member / 用户 / 客户 / 会员（订单号、合同号、机构名不算），且 ≥5 个、≥5% 的 ID 在两个以上的期出现；不满足时跳过并在顶层 `notes` 写明原因。漏斗需 `--stage-col`；`--sample` 自动忽略（保护留存分母与漏斗配对） |
| `panel` | `panel` | `--group-col`（实体列）`--date-col --value-col`，**在 split 后的明细文件上跑**；年份列自动按年聚合。输出 `charts`（`top_series` / `crossing_series` / `rank_series`）是面板图表的现成数据；core 的分布 / 离群 / 集中度类洞察只在最新一期截面上算；单个实体的走势另用 `data_timeseries.py --where` |
| `finance` | `ohlc`、`price_series` | `--value-col close --date-col [--bench-col benchmark] [--period D]`；`price_series` 宽表（多列标的价格）先跑 `data_price.py`，再对主标的 `--value-col <标的> --bench-col <基准列>`；**不要在价格宽表上跑 `core`**（会产出大量"量级不同 / 价格水平相关"的噪声洞察），要跑 core 就在 `<stem>.returns.csv` 上跑 |
| `hr` | `hr_roster` | `--group-col department --level-col level --start-col start_date --end-col end_date`；对标指标列自动推断，可 `--value-col` 显式指定 |
| `eval` | `eval` | `--model-col --case-col`；**宽评测表（多维度分 + 过程指标列）务必 `--value-col` 指定总分列**；`--pass-col`、`--cost-col`、`--dim-score-col`（宽表维度分，可重复）、`--rater-col --label-col --confidence-col`（一致性 / 稀有类 / 置信度分层）；**版本回归必给 `--baseline --target`** |
| `ledger` | `personal_ledger` | **`--merchant-col`（交易对方）与 `--direction-col`（收/支）必给**，否则全部按支出、结余率不可用；有"交易分类"列再给 `--category-col`；`--pay-method-col --status-col` 可选；用户问"分期利率 / 年化收益"另外单独调 `data_ledger.py --apr / --xirr` |
| `procurement` | `procurement` | `--entity-col` 给供应商列；**问拆单必给 `--threshold`（审批阈值）**，问价格给 `--item-col --price-col [--qty-col]`，问账期给 `--invoice-date-col --paid-date-col [--due-col]`，`--ref-col` 票号列 |
| `forecast` | 用户问预测 / 未来，或时序 ≥ 24 期且预测有意义 | `--date-col --value-col [--horizon 6]` |

## 输出字段与行为

eval 模块列参数：`--model-col --case-col --pass-col --cost-col --baseline --target`、
`--dim-score-col`（宽表维度分，可重复）、`--rater-col --label-col --confidence-col`
（一致性/稀有类/置信度分层）。**宽表务必用 `--value-col` 指定总分列**——
否则 core 会在大量维度分/过程指标列上产出相关性噪声，且 eval 的得分列推断可能选错。
model_gap/version_regression/unstable_case 需要 model+case+（score 或 pass）齐备才触发。

- 列角色未显式给定时按列名词典 + 形态自动推断，推断失败的检测自动跳过（不报错）。
- **显式给定的列名写错** → 输出 `{"error", "available_columns"}` 并非零退出，纠正后重跑。
- **顶层 `notes`**（必读，写进"数据说明"）：派生重复列、截面模式、RFM / cohort 跳过原因。
- **派生重复列**（`derived_duplicates`）：数值列两两配对行上 |Pearson| ≥0.999 且 |Spearman| ≥0.999，
  或取值一一映射 / 秩完全一致，视为同一指标的不同写法（原值 vs 清洗值、元 vs 万元、比例 vs 百分数、log）。
  这些列对**不出 correlation / spearman_gap / temporal_correlation**；`relation` 为 identical / linear /
  one_to_one 的确定性派生，`dropped` 一方也不再单独出偏度 / 离群等洞察（保留 `kept`：显式 `--value-col`
  > 列名带 clean / 清洗 > 先出现的）；monotone / near_linear 只跳过这一对。正文不要写"X 与 Y 高度相关"。
- 每条洞察 `evidence` 里带 `significance` 与 `impact` 明细，
  `score = significance × (0.5 + 0.5 × impact)`，跨 subtype 可比。
- **证据强度**：每条洞察带 `evidence_strength`（强 / 中 / 弱）与 `strength_reasons`。
  弱 = 多重比较校正后不显著 / 95% 区间含 0 / 变化在历史 ±2σ 内 / 样本小（截面 <30、时序 <8 期）/
  预测回测不优于朴素基线 / 有 `caveat`；强 = q（或 p）<0.01 或效应大，且样本足够。
- **多重比较**：group_diff / correlation / spearman_gap / temporal_correlation / cross_cell /
  distribution_shift / calendar_pattern 每做一次检验（含没过效应门槛的）都计数，结束后按
  Benjamini–Hochberg 校正：`evidence.q_value`、`evidence.fdr_pass`；q ≥ 0.05 的 significance 减半、
  summary 末尾注明。输出顶层 `multiple_testing.{n_tests, tests_by_subtype, n_fail_fdr}`。
- **区间**：group_diff `ci95`（差值；比例差单位为比例，正文换算成百分点）、period_compare
  `uncertainty.{ci95_pct, normal_range_pct, within_normal_range}`（明细 ≥10 条 / 期才有 bootstrap 区间；
  历史同口径变化 ≥6 个才有常见波动范围）、dominance `share_ci95`。
- **结果红旗**（core 模块，输出顶层 `red_flags`）：`big_jump`（相邻期总量变化 >50%，比率列不查）、
  `flat_run`（连续 ≥3 期数值完全相同，面板按实体查）、`round_total`（总量恰为整千且明细不全是整千）、
  `rate_extreme`（分组比率恰为 0% / 100%）、`identical_groups`（多个分组的明细数值逐个相同）。
- `--top` 默认 **20**（0 = 不限）；`--max-per-subtype` 默认 **3**（0 = 不限），
  防止宽表的 correlation/skewness 等重复洞察稀释主线；`--min-score` 按
  **score**（非 significance）过滤。要全量洞察时显式给 `--top 0 --max-per-subtype 0`。
- 输出顶层带 `scene`（场景检测结果）与 `summary.by_type / by_subtype`；
  个别 detector 异常被跳过时顶层还有 `warnings` 数组（说明哪些检测没跑成，
  报告不要声称"该方向无洞察"）。
- `--modules` 含 business 时 `--sample` 自动忽略（保护 cohort/漏斗）。
  注意 `--sample` 只有 data_analyze / data_insights 支持，
  data_business / data_timeseries 直接传会被 argparse 拒绝。

### subtype → 模块 → 构件速查

| subtype | 模块 | 触发条件（简） | viz |
| --- | --- | --- | --- |
| dominance / top2 | core | 分组占比显著超均匀 | pie / bar 高亮 |
| outlier | core | \|z\|>3 截面异常 | scatter + mark_band |
| temporal_outlier | core | 季节调整残差 \|z\|>3 | line + markPoint |
| trend | core | Theil-Sen 斜率 + R²≥0.3 | line + markLine |
| skewness / kurtosis | core | \|偏度\|≥0.8 / \|超额峰度\|≥2 | bar 分布 |
| evenness | core | 归一化熵 ≥0.9 | bar 齐高 |
| bimodality | core | 双峰系数 >0.555 且核密度两峰分得开（次峰 ≥ 主峰 15%、谷底 ≤ 较低峰 70%）；≤10 个取值的列不测；`split_by` 给出能分开两群的维度 | KDE + markLine 两峰 / 谷底 |
| calendar_pattern | core | 日级明细 ≥28 天，星期 / 旬 / 小时任一维度 Kruskal-Wallis 显著且峰谷比够大；未指定 `--value-col` 时按记录数。**工作日效应**（星期显著、峰值不在周末，且周末日均 < 工作日 25% 或周末记录 <8%）：有旬 / 小时规律就改用它，否则只在工作日内部再检验，summary 标"可能只是工作日效应"，score ≤0.18、永不排第一，`evidence.calendar_artifact = workday_effect`（`artifact_detail.all_date_cols_workday` = 其他日期列也都落在工作日）。周末高峰（零售）不受影响 | 星期 / 小时日均柱图 |
| correlation / temporal_correlation | core | \|r\|≥0.5 / 0.6；截面宽表（≥3 数值列）另算占比口径 `share_based_r`，见下节 | scatter / 双折线 |
| spearman_gap | core | \|ρ\|≥0.5 且 \|ρ\|−\|r\|≥0.15；`explanation` 区分 outliers / mixed / nonlinear，见下节 | scatter（highlight 离群实体） |
| group_diff | core | 按形态选检验：0/1 两比例 z（\|h\|≥0.2）/ 偏态 Mann-Whitney（\|r_rb\|≥0.28）/ 其余 Welch（\|d\|≥0.5）；p<0.05 | bar 高亮两端 |
| cross_cell | core | 卡方 p<0.05 且 \|残差\|≥2 | heatmap |
| changepoint | core | SSE 下降比例 ≥0.3 | line + markLine 变点 |
| period_compare | core | 最新期同比 \|pct\|≥5% 或拐点 | bar yoy + 双轴 |
| streak | core | 连续段超随机期望 | line + markArea |
| rank_shift | core | \|Δrank\|≥2 | bump 折线（§18） |
| distribution_shift | core | KS p<0.05 且 D≥0.08 | 双 KDE（§12） |
| pareto | core | Gini≥0.5 | 帕累托柱线双轴 |
| contribution | business | 两期增速 \|pct\|≥3% | 瀑布（§17） |
| root_cause | business | 总量有变化 + ≥2 维度 | 横向条形 EP |
| simpson | business | 加权 70% 分段反号 | 分组散点 |
| rfm_segment | business | 轮廓 ≥0.2 | 聚类散点（§13） |
| funnel | business | 有阶段列 | 漏斗（§16） |
| cohort_retention | business | ≥3 个 cohort | 热力矩阵 |
| drawdown | finance | \|MDD\|≥10% | line + markArea |
| volatility_regime | finance | 峰值/中位 ≥1.8 | 双轴折线 |
| risk_ratio | finance | 价格序列 ≥20 | K线/净值 + kpi-row |
| survival | hr | ≥30 观测含事件 | KM 阶梯线 + hazard 柱 |
| stratified_benchmark | hr | 有组 \|gap\|≥8% | 分组条形高亮 |
| forecast | forecast | 时序 ≥8 期 | 实线+虚线+置信带 |
| lead_lag | forecast | 差分 \|r\|≥0.4 且 lag≠0 | 双折线标 lag |
| model_gap | eval | 检验 p<0.05，或方向一致性 ≥0.7 且相对差距 ≥3% | 堆叠条形 win/tie/loss |
| version_regression | eval | 有翻转 case（需 --baseline/--target） | 桑基图 + 回归名单 |
| dimension_weakness | eval | 相对差距 ≥5% 或绝对 ≥2 分 | 模型×维度分组柱状 |
| hard_case | eval | 有全挂 case 或最难 case 相对差距 ≥30% | 升序条形 + 表格 |
| rater_disagreement | eval | α<0.67（多评委）/ 低置信集中 ≥2 倍（单评委） | 条形 + kpi-row |
| unstable_case | eval | CV>0.15 或极差 >20% 量程 | 箱线图 + 明细表 |
| cost_quality | eval | 存在被支配实体且成本可比 | 散点（前沿高亮） |
| rare_class | eval | 头部类 ≥60% 且有 <2% 稀有类 | 分布条形 + 样本表格 |
| panel_ranking | panel | 实体 ≥3、期数 ≥3 | 横向条形 top-N + kpi-row 占比 |
| panel_crossing | panel | 头部实体间有先后翻转 | 双折线 + markPoint 超越期 |
| panel_growth | panel | 有可算 CAGR 的实体 | 横向条形（最快 / 最慢） |
| panel_peak | panel | 有实体较峰值低 1% 以上 | 横向条形（回落 %） |
| panel_shock | panel | 单期变化残差 \|z\|>4 且 >2pp | 小多图折线 / 表格 |

### 截面宽表（实体 × 类别计数）：推荐命令与输出

区域 × 各类事件数、门店 × 各品类销量这类截面宽表，`melt` 成长表后直接 `--group-col 类别` 跑 core，
得分最高的会是 distribution_shift（两类别分布对比）、group_diff、混合各类别算的峰度 / 偏度 / 离群——
都只是在重复"各类别量级不同"。现在 core 会**自动识别 melt 出的长表**（实体列 × 类别列组合唯一、
基本铺满、一个非负数值列、没有时间列、类别合计相差 ≥10 倍），识别后：

- 抑制混合各类别的 distribution_shift / group_diff / skewness / kurtosis / outlier / bimodality /
  cross_cell（数量写进 `cross_section.suppressed`）；按类别 / 实体的 dominance / top2 / pareto 照常输出（构成与集中度）。
- 在宽表（自动透视，或 `--wide-file` 指定）上另算，`scope.source = wide`、`scope.xs_basis` 区分：
  `scale_overview`（规模效应总览：多少对计数相关 >0.5、换成占比口径后还剩多少，构成随规模变化最明显的类别）、
  `count`（类别两两计数相关，带 `share_based_r`；规模效应主导的 significance ×0.35，闭合效应 ×0.5，部分 ×0.75，
  `evidence.xs_downweight` 记系数）+ spearman_gap、`scale_vs_share`（规模与某类占比的 Spearman，|ρ|≥0.25 且 p<0.05，
  带最大 / 最小四分位的平均占比）、`entity_total`（实体合计的偏度 / 离群）。`--max-per-subtype` 按 (subtype, xs_basis) 计数。
- 顶层 `cross_section` 给 entity_col / var_col / wide_var_cols / suppressed，`notes` 有一句说明。

```bash
# 1) 导入时 melt（第一步）：得到 long.csv 与宽表本身
python3 <Base directory>/templates/algorithms/data_import.py melt crime.csv --id-col id --var-name 类别 --value-name 数量 --add-total --out ./analysis/long.csv
# 2) 洞察：长表 + 宽表一次跑完（--group-col 类别 看构成；不必再在宽表上另跑 core）
python3 <Base directory>/templates/algorithms/data_insights.py ./analysis/long.csv --value-col 数量 --group-col 类别 --wide-file ./crime.csv --top 10 --out ./analysis/insights.json
# 3) S3 / S4 的占比表与规模分档：data_analyze.py --row-share（占比 CSV + bins / bin_contrast）
python3 <Base directory>/templates/algorithms/data_analyze.py crime.csv --row-share --label-col id --bins 4 --out ./analysis/crime_share.json
# 4) 图表数组：构成 / 规模分档 / 散点用 chart_data.py composition / scatter（见 chart_data.md）
```

- 自动识别没命中（如类别量级相近）而你确定是截面数据：加 `--cross-section`；直接在宽表上跑也可以加 `--cross-section`
  （类别两两相关改走带降权的截面版本，并输出 scale_overview）。不想要截面处理：`--no-cross-section`。
- 有时间列（面板）时这两个参数不生效，按面板处理。

### correlation / spearman_gap 的证据字段与解读规则（截面宽表必读）

区域 × 各类计数这类截面宽表，两两相关几乎都很高、Spearman 常明显强于 Pearson，
**两者都不能直接写成"联动 / 非线性"**。两个 detector 各自多算了一步，正文按下面的规则措辞：

**correlation — 规模效应**（evidence 多出 `share_based_r / share_of_scale_ab / scale_cols / n_share_pairs / scale_effect`）

- core 自动档在数值候选列 ≥3 时把全部数值列的行和当"规模"，另算 a/规模 与 b/规模 的 Pearson
  `share_based_r`；比率列（rate / pct / share / 占比）不进规模，有负值或某一列平均占规模 >90% 时不算
  （字段缺失 = 占比口径不适用）。Python API 用 `detect_correlation(records, a, b, scale_cols=[...])`。
- `scale_effect` 与 summary 尾句对应：`dominant`（\|share_r\| <0.3 且 r >0.7 →
  "两者同高主要是规模效应（大实体各项都多）"，**不能写"联动"**）；`minor`（share_r >0.5 同号 →
  "排除规模效应后仍相关"，可以写联动）；`closure`（share_r <0 而 r >0、两列合计占规模 >50% →
  占比此消彼长是构成闭合效应，占比口径对这对列不可判，不要读成负向联动）；`partial`（介于其间，
  只报数字，措辞"部分来自规模"）。
- 占比口径默认各列同单位、可相加（计数 / 金额）。列是不同量纲的指标时忽略 `share_based_r`，
  或 API 里传 `scale_cols=None`。

**spearman_gap — 分歧来源**（evidence 多出 `explanation / pearson_r_without_outliers / gap_without_outliers /
n_removed / outliers_removed / label_col`）

- 先按 a、b 各自的 z 分数找候选（任一 \|z\|>3），按 \|z\| 从大到小逐个试剔，只保留能抬高 \|r\| 的
  （落在直线上的高杠杆点不算"压低"），最多剔 max(2, 5% 行) 个，得到 `pearson_r_without_outliers`。
- `explanation` 三选一，summary 已按它措辞，正文照抄即可：
  - `outliers`：剔除后 \|ρ\|−\|r'\| <0.15 → "线性相关被 N 个离群点压低，剔除后 r=…，接近 ρ=…：
    关系基本是线性的"。impact 减半。
  - `mixed`：分歧没消失但缩小 ≥1/3 → "分歧部分来自离群点，剩余差距多半是分布右偏 / 异方差，
    非线性证据不足"。**不要写"非线性关系"**。impact ×0.75。
  - `nonlinear`：剔除后分歧基本不变 → "可能存在单调非线性关系"（措辞是"可能"，画散点确认）。
- `outliers_removed[]` 每项 `{row, entity?, value_a, value_b, z_a, z_b}`：`entity` 来自实体列
  （`--id-col` > 面板实体列 > 推断的 id 列 > 逐行唯一的分类列），没有实体列时只有 `row`（0 起的记录序）。
  `viz_hint.highlight` 带实体名，散点里把它们标出来。正文点名这些实体，比"存在非线性"有用得多。

面板数据（实体 × 时间组合唯一）在 core 里的处理：dominance / top2 / outlier / skewness / kurtosis /
evenness / correlation / spearman_gap / group_diff / cross_cell / pareto 只在**最新一期截面**上算，
scope 带 `as_of`、summary 前缀"（2024 期截面）"；distribution_shift 跳过（前后半段混着所有实体）。
含高置信汇总行时 `warnings` 提示先 split。cross_cell 遇到一列决定另一列（名称 ↔ 代码、城市 → 省）直接跳过。

## Python API

```python
import sys, os
sys.path.insert(0, '<Base directory>/templates/algorithms')
from data_import import load_data
from data_insights import extract_insights

records = load_data('/path/to/sales.csv')
insights = extract_insights(records, value_col='revenue',
                            group_col='region', date_col='date',
                            modules={'core', 'business'})  # modules 按规划给
# 每条含 type/subtype/score/scope/summary/evidence/viz_hint（CLI 输出已按 score 降序）
```

## 输出片段示例

```json
{
  "type": "point", "subtype": "dominance", "score": 0.82,
  "scope": {"value_col": "revenue", "group_col": "region", "entity": "华东"},
  "summary": "华东 在 revenue 上占主导：占总量 58.3%（共 6 个 region）",
  "evidence": {"share": 0.583, "value": 1280000.0, "total": 2194000.0,
               "n_groups": 6, "top3": [...]},
  "viz_hint": {"chart": "pie", "highlight": ["华东"]},
  "evidence_strength": "强", "strength_reasons": ["效应大"]
}
```
