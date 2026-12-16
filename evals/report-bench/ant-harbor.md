# 用 Ant-Harbor 运行报告评测

蚂蚁内部用户可以在 AKernel 远程沙箱生成报告，无需本地 Docker。任务、[评分规则](rubric/v1.md)和结果格式与[社区版](README.md)一致。

## 1. 准备环境

- 安装 uv、Python 3.12、Node.js 22.13+、Chrome。按内部指引安装 `acli` 和 `ant-harbor`。
- 按[配置示例](../../.env.example)在仓库根目录的 `.env` 填写 `OPENAI_MODEL`、`OPENAI_BASE_URL` 和 `OPENAI_API_KEY`。使用获准远程调用的网关和凭据。可选填 `OPENAI_JUDGE_MODEL` 指定多模态评审模型，留空时沿用 `OPENAI_MODEL`。

首次使用或切换空间时，先运行 `ant-harbor setup`。选择 **acli 登录**，按提示完成浏览器授权。选择环境（生产用 `prod`），再依次选择有提交权限的租户和该租户下的空间。CLI 会将选择保存到 `~/.ant-harbor/.env`。

从仓库根目录开始，在同一终端依次执行。

```sh
cd evals/report-bench
uv venv --python 3.12 .venv
. .venv/bin/activate
uv pip install -r pyproject.toml
acli user
ant-harbor run --help
```

## 2. 提交任务

从[任务列表](tasks/README.md)选择编号。下面的命令会使用远程沙箱和模型额度。加 `--dry-run` 只在本机准备任务和配置。每次运行使用新目录。

```sh
umask 077
RUN="runs/remote-$(date +%Y%m%d-%H%M%S)"
node scripts/run.mjs "$RUN" --cases 01 --ant-harbor
```

脚本根据[远程模板](configs/ant-harbor.yaml)生成 `$RUN/job.yaml`，通过 `ant-harbor run --config` 提交并等待下载。用 `--cases all` 跑全部任务，加 `--baseline` 做无 Skill 对照。轮询中断时先确认原任务状态，避免重复提交。

## 3. 验收并评分

下载完成后，用 `--strict` 核对下载回执、文件哈希和模型请求。回收数量应与提交数量一致。默认沿用[社区版的多模态 API 盲评](README.md#3-评分并查看结果)。

```sh
python scripts/collect.py "$RUN" --strict
python scripts/capture.py "$RUN"
python scripts/judge.py "$RUN"
python scripts/summary.py "$RUN"
echo "$RUN/index.html"
```

打开 `index.html` 查看得分和依据。回收失败时检查 `$RUN/collection.json` 的 `errors`。请勿提交 `.env`、运行目录、工作台链接或原始日志。

<details>
<summary>登录、空间或代理报错</summary>

- **未登录或 401**　运行 `acli user` 确认身份，必要时重新运行 `ant-harbor setup` 完成登录。
- **缺少 spaceId 或 403**　重新运行 `ant-harbor setup`，核对环境、租户和空间。终端里已有的 `ARISE_HARBOR_*` 变量优先于保存的配置。
- **TLS 握手超时**　若内网允许直连，先用下面的命令排查代理。直连成功后，可用同样的前缀运行 `ant-harbor setup` 或第 2 步的提交命令。只影响本次命令。已有任务时先查状态，避免重复提交。

```sh
env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u http_proxy -u https_proxy -u all_proxy \
  NO_PROXY='*' no_proxy='*' acli user
```

</details>

### 可选的 Codex 盲评

如需在本地读取完整 CSV 复算，请安装并登录 Codex CLI。首次评分时用以下命令替换上面的 `judge.py` 命令。Codex 可将原始数据和截图发送给评审模型。Codex 使用自己的模型设置，不读取 `OPENAI_JUDGE_MODEL`。

```sh
codex login status
python scripts/judge.py "$RUN" --provider codex
```
