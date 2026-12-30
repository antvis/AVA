# 公交准点与换乘等待案例包（transit-transfer-reliability）

本案例包面向需要判断公交服务薄弱环节的运营分析人员，参与 [antvis/AVA#1130](https://github.com/antvis/AVA/issues/1130) 行业分析案例征集。案例使用固定随机种子 `20261226` 的模拟数据，通过 **AVA CLI / SDK（DuckDB 引擎）** 执行 SQL，展示**整体准点率如何掩盖线路和时段差异**，以及**接驳晚点如何增加换乘等待并导致错过接续**。

## 1. 主问题与递进追问

**主问题**：当公交整体准点率看起来尚可时，线路和时段的差异有多大？接驳晚点又如何增加换乘等待、导致错过接续？

- **追问一（总体 vs 线路×时段）**：总体准点率是多少？按「线路×时段」拆分后，哪些组合明显低于总体水平，被整体平均掩盖？
- **追问二（换乘等待 vs 额外等待）**：换乘等待和额外等待分别怎么定义、差多少？错过原计划接续与赶上原计划接续的等待差异有多大，尾部（P95）如何？
- **追问三（晚点程度与错过接续）**：按接驳晚点分桶，错过接续比例、额外等待和总换乘时间损失如何变化？定位晚点导致错过接续的具体记录，并逐条核对。

```mermaid
flowchart LR
    Q1["Q1 总体准点率<br/>82.54%"] --> Q2["Q2 线路×时段拆解<br/>3 个组合低于 60%"]
    Q2 --> Q3["Q3 换乘等待 vs 额外等待<br/>错过 13.55%，额外等待 +2.519 分钟"]
    Q3 --> Q4["Q4 晚点分桶<br/>晚点 >15 分钟错过率 99.04%"]
    Q4 --> Q5["Q5 具体错过接续记录<br/>T000990 等 162 条"]
```

核心难点与取舍：**整体平均值会掩盖分组差异**，且换乘指标必须落在正确的行粒度上——准点率按「计划到站观测」计算，换乘指标按「换乘尝试」计算；同时严格区分计划等待、实际等待与额外等待，并把接驳晚点对「接驳实际到站之后等待时间」的影响解释清楚。

## 2. 数据来源、构造规则与表粒度

### 2.1 数据来源与可复现性

- **数据性质**：确定性合成数据，固定随机种子 `SEED = 20261226`，不代表任何真实城市、线路或运营情况。
- **生成脚本**：[scripts/generate_data.py](scripts/generate_data.py)（仅使用 Python 标准库）；生成结果已随案例提交：
  - [data/arrivals.csv](data/arrivals.csv)：2,016 行到站观测（每行一次计划到站观测）
  - [data/transfers.csv](data/transfers.csv)：1,196 行换乘尝试（每行一次换乘尝试）
  - [data/transit_reliability.sqlite](data/transit_reliability.sqlite)：上述两张表的 SQLite 镜像，供 AVA CLI / SDK 单数据源加载
- **覆盖面**：6 条线路 × 28 个服务日（2026-11-01 至 2026-11-28）× 3 个时段（`morning_peak` 早高峰、`off_peak` 平峰、`evening_peak` 晚高峰）× 每格 4 次计划到站 = 2,016 条到站观测；换乘尝试按固定抽样规则从到站观测派生。

### 2.2 行粒度与字段字典

**`arrivals` / `data/arrivals.csv`** — 每行代表一次计划到站观测（主键 `arrival_id`）：

| 字段 | 含义 |
| --- | --- |
| `arrival_id` | 到站观测 ID（`A` + 6 位序号） |
| `line_id` / `line_name` | 线路编号 / 名称（`L1`–`L6`） |
| `service_date` | 服务日期（`YYYY-MM-DD`） |
| `period` | 时段：`morning_peak` / `off_peak` / `evening_peak` |
| `trip_id` | 班次 ID |
| `planned_arrival` | 计划到站时间（`YYYY-MM-DD HH:MM:SS`） |
| `actual_arrival` | 实际到站时间 |
| `delay_min` | 晚点分钟数 = (`actual_arrival` − `planned_arrival`)；允许负数表示早到（−2 至 −1 分钟） |

**`transfers` / `data/transfers.csv`** — 每行代表一次换乘尝试（主键 `transfer_id`），外键 `feeder_arrival_id` 关联 `arrivals.arrival_id`：

| 字段 | 含义 |
| --- | --- |
| `transfer_id` | 换乘尝试 ID（`T` + 6 位序号） |
| `transfer_date` / `period` | 换乘日期与时段（取接驳到站观测） |
| `feeder_arrival_id` | 接驳到站观测 ID（关联 `arrivals.arrival_id`） |
| `feeder_line_id` | 接驳线路 |
| `connecting_line_id` | 接续线路（不等于接驳线路） |
| `planned_connecting_trip_id` | 原计划接续班次 ID |
| `planned_connecting_departure` | 原计划接续班次计划发车时间 |
| `boarded_connecting_trip_id` | 实际乘上的接续班次 ID（未错过时应等于原计划班次） |
| `connecting_actual_departure` | 实际乘上的接续班次实际发车时间 |

### 2.3 生成规则

1. **到站观测**：每条线路每日每时段有 4 个计划到站时刻（早高峰约 07:05–08:35、平峰 10:30–15:30、晚高峰 17:05–18:35，线路间加 3 分钟错峰）。按固定顺序使用 `random.Random(20261226)`：若 `rng.random() < on_time_prob[线路, 时段]` 则 `delay_min` 取 `rng.randint(-2, 5)`，否则取 `rng.randint(6, 20 * severity)`；`severity = 2` 用于 `L3` 晚高峰、`L5` 早高峰、`L6` 晚高峰、`L2` 晚高峰，其余为 `1`。实际到站时间 = 计划到站时间 + 晚点分钟数。各线路×时段准点概率见生成脚本 `ON_TIME_PROB`。
2. **换乘尝试**：按到站观测顺序，约 40% 跳过（`rng.random() >= 0.60`），其余生成一条换乘尝试（实际得到 1,196 条）。接续线路从其余 5 条线路中随机选取；原计划等待时间 `rng.randint(4, 12)` 分钟，原计划接续班次计划发车时间 = 接驳计划到站时间 + 原计划等待时间。
3. **接续班次运行与错过规则**：接续班次按 15 分钟班距发车；每个候选班次加入 `rng.randint(0, 6)` 分钟运行晚点。从原计划接续班次开始，依次检查候选班次的实际发车时间，取第一个**严格晚于接驳实际到站时间**的班次作为实际乘上的接续班次（最多检查 8 个候选班次）。若第一个可乘班次不是原计划班次，则该次换乘尝试记为**错过原计划接续**。所有随机数均按上述固定顺序从同一 `Random(20261226)` 实例抽取；重新运行生成脚本得到逐字节一致的 CSV 与 SQLite 镜像（由 `scripts/verify.py` 自动校验）。

### 2.4 指标口径（SQL 中显式实现）

- **准点**：`delay_min <= 5`（即晚点不超过 5 分钟；早到也计入准点）。
- **准点率**：按**计划到站观测**计算：`SUM(delay_min <= 5) / COUNT(*)`。
- **遗漏接续（missed connection）**：`boarded_connecting_trip_id <> planned_connecting_trip_id`。
- **计划等待**：`planned_connecting_departure − arrivals.planned_arrival`（分钟）。
- **换乘等待（实际等待）**：`connecting_actual_departure − arrivals.actual_arrival`（分钟）。
- **额外等待**：`实际等待 − 计划等待`（分钟）。
- **总换乘时间损失**（Q4 补充列）：`delay_min + 额外等待`（分钟），表示相对计划衔接多花的总时间。
- 所有换乘类指标（平均等待、错过率、P95 等）均按**换乘尝试**行粒度计算；关联 `arrivals` 时一对一匹配 `feeder_arrival_id`，不会放大行数。

### 2.5 局限与说明

- 数据为教学/演示用模拟数据，不应用于对任何真实公交系统下结论。
- 换乘模型只模拟接驳到站、接续班次发车与班距，不含步行时间、站台容量、乘客放弃等待或上车失败。
- 「额外等待」从接驳**实际到站**起算，因此接驳晚点本身可能缩短在站台等待（使额外等待变小甚至为负）；错过接续后需要等待下一班接续车。评价整体影响时应同时看错过率、额外等待与总换乘时间损失。

## 3. 运行步骤（无需模型 API Key）

**环境要求**：Node.js >= 22.13（AVA CLI 要求，见 issue）、仓库 `oss-camp2026` 分支的 `@antv/ava@4.0.2`；Python >= 3.10（仅使用标准库）。

在仓库根目录先构建一次 CLI（若已构建可跳过）：

```bash
npm install --legacy-peer-deps
npm run build
```

### 方式一：AVA CLI 逐条运行（从案例目录执行）

```bash
cd examples/industry-cases/transit-transfer-reliability

# 1. 加载数据，记录返回 JSON 中的 datasetId
node ../../../lib/cli/index.js source data/transit_reliability.sqlite

# 2. 将 <datasetId> 替换为上一步返回的 ID，依次执行 5 条 SQL
node ../../../lib/cli/index.js query <datasetId> --dsl @queries/01_overall_on_time.sql --max-rows 200
node ../../../lib/cli/index.js query <datasetId> --dsl @queries/02_line_period_on_time.sql --max-rows 200
node ../../../lib/cli/index.js query <datasetId> --dsl @queries/03_transfer_wait_summary.sql --max-rows 200
node ../../../lib/cli/index.js query <datasetId> --dsl @queries/04_late_arrivals_missed_rate.sql --max-rows 200
node ../../../lib/cli/index.js query <datasetId> --dsl @queries/05_missed_connection_records.sql --max-rows 200

# 3. 释放会话
node ../../../lib/cli/index.js dispose <datasetId>
```

说明：`query` 返回 JSON 的 `data` 字段是查询结果数组，应与 [results/reference_results.json](results/reference_results.json) 中对应文件名的数组一致（本机 AVA CLI 实跑已逐字段核对一致）。若本机已全局/本地安装 `ava` 命令，也可把 `node ../../../lib/cli/index.js` 换成 `ava`。

### 方式二：一键复现全部结果与独立核对

```bash
# 在仓库根目录执行，建议按顺序运行
# 1. 重新生成确定性数据（会重写 data/ 下的 CSV 与 SQLite 镜像）
python examples/industry-cases/transit-transfer-reliability/scripts/generate_data.py

# 2. 用 AVA SDK（DuckDB 引擎）执行全部 5 条 SQL，写入 results/reference_results.json
node examples/industry-cases/transit-transfer-reliability/scripts/run_ava.mjs

# 3. 由参考结果生成 results/summary.md 与 assets/on_time_overview.svg
python examples/industry-cases/transit-transfer-reliability/scripts/render_outputs.py

# 4. 独立核对（纯 Python 标准库）
python examples/industry-cases/transit-transfer-reliability/scripts/verify.py
```

### 独立核对路径与误差约定

`scripts/verify.py` **不调用 AVA**，只读取 `data/arrivals.csv`、`data/transfers.csv` 与 `results/reference_results.json`，逐条重算全部指标并对账：

- 用 CSV 逐行重算总体准点率、18 个线路×时段组合、3 类换乘口径（全部/赶上/错过）、4 个晚点分桶与错过后额外等待前 20 条记录；
- 与 AVA 输出的 `reference_results.json` 逐字段比较：计数与 ID 完全一致；比率类字段允许误差 `1e-4`，分钟类字段允许误差 `1e-3`（来自 SQL `ROUND` 小数位与浮点加减）；
- 校验 SQLite 镜像与 CSV 完全一致，并用 `SEED=20261226` 在内存中重新生成一次数据，确认与 CSV 完全一致（可复现性）；
- 校验汇总守恒：18 个分组观测数之和 = 2,016；4 个晚点分桶换乘尝试之和 = 1,196；错过接续数 = 162。

成功时最后一行输出 `ALL CHECKS PASSED`。

## 4. 主要发现与参考结果

完整表格与逐条记录见 [results/summary.md](results/summary.md)，原始查询输出见 [results/reference_results.json](results/reference_results.json)，图见 [assets/on_time_overview.svg](assets/on_time_overview.svg)。

1. **总体准点率掩盖线路×时段差异**：总体准点率 **82.54%**（1,664 / 2,016），平均晚点 4.3 分钟；但 18 个线路×时段组合中有 7 个低于总体、3 个低于 60%——`L3` 晚高峰 **55.36%**（平均晚点 9.89 分钟）、`L5` 早高峰 **55.36%**（10.66 分钟）、`L6` 晚高峰 **58.93%**（11.15 分钟）。只看总体会明显低估这些薄弱环节。
2. **换乘等待与额外等待**：1,196 次换乘尝试中 162 次错过原计划接续（**13.55%**）。整体平均计划等待 8.072 分钟、实际等待 9.513 分钟、额外等待 **+1.441 分钟**；错过接续的平均额外等待 **+2.519 分钟**（P95 = 12 分钟），高于赶上原计划接续的 +1.273 分钟（P95 = 7 分钟）。
3. **晚点越长，越容易错过接续**：按接驳晚点分桶，错过率从晚点 ≤ 5 分钟的 **0.51%** 升至 6–10 分钟的 30.23%、11–15 分钟的 68.33%、> 15 分钟的 **99.04%**；总换乘时间损失从 3.216 分钟单调升至 24.404 分钟。额外等待本身并非单调（如 6–10 分钟分桶为 −0.163 分钟），因为实际等待从接驳实际出发时间起算，晚点会缩短站台等待；需结合错过率和总时间损失解读。
4. **具体记录核对（`T000990`）**：2026-11-24 平峰 `L3→L1`，接驳计划 12:36、实际 12:40（晚点 4 分钟，按口径仍算准点）；原计划接续班次 12:40 发车，计划等待 4 分钟，乘客到达时恰好错过；下一班实际 12:59 发车，实际等待 19 分钟，额外等待 `19 − 4 = 15` 分钟。该记录说明：仅看「晚点 ≤ 5 分钟算准点」仍可能因换乘缓冲过小而付出现实代价，分组和换乘视角能揭示总体口径看不到的损失。原始数据见 `transfers.csv` 中 `T000990` 及其 `feeder_arrival_id` 对应的 `arrivals.csv` 行。
5. **图表解读**：[assets/on_time_overview.svg](assets/on_time_overview.svg) 左侧为总体准点率/观测数/换乘尝试/错过率/平均额外等待摘要，右侧为 18 个线路×时段准点率横向条形图（红色 < 70%、橙色 70%–85%、绿色 ≥ 85%），虚线为总体准点率 82.54%；可直观看到三个低于 60% 的薄弱组合。

## 5. 文件清单

```text
examples/industry-cases/transit-transfer-reliability/
├── README.md
├── assets/on_time_overview.svg
├── data/arrivals.csv
├── data/transfers.csv
├── data/transit_reliability.sqlite
├── queries/01_overall_on_time.sql
├── queries/02_line_period_on_time.sql
├── queries/03_transfer_wait_summary.sql
├── queries/04_late_arrivals_missed_rate.sql
├── queries/05_missed_connection_records.sql
├── results/reference_results.json
├── results/summary.md
└── scripts/
    ├── generate_data.py
    ├── render_outputs.py
    ├── run_ava.mjs
    └── verify.py
```

## 6. AI 使用说明（AI 使用策略报告）

- **工具与环节**：使用 AI 编程助手（Numas / opencode）辅助起草数据生成脚本、5 条 SQL、SVG/summary 渲染脚本与 Python 独立核对脚本；选题、问题链、固定口径（准点阈值、等待/额外等待/总损失定义）与验收标准由本人确定并确认。
- **如何检查 AI 产物**：没有直接采信生成文本；用固定种子重复生成确认数据逐字节一致；用 AVA SDK 与 AVA CLI 两条路径分别实跑 5 条查询并逐字段比对；用不依赖 AVA 的 `scripts/verify.py` 从原始 CSV 逐条重算全部指标、对账容差内一致、校验 SQLite 镜像与行数守恒；并人工抽查 `T000990` 等具体记录的手算结果。所有参考结果均来自实际执行输出。
- **AI 生成内容的边界**：模拟数据仅用于演示分析方法；数值结论只适用于本案例数据，不代表任何真实公交系统。
