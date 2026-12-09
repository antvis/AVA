# Harbor Terminus

Harbor 的 `terminus-2` 使用执行模型，在可联网的独立 Docker 沙箱内根据题面生成 `/app/report.html`。本地 runner 收集 HTML，在浏览器渲染后截图，再把 HTML、截图、原始问题和可信参考交给多模态评审模型。

## 本地运行

需要 Python 3.12、正在运行的 Docker、Google Chrome 和 OpenAI 兼容网关。评审模型需要支持图片输入与 JSON 输出。从 AVA 仓库根目录执行以下命令。

```sh
cd harbor-terminus
uv venv --python 3.12
uv pip install -e .
```

### 配置模型

| 用途 | 配置文件 | 环境变量 |
| --- | --- | --- |
| Terminus 执行 | `configs/terminus.toml` | `OPENAI_MODEL`、`OPENAI_BASE_URL`、`OPENAI_API_KEY` |
| 多模态评审 | `configs/judge.toml` | `JUDGE_MODEL`、`JUDGE_BASE_URL`、`JUDGE_API_KEY` |

首次配置时，在 `harbor-terminus/` 下复制模板。

```sh
test -e .env || (umask 077 && cp .env.example .env)
```

在 `.env` 中填入现有网关的 API 根地址和密钥。执行和评审可以共用同一网关与密钥，各自选择模型。

```dotenv
OPENAI_BASE_URL=https://example.invalid/v1
OPENAI_API_KEY=your-api-key
OPENAI_MODEL=Kimi-K2.5

JUDGE_BASE_URL=${OPENAI_BASE_URL}
JUDGE_API_KEY=${OPENAI_API_KEY}
JUDGE_MODEL=Kimi-K2.5
```

CLI 从当前目录读取 `.env`。文件内的值优先于同名的终端环境变量，未写入文件的变量仍可从终端继承。`.env` 已由 Git 忽略。

内网网关需要直连时，把网关主机名加入 `.env` 的 `NO_PROXY`，并同步设置 `no_proxy=${NO_PROXY}`。本机使用 OrbStack 时，可在同一个文件里设置 `DOCKER_CONTEXT=orbstack`。

### 运行两个 Skill 变体

在 `harbor-terminus/` 下运行评测。

```sh
.venv/bin/harbor-terminus jobs/compare-skill.toml
```

该 Job 对同一批十个研究案例分别运行两种配置。案例题面、固定数据版本和来源列在[案例索引](datasets/README.md)。

默认分别运行带 AVA Skill 和不带 Skill 的版本。带 Skill 的版本把配置的 `SKILL.md` 正文加入首轮模型指令，并在容器里提供相关引用文件。只跑一组时追加 `--variant with-skill` 或 `--variant without-skill`。CLI 会打印本次运行目录，目录内的 `report.json` 汇总两组的评分与错误数。

## 数据集和产物

- `datasets/dataset.toml` 列出十个 Task ID。题目目录就在 `datasets/` 下。可选 `jobs/research-cases.toml` 运行带 AVA Skill 的版本，或用 `jobs/compare-skill.toml` 比较两种版本。
- 每个 Task 提供 `instruction.md`、`task.toml` 和 Docker 环境。任务产物统一为 `/app/report.html`。可在任务根目录的 `judge-input.toml` 填写 `question` 和 `reference`。
- `configs/report-judge.md` 保存 22 个细项的四维评审提示词。`configs/capture.toml` 设置截图视口。截图器执行报告脚本并加载 HTTPS CDN 资源，等待图表渲染后截图。
- `runs/<run-id>/<variant>/<dataset-id>/<task-id>/` 保存 HTML、截图、评分 JSON、运行状态和 Harbor 日志。运行根目录的 `report.json` 按数据集和变体汇总平均分与错误数。

## 评分

评审模型为每个细项给出 0–4 分和依据。数据计算的每个细项独立按错误定档，无错 4 分、仅轻微错误 3 分、一条中等错误 2 分、至少两条中等错误 1 分、出现严重错误 0 分。

维度分为适用细项的均分 × 2.5。题目未要求且报告未做推算或外推时，C5 记为不适用。总分为数据挖掘 × 30% + 数据计算 × 25% + 叙事 × 25% + 可视化 × 20%，满分 10。程序用未舍入的维度分加权，输出保留最多两位小数。`score.json` 保存总分、各维度分和细项证据。

[原文评分标准](https://yuque.antfin.com/ix/xiaohu/wapc0ekcv33lvbno#ZFUBy) · [原文逐项评分与核查表](https://yuque.antfin.com/go/doc/585266363)
