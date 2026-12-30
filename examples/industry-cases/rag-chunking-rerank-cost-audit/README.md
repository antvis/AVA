# RAG 检索分块与 Cross-Encoder 重排的精度-延迟-成本多口径审计

本案例包为 **AVA 2026 开源轻训营（#1130）** 行业分析案例交付物，面向 **AI 应用 / RAG 工程师与业务成本负责人**，演示如何用 **AVA（SDK / CLI，DuckDB 引擎，无需配置大模型 API Key）** 与独立 Python 校验闭环，完成「**均值遮蔽分层拆解 → 1 对 N 费用重复计数审计 → 超时降级空值（NULL）延迟口径校正 → 动态路由反事实量化 → 10 项防御性对账与单格篡改负向自检**」的全流程分析。

---

## 1. 主问题与三个递进追问

- **主问题**：团队将企业 RAG 系统从 `512-token 无重排`（`512_no_rerank`）升级为 `256-token 细粒度分块 + Cross-Encoder 重排`（`256_rerank`）后，全量平均 Recall@5 从 **0.6765** 上升至 **0.6922**（**+0.0157**，按未舍入原值算差），但月度百万查询估算成本从 **$2,579.98** 增至 **$4,884.02**，且长文档用户差评上升——**到底应该全量上线、彻底回滚，还是按查询类型动态路由？**
- **三个环环相扣的追问**：
  1. **追问①（均值掩盖分层退化）**：全量 Recall@5 上升是否掩盖了特定查询类型的退化？按 `short_fact`、`multi_hop_long`、`table_code` 拆解后，分块截断率与 Recall@5 如何变化？当业务流量权重向长文档倾斜时，宏观结论是否发生反转？
  2. **追问②（难点一：1 对 N 关联重复计数陷阱）**：直接把查询级表 `query_runs` 与分块级表 `retrieved_chunks` 做 `JOIN` 后汇总成本，会造成多大偏差？为什么非均匀候选分块数 `K` 不仅放大绝对金额，还会扭曲两套策略之间的相对成本倍数？
  3. **追问③（难点二：超时降级空值偏差与混合路由收益）**：Cross-Encoder 触发 800 ms 熔断降级时日志写入 `rerank_latency_ms = NULL`。直接忽略空值或填 0 与按 800 ms SLA 计入端到端耗时，对 P95 延迟与 600 ms SLA 达标判定会产生什么影响？改为按查询类型路由后，在 0% / 10% / 20% 分类器误判率下的收益边界在哪里？

### 核心发现速览

- **分层退化被均值掩盖（非全分层一致提升）**：`256_rerank` 将占流量 58.33% 的 `short_fact` 的 Recall@5 从 `0.6594` 提升至 `0.8466`（**+0.1872**），却因 256-token 窗口切碎跨段上下文、表格表头与代码块，导致 `multi_hop_long` 截断率从 `10.43%` 升至 `47.43%`（Recall@5 `0.7029 → 0.5143`，**−0.1886**），`table_code` 截断率从 `12.00%` 升至 `56.91%`（Recall@5 `0.6973 → 0.4273`，**−0.2700**）。若业务改为三类等权，宏观差值立即由正转负（**−0.0905**）；企业长文档偏重（25%/45%/30%）下更降至 **−0.1191**。
- **1 对 N 直接 JOIN 严重扭曲成本账单**：直接 `JOIN` 将 `512_no_rerank` 总费用从 `$3.0960` 虚增至 `$18.2365`（**5.89×**），将 `256_rerank` 总费用从 `$5.8608` 虚增至 `$70.1382`（**11.97×**），把两策略的相对成本倍数从真实 **1.89×** 错算为 **3.85×**。
- **忽略 NULL / 填 0 导致 600 ms SLA 判定翻转**：`256_rerank` 共有 **115** 次（**9.58%**）熔断超时降级。忽略 NULL 时全量 P95 仅 `474.72 ms`，填 0 时为 `473.54 ms`——两种错误口径均误判为**通过** 600 ms 交互式 SLA；按真实 800 ms 熔断等待计入后，全量 P95 跃升至 **`898.98 ms`**（>600 ms 违约率从 `0.65%` 跳升至 **`10.17%`**），实际**严重违约**。
- **决策建议（受控灰度验证动态路由）**：在离线配对回放中，将 `short_fact` 路由至 `256_rerank`、将 `multi_hop_long` 与 `table_code` 路由至 `512_no_rerank`（`hybrid_router_oracle`），全量 Recall@5 提升至 **`0.7857`**（高于任一单一策略），真实 SLA P95 降至 **`451.60 ms`**（稳居 600 ms SLA 内），百万查询月度成本为 **`$3,903.90`**（较全量 `256_rerank` 节省 **$980.12/月**，即降低总成本 **20.07%**、削减升级增量成本 **42.54%**）。即使分类器存在 **10% 误判**且叠加 **15 ms** 路由耗时（`hybrid_router_10pct_err`），Recall@5 仍达 `0.7673`、P95 为 `479.77 ms`；即使误判率放宽至 **20%**（`hybrid_router_20pct_err`），Recall@5 仍达 `0.7473`、P95 为 `483.96 ms`、月成本 `$3,926.14`，在精度、延迟与成本三维度上仍全面优于全量 `256_rerank`。建议线上先开展小流量灰度 A/B 实验，同步观测路由器真实分类准确率、索引双写存储开销与生产尾延迟。

![Recall@5 分层与 NULL 延迟口径对比](charts/recall_and_latency_audit.svg)

![1 对 N JOIN 费用放大与月度成本-召回率前沿](charts/cost_join_trap_and_routing.svg)

---

## 2. 数据来源、表粒度与确定性生成规则

本案例采用确定性随机种子（`SEED = 20261230`）由 [`scripts/generate_data.py`](scripts/generate_data.py) 生成模拟多表数据（零第三方依赖），同步输出两张可读 CSV 与完全同源的 SQLite 镜像 [`data/rag_audit.sqlite`](data/rag_audit.sqlite)（供 AVA DuckDB 多表加载）：

1. **[`data/query_runs.csv`](data/query_runs.csv)**（**2,400 行** = 1,200 个配对查询 `Q0001`–`Q1200` × 2 种策略，主键 `(query_id, strategy)`）：
   - `query_type`：按 `short_fact`（700 条，58.33%）、`multi_hop_long`（280 条，23.33%）、`table_code`（220 条，18.33%）配对采样；
   - `doc_length_bucket`：`short_<2k` / `medium_2k_8k` / `long_>8k`，与 `query_type` 呈现实相关而非硬绑定；
   - `recall_at_5`：**严格由分块表派生** `SUM(is_relevant WHERE chunk_rank <= 5) / 5.0`（假设每条查询对应 5 个标准相关证据槽位）；
   - `retrieve_latency_ms`：向量检索耗时（ms，恒 > 0）；
   - `rerank_latency_ms`：重排耗时（ms）。`512_no_rerank` 恒为 `0.0`；`256_rerank` 采用统一的双分量模型（随候选数 `K` 与文档长度增长的正常前向耗时 + 随 `K` 与查询复杂度升高的队列拥塞尾峰，三类查询均有非零超时概率），仅在触发 800 ms 熔断超时降级（`fallback_triggered = 1`）时为 **`NULL`**（CSV 中为空字符串），其余行均严格满足 `0 < rerank_latency_ms < 800`；
   - `fallback_triggered`：`0` 或 `1`（仅 `256_rerank` 超过 800 ms 阈值时触发）；
   - `rerank_cost_usd`：`256_rerank` 且未超时时按 `$0.000320 × K` 计费（超时失败 RPC 不计费，为 `$0.000000`）；`512_no_rerank` 为 `$0.000000`；
   - `llm_input_tokens`：**严格由分块表派生** `120 + SUM(chunk_tokens WHERE chunk_rank <= 5)`（120 为系统与查询提示词固定开销）；
   - `total_cost_usd`：**严格核算恒等式** `ROUND(0.000600 + rerank_cost_usd + llm_input_tokens * 0.0000008, 6)`（固定向量检索与输出预算 `$0.000600` + 重排费 + LLM 输入 `$0.80 / 1M tokens`）。
2. **[`data/retrieved_chunks.csv`](data/retrieved_chunks.csv)**（**20,945 行**，主键 `(query_id, strategy, chunk_rank)`，与 `query_runs` 呈 **1 对 N** 关系）：
   - 候选池规模 `K` 随策略与文档长度分桶变化：`512_no_rerank` 为 `5 / 6 / 7`，`256_rerank` 为 `8 / 12 / 16`；
   - `chunk_tokens`：`512_no_rerank` 为 `430–512`，`256_rerank` 为 `205–256`；
   - `is_truncated` / `is_relevant`：256-token 切分在长文档与表格/代码上触发更高截断概率，截断后证据完整性受损从而压低 Top-5 相关性；超时降级回退至原始向量排序，相关性亦按 `0.78×` 衰减。

> **模拟边界与局限声明**：数据分布、截断概率、队列尾峰概率、超时阈值（800 ms）与单价均为透明预设的合成参数，用于复现与量化 RAG 评估中的三类真实统计/工程陷阱，不代表特定线上业务或某厂商 Reranker 的实测性能；Q4 动态路由结果属于基于同一批配对查询的**离线反事实回放**，未计入双套分块索引的额外存储与写入成本。

---

## 3. AVA 版本与零密钥一键复现步骤

- **实测环境**：Node.js `>= 22.13`（本机实测 `v24.20.0`）、Python `3.10+`（仅用标准库，本机实测 `3.14.7`）、AVA `@antv/ava@4.0.2`（DuckDB 引擎，**全程无需配置任何大模型 API Key**）。

### 方式一：一键端到端复现（推荐，默认 AVA SDK 模式，跨平台免守护进程权限问题）

在仓库根目录先确保已构建 CJS 产物（只需运行一次）：

```bash
npm run build:cjs
```

随后进入案例目录，依次执行数据生成、AVA DuckDB 全量查询（`scripts/run_ava.mjs` 默认使用进程内 AVA SDK，亦支持 `--mode cli` 切换 CLI 守护会话模式）、动态图表/摘要渲染与独立正/负向核验：

```bash
cd examples/industry-cases/rag-chunking-rerank-cost-audit
python scripts/generate_data.py
node scripts/run_ava.mjs
python scripts/render_outputs.py
python scripts/verify.py
```

### 方式二：手工分步调用 AVA CLI

如需绕过封装脚本直接用 AVA CLI 逐条执行 SQL（`REPO_ROOT` 为仓库根目录）：

```bash
AVA_BIN="node ../../../lib/cli/index.js"
DATASET_ID=$($AVA_BIN source data/rag_audit.sqlite | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).datasetId)")
$AVA_BIN schema "$DATASET_ID"
$AVA_BIN query "$DATASET_ID" --dsl @queries/01_overall_vs_stratified_recall.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/02_join_double_counting_audit.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/03_null_timeout_latency_bias.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/04_hybrid_routing_evaluation.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/05_reconciliation.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/06_sample_query_audit.sql --max-rows 200
$AVA_BIN dispose "$DATASET_ID"
```

---

## 4. 关键难点与具体 `query_id` 手算核对

完整 6 条查询的参考输出见 [`results/reference_results.json`](results/reference_results.json) 与自动渲染汇总 [`results/summary.md`](results/summary.md)。下面结合 `06_sample_query_audit.sql` 抽取的两条具体记录给出可手算复核的完整算术链：

### 4.1 难点一（1 对 N 关联重复计数）：样本 `Q0001`（`multi_hop_long` / `long_>8k`）

| 策略 | 候选块数 `K` | Top-5 分块 tokens 之和 | `llm_input_tokens` (`+120`) | Top-5 截断/相关 | `recall_at_5` | `rerank_cost_usd` | 真实单次总费用 | 直接 JOIN 误算费用 |
| :--- | ---: | ---: | ---: | :---: | ---: | ---: | ---: | ---: |
| `512_no_rerank` | 7 | 2315 | 2435 | 0/5 · 4/5 | 0.8000 | $0.000000 | $0.002548 | $0.017836 |
| `256_rerank` | 16 | 1144 | 1264 | 2/5 · 3/5 | 0.6000 | $0.005120 | $0.006731 | $0.107696 |

- **手算核对（`512_no_rerank`）**：Top-5 分块 tokens 为 `452 + 444 + 448 + 499 + 472 = 2315`，加上 120 提示词得 `2435`；单次费用 `0.000600 + 0 + 2435 × 0.0000008 = $0.002548`；直接 JOIN 乘以 `K = 7` 错算为 `$0.017836`。
- **手算核对（`256_rerank`）**：Top-5 分块 tokens 为 `250 + 249 + 225 + 211 + 209 = 1144`，加上 120 得 `1264`；重排费 `16 × $0.000320 = $0.005120`；真实单次费用 `0.000600 + 0.005120 + 1264 × 0.0000008 = $0.006731`；直接 JOIN 乘以 `K = 16` 错算为 **`$0.107696`**（单条费用被虚增 **16 倍**），同时 Top-5 截断数从 `0/5` 升至 `2/5`，Recall@5 从 `0.8000` 跌至 `0.6000`。

### 4.2 难点二（超时降级空值偏差）：样本 `Q0045`（`table_code` / `long_>8k`）

- `512_no_rerank`：`retrieve_latency_ms = 89.45 ms`，`rerank_latency_ms = 0.00 ms`，端到端 = **`89.45 ms`**，Recall@5 = `0.8000`。
- `256_rerank`：`fallback_triggered = 1`，`rerank_latency_ms = NULL`，`retrieve_latency_ms = 104.42 ms`：
  - 忽略 NULL：整行被 `WHERE rerank_latency_ms IS NOT NULL` 静默丢弃；
  - 填 0 口径：`104.42 + 0.00 = 104.42 ms`（严重低估）；
  - 真实 800 ms 熔断 SLA 口径：`104.42 + 800.00 = `**`904.42 ms`**（明显超时违约）。

---

## 5. 防御性对账门槛与单格篡改负向自检

1. **10 项 SQL 防御性门槛**（[`queries/05_reconciliation.sql`](queries/05_reconciliation.sql)）：原表实跑 **10/10 PASS**，覆盖全列非空、`rerank_latency_ms` 仅在 `fallback_triggered = 1` 时为空、配对结构与同策略内分层一致性、1 对 N 引用完整性与连续 `chunk_rank` 去重、分桶合计与总量恒等、费用公式恒等、跨表 Token 恒等、跨表 Recall 恒等与字段域边界。
2. **独立纯 Python 重算与 8 项单格篡改负向自检**（[`scripts/verify.py`](scripts/verify.py)）：
   - **正向核验**：无 SQL 直接读原始 CSV 全量重算 Q1–Q6 全部字段，校验分组键集合全等（无缺组/重键/多组）、字段集合全等、排序一致、CSV ↔ SQLite 逐行全等，以及 `results/summary.md`、`README.md`、两张 SVG 与 `reference_results.json` 零漂移。容差按小数位精确设置：整数 `0`、2 位小数 `0.006`、4 位小数 `0.00006`、6 位小数 `0.0000006`。
   - **负向自检（全部在临时副本执行，不改动仓库已提交文件，前后校验 SHA-256 不变）**：
     1. `N1`：清空 `query_runs.csv` 单行 `recall_at_5` → AVA DuckDB 实跑 Q5 精准检出 `01` / `09` / `10` **FAIL**；
     2. `N2`：清空正常行（`fallback_triggered = 0`）单格 `rerank_latency_ms` → AVA DuckDB 实跑 Q5 精准检出 `03` **FAIL**；
     3. `N3`：将单行 `total_cost_usd` 篡改 `+$0.010000` → AVA DuckDB 实跑 Q5 精准检出 `07` **FAIL**；
     4. `N4`：将 `retrieved_chunks.csv` 单条 Top-5 分块 `chunk_tokens` 篡改 `+50` → AVA DuckDB 实跑 Q5 精准检出 `08` **FAIL**；
     5. `N5`：在 `256_rerank` 策略内部互换 2 行 `query_type`（保持总行数 2,400 与每组 700/280/220 不变）→ AVA DuckDB 实跑 Q5 精准检出 `04` **FAIL**；
     6. `N6`：在参考 JSON 副本中用同策略另一组覆盖 `table_code`（总行数不变）→ `verify.py` 精准报出重复键与缺失键并失败；
     7. `N7`：将 Q3 某项 2 位小数指标篡改 `+0.02` → `verify.py` 精准触发容差失败；
     8. `N8`：倒序打乱 Q1–Q4/Q6 参考 JSON 行顺序 → `render_outputs.py` 按键渲染出的摘要与 SVG 字节级一致，免疫下标错位。

---

## 6. AI 使用说明

本案例包的实验机制设计、DuckDB SQL 编写、零密钥 AVA 执行器、动态图表与文档渲染器以及独立 Python 校验/负向自检脚本均在 AI 编程助手协助下完成；所有核心统计结论均通过以下人工与自动化双路径核验：（1）独立于 SQL 的纯 Python 原始 CSV 全量重算与分组键完备性校验；（2）基于具体配对样本 `Q0001` 与 `Q0045` 的逐分块手工算术复核；（3）5 项真实经由 AVA DuckDB 引擎实跑的单格/换标篡改反例与 3 项结果集/渲染器负向回归测试，确认异常必定触发非零退出码拦截。
