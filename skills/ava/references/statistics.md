# 统计复验

描述已覆盖的历史全集时直接报告分子、分母、效应和覆盖。若要把观察推广到其他样本、未来或干预结果，先明确需要区分的解释。分析前固定独立单位、比较方向、主指标、对照、最低有用差异、样本量或停止规则。优先用未参与筛选的批次。

## 先判断数据是否支持推断

| 数据或问题 | 有区分力的复验 |
| --- | --- |
| 两组互斥，每人独立、一次二元结果 | 用下方算子核对率差和区间。先确认观察窗成熟，分母一致且组内有共同的概率模型。小样本或零成功时同时列原始计数，区间为近似值 |
| 同一人前后、设备重复、学校整群分配 | 二元配对看发生改变的两类人数，按配对做 McNemar 检验或按对重采样。整群设计按分配单位分析，按群重采样时保留群内全部记录。独立群过少时披露局限 |
| 观察性差异与干预收益 | 先核实谁能被干预、暴露前难度和共同支持。标准化后差距消失就收窄解释。随机试验核对分配比例、失访和污染，按原分组估计。差分中的差分要评估平行趋势、提前反应和同期冲击，用干预前的假日期检验解释 |
| 连续跟踪或预测 | 特征和标签均按当时可见性切分。滚动起点回测，训练标签必须已成熟，比较同预测跨度的季节性基线。报告分窗误差和预测区间覆盖。相关时段用时间块复验。重复查看同一试验需预定序贯设计 |

多次尝试后只保留胜出对象，会夸大估计。先冻结名单，再在独立样本比较。若缺少独立样本，明确探索性质。列出所有同一决策下尝试的指标、群体和窗口。多重校正无法修复选择偏差、混杂和数据泄漏。

## 独立二项率

使用带通过的布尔 `ok_*` 检查的 AVA 查询结果。每行 `segment` 唯一，保留整数计数。配对、加权、重复观测、组与含自身的总体比较均不适用。

```sh
node "$S/statistics.mjs" rate rates.json
node "$S/statistics.mjs" independent rates.json 2 5
node "$S/statistics.mjs" lift lift.json 3
```

- `rate` 读取 successes、eligible，给出成功率及 [Wilson 区间](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm)，单位为 %。
- `independent` 另读 reference_successes、reference_eligible。各行分别计算本组减参照组的率差和 [Newcombe 区间](https://www.statsmodels.org/stable/generated/statsmodels.stats.proportion.confint_proportions_2indep.html)，单位为百分点。`lift` 直接使用[群体提升](methods/segment/segment-lift.md)完整结果，参照为该组以外所有人。
- 后两种命令中，结果文件后第一个参数为预先确定的比较总数。必须与输入行数一致，保留未达标的比较。第二个可选参数为业务差异门槛，5 表示 5 个百分点。区间完全高于门槛时 `intervalVsMinimum` 为 above，完全低于时为 below，接触或跨过门槛时为 overlaps。缺少门槛时留空。
- 区间均为逐项双侧 95%，不保证所有比较同时覆盖。`fisherP` 按固定边际计算[双侧 Fisher 精确检验](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.fisher_exact.html)，`holmP` 按全部计划比较做 [Holm 校正](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/p.adjust.html)。两者检验零差异，与业务门槛分开解读。检验和近似区间可能给出不同信号。需要对多组门槛作确认性判断时另算同时区间。
- 分母为零时返回 no_denominator。事先定义的 sufficient_screening_support 为 false 时返回 insufficient_support，保留观察差，停止区间与检验。极端尾概率下溢或单表递推超过百万个权重时返回 test_unavailable，区间仍可读，勿把缺失 p 值当作 0。estimated 只表示已计算。

## 可执行示例

两项预定比较共用一个独立对照。假设每组至少 10 人，业务关心 5 个百分点的提升。将以下 DuckDB 查询保存为 rates.sql。正式使用时将样例替换为合格实体明细。

```sql
WITH outcomes AS (
  SELECT id, CASE WHEN id <= 500 THEN 'A' WHEN id = 501 THEN 'B' ELSE 'C' END AS segment,
         id <= 300 OR id BETWEEN 501 AND 751 AS success
  FROM range(1, 1002) t(id)
), counts AS (
  SELECT segment, count(*) AS eligible, count(*) FILTER (WHERE success) AS successes
  FROM outcomes GROUP BY segment
)
SELECT g.*, c.successes AS reference_successes, c.eligible AS reference_eligible,
       g.eligible >= 10 AND c.eligible >= 10 AS sufficient_screening_support,
       (SELECT count(*) = count(DISTINCT id) AND count(*) = count(success)
               AND count(*) = count(segment) FROM outcomes) AS ok_units
FROM counts g CROSS JOIN counts c
WHERE g.segment <> 'C' AND c.segment = 'C' ORDER BY g.segment
```

```sh
node "$S/evidence.mjs" query "$id" --dsl rates.sql --source cohort --evidence proof > rates.json
node "$S/statistics.mjs" independent rates.json 2 5 > intervals.json
```

A 组 300/500 对 250/500，观察差 +10 个百分点，95% 区间约 +3.83 至 +16.06 个百分点。Holm 校正后 p 约 0.00365，仍无法确认超过 5 个百分点。B 组 1/1，保留样本量，不作优先推荐。来源查询有 queryId 时，结果用 sourceQueryId 回指。报告使用[统计复验视图](reports.md#统计复验)从留存计数重算，保留区间、对照和样本资格。

## 结果尚未齐全

先确认分母已经锁定，每个单位至多贡献一次成功，两侧的待定结果可以独立取到极端。已结算者的成功率回答的是另一个问题。保留原分组，在 independent 的计数上另列 pending、reference_pending。它们计入各自的 eligible，均不计入已确认的 successes。检查人数守恒、已知失败非负、无人跨组，再运行以下命令。

```sh
node "$S/statistics.mjs" bounds counts.json 1 8
```

1 为计划比较数，8 为至少提升的百分点。若本组 100 人中已有 40 次成功、10 人待定，参照 100 人中已有 36 次成功、6 人待定，最终差在 −2 到 +14 个百分点之间。参照再成功 k 人，本组需再成功至少 4+k 人。分母不等时，按目标差和最终参照率算所需本组成功总数，向上取整后减去已成功数，下限为零。

- lowerPP、upperPP 是本批可能范围。guaranteed 表示下界已达标，impossible 表示上界仍不足，unresolved 表示需补结果。等于门槛算达标。
- requiredIfNone、requiredIfAll 分别为参照待定全部失败、全部成功时本组所需新增成功数。null 表示该情景剩余人数不足。切换门槛时[复用原计数](reports.md#追问与修订)。
- 这是本批的算术边界，不带置信水平。推广到新批次需另做统计复验。分母也会变、两组共享同一结果或存在总名额限制时，联合枚举可行状态，不能简单拼接各组极值。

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

用 `statistics.mjs independent` 处理完整结果，比较数取冻结名单长度。按 segment 对照 discovery_gap_pp 与留出的 differencePP、区间和支持量。验证未命中和支持不足的规则仍占原比较名额。若留出前已看过结果，无法靠 ok_split 恢复独立性。核对切分日期、主体归属与冻结记录，禁止把同一主体换个编号后跨集使用。候选规则重叠时不能相加估计收益。
