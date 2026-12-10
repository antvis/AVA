# 报告构件与图表速查（第四步写草稿前读；图表数据量上限第三步也要看）

本文件是 SKILL.md 第四步的展开：洞察 subtype → 首选构件、五种构件（Markdown / kpi-row / 迷你图 advminichart / advchart）的字段与规则、视觉编码、图表渲染速查、图表数据量上限。ECharts option 模板在 `chart_examples.md`。文件约 500 行，分两次 Read（limit 260、offset 260）读完。

## 图表数据量上限（第三步 3c 生成图表数组时就要控制）

图表数据过长会导致渲染拥挤、信息混乱，必须在计算时聚合或裁剪，控制在以下上限内：

| 图表类型            | 上限                            | 超出时的处理方式                                       |
| ------------------- | ------------------------------- | ------------------------------------------------------ |
| 折线图 / 排名折线图 | 100 个点                        | 降低粒度（日→周→月→季→年）                             |
| 柱状图              | 20 个分组                       | 取 top N，剩余合并为"其他"                             |
| 散点图              | 200 个数据点                    | 均匀抽样                                               |
| 矩形树图            | 50 个节点                       | 取 top N，合并尾部为"其他"                             |
| 旭日图              | 总节点 ≤ 50，**最外层 ≤ 12 个** | 最外层超出时合并小节点为"其他"（否则标签重叠）         |
| 热力图（分类）      | 15 × 15                         | 取最重要的维度子集                                     |
| 日历热力图          | 1 年（≤ 366 天）                | 按年拆分                                               |
| 饼图                | 8 个扇区                        | 取 top N，剩余合并为"其他"；占比 <1% 的扇区有 2 个以上时也合并成"其他（N 项）"，合并后的数据写进 facts.charts（见 ④「饼图小扇区」） |
| K 线图              | 120 根                          | 均匀抽样或缩短时间范围                                 |
| 主题河流图          | 10 个主题 × 50 期               | 合并小主题，降低时间粒度                               |
| 密度曲线（KDE）     | 网格 ≤ 60 个点                  | `kde.x`/`density` 等距抽样（脚本默认 128，渲染前抽样） |
| 聚类/降维散点       | 200 个点                        | 脚本 `--max-points` 已默认限 200，无需再裁剪           |
| 碎石图（scree）     | ≤ 10 个主成分                   | `scree_ratio` 只取前 10 项                             |
| 季节性分解面板      | 每联 ≤ 100 个点                 | 先按周/月降粒度或抽样，避免四联面板过密                |
| 箱线图              | 10 个分组                       | 脚本 `--max-groups` 已默认限 10（按中位数排序取前 10） |
| 堆叠/发散堆叠条形   | ≤ 10 类目 × ≤ 7 系列            | 类目取 top N；量级悬殊时拆图或改画占比                 |
| 桑基图              | 节点 ≤ 20                       | 合并小流向为"其他"                                     |
| 词云                | ≤ 100 词                        | `--wordfreq --top` 控制（默认 60）                     |
| 关系图（graph）     | 节点 ≤ 50（>30 建议矩阵）       | 脚本 `--max-nodes` 按强度截断；稠密图改邻接矩阵（§6）  |

## 洞察目录 → 构件映射（自动 + 场景 + 预测 + 进阶）

洞察分三个执行级别：**21 个 core 自动 subtype 必跑**（3b `data_insights.py` 产出，构成报告主骨架）；**场景档 / 预测档 subtype 按第二步规划的模块跑**（business/finance/hr/forecast）；**6 个进阶 subtype 可选**（cluster / dimensionality / seasonality / density / keyword_theme / network_structure，不启用就没有这条）。全部按统一 score 降序、按本表以 subtype 定构件（`viz_hint.chart` 只是原语提示，本表优先）；进阶洞察由你据 3a `data_analyze.py` 真实输出撰写（type/subtype/score/scope/summary/evidence/viz_hint 同构）。

| subtype                 | 来源                        | 首选构件（viz_hint，§=chart_examples）                           |
| ----------------------- | --------------------------- | ---------------------------------------------------------------- |
| `dominance`             | core                        | kpi-row 占比 + 饼图(pie)；行内迷你饼图 `minichart:`                     |
| `top2`                  | core                        | 柱图(bar) top1/2 高亮 + kpi-row                                  |
| `outlier`               | core                        | 散点(scatter) 标注 + kpi-row "是平均的几倍"；表格列 top-5        |
| `temporal_outlier`      | core                        | 折线(line) + markPoint 标注异常时段                              |
| `trend`                 | core                        | 折线(line) + markLine 趋势线 + markPoint 端点                    |
| `skewness` / `kurtosis` | core                        | 柱图分布 + kpi-row "一半不到 X" / "平均 Y"（不写中位数、偏度）    |
| `evenness`              | core                        | 柱图(齐高) + 文字"高度均匀"                                      |
| `bimodality`            | core                        | 密度曲线(§12) markLine 标两峰与谷底；有 `split_by` 时按该维度分组的双密度曲线 |
| `calendar_pattern`      | core                        | 按星期 / 旬 / 小时的日均柱图，峰谷高亮；小时 × 星期可画热力图(§6) |
| `correlation`           | core                        | 散点（正文用白话说"A 多的地方 B 也多"，不报 r 值）；≥4 数值列→**相关性热力图专用模板(§6b)**（固定 [-1,1]、只画下三角，`--correlation` 的 `heatmap_data` 直接可用），≤3 列只画 top 相关对散点 |
| `temporal_correlation`  | core                        | 双系列折线                                                       |
| `spearman_gap`          | core                        | 散点（离群实体高亮 + 标名）；正文按 `evidence.explanation` 用白话写：`outliers` → "按排名看两者很接近，只是少数几个特别高的实体打破了规律"，`nonlinear` → "A 越多 B 增加得越慢 / 越快"（写作规则 10） |
| `group_diff`            | core                        | 柱图两端高亮 + kpi-row 差值（比例差用百分点，偏态用中位数）及 95% 区间 |
| `cross_cell`            | core                        | 热力图(§6) 显著格子高亮                                          |
| `changepoint`           | core                        | 折线 + markLine 竖线标变点 + 分段均值标注                        |
| `period_compare`        | core                        | 柱图 yoy_pct（正红负绿，语义色见 ④）+ 折线 value 双轴；kpi-row 最新同比/环比 |
| `streak`                | core                        | 折线 + markArea 标连涨/连跌区间                                  |
| `rank_shift`            | core                        | bump 排名折线(§18)                                               |
| `distribution_shift`    | core                        | 双 KDE 密度曲线(§12) + kpi-row "典型水平从 X 变到 Y"             |
| `pareto`                | core                        | 帕累托柱线双轴 + kpi-row（前 N 个占多少、几个到 80%；不写 Gini）  |
| `contribution`          | business                    | **瀑布图(§17)** + kpi-row 两期总量/增速                          |
| `mix_effect`            | business                    | 正负双向条形（groups 的 within / mix）+ 各组两窗口增速对比；正文写 verdict，效应反向时点明 Simpson 型 |
| `root_cause`            | business                    | 横向条形（成员 EP）根因高亮                                      |
| `simpson`               | business                    | 分组着色散点 + 整体趋势线；正文必须提示悖论含义                  |
| `rfm_segment`           | business                    | 聚类散点(§13) + 分群 kpi-row                                     |
| `funnel`                | business                    | **漏斗图(§16)** + kpi-row 最差环节                               |
| `cohort_retention`      | business                    | 留存热力矩阵(§6) + 平均留存曲线                                  |
| `drawdown`              | finance                     | 净值/K线 + markArea 回撤区间 + kpi-row MDD                       |
| `volatility_regime`     | finance                     | 价格 + 滚动波动率双轴折线                                        |
| `risk_ratio`            | finance                     | K线(§5) 或净值曲线 + kpi-row（收益/波动/Sharpe/beta）            |
| `survival`              | hr                          | KM 阶梯折线 + hazard 柱状；kpi-row 峰值区间                      |
| `stratified_benchmark`  | hr                          | 分组条形 flagged 高亮 + kpi-row gap                              |
| `model_gap`             | eval                        | **堆叠条形 win/tie/loss(§20)** + kpi-row 均分差；top_gaps 条形   |
| `version_regression`    | eval                        | **桑基图(§21)**（sankey 字段直接可用）+ 回归 case 名单表格       |
| `dimension_weakness`    | eval                        | 模型×维度分组柱状（matrix 直接可用）；维度多→热力图(§6)          |
| `hard_case`             | eval                        | hardest 升序条形 + 全挂 case 表格；kpi-row 全挂数                |
| `rater_disagreement`    | eval                        | by_label 低置信占比条形 + kpi-row α/分歧率；抽查名单表格         |
| `unstable_case`         | eval                        | **箱线图(§19)** + volatile 组合明细表                            |
| `cost_quality`          | eval                        | 散点（x=成本 y=质量），前沿高亮、被支配实体标注                  |
| `rare_class`            | eval                        | 类别分布条形 + **稀有类样本表格（samples 原文逐条阅读归纳）**    |
| `recurring_charge`      | ledger                      | 月均等价条形（items）+ **下次扣款日期表格（next_due）**；kpi-row 月均负担/占比；silent_candidates 必须点名 |
| `duplicate_charge`      | ledger                      | 明细表格（duplicates / unmatched_refunds），不画图；kpi-row 涉及金额 |
| `cashflow_health`       | ledger                      | 收入/支出双柱 + 结余率折线双轴（series）；kpi-row 结余率/必要支出占比；类目饼图（by_category） |
| `spending_anomaly`      | ledger                      | 大额明细表格 + 单日支出折线 markPoint；深夜/高频用 kpi-row |
| `category_structure`    | ledger                      | 饼图(pie) categories + 各类目 top 商户；未分类占比高时提示补词典 |
| `benford_deviation`     | procurement                 | 首位数字观测 vs 期望双系列柱（digits）；正文必须写"是线索不是定性" |
| `split_order`           | procurement                 | 拆单组明细表格（groups）+ 按实体组数条形（top_entities） |
| `price_dispersion`      | procurement                 | 按品类单价箱线(§19) 或供应商中位价条形（items[].by_entity）；kpi-row 可省金额（标注"上限估计"） |
| `duplicate_payment`     | procurement                 | 明细表格（pairs / duplicate_refs）；kpi-row 涉及金额 |
| `overdue_payables`      | procurement                 | 账龄分桶柱（aging_buckets）+ 供应商逾期条形（by_entity）；kpi-row 逾期率/平均付款天数 |
| `period_end_spike`      | procurement                 | 各期"期末占比/均匀预期"比值柱 + markLine 1.5 倍参考线 |
| `panel_ranking`         | panel                       | 横向条形 top-N（新进者高亮）+ kpi-row 前 N 占比（首期 vs 最新期） |
| `panel_crossing`        | panel                       | 双系列折线（超越双方，**逐期全量**）+ markPoint 标超越期        |
| `panel_growth`          | panel                       | 横向条形（年均增速，最快 / 最慢各一组）；小基数实体单独说明      |
| `panel_peak`            | panel                       | 横向条形（较峰值回落 %，标注见顶期）+ kpi-row 低于峰值的实体数   |
| `panel_shock`           | panel                       | 小多图折线（每个实体一张，统一纵轴）或表格（实体 / 期 / 变化 / 常态） |
| `forecast`              | forecast                    | 历史实线 + 预测虚线 + 置信带（markArea）；kpi-row 下期预测       |
| `lead_lag`              | forecast                    | 双序列折线 + 文字标注领先期数                                    |
| `cluster`               | 进阶 `--cluster`/`--dbscan` | 各簇构成的 100% 堆叠条形（`profile[].feature_means`，簇名用 `suggested_name`）+ kpi-row 各簇个数（不放轮廓系数）；聚类散点(§13) 只在特征 ≤ 2 维或用户要求时画——PCA 坐标轴读者读不懂 |
| `dimensionality`        | 进阶 `--pca`/`--tsne`       | 2D 投影散点(§13)；碎石图(§14)仅需说明方差占比时才画              |
| `seasonality`           | 进阶 `--decompose`          | 季节性分解四联面板(§15)                                          |
| `density`               | 进阶 `--kde`                | 密度曲线(§12)；多作 skewness/outlier 增强                        |
| `keyword_theme`         | 进阶 `--wordfreq`           | 词云(§22)，words 字段直接可用；主题归纳配正文                    |
| `network_structure`     | 进阶 `--network`            | 关系图(§23，布局可切换) + 邻接矩阵(§6)；hub/社区 kpi-row         |

**evidence 直接驱动构件数值**（逐个取自 3a/3b 真实输出，禁止编造）：

- `dominance.evidence.top3` → 饼图 series.data / kpi-row 多卡片
- `trend.evidence.{slope, r_squared, pct_change, start_value, end_value}` → markLine + kpi-row 涨跌幅
- `outlier.evidence.top_outliers` → 散点 markPoint + 表格；`correlation.evidence.pearson_r` → 只决定正文措辞强弱（"几乎一定也多" / "往往也多但例外不少"），r 值本身不写进 kpi-row 或正文
- 进阶：`cluster.{cluster_sizes, silhouette}`、`pca.{points, scree_ratio}`、`decompose.{seasonal_strength, seasonal_index}`、`kde.{peak_x, bandwidth}`、`wordfreq.words`（→词云 series.data）、`network.{nodes, links, matrix, hubs, communities}`（→关系图/邻接矩阵）
- eval：`model_gap.evidence.pair.score.{win, tie, loss, mean_diff, top_gaps, caveat}` → 堆叠条形 + kpi-row；`version_regression.evidence.{sankey, quadrants}` → 桑基 + 回归名单；`unstable_case.evidence.volatile` → 箱线 + 明细表；`rare_class.evidence.rare[].samples` → 样本表格（**原文逐条阅读后归纳失败模式，这是纯统计做不到的部分**）；有 `caveat` 字段的洞察必须把 caveat 的含义写进正文

- **进阶 summary 模板（举例）**：`cluster` →「N 个样本按 {特征列} 大致分成 K 类：{suggested_name 1}（n 个，{distinguishing 的白话}）、{suggested_name 2}……，类和类之间分得比较清楚 / 边界不太清」——簇名取 `profile[].suggested_name`，不自己按总量起名，轮廓系数不写进正文；`seasonality` →「{列} 每 {period} 一个周期，季节性很明显 / 比较弱」（强度数值放数据说明）；`keyword_theme` →「负向评语集中在 {top 词} 三类主题」；`network_structure` →「{N} 个实体形成 {K} 个社区，{hub} 是最大枢纽」。

> **当进阶方法本身就是用户主请求时**（"帮我做聚类""降维看看分布""做季节性分解""画个词云""看下关系网络"）：让对应进阶洞察作报告主轴（置顶 / 给足够高 score），其余洞察退为佐证。

报告中的**一切数字**——正文、`kpi-row` 的 value/trend、`advminichart` 的 `data`/`labels`/`items` 数组、`advchart` 的 series data 数组——都必须来自 `facts.json` 或第三步的脚本输出，禁止凭数据结构估算或编造。要用的数字没有，就回 3c 在事实脚本里算出来。

**必须灵活混用以下五种构件，不要只用文本：** 报告的主体是图表 + 对图表的解读（见 `report_writing.md` 写作规则 4a），文字负责说"这张图说明什么"，不负责复述数字。

---

## ① Markdown 文字

叙述、解读、过渡。写法按 `report_writing.md`「报告文风约束」：短句、一句最多两个数字、一段 3–4 句、不出现统计术语，中学生能看懂。

---

## ①b 行内强调 `<xiaohu-mark>` —— 让没耐心的人扫一眼就拿到重点

写法：`<xiaohu-mark tone="…" size="…" fx="…">文字</xiaohu-mark>`，三个属性可以单用也可以组合，只认下面这些值（别的值、别的属性会被丢掉，一个有效属性都没有时只剩文字）：

| 属性 | 值 | 效果 | 用在哪 |
| --- | --- | --- | --- |
| `fx` | `highlight` | 荧光笔底色 | **每节最关键的那一句**洞察或结论，一节一句（最多两句） |
| `fx` | `underline` | 下划线 | 值得记住的知识点、定义、计算方式（"<xiaohu-mark fx="underline">同比是和去年同一段时间比</xiaohu-mark>"） |
| `tone` | `up` | 红色加粗 | 变大 / 增加 / 上涨的数字：`<xiaohu-mark tone="up">+12.4%</xiaohu-mark>` |
| `tone` | `down` | 绿色加粗 | 变小 / 减少 / 下跌的数字：`<xiaohu-mark tone="down">-3.1%</xiaohu-mark>` |
| `tone` | `accent` | 主色 | 提醒、转折、关键门槛与日期（"<xiaohu-mark tone="accent">但从 2023 年起掉头了</xiaohu-mark>"） |
| `tone` | `muted` | 灰色 | 补充说明、顺带一提的话 |
| `size` | `lg` | 大一号 | 全文最关键的 1–2 个数字（通常配 `tone`） |
| `size` | `sm` | 小一号 | 次要的注脚、补充 |

另外两种不用标签的强调：
- **加粗**：判断句、bullet 的引导词（`- **华东**：……`）、每节结尾的一句小结（`**涨的是价，不是量。**`）。
- **短段落 + 列表**：段落写短；同一层级的三四件事写成 bullet，不挤成一长段。

分寸：
- **涨跌数字一律带 tone**，红涨绿跌，和 kpi-row 的 `dir`、图上的正 / 负语义色同向；没有正负含义的数（件数、名次、占比本身）不上色。
- **一句话最多一种强调**；全文强调合计 15–30 处，平均每 2–3 行一处；**从头到尾都一样**——后半段（补充发现、结尾、数据说明前的含义段）最容易写成平铺直叙，同样要加粗引导词、标色、一句荧光笔。
- **不放进**标题（`#` / `##` / 图表的加粗标题行）、表格、代码块（kpi-row / advchart / advminichart 的 JSON）、断言注释；标签不跨行，开闭标签写在同一行。
- 标签里的数字照样被核对：`<xiaohu-mark tone="up">+12.4%</xiaohu-mark>` 和直接写 `+12.4%` 一样要来自 facts，断言注释照常写在句末标签外面。
- 组合示例：`<xiaohu-mark tone="up" size="lg">1.28 亿元</xiaohu-mark>`、`<xiaohu-mark tone="muted" size="sm">只算了线上订单</xiaohu-mark>`。

一节写出来大概是这样（图表、迷你图照常按 ②–④ 配）：

```markdown
## 1. 销售额创五年新高，但多出来的钱主要靠涨价

2025 年销售额 <xiaohu-mark tone="up" size="lg">1.28 亿元</xiaohu-mark>，是近五年最高。

- **金额**：比上年多了 <xiaohu-mark tone="up">+12.4%</xiaohu-mark>。
- **件数**：几乎没变，只多了 <xiaohu-mark tone="up">+0.8%</xiaohu-mark>。
- **单价**：<xiaohu-mark fx="underline">单价 = 销售额 ÷ 件数</xiaohu-mark>，今年每件贵了一成多。

<xiaohu-mark fx="highlight">钱多了，东西没多卖，多出来的主要是涨价带来的。</xiaohu-mark>

**涨的是价，不是量。**
```

---

## ② `kpi-row` — 数据指标卡片

可以展示 1 ～ 4 个核心数字，格式统一。语言标识符为 `kpi-row`，内容为 JSON 数组。
| 字段 | 规则 |
| ------- | ---------------------------------------------------- |
| `label` | 必填，不超过 10 字 |
| `value` | 必填，数字 + 单位，如 `"11.09 美元"`，禁止含解释文字 |
| `trend` | 可选，不超过 6 字，如 `"+23.5%"`、`"峰值月"` |
| `dir` | 可选，`"up"`（红）/ `"down"`（绿）/ `"neutral"`；卡片由渲染器固定红涨绿跌，图上同一数字的涨跌色要同向（正 = 红 `#fb8072`，负 = 绿 `#b3de69`） |
**使用场景** 关键数据指标的展示，涨跌幅度等。输出示例：

```kpi-row
[
  { "label": "起点股价",   "value": "11.09 美元", "trend": "1月1日", "dir": "neutral" },
  { "label": "终点股价",   "value": "11.13 美元", "trend": "+0.04", "dir": "up" },
  { "label": "区间涨幅",   "value": "+0.42%",     "trend": "+0.42%", "dir": "up" },
  { "label": "区间最高价", "value": "12.85 美元", "trend": "1月16日", "dir": "neutral" }
]
```

---

## ③ `advminichart` — 迷你图（块级围栏 / 行内 `minichart:`）

小型趋势 / 柱图 / 占比图，仅支持折线 / 柱状 / 饼图三种类型。**本文统一叫"迷你图"，构件名是 `advminichart`**；它只有一个渲染组件，但有两种写法，渲染端按写法识别：

| 写法 | 语法 | 渲染端怎么认 |
| --- | --- | --- |
| **行内**（嵌在标题行、bullet、句子里） | `` `minichart:{"type":...}` ``（单反引号） | 行内代码且**以 `minichart:` 开头**；前缀固定，写成 `` `advminichart:{...}` `` 不会渲染，会原样显示成代码 |
| **块级**（单独放在段落间） | ` ```advminichart ` 代码块（三反引号） | 围栏语言是 `advminichart` |

两种写法的 JSON 字段完全相同。下文说"行内迷你图"指第一种，说"advminichart 块"指第二种，泛指时说"迷你图（advminichart）"。

> **原则**：优先使用行内语法，让图表紧跟在标题或描述文字后面，不额外换行。

**何时用 `advminichart` 而不是 `advchart`：**

两者的区别是"传达多少信息"，不是"数据多少"。`advchart` 解释一整条重要洞察：独占一行、最显眼，读者停下来看它。迷你图是行内提醒"这句话有数据"：紧贴关键数，读者扫一眼就过去。

| 场景                                             | 组件             |
| ------------------------------------------------ | ---------------- |
| 开头结论区 / 结尾收束 / 补充发现里引用的关键数（"A、B 两类共占 71.7%"）| **advminichart**（画这几项 + 其他） |
| 数据简单，多阶段分析，每个阶段需要一个紧凑趋势图 | **advminichart** |
| 列表中每个条目需要配一个趋势/对比小图            | **advminichart** |
| 需要在文字中嵌入对比/占比图                      | **advminichart** |
| 信息量小的对比：单系列、≤ 3 个值（"A 2475 vs B 1507"）、没有标注要标 | **advminichart**（画成 advchart 核对报 `advchart_too_simple`） |
| 大段文字里的数字（结尾"意味着什么"、含义段、数据说明之前的总结段） | **advminichart**，紧跟那句话 |
| 一节的主结论：要看全部类目 / 全部期 / 多系列对比 | advchart         |
| 需要完整坐标轴、图例、标注（变点 / 异常 / 超越）、悬停 | advchart         |
| 主图下面紧跟的解读句                             | 不加迷你图（主图就在上面，重复） |

**同一组数据只画一遍**：迷你图画句子里的局部（主图里的一两个实体、两三项对比、一段区间），不把主图缩小再画一次；数值数组与某张 advchart 的系列完全相同时核对报 `chart_duplicate_data`。

---

**迷你图的数量有上限**：全文 advminichart + 行内 `minichart:` 合计 ≤ 10 处（核对报 `too_many_minicharts`），advchart ≤ 10 张（`too_many_charts`）。下面三种场景是"该配就配"，不是"每条都配"：同一组数据只画一遍，主图里已经画出来的实体、紧跟主图的解读句、只有两个数的句子都不再配迷你图；一节里的 bullet 超过 5 条时只给前 3 条配。20 多张图、四五组重复的报告，读者抓不到重点。

**⚠️ 适合用 `advminichart` 的场景：**

**① 多阶段时序分析** — 将整体时间范围拆分为若干阶段描述时，每个阶段标题行紧跟一个行内迷你折线图（阶段 ≤ 4 个）：

```
阶段一：XXX（时间范围）`minichart:{...}`
```

**② 多实体并列对比** — 用 bullet 列举多个实体（地区/品类/股票/部门等），且这些实体**没有在上方主图里画出来**时，每个 bullet 行内嵌一个行内迷你图（折线展示趋势，柱图展示结构，饼图展示占比）；主图已经画了它们就不配，直接写数字：

```
- 华东区 `minichart:{"type":"line","data":[...],"labels":[...],"color":"#fb8072"}`：收入占比最高，Q3 增速放缓
- 华南区 `minichart:{"type":"line","data":[...],"labels":[...],"color":"#80b1d3"}`：全年稳定增长，波动最小
```

（每条的 `color` = palette 里该实体的色，和 advchart 同色；不写会全部渲染成默认红。）

**③ Top-N / 排名列表** — 列出排名前 N 的实体时，排名本身用一张排序条形 advchart 画（不是每条一个迷你图）；只在正文另外点评其中一两个实体的走势时，给那一两条配行内迷你折线图：

```
1. 商品A（¥128万）`minichart:{"type":"bar","data":[82,95,128],"labels":["Q1","Q2","Q3"]}`
2. 商品B（¥96万）`minichart:{"type":"bar","data":[110,103,96],"labels":["Q1","Q2","Q3"]}`
```

**④ 趋势描述句** — 正文中出现"持续上升/下降/波动/增长/收缩"等趋势表述，且有 ≥ 3 个数据点支撑时，**必须**在该句末尾或该段首行追加行内迷你图佐证：

```
销售额自 Q1 起连续三季度增长，累计涨幅 47%。`minichart:{"type":"line","data":[82,103,128],"labels":["Q1","Q2","Q3"]}`
```

**⑤ 占比/构成说明** — 描述某个总量由多个部分构成时（如"其中华东占 42%、华南占 28%……"），**必须**在句末附一个行内迷你饼图：

```
收入主要来自三大区域：华东 42%、华南 28%、华北 18%。`minichart:{"type":"pie","items":[{"name":"华东","value":42},{"name":"华南","value":28},{"name":"华北","value":18},{"name":"其他","value":12}]}`
```

**⑥ 开头结论区 / 结尾收束里的关键数** — 离主图远的地方引用一个关键数（"A、B 两类共占总量 71.7%""前 10 个实体占 34.7%"），句末附一个只画这几项的迷你图，提醒读者这里有数据；画的是"这几项 + 其他"或"这两个实体"，不是主图的全貌：

```
从全部门店的数据看，**品类 A 和品类 B 是销量最大的两类，共占总量 71.7%**。`minichart:{"type":"pie","items":[{"name":"品类 A","value":41.2},{"name":"品类 B","value":30.5},{"name":"其他","value":28.3}]}`
```

（主图里已画过全部类型的构成，这里只画两类 + 其他，不是把主图缩小再放一次。这份报告没有正 / 负语义，palette 里品类 A = `#fb8072`、品类 B = `#80b1d3`，所以迷你饼图第 1 项品类 A、第 2 项品类 B，颜色和主图一致。）

**⚠️ 纵坐标对齐规则**：在同一组 bullet 中对**相同维度**数据绘制多个 `advminichart` 时（如各地区的月销售额走势、不同商品的价格趋势），必须为所有图表统一设置相同的 `yMin` / `yMax`。不对齐时各图的视觉高低仅反映自身数据的内部波动幅度，无法准确对比绝对大小与趋势差异。

**公共字段：**

| 字段    | 说明                                                                           |
| ------- | ------------------------------------------------------------------------------ |
| `type`  | 必填：`"line"` / `"bar"` / `"pie"`                                             |
| `color` | 折 / 柱图的颜色，**必填**：取草稿 `<!--palette-->` 里该实体 / 该语义的色值。不写时渲染器折线默认红 `#fb8072`、柱图默认蓝 `#80b1d3`，和 palette 对不上就是撞色 |
| `unit`  | 可选，数值单位，如 `"$"` `"万"` `"%"`                                          |
| `title` | 可选，图表说明文字，显示于图表左侧（背景色 `#eeecea`）。当图表含义不直观时使用 |

**折线图（line）字段：**

| 字段     | 说明                                                                 |
| -------- | -------------------------------------------------------------------- |
| `data`   | 必填，数字数组（≥2个点）                                             |
| `labels` | **强烈建议填写**，与 data 等长的横坐标标签（如日期），hover 时显示   |
| `yMin`   | 可选，纵坐标最小值。**同组同维度对比时，所有图表必须统一设置相同值** |
| `yMax`   | 可选，纵坐标最大值。**同组同维度对比时，所有图表必须统一设置相同值** |

> ⚠️ **不填 `labels` 时 tooltip 只能显示数值，无法显示横坐标（日期/时间/类目），建议始终填写。**

**柱状图（bar）字段：**

| 字段     | 说明                                                       |
| -------- | ---------------------------------------------------------- |
| `data`   | 必填，数字数组；可以是负数（降幅、亏损），负值从 0 基线向下画 |
| `labels` | 建议填写，与 data 等长的类目标签                           |
| `yMin`   | 可选，纵坐标最小值（默认取 0 与数据最小值中较小者）。**同组同维度对比时必须统一** |
| `yMax`   | 可选，纵坐标最大值。**同组同维度对比时必须统一**           |

**饼图（pie）字段：** `items` 必填，`[{name, value}]` 数组，≤5个；超过 5 项取前 4 项其余合并为「其他」，占比 <1% 的项有 2 个以上时同样并进「其他」（核对报 `pie_tiny_sectors` / `pie_too_many`）。**扇区颜色由渲染器按位置固定**：第 1 项红 `#fb8072`、第 2 项蓝 `#80b1d3`、第 3 项橙 `#fdb462`、第 4 项绿 `#b3de69`、第 5 项紫 `#bebada`，不能单独指定——所以 items 的顺序就是颜色，排法见下面「迷你图颜色跟 palette」。

**⚠️ 迷你图颜色跟 palette（和 advchart 同一套编码）：**

- **折线 / 柱图**：`color` 必填，= 该实体在 palette 里的色（advchart 里这个实体的 `series[].itemStyle.color`）；画总量 / 不属于某个实体的序列时用 palette 里的「总量」或「焦点」色；同一组 bullet 里每条的 `color` 各取自己实体的色，不要全用默认色。柱图只有一种色，画不了正负，涨跌对比用 advchart。
- **饼图**：颜色 = 位置，所以 items **按 palette 的色板顺序排**（palette 里 `#fb8072` 的实体放第 1 项、`#80b1d3` 的放第 2 项……），颜色就和 advchart 一致；「其他」放最后。做不到时（报告有正 / 负语义、实体色跳过了红绿，第 1 项会被涂成"正"的红）**不用迷你饼图画命名实体**，占比句改用迷你柱图（`color` = 焦点色，labels 写名称，正文写百分比）。
- 没有正 / 负语义的报告，palette 里实体色就按色板顺序 `#fb8072 → #80b1d3 → #fdb462 → #b3de69 → #bebada` 分配（主角第一色），迷你饼图、advchart 饼图、advchart 柱图三处自然一致。

---

**📌 多阶段时序分析标准写法**（每个阶段标题后直接嵌入 `minichart:`，**必须带 `labels`**）：

阶段一：横盘震荡（1月3日-1月8日，4个交易日）`minichart:{"type":"line","data":[11.09,11.15,11.22,11.31,11.18,11.33],"labels":["1/3","1/6","1/7","1/8","1/9","1/10"],"unit":"$"}`

股价在 11.09-11.33 美元 窄幅波动，涨跌幅均在 2% 以内。

阶段二：快速拉升（1月9日-1月10日，2个交易日）`minichart:{"type":"line","data":[11.31,12.25,12.83],"labels":["1/9","1/10","1/11"],"unit":"$"}`

两天累计涨幅 13.5%，成交量明显放大。

---

对应的 Markdown 写法（**`labels` 与 `data` 必须等长，用短格式日期如 `"1/3"`**）：

```markdown
阶段一：横盘震荡（1月3日-1月8日，4个交易日）`minichart:{"type":"line","data":[11.09,11.15,11.22,11.31,11.18,11.33],"labels":["1/3","1/6","1/7","1/8","1/9","1/10"],"unit":"$"}`

股价在 11.09-11.33 美元 窄幅波动，涨跌幅均在 2% 以内。

阶段二：快速拉升（1月9日-1月10日，2个交易日）`minichart:{"type":"line","data":[11.31,12.25,12.83],"labels":["1/9","1/10","1/11"],"unit":"$"}`

两天累计涨幅 13.5%，成交量明显放大。
```

---

## ④ `advchart` — ECharts 5.4 图表

`advchart` 代码块内容是**完整的 ECharts 5.4 option JSON**，渲染器 `JSON.parse` 后直接 `setOption`，不做任何转换。

**🚫 强制要求：JSON 内禁止出现 function / 箭头函数 / 任何 JS 代码（违反即图表渲染失败）**

渲染器用 `JSON.parse` 解析，function 不是合法 JSON——只要出现一处（最常见是 `"formatter": function(p) {...}`），整个图表直接报错无法渲染，用户会看到：

```
图表解析失败：Unexpected token 'u', ..."matter": function(p)"... is not valid JSON
```

formatter 一律用 ECharts 模板字符串（`"{b}: {c}"`），任何需要动态计算的展示逻辑都必须在第三步计算时预先算好、写进数据本身（如把名称+指标拼进 `name`），绝不写进 option。**每个 advchart 输出前自查一遍：全文不得含 `function`、`=>`、反引号或任何非 JSON 语法。**

**必须输出严格合法的 JSON：**

```
❌ "formatter": function(p) { return p.value }         ← 禁止 function/箭头函数
❌ "title": { "text": "股价走势" }                      ← 禁止 title 配置项（见下方标题规则）
❌ "legend": "bottom"                                   ← 配置项字段必须是对象，不能是字符串
❌ "markPoint": { "label": { "color": "#fb8072" } }    ← pin 背景色 = 系列色，label 同色则文字不可见
✅ "formatter": "{b}: {c}"                              ← 用 ECharts 模板字符串
✅ "legend": { "bottom": 0 }                            ← legend/tooltip/grid 等均写成对象
✅ "markPoint": { "label": { "color": "#fff" } }       ← markPoint label 必须用白色
```

formatter 模板变量：`"{b}"` 名称、`"{c}"` 数值、`"{d}"` 百分比。

**主题常量：**

```
色板：["#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#bebada"]（有正 / 负语义的报告里前者归正、#b3de69 归负，实体色用 #80b1d3 #fdb462 #bebada #8dd3c7 #fccde5）
Tooltip：appendToBody true（多系列 tooltip 比图高，挂到 body 才不被消息卡片裁掉）  backgroundColor "rgba(255,248,240,.97)"  borderColor "#E4C7AA"  textStyle.color "#2C2620"
坐标轴标签色：#5A4A3A    坐标轴名称色：#7A6A5A    分割线：color "#F0E8E0" type "dashed"
```

**⚠️ 图表标题规则（必须遵守）：**

**`advchart` 的 option JSON 里禁止出现顶层 `title` 配置项**——渲染容器高度有限，
title 会压住图例 / `yAxis.name` / 绘图区造成遮挡。但**每个图表仍然必须有标题**：
在图表代码块的**上一行**单独输出一行**加粗的 Markdown 文本**作为标题（如 `**收盘价走势**`、
`**各地区收入贡献分解**`），不可省略。能写成结论的图，标题直接写结论（`**西南区贡献了六成增量**` 优于 `**各地区贡献分解**`），读者只看标题也能抓住主线。标题行紧贴代码块（中间不空其他内容），
不占图表内部空间。gauge 的 `series[].title`（系列内刻度标签）不受此限。

**⚠️ 图例 / 绘图区遮挡（必须检查）：**

普通单 grid 图表的 `grid` 四边留白由渲染器按 legend/yAxis.name 自动接管，不必精确计算数值，但以下两条必须遵守（渲染器据此计算留白）：

- `legend` **优先放底部** `"legend": { "bottom": 0 }`，不要置顶。
- 底部有图例时**不要给 x 轴设居中 `name`**（会与图例叠在一起，如散点图"t-SNE 1"被图例压住），需要 x 轴名时用 `nameLocation:"end"`。

**带 `visualMap` 的图（热力图 §6/§6b、日历热力 §7）与多 grid 图（季节性分解 §15）渲染器不接管留白**，必须自己给足：`grid.top` 有 `yAxis.name` 时 ≥ 24；`grid.bottom` 底部有图例/visualMap 时 ≥ 72，照抄模板里的 grid 数值即可。

**⚠️ 散点 tooltip：显示「独特名称 + 关键数值」（避免空标题 / 乱码）：**
`trigger:"item"` 的 tooltip 标题取数据项的 `name`，散点裸 `[x,y]` 数组没有 name → 标题空。**聚类/投影散点务必传 `--label-col`**（名称列）；要展示指标再加 **`--tooltip-col`（可重复）**——脚本把名称+指标**拼成现成的 `name`**（如 `"印度 · 人口 14.1 · 增速 1.0"`），每点输出 `{ "name", "cluster", "value":[x,y] }`。tooltip 的 `formatter` **只用 `{a}`（簇名）+ `{b}`（点名）**：`"{a}<br/>{b}"`。
**严禁 `{@[n]}`**：inline 散点数据里 ECharts 不解析，会原样显示成 `{@[3]}`（这是 advchart 禁用 function 后取不到逐维值的坑）；**也禁用 `{c}`**（二维点渲染成 `"x,y"` 整个数组，出 `5.9,9%` 这种乱码）。要多展示指标就多传 `--tooltip-col`，不要在 formatter 里取维度。簇心 series 设 `"tooltip": {"show": false}`。

**⚠️ 视觉编码一致性（全报告强制）：**

读者是靠"颜色 = 谁 / 什么含义"来跨图阅读的，一份报告只能有一套编码。写草稿前先定好，写进草稿首行的 `<!--palette {...}-->` 注释，全文照此取色：

- **实体色**：同一实体（公司、品类、地区、股票等）在所有 `advchart`、迷你图（advminichart）里始终同一颜色；advminichart 折 / 柱图的 `color` 必填 = 该实体在 advchart 里 `series[].itemStyle.color`（不写会落到渲染器默认色：折线红、柱图蓝）。迷你饼图的扇区色由位置固定（第 1–5 项依次 `#fb8072 #80b1d3 #fdb462 #b3de69 #bebada`），items 按 palette 色序排列才能和 advchart 一致，排不出来就不用迷你饼图画命名实体（见 ③「迷你图颜色跟 palette」）。按主线重要度分配色板顺序（主角用第一色），一张图里同时出现的实体 ≤ 5 个用色板，更多的非焦点实体统一用背景灰。
- **语义色**：正 / 上涨 / 高于基准 = `#fb8072`，负 / 下跌 / 低于基准 = `#b3de69`（kpi-row 卡片由渲染器固定红涨绿跌，图上必须同向；相关性热力图的正负相关是例外，用 §6b 的红蓝渐变）；**焦点 = 主角实体自己的实体色**（不另设焦点色；排名 / 对比图里主角画成它的实体色、其余画背景灰 `#D9D2C9`），背景 / 其他 = `#D9D2C9`；参考线（平均、目标、变点）= `#7A6A5A` 虚线；预测 / 外推 = 与历史同色但 `lineStyle.type: "dashed"`，置信带同色低透明度。**把"表现最好 / 最抗跌"的那根柱涂成红 `#fb8072`、其余涂绿 `#b3de69` 是反的**：红绿只表示数值的正负 / 涨跌，不表示好坏，一张柱图里要突出某个实体只能用它的实体色 + 其余灰。
- **严禁撞色：一个色值在一份报告里只有一个含义**。palette 表里每个色值只出现一次。分配顺序：① 报告里有正 / 负语义（kpi-row 的 `dir`、同比 / 环比柱、涨跌、瀑布图）时，`#fb8072` / `#b3de69` 固定给正 / 负，**实体色从色板里跳过这两个**，按 `#80b1d3 → #fdb462 → #bebada → #8dd3c7 → #fccde5` 取；焦点 = 主角实体自己的颜色（在排名 / 对比图里把主角画成它的实体色、其余画背景灰），不另用红；② 报告里完全没有正 / 负语义（纯结构、排名、分布）时，`#fb8072` 可以当第一实体色**或**焦点色，二选一，不能两者都是；③ 相关性热力图的红蓝渐变（§6b）是色阶不是编码，不计入。撞色了就改实体色，不改语义色（语义色和 kpi-row 卡片绑定，改不了）。
- **顺序与形式**：同一批类目在各图里的顺序一致（都按同一期的大小排，或都按时间）；图例顺序 = 系列顺序 = 正文提到的顺序；同一指标在各图里的单位、小数位一致；同一类比较用同一种图型（排名都用排序横向条形，走势都用折线），不要一处条形一处饼图。
- **基准 / 对照系列用灰**：大盘指数、行业均值、全国合计这类对照系列画参考线色 `#7A6A5A` 虚线或背景灰 `#D9D2C9`，不占色板里的实体色（否则主次不分）。
- **不画双轴柱图，散点必带名字**：两个单位不同的指标分两张图或改哑铃 / 分组条形；散点每个实体一个系列（图例显示名）或 `label.show: true`，不画一个系列五个裸点。
- **饼图只画"部分 → 整体"**：各扇区相加要是一个有意义的总量（份额、金额构成、件数构成）。期末指数、累计收益、增速、均值、价格、回撤这些量的饼图没有含义，核对报 `pie_not_composition`，改排序条形 / 迷你柱图。

```
❌ 报告前半段：Apple → "#fb8072"（红）；后半段：Apple → "#80b1d3"（蓝）
❌ advchart 柱图：华东 → 第一色；advminichart 折线：华东 → 第三色
❌ advchart 里华东 = "#80b1d3"，bullet 里华东的迷你折线没写 color（渲染成默认红）；迷你饼图把华东放第 2 项、华南放第 1 项（华南被涂成红）
❌ 第 2 张图涨幅为正画红色，第 5 张图涨幅为正画绿色；kpi-row 的 dir 与图上颜色反着来
❌ 华东 → "#fb8072"，同一份报告里同比柱的"上涨"也是 "#fb8072"：读者分不清红色是华东还是上涨
❌ 排名图里焦点实体用红 "#fb8072"，瀑布图里跌柱用绿、涨柱用红：红既是焦点又是上涨
✅ 有正负语义的报告：正="#fb8072" 负="#b3de69"；Apple="#80b1d3" Google="#fdb462" Microsoft="#bebada"；焦点=Apple 色
✅ 没有正负语义的报告：Apple="#fb8072" Google="#80b1d3" Microsoft="#fdb462"，焦点 = 主角 Apple 本身的红
✅ advminichart 的 color 字段与同实体在 advchart series[].itemStyle.color 保持相同
```

**⚠️ 强调关键信息（每张主图至少一处，至多三处）：**

图的标题说了什么，图上就要把那个点标出来，读者不用自己找。手段按要强调的对象选，片段见 `chart_examples.md` 的「强调片段」：

| 要强调的 | 用 |
| --- | --- |
| 某一期的峰 / 谷 / 异常 / 超越点 | `markPoint`（坐标取该期真实值，label 白字，文字写事件：`"2021 超越"`） |
| 平均线、目标 / 阈值线、变点、基准期 | `markLine`（只用 `yAxis` / `xAxis` 显式数值，取自 facts；禁止 `type: "average"`——Top-N 图上算出来的是前 N 均值；label 写口径：`"全部 N 个实体的均值 X"`） |
| 连涨 / 连跌区间、回撤、预测区间、政策期 | `markArea`（半透明，不盖住数据） |
| 排名 / 对比里的焦点实体 | 该数据项 `itemStyle.color` 用焦点色，其余 `#D9D2C9`；或焦点系列加粗 `lineStyle.width: 3`、其余 1.5 并降透明度 |
| 饼图里要说的那一块 | 该项 `selected: true` 或焦点色，其余用色板后几位 |
| 热力图里显著的格子 | 正文点名坐标，格子 `itemStyle.borderColor` 换成深色描边 |

规则：一张图只强调标题那一件事（最多三处标注），不把每个峰谷都标上；标注文字写**含义**而不是重复数值（数值 tooltip 里有）；标注坐标必须是该系列那一期的真实值（核对查 markPoint）；没有强调的"全灰 / 全同色"主图先补标注再核对。

**⚠️ 饼图小扇区与热力图轴标签：**

- **饼图小扇区**：第三步做饼图数据时，占比 <1% 的项有 2 个以上就合并成一项「其他（N 项）」，合并后的 (名称, 数值) 写进 `facts.charts`，正文一句话点名其中值得说的那个；8 个以上扇区先取前 N 名再合并。只有一个小扇区、且它本身就是要讲的点（"X 只占 0.3%"）时保留，用焦点色 + 数据标签，必要时改用排序条形更清楚。迷你饼图 ≤ 5 项同理。核对报 `pie_tiny_sectors` / `pie_too_many`。
- **热力图轴标签**：`series.data` 是 `[x索引, y索引, 值]`，索引按轴 `data` 的顺序从 0 数，yAxis 第 0 项在底部；轴标签的数量、顺序必须和矩阵一致——相关性热力图的两轴都照抄 `--correlation` 输出的 `columns`，本地化时按位置逐个换名，不增删、不重排；要去掉某列就回第三步重跑（脚本已自动剔除 id / 编号 / 年份列，见 `excluded_cols`），不要手删轴标签而留着原来的 `heatmap_data`。两轴都加 `"axisLabel": {"interval": 0}`，否则类目多时 ECharts 会隔项隐藏标签，看起来像错位；列名长就 `rotate: 45` 并加大 `grid.bottom`。核对报 `heatmap_index_out_of_range` / `heatmap_axis_mismatch` / `heatmap_axis_duplicate` / `heatmap_id_column`。

**各类型完整示例 `<Base directory>/templates/chart_examples.md`**

完整的 ECharts 5.4 option JSON 模板共 **24 个**（§1-§11：折线 / 柱状 / 散点 / 饼 / K 线 / 热力 / 日历热力 / 旭日 / 矩形树图 / 仪表盘 / 主题河流；§6b 相关性热力图；§12-§23：密度曲线 / 聚类散点 / 碎石图 / 季节性分解面板 / 漏斗 / 瀑布 / bump 排名折线 / 箱线 / 堆叠条形 / 桑基 / 词云 / 关系图；外加 markPoint 片段）。**漏斗 / 瀑布 / 桑基 / 箱线 / 词云等模板都在这个文件里，禁止自己凭记忆编 option**。需要复用时用 Read 工具**按需分页查看对应章节**（不要 cat 整个文件灌进上下文）：

```
Read <Base directory>/templates/chart_examples.md 的对应 § 章节
```

## 图表渲染速查（按 viz_hint.chart 查数据形态与 y 轴策略；subtype→chart 见本文件「洞察目录 → 构件映射」）

| viz_hint.chart | 数据形态                            | y 轴策略                                    |
| -------------- | ----------------------------------- | ------------------------------------------- |
| `line`         | 时序（≤100 点）                     | `min=floor(min×0.95)`，`max=ceil(max×1.05)` |
| `bar`          | 分组截面（≤20 组）                  | `min=0`，`max=ceil(max×1.1)`                |
| `scatter`      | 二维数值对（≤200 点）               | 双轴 `scale: true`                          |
| `pie`          | 分组占比（≤8 扇区；≥2 个 <1% 的扇区合并为「其他」） | —                                           |
| `candlestick`  | 时序 OHLC [open,close,low,high]     | `scale: true`                               |
| `heatmap`      | 矩阵 / 二维分类（15×15 以内）；data 用轴索引 `[x, y, 值]`，轴标签与矩阵维度一一对应 | 用 visualMap；两轴 `axisLabel.interval: 0` |
| `calendar`     | 日度时序单年（≤366 天）             | 用 visualMap                                |
| `sunburst`     | 层级占比（总节点 ≤50，最外层 ≤12）  | —                                           |
| `treemap`      | 层级占比（总节点 ≤50）              | —                                           |
| `gauge`        | 单一完成率（单值 0-100）            | —                                           |
| `themeRiver`   | 多主题时序堆叠（10 主题 × 50 期）   | 用 singleAxis time                          |
| `funnel`       | 有序阶段计数（≤8 层）               | —（§16，`sort:"none"` 保持业务顺序）        |
| 瀑布图         | 贡献分解（期初+成员Δ+期末，≤12 根） | `min=0`；透明占位柱实现（§17）              |
| bump 排名折线  | 逐期排名（≤8 实体 × ≤20 期）        | `inverse:true`，`min=1`（§18）              |
| `boxplot`      | 分组五数概括+离群点（≤10 组）       | `scale: true`（§19，数据必须预算）          |
| 堆叠/发散条形  | 构成对比（≤10 类目 × ≤7 系列）      | 同 `stack` 值才堆叠；发散=负值向左（§20）   |
| `sankey`       | 流向迁移（节点 ≤20，无环）          | —（§21，无 grid/轴）                        |
| `wordCloud`    | 词频（≤100 词，`--wordfreq` 产出）  | —（§22，颜色写进数据项 textStyle）          |
| `graph`        | 关系网络（节点 ≤50）                | —（§23，nodes 保留 hx/hy 供布局切换）       |
| 相关性热力图   | 相关矩阵（`heatmap_data` 下三角；轴 = `columns`，脚本已剔除 id / 年份列，见 `excluded_cols`） | visualMap 固定 [-1,1]（§6b）                |

> 进阶可选洞察的 viz_hint（`cluster_scatter` / `scree` / `decompose` / `density`）复用上表 `line`/`bar`/`scatter` 原语，模板见 chart_examples.md §12-15；漏斗/瀑布/bump 模板见 §16-18；箱线/堆叠/桑基/词云/关系图见 §19-23。

**数据量上限见本文件第一节「图表数据量上限」（超出必须在第三步聚合 / 抽样）。**

---
