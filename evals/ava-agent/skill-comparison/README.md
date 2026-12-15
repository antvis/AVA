# AVA Skill 盲评和消融

比较同一模型在不同工具与知识范围下给出的答案。脚本用 Node.js ≥22.13 内置模块做本地派题、匿名化、揭盲和汇总，不连接模型或读取凭据。执行任务与评审分别使用新的隔离会话。先用下列命令自检并创建一轮评测。

```sh
cd evals/ava-agent/skill-comparison
node --test compare.test.mjs
round=$(mktemp -d)/trial
node compare.mjs prepare "$round"
```

完整一轮为 8 题 × 8 组。只做一次小样本对照，可将最后一条命令改为 `node compare.mjs prepare "$round" workshop bare,cli,previous,full`。每次指向新目录。

可选的 [stress.json](stress.json) 含 3 道公开回归题，分别验证退款冲销与跨期修订、漏报与目标切换、随机邀请与自行参训。它们不进入默认题库。将上面的 prepare 换成以下命令即可运行。模型名填本轮实际版本。

```sh
node compare.mjs prepare "$round" refunds,dispatch,training previous,full --cases stress.json --model "$model"
```

正式留出题由主持人在仓库外按同一 JSON 格式维护。通过 `--cases /path/to/private.json` 载入，仅使用指定文件。每个题号包含 csv、question、非空 checks 数组，可选 goal 和 next。参与过调试的题移入回归集。每次只挂载单个 worker 目录和授权资源，勿让执行者访问题库、评分答案、未来追问或其他会话。脚本隔离派发材料，文件访问边界由运行环境提供。

题号和组名可以使用中文、空格、点号等字符，逗号用于分隔列表。名称不能含换行和首尾空白，题号需避开 Object 原型的属性名。组名由主持人定义并绑定资源，省略时使用默认八组。要对照自定义组，可在派题时用 `--focus` 指定参与比较的目标组。下面的空字符串表示使用指定文件中的全部题目。

```sh
node compare.mjs prepare "$round" '' 'v2.1,v2.0' --focus v2.1 --cases "$bank" --model "$model"
```

设计检查项时分别核对可复算的中间证据、结论与行动条件。使用同题变体检验单位换算和乱序后判断是否一致，变更窗口、分母或预算后建议是否按证据更新。配对变体使用不同题号并隔离执行，避免前一题泄露结论。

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

`results.json` 保留全部执行状态、分项检查、理由和成本。paired 按同模型同题比较目标组和其他完成组，优先比较有无严重错误，再用盲评名次，失败及未测另列。目标组默认为 full，未参评时不生成配对结果。指定其他目标时用 focus 记录组名，outcome 记录目标组相对 against 的胜平负。

## 四、多轮复验

不同模型各自独立派题。按执行顺序传入已经揭盲的目录，保留原始结果。

```sh
node compare.mjs summary "$round1" "$round2" > summary.json
```

- 按模型、组别和目标组分列。模型版本未知时保留 null 并按轮隔离。fullVsArm 为同轮同题可配对时 full 相对该组的胜平负。自定义对照时改用 focus 和 focusVsArm。passedAll 计入全部检查通过且无严重错误的答卷，失败与未测单列。
- tasks 用题号及数据、题面、追问和检查项的指纹区分版本。attempts 保留逐轮结果。同组相邻两轮均完成时，fixed、regressed 用从 1 开始的检查项编号记录恢复与退步，criticalChange 追踪严重错误的出现或消除。其他模型穿插的轮次不影响比较，失败、未测或切换题目版本会中断比较。评分改变的原因需回看原答卷。
- cost 对完成题的每种成本分别报告已计量数、缺失数、中位数和范围。无测量时保留 null。批量调用无法分题时只记在 note。比较前对齐任务、权限、工具和预算。不要据单题宣称全面领先，图表和事实核验另用真实报告验收。
