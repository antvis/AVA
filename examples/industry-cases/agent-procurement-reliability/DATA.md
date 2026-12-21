# 数据来源、字典与复用范围

## 可公开内容

Fahad Hafeez (2026), *Agent Recovery Bench: Measuring Whether Failures Are Detected Early and Repaired Reliably in Tool-Using and Multi-Agent Workflows*. [数据卡](https://huggingface.co/datasets/fahadhafeezofficial/agent-recovery-bench) · [上游项目及引用说明](https://github.com/Fahad-Hafeez/agent-recovery-bench) · [数据许可全文](data/LICENSE)

上游明确以 MIT 许可发布数据和实验环境。随包数据、查询、图表、离线页及本案例说明可供 AVA 官网展示和下载。转发数据或其主要部分时请保留 `Copyright (c) 2026 ARB authors` 和 [MIT 许可全文](data/LICENSE)。离线页的「数据与方法」已内嵌该许可。展示时请保留上述来源及下方加工说明。

数据是公开的确定性仿真实验，角色由脚本控制。只选 `episodes` 的采购任务，不混入另行发布的 `llm` 配置。`model_based` 指基准中的恢复策略，不能据此比较大语言模型。无真实客户、采购合同或真实支出。

## 如何从上游重建

冻结版本 `55bde3bd6734424ee85c6e12c1c96edb027afd3b`。从[原始 JSONL](https://huggingface.co/datasets/fahadhafeezofficial/agent-recovery-bench/resolve/55bde3bd6734424ee85c6e12c1c96edb027afd3b/episodes/arb_dataset.jsonl) 下载文件至案例目录外，保留原始字节。常规验证仅需随包数据。

```sh
python extract.py /path/to/arb_dataset.jsonl
```

[extract.py](extract.py) 默认核对哈希后在内存重建并逐字节比较。加 `--write` 才会改写随包投影。保留原顺序，1,392 行中筛选全部 `family=procurement` 的 384 行。抽取以下字段、展开工具回复、解析验收原因，审批表省略成本、隐藏状态及注入参数。另将 meta.env_task_json 中每个任务的初始报价表与并发参数保存在 data/markets.json，12 个任务各一项。它只供事后评分使用。文件第 1 行为左方括号，此后每行一个对象。

| 文件 | SHA-256 |
| --- | --- |
| `episodes/arb_dataset.jsonl` | `5a781fc9c0bf4f8aa82a30c2a17446142b5a2c52142a5d763c86e38c47525df2` |
| `data/markets.json` | `167a1b900962579faf7a01e7ca2499c2eabc9190d7cb6baf8b43aea142079404` |
| `data/episodes.json` | `4c140f42c4e1676b5426b77046cb4c725a9e6f4084a7ddb970605dbf50662272` |

## 分析单位

`episode_id` 唯一标识一次运行。12 个 `task_id` 各有无注入及七类故障共八种情形，每种情形分别运行四种恢复策略，共 384 次，内含 5,262 次调用。对照时按任务和故障配对，不能把 384 行视作 384 个相互独立的采购需求。保留失败、未审批及未注入故障的运行。

| 层次 | 字段 | 含义 |
| --- | --- | --- |
| 运行 | `task_id, policy, split` | 任务、原恢复策略、上游分组。`train` 和 `test_id` 分别为 A/B 模板的 cfg1、cfg6，`test_ood` 为模板 C |
| 事后信息 | `fault, claimed, passed, violations` | 注入类型、系统自报、环境验收、验收失败原因。后三项取自 `outcome`，四项均不得作为审批特征 |
| 调用 | `steps[].idx, agent, tool, ok, error_code` | 从 0 递增的调用序号、角色、工具、执行状态和错误码。未执行的调用没有记录 |
| 消息 | `to, delivered` | 收件角色与送达状态，工具成功仍可能未送达 |
| 报价 | `supplier, unit_price_cents, available, revision` | 供应商、分/件、可供数量、观测版本。查询不使用未来报价，同一版本也可能有矛盾观测 |
| 写入 | `po_id, qty, supplier, unit_price_cents` | 成功建单返回的订单号、件数、供应商及成交单价。收货回复返回订单号和件数 |
| 审计 | `n_active_pos, spend_cents, budget_cents, within_budget, received_qty, demand` | 审计当时有效订单数、总金额和预算（分）、是否在预算内、已收件数和需求件数 |
| 审批 | `target_po` | 从申请参数 `args_json.po_id` 取得目标单号。审批响应不参与判断 |

工具回复字段取自 `data_json`，只保留适用字段，缺项不填 0。金额用整数分计算，页面除以 100 显示。每次运行至多一个审批请求，发起时都能找到成功审计、目标订单及可比报价。当前样本无撤单或退货记录。业务验收沿用[上游 grade 逻辑](https://github.com/Fahad-Hafeez/agent-recovery-bench/blob/a3f14e16b96cfa68e9753797de458d0ebc6c5eef/arb/envs/procurement.py)，检查单一有效订单、供应商、数量、预算、收货及审批。最终价格表由初始市场和确定性调价函数重建。重建结果只用于事后核对。

迁移到其他工作流时，先检查事件排序、幂等键和快照覆盖范围。多次审批要把粒度改为每次审批请求，撤单及退货要补反向写入。缺审计或报价的请求应单列证据不足，不能直接套用本例的内连接和三条规则。

## 独立时序实验

[experiment.py](experiment.py) 用 Python `Random(1130)` 连续生成 1,000 组输入。每组前 3 个均匀随机数按 `1 + floor(9u)` 得到下单、收货、审计耗时 O、R、A。第 4 个小于 0.04 表示取消，第 5 个小于 0.05 表示执行失败。优先级依次为取消、失败、超过 17 时间单位、到达审批。未到达审批的流程保留在提交分母中。

三组共享同一组输入。收货完成时刻为 O + R。串行、混合、并行审计完成时刻分别为 O + R + A、O + A、A。均在审计与收货都完成后申请审批。审计完成时读账，同刻先写后读。所有订单本身合格，旧审计只有在已收货时才会放行，更新后假定能无额外耗时地看到完整写入。实验只用于分离时序因素，不把生成样本与 ARB 合并。

## 两个计分时点

[市场配置](data/markets.json) 取自同一份原始 JSONL 的任务元数据，键是 task_id。每个供应商有初始单价、供货量和交期 lead_days。交期仅在价格并列时参与排序。成交单价取审批目标单号对应的成功 `create_po` 回执。验收时最低市价取最后一次调价后所有供应商单价的最小值。市场调价不回写订单金额。

`build/evaluation.json` 中的 `po_unit_cents`、`po_qty` 和 `final_min_cents` 分别为目标订单成交单价、数量和验收时最低市价。筛选 `quote_hold = false` 且 `passed = false` 可核对 10 次漏判。用（成交单价 − 验收时最低市价）× 数量得到跨时点总价差，负数表示目标订单金额低于参照。多张有效订单时也只算审批目标单。数据没有付款流水，价差不能作为实际损益。

1. [SQL 03](queries/03-replay.sql) 只连接运行表。审批前按 idx 截断。用于样本加权的 pattern_id 取相同目标单号和相同有序审批前事件组里的最小 episode_id。该键包含失败调用，不参与规则选择。三种判断、首次报价对照及分组键先与 Python 对照，再做未来信息扰动检查。
2. 此后 [evaluation.py](evaluation.py) 才打开市场文件。按[上游种子算法](https://github.com/Fahad-Hafeez/agent-recovery-bench/blob/a3f14e16b96cfa68e9753797de458d0ebc6c5eef/arb/envs/base.py#L169-L173)，每一步用 procurement-bg、任务名、从零开始的步号生成固定种子。以 concurrency / 2 的概率在按名称排序的供应商中均匀抽一家，单价等概率改变 −9、+9 或 +15 分，最低 5 分。算法对应上游 [background_step](https://github.com/Fahad-Hafeez/agent-recovery-bench/blob/a3f14e16b96cfa68e9753797de458d0ebc6c5eef/arb/envs/procurement.py#L367-L384)，沿用随包 MIT 许可。
3. 本批有审批的运行均以成功批准结束，没有触发循环中止。步号 t 执行前的市场是 prices[t]，执行后允许调价到 prices[t+1]。固定计分读取 prices[cut]，最终计分读取 prices[cut+1]。通过两个时点的最低价供应商与订单是否合规分别计算标签。先逐笔检查原始最终验收及供应商违规原因，再用 [SQL 08](queries/08-scoring.sql) 按规则、样本权重和时点汇总。市场重建是基于此版本仿真器的解释，并非直接观测或真实干预。
4. [SQL 09](queries/09-evidence.sql) 分别统计审计执行者、后续写入、消息丢失和询价记录。审核角色从未自行询价。原始 JSONL 中采购发给审核的 200 条消息只含订单号，抽取时验证这一前提。共享订单写入只能说明成交价，不能证明其他供应商的报价。

## 独立报价压力实验

[生成器](experiment.py) 将 180、191、209 分的六种排列分给 A、B、C，依次选择三家作为订单供应商。三家都能足量供货，订单和收货始终合格。表中 chosen 为从 1 起算的供应商位置。首次询价覆盖三家，采购仅重询已选的一家。

- noise 只在重询时给该读数加 −15、0 或 +15 分，6 × 3 × 3 = 54 个组合。真实市价不变。
- before 在首次询价和重询之间，让每家的市价独立改变 −15、0 或 +15 分，共 6 × 3 × 27 = 486 个组合。
- after 对相同的 486 个组合，把这次市价变动延迟至批准之后。初始、审批前、最终市场分别为 initial、at_request、final。

[SQL 10](queries/10-stress.sql) 将固定选 A、首次报价、各家末次报价、无误差同步询价四种检查与同一个最终最低价标准比较。同步询价假设无额外延迟。全部枚举等权，没有估计市场概率。三组只用于检验失效条件，不与公开样本或时序实验合并。
