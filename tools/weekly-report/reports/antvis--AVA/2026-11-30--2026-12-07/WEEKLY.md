# AVA WEEKLY · antvis/AVA

面向项目使用者的每周变更速递

## 语义模型换新， 分析能力扩容。

> 本周新增统一的语义模型和 30 个分析方法模板。下方整理了旧语义定义的迁移步骤，以及 Trino 连接器的最新讨论。

统计周期：2026-11-30 00:00 至 2026-12-07 00:00，北京时间，左闭右开。

本周合并 5 个 PR，其中 feat 2 个、fix 0 个、其他 3 个；发布 1 条 Release。

| 合并 PR | 新增功能 | 问题修复 | 发布记录 |
| :---: | :---: | :---: | :---: |
| **5** | **2** | **0** | **1** |

## 本周先看

- **业务语义统一，旧定义需要迁移** · [#1135](https://github.com/antvis/AVA/pull/1135)。业务语义统一为 \{ models: \[\.\.\.\] \}，SDK 和 CLI 共用 Semantic 契约。使用旧语义文件或 Model、Cube 类型的项目，需要迁移到新结构。
- **6 个分析策略，30 个方法模板** · [#1145](https://github.com/antvis/AVA/pull/1145)。AVA Skill 新增 6 个分析策略和 30 个方法，涵盖变化归因、异常诊断、机会发现等场景，并提供 DuckDB SQL 与图表模板。
- 社区雷达：[Trino / Presto 连接器提议](https://github.com/antvis/AVA/issues/1144)，本周 1 条新增评论。

## 仓库脉搏 · 每日合并

```text
2026-11-30  ██ 2
2026-12-01  · 0
2026-12-02  █ 1
2026-12-03  · 0
2026-12-04  ██ 2
2026-12-05  · 0
2026-12-06  · 0
```

## 新增功能

### 业务语义统一，旧定义需要迁移 · [#1135](https://github.com/antvis/AVA/pull/1135)

业务语义统一为 \{ models: \[\.\.\.\] \}，SDK 和 CLI 共用 Semantic 契约。使用旧语义文件或 Model、Cube 类型的项目，需要迁移到新结构。

> 建议行动：将旧顶层 description 移至 models\[\]\.description，补上数据集与 source；将 cubes 指标迁至数据集或模型的 metrics，并更新旧类型导入。迁移细节见原 PR 的升级影响一节。

编辑解读依据：[查看原始记录](https://github.com/antvis/AVA/pull/1135)。

<details>
<summary>原帖与变更信息</summary>

合并于 2026-11-30T11:08:00Z，作者 yvonneyx。

原帖摘录：\#\# 本次改动 AVA 将业务语义统一为 \`Semantic\` 模型，用数据集、字段、关系和指标描述业务口径。分析、查询翻译和问题推荐通过 \`DataModel\.semantic\` 使用这些定义，物理结构和剖析统计分别来自 \`schema\` 和 \`profile\`。SDK 和 CLI 在保存前校验定义结构、重名和键与关系中的引用。本次同步更新零售示例、测试和中英文文档。 \#\# Apache Ossie 的进展 Apache Ossie 是一套用于交换业务指标、维度和关系定义的开放规范。\*\*2025 年 9 月 23 日\*\*，Snowflake 联合 Sa…

</details>

### 6 个分析策略，30 个方法模板 · [#1145](https://github.com/antvis/AVA/pull/1145)

AVA Skill 新增 6 个分析策略和 30 个方法，涵盖变化归因、异常诊断、机会发现等场景，并提供 DuckDB SQL 与图表模板。

> 建议行动：按业务问题选择模板，替换所需的数据字段，再用自己的数据检查结果。

编辑解读依据：[查看原始记录](https://github.com/antvis/AVA/pull/1145)。

<details>
<summary>原帖与变更信息</summary>

合并于 2026-12-04T10:26:46Z，作者 yvonneyx。

原帖摘录：\- \#1146 AVA Skill 新增 6 个分析策略和 30 个可复用方法。 \#\# 分析策略 \- \*\*主动洞察\*\*筛查值得关注的变化、持续趋势和群体差异。 \- \*\*变化归因\*\*从整体变动出发，按维度下钻，并拆解指标的变化来源。 \- \*\*异常诊断\*\*用历史基线识别异常，判断持续性、影响范围和影响量。 \- \*\*机会发现\*\*结合规模、基准差距、效率和漏斗损失，估算改善机会。 \- \*\*群体发现\*\*找出表现不同的子群体，检查差异大小和跨期稳定性。 \- \*\*驱动因素\*\*检查变量关联、非线性和分层结果，提出待验证的解释。 \#\# 分析方法 30 个方法的图表模板默认…

</details>

## 问题修复

本周无此类合并 PR。

## 其他合并变更

### [#1136 docs\(site\): add OSI semantic layer blog](https://github.com/antvis/AVA/pull/1136)

原帖摘录：新增中英文博客，中文标题为《看板和 AI Agent 算不出同一个数？AVA 如何用 OSI 建起可信业务语义层》。文章用青焙咖啡的订单和退款案例解释支付时间归属、订单粒度和退款范围，并给出可保存到 AVA 的 Apache Ossie 模型及可复算的 DuckDB 查询。

<details>
<summary>原帖与变更信息</summary>

合并于 2026-11-30T12:41:10Z，作者 yvonneyx。

</details>

### [#1138 chore: bump version to 4\.0\.6](https://github.com/antvis/AVA/pull/1138)

原帖摘录：\#\# Summary Bump \`@antv/ava\` from 4\.0\.5 to 4\.0\.6 in \`package\.json\`\. \#\# Verification Confirmed that Node reads \`@antv/ava@4\.0\.6\` from the committed manifest and that \`git diff \-\-check\` passes\. The full test suite has not been run\.

<details>
<summary>原帖与变更信息</summary>

合并于 2026-12-02T01:11:52Z，作者 yvonneyx。

</details>

### [#1147 docs\(site\): add an analysis methods reference and framework article](https://github.com/antvis/AVA/pull/1147)

原帖摘录：https://nyqwpspr2\.app\.weavefox\.cn/ https://antvis\-ava\-preview\-pr\-1147\.surge\.sh/zh/documentation/analysis/methods/ \#\# Summary \- Add a bilingual analysis methods reference organized by business question and topic, with 13 strategies and 80 methods\. \- Use the 30 original charts from…

<details>
<summary>原帖与变更信息</summary>

合并于 2026-12-04T10:24:09Z，作者 yvonneyx。

</details>

## 版本发布台

- [v4\.0\.6](https://github.com/antvis/AVA/releases/tag/v4.0.6)，2026-12-02T02:50:27Z。

## 社区雷达 · 讨论热点

按本周新增评论数排序。

过滤标签：征集中。

### [#1144 \[Feature\] Add Trino / Presto data source connector](https://github.com/antvis/AVA/issues/1144)

本周 1 条评论、1 位参与者。标签：feat。

社区提议增加 Trino / Presto 连接器。维护者已回应，并邀请提议者提交实现 PR。

建议关注：关注后续实现 PR，了解认证方式与支持的查询能力。

依据：[查看原始记录](https://github.com/antvis/AVA/issues/1144#issuecomment-7399224363)。

- [yvonneyx 的评论](https://github.com/antvis/AVA/issues/1144#issuecomment-7399224363)，2026-12-04T02:40:52Z：Thanks for the proposal, @liaoxinpei\-1\! 🙌🙌🙌 A Trino connector would be a welcome addition to AVA\. It would let teams explore their Trino data directly in AVA\. Would you be interested in contributing a PR to add the connector?

---

## 核对依据

UTC：2026-11-29T16:00:00.000Z ≤ 事件时间 < 2026-12-06T16:00:00.000Z。采集时间：2026-12-13T13:00:35.070Z。

- [GitHub 合并 PR 查询](https://github.com/pulls?q=repo%3Aantvis%2FAVA%20is%3Apr%20is%3Amerged%20merged%3A2026-11-29T16%3A00%3A00Z..2026-12-06T15%3A59%3A59Z)，应与本周合并数量和编号一致。
- 同目录 evidence.json 保留 AVA 查询结果、PR 说明和本周期评论；queries.json 保留实际执行的 SQL。
- 合并列表由 AVA GitHub 数据源执行 SQL 得到；PR 正文、评论和发布记录由 GitHub REST API 补充。
