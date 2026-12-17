# AVA 可视化回归评测

[查看两版评测报告](https://ava.antv.vision/zh/evals/visualization/)

## 题集与计分

`cases.json` 中每个 ID 对应一个判断目标。39 道核心题覆盖 AVA 的 27 种输出类型及无需出图的情形。6 道扩展题补充空间聚集、排期冲突、估计不确定性、开高低收、重叠点密度和队列留存。分组成绩与总体成绩使用同一批结果。

优先在现有目标内增加数据复杂度。新目标需给出合成数据、自然问题、可接受的输出和可复核的事实。图形可以替换，例如密度任务可用频次热力图、气泡图或汇总表。能否保留重复次数和密集区位置需结合截图与配置复核。期望类型、评分说明与参考配置均不发送给模型。

基础功能要求通过类型、标注和定位检查，生成页面时还需在 Chromium 中成功挂载且无异常。配置失败、服务超时计入分母。内容复核单列，记录数值、单位、缺失值或结论风险。一次运行的通过率不能代表所有可视化场景的准确率。

`unsupported-types.json` 记录适合相应任务、但实测版 AVA 暂不原生支持的专业标答图型。报告用橙色标记这些图型，仍按 `expected.chartTypes` 中预先列出的可接受输出计分。该标记只用于报告，不参与模型调用与评分。新增图型后，对照图表目录更新标记和下一轮题集。

## 两版复跑

在仓库根目录使用 Node 20.12+。以下命令在临时目录构建两个 Git 提交的浏览器入口，复用当前已安装的依赖。比较依赖发生变化的版本时，分别按对应版本安装依赖。用 `OLD` 和 `LATEST` 固定版本，保留运行目录供离线复核。

```bash
set -e
OLD=$(git rev-parse a1e869c)
LATEST=$(git rev-parse HEAD)
WORK=$(mktemp -d)
echo "$WORK"
for REV in "$OLD" "$LATEST"; do
  mkdir "$WORK/$REV"
  git archive "$REV" src package.json tsconfig.json vite.config.mjs | tar -x -C "$WORK/$REV"
  ln -s "$PWD/node_modules" "$WORK/$REV/node_modules"
  (cd "$WORK/$REV" && npm run build:esm)
done

# 在环境中配置 OPENAI_API_KEY、OPENAI_BASE_URL 和 OPENAI_MODEL。
# 使用支持 Chat Completions 并在响应中返回相同模型标识的服务。此步消耗模型额度。
AVA_EVAL_CONCURRENCY=5 node evals/visualization/compare.mjs "$WORK/run" \
  "$WORK/$OLD/esm/index.browser.mjs" "$WORK/$LATEST/esm/index.browser.mjs"
```

默认并发为 4。两版交错运行，单次尝试限时 180 秒，超时、限流或服务端异常最多重试一次。每题的 `result.json` 保存输出与每次尝试的耗时和返回用量，`chart.html` 保存生成页面。入口参数后可追加题目 ID 做小范围验证，子集单独归档。正式对照使用完整题集，不把不同批次的最佳答案拼在一起。

## 浏览器验证与离线重算

使用安装了 Playwright 和 Chromium 的 Python 环境。可复用 `evals/report-bench` 的虚拟环境。下载两版渲染器，脚本校验 SHA-256 后在浏览器中拦截网络请求，只加载本地副本。比较其他渲染器时同步更新 `render.py` 中的版本和摘要。

```bash
mkdir "$WORK/bundles"
for VERSION in 1.4.1 1.6.0; do
  curl -fsSL "https://cdn.jsdmirror.com/npm/@antv/gpt-vis@${VERSION}/dist/umd/index.min.js" \
    -o "$WORK/bundles/$VERSION.js"
done
python -m playwright install chromium
python evals/visualization/render.py "$WORK/run" "$WORK/bundles"
node evals/visualization/report.mjs "$WORK/run" "$WORK/report" "$OLD" "$LATEST"
```

`render.py --watch` 也可在模型运行期间启动。每题的 `render.json` 记录可见文字、渲染器版本和异常。已渲染的条目会跳过。可在运行目录添加 `reviews.json`，按题目 ID 记录复核文字，例如 `{"example-id": {"note": "横轴分箱顺序需要核对", "attention": true}}`。标为 `attention` 的题目可在报告中筛选为「重点复核」，不改变基础功能得分。只修改评分逻辑或复核文字时，直接重跑 `report.mjs`，指定新的空输出路径。报告生成会核对题集指纹、版本配对和模型标识，并拒绝缺失的结果或渲染记录。

## 发布到站点

在仓库外生成并核对截图。确认图片可公开访问后，使用画眉 CLI 将截图上传到指定素材库。保留上传回执以供后续离线重算，勿提交回执、截图或原始运行目录。

```bash
huamei asset upload "$WORK/report/"*.png --space-id "$SPACE_ID" --json > "$WORK/upload.json"
node evals/visualization/report.mjs "$WORK/run" "$WORK/published" "$OLD" "$LATEST" "$WORK/upload.json"
cp "$WORK/published/snapshot.json" site/public/evals/visualization/snapshot.json
```

发布模式按文件名匹配本轮回执中的 `asset.assetUrl`，缺图时停止。通过 `huamei asset get-detail <assetId> --json` 回查素材并验证 CDN 地址。站点只提交包含 CDN 链接的 `snapshot.json`。在 `site/` 运行 `npm run build`，查看 `/zh/evals/visualization/`。按场景、检查失败原因或退步情况筛选后，可复制用例 ID 追加到下轮命令末尾。页面还能导出筛选后的 CSV 及下载整批 JSON。

## 单版检查

```bash
npm run build
# 固定参考配置 → 当前 ava.viz() → HTML，不用模型
node evals/visualization/run.mjs --reference /tmp/ava-vis-reference
# 用户问题 + 数据 → 当前 ava.visualize() → 配置与 HTML
# 使用自己的 OPENAI_API_KEY、OPENAI_MODEL 和可选 OPENAI_BASE_URL。
node evals/visualization/run.mjs --live /tmp/ava-vis-live latency-onset missing-matrix
# 省略用例 ID 可跑完整题集。切换 AVA_VIS_ENTRY 可与旧版 SDK 做同输入对照。
```

每次使用新输出目录。`summary.json` 记录评测起止时间（UTC）、模式、模型、通过数、失败题目和结论。`results.json` 保留逐题问题、期望、实际类型、标注、配置和耗时。自动检查只验证图表类型、标注的有无和指定锚点。还需在浏览器中打开生成的 HTML，按 `expression` 复核数据映射、单位、事实和标注。参考配置和真实模型结果分别统计。

## 如何判断标注是否命中

日期、类别、行列和坐标等结构化选择器逐字段精确比较。摘要高亮分两步检查。

1. 核对定位。GPT-Vis 要求每个高亮片段在可见正文中原样出现且只出现一次。命令行使用配置中的正文预检。涉及 Markdown 或 T8 内联格式时，可将渲染后的可见文本作为第三个参数传给 `evaluateVisualization(result, expected, visibleText)` 复核。
2. 核对内容。高亮可以包含额外的说明。目标需在同一高亮中构成完整的分句，保留指标、数值、单位和变化方向。自动检查只判断目标是否命中，额外说明的事实准确性仍需复核。

`results.json` 中的 `selectorMatch` 记录判断依据。

| 标记 | 含义 |
| --- | --- |
| `exact` | 逐字命中，或结构化选择器的指定字段全部相同 |
| `normalized` | 忽略排版空格、全半角差异后相同 |
| `clause` | 较长的高亮中包含完整目标分句 |
| `equivalent` | 数值变化的等价写法，如“从 8% 降至 6%”与“8% → 6%” |
| `missing-text` / `ambiguous-text` | 高亮无法在正文中唯一定位 |
| `unmatched` / `not-required` | 未命中目标 / 本题无需检查选择器 |

比较历史版本时，使用相同的评测规则重新计算各版成绩，保留原始记录。

## 典型问题

| 用例 | 问题 | 期望表达 |
| --- | --- | --- |
| `latency-onset` | 哪一天开始偏离平时的水平？是持续的还是第二天就恢复了？ | 折线，标 12-04 持续升高的起点，而非简单标最高点。 |
| `missing-matrix` | 哪种城市和渠道的组合要先排查？也别把没上报的组合算成正常。 | 热力图，突出上海/Web；未上报保留为空，和真实零区分。 |
| `changing-bounds` | 每天限值都在变，哪些日子超出了当日允许范围？ | 使用逐日区间，标出周二；周四无界限，不能判定。 |
| `cumulative-share` | 最少处理哪几项，才能覆盖至少八成的工单？ | 帕累托标注。降序前四项为 79.7%，需要五项才能达到 87.9%。 |
| `lookup-only` | 订单 A45 金额是多少？ | 返回 `null`，不画图。 |
