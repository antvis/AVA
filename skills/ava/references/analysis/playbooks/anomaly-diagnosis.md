# 异常诊断

区分偏离是否罕见、持续多久和业务影响多大。判断异常前先确保数据和参照可比。

1. 查数据新鲜度、覆盖、截止时点、时区、口径变化、节假日和促销，分别看分子与分母。用[持续趋势](references/analysis/methods/trend/sustained-trend.md)了解已有方向。采集问题足以解释时，先交付覆盖发现。
2. 用仅依赖历史的[动态基线](references/analysis/methods/anomaly/dynamic-baseline.md)筛查，传实际值、同单位参考和有支持的标志给[持续异常](references/analysis/methods/anomaly/persistent-anomaly.md)。保留关键单日冲击、缺期、历史不足和没有达标的情况。
3. 在事件期选择相容、互斥的网格，用[多维异常](references/analysis/methods/anomaly/multidimensional-anomaly.md)找主要带符号差与绝对偏离。重要格子在覆盖足够时按[递归下钻](references/analysis/methods/contribution/recursive-drilldown.md)进一步查。
4. 用[异常影响量](references/analysis/methods/anomaly/anomaly-impact.md)核对同日期、同范围的实际与基准。分别给净差、缺口、超出和正向抵消。缺口份额以全事件的缺口总量为分母。比率同时给分母，或按同一有效人群换算成功数。优先级依赖基线时试另一套合理基线。

交付日期、参照区间、持续期、受影响分组与单位。图表可用实际／基线折线、区段标注、带符号条形或带覆盖与支持量的表。历史参考不足时说明观测变化和所缺证据；基线相对差仍是描述，因果损失需独立验证。
