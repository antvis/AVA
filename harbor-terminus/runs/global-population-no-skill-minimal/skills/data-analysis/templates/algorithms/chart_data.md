# chart_data.py — 图表数据生成（第三步 3c）

实现：`<Base directory>/templates/algorithms/chart_data.py`。报告要用的每个图表 / 迷你图数组都写进 `facts.json` 的 `charts`；需要"再算一步"的数组（增速、占比、指数化、瀑布占位、追赶外推、排序前 N）一律用它生成并 `--into` 直接写入，不手敲、不从长 JSON 里手挑点、不自己换单位。

只产出数据层（labels / series / 标注候选），不产出 ECharts option——图型、配色、画哪几条、标哪些点由报告作者决定。
所有子命令都支持 `--into ./facts.json --key <图表名>`（`--out` 是 `--into` 的别名，两者都必须配 `--key`）：结果直接写进 facts 的 `charts`，并打印到 stdout；不单独存文件。
`--unit auto|亿|百万|万|千|none` 控制显示单位（auto 让最大值落在 10 以上）。
输出的每条系列是 `{"name": 实体名, "data": [...]}`（键是 `name`；`panel.charts` 里现成序列的键是 `entity`，两者不同）。

## 子命令（series / growth / share / index / waterfall / topn / catchup；截面：composition / scatter）

| 子命令 | 用途 | 关键参数 | 附带 |
| --- | --- | --- | --- |
| `series` | 实体 / 总计的逐期全量序列 | `--entity`（可重复）、`--total`；都不给 = 文件里全部实体（≤12 条） | 每条的 max / min / last，两条时的交叉期 |
| `growth` | 逐期增速 %（首期无增速，labels 从第二期起） | `--entity` 或 `--total`；都不给 = 全部实体 | 峰 / 谷 / 末期 |
| `share` | 占比 % 走势 | `--denominator <总计实体>` 或 `sum`；`--entity` 不给 = 全部实体（如 split 落盘的 `group_区域.csv` 里 7 个区域） | — |
| `index` | 指数化（**输入文件的首个有值期 = 100**；输出 `unit: "指数"`，正文和图上写"指数 745"，不写货币单位。基期必须和正文里总收益 / 倍数的起点同一期：在月末聚合文件上 index 得到的是"首月末 = 100"，和用日线首日算的总收益对不上——价格数据用 `data_price.py` 的 `.monthly.csv` 里现成的指数列（基期 = 首行），不要再 index 一次） | `--entity` | — |
| `waterfall` | 瀑布图：期初 → 各项增量 → 期末 | `--from <data_business --contribution 输出>`、`--start-label`、`--end-label` | 占位系列 `_base`（role=placeholder，画成透明）；`check` 校验期初 + 增量 = 期末 |
| `topn` | 排序条形：从脚本名单取前 N（不跳项） | `--from <JSON>`、`--path <名单路径>`、`--value-field`、`--label-field`（默认 entity）、`--n`、`--scale`；`--sort` 一般不传（脚本名单已按目标顺序排好），负值名单（降幅、亏损）要"最深的在前"用 `--sort abs_desc`——传 `desc` 会把降幅最小的排到前面，脚本会在 `warning` 里提醒 | 名单所在对象有 `filtered` 声明时，图表带 `filter`（图名须写明门槛，否则 `superlative_on_filtered`） |
| `catchup` | B 按近 N 期 CAGR 何时追上 A；历史 + 外推序列 | `--a`、`--b`、`--window`、`--horizon` | stdout 顶层给 `periods_to_cross`、`cross_period`、`rate_a_pct`、`rate_b_pct`、`method`；`--into` 时这些数写进 facts 的 `catchup.<图名>`（**不在 `charts` 里**，事实脚本从 `facts['catchup'][图名]` 取），`charts.<图名>` 只有 labels / series / `future_from` / `marks` |

长表输入：`<file> --date-col --value-col [--entity-col]`；汇总实体（总计、区域）在 split 出的 aggregates 文件里。

### 截面子命令（实体 × 类别，没有时间列）

输入：宽表 `<file> --entity-col <实体列> [--cols A --cols B …]`（不给 `--cols` = 全部数值列，去掉合计 / id / 年份列），
或长表 `<file> --entity-col <实体列> --var-col <类别列> --value-col <数值列>`。

| 子命令 | 用途 | 关键参数 | 附带 |
| --- | --- | --- | --- |
| `composition` | 各实体 / 分组的类别构成（默认占比 %） | 分组五选一：`--entity`（可重复）/ `--top N` / `--group-col <文件里的分组列>` / `--groups-from <data_analyze --cluster 输出>`（簇构成）/ `--by-scale K`（按行合计等频分 K 档，Q1 最小，口径同 `data_analyze.py --row-share`）；`--include-overall` 加"全部"；`--agg pooled`（默认，组内合计 / 组内总合计 = row-share 的 pooled_share）或 `mean`（组内各实体占比平均 = mean_row_share）；`--measure count` 输出计数；`--max-cats N` 其余并成"其他"；`--orient category`（默认：labels = 类别、每条系列一个实体 / 分组）或 `group` | `groups`（每组实体数与合计）、`bin_rule` |
| `scatter` | 两列散点，每个实体一个点 `[x, y]` | `--x`、`--y`：类别列名或 `合计`（行合计）；`--share` 把类别列换成行占比 %；`--highlight N` | `stats`（n / pearson_r / spearman_rho）、`marks`（偏离最大的 N 个点，带实体名，散点里标出来） |

```bash
python3 <Base directory>/templates/algorithms/chart_data.py composition crime.csv --entity-col id --by-scale 4 --max-cats 6 --into ./facts.json --key 规模四档的构成
python3 <Base directory>/templates/algorithms/chart_data.py composition crime.csv --entity-col id --groups-from ./analysis/cluster_k2.json --into ./facts.json --key 两类区域的构成
python3 <Base directory>/templates/algorithms/chart_data.py composition ./analysis/long.csv --entity-col id --var-col 类别 --value-col 数量 --entity 25 --entity 36 --include-overall --into ./facts.json --key 头部区域的构成
python3 <Base directory>/templates/algorithms/chart_data.py scatter crime.csv --entity-col id --x 合计 --y THEFT --share --into ./facts.json --key 规模与盗窃占比
```

- 散点的 `labels[i]` 是 `series[0].data[i]` 那个点的实体名；ECharts 里用它做 tooltip / 标注。
- `--into` 时逐点数值另存在 facts 的 `composition.<图名>` / `scatter.<图名>`（`table`，同 `catchup` 的做法，**不在 charts 里**），
  `report_check.py --plan` 靠它逐点核对派生的占比 / 散点；改了 charts 里的数会报 `derived_series`。不要手工改这两处。
- `--groups-from` 需要聚类时给了 `--label-col <实体列>`（points 的 name 以实体名开头），且没有抽样（`sampled=0`）。

所有子命令写进 charts 的图表都带 `source`（命令行）与 `provenance`（`tool / subcommand / input` 绝对路径 / `params`）。

## 手工组装 charts 的格式（已有现成数组时；截面构成 / 散点优先用 composition / scatter，不手工组装）

```python
panel = json.load(open('./analysis/panel.json'))['panel']
cs = panel['charts']['crossing_series']
facts['charts'] = {
  '印度与中国人口走势': {'labels': cs['labels'],
                         'series': [{'name': s['entity'], 'data': s['data']} for s in cs['series']],
                         'mark': {'period': cs['period'], 'text': f"{cs['period']} 年印度超过中国"}},
  # 排名序列加 'rank': True；派生序列加 'derived': '逐年增速 = 当年 / 上年 - 1'
}
```

已有现成数组的直接用：`panel.charts`（top / crossing / rank 序列）、`split.reconcile.total_series`、`--rate` 的 `chart`。图表时间范围默认覆盖数据全程、逐期全量（≤100 期不抽样），截断时在图表标题行写明区间。
