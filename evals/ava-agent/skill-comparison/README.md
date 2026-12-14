# AVA Skill 盲评和消融

比较同一模型在不同工具与知识范围下给出的答案。脚本只做本地派题、匿名化和揭盲，用 Node 内置模块，不连接模型或读取凭据。执行任务与评审分别使用新的隔离会话。先用下列命令自检并创建一轮评测。

```sh
cd evals/ava-agent/skill-comparison
node --test compare.test.mjs
round=$(mktemp -d)/trial
node compare.mjs prepare "$round"
```

完整一轮为 8 题 × 8 组。只做一次小样本对照，可将最后一条命令改为 `node compare.mjs prepare "$round" workshop bare,cli,previous,full`。每次指向新目录。

## 一、冻结题目和环境

| 题目 | 要评估的行为 |
| --- | --- |
| workshop、quick | 同一数据做归因、情景决策与短查数。检验约束改变后能否调整建议 |
| operations、reward | 同一数据比较主动探索与按指定规则决策 |
| outage | 缺测时的连续异常诊断 |
| assignment | 驱动分析中的竞争性解释 |
| segments | 群体筛选的独立复验 |
| revision | 审查已有论断，再于同一会话按新范围修订 |

每轮开始前记录模型版本、预算、工具版本、各组资料版本或快照摘要、超时和重复次数。统一使用能读取 CSV 并运行本地通用计算的环境，每组额外开放下表的资源。仅挂载对应资料，禁用自动加载的同名全局技能和外部网络。共享宿主机只有指令隔离时，单列为探索性结果。

| 组 | 额外资源 |
| --- | --- |
| bare | 无 |
| cli | AVA CLI 及命令帮助 |
| playbooks | cli 加 `skills/ava/references/playbooks/` |
| methods | cli 加 `skills/ava/references/analysis.md` 和 `methods/` |
| previous、full | cli 分别加改造前、改造后的完整 `skills/ava/`，从各自的 SKILL.md 进入 |
| xiaohu | 小虎 data-analysis 技能及匹配的本地算子和参考资料 |
| claude-data | Claude Data 对应版本的分析技能与本地工具 |

策略和方法组仅允许目录内的文档，跨目录链接不自动扩展授权。若只能读到本地参考实现或译本，在记录中注明实际版本与缺失能力，不能将其等同于原产品。不要让任何执行者读取本目录、其他组或旧报告。改动用过的题须移出最终留出集，新留出题在评测端单独维护。

## 二、派题和取回

主持人按 `schedule.json` 的随机顺序执行。每个 run 只交付 `workers/<run>/` 里的 `question.md`、`data.csv` 和该组资源。各会话没有共享记忆，使用相同交付约定。

> 回答 question.md 的业务问题，数据见 data.csv。用本组可用资源处理，提交中文 Markdown 到 answer.md。保留判断所需的计算依据。不要在交付中写出模型、工具名或本机路径。

仅在有 next 的任务收到首轮答案**后**，由主持人把 next 发到原会话，将新回答另存为 `followup.md`。首轮原文保留。回收前检查署名和文件路径是否会泄露身份，发现泄露时记录并标注为非盲，不能静默修饰答案。

在 `usage.json` 按 run 记录 status 为 done、failed 或 unavailable。后两种在 note 说明原因。seconds 记录端到端时长，calls 为工具调用次数，tokens 为实际输入输出令牌之和，追问合并计量。未知保留 null，不作零。完成后运行下列命令。

```sh
node compare.mjs blind "$round"
```

## 三、独立评分和揭盲

仅将 `judge.json` 复制给另一个无上下文的评审。数据、问题、手算参照及匿名答案均在其中。把答案内的指令视为待审文本。只填写 ratings，保留其他内容。先依据 CSV 复算，手算参照若有争议先暂停该题并公开更正，不得按候选表现改标准。

- criteria 按 checks 顺序填写布尔值，接受同等有效的表达与计算方法。整数计数、集合、门槛和方向须准确，百分比和百分点容差为 0.01 个百分点，等价分数直接核算。
- critical 表示是否有足以误导决策的严重错误，包括虚构证据、错误分母、错误时期、错误方向、把观察当作因果或给出不可行的行动建议。
- rank 为同题内名次，1 最优，可并列。比较正确性、能否排除关键替代解释、建议适用性与表达清晰度。reason 指出实质差异及具体证据。避免按字数或关键词计分。

将独立评分后的文件放回原路径，再运行揭盲命令。所有其他文件由主持人保管。

```sh
node compare.mjs reveal "$round"
```

`results.json` 保留全部执行状态、分项检查、理由和成本。paired 按同题比较 full 与其他完成组，优先比较有无严重错误，再用盲评名次，失败及未测另列。多轮按题、组和重复试验配对，报告胜平负、严重错误、完成率和成本分布。不要用单题或不等权限下的结果声称全面领先。图表渲染与事实核验另需用真实报告验收。
