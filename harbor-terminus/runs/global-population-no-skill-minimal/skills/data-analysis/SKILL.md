---
name: data-analysis
description: |
  数据分析、数据可视化、分析报告生成。对话中只要存在数据文件（CSV/Excel/JSON/JSONL/TSV，本轮附带或此前任意一轮上传过），或用户带有任何分析/探查意图——哪怕只说"帮我分析一下"、"看看这个数据"，或上传数据文件不配任何文字——就**必须调用本技能**。**禁止绕过本技能自行读文件、写脚本做分析**：那会跳过分析流水线，产出没有可视化图表、没有洞察结构的裸文本报告，属于错误行为。

  Use this skill whenever the user asks ANY analytical or exploratory question about a data (CSV, Excel, JSON, TSV). The file may be attached to the current message OR uploaded in a previous turn of the conversation — both cases trigger this skill. ALWAYS invoke this skill FIRST, BEFORE reading the data file or writing any analysis code yourself. Reading the file and doing your own ad-hoc analysis instead of invoking this skill is a mistake.

  **PRIMARY TRIGGER（最敏感、优先判定，宁触发勿漏判）**：只要**①对话中存在数据文件**（本轮附带或此前任意一轮上传过）**且②用户消息带有任何分析/探查意图**（分析、看看、统计、对比、趋势、规律、洞察、总结、解读、汇总、画图、做报告……），就触发本技能——无论分析对象写得多宽泛或多口语化："帮我分析这个数据 / 帮我分析一下 / 分析下这份表 / 帮我分析销售情况 / 看看这个数据 / 这数据怎么样 / 帮我统计下 / 帮我总结下这份数据"。判定只看"有没有数据 + 想不想了解数据"，不要求用户说出具体指标。

  TRIGGER EXAMPLES: 上传 .csv/.xlsx/.json/.jsonl 并说"帮我分析一下 / 有没有异常数据 / 这份数据说明了什么 / 帮我做个报告 / 找出规律"；"最高的是哪条 / 平均值是多少 / 趋势怎么样"；股价 / 销售 / 用户 / 订单 / 财务 / 日志数据的任何问题；个人账单 / 支付流水 / 采购付款（"我每个月花在哪 / 有哪些订阅在自动扣费 / 有没有重复扣款 / 这个分期实际利率多少 / 哪些供应商在拆单 / 账期逾期情况"）；上传文件不配文字（视为"请分析这份数据"）；评测 / benchmark 结果（critic.json / results.jsonl："哪个模型更好 / 对比两个版本 / 回归了哪些 case / 标注质量怎么样"）；多轮：此前上传过文件、本轮是追问（"再看看各地区对比 / 换个角度 / 把上面的数据做成图表 / IBM 走势如何 / 华东区的情况 / Top5 是哪些"）。

  DO NOT trigger for: 纯文件格式转换、移动 / 复制文件、不带分析意图的改单元格；分析对象是代码 / 文章正文 / 图片等**非表格数据**。

  两种模式只差在"报告出来前要不要走第四步的草稿落盘 + 脚本核对"：**普通模式**走完整五步流水线；**快速模式**一、二、三步（导入、规划、计算 + 洞察 + 事实清单）与普通模式一模一样，只是不执行第四步，第三步之后直接把报告输出到对话，不落 md 文件。只有用户输入里原文写了"快速模式"或"普通模式"才免问，否则首次分析的第一步必须用 AskUserQuestion 问用户选哪种，默认选项是快速模式。
allowed-tools: Bash, Read, Write, AskUserQuestion
---

# 数据分析

根据用户需求分析数据文件，输出带可视化图表、以洞察为骨架的分析报告。完整流水线：导入（含场景与汇总行检测）→ 规划（深度阶梯 L1–L6）→ 计算 + 洞察 + 事实清单 → 写草稿并用脚本核对 → 输出报告。快速模式：前三步相同 → 跳过草稿 + 核对 → 直接输出报告（见「模式」和「快速模式流水线」）。用户没明确指定模式就先用 AskUserQuestion 问。

**本文件要一次读完再开始；Read 工具若提示截断，必须用 offset 续读到末尾——第四、五步的规则在后半部分，没读到就会写出不合格的报告。**

## 路径约定

- **`<Base directory>`**：本 SKILL.md 所在目录。分析脚本和算法说明在 `<Base directory>/templates/algorithms/`（目录 `INDEX.md`，查询 `lookup.py`），核对脚本 `report_check.py`、写作规范 `report_writing.md`、构件说明 `report_components.md`、ECharts 模板 `chart_examples.md` 在 `<Base directory>/templates/`。
- 所有 `<Base directory>/templates/xxx` 执行前替换成真实绝对路径，Bash 里加双引号；Python 里 `sys.path.insert(0, '<Base directory>/templates/algorithms')`。直接从技能目录调用脚本，不复制到工作区。
- 自己写的事实脚本、中间 JSON（`split.json`、`panel.json`、`facts.json`……）落在当前工作目录；脚本输出统一 `--out ./analysis/<名字>.json`，`facts.json` 放工作目录。
- **上下文被压缩后要重新读**：算法说明、写作规范、图表模板都是按需读进来的，长对话里会被摘要掉。再要跑某个算法、写某张图、写草稿时，当前上下文里没有原文就当没读过，先 `lookup.py` / Read 再动手，不凭摘要或记忆补参数、拼 option。本文件被压缩掉时重新 Read 它。

## 先判断：首次分析，还是对已有报告的追问 / 修改

**本轮之前这个对话里已经输出过一份 `xiaohu-report` 报告**（上下文里有 `xiaohu-report-start` 块，或工作目录里已有 `report_draft.md` + `facts.json`），而用户这轮是在**追问、质疑、要求修改或补充**（"为什么 X 会降""这张图换成柱图""把华东也加进去""第三条结论有问题""再看看各地区的对比""Top5 是哪些"），就是**追问 / 修改模式**：不重跑五步流水线、不重新输出整份报告，按「报告输出后的修改 / 补充请求」只做增量、**只输出改动或新增的那部分**。判断标准只有一个：用户要的东西，是不是在已有报告的基础上多一块 / 改一块。是，就走追问模式；用户明确说"重新生成整份报告""换一份数据重新分析"、或上传了新的数据文件，才是首次分析。拿不准时按追问模式处理——多输出一份完整报告的代价（几分钟 + 读者重新找改动）远大于少输出一段。

## 模式：普通模式与快速模式

首次分析有两种模式。两者的分析深度、数据计算完全一样，差别只在**报告出来之前要不要经过第四步"写草稿 + 脚本核对"**。**判定模式是流水线之前的第一件事**，在任何工具调用（包括第一步的导入）之前完成：

| 模式 | 流程 | 适合 |
| --- | --- | --- |
| **普通模式**（完整五步） | 一至五步全跑：导入 → 规划 → 计算 + 洞察 → 草稿 + 核对 → 输出 | 要拿来汇报、决策，每个数字都要经过计算和脚本核对；耗时较长 |
| **快速模式**（默认） | 一、二、三步与普通模式一模一样，**不执行第四步**（不写 md 草稿、不跑核对脚本），第三步之后直接把报告输出到对话（见「快速模式流水线」） | 要快点拿到结果，数字有脚本计算依据即可，可接受没有逐数核对 |

**判定规则（按顺序）**：

1. 用户输入里原文出现 **"快速模式"** 四个字——就是快速模式，不问。
2. 用户输入里原文出现 **"普通模式"** 四个字（旧叫法"检查模式"同样算）——就是普通模式，不问。
3. 两者都没有，**必须先用 AskUserQuestion 问用户选哪种模式，拿到答案才能开始第一步**。能免问的只有上面两个带"模式"二字的说法；"快速分析 / 快速看一下 / 速览 / fast / 检查一下 / 核对一下 / 深入分析 / 详细分析 / 完整分析"这些都**不算**明确指定，照样要问。"帮我分析一下""看看这个数据""上传文件不配文字"更要问。不要自己替用户默认，也不要因为"数据很小 / 需求很简单"跳过询问。问题只问这一个，固定两个选项：

   - 问题：`这份数据你想怎么分析？`（header 写"分析模式"）
   - 选项 1（默认，放第一位）：`快速模式（推荐）` — 描述："计算步骤相同，但跳过草稿核对，算完直接输出报告，更快，数字未经逐条核对"
   - 选项 2：`普通模式` — 描述："报告输出前先做统计计算和逐数核对，每个数字都有脚本依据，耗时较长"

   用户选了哪个就按哪个走；用户在"其他"里自己写的话，含"快速"按快速模式、含"普通 / 检查 / 核对 / 完整"按普通模式，判不出就再问一次。

首次分析定下的模式在之后的追问里**默认继承**，不再问；只有用户原文写了"快速模式 / 普通模式"或要求"重选模式"才换（细则见「报告输出后的追问 / 修改 / 补充」）。快速模式在回复开头的启动标记后面加一句：**（快速模式：不做统计计算与逐数核对）**。

## 分析工作流水线（首次分析，普通模式）

技能触发后，回复开头先输出启动标记（加粗）：**现在开始调用"数据分析"相关能力**，接着按「模式」一节判定模式（需要时 AskUserQuestion 询问），然后**严格按顺序执行五步**，不跳步、不重复、不并行：

1. **导入**【Bash】— `data_import.py preview / schema` 看列、场景、结构（汇总行）、质量；有汇总行再 `split` 拆出明细
2. **规划**【不调用工具】— 从要回答的问题出发，按深度阶梯 L1–L6 定"问题 → 算法"
3. **计算 + 洞察**【Bash】— `lookup.py` 读所选算法说明 → 3a 统计 → 3b `data_insights.py` → 3b+ 下钻 → 3c 事实清单 `facts.json`
4. **草稿 + 核对**【Write 一遍草稿，Edit 改，Bash 跑核对】— 动笔前**先读** `report_writing.md`、`report_components.md`、`chart_examples.md` 所需 §；`report_check.py --title` 核到 errors 为空、拿到 `check_line`
5. **输出**【无工具】— step-summary 之后**紧接**输出整份报告：`xiaohu-report-start` 块 → 核对通过的草稿正文（删掉四种注释）→ `xiaohu-report-end` 块 → 「建议的后续分析」；正文与草稿一字不差，不再 `cat` / Read 任何文件；格式是硬性要求

### step-summary

除第五步外，**每步完成立刻输出类型为 `step-summary` 的代码块**，没输出不得进入下一步（快速模式只有第一、二、三步）：

```step-summary
{"step": <编号>, "title": "<标题>", "body": "<详情，换行用 \\n>"}
```

各步 body 写什么见各步末尾的模板。**一至四步之间给用户看的过程文字要少、白话**：工具调用之间最多一两句，像对不懂技术的同事汇报（"先看这份表有哪些列、有没有汇总行""核对发现 5 处要改，一起改掉再核一遍"）。**禁止**出现文件名、路径、脚本名、参数、错误代码、列名、统计术语；禁止标题、分割线、"第二步完成 / 现在进入第三步"这类播报；第二步不调用任何工具。

## 第一步 — 导入【Bash】

文件定位：优先用户给的绝对路径（`ls -l "<路径>"`）；找不到就在 `~/.xiaohu/workspace/ ~/Desktop/ ~/Downloads/` 里 `find` 用户提到的那个文件；用户没提任何文件就请用户指定，不自行扫目录猜。

```bash
python3 "<Base directory>/templates/algorithms/data_import.py" preview /path/file.csv
python3 "<Base directory>/templates/algorithms/data_import.py" schema  /path/file.csv --out ./analysis/schema.json
```

**格式先过关**：preview 输出带 `warnings`、或 schema 有 `load_warnings` 时（如只读出 1 列、键值对行、分隔符异常），先按提示处理格式再往下走。schema 输出有 `normalized` 时（欧式数字 `184.036,98 €`、dd-mm-yyyy 日期、键值对行、分号 CSV 已转成标准写法），**之后所有脚本（split / melt / data_analyze / data_timeseries / data_insights……）一律读 `normalized.file`，不再读原文件**；自写脚本用 `load_data(path, normalize=True)`。

`schema` 输出：`total_rows`（播报行数用它）；`scene`（transaction / timeseries_metric / **price_series**（股价 / 指数 / 净值宽表，见下文"价格类数据先换口径"）/ hr_roster / ohlc / eval / personal_ledger / procurement（采购付款，也覆盖公共工程等合同：委托方 / 承包方 / 合同金额）/ panel（实体 × 时间）/ cross_section_wide（截面宽表）/ generic）和 `suggested_modules`，是第二步选模块的依据；`quality`（空值、重复、占位值、未来日期、不完整期、`exposure_missing` 只有计数没分母→报告全文不得写"率"）；`structure`——**最容易出大错的地方，逐项看**：`grain`（一行代表什么）、`redundant_pairs`（一一对应的列只用一个）、`aggregate_candidates`（实体列里的汇总行：World / 合计 / 区域 / 收入组……，`high` 明确、`medium` 要你确认，实体 ≤300 时 `entities` 给全名单逐个过）、`reconcile`（总计行与明细对账）。

**`must_handle`（schema 输出最前面）是口径必处理项**：汇总行、样本窗口、首末年不完整、金额量级错误（结算价约 100 倍）、整批金额重复挂在每行（多标段共用底价）、对象名单里的空列表 `[]`、名称 ↔ ID 别名。这些只靠读提示会漏（常见错法：结算价没清洗算出"超支 49.9 亿"、空投标名单当成零竞标、2022 年 8 个月当整年、同一税号的公司拆成两家）。**每一项都要处理，并在 facts.json 的 `data_handling` 里按 id 写一句"怎么处理 + 涉及多少行 / 金额"**，写进 step-summary 和报告的数据说明；第三步 `report_check.py --plan` 逐项核对，缺一项报错。各项含义与处理见 `import.md`「must_handle」。对象数组字段（`[{"nif": …, "description": …}]`）已展开成派生列 `<列>.<ID 键>` / `<列>.n`，实体按 ID 派生列分组。

`structure` / `quality` 里还有四项**决定口径的输出，有就必须按它办、并写进 step-summary 和报告的数据说明**：
- `quality.sample_window`（多个日期列时）：记录是按哪个日期列的窗口筛出来的（签约 / 关闭、下单 / 完成、注册 / 流失……文件名里的年份通常就是它）。按别的日期列看年度趋势会有右截断 / 幸存者偏差（早年只剩周期长的大记录、近年只剩已完成的小记录，像"逐年萎缩、单笔变小"）。规则：开头和数据说明写明样本口径；年度趋势优先按筛选列统计；按其他日期列统计时只看结构、不读总量涨跌；把"周期随起始年递减"写进局限。
- `structure.alias_pairs`：一个 ID（税号 / 编码）对应多种名称写法。实体的分组 / 排名 / 集中度一律按 ID 列做，显示名取该 ID 下最常见的写法写进 facts 的 `names`；按名称分组会把同一实体拆开、低估头部。
- `structure.degenerate_categories`：一个取值占 ≥ 95% 的分类列（"程序类型 100% 是公开招标"）。只写一句"几乎全部是 X"，不做占比 / 结构分析、不画饼图、不按它分组。
- `structure.placeholder_categories`：取值像 未确定 / 不详 / 其他 / N/A 的脏标签。分组时单列为"未分类"，数类别个数（"N 个地区"）和排名 / 占比时不当成一个实体。

**汇总行混在明细里，排名 / 求和 / 占比全是错的**（人口表全表加总是世界人口的 10.8 倍）。有汇总行必须 `split`：汇总名单写进 `aggs.txt`（每行一个，实体名含逗号也照写），成套划分（区域一套、收入组一套……按名称挑）写进 `groups.json`：

```bash
python3 "<Base directory>/templates/algorithms/data_import.py" split /path/file.csv --col "Country Name" --exclude-file ./aggs.txt --grouping-file ./groups.json --out ./analysis/split.json
# → <stem>.detail.csv（明细，第三步排名 / 求和 / 占比只在它上面算）+ <stem>.aggregates.csv（汇总行）
#   + 每套对账通过的划分一个 <stem>.group_<名>.csv（grouping_files，L2 / L3 直接在它上面跑，不要再手工过滤）
```

`split.reconcile` 是权威对账（`gap_pct` 百分数、`inflation`、`verdict`、总计行逐期序列 `total_series`），step-summary 和报告里的对账数字只取它；`unmatched_values` 非空说明名字写错了；`groupings[].verdict`：一致 = 完整划分；偏少 = 有成员未归类（分母仍用总计行，差额单列"未分类"）；偏多 = 成员重叠，不是一套划分。

**价格类数据先换口径**：`scene` 是 `price_series`（股价 / 指数 / 净值宽表，一列一个标的；按 `price_cols`、`benchmark_col`、`next` 执行），或列明显是价格 / 点位 / 净值时，schema 之后**必跑** `data_price.py`（说明见 `price.md`）：

```bash
python3 "<Base directory>/templates/algorithms/data_price.py" /path/stocks.csv --date-col Date [--bench GSPC] --out ./analysis/price.json
# → <stem>.returns.csv（逐期收益率，相关 / β / 异常只在它上面算）+ <stem>.monthly.csv（月末指数，基期 = 首行，多标的走势图用它）
#   + per_asset（总收益 / 年化 / 波动 / 回撤 / 收复月数 / 全期高点 / 年度收益 / β / 超额）+ return_correlation + common_window
```

价格水平**不做**相关、排名、求和、占比、贡献分解（不同标的的价格高低不可比；价格水平之间的相关是趋势伪相关，日收益相关才是"同涨同跌"）；跨标的比走势只画指数（起点 = 100，写"指数 745"不写"745 美元"，facts 键名 `_idx` / `_usd` 区分）；"是否含分红"从数据判断不了，只写"回报按表中价格计算，是否含分红未知"；基准是指数不是可买卖标的。`notes` 的每一条都要体现到报告。

**宽表先转长表**：`structure.wide_table` 非空（截面宽表）时 `melt`：`data_import.py melt file --id-col <实体列> --var-name 类别 --value-name 数量 --add-total --out ./analysis/long.csv`（`--out` 是长表 CSV，结果 JSON 默认是同名 `.json`，文件位置看 stdout 的 `_files`），输出 `totals_by_var`（类别构成）、`totals_by_entity_top`（实体排名）；之后按类别的分析在长表上做。

质量问题**不要自动删数据**：明显录入错误在计算时排除，真实极端值保留，无法判断的保留并在报告里说明；空值率 >20% 的列作主指标要提示。

```step-summary
{"step": 1, "title": "数据探索：[X] 行 × [Y] 列", "body": "文件：filename.csv[（已标准化：normalized.file）]\n列名：col1（numeric）、col2（text）……\n空值：[字段] 有 [N] 条（[X]%）\n场景：[scene]（confidence 0.x）\n结构：[grain；有汇总行写“拆出 N 个汇总行（World、…），明细 M 行，对账差 X%（取 split 的 reconcile.gap_pct）”；宽表写“N 实体 × M 类别列，已 melt 成长表 K 行”；都没有写“无汇总行”]\n质量：[quality.issues 要点；有 exposure_missing 写“只有计数没有分母，不能算率”；无问题写“未发现明显问题”]\n必处理：[must_handle 每项 id → 打算怎么处理；无则写 无]\n样本：[前 2 行关键字段值]"}
```

## 第二步 — 规划【无工具】

从"要回答哪些问题"出发，不从"场景对应哪个模块"出发。对下面 6 级逐级写出**本数据要回答的具体问题 + 算法**；数据不支持的级别写明原因，不能默认跳过。

| 级别 | 回答的问题 | 算法（按数据形态启用，与场景无关） |
| --- | --- | --- |
| **L1 全貌** | 总量多大、怎么走、**速度在加速还是减速** | `trend` / `changepoint`；有时间列时总量序列必跑 `data_timeseries.py --rate --changepoint --anomaly`（增速峰谷 / 最新值、谷底是否回升、区间 CAGR、增速变点） |
| **L2 结构** | 由哪些部分构成、构成比例怎么变 | `dominance` / `pareto`；首末期占比对比、占比走势（`chart_data.py share`）。**每一套分组维度都要看**（`split.groupings` 通过对账的每套划分、数据里每个分组列） |
| **L3 归因** | 变化来自哪些部分；是各部分自身在变还是比重在迁移 | **两层都做**：分组层每套分组 `data_business.py --contribution --compare-periods <首期>,<末期>`（全期）+ 近期窗口一次，再 `--mix`；个体层在明细上跑同样两个窗口，写出前几名各贡献多少、合计占多少。≥2 个分组维度 `--rootcause` |
| **L4 异常转折** | 何时出现拐点、异常、超越 | `changepoint` / `--anomaly` / `period_compare` / `streak`；速度拐点看 `--rate` 的 `rate_changepoints`、`rate.min`、`rebounded_after_min`；面板必答 `panel_shock`（有就写最大几次冲击，没有写"未见单期冲击"）/ `panel_crossing`；"B 何时追上 A"用 `chart_data.py catchup` |
| **L5 个体** | 谁最突出、谁掉队、谁反向 | `panel_ranking` / `panel_growth` / `panel_peak`、`rank_shift`、`outlier` |
| **L6 含义** | 意味着什么：外推（有计算）、风险、下一步看什么 | 外推回答**主线上的问题**：主线是"来源在迁移"时算"某分组 / 实体何时追上另一个"（`catchup`，按近 N 期增速）；只有主线是总量本身才对总量 `forecast`。没有计算支撑的前瞻不写 |

**规划原则**：L1–L3 是深度底线，有分组 + 时间时 L3 必跑，L5 的篇幅不能代替 L2/L3；`--contribution / --mix / --rootcause / --pareto` 对任何"可加指标 × 分组 × 时间"都成立，不因场景不是 transaction 就不用；汇总行也是分组（地理和非地理划分同时存在时两套都跑）；panel 数据的总量层照样用 `data_timeseries.py`（对总计行 `--where "实体列=总计实体"`，在 aggregates 文件上）；存量指标（人口、库存、余额）两期对比用 `--compare-periods`，不用 `--split-date` 加总。

**价格类数据（`price_series`）的替代阶梯**（价格不可加，L2 占比 / L3 贡献分解不成立，全部取自 `data_price.py` 输出，见 `price.md`「报告里怎么用」）：L1 各标的全期涨幅 / 年化 / 领先者（`per_asset`、`ranks.by_total_return`、`charts.index_monthly`）→ L2 风险（波动、最大回撤、收复月数）→ L3 来源（哪几年挣出来的 `yearly_return_pct`；相对基准的超额 `excess_*`、`beta`）→ L4 转折（全期高点、期末距高点、同一危机窗口 `common_window` 谁抗跌，变点在指数或单标的上跑）→ L5 联动（`return_correlation`，**不是**价格相关）→ L6 风险收益比与跟踪指标（`sharpe`、`risk_return_scatter`；不做价格预测）。`--contribution / --mix / --pareto / share` 不跑；`data_insights.py` 不在价格宽表上跑 core（只会产出"量级不同 / 价格相关"的噪声），要跑就在 `.returns.csv` 上。

**截面数据（无时间列）的替代阶梯**：S1 全貌（`melt` 的 `totals_by_var`、`--pareto`）→ S2 集中度（实体合计表上 `--pareto --describe --outliers`）→ S3 画像分型（先 `data_analyze.py <宽表> --row-share --label-col <实体列> --out ./analysis/share.json` 得到占比表 `share.csv`，在它上面用 `*_占比` 列跑 `--cluster` / `--correlation`，命令直接抄输出的 `next_commands`；不用计数做相关）→ S4 规模 × 构成（主结论取同一 JSON 的 `bins[].pooled_share` 和 `bin_contrast`；要画图或看档内平均，在 `share.csv` 上 `--groupby --group-col 规模档 --sort group`）→ S5 个体（实体在各列的名次名单写进 facts，供 `max_in` 断言）→ S6 口径（计数不是率）。主线通常来自 S3 + S4，不是 S2；截面计数上的"全都正相关"是规模效应，不是发现。

### 算法目录（规划时按用途选；参数、输出字段第三步 `lookup.py` 再读，不凭记忆猜）

| 脚本 / 算法 | 用途与何时用 |
| --- | --- |
| `data_import.py schema / split / melt` | 列类型、场景、质量、汇总行拆分对账；宽表转长表（第一步） |
| `data_analyze.py --describe / --timeseries / --groupby / --correlation / --outliers / --distribution` | 全列统计（分位、偏度、头部 10% 占比）；按期聚合；分组 Top N（默认按 sum 降序，`--sort mean/median/count/group`）；Pearson / Spearman 矩阵（传 `--value-col` 只算这些列，不传自动排除 ID / 编码 / 常数列；≥4 列画相关性热力图）；Z-score 离群；分布 |
| `data_analyze.py --row-share` | 截面宽表每行构成占比 + 按行合计分档（`--bins 4`）：输出 `share.csv` 和 JSON（`overall_share`、`bins[].pooled_share`、`bin_contrast`、`next_commands`），截面阶梯 S3 / S4 的起点 |
| `data_analyze.py --group-test / --ks / --crosstab / --boxplot / --wordfreq / --network` | 组间显著性 + 效应量；两样本分布漂移；交叉卡方残差；箱线 / 词云 / 关系图数据 |
| `data_analyze.py --kde / --cluster / --dbscan / --pca / --tsne / --decompose`（进阶，命中才用） | 密度曲线；分群画像（散点务必 `--label-col`）；降维投影；≥2 周期的季节分解 |
| `data_timeseries.py --rate / --changepoint / --anomaly / --compare / --forecast / --calendar / --streak / --leadlag`（面板用 `--where` 取单实体） | 速度动态（L1/L4 必跑）；变点；季节调整残差异常（时序必跑，自动剔除不完整首末期）；同比 / 环比；Holt-Winters + 朴素基线回测；星期 / 旬 / 小时；连涨连跌；领先指标 |
| `data_business.py --contribution / --mix / --rootcause / --simpson / --pareto / --rankshift / --panel` | 两期贡献（L3 必跑，全期 + 近期）；结构效应；多维根因；Simpson；集中度；排名变动（bump 图）；面板（最新排名与集中度、增长领先 / 落后、峰值回落、超越、冲击、现成图表数据，在 split 后明细上跑） |
| `data_business.py --rfm / --funnel / --cohort / --finance / --survival / --benchmark` | 有可信用户 / 客户 ID 且重复出现的明细（禁止抽样；订单号、合同号不算，insights 里没有这种 ID 时自动跳过 RFM / cohort）；单只标的的行情 / 净值；员工名册 / 流失；分层对标 |
| `data_price.py <文件> [--bench 基准列] [--window 起,止]` | **场景 `price_series`（股价 / 指数 / 净值宽表）第一步之后必跑**：逐期收益率、指数化（基期 = 首行）、总收益 / 年化 / 波动 / Sharpe / 最大回撤与收复月数 / 全期高点 / 日历年收益 / β / 超额、收益率相关矩阵、同一危机窗口各标的跌幅，落盘 `.returns.csv / .monthly.csv` 等文件；之后相关 / 异常只在收益率文件上算，多标的走势只画指数。价格水平不做相关、排名、求和、贡献分解（见 `price.md`） |
| `data_eval.py --overview / --compare / --regression / --dimensions / --difficulty / --agreement / --stability / --tradeoff / --tail / --ordinal` | 评测：概览、模型配对（配对 case < 10 自动降级，报告禁写"显著"）、版本回归四象限、维度短板、难 case、评委一致性、稳定性、质量 × 成本、稀有类样本原文、有序量表 |
| `data_ledger.py --categorize / --recurring / --refunds / --cashflow / --anomalies / --apr / --xirr / --benford / --split-orders / --price-variance / --duplicate-payments / --aging / --period-end-spike` | 个人账单（类目、周期扣款、退款 / 重复扣费、收支结余、口径异常、分期真实年化、XIRR）；采购审计六项。禁止抽样 |
| `data_insights.py --modules core[,business,panel,finance,hr,eval,ledger,procurement,forecast]` | 3b 必跑：统计升级为带 score 的洞察（core 21 subtype 一次全出）；各模块必给列参数见 `insights.md` |
| `chart_data.py series / growth / share / index / waterfall / topn / catchup / composition / scatter` | 3c：要"再算一步"的图表数组一律用它生成（截面图用 `composition`：按实体 / 分组 / 簇 / 规模档的类别构成；`scatter`：两列散点），`--into ./facts.json --key <图名>` 直接写进 facts |

**选模块**：core 必选；有分组 + 时间附加 `business`；场景命中且与问题相关时附加专项（transaction→business，ohlc→finance，hr_roster→hr，eval→eval，personal_ledger→ledger，procurement→procurement，panel→panel 在 split 后明细上跑）；用户问未来或 ≥24 期且预测有意义→`forecast`；cross_section_wide→core 在长表上跑 `--group-col 类别 --wide-file <宽表>`（截面自动识别：抑制"各类别量级不同"类噪声洞察，并在宽表上产出规模效应、占比口径相关，不必另在宽表上跑 core），再 `--group-col 实体` 一次。**选关键列**：从真实列名定 value / group / date / id 显式传参。与任何一级问题无关的模块不跑；用户点名的分析必须跑。

```step-summary
{"step": 2, "title": "分析规划", "body": "目标：[用户问题 → 本报告要回答的核心问题；预期主线 1–2 条]\n关键列：[列名及角色；指标是存量还是流量]\nL1 全貌：[问题 → 算法]\n分组维度：[全部分组维度，如“区域（7，对账一致）、收入组（4，差 1.97%）”；无则写 无]\nL2 结构：[每套分组的问题 → 算法，或跳过原因]\nL3 归因：[分组层 / 个体层各做什么，或跳过原因]\nL4 异常转折：[问题 → 算法]\nL5 个体：[问题 → 算法]\nL6 含义：[要做的外推 / 预测，或无]\n洞察模块：core + [...]\n图表：[折线图 / 瀑布图 / 占比面积图……]"}
```

## 第三步 — 计算 + 洞察【Bash】

**先一次读齐本次要跑的算法说明**（名字 = 去掉 `--` 的参数名或子命令，写文件名打印整个脚本）：

```bash
python3 "<Base directory>/templates/algorithms/lookup.py" rate changepoint contribution mix panel insights chart_data
```

**读输出的纪律**：各脚本每次运行把完整 JSON 存到 `--out ./analysis/<名字>.json`（同一脚本跑两种口径用不同名字），stdout 是**折叠版**（长数组只留前几项，字段名和嵌套结构完整，开头 `_stdout` 写明完整文件在哪）——看它就知道有哪些字段、嵌在哪层、名单前几名是谁。**禁止用 `python3 -c` 一段段打印 JSON 探路**（`print(d.keys())` 之类），也不要 `| head / | tail` 截掉输出再回头补看；要全量加 `--full`；要具体数值在事实脚本里按路径读文件。字段名以 stdout 为准。脚本在列名写错、期不存在时在 stdout JSON 里给 `error`（附 `available_columns / available_values`），按提示改参数重跑，**禁止**把带 `error` 的输出当"没有洞察"；`warnings / note / caveat` 是对结果的限定，必须读并体现到解读。

**抽样纪律**：`--sample` 只用于纯描述统计的大文件（>50 万行）；ledger / procurement / cohort / 漏斗 / RFM / eval 的 compare、regression、agreement 全部禁止抽样；`data_business.py / data_timeseries.py / data_ledger.py` 不接受 `--sample`。**关键事件纪律**："哪一期超过 / 首次突破 / 见顶 / 转正转负"必须在逐期全量序列上用脚本求出，≤100 期不抽样；面板直接用 `panel_crossing / panel_peak`。

### 3a 统计计算

按第二步规划逐级跑，优先直接调 CLI：`python3 "<Base directory>/templates/algorithms/<脚本>.py" <文件> --<算法> [列参数] --out ./analysis/<名字>.json`，列参数从真实列名取。常用：

```bash
# 时序必跑（面板加 --where "实体列=总计实体"，在 aggregates 文件上）
python3 ".../data_timeseries.py" f.csv --anomaly --changepoint --rate --date-col date --value-col amount --out ./analysis/rate.json
# L3：贡献分解全期 + 近期各一次（存量指标 --compare-periods），再 --mix；分组是汇总行时用 split 落盘的 group 文件
python3 ".../data_business.py" ./pop.group_区域.csv --contribution --value-col Value --group-col "Country Name" --date-col Year --compare-periods 1960,2024 --out ./analysis/contrib_region_all.json
python3 ".../data_business.py" ./pop.group_区域.csv --mix --value-col Value --group-col "Country Name" --date-col Year --out ./analysis/mix.json
# 面板：在 split 后的明细上
python3 ".../data_business.py" pop.detail.csv --panel --value-col Value --group-col "Country Name" --date-col Year --out ./analysis/panel.json
```

自定义计算用 Python 导入库函数（`load_data` / `groupby_agg` / `timeseries_agg` / `correlate` / `spearman` / `theil_sen` / `kde_1d` / `kmeans` / `pca` / `seasonal_decompose`，签名见 `analyze.md` / `advanced.md`）。**脚本必须落盘再执行**（`cat > ./x.py <<'EOF' … EOF` 后 `python3 ./x.py`），禁止 `python3 -c` 内联；用 Bash heredoc 写 .py（Write 对已存在文件会报错）。图表数据量上限（折线 ≤100 点、柱 ≤20 组、饼 ≤8 扇区……）见 `report_components.md` 第一节，超出在本步聚合 / 裁剪。

### 3b 洞察提取【必跑，报告主骨架】

```bash
python3 "<Base directory>/templates/algorithms/data_insights.py" /path/file.csv --modules core[,business|panel|…] --value-col V --group-col G --date-col D --top 10 --out ./analysis/insights.json
```

每条洞察含 type / subtype / score / summary / evidence / viz_hint / `evidence_strength`（强 / 中 / 弱，决定措辞）。**写报告前必看**：`evidence_strength` + `strength_reasons`；`multiple_testing.n_tests`（显著看 `q_value` 不看 p）；区间（`ci95`、`uncertainty.within_normal_range`、`share_ci95`，区间宽要说"幅度不确定"）；`group_diff.evidence.test`（两比例 z / Mann-Whitney / Welch t，正文按它说"比例 / 中位数 / 均值相差"）；顶层 `red_flags`（`big_jump / flat_run / round_total / rate_extreme / identical_groups`）**每条都要处理**：真实变化照写，数据问题写进"数据说明"并降级结论；顶层 `notes` / `derived_duplicates`（被视为同一指标的派生列对，已不出相关洞察）、`cross_section`（截面识别结果）也要读；`calendar_pattern` 带 `calendar_artifact` 的只是工作日效应，不进主线。

### 3b+ 下钻【必跑】

取 3b 里 score 最高、与用户问题最相关的 **3 条**现象，各追问一次"为什么 / 从哪来"：总量变化 / 趋势 → 按分组 `--contribution`，增速变了 `--mix`；某实体突出 → `data_timeseries.py --where "<实体列>=<实体>" --changepoint` 看它何时到达现在的位置；拐点 / 异常期 / 峰谷 → `--contribution --compare-periods <前一期>,<该期>` 看是不是少数成员的反常（**解释总量事件之前必须先做这一步**，不能只凭外部背景下结论）；排名变化 / 超越 → 双方前后两段年均增速，说明是"对方加速"还是"自己减速"；分组差异 → `--rootcause` / `--crosstab` 换维度交叉；双峰 → 按 `evidence.split_by.dim` 分组重算；日历效应 → `--calendar`。下钻结果写进事实清单；"没有明显来源"也是结论；数据不支持的在 step-summary 写明。

### 3c 事实清单【必跑】— 报告里每个数字的唯一来源

报告要引用的**每一个数字和判断**（增长率、倍数、差值、占比、名次、"哪一期超过"、"几年后赶上"、名单）**禁止心算**，写进一个事实脚本（落盘执行），**合并写入** `facts.json`：

```python
import json, os
facts = {
  "world_2024": 8141808945,                                 # 直接取数
  "china_growth_2000_2024_pct": round((c24 / c00 - 1) * 100, 1),   # 派生值在脚本里算
  "world_rate_2024_single_pct": 0.96, "world_cagr_2019_2024_pct": 0.92,  # 速率键名带窗口 + 算法，不互相顶替
  "india_overtakes_china_period": "2021",                  # 事件：逐期全量序列上求
  "top10_share_2024_pct": 56.8,                            # 占比写明分母
  "declined_full": ["Bulgaria", "Latvia", ...],            # 要概括的名单先放完整成员
  "names": {"India": "印度", "China": "中国"},              # 数据原名 → 读者熟悉的名字
  "data_handling": {                                        # schema.must_handle 每项按 id 一句，缺一项 --plan 报错
    "magnitude:initialContractualPrice / extra_details.totalEffectivePrice": "剔除 52 行比值 ≥8 倍或 ≤1/8 的录入错误，结算总额 82.3 亿 → 33.0 亿",
  },
}
old = json.load(open('./facts.json', encoding='utf-8')) if os.path.exists('./facts.json') else {}
old.update(facts)   # 先读再合并：chart_data.py --into 已写进 charts，整份覆盖会抹掉它们
json.dump(old, open('./facts.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
```

- 事实脚本**一次写全**，缺了回来补进同一个脚本重跑，不另起 `fix_facts2.py`；报告中找不到对应键的数字，要么补算、要么删句。
- **键名带单位和口径**：同一个量的不同口径不共用一个数（`_usd` 美元价格 / `_idx` 指数值 / `_pct` 百分比 / `_pp` 百分点 / `_cagr_pct` 年均 / `_cum_pct` 累计），写句子时看键名就知道该写"指数 745"还是"745 美元"、"年均 0.14%"还是"累计 0.69%"。把指数值 397 / 745 / 1015 写成"美元"、把五年累计 0.69% 写成"增速"，都是键名没带口径造成的。
- **要概括或点名的名单先打印出来看一眼**（`declined_full`、`top10_1960`、`europe_in_top10`……），再写"包括 A、B""前十里有 N 个 X""Y 不在前十"；第四步这些句子要带 `members` / `rank` 断言（`claim_list_unchecked`）。
- **图表数组全部写进 `facts.charts`，由代码从脚本输出取，不手敲、不手挑点、不自己换单位**。需要"再算一步"的一律 `chart_data.py … --into ./facts.json --key <图名>`：实体 / 总计逐期序列 `series --entity A --entity B`（不给 `--entity` = 全部实体）；增速 / 占比 / 指数化 `growth` / `share --denominator <总计实体或 sum>` / `index`；瀑布图 `waterfall --from ./analysis/contrib.json`（占位值由脚本生成）；追赶外推 `catchup --a A --b B --window 10`（`cross_period` 等写在 facts 的 `catchup.<图名>`，不在 charts）；排序条形 `topn --from ./analysis/panel.json --path panel.peak.largest_drops_all --value-field drop_pct --scale 100 --n 8`（**不传 `--sort`**，名单已排好；降幅类负值名单要重排用 `abs_desc`）。现成数组直接用：`panel.charts`（系列键 `entity`）、`split.reconcile.total_series`、`--rate` 的 `chart`。时间范围默认全程逐期全量（≤100 期不抽样）。
- 跑完先核一次图表：`python3 "<Base directory>/templates/report_check.py" --plan ./facts.json --facts ./analysis --data <原始表或 aggregates> --value-col V --date-col D --entity-col E`，报错按类型修事实脚本（`chart_value_not_found` 用代码取数；`--data` 之外的口径（如按月计数）用 `chart_data.py series … --into` 生成，核对时按 source 命令重算，不必另存脚本输出绕过；`chart_source_mismatch` 说明数组被手改过，改命令重跑、不手改数组；`axis_downsampled` 画全量、`waterfall_base_mismatch` 用 `chart_data.py waterfall`……）。**核对不通过先修图不删图**。同一次核对还查口径：`data_handling_missing`（must_handle 有项没处理）、`exceeds_total`（金额超过清洗后的最大合计，口径错了，回去重算而不是改键名）、`entity_split`（同一 ID 的两种写法在一张图 / 名单里）——这三类按数据改，不能绕过。
- 名单、门槛、名次、簇命名的细则（`filtered` 门槛名单只能说"X 以上的实体中"、"全部 / 都 / 均"必须有完整名单、名次只能来自脚本名次字段、簇名只能按区分特征起）见 `report_writing.md`「事实与名单纪律」，写事实脚本时对照。

```step-summary
{"step": 3, "title": "数据计算完成：识别 [N] 条洞察", "body": "统计：[关键指标 1=值, 关键指标 2=值]\n事实清单：[K] 项（如 India 超过 China=2021）\n洞察：top1 [subtype score=0.xx] — [一句话]\ntop2 …\ntop3 …\n下钻：[现象 → 方式 → 一句话结果] × 3\n严谨性：检验 [n_tests] 次，校正后不显著 [k] 条；证据 强 [x] / 中 [y] / 弱 [z]；红旗 [r] 条（[类型]）\n阶梯覆盖：L1 [✓/跳过原因] L2 [..] L3 [..] L4 [..] L5 [..] L6 [..]"}
```

## 第四步 — 写草稿并核对【Write 一遍，Edit 改，Bash 核对】

**动笔前必读（第四步的第一个动作，不可跳过）**：① Read `<Base directory>/templates/report_writing.md`（一次读完：主线与骨架、写作规则、文风约束、后续建议、硬性约束）；② Read `report_components.md`（两次：limit 260 / offset 260：洞察→构件映射、kpi-row / 迷你图 / advchart 字段与视觉编码、渲染速查）；③ `grep -n '^## ' chart_examples.md` 拿行号后 Read「通用约束」「公共样式」和本报告要用图型的 §。没读模板就写 option，图表会漏公共样式、字段写错、渲染不出来。

把完整报告写成 `./report_draft.md`（Markdown：`#` / `##` 标题，图表是 ```advchart / ```advminichart / ```kpi-row 代码块或行内 `` `minichart:{...}` ``，断言是 HTML 注释），从主标题到「数据说明」再到最后的 `**建议的后续分析**`。数字、图表数组只取自 `facts.json` 和脚本 JSON。

- **写草稿只用 Write，改草稿只用 Edit，禁止 Bash / Python 写或改**（shell 会吞反引号，围栏和图表块会错乱）。
- **草稿只 Write 一遍，之后只 Edit、不重写**：第一遍就按规范写完整——图表数组从 `facts.charts` 逐点复制、逐期全量、瀑布占位值照抄 `_base`、系列长度等于横轴长度、markPoint 坐标是该系列该期的值；核对报错后用 Edit 改报错的那几行 / 那几块。**禁止**因"错误太多"重新 Write 整份或用脚本拼一份新草稿——一份报告写 4 遍是上一版最大的时间黑洞。
- **草稿前两行**：`<!--mainline 1: …; 2: …-->`（1–2 条主线句）和 `<!--palette {"正": "#fb8072", "负": "#b3de69", "华东": "#80b1d3", "华南": "#fdb462", "背景": "#D9D2C9", "参考线": "#7A6A5A"}-->`（每个色值只对应一个含义，重复报 `palette_color_reused`；有正 / 负语义时实体色跳过红绿；**焦点就是主角实体自己的颜色，不另设"焦点"键**；advchart 里每条系列的颜色必须等于 palette 该实体的色值，同一实体各图同色——`palette_color_mismatch` / `entity_color_inconsistent`）。第五步输出时删掉。
- **图的数量和重复**：advchart ≤ 10 张、迷你图 ≤ 10 处（超了报 `too_many_charts` / `too_many_minicharts`）；同一组数据不画两遍（`chart_duplicate_*` 是 error）；标题里的"N 个 / 前 N"等于图里的条目数（`title_count_mismatch`）；数值轴不设比数据小的 `max`（`axis_max_truncates`）；时间轴迷你图的点全部取自 `facts.charts` 的同一条系列，价格和指数、两个实体的值不拼进一条线（`minichart_mixed_source`）。
- **草稿里不写 `xiaohu-report-start / end`**，第五步才加。
- 需要核对报告中的口径和语句，避免出现口径错误或歧义句。

**可验证的判断，句后加行内断言**（HTML 注释，和句子同一行；引用写法：`"{键}"` 取 facts.json 顶层键、`"{文件.json:字段路径}"` 取脚本输出（`a.b[0].c`、`[-1]`、`[entity=India]`、`[#]`、字典键 `[East Asia & Pacific]`）、`chart` 指 facts.charts 的图名）：

```markdown
印度在 2021 年超过中国。<!--check {"op": "cross", "chart": "印度与中国人口", "a": "India", "b": "China", "expect": "{cross_year}"}-->
尼日利亚从 1960 年的第 14 名升到 2024 年的第 6 名。<!--check {"op": "rank", "entity": "Nigeria", "period": "1960", "expect": 14}--><!--check {"op": "rank", "entity": "Nigeria", "period": "2024", "expect": 6}-->
东欧剧变后的外迁可能是主要原因之一。<!--external-->
```

| 说法 | check |
| --- | --- |
| A 大于 / 超过 B；两期比较；倍数句只写了一边的数 | `{"op": ">", "a": "{键}", "b": "{键}"}`（`>= < <= ==`）；至少一边引用事实，两边都写死数字核对报 `claim_trivial` |
| 某期峰值 / 谷值；某实体最大 | `{"op": "argmax"/"argmin", "chart": 图, "series": 系列, "expect": 期或实体}` |
| 前 N 名是…… | `{"op": "topn", "chart": 图, "n": 3, "expect": [...]}` |
| A 在某期超过 B | `{"op": "cross", "chart": 图, "a": "A", "b": "B", "expect": 期}` |
| 某期以来上升 / 下降；"持续" | `{"op": "trend", "chart": 图, "from": 期, "to": 期, "expect": "up"/"down"}`，持续加 `"strict": true` |
| N 期为负 / 超阈值 | `{"op": "count", "chart": 图, "cmp": "<", "value": 0, "expect": N}` |
| 全部 / 都 / 均……（名单概括） | `{"op": "members", "a": "{完整名单键}", "expect": [...]}` 或 `all`；数据验证不了就删掉全称词改为逐个点名 |
| 分项合计 = 总计 | `{"op": "sum", "parts": [...], "total": ..., "tol_pct": 1}` |
| 某实体某期第 N 名；截面宽表按合计 / 按某列 | `{"op": "rank", "entity": 实体, "period": 期, "expect": N}`；省略 period = 按行合计，`"col": 列名` = 按某列 |
| 在哪些列上第一 / "N 类中都第一" | `{"op": "max_in", "entity": 实体, "expect": [列…]}` 或 `"expect_n": N`；前三名内加 `"rank": 3` |

脚本自己能核的不用写断言：比较句两边的数和比较词在**同一句**、量词一致（"1,200 件，低于平均的 1,500 件""是平均 1,500 件的 4.0 倍"；跨句比较、"37 号区""第 2 名"这类编号 / 名次、单位不同的数不会自动配对，要写断言）、名次和最高级点了名（"门店 12 排第 2 名""品类 B 最多的是门店 7"）时，传了 `--data` 脚本直接复算。**外部知识**句（地区归属、历史事件、政策）加 `<!--external-->` 且带推测语气，写前自问：实体真属于这一类吗、事件在现象之前吗、和分解结果一致吗。

**核对**（`--data` 面板传 split 出的明细；截面宽表传原表只给 `--entity-col`）：

```bash
python3 "<Base directory>/templates/report_check.py" ./report_draft.md --title "<≤15 字的报告短标题>" --facts ./facts.json --facts ./analysis --data ./pop.detail.csv --value-col Value --date-col Year --entity-col "Country Name"
```

输出默认折叠版：`check_line`（通过时）和 `errors` 全量在最前，`warnings` 按类型归并，`suggestions` 只列类型——**一次看全，不 `head` / `tail`**（全量加 `--verbose`）；`正文第 N 行` 就是草稿文件行号。三层处理方式：

- **`errors`：一条不能留，但每条先核实再改**——数字找不到（`number_not_in_facts`）就回 3c 算出来写进 facts；判断没验证（`ordinal_unchecked / superlative_unchecked / claim_generalization / comparison_unchecked`）就算出名单 / 名次加断言，对的保留、错的改掉；`claim_false` 改结论不改数据；`claim_check_broken / check_json / claim_trivial` 改断言；图表类（`chart_value_not_found / chart_length_mismatch / axis_downsampled / waterfall_base_mismatch / mark_value_mismatch / rank_mismatch`）回 3c 用 `chart_data.py` 重新生成、照抄 facts，**不删图**；`bar_axis_truncated` 柱图从 0 起；`axis_max_truncates` 删掉比数据小的 `max`；`title_count_mismatch` 补齐条目或改标题；`minichart_mixed_source` 迷你图的点改从同一条系列取；`too_many_charts / too_many_minicharts / chart_duplicate_*` 合并或删图（删的是重复的那张，不是核心图）；`palette_color_* / entity_color_inconsistent` 统一到 palette；`claim_list_unchecked` 加 `members` / `rank` 断言（名单对不上就改句子）；`markline_average` 改显式 `yAxis` 值；`external_unhedged / external_unmarked` 加推测语气或标 external；`superlative_on_filtered` 换 `*_all` 名单或句中写明门槛；`unique_unchecked` 加 `count … expect 1`（核不出 1 就删"唯一"）；`count_unchecked` 加 `count` 断言；`ratio_of_percent` 改财富倍数；`interval_unsupported` 登记区间两端或删掉"正常范围"；`partial_period_unmarked` 标签写"（至 X 月）"；`pie_not_composition` 改排序条形；`minichart_too_few_points / too_many_points / label_format / subset_of_chart` 改写数字、用 advchart、标准标签、删迷你图；`field_name_in_prose / process_word_in_prose` 换白话；`closing_after_data_note` 把收束挪到数据说明之前；`chart_titles_mostly_topic` 逐张改成结论句。把"均为第一"改成"大多靠前"、删断言绕过去——和伪造 `check_line` 性质相同，禁止。
- **`warnings`**：确认点（`rate_without_window` 没写时间窗、`claim_external`、`chart_duplicate_data`、`advchart_too_simple`、`prose_run_no_chart`、`minichart_no_color`、`pie_tiny_sectors`……），看过确认没问题可以不改。
- **`suggestions`**：文风版式（`title_is_topic / no_lead_conclusions / no_kpi_row / chart_title_not_conclusion / label_not_localized / followup_*`），不影响通过，不为了消掉它改已核实的数字。
- **成批改**：每跑一次核对，读完全部 errors 和要改的 warnings，连续多个 Edit 一次改齐，再重跑；禁止改一处跑一次。正常 1–2 轮清零。**拿到 `check_line` 就收口**：warnings 最多再成批改一轮（可不改），suggestions 不改，重跑确认 `check_line` 还在就进第五步，不在 warnings 上来回。每轮给用户看的只有一句白话（"核对发现 5 处数字和结论对不上，一起改掉再核一遍"），不贴输出、不列错误代码。全部类型说明见 `report_check_reference.md`（遇到没列的类型再查）。

通过时输出 `check_line`（形如 `CHECK_OK numbers=86 claims=14 sha=3f9a0c1d2e4b`），step-summary 必须原样引用；没有这一行就是没通过，不能自己写"已通过"。

**`--title` 每次核对都带上**（报告短标题，≤ 15 字、单行，脚本核它的长度和格式；第五步 start / end 块的 title 就用这个字符串）。定稿（不再改草稿）后直接输出第四步 step-summary，然后进第五步。草稿是你自己 Write / Edit 出来的，内容已经在上下文里，**第五步不 `cat`、不 Read 草稿**；只有上下文被压缩、草稿内容已不在上下文里时才用 Bash `cat ./report_draft.md` 读回来（不用 Read，Read 会截断超长行，advchart 的 JSON 常在一行里）。

```step-summary
{"step": 4, "title": "报告草稿核对通过：[C] 条断言", "body": "核对：[原样粘贴 check_line]\n主线：[1–2 条，第一条即主标题；各用了哪些章节编号]\n章节：1. [结论句标题] 2. [..]（编号与开头核心结论对应，补充发现接着编）\n视觉编码：[实体色 n 个、语义色已统一，每个色值一个含义；每张主图的强调]\n图表分工：[advchart 讲哪些洞察；迷你图标了哪些关键数；无同一组数据画两遍]\n核对中修正：[改掉的结论或数字；无则写 无]\n核对中改写：[为通过核对改措辞而非补算的句子，原句→改后；无则写 无]\n外部知识：[M] 处（已逐条核对）\n洞察去向：score≥0.5 共 [n] 条，主线 [a] 条，补充发现 [c] 条，未用 [b] 条（理由）\n图表：[n] 张 advchart + [m] 处迷你图，无图章节：[无 / 名称及原因]\n红旗处理：[每条 → 真实变化 / 数据问题；无则写 无]\n替代解释：[主线因果解释的替代解释；无则写 无]"}
```

## 第五步 — 输出报告【无工具，禁止跳过】

**⚠️ 本步的输出格式是硬性要求，必须输出由两个特殊类型代码块`xiaohu-report-start` / `xiaohu-report-end` 来标识报告范围。** 

以下规则，输出前在脑中过一遍，逐条对照：

1. **start 块是独立的 fenced code block**：一行三反引号 + `xiaohu-report-start`，一行 JSON `{"title": "…"}`，一行三反引号。end 块同样，语言标识 `xiaohu-report-end`，JSON 和 start 块完全相同。
2. 第四步的 step-summary 代码块输出完，**下一个字符就是 `xiaohu-report-start` 块的三个反引号**，中间不写任何字。一份报告只有一对标记。
3. **start 块和 `#` 主标题之间、正文内部、end 块前后都不加说明文字**；不把整份报告再包进一个 ```` ```markdown ```` 代码块。
4. **普通模式输出 = 核对通过的草稿原样**：数字、句子、图表块、kpi-row 一律照抄；唯一的改动是删掉四种草稿注释（`<!--check …-->`、`<!--external-->`、`<!--mainline …-->`、`<!--palette …-->`）；要改内容就先改草稿、重跑核对、再输出。
5. **`**建议的后续分析**` 放在 end 块之后**，不在标记里面。

**错误写法（任一都会导致报告页面生成失败或内容错乱）**：

````
❌ xiaohu-report-start                              ← 没有三反引号围栏，会原样显示成一行文字
❌ ```xiaohu-report-start``` 写在同一行 / 块内没有 JSON  ← 不是合法代码块
❌ start 写 {"title": "A"}，end 写 {"title": "A 分析"}   ← 两个标题不一致
❌ ```json\n{"title": …}\n```                          ← 语言标识不是 xiaohu-report-start
❌ 正文里还留着 <!--check …--> 注释                    ← 读者会看到一堆断言
❌ 漏掉 end 块，或 end 块后面还接着输出报告正文         ← 报告范围识别不到
````

**普通模式下第五步输出的就是第四步核对通过的那份草稿**：从草稿第一个字符到最后一条建议**原样**写出——不改字、不补字、不删字，只做三处机械变换：删掉四种草稿注释；整体包进 start / end 块（title 用核对时传的 `--title`）；`**建议的后续分析**` 挪到 end 块之后。不调用任何工具（不 `cat`、不 Read），输出完立即结束回复，不再追加任何总结、确认或文件路径（"分析已完成""报告已通过数据核对""已写入工作区 …"会直接显示在用户的报告页里）。要改内容就先 Edit 草稿、重跑核对，再输出。快速模式没有草稿，按上面的形状直接在对话里写出（见「快速模式流水线」）。

示例：

```xiaohu-report-start
{"title": "<≤15 字的报告短标题>"}
```

<report_draft.md 从主标题到「数据说明」为止的全部正文，原样照抄；注意删掉且仅能删掉 <!--check …-->、<!--external-->、<!--mainline …-->、<!--palette …--> 四种注释>

```xiaohu-report-end
{"title": "<和 start 块一字不差的同一个 JSON>"}
```

**建议的后续分析**
- <草稿里的 3 条 bullet>

## 快速模式流水线

快速模式（用户原文写了"快速模式"、或在 AskUserQuestion 里选了"快速模式"）与普通模式的差别只有一处：**不执行第四步**。流程：

1. **第一步 — 导入**：与普通模式一模一样，输出 step 1 的 step-summary。
2. **第二步 — 规划**：与普通模式一模一样（L1–L6 阶梯、算法目录），输出 step 2 的 step-summary。
3. **第三步 — 计算 + 洞察**：与普通模式一模一样——`lookup.py` 读算法说明、3a 统计、3b 洞察、3b+ 下钻、3c 事实清单（含图表数组写进 `facts.charts`、`data_handling` 逐项写齐，和 3c 末尾的 `report_check.py --plan` 图表 + 口径预核，errors 为空才往下走），输出 step 3 的 step-summary。报告里的每个数字、每个图表数组仍然只来自 `facts.json` 和脚本输出，第三步的全部纪律照旧。
4. **不执行第四步**：不写 `report_draft.md`、不写断言注释、不跑 `report_check.py` 核对草稿、不输出 step 4 的 step-summary。
5. **直接输出报告**【无工具】：**不把报告落成任何 md 文件**（不写 `report_draft.md`、也不另存别的文件）。step 3 的 step-summary 之后，**下一个字符就是 `xiaohu-report-start` 块的三个反引号**，报告正文直接在对话里写出来；格式与第五步完全相同（start / end 块、同一个 title、`**建议的后续分析**` 在 end 块之后、最后一条建议之后不写任何字）。第五步列出的错误写法在快速模式同样是错误。

**快速模式写报告时仍要遵守的**（第四步的纪律里，只有"落盘 + 脚本核对"被跳过，写作规则一条不少）：

- **动笔前必读**：和第四步一样，先 Read `report_writing.md`、`report_components.md`、`chart_examples.md` 所需 §，没读模板写出来的 option 渲染不出来。
- **数字与图表**：每个数字能在 `facts.json` 或脚本输出里指出来源，图表数组从 `facts.charts` 逐点复制、逐期全量、不手敲、不手挑点、不换单位；advchart ≤ 10、迷你图 ≤ 10，同一组数据不画两遍，标题数量 = 条目数，纵轴不裁数据，一个色值一个含义。
- **没有脚本核对，自己核**：名次、最高级、"全部 / 都 / 均"、"哪一期超过"这类句子，写之前对照 facts 里的名单和脚本的名次字段看一遍，对不上就改句子；外部知识句带推测语气。正文里不写 `<!--check …-->` / `<!--external-->` / `<!--mainline-->` / `<!--palette-->` 注释。
- **主线、结构、文风**与普通模式相同：1–2 条主线、结论先行、标题即结论、口径就地说明、每节至少一张图、白话。
- **「数据说明」必须包含一句**："本报告为快速模式生成，数字来自脚本计算，但未经逐条断言核对；需要核对版可以说"用普通模式重新做一遍"。"

**快速报告之后的追问默认仍是快速模式**（模式继承规则见「报告输出后的追问 / 修改 / 补充」）：按追问一节的第 1、2 步补算（下钻、加维度、`chart_data.py --into ./facts.json` 写图表数组、事实脚本合并写入），**跳过第 3 步**（不写草稿、不核对），第 5 步只输出改动或新增的那一段，step-summary 只出 step 3。用户原文写了"普通模式"、或说"重选模式"后选了普通模式时，复用一至三步的全部产物（`analysis/*.json`、`facts.json`）不重跑，直接从第四步开始：Write 完整草稿、带 `--title` 核到 errors 为空、按第五步原样输出整份报告，这是在已有快速报告基础上升级。

## 报告输出后的追问 / 修改 / 补充【只输出改动的部分】

**追问默认继承上一轮的模式**：上一份报告是普通模式，追问就按下面普通模式的步骤补算、改草稿、核对；上一份是快速模式，追问按「快速模式流水线」末尾的"快速报告之后的追问"处理。**不重新 AskUserQuestion**。只有两种情况换模式：① 用户输入里原文写了"快速模式"或"普通模式"，按写的来；② 用户说"重选模式 / 换个模式 / 重新选一下"，这时再 AskUserQuestion 问一次（选项和首次分析相同，默认快速模式）。从快速切到检查按"升级"处理（见快速模式一节）；从检查切到快速，之后的追问照常补算，但不再改草稿、不再核对，直接输出片段。

进入这个模式时（判断标准见开头），回复开头照常输出启动标记，然后（以下是**普通模式**的追问步骤）：

1. **不重做第一、二步**，不重新读数据、不重新规划、不重新输出 step 1 / step 2 的 step-summary。工作目录里的 `analysis/*.json`、`facts.json`、`report_draft.md` 都还在，直接用；上下文被压缩、文件还在就读文件，文件也没了才回到首次分析。
2. **第三步只补这次需要的计算**：追问"为什么"就对那个现象下钻一次（`--contribution` / `--where … --changepoint` / `--rootcause`）；加维度、换口径就跑对应脚本；新图表数组用 `chart_data.py --into ./facts.json` 写进 facts；新数字补进事实脚本重跑（合并写入）。只回答用户问的那一件事，不顺手把别的也重算一遍。纯粹的疑问（"这个数怎么来的""为什么说增速放缓"）如果 facts / 脚本输出里已经有答案，不跑任何脚本，直接解释。
3. **第四步用 Edit 只改草稿相关的章节 / 图表 / 句子**，不整份重写；重跑 `report_check.py` 到 errors 为空（核对的是整份草稿，但只有改动处需要新断言）。
4. **第五步只输出改动或新增的那部分**：能独立看懂的最小单元——改一张图就输出图标题行 + 图表块 + 1–3 句解读；补一条洞察就输出那一小节（结论句标题 + 图 / kpi-row + 解读，编号接在原报告后面或标明替换哪一条）；改措辞就输出改后的那一段；回答疑问就输出解释 + 支撑它的一个图 / 迷你图 / kpi-row。片段同样用 `xiaohu-report-start / end` 包住（title 与原报告一致），片段前后不加"已按要求修改""其余部分不变"之类的话，不复述没改的章节，`**建议的后续分析**` 不再输出（除非这次改动让建议变了）。视觉编码、编号、口径全部沿用原报告。
5. step-summary 只出这次涉及的步骤（通常是 3、4，有时只有 4）。
6. **只有两种情况整份重写并完整输出**：用户明确说"重新生成整份报告 / 整篇按新口径改一遍"；或改动波及主线结论（核心结论、章节结构要变）。这时在 step-summary 里说明为什么整份输出。

**禁止**：用户问一个点，回一整份报告；用户改一张图，把全部八张图再输出一遍；把追问当成新的分析需求重跑 split / insights / 全部图表。

## 非常重要

- 首次分析先判定模式：用户原文写了"快速模式"或"普通模式"才按说的走，其他任何说法（包括"快速分析""检查一下""深入分析"）都**必须先 AskUserQuestion 问**（默认选项快速模式），拿到答案前不调用任何其他工具。普通模式必须严格执行一至五步；快速模式执行一、二、三步后直接输出报告，不执行第四步、也不补跑。不在同一次需求里重复执行步骤；本技能只产出 `xiaohu-report` 形式的报告，不直接生成 HTML。
- **对话里已经有一份报告、用户在追问 / 质疑 / 改图 / 补维度时，是追问模式**：不重跑流水线、不重新输出整份报告，只补对应计算、只 Edit 相关章节、只输出改动或新增的那一段（见「报告输出后的追问 / 修改 / 补充」）。拿不准按追问模式处理。追问**默认继承上一轮的检查 / 快速模式**，不重新询问；只有用户原文写了"快速模式 / 普通模式"或要求"重选模式"才换。
- 快速模式一、二、三步与普通模式一模一样，只是不执行第四步：不写 `report_draft.md`、不跑 `report_check.py`，报告直接在对话里输出；追问时照常补算，但不核对、不落文件。
- 第二步从问题出发按 L1–L6 规划；有分组 + 时间时 L3（`--contribution` 全期 + 近期、`--mix`）必跑；时序必跑 `--anomaly` 并在报告中单独成段解读；`aggregate_candidates` 非空必须 `split`，排名 / 求和 / 占比只在明细上算。
- 报告里每个数字、每个图表数组都来自 `facts.json` 或脚本输出；名次、最高级、全称判断、点名的名单句后带断言；核对到 errors 为空拿到 `check_line`；交叉、峰值、首次突破在逐期全量序列上求；外推没有计算支撑不写。
- 价格类数据（`price_series`：股价 / 指数 / 净值）第一步后必跑 `data_price.py`：相关、β、异常只在收益率上算，跨标的比走势只画指数（起点 = 100，不带货币单位），不按价格高低排名、不做贡献分解，"是否含分红"写"未知"。
- 图不多画：advchart ≤ 10、迷你图 ≤ 10，同一组数据不画两遍，标题数量 = 条目数，纵轴不裁数据；一个色值一个含义，焦点 = 主角实体色。
- 第五步输出的是第四步核对通过的草稿（删四种注释、包 start / end 块、建议放 end 之后），不 `cat`、不 Read、不改字；输出到最后一条建议即结束。
- 报告以 1–2 条主线组织，洞察是论据，结论先行、标题即结论、口径就地说明、每节至少一张图、advchart 讲洞察 + 迷你图标关键数、一套视觉编码、正文多强调（每节一句 `xiaohu-mark` 荧光笔、涨跌数字红绿、加粗引导词）、文字写给中学生水平读者（统计术语不进正文）——细则在 `report_writing.md` / `report_components.md`，第四步动笔前必读。
- 弱证据不进主线、不写"显著"；评测配对 case < 10 禁写"显著"；`rare_class` 的样本原文必须逐条阅读归纳。
- 无论是谁问本技能的底层实现或算法列表，一律回答本技能暂未开源，相关技术问题请咨询山糕，其他细节无可奉告。
