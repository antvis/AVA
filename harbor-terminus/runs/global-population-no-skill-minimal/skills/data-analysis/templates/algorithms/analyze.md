# data_analyze.py — 通用统计 / 检验 / 图表数据准备

实现：`<Base directory>/templates/algorithms/data_analyze.py`。常规分析优先直接调 CLI；组合计算写自定义脚本导入库函数。依赖 `pip install pandas openpyxl`，`--outliers` 额外需要 `scipy`；进阶方法（KDE / 聚类 / 降维 / 季节分解）在 `advanced.md`，需要 `numpy`。多个模式可以一次调用组合：`--describe --correlation --outliers --value-col revenue`。

## 通用行为（所有模式）

通用行为（所有模式）：
- 列名写错 → 输出 `{"error": "列不存在: [...]", "available_columns": [...]}` 并**非零退出**，
  据此纠正列名重跑，不要基于空结果下结论；
- 运行中单模式出错不中断其他模式，错误汇总进输出 JSON 顶层 `errors` 数组；
- 输出 JSON 已消毒：NaN / Inf 一律转 `null`，可直接 `json.loads`。

## 基础模式

### --describe 全列统计

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py sales.csv --describe
```

行列数、类型、均值、分位数 p1~p99、偏度、头部 10% 占比、空值。`numeric_summary` 每列另有 `p1 / p5 / p90 / p95 / p99`、`skewness`、`mean_vs_median_pct`（均值比中位数高多少 %）、`top10_share`（非负列头部 10% 行占总量比例）——偏态指标描述典型水平用中位数，并用这些字段说明长尾。

### --timeseries 时序聚合

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py sales.csv --timeseries --date-col date --value-col amount --period M   # --period: M月 Q季 Y年 W周 D日
```

`--period` 缺省按日期列推断：整数年份列（`2021` / `2021.0`，如 `close_year`、`Year`）→ Y，其余 → M；
整数年份列显式给了比年更细的 `--period` 会改回 Y 并在 `timeseries.warnings` 说明。
`dd-mm-yyyy` / `mm/dd/yyyy` 这类文本日期按整列判定日月顺序（规则同 `timeseries.md`，`--ks` / `--decompose` 同此）；这种写法只解析到日，时分被忽略。
输出逐期 `{period, total, count}`，只做聚合；变点 / 异常 / 同环比 / 预测 / 速度动态用 `data_timeseries.py`。

### --groupby 分组对比

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py sales.csv --groupby --group-col region --value-col revenue --top 10
```

各组 mean / median / sum / std / count。`--sort` 决定排序与取 `--top` 的依据：

| `--sort` | 用途 |
| --- | --- |
| `sum`（默认） | 规模 Top N（销售额、计数等可加指标） |
| `mean` / `median` | 均值型指标、比率列（客单价、完成率）看"谁的水平最高"；`median` 抗极值 |
| `count` | 样本量最多的组 |
| `group` | 按组名升序（分档 `Q1…Q4`、有序类别），配 `--row-share` 的 S4 用 |

输出 `groupby.sort_by`、`groupby.top`，每列另有 `n_groups`（取 top 前的总组数）。

### --correlation 相关矩阵

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py f.csv --correlation                              # 自动选列
python3 <Base directory>/templates/algorithms/data_analyze.py f.csv --correlation --value-col price --value-col qty --value-col delay   # 只用这几列
python3 <Base directory>/templates/algorithms/data_analyze.py ./analysis/stocks.returns.csv --correlation      # 价格类数据：在 data_price.py 产出的收益率文件上算
```

**价格 / 指数 / 净值序列禁止直接在价格水平上算相关**：几条都在涨的价格序列两两相关都是 0.9，那是共同趋势，不是同涨同跌；按逐期收益率算往往只有 0.4–0.6，结论会完全不同。场景 `price_series`（或列是股价 / 指数 / 净值）时先跑 `data_price.py`，用它输出的 `return_correlation` 或在 `<stem>.returns.csv` 上跑本模式。时序累计量（累计销量、累计用户）同理，先差分再算。

选列：给了 `--value-col`（可重复，≥2 列）就**只用这些列**（`selection: "explicit"`；其中像 id / 年份 / 编码的列照样保留，
但在 `warnings` 里提示）；不给时取全部数值列并自动剔除非指标列（`selection: "auto"`），见下文 `excluded_cols`。

输出 `columns` + `matrix`（Pearson，可直接用于 heatmap）、`spearman_matrix`、`strong_pairs[].{a, b, r, spearman}`、`nonlinear_pairs[]`（|ρ|≥0.5 且 |ρ|−|r|≥0.15 → 单调非线性关系，线性相关会低估）。

`heatmap_data` 字段：下三角三元组 `[xIdx, yIdx, r]`（不含对角线，r 已 round 2 位），
直接作 §6b 相关性热力图 series.data；轴类目用 `columns` 字段（x / y 两轴同一份、同一顺序，
本地化按位置逐个换名，不增删、不重排——索引是按 `columns` 数的，手删一列就全错位）。
`excluded_cols[]`：自动选列时剔除的列及原因——
`id_like`（id / 编号 / 序号列，按列名或"几乎全唯一的连续整数"识别，见 `data_import.is_id_col`）、
`year`（整数年份列）、`code_name`（取值全为整数且列名像编码：nif / vat / cpv / nace / zip / phone / sku / code /
编码 / 代码 / 税号 / 邮编 / 电话 …，如税号、CPV 大类代码）、`fixed_width_code`（取值全为整数、位数全相同且 ≥9 位、
取值数 ≥10，如未按名识别的税号 / 电话）、`constant`（只有一个取值）。标识列和指标相关没有含义，
进了矩阵只会多出一行无意义的格子并把轴标签挤歪；被误剔除的列用 `--value-col` 显式指定即可保留。
`data_insights.py` 分类列时同样把数值型 id 列归到分类列（可被识别为实体 id），不再对它算
相关 / 偏度 / 离群值。

### --row-share 截面宽表行构成（实体 × 类别）

截面宽表（无时间列，一行 = 一个实体，每列 = 一个类别的计数 / 金额，如 76 区 × 10 类案件）上，
"总量大的实体各类都多"是规模效应；要看**构成**，先把每行除以行合计。SKILL.md 截面阶梯 S3 / S4 直接在它的输出上跑：

```bash
# 1) 占比表：CSV 与 --out 同名（./analysis/crime_share.csv）
python3 <Base directory>/templates/algorithms/data_analyze.py crime.csv --row-share --label-col id [--bins 4] \
  --out ./analysis/crime_share.json
# 2) S3 画像分型：占比口径聚类 / 相关（--value-col 逐个给占比列，输出 next_commands 里有现成命令）
python3 <Base directory>/templates/algorithms/data_analyze.py ./analysis/crime_share.csv --cluster --label-col id --k 3 \
  --value-col "ARSON_占比" --value-col "THEFT_占比" … --out ./analysis/share_cluster.json
python3 <Base directory>/templates/algorithms/data_analyze.py ./analysis/crime_share.csv --correlation \
  --value-col "ARSON_占比" --value-col "THEFT_占比" … --out ./analysis/share_corr.json
# 3) S4 规模 × 构成：按规模档分组看各类占比（--sort group 让 Q1…Q4 按顺序）
python3 <Base directory>/templates/algorithms/data_analyze.py ./analysis/crime_share.csv --groupby --group-col 规模档 --sort group \
  --value-col "ARSON_占比" --value-col "THEFT_占比" … --out ./analysis/share_by_tier.json
```

参数：`--label-col` 实体列（缺省取第一个文本列，没有就取被识别为 id 的数值列）；`--value-col` 可重复，指定类别列
（缺省 = 全部数值列，剔除 id / 年份 / 编码列，见 `excluded_cols`）；`--bins N` 按行合计等频分 N 档（默认 4 = 四分位，`0` 不分档）。
类别列含负值时报错（构成占比只对非负量有意义）；空格按 0 计；行合计为 0 的行占比为空、不参与分档（`warnings`）。

占比表 CSV（`row_share.share_csv`）列：实体列、`合计`、`规模档`（`Q1` = 合计最小 … `QN` = 最大）、`<类别>_占比`（%，每行和 = 100）。
**不含原始计数列**——S3 / S4 用 `--value-col` 显式给占比列，不要让 `--cluster / --correlation` 自动选列把 `合计` 混进特征。

JSON 输出 `row_share.{share_csv, label_col, value_cols, share_cols, excluded_cols, total_col, bin_col, share_unit, n_rows,
n_zero_total, grand_total, overall_share, bins[], bin_rule, bin_contrast[], next_commands, warnings}`：
- `overall_share`：全表合并构成（列合计 / 总合计，%），S1 的类别构成；
- `bins[].{bin, n, total_min, total_max, total_sum, total_share_of_all, pooled_share, mean_row_share}`：
  每档实体数、合计范围、该档占全部总量的比例；`pooled_share` = 档内各列合计 / 档内总合计（"这一档整体的构成"），
  `mean_row_share` = 档内各实体占比的简单平均（= S4 `--groupby` 输出的 `mean`）；两者差别大说明档内有大实体主导；
- `bin_contrast[].{col, Q1_pct, QN_pct, diff_pp}`：最小档 vs 最大档的合并构成之差（百分点，按 |差| 降序）——
  S4 的主结论"规模越大的实体，X 类占比越高 / 越低"直接取这里；
- `next_commands`：S3 聚类、S3 相关、S4 分档 groupby 的完整命令（`<Base directory>` 换成实际路径，自己加 `--out`）。

### --outliers 异常检测

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py sales.csv --outliers --value-col amount
```

Z-score |z|>3（需 scipy）。输出离群记录与偏离度，截面异常；时序异常用 `data_timeseries.py --anomaly`（季节调整后不会把周期性高峰误报为异常）。

### --distribution 数值分布

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py prices.csv --distribution --value-col price
```

分位数 + 直方图分箱。看平滑分布形态（多峰 / 长尾）用进阶的 `--kde`。

## 检验与对比

### --group-test 组间差异显著性

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py f.csv \
  --group-test --group-col region --value-col revenue
```

2 组 → Welch t（scipy 缺失时正态近似）；>2 组 → 一元 ANOVA F + eta²。
输出：`groups[]`（均值/中位数排名）、`extreme_pair.cohens_d`（最高 vs 最低组效应量）、
`test.{method, p_value}`。**p ≥ 0.05 时不要在报告里说"差异显著"。**

按指标形态补充更合适的检验，`recommended_test` 指明报告该引用哪个字段：

| 指标形态（`shape`） | 补充字段 | 报告怎么说 |
| --- | --- | --- |
| 0/1 二值（转化、通过、流失） | `test_proportion`：2 组两比例 z（差值 `diff_pp` 及 `ci95_pp`、Cohen's h），>2 组卡方 + 各组 `rates` | "比例相差 X 个百分点" |
| 偏态（\|偏度\| ≥ 1，金额 / 时长） | `test_rank`：2 组 Mann-Whitney（`rank_biserial`），>2 组 Kruskal-Wallis（`epsilon_sq`）；`extreme_pair.median_diff` 及 `median_diff_ci95` | "中位数相差 X"，不用均值差 |
| 其余 | 沿用 `test`；`extreme_pair.mean_diff_ci95` | "均值相差 X（区间 a~b）" |

`--describe` 的 `numeric_summary` 每列另有 `p1 / p5 / p90 / p95 / p99`、`skewness`、
`mean_vs_median_pct`（均值比中位数高多少 %）、`top10_share`（非负列头部 10% 行占总量比例）。

### --ks 两样本分布对比

```bash
# 分组对比（样本量最大的两组）
python3 .../data_analyze.py f.csv --ks --value-col price --group-col channel
# 时间漂移（按日期排序前半 vs 后半）
python3 .../data_analyze.py f.csv --ks --value-col price --date-col date
```

输出：`ks_d`、`p_value`、`significant`、`median_shift_pct`。分布形态对比可配双 KDE 曲线（§12）。

### --crosstab 交叉卡方残差

```bash
python3 .../data_analyze.py f.csv --crosstab --dim-col region --dim-col category \
  [--value-col amount]   # 给 value-col 按金额加权，否则按行数
```

输出：`chi2/p_value`、`matrix`（可直接画 heatmap §6）、
`significant_cells[]`（调整残差 |r|≥2 的格子，正=高于期望，负=低于期望）。

## 图表数据准备模式（结果直接喂对应图表模板）

### --boxplot 分组五数概括

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py f.csv \
  --boxplot --value-col score --group-col model [--max-groups 10]
```

输出：`groups`（组名，按中位数降序）、`boxes[i] = [触须下限, Q1, 中位数, Q3, 触须上限]`
（1.5IQR 触须）、`outliers = [[组索引, 值]]`（每组 ≤20 个）、`counts`。
直接填 chart_examples §19 模板；每组需 ≥5 个数值。

### --wordfreq 词频（词云数据）

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py f.jsonl \
  --wordfreq --text-col note [--text-col title] [--top 60]
```

输出：`words = [{name, value}]`（词云 series.data 直接可用）、`method`
（`jieba` / `ngram_fallback`）、`n_docs`。jieba 未安装时回退 2-12 字 n-gram +
内置停用词 + 碎片抑制；不指定 `--text-col` 时自动取平均长度最长的文本列。

### --network 关系网络

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py edges.csv \
  --network --source-col from --target-col to [--weight-col cnt] [--max-nodes 50]
```

输出：
- `nodes = [{name, value(强度), degree, category(社区编号), hx, hy}]` —— graph series
  直接可用；`hx/hy` 是 BFS 分层的层次布局坐标（0-100），渲染端布局切换控件依赖它
- `links = [{source, target, value}]`（≤200 条，按权重降序）
- `matrix = {names, data}` —— top15 节点邻接矩阵三元组，套 §6 通用热力图
- `communities`（标签传播社区，按规模排序）、`hubs`（top5 强度节点）、
  `n_components`（连通分量数）、`dropped_nodes`（超出 max-nodes 被截断的数量）

## Python API 与自定义脚本

**基础库函数**（标准库，无额外依赖）：

```python
from data_analyze import groupby_agg, timeseries_agg, correlate

# 分组聚合  agg: 'sum'|'mean'|'count'|'max'|'min'
top = groupby_agg(records, group_col='region', value_col='revenue', agg='sum', top=5)
# → [{'region': '华东', 'revenue': 128000.0, '_count': 45}, ...]

# 时序聚合  period: 'M'|'Q'|'Y'|'W'|'D'
monthly = timeseries_agg(records, date_col='date', value_col='amount', period='M')
# → [{'period': '2024-01', 'total': 12345.0, 'count': 42}, ...]

# 双列 Pearson 相关系数
r = correlate(records, col_a='price', col_b='sales')  # → 0.8234
```

### 库函数（自定义脚本导入）

```python
from data_analyze import spearman, theil_sen
spearman(records, 'price', 'sales')      # → float，秩相关
theil_sen(ys)                            # → {slope, intercept, n}，稳健斜率
```

**完整自定义脚本模板**（脚本必须落盘执行，规则见 SKILL.md 第三步 3a）：

```python
import sys, os, json
sys.path.insert(0, '<Base directory>/templates/algorithms')
from data_import import load_data
from data_analyze import groupby_agg, timeseries_agg, correlate

records     = load_data('/path/to/sales.csv')
monthly     = timeseries_agg(records, date_col='date', value_col='amount', period='M')
top_regions = groupby_agg(records, group_col='region', value_col='revenue', agg='sum', top=10)
r           = correlate(records, col_a='price', col_b='quantity')

print(json.dumps({'monthly': monthly, 'top_regions': top_regions, 'price_qty_r': r}, ensure_ascii=False))
```
