# Harbor Terminus

Harbor 的 `terminus-2` 使用执行模型，在独立 Docker 沙箱内根据题面生成 `/app/report.html`。本地 runner 收集 HTML，以静态方式截图，再把 HTML、截图、原始问题和可信参考交给多模态评审模型。

## 本地运行

需要 Python 3.12、正在运行的 Docker、Google Chrome 和两个 OpenAI 兼容模型配置。执行模型和评审模型可以共用网关，评审模型需要支持图片输入与 JSON 输出。

```sh
uv venv --python 3.12
uv pip install -e .
```

| 用途 | 配置文件 | 环境变量 |
| --- | --- | --- |
| Terminus 执行 | `configs/terminus.toml` | `OPENAI_MODEL`、`OPENAI_BASE_URL`、`OPENAI_API_KEY` |
| 多模态评审 | `configs/judge.toml` | `JUDGE_MODEL`、`JUDGE_BASE_URL`、`JUDGE_API_KEY` |

首次配置时，将 `.env.example` 复制为本目录的 `.env`，填入现有网关的 API 根地址和密钥。评分默认复用同一个网关和密钥，模型可单独设置。

CLI 从当前目录读取 `.env`。文件内的值优先于同名的终端环境变量，未写入文件的变量仍可从终端继承。`.env` 已由 Git 忽略。

```sh
.venv/bin/harbor-terminus jobs/compare-skill.toml
```

示例要求模型生成一个正文只显示数字 1 的 HTML。默认分别运行带 AVA Skill 和不带 Skill 的版本。只跑一组时追加 `--variant with-skill` 或 `--variant without-skill`。

## 数据集和产物

- `jobs/compare-skill.toml` 选择数据集目录、模型配置和 Skill 变体。每个 `datasets/<dataset-id>/dataset.toml` 列出该数据集的 Task ID。
- 每个 Task 提供 `instruction.md`、`task.toml` 和 Docker 环境。任务产物统一为 `/app/report.html`。可在 `tests/judge-input.toml` 填写 `question` 和 `reference`。
- `configs/report-judge.md` 保存六维评审提示词。`configs/capture.toml` 设置截图视口。截图器禁用页面脚本并拦截外部请求。
- `runs/<run-id>/<variant>/<dataset-id>/<task-id>/` 保存 HTML、截图、评分 JSON、运行状态和 Harbor 日志。运行根目录的 `report.json` 按数据集和变体汇总平均分与错误数。

## 测试

```sh
PYTHONPATH=src .venv/bin/python -m unittest discover -s tests
```
