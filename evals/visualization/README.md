# AVA 可视化回归评测

[查看两版评测报告](https://ava.antv.vision/zh/evals/visualization/)

## 题集与计分

`cases.json` 中每个 ID 对应一个判断目标。39 道核心题覆盖 AVA 的 27 种输出类型及无需出图的情形。6 道扩展题补充空间聚集、排期冲突、估计不确定性、开高低收、重叠点密度和队列留存。分组成绩与总体成绩使用同一批结果。

优先在现有目标内增加数据复杂度。新目标需给出合成数据、自然问题、可接受的输出和可复核的事实。图形可以替换，例如密度任务可用频次热力图、气泡图或汇总表。能否保留重复次数和密集区位置需结合截图与配置复核。期望类型、评分说明与参考配置均不发送给模型。

基础功能要求通过类型、标注、定位和数据保真检查，生成页面时还需在 Chromium 中成功挂载且无异常。配置失败、服务超时计入分母。内容复核单列，记录数值、单位、缺失值或结论风险。一次运行的通过率不能代表所有可视化场景的准确率。

`unsupported-types.json` 记录适合相应任务、但实测版 AVA 暂不原生支持的专业标答图型。报告用橙色标记这些图型，仍按 `expected.chartTypes` 中预先列出的可接受输出计分。该标记只用于报告，不参与模型调用与评分。新增图型后，对照图表目录更新标记和下一轮题集。

## 两版复跑

在仓库根目录使用 Node 22.13+。以下命令在临时目录构建两个 Git 提交的浏览器入口，复用当前已安装的依赖。比较依赖发生变化的版本时，分别按对应版本安装依赖。用 `OLD` 和 `LATEST` 固定版本，保留运行目录供离线复核。

```bash
set -e
OLD=$(git rev-parse dfd681c)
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
node evals/visualization/report.mjs "$WORK/run" site/content/docs/zh/visualization/overview.mdx \
  "$OLD" "$LATEST" "$WORK/upload.json"
```

发布命令按文件名匹配画眉回执中的 `asset.assetUrl`，缺图时停止。通过 `huamei asset get-detail <assetId> --json` 回查素材并验证 CDN 地址。脚本仅更新中文可视化指南末尾的 `visualizationReport`，保留文档正文。独立报告页直接读取这份数据。

在 `site/` 运行 `npm run build`，查看 `/zh/evals/visualization/`。按场景、检查失败原因或退步情况筛选后，可复制用例 ID 追加到下轮命令末尾。页面支持导出筛选后的 CSV 和整批 JSON。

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

每次使用新输出目录。`summary.json` 记录评测起止时间（UTC）、模式、模型、通过数、失败题目和结论。`results.json` 保留逐题问题、期望、实际类型、标注、配置和耗时。自动检查图表类型、标注的有无、指定锚点及题目要求的命中集合、数值和阈值。还需在浏览器中打开生成的 HTML，按 `expression` 复核数据映射、单位、事实和标注。参考配置和真实模型结果分别统计。

## 如何判断标注是否命中

要求定位单个观测时，逐条标注核对。显式选择器必须自己写全期望字段，并且只选中一条符合条件的记录。统计标注按实际数据重算，topN 和 bottomN 忽略缺报，只有结果唯一且与期望一致才能通过单点定位。

有明确目标的 9 题在 `expected.targets` 中列出必需的观测及其数值。合并标注命中时，同一行只计一次，原表中的重复行仍分别计算。默认拒绝额外命中。第 1、3 题用 `allowExtraTargets` 允许独立的后续点或其他优先项。第 6 题同时检查象限分界和选中的气泡。第 30 题还要匹配 `expected.threshold`，即使 0.81 和 0.8 选中相同的五项也不能互换。所有判据仅用于评测，调用 SDK 时只传问题和数据。

摘要高亮分两步检查。

1. 核对定位。GPT-Vis 要求每个高亮片段在可见正文中原样出现且只出现一次。命令行使用配置中的正文预检。涉及 Markdown 或 T8 内联格式时，可将渲染后的可见文本作为第三个参数传给 `evaluateVisualization(result, expected, visibleText)` 复核。
2. 核对内容。高亮可以包含额外的说明。目标需在同一高亮中构成完整的分句，保留指标、数值、单位和变化方向。自动检查只判断目标是否命中，额外说明的事实准确性仍需复核。

`results.json` 中的 `selectorMatch` 记录判断依据。

| 标记 | 含义 |
| --- | --- |
| `exact` | 文本、显式定位、统计目标或分界值符合期望 |
| `multiple` | 一条标注无法唯一定位，或合并后多选了题目不允许的观测 |
| `empty` | 要求定位但缺少相应标注或没有命中记录 |
| `unverified` | 图表不支持该标注，或无法核实选择范围。整题未通过，`unverified` 列出从 0 开始的下标和类型 |
| `normalized` | 忽略排版空格、全半角差异后相同 |
| `clause` | 较长的高亮中包含完整目标分句 |
| `equivalent` | 数值变化的等价写法，如“从 8% 降至 6%”与“8% → 6%” |
| `missing-text` / `ambiguous-text` | 高亮无法在正文中唯一定位 |
| `unmatched` / `not-required` | 未命中目标 / 本题无需检查选择器 |

默认读取归档中保存的期望。对历史运行使用当前题集判据时加 `report.mjs --rescore`，逐题核对问题和原始输入相同后再重算。原始记录不变，报告保存输入和期望的独立指纹。

## 典型问题

| 用例 | 问题 | 期望表达 |
| --- | --- | --- |
| `latency-onset` | 哪一天开始偏离平时的水平？是持续的还是第二天就恢复了？ | 折线，标 12-04 持续升高的起点，而非简单标最高点。 |
| `missing-matrix` | 哪种城市和渠道的组合要先排查？也别把没上报的组合算成正常。 | 热力图，突出上海/Web；未上报保留为空，和真实零区分。 |
| `changing-bounds` | 每天限值都在变，哪些日子超出了当日允许范围？ | 使用逐日区间，标出周二；周四无界限，不能判定。 |
| `cumulative-share` | 最少处理哪几项，才能覆盖至少八成的工单？ | 帕累托标注。降序前四项为 79.7%，需要五项才能达到 87.9%。 |
| `lookup-only` | 订单 A45 金额是多少？ | 返回 `null`，不画图。 |

## 本地绑定对照

两版使用同一份 `cases.json`。将 `OLD_ENTRY`、`NEW_ENTRY` 分别设为改动前后构建的 `esm/index.browser.mjs`，沿用上面的临时目录 `WORK`。Node 22.13+ 可运行以下命令。

```bash
node evals/visualization/compare.mjs --offline "$WORK/replay" "$OLD_ENTRY" "$NEW_ENTRY"
node evals/visualization/compare.mjs --offline --benchmark "$WORK/size" "$OLD_ENTRY" "$NEW_ENTRY"
```

`--offline` 在 Chat Completions 请求出口返回固定响应，不需要凭据。基线使用仓库中文可视化指南中 `visualizationReport` 的 `latest` 配置（归档版本 bd5263f，GPT-Vis 1.6.0），逐题核对输入和问题。新版使用 `benchmark.mjs` 中手写的声明。两版都经过各自的 `visualize()`，因此可检查绑定、校验和 HTML 序列化。固定响应仅用于回放，不能衡量模型选图或生成声明的能力。单独使用 `--benchmark` 或不加选项会调用真实服务，需配置上文的模型环境变量。

### G2 语法与本地绑定

`ava.visualize({ query, data })` 的两次模型调用使用同一份问题和结构摘要。摘要区分缺键、显式 null、数组和对象。对问题中已出现的词，可提示哪个字段包含这个精确词，帮助模型区分“出差”和“出差费”。不发送原始行或任意样本。

以下是模型给 AVA 的声明。行由调用方提供。AVA 先执行 `data.transform`，再按 `encode` 绑定通道，处理图形布局，最后在变换后的记录上解析标注。示例中每周产生三个观测点。

```json
{
  "type": "area",
  "data": {
    "transform": [
      { "type": "fold", "fields": ["app", "web", "phone"], "key": "channel", "value": "requests" }
    ]
  },
  "encode": { "x": "week", "y": "requests", "color": "channel" },
  "transform": [{ "type": "stackY" }]
}
```

对照 [G2 5.0.0 发布包](https://registry.npmjs.org/@antv/g2/-/g2-5.0.0.tgz) 中的 `src/spec/encode.ts`、`src/data` 和 `src/transform`，采用字段映射、[fold](https://g2.antv.antgroup.com/en/manual/core/data/fold/)、排序、切片和常用布局的可序列化子集。AVA 按 GPT-Vis 1.6.0 的图表能力执行。模型不能提供 `data.value`、观测数组、常数度量、可执行表达式或回调。直接给独立的 `gptVis.render()` 传入这些声明需要上游支持。应将 AVA 返回的原生 `config` 交给它，或用 `ava.viz(spec)` 回放。

字段可用字符串或 `{"type":"field","value":"sales"}`。字符串 `"cost.value"` 始终是字面列名。AVA 另允许 `["cost","value"]` 读取对象路径，数组先用 `flatten`。保留旧的原生角色写法。同一角色只允许指定一次，分组通道可用 `series` 代替 `color`。标注选择器始终使用映射后的角色。

| 图表 | 通道与原生角色 |
| --- | --- |
| line、area | x → time，y → value，color → group |
| bar、column、boxplot、violin、funnel | x → category，y → value，color → group |
| radar | x → name，y → value，color → group |
| scatter | x、y、size，color → group |
| pie | color → category，y → value |
| histogram | x → value，保留原始样本 |
| heatmap | x → column，y → row，color → value，label 可选 |
| waterfall | x → category，y → value，isTotal 和 isIntermediateTotal 标识合计 |
| dual-axes | x → category，各 series 的 encode.y → value，按同一组分类对齐 |
| liquid、word-cloud | liquid 的 y → percent，word-cloud 用 text 和 size → value |
| venn、sankey | venn 用 sets、value 和可选 label，sankey 用 source、target、value |
| network-graph、flow-diagram | 直接使用已有 nodes、edges，或按边表的 source、target、可选 name 建图，仅从明确的端点生成节点 |
| mindmap、organization-chart、fishbone-diagram、indented-tree、treemap | 支持原生层级，或递归映射 name、children 与 description。treemap 需要 value 权重 |
| table | 保留全部列，可显式投影 encode.columns |
| summary | 用 text 引用单条现成简报，或用 title 和 fields 从多条记录列出原值，不推断结论 |

| 操作 | 参数与顺序规则 |
| --- | --- |
| fold | 按记录和 fields 顺序展开，key、value 指定新列名，默认同名。兼容 as 二元组 |
| sortBy、slice | fields 如 `[["amount", false], "id"]` 先降序再升序。slice 按 start、end 截取，右端不含 |
| flatten | 按 field 数组原序逐项写入 as，移除原数组列，保留其他列 |
| aggregate | 按 groupBy 首次出现顺序输出分组键及 as。count 计行，sum、mean、min、max 要求有限数值列 field |
| filter | 使用 field、op、value。支持 eq、ne、gt、gte、lt、lte，不做类型转换 |
| derive | ratio、difference 用 fields 的两列计算比率或差值，eq 比较 field 与 value，结果写入 as，拒绝除零 |
| sort、limit | 兼容旧写法，按 field 和 order 稳定排序，保留前 count 行 |
| stackY、dodgeX | 顶层 transform 中每次只选一种布局。面积、柱形与条形可堆叠，柱形与条形可并列。须映射分组，不能再指定原生 stack 或 group |

`flatten`、`aggregate`、`derive` 和比较式 `filter` 是 AVA 的受限 JSON 操作。兼容原声明的顶层行变换，不能与 `data.transform` 混写，所有行变换都须排在布局前。每次展开前限制到 100,000 行、1,000,000 个顶层字段、估算 16 MiB JSON。先检查整步规模与保留列重名，越界时拒绝整步，后置截取不会绕过限制。

### 标注与稀疏表格

- 绑定后复核点、事件、文字锚点、系列、非负贡献、摘要可见片段等约束。缺失或多义的单锚点报出 `annotations[i]` 路径。热力图的缺报格可定位但不着色。象限分界要求各行一致。折线图动态区间用 `encode.lower/upper`，空界限保留观测并跳过区间判定。
- `pareto` 只接受一条标注、单系列、唯一类别、降序份额，合计须在 1 的 `1e-12` 误差内。第 30 题必须保留全部 8 类。前 5 类虽已覆盖 87.9%，只传这 5 类会在绑定时失败。评分器独立校验完整分布后才取前缀。
- GPT-Vis 按首行建表头。AVA 在 HTML 解析后的显示副本上补全最终行集的列并集，缺键保持 undefined，原始数据和返回配置保留缺键、null、零的区别。表格 highlight 按 data.row 和 data.column 匹配，统计标注用 data.field。第 26 题接受显式高亮或 topN，均须恰好命中 A45 且保留三条完整记录。
- `evaluateCase` 用合成原始输入复算关键数据和阈值，`checks.fidelity` 检查数据映射，渲染后的表格还检查 `checks.tableVisible`。无命中算法的标注记为 `unverified`。类型支持、页面挂载、可见变化、题目命中分别验证。

### 27 类图表与 181 个标注组合

`visualization-annotations.test.ts` 读取安装包内的 `getAnnotationSupport()`，逐图对照注册表。27 类图表、35 种标注共 181 个注册组合，另 764 个未注册组合验证拒绝路径。更新 GPT-Vis 时同步检查注册表、声明、原生渲染和评分规则。

```bash
npm run build
node --experimental-strip-types evals/visualization/matrix.mjs "$WORK/matrix"
python evals/visualization/render.py "$WORK/matrix" "$WORK/bundles"
node --experimental-strip-types evals/visualization/matrix.mjs --verify "$WORK/matrix"
```

矩阵通过浏览器版 SDK 回放固定声明，核对输入未改动、绑定结果、HTML 回读和离线重放。Chromium 逐页检查挂载及异常。4 个稀疏表格检查不同排序和有无标注下的表头、300、0 与空白格。另将 16 组无标注配置各渲染两次，确认对照截图稳定后，检查每个标注截图均与对应对照不同。这项检查可发现完全没有画出的标注，具体定位和数值仍由独立断言复核。

### 45 题与性能对照

2026-12-23 对照 PR 修改前的 `15bbb91` 与本次修订，使用同题、同模型 GLM-5.1、同一套评分器与 GPT-Vis 1.6.0。题集 5 路并发，生成失败计入分母。两轮测试因磁盘空间不足中断，核对输入指纹和参数，原样保留已存的 9 条题集结果和 5 条性能结果，只补齐未落盘项。用量统计只涵盖成功归档的调用。

| 45 题实测 | 修改前 | 修改后 |
| --- | ---: | ---: |
| 通过 | 26 | 30 |
| 挂载成功 / 生成页面 | 32 / 33 | 38 / 38 |
| 总 token | 207,930 | 163,598 |
| 端到端中位耗时 | 25.60 秒 | 27.09 秒 |

- 新通过第 14、15、16、17、23、38、42 题。包括从边表保留条件分支、保留全部 11 条依赖、计算完成比例和精确定位“出差”。
- 第 2、10、21 题退步。区域比较与缺报矩阵选成了表格，假设树选了缩进树。沿用原题图表判据。
- 另有第 1、6、12、27、28、36、37、40、41、43、44、45 题未通过。第 28、43 题的模型声明未通过校验。第 44 题频次正确，但有无法核实的附加标注。仅一次配对，未证明稳定的准确率提升。

固定响应的两版评测以 `dfd681c` 为共同基线，使用同一判据重算。基线 42/45，原 PR 固定声明 34/45，本次修订固定声明 41/45，修订后 40 张页面全部挂载。第 1 题仍缺异常起点，第 27 题缺摘要高亮，第 41 题只展示排期，未计算冲突时长，第 45 题未对齐月龄。固定声明由人工编写，结果用于检查绑定与表达范围。

```bash
node evals/visualization/compare.mjs --benchmark "$WORK/perf" "$OLD_ENTRY" "$NEW_ENTRY"
```

真实模型以同一条折线问题测试三个规模，每版每档串行交错 3 次，温度为 0，不重试。每次核对全部日期、数值与顺序。18 次均成功，表格取各指标中位数。

| 行数 | 总 token 修改前 / 后 | 模型输出 token 修改前 / 后 | 耗时秒数修改前 / 后 |
| --- | ---: | ---: | ---: |
| 100 | 3,648 / 2,718 | 507 / 682 | 8.97 / 8.99 |
| 1,000 | 3,427 / 2,729 | 284 / 691 | 5.03 / 8.75 |
| 10,000 | 3,493 / 2,740 | 350 / 702 | 5.86 / 8.97 |

此次修订减少了提示长度，模型报告的输出 token 却有所增加。端到端耗时包含模型、网络、校验、绑定与 HTML 生成。小样本下尚无加速证据。性能进程内串行执行，同期还有题集请求，服务负载可能影响结果。
