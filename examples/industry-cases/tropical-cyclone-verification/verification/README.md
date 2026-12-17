# 复现指南｜脚本与执行证据

从案例根目录运行以下命令，建议在独立工作副本中执行

## 环境

| 依赖 | 要求 |
|---|---|
| Node.js | ≥ 22.13 |
| npm | 使用 `package-lock.json` 执行 `npm ci` |
| AVA | `@antv/ava` 4.0.5 |
| Python | Python 3.8+，核心验证仅需标准库 |
| Matplotlib | 可选，参考 SVG 的生成版本为 3.10.8 |

固定 SQL 路径无需模型密钥

## 操作顺序

```bash
# 在支持 sha256sum 的环境中检查分发文件
sha256sum -c verification/manifest.sha256

# 独立复算，重建 SQLite 并执行全部 SQL
python3 verification/verify.py

# 安装锁定依赖，运行 AVA
npm ci
npm run analyze
```

Windows 可用 `py -3` 或 `python` 替代 `python3`，建议工作路径不含空格

`build_db.py` 仅重建 SQLite，`verify.py` 已包含此步骤；重建可能改变数据库字节，先检查分发哈希

可选图表复现：`python3 -m pip install matplotlib==3.10.8` 后运行 `python3 verification/render_reference_charts.py`，输出至 `charts/`，SVG 生成时间等元数据可能不同

## AVA 执行流程

`run-ava.mjs` 按 `source → schema → semantic → query × 7 → dispose` 执行，校验响应行数、字段及参考值，失败时退出码非 0

| 配置 | 含义 |
|---|---|
| `AVA_BIN` | 可选，指定 AVA CLI 路径，默认使用本地 node_modules 中的 CLI |
| `AVA_OUTPUT_DIR` | 可选，指定执行结果目录，默认 `run-output/` |

使用 `AVA_BIN` 时另行确认 CLI 版本

| 文件 | 用途 |
|---|---|
| `run-output/session.json` | 数据集会话 |
| `run-output/schema.json` | 实际数据结构与查询语言 |
| `run-output/semantic.json` | 会话语义配置响应 |
| `run-output/01-*.json` 至 `07-*.json` | 实际查询响应 |
| `run-output/dispose.json` | 会话释放响应 |
| `run-output/ava-run-receipt.json` | 开始与结束时间、命令退出码、查询断言及状态 |
| `run-output/*.stderr.txt` | 存在标准错误输出时生成 |

## 参考答案及执行历史

- `reference-results/expected-results.json`：7 条查询、44 行参考结果，普通运行只比较，不重写
- `reference-results/position-error-recheck.csv`：98 条坐标距离独立复算记录
- `reference-results/local-verification-receipt.json`：早期 Python / SQLite 验证通过，AVA 安装因 npm DNS 受阻的历史回执
- `reference-results/ava-windows-verification/`：2026-12-01 09:50:56–09:51:01 UTC 的 AVA 4.0.5 Windows 运行回执、Schema、Semantic 及 7 份响应，11 次 CLI 调用退出码为 0，7 条查询断言通过

历史回执分别记录不同运行阶段，公开前审查本地绝对路径等运行元数据

Windows 实跑修正 CLI 启动、响应 `data`、语义 `refSql` 与 SQLite 句柄释放

参考值比较采用 1e-6 绝对容差，独立 Haversine 复算采用 0.05 km 容差，98 条记录最大残差约 0.04986 km

官方参考：[AVA CLI](https://ava.antv.vision/zh/documentation/reference/cli/) · [SQLite 数据源](https://ava.antv.vision/zh/documentation/data/databases/) · [Semantic Context](https://ava.antv.vision/zh/documentation/data/semantic/)
