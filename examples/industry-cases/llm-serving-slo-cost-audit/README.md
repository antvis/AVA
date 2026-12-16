# 行业分析案例包：LLM 推理集群尾延迟（TTFT P99）与多口径成本诊断

> 关联 Issue：[antvis/AVA#1130](https://github.com/antvis/AVA/issues/1130)（2026 蚂蚁开源轻训营 · 高校行）  
> 测试版本：`@antv/ava@4.0.2` · Node.js `v24.21.0`（要求 `>= 22.13.0`） · 引擎：`DuckDB`（无需配置模型 API Key 即可复现全部查询）

---

## 1. 业务问题与决策价值

**面向角色**：AI 基础设施（MLSys / SRE）与 FinOps 成本治理团队。

**主问题**：
> 2026 年 8 月推理集群完成扩容并上线新版本部署（`llama-70b-v2`、`llama-8b-v2`）后，管理看板上的整体平均首字延迟（**Mean TTFT**）从 `262.64 ms` 降至 `244.62 ms`（下降 **6.86%**），中位数（**P50 TTFT**）更是大降 **65.56%**（`276.20 ms → 95.13 ms`）。但企业级核心客户却集中投诉响应变慢，同时财务侧核算出单次有效 Token 的 GPU 成本不降反升——**异常究竟出在哪些「模型版本 × 路由策略 × 租户档位 × Prompt 长度桶」？**

围绕主问题展开两个逐层递进的追问：
1. **追问一（均值遮蔽 / 辛普森悖论定位）**：整体 Mean/P50 改善是否被低延迟短 Prompt 流量占比跃升所掩盖？拆分到「租户档位 × 模型版本 × 路由策略 × 长度桶」后，究竟哪一个细分队列导致 P99 TTFT 与 `>1,000 ms` SLO 违约率恶化？
2. **追问二（多表关联重复计数陷阱与真实单位成本核算）**：在 `requests`（1 条/逻辑请求）、`retries`（1 条/重试尝试，1:N 子表）与 `gpu_billing`（周度集群账单）三表联查时，朴素 `JOIN` 带来的扇出重复计数如何扭曲单位 Token 成本，甚至**反转两个 70B 集群的成本优劣排序**？

---

## 2. 数据说明与确定性构造规则

本案例采用确定性脚本 [`scripts/generate_data.py`](scripts/generate_data.py)（固定随机种子 `SEED = 20261217`）生成 4 张标准关联表，同时导出为 CSV（便于独立核对）与单文件 SQLite 数据库 `data/llm_serving_telemetry.sqlite`（供 `ava source` 直接多表挂载）：

| 表名 | 粒度（每行含义） | 行数 | 关键字段与口径定义 |
| :--- | :--- | :---: | :--- |
| `deployments` | 每个推理部署配置 1 行 | `4` | `deployment_id`, `cluster_name`, `model_version`, `routing_policy`（`prefix_sticky` / `round_robin`）, `gpu_type`, `hourly_gpu_usd` |
| `requests` | 每条逻辑用户请求 1 行 | `12,000` | `request_id`（主键）, `req_month`（`2026-07` / `2026-08`）, `tenant_tier`, `prompt_bucket`, `prompt_tokens`, `completion_tokens`, `prefix_cache_hit`（0/1）, `ttft_ms`, `tpot_ms`, `final_status`（`ok` / `error`）, `total_attempts` |
| `retries` | 每次底层推理尝试 1 行（含初始尝试与失败重试） | `12,926` | `attempt_id`（主键）, `request_id`（外键，1:N）, `attempt_no`, `attempt_status`（`ok` / `failed`）, `failure_reason`（`kv_cache_oom` / `prefill_timeout` / `upstream_503` / `none`）, `attempt_gpu_ms`, `attempt_billed_tokens` |
| `gpu_billing` | 每个部署每周 GPU 账单 1 行 | `24` | `billing_id`, `req_month`, `billing_week`, `deployment_id`, `gpu_hours`, `compute_cost_usd` |

**数据构造关键机制**（完全透明，无隐藏黑盒）：
- **流量结构迁移**：`2026-07` 中 `starter` 短 Prompt（`<=512` tok）占 `30.0%`、`enterprise` 长上下文（`>4096` tok）占 `34.0%`；`2026-08` 新接入大量轻量流量，短 Prompt 占比飙升至 `67.0%`，长上下文占比降至 `15.0%`。
- **路由退化注入**：`2026-08` 将大部分 `enterprise` 长上下文流量切至新部署 `dep_70b_v2`（`llama-70b-v2`），其默认采用无状态 `round_robin` 路由，打破了原有的前缀缓存亲和性（Prefix Cache Hit Rate 从 `~80%` 骤降至 `~18.6%`），引发冷 Prefill 长尾延迟与 `kv_cache_oom` 重试放大。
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
DATASET_ID=$(npx --yes -p @antv/ava@4.0.2 ava source data/llm_serving_telemetry.sqlite \
  | node -e "const fs=require('fs'); console.log(JSON.parse(fs.readFileSync(0,'utf8')).datasetId)")

# 3. 查看多表 Schema 并依次执行主问题 + 追问 + 单条记录核对 SQL
npx --yes -p @antv/ava@4.0.2 ava schema "$DATASET_ID" > results/ava_schema.json
npx --yes -p @antv/ava@4.0.2 ava query "$DATASET_ID" --dsl @queries/q1_overall_ttft_paradox.sql > results/ava_q1.json
npx --yes -p @antv/ava@4.0.2 ava query "$DATASET_ID" --dsl @queries/q2_cohort_drilldown.sql > results/ava_q2.json
npx --yes -p @antv/ava@4.0.2 ava query "$DATASET_ID" --dsl @queries/q3_join_trap_vs_exact_cost.sql > results/ava_q3.json
npx --yes -p @antv/ava@4.0.2 ava query "$DATASET_ID" --dsl @queries/q4_concrete_request_audit.sql > results/ava_q4.json

# 4. 释放会话
npx --yes -p @antv/ava@4.0.2 ava dispose "$DATASET_ID"

# 5. 运行独立 Python CSV 交叉核对（不依赖 SQL/DuckDB，允许浮点舍入误差 <= 0.02）
python3 scripts/verify_answers.py

# 6.（可选）重新渲染诊断图表
python3 scripts/plot_charts.py
```

---

## 4. 关键分析结果与核心发现

### 4.1 主问题结果（[`queries/q1_overall_ttft_paradox.sql`](queries/q1_overall_ttft_paradox.sql)）— 均值遮蔽与辛普森悖论

| 月份 | 总请求数 | 短 Prompt 占比 (`<=512`) | 长上下文占比 (`>4096`) | Mean TTFT (ms) | P50 TTFT (ms) | P95 TTFT (ms) | P99 TTFT (ms) | SLO 违约率 (`>1000ms`) | 最终失败率 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2026-07` | 6,000 | 30.00% | 34.00% | 262.64 | 276.20 | 485.52 | 611.51 | 0.00% | 0.47% |
| `2026-08` | 6,000 | 67.00% | 15.00% | **244.62 (-6.86%)** | **95.13 (-65.56%)** | **1,074.10 (+121.23%)** | **1,630.39 (+166.62%)** | **5.88%** | **0.95%** |

![Simpson's Paradox: Mean & P50 TTFT drop while P95/P99 explode](charts/ttft_simpson_paradox.png)

> **从图中读出的关键判断**：如果只看管理看板上的 Mean 或 P50 TTFT，会误判“8 月扩容大获成功”；但短 Prompt 占比翻倍（`30% → 67%`）掩盖了尾部延迟的急剧恶化——P99 TTFT 反而飙升 **+166.62%**，且突破 `1,000 ms` SLO 阈值。

---

### 4.2 追问一结果（[`queries/q2_cohort_drilldown.sql`](queries/q2_cohort_drilldown.sql)）— 根因精准定位

按「月份 × 租户档位 × 模型版本 × 路由策略 × 长度桶」下钻（先按 `request_id` 预聚合 `retries` 再关联，避免重复计数），核心对照如下：

| 月份 | 租户 × 长度桶 | 模型版本 | 路由策略 | 请求数 | 前缀缓存命中率 | Mean TTFT (ms) | P99 TTFT (ms) | SLO 违约率 | 平均尝试次数 | `kv_cache_oom` 次数 |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2026-07` | `enterprise` / `long_>4096` | `llama-70b-v1` | `prefix_sticky` | 2,040 | **80.05%** | 380.43 | 661.27 | 0.00% | 1.029 | 0 |
| `2026-08` | `enterprise` / `long_>4096` | `llama-70b-v1` | `prefix_sticky` | 180 | **79.44%** | 382.31 | 686.23 | 0.00% | 1.039 | 0 |
| `2026-08` | `enterprise` / `long_>4096` | **`llama-70b-v2`** | **`round_robin`** | **720** | **18.61%** | **982.48** | **2,032.68** | **49.03%** | **1.767** | **452** |

**结论**：留在 `llama-70b-v1 (prefix_sticky)` 上的同类型企业长上下文请求在 8 月表现完全稳定（P99 `686.23 ms`，0 次 OOM）；全部 452 次 `kv_cache_oom` 重试与 49.03% SLO 违约高度集中在 **`llama-70b-v2 (round_robin)`** 队列，根因是无状态轮询路由打散了长前缀缓存局部性。

---

### 4.3 追问二结果（[`queries/q3_join_trap_vs_exact_cost.sql`](queries/q3_join_trap_vs_exact_cost.sql)）— 多表 JOIN 重复计数反转成本结论

在 `requests JOIN retries` 时若未先按 `request_id` 聚合，每条重试请求都会按尝试次数扇出，直接扭曲 70B 集群的单位有效 Token GPU 成本排序：

| 月份 | 模型版本（路由） | 真实请求数 | 朴素 JOIN 行数 | 有效 Token 虚增比例 | 真实账单总额 (USD) | ❌ 朴素 JOIN 单位成本 (USD/1M tok) | ✅ 正确预聚合单位成本 (USD/1M tok) | 重试浪费 GPU 耗时占比 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2026-07` | `llama-70b-v1` (`prefix_sticky`) | 3,600 | 3,704 | +2.70% | $83.27 | $3.6674 | **$3.7664** | 0.11% |
| `2026-08` | `llama-70b-v1` (`prefix_sticky`) | 840 | 868 | +3.40% | $16.75 | $5.1273 | **$5.3014** | 0.12% |
| `2026-08` | **`llama-70b-v2` (`round_robin`)** | **1,140** | **1,744** | **+65.74%** | **$39.76** | **$3.3417（严重低估！）** | **$5.5386（全场最贵！）** | **5.14%** |

![Multi-table JOIN double-counting reverses deployment cost ranking](charts/join_double_counting_audit.png)

> **核心难点如何实质性改变决策**：
> - **错误口径（朴素 JOIN）**：因 `llama-70b-v2` 重试严重，扇出后将其有效 Token 虚增了 **+65.74%**，算出单位成本仅 **`$3.34 / 1M tok`**——甚至比 7 月老集群（`$3.67`）和 8 月 `v1`（`$5.13`）都“更便宜”，会误导团队把剩余流量继续切往 `v2`！
> - **正确口径（先按 `request_id` 与 `(req_month, deployment_id)` 分别预聚合再关联）**：真实成本为 **`$5.54 / 1M tok`**，比 7 月基线高出 **+47.1%** 且高于同期 `v1`，同时浪费了 **5.14%** 的有效 GPU 计算时间在失败重试上。正确动作应是立即为 `llama-70b-v2` 启用前缀感知路由（Prefix-Aware / Sticky Routing）。

---

## 5. 独立核对路径与单条记录手算对账

为确保任何读者（即使换用不同模型或 SQL 引擎）都能核验结论，本案例提供两条独立核对路径：

### 路径 A：独立 Python CSV 全量重算（零 SQL / DuckDB 依赖）
运行 `python3 scripts/verify_answers.py` 直接读取 4 份原始 CSV 文件，用纯 Python 线性插值百分位函数与逐行累加器重新计算 Q1 与 Q3 全部指标，并与 AVA CLI 输出的 `results/ava_q1.json`、`results/ava_q3.json` 逐项比对（允许误差 `<= 0.02`）。实测输出：
`[PASS] Independent Python CSV verification matches AVA CLI DuckDB outputs within <= 0.02 tolerance!`（完整对账结果归档于 [`results/independent_verification.json`](results/independent_verification.json)）。

### 路径 B：单条 4 次尝试记录逐行手算（[`queries/q4_concrete_request_audit.sql`](queries/q4_concrete_request_audit.sql)）
抽取 `2026-08` `llama-70b-v2` 上的一条真实 4 次尝试记录 **`req_202608_11297`**（`prompt_tokens = 7,369`，`completion_tokens = 392`，最终 `final_status = ok`，用户体感 `ttft_ms = 1,503.34 ms`）：

| `attempt_no` | `attempt_status` | `failure_reason` | `attempt_gpu_ms` | `attempt_billed_tokens` |
| :---: | :---: | :--- | :---: | :---: |
| 1 | `failed` | `kv_cache_oom` | 1,258.41 | 7,394 |
| 2 | `failed` | `kv_cache_oom` | 1,512.19 | 7,401 |
| 3 | `failed` | `kv_cache_oom` | 1,165.59 | 7,385 |
| 4 | `ok` | `none` | 18,891.57 | 7,761 |

- **真实有效 Token**：该逻辑请求仅成功交付 1 次，有效 Token = `7,369 + 392 = 7,761`。
- **朴素 `requests JOIN retries` 重复计数**：由于 `retries` 有 4 行，朴素关联后 `SUM(r.prompt_tokens + r.completion_tokens)` 会把该请求算成 `4 × 7,761 = 31,044`（单条请求即虚增 **+300%**！）。
- **手算浪费 GPU 时间占比**：前 3 次 OOM 失败消耗 `1,258.41 + 1,512.19 + 1,165.59 = 3,936.19 ms`，占该请求总 GPU 耗时 `22,827.76 ms` 的 **`17.24%`**。

---

## 6. 目录结构

```text
llm-serving-slo-cost-audit/
├── README.md                              # 完整问题说明、复现步骤、核心结论与独立核对文档
├── data/
│   ├── deployments.csv                    # 4 条集群部署与路由策略维表
│   ├── gpu_billing.csv                    # 24 条周度集群 GPU 账单
│   ├── requests.csv                       # 12,000 条逻辑请求明细（可由脚本确定性重建）
│   ├── retries.csv                        # 12,926 条底层尝试/重试明细
│   └── llm_serving_telemetry.sqlite       # 直接供 `ava source` 加载的多表 SQLite 数据库
├── queries/
│   ├── q1_overall_ttft_paradox.sql        # 主问题：Mean/P50 vs P95/P99 辛普森悖论
│   ├── q2_cohort_drilldown.sql            # 追问一：租户 × 模型 × 路由 × 长度桶下钻
│   ├── q3_join_trap_vs_exact_cost.sql     # 追问二：朴素 JOIN vs 正确预聚合单位成本对照
│   └── q4_concrete_request_audit.sql      # 单条 4 次尝试请求（req_202608_11297）手算明细
├── results/
│   ├── ava_schema.json                    # AVA CLI 导出的多表 Schema
│   ├── ava_q1.json ~ ava_q4.json          # AVA CLI 真实查询 JSON 结果存档
│   └── independent_verification.json      # 独立 Python CSV 重算与交叉校验报告
├── charts/
│   ├── ttft_simpson_paradox.png           # 辛普森悖论对照图
│   └── join_double_counting_audit.png     # 多表 JOIN 成本反转对照图
└── scripts/
    ├── generate_data.py                   # 确定性数据构造脚本（SEED=20261217）
    ├── run_ava_case.sh                    # 一键 AVA CLI 全流程复现脚本
    ├── verify_answers.py                  # 零 SQL 依赖的独立 Python CSV 核对脚本
    └── plot_charts.py                     # 诊断图表生成脚本
```
