# data_price.py — 价格类序列（股价 / 指数 / 净值 / 汇率）的口径转换与组合指标

实现：`<Base directory>/templates/algorithms/data_price.py`。场景 `price_series`（或任何"一列一个标的的收盘价 / 净值 / 指数"的宽表）**第一步 schema 之后必跑**，它把价格数据正确口径的东西一次算全，后面的脚本只在它产出的文件上跑。

为什么必须先跑它：价格水平不能直接做相关、排名、求和、贡献分解——不同标的的价格高低没有可比性（苹果 100 美元 vs 标普 2000 点），价格水平之间的相关是共同趋势造成的伪相关（都在涨就都是 0.9）。常见错法："微软与星巴克 0.93 高度同涨同跌"（按日收益只有 0.48）、"IBM 与大盘联动最弱"（按日收益反而最强）、把指数值 745 写成"745 美元"、按股价高低给股票排位，都出在这一步没做。

## 用法

```bash
python3 <Base directory>/templates/algorithms/data_price.py stocks.csv \
  [--date-col Date] [--cols MSFT,IBM,SBUX,AAPL,GSPC] [--bench GSPC] [--rf 0.02] \
  [--window 2008-09-15,2009-03-09] --out ./analysis/price.json
```

- `--date-col` 缺省自动找日期列；`--cols` 缺省取全部数值列。
- `--bench` 基准列，缺省按列名猜（gspc / spx / index / 指数 / 大盘…）；猜不到就不算 β 和超额收益，`notes.benchmark` 会写明。
- `--rf` 年化无风险利率，默认 0（Sharpe 的分子按它扣）。
- `--window 起,止` 可重复：算各标的在该窗口内的涨跌与收复用时（如用户关心的某次危机）。
- 输入是宽表（一行一个日期，每列一个标的）。长表（日期, 标的, 价格）先转宽，或自行写脚本按本文件的口径算。

## 输出文件（和 `--out` 同目录，`<stem>` = 输入文件名）

| 文件 | 内容 | 之后在它上面跑什么 |
| --- | --- | --- |
| `<stem>.returns.csv` | 日期 + 各标的逐期简单收益率 %（只保留所有标的都有值的期） | `data_analyze.py --correlation`（相关热力图）、`data_timeseries.py --anomaly --value-col <标的>`（异常日）、β |
| `<stem>.index.csv` | 日期 + 各标的指数化价格（基期 = 首行 = 100） | 多标的逐日走势（点数多时用 monthly） |
| `<stem>.long.csv` | 日期, 标的, 价格, 指数, 收益率% | `chart_data.py series / index --entity-col 标的`、`data_timeseries.py --changepoint --where "标的=X" --value-col 指数` |
| `<stem>.monthly.csv` | 月份, 标的, 价格（月末）, 指数（月末，**基期仍是首行**） | 折线 ≤100 点的多标的走势图：`chart_data.py series … --date-col 月份 --value-col 指数 --entity-col 标的` |

月度指数的基期和总收益一致（都是首行），所以"指数 907"和"总收益 807%"对得上；不要另外以某个月末为基期。

## 输出 JSON 字段

- `per_asset[标的]`：`start / end / start_date / end_date`、`total_return_pct`、`cagr_pct`、`index_end`（= 100 × 期末 / 期初）、`wealth_multiple`、`ann_vol_pct`、`sharpe`、`return_skewness / return_excess_kurtosis`、`max_drawdown{pct, peak_date, peak_value, trough_date, trough_value, back_to_peak_date, months_trough_to_peak（谷底→回到回撤前高点）, months_peak_to_peak（高点→收复）, definition}`、`peak_date_all / peak_value`（全期最高）、`drawdown_from_peak_at_end_pct`（期末距全期高点）、`back_above_start_date`（跌破期初后首次回到期初之上的日期）、`yearly_return_pct{年: %}`（日历年）、`partial_years{年: 说明}`（首尾不完整年）、`full_years / n_full_years / n_positive_full_years`（"N 年里 K 年上涨"只用这几个）、`best_year / worst_year`（只在完整年里挑）、`best_day / worst_day`；有基准时还有 `beta`、`return_corr_vs_bench`、`excess_total_return_pp`、`excess_cagr_pp`。百分比都是 1 位小数，照抄。
- **"收复 / 恢复"三个数不能混叫**（`notes.recovery`）：`max_drawdown.months_trough_to_peak`（谷底→回到回撤前高点）、`common_window.per_asset[*].months_window_end_to_start_level`（危机窗口末→回到危机前价位）、`back_above_start_date`（回到期初价位）。报告全文只用一种并在第一次出现时说清定义；要用两种就各起名字（"收复前高用时""回到危机前价位用时"）。
- `ranks.by_total_return / by_cagr / by_ann_vol / by_sharpe / by_max_drawdown`：`[{rank, asset, value}]`，名次只从这里取。**禁止按价格高低给标的排位**。
- `return_correlation{columns, matrix, pairs_sorted[]}`：逐期收益率的 Pearson 矩阵，**报告里的相关性热力图、"同涨同跌 / 联动 / 分散"结论只用这份**。措辞：|r| ≥ 0.7 "几乎同步涨跌"，0.4–0.7 "往往同向但例外不少"，< 0.4 "关系不大"。
- `price_correlation`：价格水平相关，带 `warning`，只用来对照说明伪相关，**不进报告**。
- `common_window`：基准（没有基准时取回撤最深的标的）最大回撤的峰→谷窗口内，各标的的窗口前涨幅（`pre_window_return_pct`，数据起点→窗口起点，"危机前涨了多少"）、窗口内跌幅（`return_pct`）、窗口内最低点（`min_in_window_pct`）、回到窗口起点价位的日期与月数（`back_to_window_start_level_date` / `months_window_end_to_start_level`）——"同一场危机里谁跌得少、谁爬得快、谁危机前涨得多"都用它，不要各标的各取各的峰谷再比，更不要凭印象写"它危机前涨得最少"。
- `windows[]`：`--window` 指定窗口的同样字段。
- `partial_periods[]`：首末月不完整的说明。**终值和总收益仍用最后一个交易日**，数据说明写"末月只有 N 个交易日，按月比较时不算完整月"，不要写"已剔除"却又在正文用了它的值。
- `charts`：`index_monthly`（月末指数多系列，基期 = 首行）、`total_return_bars`、`max_drawdown_bars`、`ann_vol_bars`、`risk_return_scatter`（x 波动 y 年化收益）、`yearly_return`（分组柱）、`return_correlation_heatmap`。可直接按 (标签, 值) 抄进 `facts.charts`，核对时能在本 JSON 里找到。
- `notes`：复权 / 指数量纲 / 相关口径 / 基期 / 基准 / 因果 / 频率 七条限定，**每条都要体现到报告**：
  - 表里只有价格，判断不了是否复权含分红——写"回报按表中价格计算，是否含分红未知"，不写"没算分红"也不写"含分红"。
  - 指数值无量纲：正文 / 图上写"指数 745"，禁止写"745 美元"；facts 键名用 `_idx` / `_usd` 后缀区分，两种值不混进同一条迷你图。
  - 基准是指数不是可买卖的标的；多数价格指数不含分红，个股若是复权价，"跑赢大盘"会被放大，正文点一句。
  - 收复快慢 / 波动大小 / 长期回报只是同时出现，不写"决定 / 导致"；写之前看 ranks 有没有反例。
- `next[]`：后续命令（相关、走势图、异常、变点），路径已填好。

## 报告里怎么用（第二步规划 → 第四步写作）

价格数据的深度阶梯替代人口 / 销售那套"占比 / 贡献分解"：

| 级别 | 回答的问题 | 取数 |
| --- | --- | --- |
| L1 全貌 | 各标的全期涨了多少、年化多少、谁领先 | `per_asset.total_return_pct / cagr_pct`、`ranks.by_total_return`、`charts.index_monthly` |
| L2 风险 | 波动多大、最深跌多少、跌了多久爬回来 | `ann_vol_pct`、`max_drawdown`、`charts.max_drawdown_bars` |
| L3 来源 | 领先是哪几年挣出来的；相对大盘的超额有多少 | `yearly_return_pct`、`best_year / worst_year`、`excess_total_return_pp / excess_cagr_pp`、`beta` |
| L4 转折 | 全期高点在哪、现在离高点多远、同一场危机谁抗跌 | `peak_date_all`、`drawdown_from_peak_at_end_pct`、`common_window`、`--changepoint`（在指数或单标的价格上） |
| L5 联动 | 谁和谁同涨同跌、谁跟大盘最紧 | `return_correlation`（**不是** price_correlation） |
| L6 含义 | 风险收益比、值得继续跟踪什么 | `sharpe`、`charts.risk_return_scatter`；不做价格预测 |

`--contribution / --mix / --pareto / --share` 对价格序列不成立（价格不可加），不要跑；`data_insights.py` 的 `core` 在价格宽表上会产出大量"量级不同 / 价格相关"的噪声洞察，改为在 `<stem>.returns.csv` 上跑 `--modules core,finance --value-col <主标的>`，或直接以本脚本输出为主骨架。
