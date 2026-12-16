# AVA 评测

| 想比较什么 | 评测方式 | 环境 |
| --- | --- | --- |
| HTML 报告的分析、洞察和表达质量 | [Report Benchmark](report-bench/README.md) · Rubric 1.0 盲评 | Python 3.12、Docker、Node.js 22.13+、Chrome、Codex CLI |
| Agent 使用和不使用 AVA Skill 的答题准确率 | [AVA Agent](ava-agent/README.md) | Node.js 24+、Docker |
| 固定分析流程中 `direct` 和 `loop` 的答题准确率 | [AVA Workflow](ava-workflow/README.md) | Node.js 22.18+ |

三种评测都从仓库根目录的 `.env` 读取生成模型配置。按 [配置示例](../.env.example) 填写 `OPENAI_MODEL`、`OPENAI_BASE_URL` 和 `OPENAI_API_KEY`。

报告评测请按 [Report Benchmark 指南](report-bench/README.md) 操作。下文以 DataBench 为例，介绍 Agent 和 Workflow 的答题评测。

## 准备环境

安装依赖、构建 AVA 并下载 [DataBench](databench/README.md)。

```sh
npm install
npm run build
node evals/databench/fetch.js
```

使用 Agent 时，先启动 Docker，再构建沙箱。

```sh
npm --prefix evals/ava-agent install
npm --prefix evals/ava-agent run sandbox:build
```

## 运行评测

以下示例默认使用 DataBench Lite 的前 20 题。选择对应命令，做对照时保持模型和题目一致。

```sh
# Agent
node evals/cli.js run ava-agent --benchmark databench --skill ava
node evals/cli.js run ava-agent --benchmark databench --skill none

# Workflow
node evals/cli.js run ava-workflow --benchmark databench --strategy direct --output evals/ava-workflow/results/direct.csv
node evals/cli.js run ava-workflow --benchmark databench --strategy loop --output evals/ava-workflow/results/loop.csv
```

| 选项 | 用法 |
| --- | --- |
| 数据版本 | `--dataset databench-lite` 使用采样表，`--dataset databench` 使用完整表 |
| 题目范围 | `--suite 002_Titanic` 选子集，`--offset 20` 跳过前 20 题，`--limit all` 跑全部 |
| SQL 评测 | 先按 [BIRD dev](BIRD/README.md) 或 [Spider2-Lite](spider2lite/README.md) 准备数据，再用 `--benchmark bird` 或 `--benchmark spider2lite` |
| 完整参数 | 在运行命令末尾加 `--help`，不调用模型 |

## 查看结果

| DataBench 结果 | 文件位置 | 复跑方式 |
| --- | --- | --- |
| Agent | `evals/ava-agent/results/<dataset>-<id>.csv` | 每次独立运行，过程记录见 `evals/ava-agent/.runs/<id>/.eve/evals/` |
| Workflow | `evals/ava-workflow/results/<dataset>.csv` | 默认跳过已答题目。指定 `--output` 时以该路径为准 |

[站点评测结果](https://ava.antv.vision/documentation/reference/benchmarks/) · [已归档报告](reports/)

<details>
<summary>离线重算 DataBench 准确率</summary>

两种方式的 CSV 都可以离线评分。将示例中的文件路径和元数据替换为实际值。

```bash
node evals/cli.js score \
  --dataset databench \
  --predictions evals/ava-workflow/results/databench-raw.csv \
  --metadata <(echo '{"evaluation":{"runner":"ava-workflow","engine":"duckdb","strategy":"direct","schema":false,"profile":false,"semantic":false,"model":"GLM-5.1"}}') \
  --output /tmp/databench-raw-rescored.json
```

</details>

<details>
<summary>归档报告的命名与字段要求</summary>

文件名采用 `YYYY-MM-DD-评测集-模型-评测条件.json`，如 `2026-10-21-databench-glm-5.1-duckdb-direct-raw.json`。除版本号保留小数点外，各段用小写字母、数字和连字符。

| 字段 | 规则 |
| --- | --- |
| 日期 | 优先用记录的评测日期，其次用执行开始日期，历史数据缺失时用报告日期。按北京时间换算，重评不改日期 |
| 评测集 | `databench`、`databench-lite`、`spider2lite`、`bird`、`bird-financial`、`bird-toxicology` |
| 模型与条件 | 多模型用 `multi-model`。条件按执行方式或引擎、策略、上下文、实验标识排列，保留 `replay`、`retry-merged`、`comparison`、`not-retained` 等区别 |

归档报告保留评测配置、统计结果和影响解释的限制。哈希只存入本地清单和审计文件。

- **DataBench** 保留时间、关键配置和 `summary` 中的评分、耗时、token 用量及历史精度。`passed` 和 `score` 共用 `summary.total`。省略环境版本、分组统计和失败明细。`--metadata` 传入的 `provenance` 仅保留 `execution`、`calibration`、`statistics`、`limitations`。旧 `environment` 字段只读。
- **BIRD** 逐题用 `status` 表示得分，`passed` 计 1，其他计 0。对照报告也省略重复的二元 `score`，通过路径引用 `runs` 或 `fullRunAttempts` 中已有的运行。
- **Spider2-Lite** 逐题明细留在本地 `report.json` 和 `records/`，归档时省略 `items` 和 `errors`。

</details>
