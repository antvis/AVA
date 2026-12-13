# 生成面向使用者的仓库变更周报

本工具对应 [antvis/AVA #1131](https://github.com/antvis/AVA/issues/1131)。读者是正在使用开源库的下游开发者。报告回答本周合并了哪些功能与修复，以及哪些社区讨论值得继续关注。

报告使用本仓库构建的 AVA GitHub 数据源执行 SQL，不需要模型密钥。GitHub REST API 补充 PR 正文、评论和发布记录。每次同时生成社区小报风格的 HTML 与适合 GitHub 阅读的 Markdown，并保留查询 SQL 和数据快照。

![社区小报预览](assets/newsletter-preview.jpg)

## 阅读社区小报

生成后，用浏览器打开报告目录中的 `index.html`。HTML 内嵌样式与少量交互脚本，无外部字体、图表库或 CDN 依赖，下载 Artifact 后可离线阅读。

- 首屏显示本期标题、导读和合并 / 功能 / 修复 / 发布四项数字。
- 每日合并图按 feat、fix、其他分类堆叠，旁边列出本周发布记录。
- 变更卡片优先展示使用者影响和建议行动，支持按分类筛选、展开原帖信息。
- 社区雷达展示讨论焦点、评论数、参与人数和原帖依据。
- 手机自动切换单栏；页脚提供打印 / 保存 PDF，以及 Markdown、数据和 SQL 文件入口。

Markdown 版同样包含导读、指标表、前置字符图和可折叠的原帖信息。GitHub Actions Summary 使用该版本。HTML 使用社区小报版式，Markdown 保留终端字符图，两个版本使用同一批数据。

## 本地生成

需要 Node.js 22.13+。在仓库根目录运行：

```bash
npm install --legacy-peer-deps --no-package-lock
npm run build:cjs
npm run weekly-report
```

默认分析 `antvis/AVA` 上一个完整的北京时间自然周，周一 00:00 至下周一 00:00，结束时间不包含在内。周日手动运行也统计上一个完整周，不混入尚未结束的本周。

换仓库或复跑指定周期：

```bash
REPORT_REPOSITORY=antvis/AVA \
START_DATE=2026-11-30 END_DATE=2026-12-07 \
npm run weekly-report
```

两个日期必须同时提供，间隔必须恰好为 7 天，结束时间不能在未来。运行成功后，在 `tools/weekly-report/reports/antvis--AVA/2026-11-30--2026-12-07/` 打开 `index.html` 或 `WEEKLY.md`。

公开仓库可匿名读取。遇到限流时，通过环境变量 `GH_TOKEN` 或 `GITHUB_TOKEN` 提供有读取权限的令牌。不要把令牌写入文件或提交到仓库。GitHub 请求失败或查询结果截断时，进程失败，不把缺失数据当作零动态。

## 在 GitHub Actions 中运行

1. 将这些文件推送至个人 fork 的默认分支。在 fork 的 Actions 页面启用工作流和定时工作流。
2. 打开 **Actions → Weekly user changelog → Run workflow**。
3. 填入 `repository`。首次验证可以留空日期，使用上一个完整周。
4. 成功后，在该次运行的 **Summary** 阅读 Markdown 小报，或下载 `weekly-user-changelog-运行编号` Artifact，解压后用浏览器打开 `index.html` 阅读可视化版本。GitHub 不会直接在 Summary 执行 HTML。

工作流每周一北京时间 09:23 定时触发，GitHub 排队可能延迟执行。定时目标默认 `antvis/AVA`，可在仓库 **Settings → Secrets and variables → Actions → Variables** 设置 `REPORT_REPOSITORY`。手动输入优先于该变量。

修改周报工具或该工作流的 push、PR 也会运行测试并生成报告，方便在合入前检查完整流程。

热点默认排除带 `征集中` 标签的活动 Issue，避免认领与交付消息占据产品讨论榜。通过 `REPORT_EXCLUDE_LABELS` 或手动输入 `exclude_labels` 设置逗号分隔的标签；`*` 表示全部纳入。定时运行读取同名仓库变量，报告会写明排除条件。原始开放 Issue 和评论仍完整保留。

工作流只需要 `contents: read`，使用平台注入的 `GITHUB_TOKEN`。它不创建 Issue、不提交文件，也不需要写仓库权限。Artifact 保留 90 天，长期保存请下载或另行归档。

Actions 使用运行器临时目录输出，只展示本次生成的报告，不把仓库附带的历史样例混入当前运行。每次生成后离线重算热点和周期检查，回执一同归档；独立 GitHub Search 在线核对需按下方命令执行。

## 核对统计和判断

报告采用以下口径：

| 项目 | 数据与计算方式 |
| --- | --- |
| 本周合并 PR | AVA `pull_requests`，`is_merged = true` 且 `start ≤ merged_at < end`，按合并时间统计，与创建时间无关 |
| feat / fix | 优先匹配 Conventional Commits 标题，包括 scope 与 `!`；否则匹配明确标签。标签同时表示 feat 和 fix 时归入其他，其他 PR 也完整展示 |
| 社区热点 | 当前仍开放且未被标签过滤的 Issue，统计周期内新建的非机器人评论。按评论数、不同评论者人数降序，再按编号升序，取前 5 |
| 发布记录 | GitHub REST releases，按发布时间筛选；预发布明确标注。不会自动把某个 PR 对应到某个版本 |

热点统计覆盖仓库评论接口的所有分页，排除 PR 评论、机器人、周期外新建的评论。`since` 是更新时间过滤，代码另外核对评论创建时间，避免将旧评论的编辑计入本周新增。没有新增讨论时显示空榜，不使用历史总评论数凑榜。

周报正文摘录直接来自 PR 和评论，经过长度限制和 Markdown 转义。摘录可能包含模板文字，不能代替阅读变更文件或维护者结论。所有 fix 都展示，自动规则不声称其中某项已经确认属于“关键修复”。热点也不等于路线图。

同目录输出以下证据：

- `evidence.json`：仓库、UTC 周期、采集时间、合并 PR、PR 正文、本周 Release、当前开放 Issue、本周评论和热点结果。
- `queries.json`：实际执行的两个 SQL；模板在 [queries](queries) 目录。
- `WEEKLY.md`：每条 PR、Issue、引用评论和 Release 的可点击链接，并附 GitHub 合并查询链接。
- `index.html`：包含导读、统计图、分类筛选和可折叠原帖的社区小报，与 Markdown 共享同一批数据。

打开周报末尾的 GitHub 查询，对比合并总数与编号。再打开任一 PR，对比 `merged_at`；评论数可按 `evidence.json` 中的 `issue_number` 分组，按相同周期排除机器人后重算。API 在采集过程中可能发生变化，因此证据文件记录采集时间，不保证跨接口事务快照。

也可运行独立复核脚本，重算热点并通过 GitHub Search API 逐编号核对合并 PR：

```bash
node tools/weekly-report/verify.mjs \
  tools/weekly-report/reports/antvis--AVA/2026-11-30--2026-12-07/evidence.json --live
```

去掉 `--live` 仅执行离线重算。独立在线搜索验证最多支持 100 个合并 PR，超出时明确失败，不拿首屏结果当作完整清单。样例的在线核对回执保存在同目录的 `verification.json`。

复跑历史周期时，合并事件仍按指定时间筛选，但 Issue 开放状态、标签、正文、可见评论为当前快照。已经删除的评论无法恢复。默认每次覆盖同一仓库同一周期的四个文件，并移除上次复核回执，避免误用旧验证结果。

## 补充对使用者有用的解读

自动版本提供完整条目和原文依据。要回答某项变更的实际影响、修复重要程度或某项提议的争议点，先读 PR diff、测试和维护者回复，再提供人工编辑说明：

```json
{
  "edition": {
    "headline": "本期主标题，可用换行分成两行",
    "intro": "填写有原始记录支撑的本周导读。"
  },
  "prs": {
    "123": {
      "title": "可选的简短中文标题",
      "impact": "填写已核对的使用场景、变化前后行为和影响范围。",
      "action": "填写升级前需要执行的具体动作。",
      "source": "https://github.com/owner/repo/pull/123"
    }
  },
  "issues": {
    "456": {
      "impact": "填写讨论焦点，以及维护者已确认或尚未决定的内容。",
      "action": "填写使用者应继续关注的明确问题。",
      "source": "https://github.com/owner/repo/issues/456#issuecomment-789"
    }
  }
}
```

把 `owner/repo` 换成目标仓库，将文件保存到本地后运行：

```bash
WEEKLY_NOTES=/absolute/path/notes.json npm run weekly-report
```

`edition` 和条目的 `title` 均可省略。没有编辑标题时，页面根据本期数量生成标题，卡片沿用原 PR 标题。手动 Actions 的 `notes_file` 可指定仓库内已提交的说明文件。仓库附带 [2026-11-30 样例解读](notes/2026-11-30.json)，依据 PR #1135、#1145 与 Issue #1144 原帖核对。复现 [HTML 小报样例](reports/antvis--AVA/2026-11-30--2026-12-07/index.html) 和 [Markdown 样例](reports/antvis--AVA/2026-11-30--2026-12-07/WEEKLY.md)：

```bash
START_DATE=2026-11-30 END_DATE=2026-12-07 \
WEEKLY_NOTES=tools/weekly-report/notes/2026-11-30.json \
npm run weekly-report
```

说明只附加到本期出现的编号，依据链接必须指向该条目的原帖或其子页面。未提供说明时，报告明确标记使用者影响尚未人工核对。分类结果不受编辑说明影响。

## 验证实现

先构建 AVA，然后运行：

```bash
npm run build:cjs
npm run test:weekly-report
```

单元测试覆盖周界、无效日期、分类、热点排序、每日堆叠图、空周和 HTML 文本转义。集成测试替换 GitHub HTTP 传输，实际运行 AVA GitHub 加载器、DuckDB SQL 和报告 CLI，检查 HTML 与 Markdown，覆盖有动态、无动态、评论分页、重复生成和发布数据读取失败。离线测试不等于 GitHub 成功运行凭据。

## AI 使用策略

开发时使用 Codex 辅助阅读接口、编写脚本、工作流、测试和说明。运行时不调用大模型，分类和统计使用固定规则。事实核对依靠 AVA 查询、PR REST 合并时间交叉核对、证据文件、原帖链接及端到端测试。人工解读需要阅读原始记录后单独填写，不能把自动摘录当作已经核验的升级建议。

## 交付 issue

向原 issue 回复个人仓库链接、一次成功的 Actions 运行链接和周报样例。运行链接必须来自实际成功的 workflow；本地测试通过不能替代它。Artifact 下载可能需要登录 GitHub，若需要免登录样例，可将生成文件提交到个人 fork 并提供文件永久链接。
