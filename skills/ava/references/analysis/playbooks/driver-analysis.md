# 驱动因素

明确目标、观察期限与候选因素的可用时间。先判断问题属于指标恒等式的分解还是观察关联。

1. 恒等式用[因素拆解](references/analysis/methods/contribution/factor-decomposition.md)。关联在同一分析单位和样本范围内对齐因素与结果；审查重复实体、缺配对、未来信息和直接包含结果的字段。
2. 限定少量候选，先用[相关矩阵](references/analysis/methods/association/correlation-matrix.md)看目标配对的支持和冗余。用[非线性关联](references/analysis/methods/association/nonlinear-association.md)判断饱和、门槛或离群。不同规模实体的计数同向时，比对类内占比或单位规模指标，并检查份额构成自身带来的关系。
3. 选择具有业务意义的层，用[分层关联](references/analysis/methods/association/stratified-association.md)看关系能否复现。二元比较可查[辛普森悖论](references/analysis/methods/association/simpsons-paradox.md)，明确覆盖和共同支持。分层变量需在业务机制上有解释，审查是否由暴露或结果决定。
4. 独立数据验证候选及形状。仅有观察关联时交代可能的混杂、反向关系和适用范围。要预测或估计因果影响时需相应的留出方案、实验或经过论证的识别设计。

交付方向、量级、样本与范围、关键反例和下一个可检验假设。图表可用同轴分层散点、相关矩阵或分箱概况，区分观察值与线索。
