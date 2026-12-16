# Harbor Terminus

Harbor 的 `terminus-2` 使用执行模型，在独立沙箱内根据题面生成 `/app/report.html`。默认后端是 Ant-Harbor AKernel。本地后端使用 Docker。需要评分时，runner 在本机渲染报告，并将截图、报告和参考依据交给多模态评审模型。

## 安装与运行

需要 Python 3.12。默认的 AKernel 后端需要独立安装 `ant-harbor`，然后运行 `ant-harbor setup` 选择 Arise 租户和空间。如果 CLI 未加入 PATH，在 `.env` 设置 `ANT_HARBOR_BIN`。使用本地后端时需要 Docker。截图和评分需要 Google Chrome。

从 AVA 仓库根目录安装 runner。

```sh
cd harbor-terminus
uv venv --python 3.12
uv pip install -e .
test -e .env || (umask 077 && cp .env.example .env)
```

在 `harbor-terminus/.env` 配置所用模型的 API 根地址和密钥。

| 用途 | 配置文件 | 环境变量 |
| --- | --- | --- |
| AKernel 执行 | `configs/terminus.toml` 的 `[akernel]` | `AKERNEL_MODEL`、`AKERNEL_BASE_URL`、`AKERNEL_API_KEY` |
| 本地 Docker 执行 | `configs/terminus.toml` | `OPENAI_MODEL`、`OPENAI_BASE_URL`、`OPENAI_API_KEY` |
| 多模态评审 | `configs/judge.toml` | `JUDGE_MODEL`、`JUDGE_BASE_URL`、`JUDGE_API_KEY` |

CLI 从当前目录读取 `.env`。文件内的值优先于同名的终端环境变量，未写入文件的变量仍可从终端继承。`.env` 已由 Git 忽略。内网网关需要直连时，将网关和 Arise 域名加入 `NO_PROXY` 和 `no_proxy`。本机使用 OrbStack 时可设置 `DOCKER_CONTEXT=orbstack`。

```sh
# 默认使用 AKernel，只执行并保存 HTML
.venv/bin/harbor-terminus jobs/research-cases.toml --execute-only

# 切换到本地 Docker
.venv/bin/harbor-terminus jobs/research-cases.toml --backend local --execute-only

# 运行两个 Skill 变体，并在本地截图和评分
.venv/bin/harbor-terminus jobs/compare-skill.toml
```

也可以在 Job TOML 中设置 `backend = "local"` 或 `backend = "akernel"`，命令行参数优先。使用 `--variant` 可只运行一个变体，例如 `--variant with-skill`。带 Skill 的变体会把 Skill 正文加入首轮指令，并在沙箱中提供引用文件。两个 Job 的 AVA 变体通过 `instruction_file` 加载[本组 CLI 执行条件](configs/ava-cli.md)，该路径相对于 Job TOML。无技能变体使用案例原题面。题目、数据版本和来源见[案例索引](datasets/README.md)。

## 并发与排队

本地和 AKernel 默认都不向 Terminus 传入 `max_turns`，执行轮数由运行环境决定。需要单独限制轮数时，可在 `configs/terminus.toml` 顶层指定正整数 `max_turns`。该设置只影响新提交的任务，任务超时和并发设置独立生效。

```sh
.venv/bin/harbor-terminus jobs/research-cases.toml --execute-only --concurrency 4 --capacity 8
```

`--concurrency` 设置 AKernel 的同时执行数，默认 4。`--capacity` 设置每批入队和执行中的 Trial 总数上限，默认 8。CLI 以完整的并发轮次安排前面的批次，避免前一批还剩一条时下一批持续等待。仅最后一批可以留有未填满的并发位，因此容量与并发不是整数倍时，可能会产生更多 Job。若最近 5 次运行里每条 Trial 都有同模型的成功耗时记录，则按耗时从长到短安排，把耗时相近的 Trial 放在同批。否则沿用 Job 计划顺序。每批由 Arise 排队并调度，结果收齐后开始下一批。命令行参数优先于 Job TOML 的 `concurrency`、`capacity`，其次使用 `configs/terminus.toml` 的 `[akernel]` 默认值。本地 Docker 逐条执行。

这些限制作用于一次 runner 调用。AKernel 的实际并发还受 Arise 空间配额、资源池以及模型网关限制。

## AKernel 内存

远端默认读取每条任务在 `task.toml` 的 `[environment].memory_mb`，现有用例均为 3072 MiB。需要仅为 AKernel 提高内存时，可在同一文件的 `[metadata]` 设置 `akernel_memory_mb`。

如需为整个 Job 统一指定远端内存，可在 `configs/terminus.toml` 的 `[akernel]` 设置 `override_memory_mb`，它优先于任务设置。`status.json` 和单条用例的 `result.json` 会记录 `requested_memory_mb`。

## 远端状态与代码

AKernel 每批使用一个原生 Ant-Harbor Job。CLI 默认每 3 秒轮询 Trial、每 5 秒发送 Job 心跳，并负责取消和产物下载。间隔可在 `[akernel]` 调整。终端保留 Job 链接、Trial 排队与运行状态、下载进度。运行目录的 `status.json` 会更新等待数、Trial 状态、远端 Job ID 和下载状态。每批的 CLI 日志、原始输出和状态文件保存在 `akernel/batch-*/`，每条用例仍在原目录收集 HTML 和 `result.json`。

| 维护内容 | 入口 |
| --- | --- |
| 后端选择、运行目录、截图和评分调度 | `src/harbor_terminus/__main__.py` |
| 批次容量与运行状态快照 | `src/harbor_terminus/scheduler.py` |
| AKernel 任务打包、提交和 HTML 收集 | `src/harbor_terminus/runner/akernel.py` |
| 本地 Docker 执行 | `src/harbor_terminus/runner/__init__.py` |
| 轮询、心跳、取消与下载 | 独立安装的 Ant-Harbor CLI |

## 数据集和产物

- `datasets/dataset.toml` 列出 Task ID。题目目录就在 `datasets/` 下。可选 `jobs/research-cases.toml` 运行带 AVA Skill 的版本，或用 `jobs/compare-skill.toml` 比较两种版本。
- 每个 Task 提供 `instruction.md`、`task.toml` 和 Docker 环境。任务产物统一为 `/app/report.html`。可在任务根目录的 `judge-input.toml` 填写 `question` 和 `reference`。
- AVA 组在本地和 AKernel 都会把报告规范（`reports.md`）、方法索引（`analysis.md`）、复核说明（`validation.md`）及 `references/playbooks/` 下全部 Markdown 文件的正文和 SHA-256 放入首轮指令。策略按问题选用，具体方法按需读取。策略目录为空、技能入口引用的策略缺失，或必读文件为空、越出技能目录时停止准备任务。
- 收件时逐份核对 `agent/trajectory.json` 首个模型步骤前的用户消息。AKernel 还必须在 `agent/episode-0/debug.json` 中逐字匹配首轮模型请求，本地存在该日志时同样复核。任一份正文缺失、截断或仅在后续补读，均保留原始产物，记录执行错误并排除评分。`report-guide.json` 中的 `files`、`sha256` 和 `user_steps` 按相同顺序记录文件、摘要和命中步骤。核验只能证明内容送达。更改首轮文档范围会改变评测输入，应与历史批次分开统计。无技能和其他技能组不注入这些文档。
- 使用仓库内的 `skills/ava/scripts/report/preflight.mjs` 和本机 Node.js ≥22.13 对各组 HTML 做同样的静态检查。`--execute-only` 也会保存 `preflight.json`。`blocked` 表示存在明确错误，`needs-review` 仍需复核，`unavailable` 表示工具未能运行。
- `configs/capture.toml` 设置截图视口。截图器执行报告脚本并加载 HTTPS CDN 资源，等待图表渲染后截图。`rendering-review.json` 记录空图、资源加载失败、裁切或溢出等疑点。两份质量检查结果都只供复核，不传给评审模型，不据此过滤报告或改分。
- `runs/<run-id>/<variant>/<dataset-id>/<task-id>/` 保存 HTML、截图、评分 JSON 和单条用例状态。AKernel 日志集中在运行目录的批次下。运行根目录的 `report.json` 按数据集和变体汇总平均分与错误数。

## 评分

默认 `configs/judge.toml` 使用[评分规则 3.0](configs/report-judge-v3.md)。复现 [2.0](configs/report-judge-v2.md) 或 [1.0](configs/report-judge.md) 时，在 `jobs/` 下的任务配置中分别指定 `judge = "../configs/judge-v2.toml"` 或 `judge = "../configs/judge-v1.toml"`。未声明版本的旧配置和直接调用仍兼容 1.0。汇总按版本分开。旧等级等权换算仅用于比较权重的影响，正式评测须按对应版本重新定档。

| 评分版本 | 分析可靠性 | 分析专业性 | 洞察质量 | 叙事表达 | 可视化表达 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1.0 | 25 | 20 | 25 | 15 | 15 |
| 2.0 | 25 | 12 | 30 | 13 | 20 |
| 3.0 | 20 | 20 | 20 | 20 | 20 |

每项记录状态、0–4 等级、证据、定档理由和具体问题。3.0 区分事实与推断、分析方法、发现、叙事和图表。同一证据跨项使用时，须分别说明独立依据。评审员能复算报告值可支持计算准确性，报告自身做过的验证才计入验证设计。

3.0 沿用 2.0 的维度内相对权重。出题方在 `judge-input.toml` 的 `not_applicable` 中预先声明不适用项。每个维度的 20 分在其余适用项间按比例分配，单项计分为分配到的满分乘以等级除以 4。仅排除 R4.4 时，叙事按 4∶3∶4 分配 20 分，总适用权重为 100。整维不适用时按剩余维度等权折算至百分制，全部不适用则无分数。1.0 和 2.0 仍按全表适用权重归一化。

缺失项记零。出现无法验证项时，`score.json` 保存覆盖率及得分区间，正式分数为空。覆盖率和上下界均使用实际分配的权重。计分器在汇总后舍入，展示的五维分相加可能与总分略有差异。五项质量门槛沿用原有上限，综合得分取折算分与所有已触发上限的最小值。

[原文评分标准](https://yuque.antfin.com/ix/xiaohu/wapc0ekcv33lvbno#ZFUBy)
