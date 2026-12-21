# 行业分析案例包：LLM 推理集群尾延迟（TTFT P99）与多口径成本诊断

> 关联 Issue：[antvis/AVA#1130](https://github.com/antvis/AVA/issues/1130)（2026 蚂蚁开源轻训营 · 高校行）  
> 测试版本：`@antv/ava@4.0.2` · Node.js `v24.21.0`（要求 `>= 22.13.0`） · 引擎：`DuckDB`（无需配置模型 API Key 即可复现全部查询）

---

## 1. 业务问题与决策价值

**面向角色**：AI 基础设施（MLSys / SRE）与 FinOps 成本治理团队。

**主问题**：
> 2026 年 8 月推理集群完成扩容并上线新版本部署（`llama-70b-v2`、`llama-8b-v2`）后，管理看板上的整体平均首字延迟（**Mean TTFT**）从 `274.25 ms` 降至 `226.93 ms`（下降 **17.25%**），中位数（**P50 TTFT**）更是大降 **65.71%**（`273.71 ms → 93.86 ms`）。但企业级核心客户却集中投诉响应变慢，同时财务侧核算出部分 70B 集群单次有效 Token 的 GPU 成本不降反升——**异常究竟出在哪些「模型版本 × 路由策略 × 租户档位 × Prompt 长度桶」，又该如何剥离模型版本、路由策略与集群预留假设的影响？**

围绕主问题展开两个逐层递进的追问：
1. **追问一（均值遮蔽 / 辛普森悖论定位与同版本路由对照）**：整体 Mean/P50 改善是否被低延迟短 Prompt 流量占比跃升所掩盖？在 `2026-08` 同时存在 `llama-70b-v2 (prefix_sticky)` 与 `llama-70b-v2 (round_robin)` 两组**同版本对照部署**的条件下，拆分到「租户档位 × 模型版本 × 路由策略 × 长度桶」后，异常是否与版本升级本身解耦、集中在特定路由队列？
2. **追问二（多表关联重复计数陷阱、真实单位成本核算与预留系数敏感性）**：在 `requests`（1 条/逻辑请求）、`retries`（1 条/重试尝试，1:N 子表）与 `gpu_billing`（周度集群账单）三表联查时，朴素 `JOIN` 带来的扇出重复计数如何扭曲单位 Token 成本并反转排序？同时，真实排序在多大程度上依赖于集群预留系数（headroom）假设？

---

## 2. 数据说明与确定性构造规则

本案例采用确定性脚本 [`scripts/generate_data.py`](scripts/generate_data.py)（固定随机种子 `SEED = 20261217`）生成 4 张标准关联表，同时导出为 CSV（便于独立核对）与单文件 SQLite 数据库 `data/llm_serving_telemetry.sqlite`（供 `ava source` 直接多表挂载）：

| 表名 | 粒度（每行含义） | 行数 | 关键字段与口径定义 |
| :--- | :--- | :---: | :--- |
| `deployments` | 每个推理部署配置 1 行 | `5` | `deployment_id`, `cluster_name`, `model_version`, `routing_policy`（`prefix_sticky` / `round_robin`）, `gpu_type`, `hourly_gpu_usd` |
| `requests` | 每条逻辑用户请求 1 行 | `12,000` | `request_id`（主键）, `req_month`（`2026-07` / `2026-08`）, `tenant_tier`, `prompt_bucket`, `prompt_tokens`, `completion_tokens`, `prefix_cache_hit`（0/1）, `ttft_ms`, `tpot_ms`, `final_status`（`ok` / `error`）, `total_attempts` |
| `retries` | 每次底层推理尝试 1 行（含初始尝试与失败重试） | `12,787` | `attempt_id`（主键）, `request_id`（外键，1:N）, `attempt_no`, `attempt_status`（`ok` / `failed`）, `failure_reason`（`kv_cache_oom` / `prefill_timeout` / `upstream_503` / `none`）, `attempt_gpu_ms`, `attempt_billed_tokens` |
| `gpu_billing` | 每个部署每周 GPU 账单 1 行 | `28` | `billing_id`, `req_month`, `billing_week`, `deployment_id`, `gpu_hours`, `compute_cost_usd` |

**数据构造关键机制与口径透明声明**（合成数据，所有机制均可在脚本中直接审阅）：
- **流量结构迁移**：`2026-07` 中 `starter` 短 Prompt（`<=512` tok）占 `30.00%`、`enterprise` 长上下文（`>4096` tok）占 `34.00%`；`2026-08` 新接入大量轻量流量，短 Prompt 占比跃升至 `67.00%`，长上下文占比降至 `15.00%`。
- **同版本路由对照（解耦版本与路由）**：`2026-08` 的 `llama-70b-v2`（单卡单价均为 `$3.90/h`）同时保留两个部署——灰度对照组 `dep_70b_v2_sticky`（`prefix_sticky`）与主流量池 `dep_70b_v2`（`round_robin`），用于在同一模型版本下分离路由策略效应；同时保留老版本 `dep_70b_v1`（`llama-70b-v1`, `prefix_sticky`, `$3.60/h`）作跨版本对照。
- **机理化每副本 LRU 前缀缓存模拟（非按部署硬编码命中率）**：`generate_data.py` 中的 `ReplicaClusterCache` 模拟 4 副本集群与按长度分桶的有界每副本 LRU KV 前缀缓存（`long_>4096` 容量 3、`medium_513_4096` 容量 6、`short_<=512` 容量 10），82% 请求来自有限复用前缀模板池、18% 为一次性新前缀。`prefix_sticky` 按 `prefix_id % 4` 路由到固定副本，缓存命中率自然收敛至 ~56%–73%；`round_robin` 轮询打散前缀导致每副本缓存抖动，命中率自然跌至 ~16%–17%。
- **统一预留系数与成本敏感性声明**：全部 70B 部署（`dep_70b_v1`、`dep_70b_v2_sticky`、`dep_70b_v2`）在账单生成时使用**相同的预留系数 `2.35×`**（8B 部署统一 `1.80×`），避免人为抬高单一部署的预留系数制造假性成本差；同时在第 4.4 节给出跨预留系数的显式敏感性与盈亏平衡分析。
- **核心业务指标公式**：
  - **有效成功 Token（Effective Tokens）**：仅统计 `final_status = 'ok'` 的逻辑请求，且每条 `request_id` 仅计一次 `prompt_tokens + completion_tokens`。
  - **单位有效 Token GPU 成本（USD / 1M Effective Tokens）**：`SUM(gpu_billing.compute_cost_usd) / (exact_effective_tokens / 1,000,000)`。
  - **重试浪费 GPU 时间占比（Wasted GPU Time %）**：`SUM(retries.attempt_gpu_ms WHERE attempt_status='failed') / SUM(retries.attempt_gpu_ms)`。

---

## 3. 一键复现步骤（无需模型 API Key）

> 环境前提：Node.js `>= 22.13.0`、Python 3（仅用标准库即可完成数据生成与独立对账；绘图额外需要 `matplotlib`、`numpy`）。

### 方式一：使用仓库内本地构建的 AVA CLI 一键复现

```bash
# 在 AVA 仓库根目录
npm install && npm run build:cjs

# 一键执行：生成数据 -> ava source -> ava schema -> 4 条 SQL 查询 -> 独立 Python CSV 对账 -> ava dispose
bash examples/industry-cases/llm-serving-slo-cost-audit/scripts/run_ava_case.sh
```

### 方式二：使用已发布的 `@antv/ava@4.0.2` CLI 逐步手工执行

```bash
cd examples/industry-cases/llm-serving-slo-cost-audit

# 1. 生成确定性数据（CSV + SQLite）
python3 scripts/generate_data.py

# 2. 用 AVA CLI 挂载 SQLite 多表数据源（自动启用 DuckDB 引擎，免 API Key）
DATASET_ID=$(npx --yes @antv/ava@4.0.2 source data/llm_serving_telemetry.sqlite \
  | node -e "const fs=require('fs'); console.log(JSON.parse(fs.readFileSync(0,'utf8')).datasetId)")

# 3. 查看多表 Schema 并依次执行主问题 + 追问 + 单条记录核对 SQL
npx --yes @antv/ava@4.0.2 schema "$DATASET_ID" > results/ava_schema.json
npx --yes @antv/ava@4.0.2 query "$DATASET_ID" --dsl @queries/q1_overall_ttft_paradox.sql > results/ava_q1.json
npx --yes @antv/ava@4.0.2 query "$DATASET_ID" --dsl @queries/q2_cohort_drilldown.sql > results/ava_q2.json
npx --yes @antv/ava@4.0.2 query "$DATASET_ID" --dsl @queries/q3_join_trap_vs_exact_cost.sql > results/ava_q3.json
npx --yes @antv/ava@4.0.2 query "$DATASET_ID" --dsl @queries/q4_concrete_request_audit.sql > results/ava_q4.json

# 4. 释放会话
npx --yes @antv/ava@4.0.2 dispose "$DATASET_ID"

# 5. 运行独立 Python CSV 交叉核对（零 SQL/DuckDB 依赖，校验 Q1–Q4 全部数值字段，误差 <= 0.02）
python3 scripts/verify_answers.py

# 6.（可选）重新渲染诊断图表
python3 scripts/plot_charts.py
```

---

## 4. 关键分析结果与核心发现

### 4.1 主问题结果（[`queries/q1_overall_ttft_paradox.sql`](queries/q1_overall_ttft_paradox.sql)）— 均值遮蔽与辛普森悖论

| 月份 | 总请求数 | 短 Prompt 占比 (`<=512`) | 长上下文占比 (`>4096`) | Mean TTFT (ms) | P50 TTFT (ms) | P95 TTFT (ms) | P99 TTFT (ms) | SLO 违约率 (`>1000ms`) | 最终失败率 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2026-07` | 6,000 | 30.00% | 34.00% | 274.25 | 273.71 | 552.50 | 652.47 | 0.00% | 0.42% |
| `2026-08` | 6,000 | 67.00% | 15.00% | **226.93 (-17.25%)** | **93.86 (-65.71%)** | **898.28 (+62.58%)** | **1,537.18 (+135.59%)** | **4.52%** | **1.13%** |

![Simpson's Paradox: Mean & P50 TTFT drop while P95/P99 explode](charts/ttft_simpson_paradox.png)

> **从图中读出的关键判断**：如果只看管理看板上的 Mean 或 P50 TTFT，会误判“8 月扩容大获成功”；但短 Prompt 占比翻倍（`30% → 67%`）掩盖了尾部延迟的急剧恶化——P99 TTFT 反而飙升 **+135.59%**，显著突破 `1,000 ms` SLO 阈值。

---

### 4.2 追问一结果（[`queries/q2_cohort_drilldown.sql`](queries/q2_cohort_drilldown.sql)）— 同版本路由对照与异常定位

按「月份 × 租户档位 × 模型版本 × 路由策略 × 长度桶」下钻（先按 `request_id` 预聚合 `retries` 再关联，避免重复计数），核心对照如下（含 `2026-08` 同版本 `llama-70b-v2` 下的 `prefix_sticky` vs `round_robin` 对照）：

| 月份 | 租户 × 长度桶 | 模型版本 | 路由策略 | 请求数 | 前缀缓存命中率 | Mean TTFT (ms) | P99 TTFT (ms) | SLO 违约率 | 平均尝试次数 | `kv_cache_oom` 次数 |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2026-07` | `enterprise` / `long_>4096` | `llama-70b-v1` | `prefix_sticky` | 2,040 | 57.21% | 419.58 | 694.12 | 0.00% | 1.043 | 0 |
| `2026-08` | `enterprise` / `long_>4096` | `llama-70b-v1` | `prefix_sticky` | 180 | 48.33% | 437.48 | 736.53 | 0.00% | 1.033 | 0 |
| `2026-08` | `enterprise` / `long_>4096` | **`llama-70b-v2`** | **`prefix_sticky`（同版本对照）** | **240** | **56.25%** | **434.20** | **661.63** | **0.00%** | **1.029** | **0** |
| `2026-08` | `enterprise` / `long_>4096` | **`llama-70b-v2`** | **`round_robin`** | **480** | **17.29%** | **1,041.18** | **2,071.04** | **56.46%** | **1.904** | **372** |
| `2026-08` | `pro` / `medium_513_4096` | `llama-70b-v2` | `prefix_sticky`（同版本对照） | 180 | 66.11% | 307.75 | 489.57 | 0.00% | 1.011 | 0 |
| `2026-08` | `pro` / `medium_513_4096` | `llama-70b-v2` | `round_robin` | 360 | 16.11% | 373.50 | 499.66 | 0.00% | 1.117 | 0 |

**解耦结论**：
- **排除单纯模型版本回归**：同一月份、同一 `llama-70b-v2` 模型下，采用 `prefix_sticky` 的 `dep_70b_v2_sticky` 对照队列在 `enterprise / long_>4096` 上表现与 `v1` 基本持平（前缀命中率 `56.25%`、P99 `661.63 ms`、0% SLO 违约、0 次 OOM）；
- **异常高度集中在同版本 `round_robin` 队列**：全部 **372 次 `kv_cache_oom`** 重试与 **56.46%** SLO 违约均出现在 `llama-70b-v2 (round_robin)` 队列，同时该队列在长上下文与中上下文上的前缀缓存命中率分别跌至 `17.29%` 与 `16.11%`。

---

### 4.3 追问二结果（[`queries/q3_join_trap_vs_exact_cost.sql`](queries/q3_join_trap_vs_exact_cost.sql)）— 多表 JOIN 重复计数反转成本排序

在 `requests JOIN retries` 时若未先按 `request_id` 聚合，每条重试请求都会按尝试次数扇出，直接扭曲 70B 集群的单位有效 Token GPU 成本排序（全部 70B 部署均采用统一预留系数 `2.35×`）：

| 月份 | 部署 ID | 模型版本（路由） | 真实请求数 | 朴素 JOIN 行数 | 有效 Token 虚增比例 | 真实账单总额 (USD) | ❌ 朴素 JOIN 单位成本 (USD/1M tok) | ✅ 正确预聚合单位成本 (USD/1M tok) | 重试浪费 GPU 耗时占比 |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2026-07` | `dep_70b_v1` | `llama-70b-v1` (`prefix_sticky`) | 3,600 | 3,719 | +3.81% | $84.71 | $3.6911 | **$3.8316** | 0.15% |
| `2026-08` | `dep_70b_v2_sticky` | **`llama-70b-v2` (`prefix_sticky`)** | **420** | **429** | **+3.00%** | **$10.64** | **$4.0723** | **$4.1944（8 月 70B 最低）** | **0.14%** |
| `2026-08` | `dep_70b_v1` | `llama-70b-v1` (`prefix_sticky`) | 720 | 740 | +2.80% | $14.83 | $5.0230 | **$5.1638** | 0.14% |
| `2026-08` | `dep_70b_v2` | **`llama-70b-v2` (`round_robin`)** | **840** | **1,316** | **+71.28%** | **$26.64** | **$3.1772（严重低估！）** | **$5.4419（全场最贵！）** | **6.04%** |

![Multi-table JOIN double-counting reverses deployment cost ranking](charts/join_double_counting_audit.png)

> **核心口径陷阱如何改变判断**：
> - **错误口径（朴素 JOIN）**：因 `dep_70b_v2 (round_robin)` 重试严重，扇出后将其有效 Token 虚增了 **+71.28%**，算出单位成本仅 **`$3.1772 / 1M tok`**——表面上不仅低于同期 `dep_70b_v2_sticky`（`$4.0723`）和 `dep_70b_v1`（`$5.0230`），甚至低于 7 月基线（`$3.6911`），极易误导团队做出错误扩缩容判断。
> - **正确口径（先按 `request_id` 与 `(req_month, deployment_id)` 分别预聚合再关联）**：在完全相同的模型版本（`llama-70b-v2`）、相同卡价（`$3.90/h`）和相同预留系数（`2.35×`）下，`dep_70b_v2 (round_robin)` 的真实单位成本为 **`$5.4419 / 1M tok`**，比同版本 `dep_70b_v2_sticky`（`$4.1944`）高出 **+29.74%**，同时浪费了 **6.04%** 的 GPU 计算时间在失败重试上。

---

### 4.4 成本假设边界、预留系数敏感性与待验证运维假设

在账单分析中，集群预留系数（headroom，即实际计费 GPU-hours 与活跃推理 GPU-hours 之比）直接影响各部署的最终单位成本排序。`scripts/verify_answers.py` 同时输出了 `2026-08` `dep_70b_v2 (round_robin)` 在不同预留系数下的敏感性与盈亏平衡点（见 [`results/independent_verification.json`](results/independent_verification.json) 中的 `headroom_sensitivity`）：

| `dep_70b_v2 (round_robin)` 预留系数假设 | 对应单位成本 (USD / 1M eff tok) | 相对 8 月 `dep_70b_v1` (`$5.1638`, 2.35×) | 相对同版本 `dep_70b_v2_sticky` (`$4.1944`, 2.35×) |
| :---: | :---: | :---: | :---: |
| `2.65×`（高冗余） | `$6.1366` | 更高（+18.8%） | 更高（+46.3%） |
| **`2.35×`（本文统一基线）** | **`$5.4419`** | **更高（+5.4%）** | **更高（+29.7%）** |
| **`2.230×`（跨版本 `v1` 盈亏平衡点）** | **`$5.1638`** | **持平（排序反转临界值）** | 更高（+23.1%） |
| `2.00×`（更高利用率假设） | `$4.6314` | **更低（-10.3%）** | 更高（+10.4%） |
| **`1.811×`（同版本 `v2_sticky` 盈亏平衡点）** | **`$4.1944`** | 更低（-18.8%） | **持平（排序反转临界值）** |

**明确的方法边界与行动建议（作为待验证假设而非直接拍板）**：
1. **跨部署排序对预留系数假设敏感**：`dep_70b_v2` 相对 `dep_70b_v1`（`$5.4419` vs `$5.1638`）仅差 `5.4%`，只要 `v2` 集群实际预留系数低于 **`2.230×`**（或利用率高于 `v1`），跨版本成本排序就会反转；即使与同版本 `dep_70b_v2_sticky` 对比，结论也以“两集群预留系数相近”为前提（若 `round_robin` 能把预留系数压低至 `1.811×` 以下，其单位成本同样会低于 `2.35×` 下的 `prefix_sticky`）。
2. **数据性质与后续线上验证路径**：由于本案例使用确定性机理模拟数据，离线诊断结果应作为**最高优先级的待验证假设**——建议先在线上对 `llama-70b-v2` 开展**同版本受控灰度 A/B 实验**（固定硬件规格与副本配额，仅对比 `prefix_sticky` 与 `round_robin`），同步观测 **Prefix Cache 命中率、长上下文 P99 TTFT、`kv_cache_oom` 重试率及真实集群 GPU 利用率（含热点副本倾斜风险）**，确认热点均衡可控且单位有效 Token 成本实测下降后，再推进全量切换。

---

## 5. 独立核对路径与单条记录手算对账

为确保任何读者（即使换用不同模型或 SQL 引擎）都能核验结论，本案例提供两条独立核对路径：

### 路径 A：独立 Python CSV 逐字段重算（零 SQL / DuckDB 依赖）
运行 `python3 scripts/verify_answers.py` 直接读取 4 份原始 CSV 文件，用纯 Python 线性插值百分位函数与逐行累加器独立重算，并与 AVA CLI 输出的 `results/ava_q1.json` ~ `results/ava_q4.json` 逐项比对（允许浮点舍入误差 `<= 0.02`）。脚本**实际逐项核对的 31 个数值字段**如下（与代码内 `Q1_CHECKED_FIELDS` ~ `Q4_CHECKED_FIELDS` 一一对应）：

- **`ava_q1.json`（9 个字段）**：`total_requests`, `short_prompt_share_pct`, `long_prompt_share_pct`, `mean_ttft_ms`, `p50_ttft_ms`, `p95_ttft_ms`, `p99_ttft_ms`, `slo_breach_pct`, `final_error_pct`
- **`ava_q2.json`（8 个字段）**：`requests_cnt`, `prefix_cache_hit_pct`, `mean_ttft_ms`, `p95_ttft_ms`, `p99_ttft_ms`, `slo_breach_pct`, `avg_attempts_per_req`, `total_kv_oom_attempts`
- **`ava_q3.json`（7 个字段）**：`exact_requests`, `naive_joined_rows`, `naive_token_inflation_pct`, `total_cost_usd`, `naive_usd_per_1m_eff_tok`, `exact_usd_per_1m_eff_tok`, `wasted_gpu_time_pct`
- **`ava_q4.json`（7 个数值字段 + 3 个字符串字段）**：`request_id`, `attempt_status`, `failure_reason`, `prompt_tokens`, `completion_tokens`, `single_req_effective_tokens`, `ttft_ms`, `attempt_no`, `attempt_gpu_ms`, `attempt_billed_tokens`

实测输出：
`[PASS] Independent Python CSV verification matches ALL 4 AVA CLI outputs (Q1: 9 fields, Q2: 8 fields, Q3: 7 fields, Q4: 7 fields) within <= 0.02 tolerance!`（完整对账结果及预留系数敏感性数据归档于 [`results/independent_verification.json`](results/independent_verification.json)）。

### 路径 B：单条 4 次尝试记录逐行手算（[`queries/q4_concrete_request_audit.sql`](queries/q4_concrete_request_audit.sql)）
抽取 `2026-08` `dep_70b_v2` 上的一条真实 4 次尝试记录 **`req_202608_06014`**（`prompt_tokens = 6,562`，`completion_tokens = 341`，最终 `final_status = ok`，用户体感 `ttft_ms = 1,462.01 ms`）：

| `attempt_no` | `attempt_status` | `failure_reason` | `attempt_gpu_ms` | `attempt_billed_tokens` |
| :---: | :---: | :--- | :---: | :---: |
| 1 | `failed` | `prefill_timeout` | 1,311.16 | 6,591 |
| 2 | `failed` | `kv_cache_oom` | 1,384.61 | 6,575 |
| 3 | `failed` | `kv_cache_oom` | 1,323.21 | 6,583 |
| 4 | `ok` | `none` | 15,644.63 | 6,903 |

- **真实有效 Token**：该逻辑请求仅成功交付 1 次，有效 Token = `6,562 + 341 = 6,903`。
- **朴素 `requests JOIN retries` 重复计数**：由于 `retries` 有 4 行，朴素关联后 `SUM(r.prompt_tokens + r.completion_tokens)` 会把该请求算成 `4 × 6,903 = 27,612`（单条请求即虚增 **+300%**！）。
- **手算浪费 GPU 时间占比**：前 3 次失败重试消耗 `1,311.16 + 1,384.61 + 1,323.21 = 4,018.98 ms`，占该请求总 GPU 耗时 `19,663.61 ms` 的 **`20.44%`**。

---

## 6. 目录结构

```text
llm-serving-slo-cost-audit/
├── README.md                              # 完整问题说明、复现步骤、同版本对照、敏感性分析与独立核对文档
├── data/
│   ├── deployments.csv                    # 5 条集群部署与路由策略维表（含同版本 v2 prefix_sticky 对照）
│   ├── gpu_billing.csv                    # 28 条周度集群 GPU 账单（70B 统一 2.35× 预留系数）
│   ├── requests.csv                       # 12,000 条逻辑请求明细（可由脚本确定性重建）
│   ├── retries.csv                        # 12,787 条底层尝试/重试明细
│   └── llm_serving_telemetry.sqlite       # 直接供 `ava source` 加载的多表 SQLite 数据库
├── queries/
│   ├── q1_overall_ttft_paradox.sql        # 主问题：Mean/P50 vs P95/P99 辛普森悖论
│   ├── q2_cohort_drilldown.sql            # 追问一：租户 × 模型 × 路由 × 长度桶下钻（含同版本对照）
│   ├── q3_join_trap_vs_exact_cost.sql     # 追问二：朴素 JOIN vs 正确预聚合单位成本对照
│   └── q4_concrete_request_audit.sql      # 单条 4 次尝试请求（req_202608_06014）手算明细
├── results/
│   ├── ava_schema.json                    # AVA CLI 导出的多表 Schema
│   ├── ava_q1.json ~ ava_q4.json          # AVA CLI 真实查询 JSON 结果存档
│   └── independent_verification.json      # 独立 Python CSV 全量重算（31 字段）与预留系数敏感性报告
├── charts/
│   ├── ttft_simpson_paradox.png           # 辛普森悖论对照图
│   └── join_double_counting_audit.png     # 多表 JOIN 成本反转与同版本路由对照图
└── scripts/
    ├── generate_data.py                   # 确定性机理化数据构造脚本（SEED=20261217，含 4 副本 LRU 模拟）
    ├── run_ava_case.sh                    # 一键 AVA CLI 全流程复现脚本
    ├── verify_answers.py                  # 零 SQL 依赖的独立 Python CSV 核对与敏感性分析脚本
    └── plot_charts.py                     # 诊断图表生成脚本
```
