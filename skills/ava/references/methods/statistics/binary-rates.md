# 二元率与率差

[脚本方法](binary-rates.mjs)读取每组成功数与合格数，计算率、率差、区间或固定分母下的待定结果边界。先按[研究设计](../../statistics.md)判断独立性与比较范围。

## 独立二项率

使用 AVA 查询返回的原始计数。结果如有 `ok_*` 检查，须全部通过。每行 `segment` 唯一，保留整数计数。配对、加权、重复观测、组与含自身的总体比较均不适用。

将计算方式写入参数文件的 mode。报告中把同一个参数对象放在来源的 statistics 下。

- `rate` 读取 successes、eligible，给出成功率及 [Wilson 区间](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm)，单位为 %。
- `independent` 另读 reference_successes、reference_eligible。各行分别计算本组减参照组的率差和 [Newcombe 区间](https://www.statsmodels.org/stable/generated/statsmodels.stats.proportion.confint_proportions_2indep.html)，单位为百分点。`lift` 直接使用[群体提升](../segment/segment-lift.md)完整结果，参照为该组以外所有人。
- `independent` 和 `lift` 的 `familySize` 填预先确定的比较总数，必须与输入行数一致，保留未达标的比较。可选的 `minimumPP` 表示业务差异门槛，5 表示 5 个百分点。区间完全高于门槛时 `intervalVsMinimum` 为 above，完全低于时为 below，接触或跨过门槛时为 overlaps。缺少门槛时留空。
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
printf '%s\n' '{"mode":"independent","familySize":2,"minimumPP":5}' > params.json
node "$S/method.mjs" statistics/binary-rates params.json --input rates.json
```

将[统计复验示例](#报告映射)中的 Q 换为 rates.json 的 queryId，保留 `"familySize":2,"minimumPP":5`。A 组 300/500 对 250/500，观察差 +10 个百分点，95% 区间约 +3.83 至 +16.06 个百分点。Holm 校正后 p 约 0.00365，仍无法确认超过 5 个百分点。B 组 1/1，保留样本量，不作优先推荐。

## 结果尚未齐全

先确认分母已经锁定，每个单位至多贡献一次成功，两侧的待定结果可以独立取到极端。已结算者的成功率回答的是另一个问题。保留原分组，在 independent 的计数上另列 pending、reference_pending。它们计入各自的 eligible，均不计入已确认的 successes。检查人数守恒、已知失败非负、无人跨组。

例如只比较一次，要求至少提升 8 个百分点，在来源中设置 `"statistics":{"mode":"bounds","familySize":1,"minimumPP":8}`。若本组 100 人中已有 40 次成功、10 人待定，参照 100 人中已有 36 次成功、6 人待定，最终差在 −2 到 +14 个百分点之间。参照再成功 k 人，本组需再成功至少 4+k 人。分母不等时，按目标差和最终参照率算所需本组成功总数，向上取整后减去已成功数，下限为零。

- lowerPP、upperPP 是本批可能范围。guaranteed 表示下界已达标，impossible 表示上界仍不足，unresolved 表示需补结果。等于门槛算达标。
- requiredIfNone、requiredIfAll 分别为参照待定全部失败、全部成功时本组所需新增成功数。null 表示该情景剩余人数不足。切换门槛时[复用原计数](../../validation.md#追问与修订)。
- 这是本批的算术边界，不带置信水平。推广到新批次需另做统计复验。分母也会变、两组共享同一结果或存在总名额限制时，联合枚举可行状态，不能简单拼接各组极值。

## 报告映射

有待定二元结果时用 `"statistics":{"mode":"bounds","familySize":1,"minimumPP":8}` 和 `"view":"statistics"`，引用 lowerPP、upperPP 或所需新增成功数。先读[计数要求](#结果尚未齐全)。在摘要中区分本批必达、待定和不可达。完整结果的 differencePP 事实会带逐项区间，设置门槛时还会列明区间与门槛的关系。

[计数和复验设计](../../statistics.md)核对通过后，从原查询构造视图。给 sources 中的来源增加 `"statistics":{"mode":"independent","familySize":2,"minimumPP":5}`。单率只填 `{"mode":"rate"}`，比较群体与其余成员用 lift 和完整计划组数。视图在选择展示对象前重算整个比较集。模板用原始计数，不能传入手填的区间或 p 值。下面假设 A 的观测率差超过门槛，但区间跨过门槛。使用实际数据时根据复验结果重写标题和说明。

```json
{
  "title":"A 组观察到的优势还不足以确认达标",
  "sources":{"test":{"queryId":"Q","statistics":{"mode":"independent","familySize":2,"minimumPP":5}}},
  "claims":{"observed":{"source":"test","view":"statistics","fact":{"op":"value","by":"segment","key":"A","field":"differencePP"}}},
  "sections":[{
    "heading":"现在能决定推广 A 方案吗？",
    "blocks":[
      {"text":["@observed","单看样本中的差距，A 已经达标。但如果实际优势接近区间下端，推广带来的改善就达不到业务要求。"]},
      {"visual":{"source":"test","view":"statistics","caption":"将各组的差异区间与业务门槛对照。校正后的 p 值检验两率是否相等。"}},
      {"text":"这里检验的是两组表现是否相同。即使差异在统计上显著，也仍有可能达不到业务门槛。建议先用独立样本复验，看看区间下端能否超过这条线，再决定是否推广。"}
    ]
  }],
  "sourceNote":"基于独立二元结果。样本不足时仅描述已观察的差异。"
}
```

将 Q 换成实际计数查询的 queryId。差异区间用 lowPP 和 highPP，单率用 lowPct 和 highPct。多组都有完整估计时，默认视图在计数表前加点区间图。端点不齐时保留原表和状态。区间跨过门槛时不得承诺达标。观察性差异不证明干预收益。
