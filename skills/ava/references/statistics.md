# 统计复验

描述已覆盖的历史全集时直接报告分子、分母、效应和覆盖。若要把观察推广到其他样本、未来或干预结果，先明确需要区分的解释。分析前固定独立单位、比较方向、主指标、对照、最低有用差异、样本量或停止规则。优先用未参与筛选的批次。

## 先判断数据是否支持推断

| 数据或问题 | 有区分力的复验 |
| --- | --- |
| 两组互斥，每人独立、一次二元结果 | 按[独立二项率](methods/statistics/binary-rates.md#独立二项率)核对率差和区间。先确认观察窗成熟，分母一致且组内有共同的概率模型。小样本或零成功时同时列原始计数，区间为近似值 |
| 同一人前后、设备重复、学校整群分配 | 二元配对看发生改变的两类人数，按配对做 McNemar 检验或按对重采样。整群设计按分配单位分析，按群重采样时保留群内全部记录。独立群过少时披露局限 |
| 观察性差异与干预收益 | 先核实谁能被干预、暴露前难度和共同支持。标准化后差距消失就收窄解释。随机试验核对分配比例、失访和污染，按原分组估计。差分中的差分要评估平行趋势、提前反应和同期冲击，用干预前的假日期检验解释 |
| 连续跟踪或预测 | 特征和标签均按当时可见性切分。滚动起点回测，训练标签必须已成熟，比较同预测跨度的季节性基线。报告分窗误差和预测区间覆盖。相关时段用时间块复验。重复查看同一试验需预定序贯设计 |

多次尝试后只保留胜出对象，会夸大估计。先冻结名单，再在独立样本比较。若缺少独立样本，明确探索性质。列出所有同一决策下尝试的指标、群体和窗口。多重校正无法修复选择偏差、混杂和数据泄漏。

二元结果的输入、区间计算、待定边界与报告示例见[二元率与率差](methods/statistics/binary-rates.md)。选择对象时还需区分发现和复验样本。

## 冻结名单复验

要从多个候选中选出值得继续跟进的对象，先把主张写成可检验的差异。区分“对先前的高值对象再测一次”和“同一规则能选出新的高值对象”。前者应跟踪原对象，后者应在未见过的独立主体上复验。不要分别取两期前列再比较。

下面的 DuckDB 查询用于第二种情形。每个主体只有一次二元结果，按预先确定的规则与互斥补集比较。用已有表或 CTE 准备两份输入。

- `units(unit_id, held_out, group_key, success)` 是完整合格名单。held_out 和 success 为布尔值，原始编码先验证取值再转换。先按独立主体切分，只用 held_out 为假的部分筛选。组键与规则名采用相同类型，保留有意义的前导零。
- `frozen(segment, minimum_support)` 是查留出结果前固定的规则名和留出两侧的最小分母。示例以组名相等定义命中。复合条件可将已冻结的参数加入 frozen，替换 hit 表达式。规则只能依赖当时已知的属性。未入选的对象也保留在 units 中参与补集。

```sql
WITH classified AS (
  SELECT f.segment, f.minimum_support, u.unit_id, u.held_out, u.success,
         CASE WHEN typeof(u.group_key) = typeof(f.segment)
              THEN u.group_key::VARCHAR = f.segment::VARCHAR END AS hit
  FROM frozen f CROSS JOIN units u
), counts AS (
  SELECT segment, minimum_support,
         count(*) FILTER (WHERE NOT held_out AND hit AND success) AS discovery_successes,
         count(*) FILTER (WHERE NOT held_out AND hit) AS discovery_n,
         count(*) FILTER (WHERE NOT held_out AND NOT hit AND success) AS discovery_reference_successes,
         count(*) FILTER (WHERE NOT held_out AND NOT hit) AS discovery_reference_n,
         count(*) FILTER (WHERE held_out AND hit AND success) AS successes,
         count(*) FILTER (WHERE held_out AND hit) AS eligible,
         count(*) FILTER (WHERE held_out AND NOT hit AND success) AS reference_successes,
         count(*) FILTER (WHERE held_out AND NOT hit) AS reference_eligible,
         count(*) = count(DISTINCT unit_id) AND count(*) = count(held_out)
           AND count(*) = count(success) AND count(*) = count(hit)
           AND bool_and(typeof(held_out) = 'BOOLEAN' AND typeof(success) = 'BOOLEAN'
                        AND typeof(hit) = 'BOOLEAN') AS complete
  FROM classified GROUP BY segment, minimum_support
)
SELECT * EXCLUDE (complete),
       (complete AND (SELECT count(*) = count(DISTINCT segment) FROM frozen)
          AND discovery_n > 0 AND discovery_reference_n > 0
          AND minimum_support > 0 AND isfinite(minimum_support)
          AND floor(minimum_support) = minimum_support) IS TRUE AS ok_split,
       eligible >= minimum_support AND reference_eligible >= minimum_support AS sufficient_screening_support,
       100.0 * (discovery_successes::HUGEINT * discovery_reference_n
              - discovery_reference_successes::HUGEINT * discovery_n)
         / NULLIF(discovery_n::HUGEINT * discovery_reference_n, 0) AS discovery_gap_pp
FROM counts ORDER BY segment
```

将来源的 `statistics.mode` 设为 `independent`，`familySize` 取冻结名单长度。按 segment 对照 discovery_gap_pp 与留出的 differencePP、区间和支持量。验证未命中和支持不足的规则仍占原比较名额。若留出前已看过结果，无法靠 ok_split 恢复独立性。核对切分日期、主体归属与冻结记录，禁止把同一主体换个编号后跨集使用。候选规则重叠时不能相加估计收益。
