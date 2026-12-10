# 深度分析

按问题和数据形态选分析路径。分析计划可以只列「要回答什么、第一次查什么、结果怎样会改变下一步」。先读适用的分析路径，再读实际会用到的方法。

## 分析前体检

| 检查 | 对分析有影响时的处理 |
| --- | --- |
| 文件和类型 | 确认工作表、表头、分隔符、日期顺序与时区。检查百分号、千位符、欧洲小数格式、科学计数、混合单位、编码及带前导零的键。明确哪些被转成空值，必要时保留原值供复核。 |
| 行粒度与实体 | 找稳定标识与唯一键，区分交易、明细项、实体 × 时间、不同来源与不同发布版本。重复先辨别是多条真实事件、重复导入还是关联放大。实体改名按可靠 ID 归并，别名与展示名分开。 |
| 汇总与分类 | 用标识和分层文档确认总计、互斥小计、层级交叠及「其他／未知」。分别查各期每套分区能否对账；总计、分区和明细独立参与适合的计算。检查关联基数、行数前后差异和未匹配项。 |
| 缺失与覆盖 | 分开观测零、已确认未发生、未知和不适用；计算空值、可用对数、分母和缺失期，不把未知补成零。识别期中截断、补报、右删失、节假日或星期构成差异。 |
| 量级与构成 | 核对单位、币种、异常占位、符号、计数的可加性和集中度。可疑值先用原始记录、上下文或同类分布验证。清洗改变结论时，记录规则、影响行数及其对关键数值的影响。 |
| 可比性 | 写明按哪个业务时点归期、来源为何包含这批记录、有哪些人或期没被选入。缺少代表性、历史基线、完整对照或分母时，在该问题上收窄判断。 |

用 `ava schema`、[按需统计和只读查询](references/queries.md)验证风险。样本可用于理解字段，整体结论需在完整适用范围计算。已验证的变换用 SQL 中间结果或工作区可复现步骤保存。

## 选择分析路径

| 问题 | 首个决策 | 参考 |
| --- | --- | --- |
| 这份数据值得看什么？ | 有无可比较的时间、维度和观测 | [主动洞察](references/analysis/playbooks/insight-discovery.md) |
| 变化由哪些部分贡献？ | 确认总变化与指标能否分解 | [变化归因](references/analysis/playbooks/change-attribution.md) |
| 这几天是否异常？ | 数据齐不齐，基线是否可比 | [异常诊断](references/analysis/playbooks/anomaly-diagnosis.md) |
| 哪里还有改进空间？ | 判断目标、合格规模和可比较基准 | [机会发现](references/analysis/playbooks/opportunity-discovery.md) |
| 哪些群体需要关注？ | 确认结果指标与群体定义 | [群体发现](references/analysis/playbooks/segment-discovery.md) |
| 什么因素与结果有关？ | 区分指标恒等式与观察关联 | [驱动因素](references/analysis/playbooks/driver-analysis.md) |

## 从全貌推进到含义

| 层次 | 优先问什么 | 适用时怎么验证 |
| --- | --- | --- |
| 全貌 | 有多大，方向如何，速度在变吗？ | 对齐起止期和粒度，分开规模、增量、增速。长时序同时看峰值、谷值、最新值及谷底后是否回升。用完整序列核对「一直」「首次」。 |
| 结构 | 哪些部分构成整体？构成是否改变？ | 对比首末期和有意义的近期，先明确共同分母。检查头部占比、集中度、长尾、关键维度及未知类别。 |
| 归因 | 变化主要来自哪里？每一部分起什么作用？ | 独立算总变化，再在互斥全集上算带符号贡献、正向抵消和残差。需要解释来源迁移时比较全期与近期，再定位组内实体；比率分解检查组内变化与权重迁移，并列出支持范围。 |
| 转折与异常 | 何时改变，冲击有多大，是一次性还是持续？ | 列出基线、实际值、偏离量、持续长度和影响范围。检查不完整期、口径切换、季节与录入问题；跨越事件使用对齐的逐期观测。 |
| 个体 | 哪些对象解释了主线，谁是例外？ | 从已定位的组分层下钻，看贡献、排名变化、回升、反向个体。排名须排除不合格行，写明门槛、并列和缺失规则。 |
| 含义 | 对业务意味着什么，什么还需要验证？ | 给出受影响群体、可行动的下一步。做预估时明示基准、区间和假设，回测与朴素参考对照；只把观测范围内的变化写成事实。 |

按问题决定起点与终点。探查长时序或完整报告时，先看全貌，再尝试用适用的结构和归因解释重要变化。直接回答异常可以从可比基线切入。选取候选发现时兼顾绝对影响、覆盖人数、稳定性、相关性和反例；小基数百分比、事后挑组、单窗巧合需要复核。补算优先解决会影响主线的疑问，其余保留为下一步。

### 特殊数据形态和场景

- **实体 × 时间面板**。先对齐时期和覆盖。存量（人口、余额、库存）比较端点，同一实体的多个时期不可当作可加流量。独立计算整体、分区及有代表性的实体。全期与近期贡献的窗口分别说明；各套分区各自核对，不把不同划分叠加。
- **实体 × 类别的截面宽表**。需要时在 SQL 转成长表，同时保留原地标识和类别定义。先算实体总量、类别集中度和行内占比，再比较画像或按规模分档。区分组内等权平均占比与合并分子／分母后的占比。总量之间同向时，检查是否只是大实体每一类都多；份额之和固定带来的此消彼长也不能当成行为关联。
- **价格、指数和净值**。按共同可交易窗口比较，核对基准、币种和复权／分红。相对走势用同基期指数，联动用同期收益率；分别说明收益、波动、最大回撤、收复时间。以原序列价格复算高低点，未知复权或缺失交易日作为局限。
- **漏斗、留存、流失与生存**。按合格人群、事件顺序、观察截止点和归因窗计算；同龄同期群才可比，未成熟批次标记或排除。存在删失时保留事件与随访状态，只有可复现的计算才作生存估计。
- **实验与评测**。按样本、配置、重复试验和指标方向对齐；有配对时优先同样本比较，报告覆盖、效应量和不确定性。大批比较需考虑多重检验，类别失衡时分层给结果。
- **台账与业务流水**。先按账单、支付、合同或采购粒度定义金额、退款、作废、状态和日期；规则命中是待核事项。复核币种、金额比例和异常记录，说明筛选、排除与敏感性结果。
- **统计、分群、关联和预测**。分布偏斜时看中位数、分位数与长尾；检查趋势分解的历史长度、聚类对尺度和参数的敏感性、线性／等级关系的差异及离群点影响。先确定假设、检验单位、有效样本和验证集，再用可复现的方法。计算过程可在合适的运行环境补充，保留依赖、输入与结果；当前 AVA CLI 的通用执行入口使用只读 SQL。
- **决策和情景**。现实缺口、假定改善和已证实效果分别交代。假设与基准公开，按可触达人群和可比成本测算。对重叠机会先确定归属，避免相加后重复计量。

## 分析方法

方法文档包含适用范围、数据要求、DuckDB 查询、GPT-Vis 配置、解读及边界。把 `{{source_relation}}` 换成 `ava schema` 所列完整 `tableReference` 或已限定范围的只读子查询，绑定字段和 `params` 中的值，保留逻辑别名。切换引擎时相应改写语法。只读执行前确认占位符都已绑定、比较窗口完整、关联基数符合预期。阈值、最小支持与窗口属于任务设定，示例值仅用于演示。

| 方法 | 方法 | 方法 |
| --- | --- | --- |
| [显著变化](references/analysis/methods/trend/significant-change.md) | [持续趋势](references/analysis/methods/trend/sustained-trend.md) | [趋势分化](references/analysis/methods/trend/trend-divergence.md) |
| [变点](references/analysis/methods/trend/change-point.md) | [变化贡献](references/analysis/methods/contribution/change-contribution.md) | [多维贡献](references/analysis/methods/contribution/multidimensional-contribution.md) |
| [递归下钻](references/analysis/methods/contribution/recursive-drilldown.md) | [因素拆解](references/analysis/methods/contribution/factor-decomposition.md) | [结构效应](references/analysis/methods/contribution/structural-effect.md) |
| [新增、流失与存续](references/analysis/methods/contribution/entry-exit-decomposition.md) | [帕累托](references/analysis/methods/distribution/pareto.md) | [集中度](references/analysis/methods/distribution/concentration.md) |
| [长尾价值](references/analysis/methods/distribution/long-tail.md) | [分布特征](references/analysis/methods/distribution/distribution-pattern.md) | [动态基线](references/analysis/methods/anomaly/dynamic-baseline.md) |
| [持续异常](references/analysis/methods/anomaly/persistent-anomaly.md) | [多维异常](references/analysis/methods/anomaly/multidimensional-anomaly.md) | [异常影响](references/analysis/methods/anomaly/anomaly-impact.md) |
| [四象限](references/analysis/methods/opportunity/quadrant-analysis.md) | [对标缺口](references/analysis/methods/opportunity/benchmark-gap.md) | [投入产出效率](references/analysis/methods/opportunity/input-output-efficiency.md) |
| [漏斗瓶颈](references/analysis/methods/opportunity/funnel-bottleneck.md) | [子群体发现](references/analysis/methods/segment/subgroup-discovery.md) | [群体提升幅度](references/analysis/methods/segment/segment-lift.md) |
| [群体稳定性](references/analysis/methods/segment/segment-stability.md) | [相关矩阵](references/analysis/methods/association/correlation-matrix.md) | [非线性关联](references/analysis/methods/association/nonlinear-association.md) |
| [分层关联](references/analysis/methods/association/stratified-association.md) | [辛普森悖论](references/analysis/methods/association/simpsons-paradox.md) | [机会影响情景](references/analysis/methods/scenario/opportunity-impact.md) |
