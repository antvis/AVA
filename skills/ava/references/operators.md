# 从 AVA 查询结果计算

在 SQL 中先限定总体、对齐粒度、给字段起下表中的别名。保留 AVA 的完整 JSON 输出，包含 `data` 数组。结果需完整、分组唯一且 `ok_*` 均为真。数值用 JSON number，精确金额优先转安全范围内的整数分。大整数、高精度小数直接用数据库计算并格式化为文本。

```sh
calc="$AVA_SKILL/scripts/analyze.mjs"
node "$calc" change groups.json totals.json
```

| 命令与参数 | 每行字段 | 结果和限制 |
| --- | --- | --- |
| `change groups.json totals.json` | segment, baseline, current | 互斥可加分组的两期对账、净变化、增减额、各组贡献。净变化为零时净贡献率为空。 |
| `mix groups.json totals.json` | segment, n0, d0, n1, d1 | 两期成功数与合格数。总体率以小数表示，组内和结构影响以百分点表示。任一组缺少正分母就不分解。 |
| `impact pairs.json 12` | segment, baseline, current | 最后一个参数是预期格数。先生成完整日期 × 分组网格，segment 用唯一格名。缺一侧填 null，保留可配对净差 observedNet，总体 fullNet 留空。 |
| `series periods.json 24` | key, index, value | 期名、连续整数序号、数值。传预期总期数，缺期填 null。返回相邻增量、增速的极值及并列期。上期非正时不算增速。可比对数不足时仅限已观测区间。 |
| `increments groups.json totals.json` | segment, start, middle, end | 按三个端点核对总体，计算两段增量之差及分组贡献。比较速度时确保两个窗口等长。 |
| `answer result.json '净增 {{delta}} 元'` | 单行，含布尔 ok_* | 所有核对列须为 true，数字从结果绑定。允许在 SQL 里先格式化单位。输出纯文本。 |

totals.json 必须由原始总体独立聚合成一行，字段与分组相同，省去 segment。避免从已筛选的分组合计反推总体。确认未发生的业务零后才补零。不要让对账掩盖错误的分组定义或分母。组名缺失时保留不与其他值混淆的标签。

## 直接生成核对后的句子

SQL 同时计算答案与独立检查。例如逐格差的和应等于配对两侧的总量差。先列出未配对格并核实缺失原因。

```sql
SELECT sum(actual - expected) AS delta,
       count(*) AS matched,
       count(*) > 0 AND sum(actual - expected) = sum(actual) - sum(expected) AS ok_sum
FROM pairs WHERE expected IS NOT NULL AND actual IS NOT NULL
```

```sh
node "$calc" answer result.json '已配对 {{matched}} 格，净差 {{delta}} 笔。'
```

校验写真实业务条件，避免常量、同式比较。脚本负责绑定数字和执行结果检查，方向、单位、样本定义和原因需另核。只要任一校验为 false 或 null 就先排查，不能删掉失败检查重新交付。

## 开放探索

仅在需要候选对照时运行 `node "$AVA_SKILL/scripts/discover.mjs" result.json input.json`。每期每组一行，排除小计。以下 input.json 适用于逐月渠道销售额。

```json
{"metric":"销售额","unit":"元","mode":"amount","period":"month","group":"channel","value":"sales"}
```

- mode 为 amount 时组间可加，level 表示不可相加的水平。rate 用 numerator 和 denominator 替换 value，传原始计数。period 与 group 至少指定一个。时间用 ISO 年、月、日或 periodOrder 数组。
- 可选对照用 compare 指定另一数值列。两个口径的配对序列用 scenarios 指定组名对。列联表用 group、column 和 value 传入频数。
- 返回覆盖、候选数和最多五条线索。focus 数组可限定类型，如 `["crossing","rate-mix"]`。顺序不代表业务价值。缺期时仅报告首次观测，不能断言真实首次。传入分组范围外的缺失无法检测。用独立总体或窗口复算后再引用。
