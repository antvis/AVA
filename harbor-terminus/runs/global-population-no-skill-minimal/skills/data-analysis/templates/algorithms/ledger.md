# data_ledger.py — 个人账单 / 支付流水 / 采购对公支付（周期扣款 / 退款配对 / 收支结余 / 异常 / 利率 / 采购审计）

实现：`<Base directory>/templates/algorithms/data_ledger.py`。

规则审计型算子，输入是逐笔流水；**不接受 `--sample`**（周期扣款、退款配对、拆单、重复付款都依赖逐笔完整性）。
所有模式共用列参数：`--date-col`（含时间的字符串也可，如 `2024-01-05 09:00:01`）、`--amount-col`（`¥1,234.50` / `(1,000)` / `1.2万` 自动归一）、`--merchant-col`（与 `--entity-col` 等价：商户 / 交易对方 / 供应商）、`--direction-col`（收/支、借/贷、收入/支出；缺省时金额同时有正负按符号判，全同号则**全部视为支出**并在 `warnings` 提示）、`--category-col`（已有类目列，优先沿用）、`--pay-method-col`、`--status-col`（含"退款"字样参与退款识别）。
输出顶层带 `ledger_meta{n_tx, n_bad_date, n_bad_amount, direction_source, date_range}`；列名写错 → `{"error","available_columns"}` 非零退出。

### 账单导出格式（data_import 自动处理）
- 支付宝 / 微信 / 银行流水 CSV 表头前的说明文字自动跳过（微信用逗号补齐的说明行也能识别），页脚统计行丢弃；支付宝 GBK 自动回退。
- 金额列带货币符号 / 千分位 / 括号负数 / 万亿单位时 `schema` 仍判 numeric；`data_analyze.py` 的 CSV 路径同样跳说明行并归一金额。
- 场景检测：日期 + 金额 + （收/支 或 支付方式 或 交易对方≥30 行）→ `personal_ledger`（建议模块 `ledger`）；供应商列 + （金额 或 单价×数量）→ `procurement`。

### --categorize 类目归一
商户清洗（去 `美团-`/`支付宝-` 前缀、括号门店名、末尾门店编号、公司后缀、打码星号）+ 内置 14 类关键词词典；`--category-dict x.json`（`{类目: [关键词...]}`）追加并优先。有 `--category-col` 时沿用原类目、只补空白。
输出 `categories[]{category, expense, expense_share, income, count, essential, top_merchants}`、`essential_share`（餐饮/交通/日用/住房/水电/医疗/教育为必要）、`coverage{from_category_col, from_keyword_dict, unmatched, coverage_rate}`、`unmatched_top_merchants`（未分类占比 >30% 时 `note` 建议补词典）。

### --recurring 周期性扣款
同商户 + 金额在中位数 ±15% + 相邻间隔中位数落在周/两周/月/两月/季/半年/年频带且间隔 MAD/中位 ≤0.35 → 周期扣款；支出与收入分开识别（月/季需 ≥3 次，半年/年 ≥2 次）。
输出 `items[]{merchant, direction, period, median_interval_days, amount, occurrences, first_date, last_date, next_expected, active(最后一次距数据末尾 ≤1.5 个周期), monthly_equivalent, only_recurring_activity}`、`active_expense_monthly_burden`（活跃支出项月均合计）、`active_income_monthly`、`silent_candidates`（月/年周期且该商户只有这笔扣款、无其它交易 → 疑似闲置订阅）。

### --refunds 退款配对 + 重复扣费
退款 = 文本含"退款/退货/冲正/撤销"的流水或方向为收入且有商户的流水，向前 `--window-days`（默认 30）匹配同商户同金额支出；未匹配到的退款进 `unmatched_refunds`。
重复扣费 = 同商户同金额同一天两笔支出（有时分时 ≤5 分钟），且未被退款抵消 → `suspected_duplicate_charges[]{merchant, amount, date, rows}`、`duplicate_amount_at_risk`。另有 `matched_refunds`、`refunded_total`、`top_refund_merchants`、`pairs`。

### --cashflow 现金流结构
按 `--period`（默认 M）输出 `series[]{period, income, expense(已扣退款), net, savings_rate, n}`、`total_income/total_expense/net/savings_rate`、`avg_daily_expense`（按有支出日）、`weekend_expense_share`、`by_category`（内部调 categorize）、`essential_share`、`pay_methods[]{method, amount, share}`。"不计收支"方向的流水（转账到自己卡）排除。无收入时 `savings_rate: null` 并 `note`。

### --anomalies 账单口径异常
先剔除周期性支出商户（房租/还款/订阅不是异常，`excluded_recurring_merchants` 列出），再对支出做：
- `large_transactions`：log1p(金额) 的 median/MAD 稳健 z（0.6745 校正）> 3.5；
- `high_frequency_same_merchant`：同商户同日 ≥4 笔；
- `night_transactions`：00:00–05:59（仅当 ≥50% 流水带时分）；
- `spike_days`：单日支出 ≥ p95 且 ≥ 3× 有支出日的日均（`x_daily_avg`）。
另有 `amount_p50/p95`。支出 <20 笔返回 note。

### --apr 分期 / 贷款实际利率（不需要数据文件，文件参数写 `none`）
`--principal P --periods n` + 三选一：`--payment`（每期还款额）/ `--fee-rate`（每期手续费率，如花呗 12 期 0.006）/ `--total-interest`。等额本息 `payment = P·r/(1-(1+r)^-n)` 二分解每期真实利率 r；`--periods-per-year` 默认 12。
输出 `period_rate`、`apr_nominal(_pct)`（r×每年期数）、`ear(_pct)`（(1+r)^期数−1）、`total_interest`、`schedule_head_tail`（前 3 期 + 末期本息拆分）、`quoted_fee_rate_annualized_pct`（标称费率×期数，供对比）、`note`（真实 APR 约为标称年化的几倍——本金逐期归还导致）。花呗 12 期 0.6%/期 → APR≈13.0%、EAR≈13.8%。

### --xirr 不规则现金流年化
用 `--date-col --amount-col [--direction-col]` 取流水：投入为负（支出）、收回为正（收入）；持仓未赎回给 `--final-value V`（作为 `--asof` 或数据末日的流入）。ACT/365，二分求 NPV=0。
输出 `xirr(_pct)`、`total_invested/total_returned/absolute_gain/simple_return_pct`、`holding_days`（<365 天 `note` 提醒年化被放大）。现金流需同时含正负且 ≥2 笔。

### --benford 首位数字检验（采购 / 报销 / 账单通用）
`|金额| ≥ --min-amount`（默认 10）的首位数字分布 vs `log10(1+1/d)`；输出 `digits[]{digit, observed, observed_pct, expected_pct, diff_pct}`、`chi2/p_value`（dof 8，Wilson-Hilferty 近似）、`mad`（Nigrini：<0.006 close / <0.012 acceptable / <0.015 marginal / 否则 nonconformity）、`conformity`、`most_deviant_digit`。n<100 带 `caveat`；n<30 返回 note。**只是线索**：固定价目表、单一品类也会偏离。

### --split-orders 拆单规避审批阈值
`--threshold T` 必填，`--window-days` 默认 3。同实体、各自 <T、相邻间隔 ≤window 的单据链式聚簇；报告条件：≥2 笔卡在 `[0.8T, T)`（`signal: strong`）或 2~5 笔短窗口小簇合计 ≥T（`moderate`）——长链条日常小单不报。
输出 `groups[]{entity, start, end, n, total, amounts, near_threshold_count, near_threshold_amounts, signal}`、`n_groups`、`total_amount_in_groups`、`near_threshold_txns/share`（全部支出中卡线单占比）、`top_entities`。

### --price-variance 采购价格方差
`--item-col` 必填；单价来自 `--price-col`，或 `--amount-col`/`--qty-col` 相除；`--entity-col` 给供应商可做跨供应商对比；`--tol` 默认 0.2（高于中位数 20% 记异常单）。每品类需 ≥3 条。
输出 `items[]{item, n, median_price, min/max_price, cv, max_over_min_pct, by_entity[]{entity, median_price, n}, cheapest_entity, costliest_entity, potential_saving, outlier_orders[]{row, price, entity, date, over_median_pct}}`（按 potential_saving 降序）、`total_potential_saving`（= Σ(单价−最低供应商中位价)×数量，**上限估计**）、`high_variance_items`（cv ≥0.25）。

### --duplicate-payments 重复付款
同实体同金额、`--window-days`（默认 7）内的成对支出 → `pairs[]{entity, amount, dates, gap_days, rows}`、`amount_at_risk`；`--ref-col` 给票号/单号列时另输出 `duplicate_refs[]{ref, rows, n}`。

### --aging 应付账龄 / 付款及时性
`--invoice-date-col` 必填；`--paid-date-col`（空 = 未付）、`--due-col`（缺省 = 开票日 + `--terms-days`，默认 30）；`--amount-col` 缺省按笔数计；`--asof` 缺省 = 数据内最大日期（含付款日，可能偏晚，报告时说明）。
输出 `avg/median_days_to_pay`、`late_payment_rate`（已付款中超账期的比例）、`open_amount`、`overdue_amount`、`aging_buckets{current, 1-30, 31-60, 61-90, 90+}`（未付逾期金额）、`by_entity[]{entity, n_paid, avg_days_to_pay, late_rate, open_amount, overdue_amount}`、`worst_overdue`。

### --period-end-spike 期末突击支出
每期（`--period` M/Q/Y）末 `--last-days`（默认 5）天支出占比 vs 均匀预期（N/期长）；`ratio ≥1.5` 的期进 `flagged_periods`；输出 `series[]{period, total, tail_share, expected_share, ratio}`、`avg_ratio`。

### data_insights.py 的 ledger / procurement 模块
`--modules core,ledger` 与 `--modules core,procurement` 复用上述原语（内部先 `prepare_ledger` 整形；列可由列名词典自动推断，但**方向列 / 阈值 / 品类价格列 / 账期列推断不出就跳过对应 subtype 并在 `warnings` 说明**，规划时显式给）：

| subtype | 触发 | significance | impact |
| --- | --- | --- | --- |
| recurring_charge | 有活跃的周期性支出 | 0.5 + 0.1×项数 | 月均负担 / 月均支出 |
| duplicate_charge | 疑似重复扣费或未配对退款 | 0.4 + 0.15×条数 | 涉及金额 / 月均支出 |
| cashflow_health | 识别到收入 | 0.7 | 1 − 结余率（≥0.2） |
| spending_anomaly | 大额 / 单日爆量（周期支出已剔） | max z / 12 | 大额金额 / 总支出 |
| category_structure | ≥3 类且 top 类目占比显著 | dominance 公式 | top 占比 |
| benford_deviation | conformity 为 marginal / nonconformity | mad / 0.03 | 0.5 |
| split_order | 给了 `--threshold` 且有拆单组 | 0.5 + 0.1×组数 | 组内金额 / 总支出 |
| price_dispersion | 品类 cv ≥0.15 或极差 ≥20% | cv / 0.5 | 可省金额 / 总支出 |
| duplicate_payment | 有成对或同票号 | 0.4 + 0.15×对数 | 涉及金额 / 总支出 |
| overdue_payables | 迟付率 ≥10% 或有逾期 | 迟付率×2 + 逾期占比 | max(逾期占比, 迟付率) |
| period_end_spike | 有 ratio ≥1.5 的期 | avg_ratio / 2.5 | 命中期数占比 |

新增 CLI 参数：`--merchant-col/--entity-col --direction-col --category-col --pay-method-col --status-col --category-dict --threshold --item-col --price-col --qty-col --ref-col --invoice-date-col --paid-date-col --due-col`。
