# data_import.py — 数据导入 / 场景检测 / 汇总行拆分 / 宽表转长表

实现：`<Base directory>/templates/algorithms/data_import.py`。第一步用它看样本、列类型、场景、质量、结构；**`schema` 输出有 `normalized` 时，第二步起所有脚本一律读 `normalized.file`，不再读原文件**（见下文"格式识别与 normalized 文件"）；实体列混有合计 / 区域 / 收入组这类汇总行时必须 `split` 拆出明细，第三步的排名 / 求和 / 占比 / 分布都在明细上算；`structure.wide_table` 非空（一行 = 实体，每列 = 一个类别的截面宽表）时先 `melt` 转成长表，再按类别 / 实体做分组、占比、集中度。自定义脚本里用 `load_data` 加载数据。

## CLI

```bash
# 前 N 行样本，确认列名。识别出非标准格式（键值对行 / 非默认分隔符）或读法可疑时，
# stdout 变成 {"source_format": …, "warnings": [...], "rows": [...]}，warnings 必须先处理
python3 <Base directory>/templates/algorithms/data_import.py preview <file> [--rows 5] [--encoding utf-8]
# 列类型 / 空值率 / 基础统计 + scene（场景）/ quality（质量体检）/ structure（粒度、冗余列、汇总行）
# + source_format（识别出的文件格式）/ normalized（欧式数字、dd-mm-yyyy 等转写后的标准 CSV，有就用它）
python3 <Base directory>/templates/algorithms/data_import.py schema  <file> [--sample 50000] [--out ./analysis/schema.json]
# 仅场景检测
python3 <Base directory>/templates/algorithms/data_import.py scene   <file>
# 拆出汇总行（structure.aggregate_candidates 确认后）；--grouping-file 给成套划分做逐期对账
python3 <Base directory>/templates/algorithms/data_import.py split   <file> --col <实体列> --exclude-file aggs.txt \
  [--exclude-value World ...] [--grouping-file groups.json] [--value-col V --date-col D --total World] --out ./analysis/split.json
# 截面宽表转长表（structure.wide_table 非空时）；注意 --out 是长表 CSV 路径（不是 JSON），
# 结果 JSON 默认与它同名（./analysis/long.json），--json-out 可改；stdout 第一行 _files 写明全部文件位置
python3 <Base directory>/templates/algorithms/data_import.py melt    <file> --id-col <实体列> [--cols A,B,C] \
  [--var-name 类别] [--value-name 数量] [--add-total] --out ./analysis/long.csv [--json-out ./analysis/melt.json]
```

`schema` 的 `total_rows` 是文件真实行数；大文件抽样时额外带 `sampled: true` 与 `analyzed_rows`。`split` 输出 `<stem>.detail.csv`（明细）+ `<stem>.aggregates.csv`（汇总行），`unmatched_values` 非空说明排除清单里的名字写错了。

## schema 输出：scene 场景检测

`schema` 输出 `scene` 字段：

```json
{"scene": "transaction", "confidence": 0.8,
 "evidence": ["日期列: ['date']", "金额列: ['amount']", "实体列: ['user_id']"],
 "suggested_modules": ["business"], "date_cols": ["date"]}
```

| scene | 判定信号 | suggested_modules |
| --- | --- | --- |
| `ohlc` | open/high/low/close 数值列 ≥3 | finance |
| `hr_roster` | 任职起止/组织/待遇类 列名信号 ≥2 类 | hr |
| `transaction` | 日期列 + 金额列 + 实体 ID 列 + 行数 ≥100 | business |
| `price_series` | 日期列唯一（≥95%）+ ≥2 个全正的数值列，列名像证券代码（MSFT / GSPC / 000001.SZ）或含价格类词（close / price / 收盘 / 净值 / 指数），相邻日期中位间隔 ≤ 8 天（日 / 周频）。排在 timeseries_metric 之前。输出带 `price_cols`、`benchmark_col`、`next`（必跑 `data_price.py`）。**价格水平不能做相关 / 排名 / 求和 / 贡献分解**，第一步之后先跑 `data_price.py`，相关 / 异常在它产出的 `.returns.csv` 上算，走势图用 `.monthly.csv` 的指数（见 `price.md`） | finance |
| `timeseries_metric` | 日期列基本唯一（已聚合指标表）+ 数值列 | forecast |
| `eval` | 列名含 eval/critic/benchmark 标记 + ≥1 类角色列，或 ≥3 类评测角色列（score/pass/model/case/rater/label/repeat）共现 | eval |
| `panel` | 文本实体列 × 时间列组合唯一（≥99%）、覆盖率 ≥50%、≥3 期、每实体 ≥3 行（国家 × 年、门店 × 月的指标表）；排在 transaction 之前 | panel |
| `personal_ledger` | 日期列 + 金额列 + 账单信号（收支方向列、支付方式列、≥30 行时交易对方列）且没有供应商列。收支方向列必须**取值**是收入 / 支出 / 不计收支 / 借 / 贷 / income / expense…（`price_direction` 的涨价 / 降价不算）；列名只撞 `channel` 的，取值要像支付方式（支付宝 / 微信 / 银行卡 / card…） | ledger |
| `procurement` | 供应商列（供应商 / vendor / 承包方 / 中标方 / contracted / contractor / adjudicatário）+（金额列 或 单价 × 数量）；合同 / 招标 / tender / contract 列名加分。公共工程合同（委托方 contracting、承包方 contracted、合同金额）命中这里 | procurement |
| `cross_section_wide` | 原本落到 generic，且 `structure.wide_table` 非空（一行 = 实体，≥3 个数值列各是一个类别，无时间列；如门店 × 品类销量、科室 × 项目人次）。confidence 0.7，evidence 写实体列和度量列数，输出带 `wide_table`。只替换 generic，不改其他场景的优先级 | core |
| `generic` | 未命中（兜底，只跑自动档） | —— |

`cross_section_wide` 的分析路径：`melt` 转长表 → 长表上 `data_analyze --groupby`（group-col = 类别或实体）、`data_business --pareto`（集中度）；类别间关系用占比口径——先在原宽表上 `data_analyze.py <宽表> --row-share --label-col <实体列> [--bins 4] --out ./analysis/share.json`（产出同名 `share.csv`：实体、合计、规模档、`<类别>_占比` 列，JSON 带 `next_commands`），再在 `share.csv` 上用 `*_占比` 列跑 `--correlation` / `--cluster`（直接拿计数做相关只会得到"大实体各类都多"）。没有分母列时 `quality.issues` 必带 `exposure_missing`，报告只能比"量"不能比"率"。

## schema 输出：quality 质量体检

`schema` 输出还带 `quality` 字段（数据质量体检，只报问题不改数据）：

```json
{"issues": [{"type": "partial_period", "column": "date", "count": 1,
             "detail": "2025-03 只覆盖 45%（数据边界 2025-03-14），按月汇总会偏低，不能当作下滑"},
            {"type": "placeholder", "column": "amount", "count": 23,
             "detail": "23 个占位值（N/A、999999 等）…", "examples": ["999999.0"]}],
 "date_range": {"date": ["2023-01-01", "2025-03-14"]}}
```

| type | 含义 | 处理建议 |
| --- | --- | --- |
| `null_rate` | 空值率 >5%（warn）/ >20%（alert） | alert 列作主指标时报告必须说明 |
| `duplicate_rows` / `duplicate_key` | 整行重复 / ID 列重复 | 计数、求和前去重 |
| `placeholder` / `default_value` | N/A、999999 等占位值 / 单值占比 ≥50% | 计算前视为空值 |
| `negative` | 以正数为主的列出现少量负值 | 判断是退款冲销还是录入错误 |
| `future_date` | 日期晚于今天 | 多为录入错误，排除 |
| `format_variant` / `whitespace` | 同值多写法 / 首尾空格 | 分组前统一 |
| `partial_period` | 首 / 末月只覆盖部分天数 | data_timeseries / data_insights 默认已剔除 |
| `missing_period` | 首末月之间整月无记录 | 解读相邻月跳变时说明 |
| `aggregate_rows` | 实体列疑似混有汇总行（来自 `structure`） | 确认后 `split` 拆出明细 |
| `redundant_columns` | 两列一一对应（名称 ↔ 代码） | 分组 / 交叉只用一列 |
| `round_number` | 整数取值里 ≥60% 以 0 / 5 结尾（随机约 20%） | 疑似估算 / 凑整；小幅差异的比较要谨慎，报告"数据说明"提一句 |
| `cross_column` | 跨列矛盾：结束日期早于开始日期；状态"已完成"但完成时间为空；占比 / 完成率这类有界比率列超出 0~1 或 0~100。变化率列（列名含 change / growth / vs / 涨跌 / 增速 / 同比 / 偏离…，或负值占 ≥5%）可正可负、可超 100，不查 | 计算时长 / 完成率前排除或修正这些行，并说明排除了多少 |
| `cardinality` | 基数与列名不符：叫 ID 却只有少数几个取值（数值型 id 列也查，`unique` 对 numeric 列同样给出）；像分类列却几乎每行不同 | 前者不能当唯一键去重 / 计数；后者不能直接分组（混入了自由文本） |
| `date_format` | 日期列 dd-mm / mm-dd 判不出（日、月都 ≤12，按分隔符惯例：`-` `.` → dd-mm，`/` → mm-dd），或两种写法混在一列；`severity: "warn"` | 确认数据来源地区；不对就先转成 yyyy-mm-dd 再分析 |
| `normalized` | 原文件有下游脚本读不对的写法，已转写成标准 CSV（排在 issues 第一条，detail 同 `normalized.hint`） | 第二步起读 `normalized.file` |
| `partial_year` | 首 / 末年不完整（数据只到 8 月、从 7 月才开始）：按年统计时这一年偏低。整数年份列、按月 1 号记的数据按粒度判断，不误报；带 `year` | 不和整年直接比（"2022 年回落 X%"是错的）：用各年同期比，或标明"截至 X 月"、不进同比 / 降幅 |
| `empty_list` | 对象名单字段（投标人、参与方）里有空列表 `[]`；全部为空时是 warn（字段没填） | 先判断 `[]` 是"0 个"还是"没有记录"（业务上不可能为 0 时只能是没记录）；没记录时计数 / 均值 / 趋势只在有记录的行上算，写明覆盖率。占比随年份变化大时带 `by_year` |
| `shared_value` | 一个整批金额挂在同一编号的每一行上（多标段招标共用的底价）：组内金额完全相同、另一金额列各行不同 | 求和按编号去重；逐行比价（折让率、完成率）只用编号下只有一行的记录，或先按编号汇总再比 |
| `magnitude_error` | 两个本该同量级的金额列（结算价 ≈ 合同价，逐行比值中位在 0.5–2），少数行差 8 倍以上，多为整 10ⁿ 倍（小数点 / 千分位丢失）；同一批错误行只报一次 | 求和、算比值（超支、偏离）前剔除或修正，写明条数和剔除前后的合计；只剔除最大的一两条不够 |
| `exposure_missing` | 全表数值列都是计数（非负整数为主，或列名含 count / 件 / 次 / 起 / cases / incidents），且没有分母 / 暴露量列（population / 人口 / area / 面积 / 户数 / 人数 / GDP / 营收……）；带 `severity: "warn"`，宽表计数场景必触发 | 计数高不等于率高：报告不能写"率"（犯罪率、发生率、渗透率），只能比"量"，并在局限里说明缺分母；比"率"要用户补人口 / 面积等分母 |

`quality.amount_totals`：每个金额列的合计 `{列: {raw, clean[, shared_by]}}`，`clean` 剔除了 `magnitude_error` 行、按 `shared_value` 的编号去了重。
`report_check.py` 用 `clean` 的最大值当"金额上限"：facts 或正文里超过它的金额（键名 / 句子不带"原始 / raw / 直接求和 / 虚高"）报 `exceeds_total`。

## schema 输出：must_handle 口径必处理项

会让结论整体走样的口径陷阱，汇总在 schema 输出最前面的 `must_handle`（stdout 一屏可见）：

```json
[{"id": "magnitude:initialContractualPrice / extra_details.totalEffectivePrice", "type": "magnitude_error",
  "column": "...", "what": "...38 行是 8 倍以上（约 100 倍 34 行……）", "do": "求和 / 比值前剔除或修正这些行……"}]
```

来源：`structure.aggregate_candidates`、`quality.sample_window`、首末年不完整（只取样本窗口列；没有就取第一个日期列）、
`magnitude_error`、`shared_value`、`empty_list`（alert，空列表 ≥10%）、`structure.alias_pairs`。
**每一项都要在 facts.json 的 `data_handling` 里按 id 写一句处理说明**（`{"<id>": "怎么处理 + 涉及多少行 / 金额"}`），
并写进报告的数据说明；`report_check.py --plan` 逐项核对，缺一项报 `data_handling_missing`。

**整数年份列**：数值列取值全是 1800–2100 的整数，且列名像年份（year / 年份 / 年度 / fy）
或取值基本连续（跨度 / 取值数 ≤ 2），会被当作时间列（`scene.date_cols`），不再当指标。
各脚本的 `--period` 缺省按日期列推断：纯年份列 → `Y`，其余 → `M`。

## schema 输出：structure 粒度 / 冗余列 / 汇总行

`schema` 输出还带 `structure` 字段（粒度 / 冗余列 / 汇总行，只报告不改数据）：

```json
{"grain": "一行 = Country Name × Year", "key_cols": ["Country Name", "Year"],
 "redundant_pairs": [["Country Name", "Country Code"]],
 "entity_col": "Country Name", "n_entities": 265, "entities": ["Aruba", "..."],
 "snapshot": "Year=2024",
 "aggregate_candidates": [{"value": "World", "confidence": "high", "reason": "名称含合计类词"},
                          {"value": "South Asia", "confidence": "medium", "reason": "名称像区域 / 分组，需确认"}],
 "reconcile": {"total_entity": "World", "total_value": 8141808945.0, "detail_sum": 8054388859.0,
               "gap_pct": 0.0107, "verdict": "明细之和与总计行基本一致，汇总行已识别完整"},
 "inflation": 10.92,
 "hint": "Country Name 列疑似混有 49 个汇总行，全表直接加总是明细的 10.92 倍……"}
```

- `high`：名称含合计词（World / Total / 合计 / 全国……），或最新一期数值 ≈ 其余明细之和。
- `medium`：名称像区域 / 分组（income、region、&、Asia、地区……），**可能误报**（South Africa），逐个确认。
- `entities`（≤300 个时给全）：逐个过一遍，找出名称信号没覆盖到的汇总行。
- `entity_col` 推断时排除日期列、长描述 / JSON / 链接 / 布尔列；公司 / 机构名（Lda、S.A.、Inc、有限公司……）不当汇总候选，只靠 `&` 命中且实体 >500 个（供应商名单）时也不算。总计行的值小于某个明细时不出 `reconcile`。
- `reconcile.verdict`：明细之和比总计多 >5% → 还有未识别的汇总行；少 → 明细缺成员或口径不同，占比分母用总计行。
- `inflation`：全表直接加总是明细之和的多少倍。
- `alias_pairs`：名称列 ↔ ID 列多对一（一个税号多种写法）。名称列要多数含字母，ID 列要是不带空格的短编码；同名对应多个 ID 的不超过 2% 时按最常见的 ID 归。逐行基本相同的两个 ID 列只留一对。实体分组 / 排名 / 集中度按 ID 列做。

### structure.wide_table 截面宽表

`structure` 还带 `wide_table`：一行 = 实体、每个数值列 = 一个类别的截面宽表（门店 × 品类销量、科室 × 项目人次）；不是宽表时为 `null`。

```json
{"entity_col": "area_id", "n_entities": 76,
 "measure_cols": ["theft", "burglary", "robbery", "..."], "n_measures": 10,
 "denominator_cols": ["population"],
 "hint": "宽表：一行 = 实体，每列 = 一个类别；按类别做占比 / 集中度 / 相关之前，先用 melt 转成长表"}
```

判定条件：有一列几乎逐行唯一（文本实体名，或整数 id——优先用 `entity_col`，整数 id 在 schema 里是 numeric，也能识别）+ ≥3 个数值列，这些列的列名不是时间（year / 月份 / 2019 / 2019Q1 这类列名是"实体 × 年"的面板宽表，不算）、不是 id / 排名；有随行变化的时间列就不是截面。`denominator_cols`（有才出现）是 population / 面积这类分母列，不进 `measure_cols`，各类别 ÷ 它才是率。整数 id 当实体时 `grain` / `key_cols` 也取它。

## melt 宽表转长表

`melt <file> --id-col <实体列> [--cols A,B,C] [--var-name 类别] [--value-name 数量] [--add-total] --out ./analysis/long.csv`

- `--cols` 缺省取 `structure.wide_table.measure_cols`；不是 schema 判出的宽表时退而取全部非时间 / 非 id 的数值列并在 `note` 里说明，不对就显式指定。
- `--out` 是长表 CSV 路径（默认 `./analysis/<输入文件名>.long.csv`），列为 `[实体列, 类别, 数量]`，一行 = 实体 × 类别；解析不了的单元格留空（`empty_cells` 计数），不计入合计。
- `--add-total` 另写 `<out 去掉扩展名>.totals.csv`（列 `[实体列, 合计]`）。
- 结果 JSON 存到 `--json-out`，默认与长表同名换扩展名（`--out ./analysis/long.csv` → `./analysis/long.json`）。`--out` 误给成 `.json` 时：JSON 存到那里，长表改写到同名 `.long.csv`，并在 `warnings` 里说明。stdout 同步打印，第一项 `_files` 列出全部文件：

```json
{"_files": "长表 CSV：./analysis/long.csv；实体合计 CSV：./analysis/long.totals.csv；本结果 JSON：./analysis/long.json（…）",
 "json_file": "./analysis/long.json",
 "long_file": "./analysis/long.csv", "totals_file": "./analysis/long.totals.csv",
 "id_col": "area_id", "var_cols": ["theft", "..."],
 "rows": 760, "columns": ["area_id", "类别", "数量"], "n_entities": 76, "n_vars": 10, "empty_cells": 0,
 "grand_total": 15060,
 "totals_by_var": [{"类别": "theft", "total": 3529, "share_pct": 23.43}, "...降序"],
 "totals_by_entity_top": [{"area_id": "6", "total": 1571, "share_pct": 10.43}, "...前 10"],
 "top_entities_share_pct": 87.74,
 "next": "下一步在长表上跑 data_analyze.py --groupby / data_business.py --pareto，group-col = 类别或实体……"}
```

`share_pct` 是百分数（23.43 即 23.43%），分母是 `grand_total`。`totals_by_var` / `totals_by_entity_top` 可直接进报告的类别结构和头部实体段落；按 `next` 在长表上跑分组 / 集中度；类别间关系先 `data_analyze.py <宽表> --row-share --label-col <实体列>`，再在产出的 `share.csv` 上用 `*_占比` 列跑 `--correlation` / `--cluster`。数量是计数不是率，没有分母列时只能比"量"。

## split 拆出汇总行与对账

`split` 输出 `detail_file` / `aggregates_file` / `excluded_values` / `unmatched_values`
（排除清单里写错、在数据中找不到的值）。实体名里常有逗号（`Korea, Rep.`），清单用文件每行一个。

`split` 的 `reconcile`（有汇总行时输出，可选 `--value-col` / `--date-col` / `--total` 指定，默认自动推断）
是确认拆分后的权威对账，报告里的对账数字只取这里：
- `total_entity` / `total_value` / `detail_sum` / `gap` / `gap_pct`（**百分数**，0.29 即 0.29%）/ `gap_pct_range`（逐期范围）
- `inflation`：全表直接加总 ÷ 总计行；`verdict`：一致 / 明细偏少（有未单列成员，写明差额）/ 明细偏多（还混着汇总行）
- `total_series`：总计行逐期序列 `{unit, divisor, labels, data}`，单位已换算，总量走势图照抄

`--grouping-file groups.json`（`{划分名: [成员汇总行...]}`）→ `groupings[]`：每套划分的 `max_gap_pct` / `last_gap_pct`（成员之和比总计行少多少，百分数）与 `verdict`
（≤0.5% 为完整划分；偏少 = 有成员未归类，差额单列"未分类"；偏多 = 成员重叠，不是一套划分）。哪些汇总行是一套按名称判断，这里只负责逐期对账。
每套对账成功的划分同时落盘一个只含这套成员的 CSV：`groupings[].file`（`<out-dir>/<stem>.group_<划分名>.csv`）和汇总的 `grouping_files {划分名: 路径}`。
第三步 L2 / L3 直接在它上面跑（`chart_data.py share <file> --denominator sum`、`data_business.py <file> --contribution / --mix`），不用再从 aggregates 文件里手工过滤成员（实体名含逗号时 awk / grep 会漏）。

`schema` 的 `reconcile` 按全部候选（含未确认的 medium）粗算，只用来发现漏识别，不进报告。

## 格式识别与 normalized 文件

`load_data` / `preview` / `schema` 在读文件时自动识别，结果写进 `schema.source_format`（`preview` 的 stdout 也带）：

- **键值对行**（`id,0;ARSON,3;ASSAULT,183;…`，每行"键,值;键,值;"）：识别对分隔符（`;` `|` 制表符 `&`）和键值分隔符（`,` `:` `=`），按键展开成宽表，列 = 所有行键的并集。`source_format.kind = "kv_lines"`；各行键不一致时 `keys_consistent: false`、`keys_partial: {键: 出现行数}`，并在 `load_warnings` 里说明，缺的格留空。
- **分隔符**：`.csv` 默认逗号，只有逗号切不出"表头与数据行列数一致"的表、分号 / 制表符 / 竖线能切出时才换（欧式 CSV 常用分号）；`.txt` / `.tsv` 依次试制表符、逗号、分号、竖线。换了分隔符时 `kind = "delimited"`。
- **兜底警告**：仍然只读出 1 列、且列名 / 取值里含分隔符时，`load_warnings`（preview 的 `warnings`）明确提示格式没识别对——不要在这种结果上分析，先看原文、转成标准 CSV 再导入。

**数字写法**（`columns[]` 里 numeric 列的 `parse` / `number_format` / `decimal` / `currency`，只在不是 `float()` 能直接读的写法时出现）：

| `parse` | 写法 | 例 |
| --- | --- | --- |
| `decimal_comma` | 欧式：`.` 或空格是千分位、`,` 是小数点，货币符号可在前或后 | `184.036,98 €` → 184036.98；`1 234,56 EUR`；`12,5` → 12.5 |
| `money` | 美式千分位 / 货币符号 / 单位 / 括号负数 | `¥1,234.50`、`(1,000)`、`1.2万`、`184036.98 €` |

整列一起判小数点：同时有 `.` 和 `,` 的值以最后出现的为小数点；`1,234` 这类单看两可的值按整列多数写法解析（欧式列里 `350.000` = 350000）。两种写法混在一列时有 `number_format_mixed` 提醒。

**日期写法**（text 列的 `date_format`）：`{"format": "dmy", "pattern": "dd-mm-yyyy", "sep": "-", "share": 1.0}`。整值匹配并校验年月日（`45231300-8` 这类 8 位编码加校验位、`1480/2012` 这类公告号不再被当日期）。`format` ∈ `ymd` / `ym` / `ymd_compact` / `cn` / `dmy` / `mdy`；dd-mm 与 mm-dd 看有没有 >12 的段判定，判不出时 `ambiguous: true` 并出 `date_format` 质量提示。

**normalized 文件**：有 `decimal_comma` / `money` 数字列、`dmy` / `mdy` / 点分隔日期列，或 `source_format` 是键值对 / 非默认分隔符时，`schema` 把整份数据（抽样时也是全量）转写成标准 CSV：`<--out 所在目录>/<原文件名>.normalized.csv`（不给 `--out` 时在 `./analysis/`）。列名不变，数字是纯数字，日期是 `yyyy-mm-dd`（年月列 `yyyy-mm`，带时间的保留时间）。

```json
"normalized": {"file": "/abs/analysis/dados.normalized.csv", "rows": 5258,
  "conversions": [{"column": "publicationDate", "kind": "date", "format": "dmy", "from": "dd-mm-yyyy", "to": "yyyy-mm-dd"},
                  {"column": "initialContractualPrice", "kind": "number", "decimal": ",",
                   "from": "欧式数字：…（'184.036,98 €' → 184036.98）", "to": "纯数字…"}],
  "hint": "…第二步起 split / melt / data_analyze / … 一律读 normalized.file，不要再读原文件"}
```

为什么必须换文件：下游 `data_timeseries.parse_date` 把 `05-03-2020` 当 5 月 3 日、`25-12-2020` 直接丢掉；`data_analyze` 用 pandas 读 CSV，不认 `184.036,98 €`，`.txt` 按制表符读。自定义脚本里用 `load_data(path, normalize=True)` 得到同样的转写结果。

## 导入细节（JSON / JSONL / 编码 / 抽样）

JSON/JSONL 导入增强：`.jsonl` 逐行解析；嵌套字段点路径展开（`evaluation.anchor`）；
`.json` 顶层 dict 自动探测最大的 list-of-dicts 字段作为记录数组（如 critic.json 的 `scores`）。
对象数组字段（投标人名单、发包方 / 承包方）保留为 JSON 字符串列，同时展开成派生列（schema 的 `derived_columns`，normalized 文件里也有）：
`<列>.<ID 键>`（nif / vat / code / id……，多个按排序用 "; " 连接，联合体 "A; B" 与 "B; A" 是同一个）、`<列>.<名称键>`（description / name……）、
`<列>.n`（数组长度，`[]` 记为空值；只在名单常有 2 个以上成员时生成）。实体分组 / 去重 / 排名用 ID 派生列，
`structure.alias_pairs` 会把顶层名称列和它配对（如 `contracting` ↔ `extra_details.contracting.nif`）。
别名全量对照（ID → 各种写法）落盘在 `<stem>.aliases.json`（alias 条目的 `variants_file`），`report_check.py` 用它查同一实体被拆成两个（`entity_split`）。

行为说明：
- `schema` 抽样时 `total_rows` 始终是**文件真实行数**，并附 `sampled: true` 与
  `analyzed_rows`（实际参与列分析的行数），不要把 `total_rows` 当抽样量。
- CSV 默认按 `utf-8-sig` 读取：无 BOM 时与 utf-8 等价，有 BOM 时自动剥离，
  避免首列列名带不可见 BOM、与 data_analyze 看到的列名不一致。

## Python API

```python
import sys, os
sys.path.insert(0, '<Base directory>/templates/algorithms')
from data_import import load_data, get_schema, melt_wide, parse_money, normalize_records

records = load_data('/用户已确认的绝对路径/sales.csv')        # 全量加载
records = load_data('dados.json', normalize=True)             # 欧式数字 / dd-mm-yyyy 转成纯数字 / ISO 日期
recs, plan = normalize_records(records)                        # 同上，另返回转写了哪些列
parse_money('184.036,98 €')                                    # 184036.98；欧式列里单看两可的值传 decimal=','
records = load_data('big.csv', sample=100000)                 # 大文件均匀抽样
records = load_data('encoded.csv', encoding='gbk')            # GBK 编码
schema  = get_schema(records)                                  # 列类型/空值/统计
col_names = [c['name'] for c in schema['columns']]
num_cols  = [c['name'] for c in schema['columns'] if c['type'] == 'numeric']
melted  = melt_wide(records, 'area_id', ['theft', 'burglary'])  # 宽转长：{'long', 'totals', 'summary'}
```

`load_data` 返回 `list[dict]`，每行一个字典，键为列名，值是原文字符串（`normalize=True` 时按 schema 的 `normalized.conversions` 转写）。`melt_wide` 的 `long` 是长表记录，`summary` 与 `melt` 子命令 stdout 的合计 / 占比字段一致。

## 常见错误处理（加载 / 编码 / 依赖）

| 情况               | 处理                                                                   |
| ------------------ | ---------------------------------------------------------------------- |
| GBK 编码乱码       | `load_data(file, encoding='gbk')`                                      |
| Excel 多 Sheet     | 默认读第一个；需其他 Sheet 用 `pd.read_excel(file, sheet_name='名称')` |
| 大文件（>50 万行） | `load_data(file, sample=200000)`                                       |
| 缺少 pandas        | `pip install pandas openpyxl`                                          |
| 列名不确定         | 先用 `data_import.py preview` 查看前 5 行                              |
| 只读出 1 列 / 有 warnings | 看原文前几行；键值对行、分号 CSV 已自动识别，仍报警的手工转成标准 CSV |
| 欧式数字 / dd-mm-yyyy | 用 schema 落盘的 `normalized.file`，或 `load_data(file, normalize=True)` |
