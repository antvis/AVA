# 多智能体运维工具调用权限审批与重试成本审计（AI Agent Tool-Call Approval & Retry Cost Audit）

本案例包为 **2026 蚂蚁开源轻训营 · AVA `#1130`** 行业分析案例包，演示如何使用 **`@antv/ava@4.0.2`**（DuckDB 引擎）对多智能体运维系统（Agentic Ops）的「人工审批（Interrupt）+ 工具调用重试」链路进行多表审计，揭示**多表关联扇出重复计数（Join Fan-Out）**与**均值掩盖夜班尾延迟**两个典型分析陷阱，并用反事实回放评估“重试上限 + 夜班等待封顶”的**成本–成功率权衡**，同时展示审批引用完整性与纯 Python 零依赖独立对账。

> **2026-12-21 修订**：回应 PR #1181 评审意见，修复未执行审批的 `call_id` 占位复用问题，并将 Q4 从“只删第 3 次及以后成本”改为完整的策略回放；相关数据、SQL、参考结果和文档均已同步更新。

## 摘要

- **数据**：固定 `SEED=20261217` 的确定性合成数据；3 张表 600 个任务（2026-10 基线 300 个 / 2026-11 策略全量上线后 300 个）、2,205 次工具调用、142 条人工审批。
- **口径陷阱 1（扇出）**：直接 `agent_runs JOIN tool_calls` 会把编排成本重复计数，10 月放大 **3.30x**、11 月 **4.20x**；正确做法是先按 `run_id` 预聚合再关联。
- **口径陷阱 2（均值）**：11 月审批整体 P50 仅 `24.17 s`，但夜班 P95 高达 `318.50 s`、超时率 `18.75%`；夜班只占 27.4% 的审批数，却占 69.8% 的审批等待时长。
- **重试浪费**：11 月 `attempt_no > 1` 的重试成本中 **86.16%** 集中在 `db_schema_migrate`（45.19%）与 `k8s_rollback`（40.97%）两个非幂等高危工具。
- **审批关联修复**：142 条审批 = 131 条 `approved`（均严格指向同 run 该 step 的首个调用）+ 11 条未执行（3 `rejected` + 8 `timed_out`，`call_id` 置空）；非空 `call_id` 的悬空/跨任务引用为 **0**。
- **Q4 策略回放（两项模拟假设）**：按“每步最多尝试 2 次、仍未成功即停止、无额外补救”且“夜班等待按 120 s 封顶”回放，11 月总支出 `$15.5655 → $12.8059`（−17.73%）、总耗时 `14,209.74 s → 10,291.13 s`（−27.58%），但成功率 `86.00% → 67.00%`（−19.00 个百分点）、单位成功成本 `$0.06033 → $0.06371`（**+5.60%**）。**这是成本与成功率的权衡，不是纯收益。**

---

## 1. 业务主问题与递进追问

- **主问题**：
  > 2026 年 11 月运维 Agent 系统全面启用高危工具人工审批与自动重试后，单任务平均成本从 `$0.0361` 升至 `$0.0519`（**+43.8%**）、平均端到端耗时从 `17.40 s` 升至 `47.37 s`（**+172.2%**）。问题究竟出在**人工审批排队阻塞**，还是特定高危工具的**超时重试风暴**？如果直接将主表与明细表 JOIN 汇总，会导致多大口径失真？

- **四个递进追问**：
  1. **追问①（核心难点：多表关联扇出重复计数）**：直接 `agent_runs LEFT JOIN tool_calls` 后汇总 `SUM(orchestration_cost_usd)` 会产生多大误差？如何通过先按 `run_id` 预聚合再关联消除扇出？
  2. **追问②（工具重试风暴定位）**：11 月工具重试浪费（`attempt_no > 1`）主要集中在哪些风险等级和具体工具？非幂等高危工具占比多少？
  3. **追问③（策略回放与代价）**：11 月整体审批 P50 仅 `24.17 s`，但拆出日班/夜班后真实阻塞在哪里？若按“每步最多尝试 2 次、仍未成功即停止且无额外补救”回放，并将夜班审批等待按 `120 s` 封顶，11 月**总支出、成功率、单位成功成本、总耗时**分别如何变化？成本下降是否等于纯收益？
  4. **追问④（审批引用完整性）**：142 条审批中，未执行的 `rejected`/`timed_out` 审批应如何关联调用？如何保证非空 `call_id` 不跨任务、且已执行审批严格指向同 run 该 step 的首个调用？

```mermaid
flowchart LR
    Q1["Q1: 朴素JOIN vs 粒度对齐<br/>揭露 3.30x / 4.20x 成本放大"] --> Q2["Q2: 风险等级×工具重试拆解<br/>定位 86.16% 浪费在两高危工具"]
    Q1 --> Q3["Q3: 日班 vs 夜班审批尾延迟<br/>P50=24.17s 掩盖夜班 P95=318.50s"]
    Q2 --> Q4["Q4: 策略回放（2 项模拟假设）<br/>支出 -17.73% / 耗时 -27.58%<br/>但成功率 86%→67%，单位成功成本 +5.60%"]
    Q3 --> Q4
    Q1 --> Q5["Q5: run_0308 逐行手算核对<br/>+ Python stdlib 零误差对账"]
    Q3 --> DQ["数据质量: 审批引用完整性<br/>131 条同 run 首调用 / 11 条空 call_id"]
```

---

## 2. 数据来源、构造规则与表粒度

- **数据性质与可复现性**：本案例使用确定性合成数据（固定随机种子 `SEED = 20261217`），由纯 Python 标准库脚本 [scripts/generate_data.py](scripts/generate_data.py) 生成 3 张关联 CSV 及打包后的 `data/agent_audit.sqlite`，不含任何真实业务或敏感凭证数据。
- **统计窗口**：`2026-10-01` 至 `2026-11-30`（10 月基线 300 条任务 vs 11 月高危审批策略全量上线后 300 条任务）。
- **模型计费口径**：按 `$0.008 / 1K tokens` 统一折算为 4 位小数美元（`round(tokens * 0.008 / 1000, 4)`）。

| 表名 | 行粒度（Primary Key） | 核心字段与外键说明 | 行数 |
|---|---|---|---:|
| `agent_runs` | 1 行 = 1 次 Agent 任务（`run_id`） | `month`、`shift`(`day`/`night`)、`service`、`risk_tier`、`status`、`orchestration_tokens`、`orchestration_cost_usd`、`base_llm_latency_s` | 600 |
| `tool_calls` | 1 行 = 1 次工具尝试（`call_id`） | 外键 `run_id`、`step_no`、`tool_name`、`risk_tier`、`attempt_no`（1～5）、`is_idempotent`、`status`、`exec_latency_s`、`tool_cost_usd` | 2,205 |
| `approvals` | 1 行 = 1 次人工审批（`approval_id`） | 外键 `run_id`；`call_id` 仅 `approved` 非空（指向同 run 该 step 的首个调用），未执行审批为空串；`shift`、`decision`（`approved`/`rejected`/`timed_out`）、`wait_seconds` | 142 |

- **审批关联与数据质量口径**：
  - 142 条审批 = **131 条 `approved`** + **8 条 `timed_out`** + **3 条 `rejected`**（其中 11 月 117 条 = 107 `approved` + 7 `timed_out` + 3 `rejected`）。仅 `approved` 审批执行了调用：其 `call_id` 必须存在于 `tool_calls`、`run_id` 相同，且等于该 run 该 step 的 `attempt_no = 1` 首个调用。`rejected`/`timed_out` 审批没有执行任何调用，`call_id` 为空串（CSV 空串、SQLite `''`，`CHECK` 约束保证 `approved ⇔ call_id <> ''`）。
  - 旧版生成器为未执行审批预留的占位 `call_id` 会被下一个 run 的首个调用复用，造成 11 条跨任务引用（例如 `app_0023`/`run_0272` 的 `call_00902` 实际属于 `run_0273`）。修订后仅将这 **11 条未执行审批的 `call_id` 置空**；固定 `SEED` 下其余数据不变（`agent_runs` 600 行、`tool_calls` 2,205 行逐值未变，`approvals` 其余 131 行未变）。
  - 生成器与对账脚本都会校验：非空 `call_id` 存在且同 run、并指向同 step 首调用；`approvals.shift = agent_runs.shift`；每个 run 的 `step_no` 从 1 连续、每 step 的 `attempt_no` 从 1 连续、仅最后尝试可为 `ok`；`aborted` 审批之后无调用；run 状态与逐 step 结果一致。生成器写出 SQLite 后还会校验行数、外键与审批引用规则；对账脚本进一步逐值校验 SQLite 镜像与 CSV 完全一致。

---

## 3. 核心分析难点与单条记录手算核对（`run_0308`）

### 3.1 为什么不能直接 `agent_runs JOIN tool_calls` 后求和？

`agent_runs` 与 `tool_calls` 是 `1 : N` 关系。直接 `JOIN` 后，同一条 `run_id` 的 `orchestration_cost_usd` 会被复制 `N` 次：
- 2026 年 10 月：300 条任务扇出为 992 行，朴素 `SUM(orchestration_cost_usd)` 为 **`$18.0267`**，而真实编排成本为 **`$5.4660`**（放大 **3.30 倍**）。
- 2026 年 11 月：300 条任务扇出为 1,213 行，朴素 `SUM(orchestration_cost_usd)` 为 **`$25.3296`**，而真实编排成本为 **`$6.0260`**（放大 **4.20 倍**）。
- 正确做法：先分别在 `tool_calls` 和 `approvals` 上按 `run_id` `GROUP BY` 聚合，再 `LEFT JOIN` 回 `agent_runs`。

### 3.2 代表记录 `run_0308` 逐行手算核对

从原始 CSV 抽取 `run_0308`（11 月日班、`search-indexer`、`failed`）：
1. **`agent_runs.csv`**：`orchestration_cost_usd = 0.0174`，`base_llm_latency_s = 5.30`。
2. **`approvals.csv`**：`app_0028`（`approved`），`wait_seconds = 11.83`。
3. **`tool_calls.csv`（共 8 行）**：
   - 正常首次调用（4 行）：`read_metrics` (`$0.0027`, `0.82s`) + `query_logs` (`$0.0042`, `2.57s`) + `scale_deployment` (`$0.0046`, `2.09s`) + `db_schema_migrate#1` (`$0.0143`, `23.11s`) = **`$0.0258`** / **`28.59s`**。
   - 重试调用（4 行，`db_schema_migrate` attempt 2～5）：`$0.0240 + $0.0245 + $0.0221 + $0.0346` = **`$0.1052`** / `16.25 + 12.30 + 23.01 + 5.54` = **`57.10s`**。
4. **手算合计 vs `05_single_run_audit.sql`**：
   - 朴素 JOIN 编排成本：`8 × 0.0174 = $0.1392`（与真实 `$0.0174` 相差 8 倍）；
   - 真实工具成本：`0.0258 + 0.1052 = $0.1310`，真实总成本：`0.0174 + 0.1310 = $0.1484`；
   - 端到端耗时：`5.30 + 11.83 + 28.59 + 57.10 = 102.82 s`。与 AVA DuckDB 输出**逐位一致**。

### 3.3 Q4 为什么必须做“策略回放”，而不是只过滤 `attempt_no >= 3`？

- 生成规则中只有每步**最后一次**尝试可能成功，因此“第 3 次及以后尝试成功”意味着该 run 原本依赖超限重试才成功。11 月共有 **58 次** `attempt_no >= 3` 且 `status = 'ok'` 的调用，分布在 **58 个不同 run（每个 run 恰 1 次）**：其中 57 个 run 原状态为 `succeeded`，另 1 个 `run_0536` 原已 `failed`（step 4 第 4 次才成功，但 step 5 `read_metrics` 最终 `error`）。若只删除 `attempt_no >= 3` 的成本/耗时却沿用原 `status`，会把这 57 个本应失败的任务仍算成功，虚增成功率并低估单位成功成本。
- 超过 2 次也意味着 run 在停止点（step 4）已经失败并停止，**之后的 step 5 不会再执行**（审批发生在停止点之前）。只按 `attempt_no <= 2` 过滤会误留 25 个 run 的 **26 条**后续调用（`$0.0778`、`24.42 s`），把模拟总支出从 `$12.8059` 高估到 `$12.8837`、总耗时从 `10,291.13 s` 高估到 `10,315.55 s`。
- 正确回放（[queries/04_retry_cap_and_shift_policy_impact.sql](queries/04_retry_cap_and_shift_policy_impact.sql)）：对每个 11 月 run 找到首个 `max(attempt_no) > 2` 的 step 作为停止点；排除该 step 的 `attempt_no >= 3` 与所有更晚 step；模拟成功 = `原 status = 'succeeded'` 且不存在停止点；模拟成本/耗时只计停止点之前及停止点 `attempt_no <= 2` 的调用；审批按所属 step 截断（该数据中 117 条 11 月审批全在 step 4，均保留）。

---

## 4. 复现步骤（无需大模型密钥）

- **环境要求**：Node.js >= 22.13、`@antv/ava@4.0.2`（仓库根构建后）、Python >= 3.10（仅用于数据生成与独立对账）。

### 方式一：一键运行 AVA SDK 脚本 + 纯 Python 独立对账（推荐）

```bash
# 1. 在仓库根目录构建 AVA（若已构建可跳过）
npm run build

# 2. 重新生成确定性数据集（可选，仓库内已附带生成结果；生成时自动校验引用/时间线不变量）
python examples/industry-cases/agent-tool-approval-audit/scripts/generate_data.py

# 3. 通过 @antv/ava DuckDB 引擎执行全部 5 条 SQL 并写入 results/reference_results.json
node examples/industry-cases/agent-tool-approval-audit/scripts/run_ava.mjs

# 4. 运行纯 Python（仅 csv/json/sqlite3 标准库）独立对账脚本：引用完整性 + 时间线 + 5 条查询复算
python examples/industry-cases/agent-tool-approval-audit/scripts/reconcile.py
```

### 方式二：通过 AVA CLI 逐条执行

```bash
ava source examples/industry-cases/agent-tool-approval-audit/data/agent_audit.sqlite
# 将返回的 <datasetId> 替换到下方命令：
ava query <datasetId> --dsl @examples/industry-cases/agent-tool-approval-audit/queries/01_naive_vs_correct_cost.sql
ava query <datasetId> --dsl @examples/industry-cases/agent-tool-approval-audit/queries/02_tool_retry_cost_breakdown.sql
ava query <datasetId> --dsl @examples/industry-cases/agent-tool-approval-audit/queries/03_shift_approval_tail_latency.sql
ava query <datasetId> --dsl @examples/industry-cases/agent-tool-approval-audit/queries/04_retry_cap_and_shift_policy_impact.sql
ava query <datasetId> --dsl @examples/industry-cases/agent-tool-approval-audit/queries/05_single_run_audit.sql
ava dispose <datasetId>
```

---

## 5. 主要发现与参考结果

完整表格见 [results/summary.md](results/summary.md)：

1. **成本与耗时归因**：11 月单任务均价上升 43.8%、耗时上升 172.2%，其中非幂等高危工具 `db_schema_migrate`（45.19%）与 `k8s_rollback`（40.97%）的超时重试占全部重试浪费的 **86.16%**。
2. **均值掩盖夜班阻塞**：11 月审批整体 P50 仅 `24.17 s`，但夜班超时率达 **18.75%**（日班仅 1.18%）、P95 高达 **318.50 s**，夜班虽仅占 27.4% 审批数，却占了 **69.8%** 的总审批等待时长。
3. **审批引用完整性（本次修订）**：142 条审批中，131 条 `approved` 的 `call_id` 全部有效、同 run，且指向同 run 该 step 的 `attempt_no = 1` 首个调用；11 条未执行审批（3 `rejected` + 8 `timed_out`）的 `call_id` 已置空，旧版 11 条跨任务引用（如 `app_0023` → `run_0273` 的 `call_00902`）全部消除，非空引用悬空/跨任务数为 **0**。审批 `shift` 与 run `shift` 全部一致，run/step 时间线不变量全部通过。
4. **Q4 策略回放是“成本–成功率”权衡，不是纯收益**：11 月总支出 `$15.5655 → $12.8059`（−$2.7596，−17.73%），总耗时 `14,209.74 s → 10,291.13 s`（−3,918.61 s，−27.58%）；但成功任务 `258 → 201`（成功率 `86.00% → 67.00%`，−19.00 个百分点）、单位成功成本 `$0.06033 → $0.06371`（**+5.60%**）。该回放基于两项**模拟假设**：“每步最多尝试 2 次、仍未成功即停止且无额外补救”与“夜班等待按 120 s 封顶”。具体地：61 个 run 存在超限 step（57 个原成功→失败，4 个原已失败）；58 次 `attempt_no >= 3` 成功调用分布在 58 个不同 run（57 个原成功 + `run_0536` 原失败），因此失去成功的是 **57 个 run**（不是 58 个）。回放排除 121 条超限调用（`$2.6818`）与 26 条停止点之后的调用（`$0.0778` / `24.42 s`），共 147 条、`$2.7596` / `1,643.15 s`；其余耗时节省来自夜班等待封顶使审批总等待 `6,715.83 s → 4,440.37 s`（−2,275.46 s）。**不能表述为“直接节省 17.23% 成本 / 27.41% 耗时”的纯收益。**

---

## 6. 验证与对账

- **生成器内建不变量**（`python .../generate_data.py`）：生成时即校验审批引用（非空 `call_id` 存在、同 run、等于同 step 首调用）、`approval.shift = run.shift`、step/attempt 连续性、仅末次尝试可为 `ok`、run 状态与时间线一致；写出 SQLite 后再校验行数、外键与审批引用规则。任一违反会直接抛出 `AssertionError`。成功输出：
  ```text
  Generated deterministic dataset (SEED=20261217): {'agent_runs': 600, 'tool_calls': 2205, 'approvals': 142, 'approvals_linked': 131, 'approvals_unlinked': {'timed_out': 8, 'rejected': 3}, 'approval_decisions': {'approved': 131, 'timed_out': 8, 'rejected': 3}}
  ```
- **AVA 执行**（`node .../run_ava.mjs`）：5 条 SQL 全部通过 AVA DuckDB 引擎执行，输出 `AVA DuckDB queries completed: [ 'agent_runs', 'approvals', 'tool_calls' ]`，并重写 `results/reference_results.json`（仅 Q4 结果变化，Q1/Q2/Q3/Q5 与修订前一致）。
- **纯 Python 独立对账**（`python .../reconcile.py`，不依赖 AVA/DuckDB）：从原始 CSV 复算 5 条查询的核心指标，同时校验审批引用完整性、时间线不变量与 SQLite 镜像。关键输出：
  ```text
  Integrity OK: 600 runs / 2205 calls / 142 approvals; 131 non-empty approval call_ids all point to the first call of the same run+step; 11 unexecuted approvals (rejected=3, timed_out=8) have empty call_id.
  SQLite mirror OK: agent_audit.sqlite exactly matches the 3 CSVs and passes reference checks.
  Q4 replay: success 258->201 runs (86.0% -> 67.0%); cost $15.5655 -> $12.8059; cost/success $0.06033 -> $0.06371 (+5.60%); latency 14209.74 -> 10291.13 s.
  Q4 evidence: 61 runs hit a retry breaker (57 succeeded + 4 failed); 58 ok calls at attempt>=3 sit on 58 distinct runs (57 originally succeeded + run_0536 failed); excluding 26 post-breaker calls ($0.0778, 24.42 s) moves the naive attempt_no<=2 simulation from $12.8837/10315.55 s to $12.8059/10291.13 s.
  RECONCILIATION PASSED: 0 discrepancies across all 5 AVA DuckDB queries vs raw CSVs; approval referential integrity, run/step timelines and CSV/SQLite parity verified.
  ```
- **Q4 验收数字**：成功 `258 → 201`（`86.00% → 67.00%`）；总支出 `$15.5655 → $12.8059`（−17.73%）；单位成功成本 `$0.06033 → $0.06371`（+5.60%）；总耗时 `14,209.74 s → 10,291.13 s`（−27.58%）；26 条停止点后续调用（`$0.0778` / `24.42 s`）已排除；58 次晚尝试成功调用分布在 58 个不同 run（57 个原成功 + `run_0536` 原失败）。
- **Lint 与 diff 范围**：在 `AVA` 根目录运行 `npm run lint`（`eslint --ext .ts,.tsx src __tests__`）退出码 0；本次改动仅限 `examples/industry-cases/agent-tool-approval-audit/` 下的 `data/`、`queries/`、`scripts/`、`results/` 与 `README.md`，未改动 `src/`、`__tests__/` 或其他案例，也不提交 `lib/`、`esm/` 构建产物。

---

## 7. AI 使用说明

- **使用环节**：使用 AI 编程助手辅助设计合成数据生成器字段分布、编写 5 条 DuckDB SQL 分析模板、梳理案例文档结构，并在本次修订中辅助定位审批引用问题、改写生成器/对账不变量、实现 Q4 策略回放 SQL 与纯 Python 独立复算、同步更新数据与文档。
- **人工与自动化核验**：
  1. 逐条核对 142 条审批的关联语义：131 条 `approved` 均指向同 run 该 step 的 `attempt_no = 1` 首个调用；11 条 `rejected`/`timed_out` 的 `call_id` 为空；对其他数据（`agent_runs` 600 行、`tool_calls` 2,205 行及 `approvals` 其余 131 行）与修订前做逐值对比，确认只有 11 条 `call_id` 变化；
  2. 独立复核 Q4 回放：确认 61 个 run 在 step 4 触发停止点（57 个原 `succeeded` + 4 个原 `failed`）；58 次 `attempt_no >= 3` 成功调用分布在 58 个不同 run（57 个原 `succeeded` + `run_0536` 原 `failed`），故回放成功数 `258 − 57 = 201`；核对“只按 `attempt_no <= 2` 过滤”的旧模拟值 `$12.8837 / 10,315.55 s` 与正确回放 `$12.8059 / 10,291.13 s` 之差恰为 26 条后续调用的 `$0.0778 / 24.42 s`；
  3. 编写独立于 SQL 的纯 Python 标准库脚本 [scripts/reconcile.py](scripts/reconcile.py)（`csv`/`json`/`sqlite3`），直接读取原始 CSV 全量重算 5 条查询的核心指标并断言零误差，同时校验审批引用/时间线不变量与 SQLite 镜像；逐行抽取 `run_0308` 原始明细完成手工算术核对，并通过 AVA DuckDB 实测与 `npm run lint` 验证。
- **局限与假设**：Q4 是反事实**模拟**而非 A/B 实验；“每步最多尝试 2 次、仍未成功即停止且无额外补救”和“夜班等待按 120 s 封顶”均为模拟假设；编排成本按保守口径全额保留；未建模人工接管、补偿操作、失败任务的后续重试或业务损失。数据为合成数据，结论用于演示审计方法，不代表真实生产收益。
