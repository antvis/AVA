# data_timeseries.py — 时序专项（变点 / 同环比 / 异常 / 预测 / 日历效应 / 连涨跌 / 速度动态 / 滞后相关）

实现：`<Base directory>/templates/algorithms/data_timeseries.py`。时序数据必跑 `--anomaly --changepoint`（区分单点异常与持续变点）和 `--rate --changepoint`（L1 / L4 速度动态）；面板数据（实体 × 时间）用 `--where "实体列=实体"` 取总计实体或单个实体的序列。

## 共用参数与行为

所有模式共用：`--date-col --value-col --period D|W|M|Q|Y --agg sum|mean|median|count|max|min|first|last`。
`--agg`：期内聚合方式，默认 `sum`（流量指标）；均值型指标用 `mean`，偏态（金额、时长）看典型水平用 `median`；
存量指标（余额、库存、人口）在比 period 细的明细上取期末值用 `last`、期初值用 `first`（按日期取期内最晚 / 最早一条）。
`--period` 缺省按日期列推断（整数年份列 → Y，其余 → M）；整数年份列显式给了比年更细的 `--period` 会改回 Y，
输出顶层 `warnings` 说明（否则期键变成 "2015-01" 这类假月份，CAGR、季节周期全错）。
`--date-col` 缺省时按原始行序（仅限已排序数据）。
**不接受 `--sample`**（argparse 直接拒绝；抽样只有 data_analyze / data_insights 支持）。
**日月顺序按整列判定**：`dd-mm-yyyy` / `dd.mm.yyyy` / `dd/mm/yyyy` / `mm/dd/yyyy` 这类"两段 + 四位年"的写法，
整列里有第一段 >12 的值 → 日在前，有第二段 >12 的值 → 月在前；全部 ≤12 看不出来时 `-` / `.` 按日在前、`/` 按月在前
（与 `data_import.py schema` 的 `date_format` 同规则，schema 标 `ambiguous` 时要向用户确认）。实际采用的顺序写在输出顶层 `date_order`（`dmy` / `mdy`）。
ISO（`YYYY-MM-DD`）、`YYYYMMDD`、中文日期、整数年份列不受影响。`data_business.py` / `data_analyze.py` 的日期列同此规则。
日期列解析率为 0 时直接报错，并给出样例值与支持格式清单
（含 `YYYY年M月D日`、`YYYY.M.D` 等中文/点分隔格式）；据此换列或预处理，不要硬猜。

**不完整期自动剔除**：原始数据比 `--period` 细（如日度数据按月汇总）且 `--agg` 为
sum / count / first / last 时，只覆盖部分天数的首 / 末期会被剔除（数据截至 15 号的当月合计天然偏低，
会被误判为骤降）。输出顶层 `series_quality` 列出 `partial_periods`（含 coverage）、
`missing_periods`（首末期间整期无记录）、`n_future_dates`；`--keep-partial` 保留不完整期。
data_insights 的时序洞察同规则剔除，并写入 `warnings`。

**面板数据取单实体序列**：`--where "COL=VALUE"`（可重复）只保留匹配行；不加时所有实体
按期加总（含汇总行就是重复加总）。值不存在时报错并给出 `available_values`。
`--period Y` 时季节周期长度默认 1（年度数据不做季节分解）。

```bash
python3 <Base directory>/templates/algorithms/data_timeseries.py f.csv --anomaly --changepoint --date-col date --value-col amount --out ./analysis/ts.json   # 时序必跑
python3 <Base directory>/templates/algorithms/data_timeseries.py f.csv --rate --changepoint --date-col date --value-col amount --out ./analysis/rate.json   # 速度动态（L1 / L4 必跑）
python3 <Base directory>/templates/algorithms/data_timeseries.py pop.detail.csv --anomaly --changepoint --date-col Year --value-col Value --where "Country Name=China"   # 面板取单实体
```

### --changepoint 变点检测

```bash
python3 <Base directory>/templates/algorithms/data_timeseries.py f.csv \
  --changepoint --date-col date --value-col amount [--max-changepoints 5]
```

二分分割 + BIC 型惩罚（σ² 由一阶差分估计）。
输出：`breakpoint_periods[]`、`segments[].{start_period, end_period, mean, slope, n}`、
`gain_ratio`（分段后 SSE 下降比例，≥0.3 才算显著结构变化）。
viz：折线 + markLine 竖线标变点 + 分段均值。

### --compare 同比 / 环比

```bash
python3 .../data_timeseries.py f.csv --compare --date-col date --value-col amount
```

输出：`series[].{period, value, mom_pct, yoy_pct}`（yoy 按年份回推 period key，缺失期安全；
`--period Y` 时 yoy_pct 也有值 = 对上一年）、
`summary.{latest, yoy_best, yoy_worst, mom_best, mom_worst, yoy_sign_flips[]}`。
`yoy_sign_flips` 是同比转正/转负拐点——报告叙事高价值素材。
viz：柱图画 yoy_pct（正红 `#fb8072` 负绿 `#b3de69`，与 kpi-row 卡片的红涨绿跌一致，全报告语义色统一）+ 折线 value 双轴。

### --anomaly 季节调整残差异常

```bash
python3 .../data_timeseries.py f.csv --anomaly --date-col date --value-col amount \
  [--period-len 12]   # 月度年周期=12、日度周周期=7；缺省按 --period 推
```

先季节性分解去季节项，再滚动中位数去趋势，残差做 MAD 稳健 z 检验（|z|>3）。
**比裸 Z-score 的优势：周期性低谷/高峰不会误报为异常。**
**价格 / 指数 / 净值序列不在价格水平上跑**：价格是随机游走，去趋势残差的"6 个标准差"既不稳定也没法向读者解释。改在 `data_price.py` 产出的 `<stem>.returns.csv`（逐期收益率）上跑 `--anomaly --value-col <标的>`，异常就是"单日涨跌幅异常大的日子"，报告写"X 月 X 日单日跌 8.7%，是全期第 2 大单日跌幅"（数值取 `data_price.py` 的 `best_day / worst_day` 或本模式输出），不写"偏离趋势 6 个标准差"。
输出：`anomalies[].{period, value, residual_z}`、`max_z`、`method`（stl/detrend）。
viz：折线 + markPoint 标异常时段。

### --forecast Holt-Winters 预测

```bash
python3 .../data_timeseries.py f.csv --forecast --date-col date --value-col amount \
  [--horizon 6] [--period-len 12]
```

时序 ≥2 周期自动带季节项（additive），否则退化 Holt 线性；参数网格粗搜。
输出：`forecast[].{h, value, lower, upper}`（±1.96·RMSE·√h 近似区间）、
`model/alpha/beta/gamma/rmse/trend_per_period`。
viz：历史实线 + 预测虚线 + 置信带；**报告必须说明区间是近似值**。

朴素基线与回测：`naive_forecast`（有完整季节周期时为季节朴素 = 上一周期同期，否则 = 最新一期）；
`backtest` 留出最后 h 期（h = min(horizon, n/4)）比较模型与朴素基线的 `model_mae / naive_mae`、
`model_mape_pct / naive_mape_pct`，`beats_naive` 为 false 时模型并不比照抄更准——
报告只能写"按近年趋势外推"，给范围不给精确值。

### --calendar 日历效应

```bash
python3 .../data_timeseries.py f.csv --calendar --date-col created_at [--value-col amount]
```

先按天汇总（不给 `--value-col` 时按记录数），再分组做 Kruskal-Wallis：`weekday`（星期几，
另给 `weekend_vs_weekday`）、`month_part`（上 / 中 / 下旬，跨度 ≥60 天）、`hour`（时间戳带时分时，
另给 `peak_hours`）。每个维度输出 `means[]`、`peak / trough`、`peak_ratio`、`p_value`、
`epsilon_sq`（效应量）、`significant`（p<0.05 且峰谷比 ≥1.15；小时为峰值 / 均值 ≥1.5）。
需日级明细且覆盖 ≥28 天；月度 / 年度表返回 `note`。节假日需外部日历，不检测。
viz：按星期 / 旬 / 小时的日均柱图；小时 × 星期热力图。

### --streak 连涨连跌

输出：`longest.{direction, length, start_period, end_period}`、`current`（截至最新期）、
`expected_random_run`（随机游走期望最长 run ≈ log₂n，对照用）、`significance`。

### --rate 速度动态（L1 / L4 必跑）

水平一路上涨不代表没有放缓。对任意单条序列（面板数据用 `--where` 取总计实体或单个实体）：

```bash
python3 data_timeseries.py f.csv --rate --changepoint --date-col Year --value-col Value \
  [--where "Country Name=World"] [--recent 5]
```

输出 `rate`：
- `method`：三种速率口径的定义（单期增速 / 区间 CAGR / 区间内逐期均值），报告引用时照写
- `level`：首末值、倍数、全期 CAGR、水平峰值与谷值、较峰值回落
- `rate`：增速最大 / 最小 / 最新（期 + %）、`since_min_pp`（谷底后回升了几个百分点）、`rebounded_after_min`、负增长期数与首个负增长期、正负号切换期
- `abs_change`：逐期净变化的峰值期与最新值（"每年新增多少"只取这里）
- `recent`：近 N 期 CAGR 与起止期；`windows`：按年代（年度数据）或约 6 等段的区间 CAGR + 逐期均值，相邻区间首尾相接
- `rate_changepoints`：增速序列的变点与各段均值（速度换挡发生在哪）
- `chart`：逐期增速全量序列 + 峰 / 谷 / 末期标注候选（写进 facts 用 `chart_data.py growth --into`）

### --leadlag 滞后相关

```bash
python3 .../data_timeseries.py f.csv --leadlag --date-col date \
  --value-col-multi ad_spend --value-col-multi gmv [--max-lag 12]
```

**默认在一阶差分上做互相关**（两条同涨序列的原值相关必然虚高，差分后才是真领先信号）。
`--agg` 对两条序列的期内聚合生效（默认 sum；均值型指标记得给 `--agg mean`）。
lag>0 表示 A 领先 B。输出：`best.{lag, r}`、`r_at_zero`、`lead_gain`（领先比同期强多少）、
`raw_best`（原值参照）、`table[]`。viz：双序列折线 + 文字标注 lag。
