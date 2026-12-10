# 算法目录（algorithms/INDEX.md）

本目录（`<Base directory>/templates/algorithms/`）放全部分析脚本（`data_*.py`、`chart_data.py` 及共用的 `result_store.py` / `stats_util.py`）和它们的参数、示例、输出字段说明，按脚本分 md 文件，**按需读取**：
第二步规划只用 SKILL.md 里的「算法目录」（名字 + 用途）；第三步跑某个算法之前，再来这里取它的参数、示例和输出字段。
不要整本读，不要凭记忆猜参数。

## 怎么读（一次读齐本次要跑的几个）

```bash
# 打印多个算法的说明：参数名去掉 --，子命令直接写名字，可混写
python3 "<Base directory>/templates/algorithms/lookup.py" rate changepoint contribution mix panel
python3 "<Base directory>/templates/algorithms/lookup.py" timeseries          # 整个脚本（文件名见下表「说明」列）
python3 "<Base directory>/templates/algorithms/lookup.py" eval:compare         # 同名算法限定脚本
python3 "<Base directory>/templates/algorithms/lookup.py" --list               # 全部可查名字
python3 "<Base directory>/templates/algorithms/lookup.py" --check-catalog      # 改脚本后跑：比对 SKILL.md 第二步算法目录、本目录表、脚本 argparse 三者是否一致
```

**目录必须和脚本同步**：第二步规划不调用工具，模型能看到的算法只有 SKILL.md 第二步「算法目录」那张表；脚本新增 / 改名了模式而表没更新，规划阶段就永远选不到它。改任何 `data_*.py` / `chart_data.py` 之后都跑一次 `--check-catalog`，不一致会逐条列出。

也可以用 Read 工具直接读「说明」列的 md 文件（一个文件 = 一个脚本的全部算法）。

工具分工与公共约定：

- `data_import.py` — 加载（含 jsonl / 嵌套 JSON）/ schema / 场景检测 / 汇总行拆分
- `data_analyze.py` — 通用统计（describe / 时序 / 分组 / 相关 / 检验）+ 进阶方法（密度 / 聚类 / 降维 / 季节分解）+ 图表数据准备（箱线 / 词频 / 网络）
- `data_timeseries.py` — 时序专项（变点 / 同环比 / 异常 / 预测 / 日历 / 连涨跌 / 速度动态 / 滞后相关）
- `data_business.py` — 业务原语（贡献分解 / 结构效应 / 根因 / 集中度 / 排名 / RFM / 漏斗 / cohort / 金融 / 生存 / 对标 / 面板）
- `data_price.py` — 价格类序列（股价 / 指数 / 净值宽表）的口径转换：收益率 / 指数化 / 回撤 / 收益率相关 / β，落盘 `.returns.csv` 等供其他脚本使用；场景 `price_series` 必跑（见 `price.md`）
- `data_eval.py` — 评测原语；`data_ledger.py` — 账单 / 采购原语
- `data_insights.py` — 洞察提取统一入口（调度上面各库，输出统一 schema）
- `chart_data.py` — 图表数组生成（第三步 3c）；`report_check.py` — 核对（见 `templates/report_check_reference.md`）
- `result_store.py` / `stats_util.py` — 落盘与统计检验（各脚本共用，不直接调用）
- **结果存盘**：`data_import.py`（schema / split）和各分析脚本都支持 `--out <路径>`，每次运行把完整 JSON 写入文件（stderr 打印保存路径）；不给 `--out` 时存到 `./analysis/<脚本>_<模式>.json`，同一模式重跑会覆盖。约定所有结果放 `./analysis/`，`report_check.py --facts ./analysis` 整目录读入；`facts.json` 放工作目录下。
- **stdout 是折叠版**：长数组折叠（数值数组留前 6 项、对象数组留前 10 项，末尾一项写"…共 N 项"），字段名和嵌套结构完整保留，开头 `_stdout` 写明完整文件路径。看结构、定字段路径就看这份输出，不要再用 `python3 -c` 逐段打印 JSON 探路；要全量加 `--full`；取数值在事实脚本里读文件。说明文档和 stdout 字段名不一致时以 stdout 为准。
- **报错自纠**：列名写错、日期无法解析、参数取值不存在时，stdout 的 JSON 带 `error`（常附 `available_columns` / `available_values`）并非零退出，按提示改正重跑；`warnings` / `errors` / `note` / `caveat` 是对结果可靠性的限定，必须读。
- **抽样**：`--sample` 只有 `data_analyze.py` / `data_insights.py` 接受；`data_timeseries.py` / `data_business.py` / `data_ledger.py` 不接受；business 模块下 `data_insights.py` 自动忽略 `--sample`。

## 目录

| 算法 | 用途 | 关键参数 | 说明 |
| --- | --- | --- | --- |
| **data_import.py** | | | `import.md` |
| `preview` | 前 N 行样本，确认列名 | `<file> [--rows 5] [--encoding]` | import.md › CLI |
| `schema` | 列类型 / 空值 / 基础统计 + `scene`（场景）/ `quality`（质量体检）/ `structure`（粒度、冗余列、汇总行、对账） | `<file> [--sample 50000] [--out]` | import.md › schema |
| `split` | 拆出汇总行为明细 + 汇总两个文件，权威对账 `reconcile`、成套划分 `groupings`（每套划分另落盘 `<stem>.group_<名>.csv`，L2 / L3 直接在它上面跑） | `--col <实体列> --exclude-file aggs.txt [--grouping-file groups.json] [--value-col --date-col --total] --out` | import.md › split |
| `melt` | 截面宽表（`structure.wide_table`：一行 = 实体，每列 = 一个类别）转长表 CSV，输出各类别 / 头部实体合计与占比 | `--id-col <实体列> [--cols A,B,C] [--var-name 类别] [--value-name 数量] [--add-total] --out ./analysis/long.csv` | import.md › melt |
| `load_data` / `get_schema` | 自定义脚本加载数据 | `sample=`、`encoding=` | import.md › Python API |
| **data_analyze.py 常规** | | | `analyze.md` |
| `--describe` | 全列统计：分位 p1~p99、偏度、均值 vs 中位数、头部 10% 占比、空值 | — | analyze.md |
| `--timeseries` | 按期聚合（整数年份列自动按年） | `--date-col --value-col [--period M/Q/Y/W/D]` | analyze.md |
| `--groupby` | 分组 sum / mean / median / count、top N（默认按 sum 降序） | `--group-col --value-col [--top] [--sort sum\|mean\|median\|count\|group]` | analyze.md |
| `--correlation` | Pearson + Spearman 矩阵、强相关对、非线性对、`heatmap_data`；给 `--value-col` 只用这些列，不给则自动剔除 id / 年份 / 编码 / 常数列（`excluded_cols`） | `[--value-col …]` | analyze.md |
| `--row-share` | 截面宽表行构成：每行除以行合计得占比表 CSV + 行合计 + 按合计等频分档（`规模档`）、各档合并构成与最小 / 最大档差异；S3 `--cluster / --correlation` 与 S4 `--groupby --group-col 规模档` 在它的 CSV 上跑 | `--label-col [--value-col …] --out`；分档数 `--bins`（默认 4，0 不分档） | analyze.md |
| `--outliers` | Z-score 截面异常（需 scipy） | `--value-col` | analyze.md |
| `--distribution` | 分位数 + 直方图 | `--value-col` | analyze.md |
| `--group-test` | 组间显著性 + 效应量，按指标形态自动选 Welch t / Mann-Whitney / 两比例 z / ANOVA / Kruskal / 卡方 | `--group-col --value-col` | analyze.md |
| `--ks` | 两样本分布对比（两组或前后半段） | `--value-col` + `--group-col` 或 `--date-col` | analyze.md |
| `--crosstab` | 交叉卡方残差（哪些组合显著高 / 低） | `--dim-col ×2 [--value-col]` | analyze.md |
| `--boxplot` | 分组五数概括 + 离群点（§19 箱线图数据） | `--value-col --group-col [--max-groups 10]` | analyze.md |
| `--wordfreq` | 词频（§22 词云数据；jieba 缺失回退 n-gram） | `--text-col [--top 60]` | analyze.md |
| `--network` | 关系网络：节点 / 边 / 社区 / hub / 邻接矩阵（§23） | `--source-col --target-col [--weight-col --max-nodes 50]` | analyze.md |
| 库函数 | `groupby_agg` / `timeseries_agg` / `correlate` / `spearman` / `theil_sen` + 自定义脚本模板 | — | analyze.md › Python API |
| **data_analyze.py 进阶** | | | `advanced.md` |
| `--kde` | 核密度曲线（§12） | `--value-col …`（缺省前 4 个数值列） | advanced.md |
| `--cluster` | KMeans 分群（§13） | `--value-col ≥2 [--k 3 --label-col --tooltip-col --max-points]` | advanced.md |
| `--dbscan` | 密度聚类，识别噪声点与不规则簇 | `--value-col ≥2 [--eps 0.8 --min-samples 5 --label-col]` | advanced.md |
| `--pca` | PCA 投影散点 + 方差占比 / 载荷（§13 / §14） | `--value-col ≥2 [--k --label-col --tooltip-col]` | advanced.md |
| `--tsne` | t-SNE 投影散点（缺 sklearn 回退 PCA） | `--value-col ≥2 [--k --label-col --tooltip-col]` | advanced.md |
| `--decompose` | 趋势 / 季节 / 残差分解（§15） | `--value-col --date-col [--period-len 12]` | advanced.md |
| 库函数 | `kde_1d` / `kmeans` / `pca` / `tsne_embed` / `seasonal_decompose` / `dbscan` | numpy 数组入参 | advanced.md › Python API |
| **data_timeseries.py** | 共用 `--date-col --value-col --period --agg sum\|mean\|median\|count\|max\|min\|first\|last --where`；不接受 `--sample` | | `timeseries.md` |
| `--rate` | 速度动态：增速峰谷 / 最新值、谷底回升、逐期净变化、区间 CAGR、增速变点、增速图表数据 | `[--recent 5] [--where]` | timeseries.md |
| `--changepoint` | 变点与分段均值 / 斜率 | `[--max-changepoints 5]` | timeseries.md |
| `--anomaly` | 季节调整残差异常（单点异常）；自动剔除不完整首末期 | `[--period-len] [--keep-partial]` | timeseries.md |
| `--compare` | 同比 / 环比、转正转负拐点 | — | timeseries.md |
| `--forecast` | Holt-Winters 预测 + 朴素基线回测 | `[--horizon 6] [--period-len]` | timeseries.md |
| `--calendar` | 星期 / 旬 / 小时规律 | `--date-col [--value-col]`（日级明细 ≥28 天） | timeseries.md |
| `--streak` | 连涨连跌与随机期望对照 | — | timeseries.md |
| `--leadlag` | 滞后相关（一阶差分互相关，谁领先谁） | `--value-col-multi ×2 [--max-lag 12]` | timeseries.md |
| **data_business.py** | 不接受 `--sample`；指标 × 分组 × 时间通用 | | `business.md` |
| `--contribution` | 两期变化由谁贡献（瀑布图数据） | `--value-col --group-col --date-col [--compare-periods A,B \| --split-date] [--top]` | business.md |
| `--mix` | 结构效应分解：组内效应 vs 比重迁移（窗口缺省 = 增速期数一半，≤5；窗口 1 期不判显著性） | `--value-col --group-col --date-col [--period --window]` | business.md |
| `--rootcause` | Adtributor 多维根因 | `--value-col --dim-col ×≥2 --date-col [--compare-periods A,B]` | business.md |
| `--simpson` | Simpson 悖论检测 | `--value-col ×2 --group-col` | business.md |
| `--pareto` | 集中度：80/20、CR4、HHI、Gini、累计曲线 | `--value-col [--group-col]` | business.md |
| `--rankshift` | 排名变动与逐期排名（bump 图数据） | `--value-col --group-col --date-col` | business.md |
| `--rfm` | RFM 分群（需 numpy） | `--id-col --date-col --value-col [--k 4]` | business.md |
| `--funnel` | 漏斗转化与最差环节 | `--stage-col [--stages …] [--id-col]` | business.md |
| `--cohort` | 留存矩阵与平均留存曲线 | `--id-col --date-col [--period M]` | business.md |
| `--finance` | 收益 / 波动 / Sharpe / 回撤 / beta | `--value-col close [--date-col --bench-col --rf --freq]` | business.md |
| `--survival` | Kaplan-Meier 生存与风险峰值 | `--start-col --end-col` 或 `--duration-col --event-col` | business.md |
| `--benchmark` | 分层对标（同层内找系统性偏高 / 偏低） | `--value-col --group-col [--stratum-col]` | business.md |
| `--panel` | 面板：最新排名与集中度、增长领先 / 落后、峰值回落、超越、冲击、现成图表数据 | `--value-col --group-col --date-col [--top --recent]`（split 后明细） | business.md |
| **data_price.py** | 价格类序列（股价 / 指数 / 净值）一次算全正确口径：逐期收益率、指数化（基期 = 首行）、总收益 / 年化 / 波动 / Sharpe / 最大回撤与收复月数 / 全期高点 / 日历年收益 / β / 超额、**收益率相关矩阵**（价格水平相关只作对照、禁止进报告）、同一危机窗口各标的跌幅；落盘 `.returns.csv / .index.csv / .long.csv / .monthly.csv` 供后续脚本使用。场景 `price_series` 第一步之后必跑 | `<文件> [--date-col --cols --bench --rf --window 起,止]` | `price.md` |
| **data_eval.py** | 统一列参数 `--model-col --case-col --score-col --pass-col …` | | `eval.md` |
| `--overview` | 得分概览、通过率、门禁失败原因 | `--score-col --pass-col --model-col [--gate-reason-col]` | eval.md |
| `--compare` | 模型配对对比（win / tie / loss、Wilcoxon、McNemar、小样本降级） | `--model-col --case-col --score-col [--pass-col]` | eval.md |
| `--regression` | 版本回归四象限 + 桑基数据 | `--model-col --case-col --baseline --target --pass-col \| --score-col` | eval.md |
| `--dimensions` | 模型 × 维度短板矩阵 | `--dim-score-col ×n` 或 `--dim-col --score-col` | eval.md |
| `--difficulty` | case 难度分层、全挂 case、区分度 | `--case-col --score-col --model-col` | eval.md |
| `--agreement` | 评委一致性（κ / α）或单评委置信度分层 | `--case-col --rater-col --label-col` 或 `--label-col --confidence-col` | eval.md |
| `--stability` | 重复运行稳定性（volatile case） | `--model-col --case-col --score-col [--cv-threshold]` | eval.md |
| `--tradeoff` | 质量 × 成本帕累托前沿 | `--model-col --score-col --cost-col` | eval.md |
| `--tail` | 稀有类挖掘（含样本原文） | `--label-col --text-col [--id-col --tail-threshold]` | eval.md |
| `--ordinal` | 有序量表：负向率 / 加权指数 | `--ordinal-col --ordinal-levels [--group-col]` | eval.md |
| **data_ledger.py** | 共用 `--date-col --amount-col --merchant-col/--entity-col --direction-col …`；不接受 `--sample` | | `ledger.md` |
| `--categorize` | 商户清洗 + 类目归一（可自定义词典） | `[--category-col --category-dict]` | ledger.md |
| `--recurring` | 周期性扣款：订阅 / 房租 / 还款、下次扣款日、闲置订阅 | — | ledger.md |
| `--refunds` | 退款配对 + 疑似重复扣费 | `[--window-days 30] [--status-col]` | ledger.md |
| `--cashflow` | 按期收支结余率、必要支出占比、支付方式 | `[--period M]` | ledger.md |
| `--anomalies` | 大额 / 同商户高频 / 深夜 / 单日爆量 | — | ledger.md |
| `--apr` | 分期 / 贷款真实年化（不需要数据文件，文件参数写 `none`） | `--principal --periods` + `--payment \| --fee-rate \| --total-interest` | ledger.md |
| `--xirr` | 不规则现金流年化 | `[--final-value --asof]` | ledger.md |
| `--benford` | 首位数字检验（线索不是定性） | `[--min-amount 10]` | ledger.md |
| `--split-orders` | 拆单规避审批阈值 | `--threshold T [--window-days 3]` | ledger.md |
| `--price-variance` | 同品类采购价格方差与可省金额（上限估计） | `--item-col --price-col \| --qty-col [--tol 0.2]` | ledger.md |
| `--duplicate-payments` | 重复付款（同实体同金额 / 同票号） | `[--window-days 7] [--ref-col]` | ledger.md |
| `--aging` | 应付账龄与付款及时性 | `--invoice-date-col [--paid-date-col --due-col --terms-days --asof]` | ledger.md |
| `--period-end-spike` | 期末突击支出 | `[--period M --last-days 5]` | ledger.md |
| **data_insights.py** | 洞察提取统一入口 | `--modules core[,business,panel,finance,hr,eval,ledger,procurement,forecast]` + 各模块列参数 | `insights.md`（含各模块必给参数表、subtype 全表、输出字段） |
| **chart_data.py** | 图表数组生成，`--into ./facts.json --key <图名>` 直接写入（`--out` 是 `--into` 别名；不给 `--entity` = 全部实体；负值名单 `topn --sort abs_desc`） | `series / growth / share / index / waterfall / topn / catchup / composition / scatter`（后两个是截面图：构成 / 占比、两列散点） | `chart_data.md` |
