# DIOR-R 旋转框检测模块改动的逐类精度核对案例包（OBB Per-class AP Audit）

本案例包为 **AVA 轻训营 #1130** 行业分析案例包交付物，基于本人自建的 **RAO-YOLO 遥感旋转目标检测实验**（DIOR-R，YOLOv8n-obb，20 类）真实评测结果，演示如何依托 **AVA CLI** 与结构化 DuckDB SQL，完成「**宏观平均遮蔽识别 → 退化类别定位 → 指标口径差异检验 → 参数/算力成本收益 → 六项对账**」的完整闭环分析。

与常见"模型精度排行榜"不同，本案例要回答的是一个评测口径问题：**当整体 mAP 只涨了千分之一，我们凭什么说这个模块改动是"更好"的？**

---

## 1. 案例名与核心分析框架

- **案例名称**：旋转框检测模块改动的逐类精度遮蔽与双口径稳健性分析
- **业务主问题**：
  > **整体 mAP50 几乎不变时，20 个类别各自变化有多大？这些变化能帮做模型评测/迭代决策的人判断"该不该为 +0.001 的宏观收益引入新模块"吗？**
- **适用场景与使用者**：AI 模型评测 / 算法选型团队在决定是否引入新模块或新权重时，用“逐类回归清单 + 口径差异清单”检查宏观平均是否掩盖了类别退化，避免只凭单一 mAP 数字做决策。
- **三个递进追问**：
  1. **追问①（退化定位与集中度）**：哪些类掉得最多？跨 5 组严格对照，退化是否总集中在同几类，还是随机分散？
  2. **追问②（口径敏感度）**：把评价口径从 AP50（IoU=0.50 单阈值）换成 AP50-95（IoU 0.50:0.95 多阈值平均），宏观模型对的排序会不会变？哪些类的方向会翻转？重点看 AP50 涨但 AP50-95 跌的类。
  3. **追问③（成本收益）**：参数量（M）与算力（GFLOPs）的代价换来的收益落在哪些类？"更轻且更准"在这批对照里是否成立？
- **验收对账门槛**：逐类差值恒等式、预期结构（7 组 / 100 strict / 40 exploratory）、每组 20 个不同类别、宏观口径外部核对、元数据一致性共 **6 项检查全部 PASS** 方予通过。
- **结论边界**：7 组对照均来自同一 RAO-YOLO 项目的内部消融，共享 baseline / 部分模型权重，且每个配置仅单次训练；所有结论只针对本批样本，不能外推为对其他模型/数据集的普适规律，也不声称已排除随机波动。

```mermaid
flowchart LR
    Q1["主问题 q1<br/>宏观平均 vs 逐类摆动<br/>遮蔽比 masking_ratio"] --> Q2["追问① q2<br/>类别退化排名<br/>高频退化类集中度"]
    Q1 --> Q3["追问② q3<br/>AP50 vs AP50-95<br/>逐类翻转 40/100 行<br/>宏观方向未变"]
    Q1 --> Q4["追问③ q4<br/>ΔParams / ΔGFLOPs<br/>每 0.001 mAP 的参数代价"]
    Q2 --> Q5["验收对账 q5<br/>6 项检查全 PASS<br/>差值误差 ≤ 2e-6"]
    Q3 --> Q5
    Q4 --> Q5
```

---

## 2. 数据来源说明与数据质量口径

### 2.1 数据来源、引用与权利声明

- **本地文件路径**：`data/per_class_comparison.csv`（18.4 KB，140 行），另有 `data/experiment_metrics.csv`（7 行）与 `data/training_final.csv`（14 行）作为独立核对旁证。
- **数据性质**：**本人自建实验的真实评测产物**，不是公开数据集、也不是模拟生成数据。原始项目为 `RAO-YOLO`（面向遥感旋转目标检测的轻量化 YOLO 改进），数据集 DIOR-R（旋转框标注，11725 张 / 20 类），基线 YOLOv8n-obb 官方预训练权重，Windows + RTX 4060 Laptop，100 轮约 5.9 小时。
- **派生链**：训练产出 `runs/*/results.csv` → 正式验证脚本 `compare.py` 逐类评测产出 7 张 `compare_*.csv`（每张 20 类）→ `make_tables.py` 产出 `tables/main_summary.md`、`main_per_class.md`、`ablation.md` → 本案例导出为长表 CSV。
- **公开范围与权利声明**：本案例只包含**派生评测指标**（逐类 AP、参数量、算力、轮数等数值），**不含任何 DIOR-R 原始影像、旋转框标注文件、模型权重或训练曲线图片**。派生指标由本人实验产出，允许在 AVA 官网与公开仓库中公开、复制与分发。DIOR-R 数据集本身的权属归原作者所有，本案例不主张其所有权，也不对原始数据集作任何再分发；引用 DIOR-R 时请按其官方许可与引用规范执行。
- **本次加工/修改声明**：对 7 张 `compare_*.csv` 的加工为——去除 UTF-8 BOM、按文件名解析实验对并整成一张长表、浮点统一保留 6 位小数（去长尾）、补充 `epochs` / `comparable` / `params_m` / `gflops` 元数据列。**未增删任何 AP 数值、未改写任何逐类指标**。导出规则见本节 2.2 与 2.3，导出脚本为本地工具，不作为本案例运行前提。
- **参数量口径二选一说明**：项目内存在两组参数量记录——`tables/main_summary.md`（3.081 / 3.194 / 3.283 M，8.3 / 8.4 / 8.6 G，明确标注 *measured with fused modules at 640x640*）与项目交接文档中的历史记录（3.085 / 3.211 M，8.45 / 8.55 G，未注明测量条件）。**本案例一律以 `main_summary.md` 为准**，交接文档那组仅作历史记录、不混用、不填充，避免口径污染。

### 2.2 行粒度与字段字典

- **数据行粒度**：每一行代表**一组两两实验对照中的某一个类别**，即 `(experiment_a, experiment_b, class)` 唯一。7 组对照 × 20 类 = 140 行。

| 字段名 | DuckDB 推断类型 | 业务含义与说明 |
| :--- | :--- | :--- |
| `experiment_a` | `VARCHAR` | 对照组 A 实验名（基准/起点模型） |
| `experiment_b` | `VARCHAR` | 对照组 B 实验名（改动后模型） |
| `epochs_a` / `epochs_b` | `BIGINT` | 两侧训练轮数，100 或 50 |
| `comparable` | `VARCHAR` | `strict` = 两侧均 100 轮同超参（5 组 / 100 行）；`exploratory` = 50 轮或跨轮数（2 组 / 40 行） |
| `params_m_a` / `params_m_b` | `DOUBLE` | 参数量（M），仅 3 个实验有公开记录，其余为 `NULL`，**不用推断值填充** |
| `gflops_a` / `gflops_b` | `DOUBLE` | 计算量（G），同上 |
| `class` | `VARCHAR` | DIOR-R 的 20 个类别名，如 `dam`、`trainstation`、`airport` |
| `ap50_a` / `ap50_b` | `DOUBLE` | 该类在 A / B 模型上的 AP50（IoU=0.50） |
| `d_ap50` | `DOUBLE` | 逐类差值 = `ap50_b - ap50_a` |
| `ap5095_a` / `ap5095_b` | `DOUBLE` | 该类在 A / B 模型上的 AP50-95（IoU 0.50:0.95 平均） |
| `d_ap5095` | `DOUBLE` | 逐类差值 = `ap5095_b - ap5095_a` |

旁证表：`experiment_metrics.csv` 为实验级汇总（`experiment, epochs, map50, map50_95, params_m, gflops, source, role`），`training_final.csv` 为各 `runs/*/results.csv` 的末轮指标（`experiment, epochs_logged, final_map50, final_map50_95, precision, recall`）。二者用于独立核对，不参与 AVA CLI 主查询。

### 2.3 数据质量盘点与显式口径声明

通过 DuckDB 对全部 **140 行** 交叉盘点，关键质量特征与处理规则如下（均在各 `.sql` 文件头部注释中显式声明）：

| 数据子集 | 行数 | 占比 | 本案例处理规则与原因 |
| :--- | ---: | ---: | :--- |
| `comparable='strict'`（100 轮 vs 100 轮，同超参） | 100 | 71.43% | **主结论唯一依据**，5 组对照 |
| `comparable='exploratory'`（50 轮或跨轮数） | 40 | 28.57% | **单列展示、不进主结论**：`dior_baseline_n`(50) vs `dior_full_n_100`(100) 跨轮数、`dior_baseline_n` vs `dior_rmsa_n` 为早期探索且后者含权重加载 bug |
| 有参数量/算力记录的分组 | 3 组 / 60 行 | — | 仅 `q4` 成本收益使用；其余 4 组 `NULL` 一律跳过，不推断 |
| **原始长表总计** | **140** | **100.00%** | 经 `q5` 验证：7 组 / 100 strict + 40 exploratory = 140 行，每组 20 个不同类别（差值 0） |

> **补充说明（口径差异，非数据错误）**：`macro` 在本案例中定义为 **20 类 AP50 的算术平均**，与 `tables/main_summary.md` 的官方 `mAP50`（COCO 式插值计算）存在 `4.775e-05` 量级的差异。例如 `dior_baseline_n_100` 的 `AVG(ap50_a)=0.872031` vs 官方 `0.8720`，`dior_lskdsc_n_100` 的 `0.873052` vs 官方 `0.8731`。该差异来自平均方式与插值/舍入，**已在 `q5` 第 4 项设为允许误差 `1e-4` 的外部核对项并实测 PASS**，不作为错误修正，也不据此改写任何数值。
>
> **已知局限**：① 只有 DIOR-R 单一数据集、n 单一规模，结论不外推到其他数据集或模型规模；② 逐类 AP 由验证集评测得到，属于模型在该数据集上的检测精度，不代表真实地物精度；③ 7 组对照均为同一项目的内部消融，不是跨论文/跨复现实验；④ `exploratory` 两组存在轮数与超参差异，仅作背景展示；⑤ 同一配置仅单次训练结果，未做多种子重复与显著性检验，类间差异的稳定性仍需进一步验证；⑥ 各对照共享 baseline / 部分模型权重，不是独立样本，不能按独立样本做显著性推断——所有结论仅限本批样本。

---

## 3. 运行步骤（AVA CLI 与 DuckDB 复现指引）

### 方式一：通过 AVA CLI 运行

> 前置条件：Node.js 22.13+，并先全局安装 AVA CLI（本案例实测版本）：
> ```bash
> npm install -g @antv/ava@4.0.8
> ```

1. **挂载数据集并获取 `<datasetId>`**：
   ```bash
   ava source examples/industry-cases/obb-perclass-ap-audit/data/per_class_comparison.csv
   ```
2. **依次执行 5 条 SQL DSL**（将 `<datasetId>` 替换为上一步返回的 ID）：
   ```bash
   ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q1_overall_masking.sql
   ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q2_degradation.sql
   ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q3_metric_switch.sql
   ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q4_cost_benefit.sql
   ava query <datasetId> --dsl @examples/industry-cases/obb-perclass-ap-audit/queries/q5_reconciliation.sql
   ```
3. **释放数据集资源**：
   ```bash
   ava dispose <datasetId>
   ```
   加载结构化数据并执行已有 SQL **无需配置模型密钥**；环境要求 Node.js 22.13+。

### 方式二：通过 Python 内置 DuckDB 一键批量验证

**在仓库根目录执行**（与方式一的路径起点一致，需已安装 `duckdb`）：

```python
import duckdb, glob

con = duckdb.connect()
con.execute("CREATE OR REPLACE VIEW data AS SELECT * FROM read_csv('examples/industry-cases/obb-perclass-ap-audit/data/per_class_comparison.csv')")
for path in sorted(glob.glob('examples/industry-cases/obb-perclass-ap-audit/queries/q*.sql')):
    print(f"=== {path} ===")
    print(con.execute(open(path, encoding='utf-8').read()).fetchdf().to_string(index=False))
```

> 若在案例目录 `examples/industry-cases/obb-perclass-ap-audit/` 下执行，把上面两处路径分别简写为 `data/per_class_comparison.csv` 与 `queries/q*.sql` 即可，SQL 内容无需改动。

> `queries/*.sql` 统一以 `FROM data` 引用数据集视图，因此 AVA CLI 与本地 DuckDB 两种方式的 SQL 完全一致。本案例全部数值经 **duckdb 2.0.1** 逐条真实执行得到。

> **实测记录（2026-12-20）**：本机用 **AVA CLI 4.0.8**（Node 22.23.4）执行 `ava source` 后依次运行 5 条查询，返回 `rowCount` 分别为 **8 / 23 / 48 / 4 / 6**，列名与结果同 **DuckDB 2.0.1** 逐字段完全一致（最大数值差 0）；`q5` 六项全部 `PASS`。`ava source` 返回的 `datasetId` 为会话级 ID，每次运行会变化。

---

## 4. 主要业务发现与结论

以下全部数值均来自 DuckDB 真实执行结果，与 [results.md](results.md) 完全一致：

1. **平均值严重遮蔽逐类变化，宏观收益不足以支撑"整体变好"的判断（`q1`）**：
   - 公平基线 `dior_baseline_n_100`（官方 mAP50 **0.8720**）到当前最佳 `dior_lskdsc_n_100`（**0.8731**），宏观只涨 **+0.001021**，但逐类 `dAP50` 从 **−0.017052**（airport）到 **+0.02538**（overpass），**11 类下降 / 9 类上升**，逐类平均绝对摆动 **0.008113**，是宏观变化的 **7.94 倍**。
   - 更极端的是基线 → `dior_lskdscooa_n_100`：宏观仅 **+0.000413**，逐类却从 **−0.061919** 到 **+0.068717**，遮蔽比 **31.37**。
   - 5 组严格对照汇总（100 行）：宏观变化 **−0.000082**，逐类平均绝对摆动 **0.009861**，遮蔽比 **120.91**，51 行下降 / 49 行上升。**只看宏观平均值，几乎看不出发生过任何事。**

2. **在本批样本中，退化集中在少数几个类（`q2`，不退推随机性）**：
   - 跨 5 组严格对照平均退化最重的是 **trainstation（−0.037476）**、**airport（−0.023931）**、**windmill（−0.006258）**，三类在 **5/5 组全部下降**。
   - 按 `n_down >= 4/5` 划出的 **5 个高频退化类**共出现 **24 次下降 / 仅 1 次上升**，平均退化 **−0.01412**；而 6 个稳定或改善类共 **4 次下降 / 26 次上升**。在 5 组同预算对照中方向高度一致；但均为单次训练、且对照共享部分模型权重，不是独立样本，统计显著性仍需多种子/独立复现确认。
   - 改善最大的是 **dam（+0.041764）**，5/5 组全部上升；**Expressway-Service-area（+0.004089）**也是 0 次下降。

3. **换口径后宏观排序未变，但逐类 40/100 行符号相反（`q3`）**：
   - 严格口径 100 行中，**18 行 AP50 升但 AP50-95 降**、**22 行 AP50 降但 AP50-95 升**，合计 **40 行翻转**，仅 60 行同向。
   - 最具代表性的是 **dam**：在 4/5 组里 AP50 涨但 AP50-95 跌（如 `dior_baseline_n_100 -> dior_lskdscooa_n_100` 中 AP50 **+0.068717**、AP50-95 **−0.015005**；`-> dior_slimlsimam_wiou_n_100` 中 AP50 **+0.025982**、AP50-95 **−0.024572**）。按 AP50 它是最大赢家，按 AP50-95 它是明显输家。
   - 5 组模型对的宏观方向均未翻转：`baseline -> slimlsimam_wiou` 的 AP50 均值 **−0.004039**、AP50-95 均值 **−0.005655**（同为负，幅度差 40%）；`baseline -> lskdsc` 的 AP50 **+0.001021**、AP50-95 **+0.004159**（同为正，幅度差约 4 倍）。翻转发生在逐类层面；实际选型应在宏观排序之外逐类复核，不能只看一组指标。上述为单次训练、对照共享模型的有限样本观察，结论仅限本批。

4. **参数与算力都在增加，"更轻且更准"在这 3 组里不成立（`q4`）**：
   - `baseline -> lskdsc`：多花 **0.113 M 参数 / 0.1 GFLOPs** 换宏观 **+0.001021**，即每 0.001 mAP50 约 **0.111 M** 参数代价；`baseline -> lskdscooa` 多花 **0.202 M / 0.3 G** 只换 **+0.000413**（**0.489 M / 0.001 mAP**，性价比差 4 倍以上）；而 `lskdsc -> lskdscooa` 再加 **0.089 M / 0.2 G** 宏观反而 **−0.000608**（代价为负）。
   - 有参数记录的 3 组共 29 行逐类下降、逐类平均绝对摆动 0.00983。**结论：这批改动是"用参数换精度"，且宏观收益远小于逐类波动。**

**选型示例（业务权重敏感性，补充示例，不替代主口径）**：
- 以 `dior_baseline_n_100 -> dior_lskdsc_n_100` 为例，20 类等权时逐类 ΔAP50 合计为 `0.020424`（取自 `SUM(ap50_b − ap50_a)`；直接加总已舍入的 `d_ap50` 得到 `0.020422`，少 `0.000002`，不影响选型），平均为 **+0.001021**。
- 若业务把 `airport` 与 `trainstation` 的权重各设为 2、其余 18 类权重为 1，则加权合计为 `0.020424 − 0.017052 − 0.016573 = −0.013201`，加权平均为 `−0.013201 ÷ 22 ≈ −0.000600`。
- 等权时是正收益、按业务优先级加权后方向变为负：类别权重大小足以改变选型判断，因此应把“哪些类别重要”作为选型前置条件，而不是默认所有类别等权。

**决策建议（仅限本批样本）**：
- 不要仅凭宏观 mAP50 的 +0.001 就决定引入新模块：本批严格对照中，公平基线 → 当前最佳的逐类 AP50 有 11 类下降，`airport` 等类的退化会被全球平均值掩盖。
- 在选型/迭代评审中增加“逐类回归清单 + 口径切换检查”：同时看 AP50 与 AP50-95 的逐类差值，并把高频退化类设为回归门槛。
- 本批样本单次训练、对照共享 baseline/部分权重，不能当作独立样本显著性证据；若要宣布“更优”，需补多种子、多数据集或独立模型复现后再定。

---

## 5. 核对方法与误差约定

本案例通过 `queries/q5_reconciliation.sql` 建立 **6 项自动对账防线**（实测全部 `PASS`）：

1. **差值恒等式 AP50**：先检查 `ap50_a`、`ap50_b`、`d_ap50` 三列均满足 `COUNT(字段)=COUNT(*)`，再检查 `dAP50 == ap50_b - ap50_a`；140 行最大绝对误差 `1.0e-06`；
2. **差值恒等式 AP50-95**：先检查 `ap5095_a`、`ap5095_b`、`d_ap5095` 三列均满足 `COUNT(字段)=COUNT(*)`，再检查 `dAP5095 == ap5095_b - ap5095_a`；140 行最大绝对误差 `1.0e-06`；
3. **预期结构**：7 组（5 strict + 2 exploratory）、140 行（100 strict + 40 exploratory）；每行的 `comparable` 必须与实验对对应；缺组、多组、轮数分层不符或分层标签互换均 FAIL；
4. **每组类别完整性**：每组 20 行且 20 个不同类别；核对 7 个预期组、20 个预期类别集合及 `comparable` 匹配，缺组/类别重复/缺类/多类/标签互换均 FAIL；
5. **宏观口径外部核对**：逐类 AP50 算术平均 vs `tables/main_summary.md` 官方 mAP50（3 个实验），最大误差 `4.775e-05`；
6. **成本字段完整性与一致性**：合并 A/B 两侧时保留 NULL；3 个有成本记录的模型（`dior_baseline_n_100`、`dior_lskdsc_n_100`、`dior_lskdscooa_n_100`）要求 `params_m`、`gflops` 均满足 `COUNT(字段)=COUNT(*)` 且 `COUNT(DISTINCT 字段)=1`；其余模型允许两项整组留空，但不允许只填一半或缺单行；7 个模型逐一检查，任一违规即 FAIL。

**负向测试（已实测）**：从 CSV 删除一组 20 行 `dior_baseline_n -> dior_full_n_100` 后，`03_预期结构_7组_140行` 与 `03b_每组20个不同类别` 均 FAIL（总行数变 120、组数变 6、缺 20 个类别）；把 strict 组一行的 `class` 改成同组另一个类别（造成重复/缺失）后，`03b` FAIL（max_abs_err=1）；把 strict 组与 exploratory 组两条 `overpass` 的 `comparable` 互换后，`03` 与 `03b` 均 FAIL（max_abs_err=2，少 2 条预期记录）；只清空主对照第 6 行 `overpass` 的 `gflops_b` 或 `params_m_b` 时，`05_成本字段完整性与一致性` FAIL（Q4 主对照类数由 20 变 19、宏观变化由 +0.001021 变为 −0.000261）；只清空 `lskdsc→lskdscooa` 组第 131 行 `tenniscourt` 的 `ap50_a`（或 `ap5095_a`）时，`01`（或 `02`）FAIL——Q4 仍显示 20 类，但单侧均值会被 AVG 忽略空值而改变（`ap50_a` 场景该组变为 +0.005114）。恢复正常 CSV 后六项全部 PASS。这对应评审提出的“缺组/类别重复应报错、分层标签需一致、成本字段缺失需检出、单侧 AP 缺值需检出”。

**换数据/扩展示例时的维护清单**：若替换实验对、增删类别或改变成本记录范围，需同步更新 `q5_reconciliation.sql` 中的 `expected_groups`、`expected_classes`、`expected_cost_models`，以及 `c4` 的外部参考值和 `c3` 的预期行数；否则 q5 会以 FAIL 挡住不完整的新数据。修改后应重新跑 AVA CLI + DuckDB，并至少复测缺组、重复类别、标签互换、成本字段缺失、单侧 AP 缺值五类反例。

**允许误差约定（Tolerance）**：
- 逐类差值恒等式：**≤ 2e-6**（CSV 保留 6 位小数 + IEEE754 浮点表示误差，实测 `1.0e-06`）；
- 宏观口径外部核对：**≤ 1e-4**（COCO 式 mAP 插值/舍入与逐类算术平均的口径差异，实测 `4.775e-05`）；
- 结构、类别完整性、成本字段完整性与一致性：**0**（绝对零误差；单侧 AP 缺值也会使 01/02 FAIL）；
- 比率展示舍入容差：`masking_ratio` 保留 2 位小数，允许 `±0.01` 的常规四舍五入差。

**独立核对路径（人工可执行）**：挑 `baseline_n_100 -> lskdsc_n_100` 的 `airport` 一行，`ap50_b - ap50_a = 0.812067 - 0.829119 = -0.017052` 与 `d_ap50` 一致；再与 `tables/main_per_class.md` 的 `-0.017`（0.829 → 0.812）三位小数对账；最后与 `tables/main_summary.md` 的 `0.8720 -> 0.8731` 宏观口径核对。三条路径互不依赖，可分别验证"数值算对、聚合对得上、口径说得清"。

---

## 6. 参考结果索引

完整查询输出表格与明细数据请查阅 [results.md](results.md)：
- **第 1 节**：宏观 vs 逐类摆动、7 组遮蔽比与全局汇总（`q1_overall_masking.sql`）
- **第 2 节**：20 类退化排名与退化集中度分层（`q2_degradation.sql`）
- **第 3 节**：逐类口径翻转汇总、5 组宏观方向对照、40 行翻转明细（`q3_metric_switch.sql`）
- **第 4 节**：参数/算力成本收益对照（`q4_cost_benefit.sql`）
- **第 5 节**：6 项对账平衡表（`q5_reconciliation.sql`）

---

## 7. AI 使用策略与核验机制

为确保分析思路与每一个数字真实可复现，本案例遵循以下 AI 协作与核验规范：

- **AI 工具**：**DeepSeek**（对话式编程/分析助手，经 DeepSeek Harness 使用）；数值核对使用本机 Python、DuckDB 2.0.1 与 AVA CLI 4.0.8，不是由 AI 直接生成或心算数字。
- **AI 参与环节**：
  1. **数据整理与口径设计**：借助 AI 编写导出脚本，把 7 张 BOM 编码的逐类对照表整成单张长表，并设计 `comparable` 严格/探索分层、参数量留空不推断等口径；
  2. **SQL 与结构化文档**：借助 AI 起草 5 条 DuckDB 兼容 SQL（CTE 分层、窗口排名、UNION ALL 分段、多重对账）以及 README / results.md 的章节结构；
  3. **AVA CLI 环境与双路核验**：AI 协助安装 AVA CLI、执行 5 条查询的双路核验并校对 README / PR 文案，核验结论均来自真实命令输出。
- **独立核验与防幻觉机制**：
  1. **零编造硬约束**：`README.md` 与 `results.md` 中出现的全部数值均直接提取自本机 **DuckDB 2.0.1 与 AVA CLI 4.0.8** 双路执行 `queries/q1..q5.sql` 的标准输出（两路逐字段完全一致），严禁人工估算或模型心算填数；
  2. **外部元数据核验**：宏观 mAP50、参数量、GFLOPs 与逐类三位小数结果，分别与 `tables/main_summary.md`、`tables/main_per_class.md`、`experiment_metrics.csv`、`training_final.csv` 交叉核对，口径差异如实写入第 2.3 节；
  3. **自动化对账门禁**：通过 `q5_reconciliation.sql` 强制检验 6 项检查，全部 `PASS` 方予通过；
  4. **逐行手算路径**：第 5 节给出一条不依赖任何工具、可人工复算的独立核对路径。
- **自主完成声明**：实验本身（模型训练、正式验证、逐类评测、表格产出）均为本人独立完成，AI 未参与任何模型结构改动、训练或评测执行；AI 仅用于本案例包的**数据整理、SQL 草稿、文档结构、AVA CLI 环境安装与双路核验以及文档校对**环节。
