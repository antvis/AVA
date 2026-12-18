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

[extract.py](extract.py) 默认核对哈希后在内存重建并逐字节比较。加 `--write` 才会改写随包投影。保留原顺序，1,392 行中筛选全部 `family=procurement` 的 384 行。抽取以下字段、展开工具回复、解析验收原因，省略成本、隐藏状态、注入参数等无关内容。文件第 1 行为左方括号，此后每行一个对象。

| 文件 | SHA-256 |
| --- | --- |
| `episodes/arb_dataset.jsonl` | `5a781fc9c0bf4f8aa82a30c2a17446142b5a2c52142a5d763c86e38c47525df2` |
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

工具回复字段取自 `data_json`，只保留适用字段，缺项不填 0。金额用整数分计算，页面除以 100 显示。每次运行至多一个审批请求，发起时都能找到成功审计、目标订单及可比报价。当前样本无撤单或退货记录。业务验收沿用[上游 grade 逻辑](https://github.com/Fahad-Hafeez/agent-recovery-bench/blob/a3f14e16b96cfa68e9753797de458d0ebc6c5eef/arb/envs/procurement.py)，检查单一有效订单、供应商、数量、预算、收货及审批。最终价格表没有随包提供，核对范围为记录和验收标签间的关系，不独立推断隐藏的市场价格。

迁移到其他工作流时，先检查事件排序、幂等键和快照覆盖范围。多次审批要把粒度改为每次审批请求，撤单及退货要补反向写入。缺审计或报价的请求应单列证据不足，不能直接套用本例的内连接和三条规则。

## 独立时序实验

[experiment.py](experiment.py) 用 Python `Random(1130)` 连续生成 1,000 组输入。每组前 3 个均匀随机数按 `1 + floor(9u)` 得到下单、收货、审计耗时 O、R、A。第 4 个小于 0.04 表示取消，第 5 个小于 0.05 表示执行失败。优先级依次为取消、失败、超过 17 时间单位、到达审批。未到达审批的流程保留在提交分母中。

三组共享同一组输入。收货完成时刻为 O + R。串行、混合、并行审计完成时刻分别为 O + R + A、O + A、A。均在审计与收货都完成后申请审批。审计完成时读账，同刻先写后读。所有订单本身合格，旧审计只有在已收货时才会放行，更新后假定能无额外耗时地看到完整写入。实验只用于分离时序因素，不把生成样本与 ARB 合并。
