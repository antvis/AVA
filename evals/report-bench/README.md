# AVA Report Benchmark

用六个数据案例评测中文 HTML 报告。Harbor 在本地 Docker 中生成报告，Codex CLI 按 [Rubric 1.0](rubric/v1.md) 独立盲评。

## 1. 准备环境

- 安装 uv、Python 3.12、Node.js 22.13+、Chrome，启动支持 Compose 的 Docker。
- 在终端导出 `OPENAI_API_KEY`。使用自定义网关时再设置 `OPENAI_BASE_URL`，见 [.env.example](.env.example)。
- 登录 Codex CLI。盲评会将 CSV、核查参考、匿名报告和截图发送给评审模型。

从仓库根目录开始，在同一终端依次执行。

```sh
cd evals/report-bench
uv venv --python 3.12 .venv
. .venv/bin/activate
uv pip install -r pyproject.toml
codex login status
```

## 2. 生成一份报告

生成和盲评会消耗模型额度，先试跑 01 全球人口。将 `MODEL` 换成可用的模型，保留提供商前缀。预检应显示 1 个 Trial。

```sh
umask 077
RUN="runs/local-$(date +%Y%m%d-%H%M%S)"
MODEL=openai/gpt-4.1
python scripts/prepare.py "$RUN" --cases 01 --model "$MODEL"
harbor run --config "$RUN/job.yaml" --dry-run
harbor run --config "$RUN/job.yaml"
```

## 3. 评分并查看结果

等 Harbor 完成后执行。第一步应显示 `Collected 1/1`。

```sh
python scripts/collect.py "$RUN"
python scripts/capture.py "$RUN"
python scripts/judge.py "$RUN"
python scripts/summary.py "$RUN"
echo "$RUN/index.html"
```

**打开终端打印的 `index.html`**，查看五维得分、评分理由和报告长图。批量分析用同目录的 `scores.csv` 或 `summary.json`。只有正式得分计入均分。

## 换案例或做对照

每轮从第 2 步开始，使用新的 `RUN`。在 `prepare.py` 命令中用 `--cases 01 03` 选多题，或用 `--cases all` 跑全部六题。加 `--baseline` 可去掉 [AVA Skill](../../skills/ava/SKILL.md) 和参考指南，两组都保留 AVA CLI。

| 编号 | 案例与数据来源 | 核查参考 |
| --- | --- | --- |
| 01 | [全球人口增长](tasks/01-global-population/sources.md) | [人口与增速](references/01.toml) |
| 02 | [美股历史表现](tasks/02-us-stock-performance/sources.md) | [个股与指数](references/02.toml) |
| 03 | [加拿大零售价格](tasks/03-canada-retail-prices/sources.md) | [商品与地区](references/03.toml) |
| 04 | [电商浏览行为](tasks/04-online-shopping-clickstream/sources.md) | [会话与点击](references/04.toml) |
| 05 | [新加坡组屋转售](tasks/05-singapore-hdb-resale/sources.md) | [价格与成交结构](references/05.toml) |
| 06 | [北京空气质量](tasks/06-beijing-air-quality/sources.md) | [监测站与污染物](references/06.toml) |

固定数据随仓库提供，准备任务时自动解压并校验。分发数据时请保留各题 `sources.md` 中的署名、许可和改动说明。

<details>
<summary>排错与离线重算</summary>

- **回收失败**　查看 `$RUN/collection.json` 的 `errors`。报告缺失、任务重复或首轮指南不完整都会导致失败。
- **没有 Chrome**　运行 `playwright install chromium`，截图时使用 `python scripts/capture.py "$RUN" --browser chromium`。
- **检查报告**　在 `$RUN/reports/<题名>/` 查看 `preflight.json` 和 `rendering-review.json`。两项检查只辅助复核。请勿公开运行日志或身份映射 `map.json`。
- **已有评审**　用 `python scripts/judge.py "$RUN" --offline` 读取 `review.json` 重算，再运行 `python scripts/summary.py "$RUN"`。两步都不调用模型。

</details>
