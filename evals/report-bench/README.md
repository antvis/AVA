# AVA Report Benchmark

评测模型根据问题和 CSV 数据生成的中文 HTML 分析报告。Harbor 在本地 Docker 中运行生成任务。多模态模型对匿名报告进行盲评，评分脚本按 [Rubric 1.0](rubric/v1.md) 计算得分。

以下步骤使用社区版 Harbor。蚂蚁内部用户可按 [Ant-Harbor 远程运行指南](ant-harbor.md) 使用沙箱。

## 1. 准备环境

- 安装 uv、Python 3.12、Node.js 22.13+ 和 Chrome，启动支持 Compose 的 Docker。
- 在仓库根目录的 `.env` 中填写 `OPENAI_MODEL`、`OPENAI_BASE_URL` 和 `OPENAI_API_KEY`，见[配置示例](../../.env.example)。使用兼容 OpenAI 的接口，模型名无需加 `openai/`。
- 可选填 `OPENAI_JUDGE_MODEL` 指定同一网关的评审模型，留空时沿用 `OPENAI_MODEL`。评审模型须支持 Chat Completions 图文输入和 JSON 文本输出。

从仓库根目录开始，在同一终端执行。

```sh
cd evals/report-bench
uv venv --python 3.12 .venv
. .venv/bin/activate
uv pip install -r pyproject.toml
```

## 2. 生成报告

从[任务列表](tasks/README.md)选择编号。下例只运行一项任务。生成和盲评会消耗模型额度。

```sh
umask 077
RUN="runs/local-$(date +%Y%m%d-%H%M%S)"
node scripts/run.mjs "$RUN" --cases 01
```

每次运行使用新目录。可按需要调整命令。

| 目标 | 参数 |
| --- | --- |
| 仅预检环境和任务 | 加 `--dry-run`，不调用生成模型 |
| 指定多项任务或全部任务 | `--cases 01 03` 或 `--cases all` |
| 对比 AVA Skill 的影响 | 固定模型和任务，另跑一轮并加 `--baseline`。该组移除 [Skill](../../skills/ava/SKILL.md) 和参考指南，两组均保留 AVA CLI |

## 3. 评分并查看结果

等 Harbor 完成后执行。盲评会向模型发送评分规则、逐题核查参考、字段说明、匿名报告和全部截图。盲评请求不包含完整 CSV，证据不足的项目按规则标为待核验。

```sh
python scripts/collect.py "$RUN"
python scripts/capture.py "$RUN"
python scripts/judge.py "$RUN"
python scripts/summary.py "$RUN"
echo "$RUN/index.html"
```

比较多个生成模型时，固定 `OPENAI_JUDGE_MODEL`。单次指定的 `judge.py --model` 优先级最高。脚本会复用已有的 `review.json`，新评审的配置记录在 `judge.json`。

打开 `index.html` 查看报告长图、评分理由和得分。分析可靠性、分析专业性、洞察质量、叙事表达和可视化表达各占 20 分。均分仅计入已评分报告，比较时请同时核对已评分数量和任务范围。明细见 `scores.csv` 和 `summary.json`。

<details>
<summary>排错与离线重算</summary>

- **回收失败**　查看 `$RUN/collection.json` 的 `errors`。报告缺失、任务重复或首轮指南不完整都会导致失败。
- **没有 Chrome**　运行 `playwright install chromium`，截图时使用 `python scripts/capture.py "$RUN" --browser chromium`。
- **检查报告**　在 `$RUN/reports/<题名>/` 查看 `preflight.json` 和 `rendering-review.json`。两项检查只辅助复核。请勿公开运行日志或身份映射 `map.json`。
- **已有评审**　用 `python scripts/judge.py "$RUN" --offline` 读取 `review.json` 重算，再运行 `python scripts/summary.py "$RUN"`。两步都不调用模型。

</details>
