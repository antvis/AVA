# 多智能体运维工具调用权限审批与重试成本审计（AI Agent Tool-Call Approval & Retry Cost Audit）

本案例包为 **2026 蚂蚁开源轻训营 · AVA `#1130`** 行业分析案例包，演示如何使用 **`@antv/ava@4.0.2`**（DuckDB 引擎）对多智能体运维系统（Agentic Ops）的「人工审批（Interrupt）+ 工具调用重试」链路进行多表审计，揭示**多表关联扇出重复计数（Join Fan-Out）**与**均值掩盖夜班尾延迟**两个典型分析陷阱，并给出纯 Python 零依赖的独立对账路径。

---

## 1. 业务主问题与递进追问

- **主问题**：
  > 2026 年 11 月运维 Agent 系统全面启用高危工具人工审批与自动重试后，单任务平均成本从 $0.0361 升至 $0.0519（**+43.8%**）、平均端到端耗时从 17.40s 升至 47.37s（**+172.2%**）。问题究竟出在**人工审批排队阻塞**，还是特定高危工具的**超时重试风暴**？如果直接将主表与明细表 JOIN 汇总，会导致多大口径失真？

- **三个递进追问**：
  1. **追问①（核心难点：多表关联扇出重复计数）**：直接 `agent_runs LEFT JOIN tool_calls` 后汇总 `SUM(orchestration_cost_usd)` 会产生多大误差？如何通过先按 `run_id` 预聚合再关联消除扇出？
  2. **追问②（工具重试风暴定位）**：11 月工具重试浪费（`attempt_no > 1`）主要集中在哪些风险等级和具体工具？非幂等高危工具占比多少？
  3. **追问③（班次尾延迟与策略收益）**：11 月整体审批 P50 仅 `24.17s`，但拆出日班/夜班后真实阻塞在哪里？若将重试上限收敛至 `2` 次、夜班审批超过 `120s` 自动升级值班，能节省多少成本与耗时？

```mermaid
flowchart LR
    Q1["Q1: 朴素JOIN vs 粒度对齐<br/>揭露 3.30x / 4.20x 成本放大"] --> Q2["Q2: 风险等级×工具重试拆解<br/>定位 86.16% 浪费在两高危工具"]
    Q1 --> Q3["Q3: 日班 vs 夜班审批尾延迟<br/>P50=24.17s 掩盖夜班 P95=318.50s"]
    Q2 --> Q4["Q4: 策略收益量化<br/>成本 -17.23% / 耗时 -27.41%"]
    Q3 --> Q4
    Q1 --> Q5["Q5: run_0308 逐行手算核对<br/>+ Python stdlib 零误差对账"]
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
| `approvals` | 1 行 = 1 次人工审批（`approval_id`） | 外键 `run_id`/`call_id`、`shift`、`decision`（`approved`/`rejected`/`timed_out`）、`wait_seconds` | 142 |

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

---

## 4. 复现步骤（无需大模型密钥）

- **环境要求**：Node.js >= 22.13、`@antv/ava@4.0.2`（仓库根构建后）、Python >= 3.10（仅用于数据生成与独立对账）。

### 方式一：一键运行 AVA SDK 脚本 + 纯 Python 独立对账（推荐）

```bash
# 1. 在仓库根目录构建 AVA（若已构建可跳过）
npm run build

# 2. 重新生成确定性数据集（可选，仓库内已附带生成结果）
python examples/industry-cases/agent-tool-approval-audit/scripts/generate_data.py

# 3. 通过 @antv/ava DuckDB 引擎执行全部 5 条 SQL 并写入 results/reference_results.json
node examples/industry-cases/agent-tool-approval-audit/scripts/run_ava.mjs

# 4. 运行纯 Python（仅用 csv/json 标准库，零 SQL）独立对账脚本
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
2. **均值掩盖夜班阻塞**：11 月审批整体 P50 仅 `24.17s`，但夜班超时率达 **18.75%**（日班仅 1.18%）、P95 高达 **318.50s**，夜班虽仅占 27.4% 审批数，却占了 **69.8%** 的总审批等待时长。
3. **策略优化空间**：将工具重试上限收敛至 2 次、夜班审批超 120s 自动升级，可在 11 月直接节省 **17.23%** 总成本与 **27.41%** 总耗时。

---

## 6. AI 使用策略报告

- **使用环节**：使用 AI 编程助手辅助设计合成数据生成器字段分布、编写 5 条 DuckDB SQL 分析模板及梳理案例文档结构。
- **人工与自动化核验**：
  1. 手工审校全部 SQL 关联粒度，确保 `01` 与 `05` 明确对照朴素 JOIN 与预聚合 JOIN 的差异；
  2. 独立编写纯 Python 标准库脚本 [scripts/reconcile.py](scripts/reconcile.py)（不依赖 DuckDB/SQLite），直接读取原始 CSV 全量重算 5 条查询的核心指标并断言零误差通过；
  3. 逐行抽取 `run_0308` 原始明细完成手工算术核对，并通过 AVA CLI 实测验证。
