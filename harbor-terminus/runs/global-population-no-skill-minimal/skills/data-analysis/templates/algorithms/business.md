# data_business.py — 业务原语（贡献分解 / 结构效应 / 根因 / Simpson / 集中度 / 排名 / RFM / 漏斗 / 留存 / 金融 / 生存 / 分层对标 / 面板）

实现：`<Base directory>/templates/algorithms/data_business.py`。`--contribution` / `--mix` / `--rootcause` / `--pareto` 对任何"可加指标 × 分组 × 时间"的数据都成立（各地区销售额、各渠道用户数、各国人口、各部门费用），不要因为场景不是 `transaction` 就不用；存量指标（人口、库存、余额）两期对比必须用 `--compare-periods` 各取一期，不能用 `--split-date` 把多期加总。

日期列的日月顺序（`dd-mm-yyyy` vs `mm/dd/yyyy`）按整列判定，规则见 `timeseries.md`「共用参数与行为」；`--split-date` 的取值按日期列同一顺序解析。

⚠️ `--cohort / --funnel / --rfm` 为明细级原语，内部全量流式聚合，**禁止上游抽样**。
本脚本**不接受 `--sample`** 参数（传了会被 argparse 拒绝）。

### --contribution 贡献分解

```bash
python3 <Base directory>/templates/algorithms/data_business.py f.csv --contribution \
  --value-col amount --group-col region --date-col date \
  [--period M] [--split-date 2024-06-01 | --compare-periods 2019,2024] [--top 10]
```

两期切分：缺省 = 最后两个 period 对比；`--split-date` = 之前 vs 之后（两段内各自求和，只适合流量指标）；
`--compare-periods A,B` = 指定两期各取一期（存量指标如人口 / 库存 / 余额必须用它；
做全期归因传首期和末期，再传近期窗口跑一次，对比增长来源的迁移）。期不存在时输出 `error` + `available_periods`。
`data_insights.py --modules business` 会同时产出末两期与全期（首期 vs 末期）两条 `contribution`。
缺省对比时若最后一期数据不完整（如月中截断），自动回退用前两个完整期，
并在输出 `note` 里说明——`--rootcause` 同此行为。完整性只在原始日期比 `--period` 细时判断
（日度明细按月 / 年汇总）；整数年份列（`close_year` = 2021）或 `YYYY-MM` 月度键本身就是整期，
不判不完整，`note` 提示"无法判断末期是否完整"——末年 / 末月确实没过完时用 `--compare-periods` 指定两个完整期。
`--period` 缺省按日期列推断（整数年份列 → Y）；整数年份列显式给了更细的 `--period` 会改回 Y，顶层 `warnings` 说明。
输出都在 `contribution` 对象下（文件里是 `{"file": …, "contribution": {…}}`，引用写 `contrib_all.json:contribution.total_delta`）：
`contribution.{value_col, group_col, period_before, period_after, total_before, total_after, total_delta, total_growth_pct, contributors[]}`、
`contributors[].{name, before, after, delta, contrib_share, growth_pct, is_new, is_gone}`。
`--top N` 之外的成员合并成一项 `name = "其他（K 项）"`，它的 `growth_pct` 为 `null`（事实脚本里要判空）。
`contrib_share` 各成员之和恒等 1（含负贡献，主角可 >100%）。
viz：**瀑布图（§17）**，contributors 直接可用。

### --mix 结构效应分解（shift-share）

```bash
python3 <Base directory>/templates/algorithms/data_business.py f.csv --mix \
  --value-col amount --group-col region --date-col date [--period M] [--window 5] [--top 12]
```

回答"整体增速变了，是各组自己在变，还是比重在向快 / 慢的组迁移"。适用于任何可加、非负的
指标 × 分组 × 时间（各地区销售额、各渠道用户数、各国人口），与场景无关。
总量逐期增速恒等于 Σ 上期占比 × 该组增速；取前 / 后各 `--window` 期的均值，
对称分解两窗口间总增速的变化：组内效应 + 结构效应 + 组进出残差（通常很小）。
**窗口**：缺省 = 逐期增速个数的一半（前半 vs 后半），最多 5 期——8 个年度期 → 7 个增速 → 前 / 后各 3 期；
月度长序列 → 前 5 期 vs 后 5 期。`--window` 超过一半会被压到一半（前后窗口不重叠），`warnings` 说明。
窗口只有 1 期（总共只有 2–3 个增速，或显式 `--window 1`）时窗口内没有方差、标准误不可估计：
`significance_estimable: false`、`noise_se_pp: null`、`verdict` 写"无法判断"、`plain` 末尾带限定语，
报告只能描述方向，**不得写"显著 / 主要来自"**。
输出都在 `mix` 对象下：`mix.{window, window_auto, n_growth_steps, window_a, window_b, total_growth_a_pct, total_growth_b_pct, change_pp, within_pp, mix_pp, residual_pp, noise_se_pp, significance_estimable, verdict, plain, noise_rule, groups[], units, note, warnings}`——
`window` 是实际用的窗口期数（`window_auto` = 是否缺省自适应），`n_growth_steps` 是逐期增速个数；
`within_pp` 组内效应、`mix_pp` 结构效应、`residual_pp` 组进出（都是百分点）；`plain` 是组内效应与结构效应的方向和大小的白话句，报告解读照抄（结构效应为正 = 比重向增速更高的组转移）；
`groups[].{group, share_a, share_b, growth_a_pct, growth_b_pct, within_pp, mix_pp}`（组名的键是 `group`，不是 `name`）。
`verdict` 已按 2 倍标准误判断显著性：两种效应都在噪声内时明确写"不足以下结论"，报告照此表述，不要强行解读；
月度 / 日度噪声大时改 `--period Q` / `Y` 或加大 `--window`。
两种效应方向相反时是 Simpson 型陷阱（整体数字掩盖了各组的真实变化），报告必须点明。
洞察层 subtype：`mix_effect`（`--modules business`，效应在噪声内时不出）。
viz：`groups` 的 within / mix 正负双向条形 + 各组两窗口增速对比。

### --rootcause Adtributor 根因定位

```bash
python3 .../data_business.py f.csv --rootcause --value-col amount \
  --dim-col region --dim-col category --dim-col channel --date-col date [--compare-periods 2020,2021]
```

两期切分同 `--contribution`：缺省末两个完整期（不完整末期自动回退，见上），`--compare-periods A,B` 指定两期，`--split-date` 前后两段。

对每个候选维度算 surprise（占比结构变化 JS 散度）+ EP（解释力），
surprise 最大的维度 = 根因维度。输出：`root_cause_dim`、
`dims[].{dim, surprise, explained_ep, members[].{name, ep, before_share, after_share}}`。
viz：按成员 EP 画横向条形，根因成员高亮。

### --simpson Simpson 悖论检测

```bash
python3 .../data_business.py f.csv --simpson \
  --value-col price --value-col quantity --group-col channel
```

整体 corr(a,b) 方向 vs 各分段内方向；加权 ≥70% 分段反号 → `is_simpson: true`。
命中时报告必须提示"整体结论由分组结构驱动，不能直接下因果判断"。
viz：按 segment 着色的分组散点 + 整体趋势线。

### --pareto 集中度

```bash
python3 .../data_business.py f.csv --pareto --value-col revenue [--group-col sku]
```

输出：`top_n_for_80pct / top_pct_for_80pct`（80/20）、`top1_share / cr4 / hhi / gini`、
`curve[]`（累计占比曲线 ≤50 点）。viz：柱图 + 累计占比折线双轴（帕累托图）。

### --rankshift 排名变动

输出：`movers[].{name, rank_first, rank_last, rank_delta}`（正=上升）、
`bump`（每实体逐期排名，直接喂 §18 bump 折线）、`total_value_last`。

### --rfm RFM 分群

```bash
python3 .../data_business.py f.csv --rfm --id-col user_id --date-col date \
  --value-col amount [--k 4]    # 需 numpy
```

R/F/M 特征 → KMeans → 簇心相对位置自动命名：高价值活跃 / 高价值流失风险 /
新客低频 / 沉睡客户 / 一般价值。
输出：`segments[].{segment, n_users, user_share, monetary_share, center}`、`silhouette`。
viz：聚类散点（§13）+ 分群 kpi-row。

### --funnel 漏斗

```bash
python3 .../data_business.py f.csv --funnel --stage-col stage \
  [--stages "浏览,加购,下单,支付"] [--id-col user_id]
```

`--stages` 未给时按数量降序推断顺序（输出 `stage_order_inferred: true`，
与业务不符时必须显式给）。`--stages` 里有数据中不存在的阶段名时不报错，
输出 `unmatched_stages` + `warning`——看到它先核对阶段名拼写再解读转化率。
`--id-col` 给定按去重用户计数，且各阶段额外输出 `prev_stage_overlap_pct`
（与上一阶段的用户重合率，过低说明阶段间不是同一批人、漏斗口径可疑）。
输出：`steps[].{stage, count, step_conversion_pct, overall_pct}`、`worst_step`。
viz：**漏斗图（§16）**。

### --cohort 留存矩阵

```bash
python3 .../data_business.py f.csv --cohort --id-col user_id --date-col date [--period M]
```

输出：`matrix[].{cohort, size, retention[]}`（offset 0..12 的留存 %；掩码按
**日历覆盖期**判定——数据时间范围未覆盖到的期才是 null，彻底流失的 cohort
在覆盖期内记 0 而非 null，不要把 0 误读成"未到期"）、
`avg_retention_curve[]`。viz：热力矩阵（§6）+ 平均留存曲线。

### --finance 金融组合指标

```bash
python3 .../data_business.py f.csv --finance --value-col close \
  [--date-col date] [--bench-col benchmark] [--rf 0.02] [--freq D]
```

`--rf` 脚本默认 **0.0**（示例的 0.02 为显式指定年化无风险利率）。
`--freq` 缺省按相邻日期的中位间隔自动推断（推断不了回退日频），
输出 `freq` 字段为实际所用频率——核对它再解读年化波动 / Sharpe。
输出：`total_return_pct / cagr_pct / volatility_ann_pct / sharpe`、
`max_drawdown.{pct, peak, trough, recovered}`、
`volatility_regime.{median/max_rolling_vol_pct, max_vol_window_start, is_high_regime_now}`、
`return_skewness / return_excess_kurtosis / fat_tail`、`benchmark.{beta, correlation}`。
viz：K线（§5）或净值曲线 + markArea 标回撤区间 + kpi-row。

### --survival Kaplan-Meier 生存分析

```bash
# 方式一：起止日期（结束为空 = 仍在留存，自动删失）
python3 .../data_business.py f.csv --survival --start-col start_date --end-col end_date
# 方式二：时长 + 事件
python3 .../data_business.py f.csv --survival --duration-col tenure_months --event-col churned
```

方式一（起止日期）的时长单位是**天**（输出 `unit: "days"`），报告叙事按天换算，
不要当成月；方式二单位即 duration 列本身的单位。
输出：`curve[].{t, survival}`（KM 阶梯曲线）、`median_survival`、
`hazard_peak.{bucket_start, bucket_end, hazard_pct}`（风险峰值区间——"第 12~16 月是流失高峰"）、
`event_rate_pct`。viz：阶梯折线 + hazard 柱状。

### --benchmark 分层对标

```bash
python3 .../data_business.py f.csv --benchmark --value-col margin \
  --group-col store [--stratum-col city_tier]
```

通用算法：同一层（stratum）内比较各组中位数与层基准的差距，按样本量加权汇总到组。
任务实例：同城市等级门店坪效对比、同价位段商品毛利对比、同层级团队人效对比。
有 `--stratum-col` 时层内比较（推荐）；缺省直接组间比较（输出 note 提示混入层结构差异）。
输出：`groups[].{group, weighted_gap_pct, flagged}`（|gap|≥8% 标记）、`detail[]`。
viz：分组条形 + flagged 高亮。

### --panel 面板（实体 × 时间）

```bash
python3 .../data_business.py pop.detail.csv --panel --value-col Value \
  --group-col "Country Name" --date-col Year [--top 10] [--recent 5]
```

输入必须是 `split` 后的明细。全部在逐期全量数据上计算：
- `latest`：最新一期 `top`（rank / value / share / rank_first）、`top_n_share` 与首期 `top_n_share_first`、
  `entered_top` / `left_top`（只有名字）与 `entered_detail` / `left_detail`（带 `rank_first` / `rank_last` 首末期名次）、
  `first_top`（首期前 top+5 名的名次与数值，看"谁在不在首期前 N"用它）、`median`。指标名含率 / 比 / 指数 / 均 / 价 / score 等时视为不可加，不算占比。
  `share_denominator`：分母是明细之和；原表有总计行时报告改用总计行。
- `growth`：全期 CAGR `fastest` / `slowest`（基期 ≥ 首期中位数 10%），`small_base_fastest`（小基数单列，倍数失真），
  `n_declined_full`；近 `recent` 期 `recent_fastest` / `recent_slowest` / `n_declined_recent`。
- `peak`：`n_below_peak` / `n_below_peak_1pct`，`largest_drops`（峰值 ≥ 中位数 `peak_floor`）、`largest_drops_all`（不设门槛，写"回落最深"默认用它），`recently_peaked`（近 recent 期内见顶，峰值 ≥ 中位数）。
- `crossings`：最新一期头部（≤8）实体两两之间每次先后翻转的那一期与当期数值，按期倒序。
- `shocks`：逐期变化率相对 5 期滚动中位数的残差 |z|>4 且偏离 >2 个百分点，`n_shocks` 为总数，`shock_rule` 是可直接写进报告的口径。
- `latest.top[]` 另有 `first_value` / `multiple`（最新 ÷ 首期，"是原来的 X 倍"）/ `cagr`。
- `growth.slowest` 与 `declined_full`（全部下降实体）**不设基期门槛**，小基数实体带 `small_base: true`；`filter_note` 说明各名单的过滤口径。
- **门槛声明 `filtered`**：`growth.filtered`、`peak.filtered` 是 `{名单名: 口径}`，列出按门槛过滤过的名单（`fastest`、`largest_drops`、`recently_peaked`）。`report_check` 核对草稿时会沿断言引用的路径查这个声明：最高级结论（最快 / 最深……）的来源是门槛内名单、句中又没写门槛时报 `superlative_on_filtered`。自己写的脚本输出过滤后的名单时，也按这个约定声明。
- `charts`：现成图表数据，单位统一换算（`unit` / `divisor`），报告照抄——
  `top_series`（头部实体逐期序列，共用 `labels` 与 `y_max`，迷你图同组对齐）、
  `crossing_series`（最显著一次超越的双方全序列 + `period`，markPoint 坐标放在 `period`）、
  `rank_series`（≤20 期排名，必含最新一期与超越期，bump 图用）。
