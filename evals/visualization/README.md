# AVA 可视化回归评测

[查看两版评测报告](https://ava.antv.vision/zh/evals/visualization/)

## 题集与计分

`cases.json` 中每个 ID 对应一个判断目标。39 道核心题覆盖 AVA 的 27 种输出类型及无需出图的情形。6 道扩展题补充空间聚集、排期冲突、估计不确定性、开高低收、重叠点密度和队列留存。分组成绩与总体成绩使用同一批结果。

优先在现有目标内增加数据复杂度。新目标需给出合成数据、自然问题、可接受的输出和可复核的事实。图形可以替换，例如密度任务可用频次热力图、气泡图或汇总表。能否保留重复次数和密集区位置需结合截图与配置复核。期望类型、评分说明与参考配置均不发送给模型。

基础功能要求通过类型、标注、定位和数据保真检查，生成页面时还需在 Chromium 中成功挂载且无异常。配置失败、服务超时计入分母。内容复核单列，记录数值、单位、缺失值或结论风险。一次运行的通过率不能代表所有可视化场景的准确率。

`unsupported-types.json` 记录适合相应任务、但实测版 AVA 暂不原生支持的专业标答图型。报告用橙色标记这些图型，仍按 `expected.chartTypes` 中预先列出的可接受输出计分。该标记只用于报告，不参与模型调用与评分。新增图型后，对照图表目录更新标记和下一轮题集。

## 两版复跑

在仓库根目录使用 Node 22.13+。以下命令在临时目录构建两个 Git 提交的浏览器入口，复用当前已安装的依赖。比较依赖发生变化的版本时，分别按对应版本安装依赖。对照组取远端 `ai`，实验组取待评审的 PR 分支。用 `OLD` 和 `LATEST` 固定版本，保留运行目录供离线复核。

```bash
set -e
OLD=$(git rev-parse origin/ai)   # 先检查本地跟踪引用与 PR 的远端 base SHA 一致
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
AVA_EVAL_CONCURRENCY=8 node evals/visualization/compare.mjs "$WORK/run" \
  "$WORK/$OLD/esm/index.browser.mjs" "$WORK/$LATEST/esm/index.browser.mjs"
```

默认并发为 4。正式对照建议使用偶数并发。每个工作组同时启动同一道题的两个版本，逐题交换启动顺序，两版都结束后再接下一题。并发为 8 时最多同时处理 4 道题。奇数并发保留逐项交错队列。单次尝试限时 180 秒，超时、限流或服务端异常最多重试一次。每题的 `result.json` 保存输出与每次尝试的耗时和返回用量，`chart.html` 保存生成页面。入口参数后可追加题目 ID 做小范围验证，子集单独归档。正式对照使用完整题集，不把不同批次的最佳答案拼在一起。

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

两版使用同一份 `cases.json`。沿用上面的临时目录与版本，分别指定 `ai` 和 PR 的构建入口。

```bash
OLD_ENTRY="$WORK/$OLD/esm/index.browser.mjs"
NEW_ENTRY="$WORK/$LATEST/esm/index.browser.mjs"
node evals/visualization/compare.mjs --offline "$WORK/replay" "$OLD_ENTRY" "$NEW_ENTRY"
node evals/visualization/compare.mjs --offline --benchmark "$WORK/size" "$OLD_ENTRY" "$NEW_ENTRY"
```

`--offline` 在 Chat Completions 请求出口返回固定响应，不需要凭据。基线先返回图型标识，再使用仓库中文可视化指南中 `visualizationReport` 的 `latest` 配置（归档版本 bd5263f，GPT-Vis 1.6.0），逐题核对输入和问题。新版先返回固定的自然语言方案，再回放 `benchmark.mjs` 中手写的声明。无需出图时均返回 `none`。两版都经过各自的 `visualize()`，因此可检查协议、绑定、校验和 HTML 序列化。固定响应不能衡量模型选图、描述方案或生成声明的能力。单独使用 `--benchmark` 或不加选项会调用真实服务，需配置上文的模型环境变量。

### 从自然语言方案到图表配置

`ava.recommend({ query, data })` 内部按顺序调用两个阶段，复用同一份结构摘要。

1. 推荐模型根据问题和摘要给出自然语言方案，例如 `{"chart":"折线图","description":"横轴按 date 排序，纵轴展示 sales，标出首次超过当日 target 的观测。"}`。方案只包含图名和制图说明。数据为空时无需调用模型，明确无需出图时推荐模型返回 `none`，两者都让 SDK 返回 `null`。
2. 独立的 GPT-Vis agent 根据方案和摘要为所选图型生成 G2 风格声明。模型不接收原始问题或数据行。AVA 在本地执行变换、映射字段、绑定标注并校验，返回原生配置 `{ chartType, config }`。复核时要检查方案是否保留维度、计算口径、阈值方向和标注对象。

有图时，简单折线和原生树也经过两个阶段。`ava.visualize()` 继续封装 HTML，已有配置可用 `ava.viz(spec)` 直接回放，无需模型。

### G2 语法与本地绑定

摘要区分缺键、显式 null、数组和对象。对于两列完整的低基数维度，会统计不同组合数并检查是否覆盖完整网格。联合统计最多检查 10,000 行，各维度须少于 100 个不同值。若恰有两列完整字符串标签，去重组合数等于较大的基数且两列基数不同，摘要会按一对多的方向列出字段名。这个事实只描述现有观测，不能据此推断因果或父子关系。摘要按原问题匹配已出现的词，可提示哪个字段包含这个精确词，帮助模型区分“出差”和“出差费”。不发送原始行或任意样本。

### 判断数据是否足够

先明确用户要求的操作，再检查所需证据。下面每一对问题都可以用同一份输入测试。

| 输入 | 可以回答 | 缺少依据或无需出图 |
| --- | --- | --- |
| 多个对象的实测值，没有考核线 | 比较最高或最低项，省略目标线 | 只问谁达标时缺少标准 |
| 一条记录含已用量和总容量 | 计算使用率，分母为正且比例在 0 到 1 之间可用 liquid | 只查已用量时直接读取 |
| 部分类别的份额 | 按原值比较所列类别 | 缺少完整分母时不能把子集重新归一化推断整体覆盖率 |
| 资源、任务与起止时间 | 同一资源内求区间交集，按分钟列出冲突 | 缺少结束时间时无法确定重叠时长 |

多行输入的顶层数值列若每行都在 [0, 1] 内，摘要只补充其合计是否为 1，重复观测也计入。容差与 Pareto 标注校验相同。这个数值条件无法证明样本覆盖完整总体。稀疏列、混合类型和嵌套字段不做此判断。

**依赖方向**。若项目引用组件，使用 `encode: {source: "project", target: "component"}`。问“修改这个组件会影响哪些项目”时，沿入边查找，保留项目到组件的方向。明确要求绘制反向图时才交换这两个字段。对调输入列顺序不应改变结果。流程图按实际步骤流转，单纯同组不能证明存在依赖。

### 声明示例

下面的面积图方案要求按周展示三个渠道对总请求量的贡献。GPT-Vis Agent 生成声明后，AVA 先执行 `data.transform`，再按 `encode` 绑定通道，处理图形布局，最后在变换后的记录上解析标注。示例中每周产生三个观测点。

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
| derive 的 dateDiff | fields 按结束、开始排列，as 为输出列。unit 为 month 时计算日历月差，支持同年的 MM 或带年份的年月和日期。minute 使用 HH:mm 或 ISO 日期时间，拒绝混用相对时刻和绝对时间 |
| overlap | groupBy 为分组列数组，label、start、end 分别指定记录标识与起止时刻。每个正交集生成一条记录，含原分组、left、right、start、end 和 minutes。半开区间相接不计重叠，输出空集沿用无观测错误 |
| sort、limit | 兼容旧写法，按 field 和 order 稳定排序，保留前 count 行 |
| stackY、dodgeX | 顶层 transform 中每次只选一种布局。面积、柱形与条形可堆叠，柱形与条形可并列。须映射分组，不能再指定原生 stack 或 group |

`flatten`、`aggregate`、`derive` 和比较式 `filter` 是 AVA 的受限 JSON 操作。兼容原声明的顶层行变换，不能与 `data.transform` 混写，所有行变换都须排在布局前。每次展开前限制到 100,000 行、1,000,000 个顶层字段、估算 16 MiB JSON。先检查整步规模与保留列重名，越界时拒绝整步，后置截取不会绕过限制。

### 选图和绑定的最佳实践

同一份数据可以有多个正确视图。先列出用户需要核对的事实，再判断声明是否保留这些事实。下面两种声明都使用 `wing`、`room`、`seats` 三列，每行是一间教室，座位数可相加。

**同时看教学楼总量和各教室的贡献**。保留每间教室，按楼堆叠。若要比较各教室的绝对值，可将布局换成 `dodgeX`。

```json
{
  "type": "bar",
  "encode": { "x": "wing", "color": "room", "y": "seats" },
  "transform": [{ "type": "stackY" }]
}
```

**只比较教学楼总量**。先聚合，再映射聚合后的列名。此时分组结果中已没有教室列。如果原始行已含楼层小计，须先排除重复口径。

```json
{
  "type": "bar",
  "data": {
    "transform": [
      { "type": "aggregate", "groupBy": ["wing"], "field": "seats", "op": "sum", "as": "capacity" }
    ]
  },
  "encode": { "x": "wing", "y": "capacity" }
}
```

| 要核对的事实 | 声明与检查方式 |
| --- | --- |
| 完整构成 | 少量互斥部件可用 pie，直接映射原量。先确认覆盖整体，避免用局部样本计算整体份额 |
| 步骤、条件或依赖 | 用 flow-diagram 或 network-graph。明确 source 和 target 的业务方向，反向询问影响范围时保留原始边。用 name 绑定可选条件，缺键或 null 时保留这条无标签的边。比较流量才映射数值权重 |
| 两维交叉 | heatmap 的 y 是行，x 是列。遵从明确的坐标或轴要求。用一个非对称格子核对方向，同时检查零和缺报 |
| 阈值或区间 | 首次越界按原单位比较两列。阈值线只引用常量列。逐行变化的上下界用 line 的区间标注。独立估计可用 table 保留原列，表格区间标注只接受固定数值 |
| 同样数据、不同要求 | 同时测试原样展示和需要变换或标注的问法。核对方向、条件、排序、分组、定位，不能只数图上有多少条记录 |

选图先遵守明确的输出形式，再检查最终维度和度量。多指标联合比较保留各自坐标与规模，相对时距可在本地计算并作为热图的一维。

热图的 `highlight.select` 可在单位整数网格上按阈值选取连通分量，例如 `{"type":"connected","threshold":0.3,"direction":"above","neighbors":4,"minSize":2}`。默认严格大于、四邻域、至少两格。用 `inclusive:true` 含等号，`direction:"below"` 选低值，`neighbors:8` 包含角相邻。空值、缺格和未命中格子均不连通。坐标须唯一且为整数，保持全部观测，仅将选中的坐标作为原生高亮标注。对于非单位整数坐标，先按实际空间尺度转换或保留原图核对。

### 标注与稀疏表格

- 单系列折线或面积图的 `point` 可用 `select: {type: "maxDelta", minRun: 2}` 定位绝对相邻差最大的候选点。含该点在内，至少 minRun 个观测均需保持在跳变前基准的同一侧。并列、短暂波动或尾部观测不足时省略标记。该规则依赖绘图顺序，不能作为统计异常检验。
- `point` 还可用 `select: {field: "actual", op: "gt", otherField: "limit", pick: "first"}` 逐行比较两列。op 支持 gt、gte、lt、lte。比较任一侧为显式 null 时跳过本行，原始观测仍保留。缺键、字符串或非有限数值会报错。pick 为 first 或 last 时取按当前顺序第一个或最后一个可确认的匹配，无法据此判断缺报期间的情况。未指定 pick 时匹配多条报错。阈值线 `thresholdY` 可用 `encode: {threshold: "limit"}` 指向全列一致的数值。
- 多行简报使用 `encode.change: {from: "before", to: "after", unit: "%"}` 可在本地生成完整变化短语。百分号只在原值确为百分数时指定，不自动乘 100。`highlight` 的 `select` 可按列名和 present 或 eq 选择唯一记录，生成可见文本锚点。
- 热力图的行或列维度可全部为有限数字，映射成分类标签。同一维度混用数字和字符串会报错，避免把 0 和 "0" 合并。数值通道保持原类型。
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

矩阵通过浏览器版 SDK 依次回放使用中文图型名的方案和固定声明，核对两次调用、输入未改动、绑定结果、HTML 回读和零调用的配置重放。Chromium 逐页检查挂载及异常。4 个稀疏表格检查不同排序和有无标注下的表头、300、0 与空白格。另将 16 组无标注配置各渲染两次，确认对照截图稳定后，检查每个标注截图均与对应对照不同。这项检查可发现完全没有画出的标注，具体定位和数值仍由独立断言复核。

### 45 题与性能对照

```bash
node evals/visualization/compare.mjs --benchmark "$WORK/perf" "$OLD_ENTRY" "$NEW_ENTRY"
```

`--benchmark` 对同一个单系列折线请求按 100、1,000、10,000 行各跑 3 轮，每轮交换两版顺序。温度 0，进程内串行，每次限时 180 秒，不重试。逐条检查日期、数值和顺序。失败仍计入成功率，耗时及 token 中位数只统计成功样本。没有双方都完成的档位不能用来推算加速比。

#### 如何读耗时

- `result.json` 的每次尝试记录实际请求数、网络请求合计耗时及剩余开销。前者从调用 fetch 到完整接收响应体，包含服务排队、模型处理和传输。headersMs 表示收到响应头的时间，非流式调用不能用它推断首 token 延迟。剩余开销还包括 SDK 和评测记录处理、校验、绑定、HTML 序列化，不含离线浏览器渲染。
- `calls[].advisedType` 仅记录图表目录中的英文标识或 `none`。评测读取方案的 `chart`，将中文图型名映射为英文标识，兼容旧版的裸标识和 `type`，无法识别时留空。该字段可区分“未选图”和“已选图但生成失败”，无法证明方案描述完整。`attempts[].failureStage` 根据请求结果、异常类别或受控错误前缀定位失败阶段，无法判断时记为 `unknown`。校验路径只保留允许的键和下标。诊断信息不参与计分。
- 每次请求区分方案生成 advisor 和声明生成 declaration。记录输入、输出、缓存命中和推理 token，缓存与推理分别为输入和输出的子集。未上报的计数保留未知。汇总的 tokens 为已上报小计，totalTokens 对不完整用量返回 null，重试另计。输出正文长度以字节记录。计时日志不保存请求头、提示全文、方案描述、数据行、推理内容或原始响应。
- 真实模型本地报告同时生成 `timing.json`。matched 只包含两版均一次尝试挂载成功、请求计数和用量完整的配对。fewerTokensButSlower 给出其中总 token 减少但变慢的题目与各阶段中位数。分组均使用相同规则，独立中位数不能相加。总 token 不区分缓存、输入预填充和逐步生成成本，因此不足以直接推算耗时。

#### 同题多轮对照

[PR #1200 的结果和限制](https://github.com/antvis/AVA/pull/1200) 以远端 `ai` 为基线，两版的实测提交见对应轮次的报告。两版复用同一模型、题目、输入、判据与 GPT-Vis 1.6.0。复跑时在构建前固定两个提交，并确认基线是当前 PR 的目标分支。将每轮 `report.mjs` 生成的 `snapshot.json` 放回对应的原始结果目录，用于离线核验。三个输出目录均须为新目录。

```bash
# 真实调用，共 45 题 × 两版 × 三轮。每轮跑完再开始下一轮。
set -e
export AVA_EVAL_CONCURRENCY=8
for i in 1 2 3; do
  RUN="$WORK/run$i"
  node evals/visualization/compare.mjs "$RUN" "$OLD_ENTRY" "$NEW_ENTRY"
  python evals/visualization/render.py "$RUN" "$WORK/bundles"
  node evals/visualization/report.mjs "$RUN" "$WORK/report$i" "$OLD" "$LATEST"
  cp "$WORK/report$i/snapshot.json" "$RUN/snapshot.json"
done

# 只读已评分的归档。至少提供两轮。
node evals/visualization/stability.mjs "$WORK/stability.json" \
  "$WORK/run1" "$WORK/run2" "$WORK/run3"
```

- `rounds` 按轮统计，`summary` 合并全部同题配对。每轮每题只取一次最终判定。未通过、失败、超时均计入分母，按要求返回空结果的题也参与评分。重试时端到端耗时包含先前尝试和退避等待，截止于末次处理结束。页面截图另做，不计入请求时间。
- `old` 表示 ai，`latest` 表示 PR。`gains` 与 `losses` 为仅 PR 与仅 ai 通过的题次。`common` 只取同轮同题两版均通过的配对。该子集便于排查提前失败造成的耗时差异，也可能排除较难的题，需同时报告全量口径。
- `cases` 按题列出各轮结果、通过次数和净变化。`always`、`mixed`、`never` 分别表示全部通过、部分通过、全部未通过。三轮中一次通过不能证明问题已解决。相同通过次数也可能出现在不同轮次。
- 分位数按最近秩取值。每版每轮 45 题的 P95 为第 43 个值，三轮 135 个值合并后取第 129 个。每个阶段只统计实际发出的请求。各阶段的样本和排序可能不同，分位数不能直接相加。
- `pairedStarts` 记录同题是否成对启动，`startSkew` 是同题两版首次尝试开始时间差的绝对值，单位为毫秒。该统计不含重试，不代表两次请求的服务端排队时间。保持各轮调度策略一致。
- 汇总时检查轮次时间、输入与判据指纹、提交、模型、并发、渲染器和每题原始记录。提交号由运行者传给报告工具，需事先核对构建产物。勿将同一轮复制成多轮或混用不同版本的结果。

#### 哪些情况容易导致误判

[最初的配对记录](https://github.com/antvis/AVA/blob/fec4d5136e61ead5a2653d0016c2033e7137432f/evals/visualization/README.md) 中，PR 端最慢三题的配置请求耗时为 135.06、124.04 和 102.63 秒，模型报告的推理 token 分别占输出的 7,117/7,263、8,256/8,434 和 5,514/5,553。三题都没有重试。模型输出的声明可以很短，同时占用很长的处理时间。非流式请求还包含网络和排队，单靠请求日志无法拆分服务端耗时。

本轮保留原有超时、重试和评分判据。选图以数据结构和分析目的为依据。生成阶段根据可见数值列、数组、嵌套关系和日期字段裁剪操作示例。数据变换的类型来自解析器，标注示例使用图表注册表和实际渲染角色。日期、指标和位置均由本地数据绑定。下表列举应独立检查的风险。

| 情形 | 复核要点 |
| --- | --- |
| 持续变化、事件和首次越界 | 已知事件与本地定位的变化候选分开。额外的中位线或峰值不能替代起点。阈值比较明确方向和是否包含等号 |
| 排名、单类别定位和累计覆盖 | 按需要排序，标注与排序分别核验。点名类别要用映射后的角色和原文。完整分母与部分来源分别处理 |
| 缺报、真实零和网格比率 | 保留位置、零值及对照。行列互换可能保留全部观测，但会改变预设的定位条件。标签可用有限数值，转为文字，空标签留白 |
| 单列分布和重复坐标 | 分箱输入是原始观测。重复位置的密度看联合频数，坐标离群不代表低频 |
| 扁平多级分类与嵌套树 | 前者保留分类与系列，后者须有真实层级。原因假设、概念、目录和汇报要分别判断 |
| 单行进度与单值读取 | 需要计算时可由两列得到比例。液体图仅支持 0 到 1，禁止将超额裁成 100% 或将零分母当成零 |
| 不确定性与动态边界 | 独立类别保留点估计及上下界，有序观测可映射上下界带。界限缺失时不据此认定越界 |
| 摘要、区间与相对时间 | 保留原始指标与行动。先展开嵌套排期再求交。相对月份和日历月份要区分，保留未到观测期的空缺 |
