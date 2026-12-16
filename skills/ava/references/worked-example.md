# 脚本报告配置与完整示例

标准 HTML 报告用 `report.mjs` 生成。先用[证据查询](evidence.md)执行 SQL，再把判断、解释和图表安排写入 `report.json`。脚本复算事实、排版并调用 GPT-Vis。普通 SQL 的结果可以直接使用，无需声明分析方法。

## 报告配置

report.json 包含 title、sources、claims、sections 和 sourceNote。每个来源绑定 queryId，排名要独立[核对范围](evidence.md#总体与粒度)。用新路径写出 HTML，避免覆盖旧版本。

`sections` 至少包含一节。每节只写非空的 `blocks` 数组和可选的 `heading`。短报告可以省略节标题。根据[发现之间的关系](reports.md#篇章结构)安排段落和图表，脚本按数组顺序呈现。每个块只选一种内容。

| 块 | 用法 |
| --- | --- |
| `text` | 用 `{"text":"…"}` 写一段话，或用 `{"text":["@leader","这个排名还受各地门店数量影响。"]}` 把事实与解释写在同一段。数组各项直接拼接，按语言需要保留空格和标点 |
| `claim` | 用 `{"claim":"leader"}` 把一条已核实的事实单独成段。这里填顶层 `claims` 中的名称 |
| `visual` | 用 `{"visual":{"source":"ranking","type":"bar","x":"地区","y":"门店数","caption":"按门店总数排序。"}}` 插入一项图表。来源和展示字段见[绑定方法结果](#绑定方法结果) |
| `pair` | 用 `{"pair":[…]}` 并排比较两个图表。数组内直接放两个图表配置，见[组合图表](#组合图表) |

`@leader` 会展开为 [fact](evidence.md#用-fact-表达判断) 生成的完整句子。标题、图题和图注也能引用事实。各处的引用都会保留，通读时删掉没有新增含义的重复，对照证据复核自由文字。

- **摘要**。可选的 summary 列表接受结论名或与正文相同的 text 段落。解释进入 review。修订时 changedHeader 提示标题、摘要或数字卡受影响，另查旧解释是否仍然成立。
- **关键数字**。顶层 `"highlights":["current","baseline"]` 引用已声明的 value 事实。用带时期和单位的口径命名，数字随证据更新。
- **生成与复核**。设好 `S="$AVA_SKILL/scripts"` 后执行 `node "$S/report/report.mjs" report.json proof report.html`。离线时在末尾追加可信本地 GPT-Vis UMD 路径。按[核验命令](validation.md#交付前自动核验)检查实际输出。

### 直接使用查询结果

假设查询按月返回 `月份` 和 `订单量（单）` 两列，每月一行，已按时间排序。将 `QUERY_ID` 替换为 `result.json` 中的 `queryId`。下面演示如何让事实和图表共用数据，报告的内容和顺序按实际发现安排。

```json
{
  "title": "一季度订单量",
  "sources": {"monthly": {"queryId": "QUERY_ID"}},
  "claims": {
    "march": {"source": "monthly", "fact": {"op": "value", "by": "月份", "key": "3月", "field": "订单量（单）"}}
  },
  "sections": [{"blocks": [
    {"text": ["@march", "要判断日均订单量的变化，还要考虑各月天数。"]},
    {"visual": {"source": "monthly", "type": "column", "x": "月份", "y": "订单量（单）", "caption": "按月统计订单总量，未按天数调整。"}}
  ]}],
  "sourceNote": "一季度订单记录，按下单月份统计。"
}
```

按[生成与复核](reports.md#生成与复核)执行。需要从原始数据开始运行时，见[完整示例](#从计数到报告)。

## 绑定方法结果

来源声明 `method`，只填 source 和 caption 时，自动采用方法映射。方法中的 companions 从同一份结果取互补视图，例如把净贡献与两期规模放在一起。在支持标注的主图上加 mark 会保留这些对照。显式选图、筛行或指定列时只展示所选内容。需要在两张图之间解释时，用 blocks 分别指定 type 和字段，见[完整示例](#从计数到报告)。若数据缺失或类别过密，核实实际保留的图表并调整正文。

如果同一方法需要不同粒度，分别保留两份查询。例如持续异常的区间表和逐日曲线共用以下来源配置。

```json
{
  "events":{"method":"anomaly/persistent-anomaly","queryId":"Q","params":{"source_relation":"data","day":"d","value":"actual","baseline":"expected","screening_flag":"flag","minimum_run":2}},
  "days":{"queryId":"D","detailOf":"events"}
}
```

用同一组 params 填写[方法模板](analysis.md#分段使用)中的 `sql` 和 `detail-sql`，分别查询并保存证据。Q 和 D 替换为真实 queryId。两个 visual 分别填 source 和 caption。核验器核对两份查询的数据集和 SQL 参数。仍要核对数据刷新、日期边界、分组及汇总。无达标事件时先独立查询覆盖与事件数，不要为图表编造事件。

### 脚本方法

将计算参数与原始查询的 queryId 放在同一来源中，在事实和图表里选择 view。脚本由报告工具按已支持的视图调用，配置只能提供数据引用和参数。各方法的使用条件、字段和示例按需读取。

| 问题 | 来源中的参数 | view |
| --- | --- | --- |
| [二元率、率差区间与待定边界](methods/statistics/binary-rates.md#报告映射) | statistics | statistics |
| [多序列变化和恢复](methods/trend/trajectories.md#报告映射) | trajectories | metrics、monthly、annual |
| [固定总量和容量下的再分配](methods/scenario/reallocation.md#报告映射) | transfer | transfer |

## 组合图表

同一条结论需要不同证据时，让读者能就近比较。每个 visual 可用 `title` 点明比较内容或发现，`caption` 交代量纲、参照或样本。两者均可引用事实。长时序按同一窗口上下排，用同一粒度、排序和起止期。两个可以独立读懂的短图或图表组合可以在 blocks 中并列，窄屏按数组顺序排列。下面假设两项估计来自同一批次且已复算。

```json
{"pair":[
  {"source":"groups","type":"scatter","x":"样本量","y":"差值（百分点）","name":"对象","title":"相似规模下，差值仍有正负之分","caption":"每个点代表一个合格对象。"},
  {"source":"groups","type":"scatter","x":"样本量","y":"标准误（百分点）","name":"对象","title":"小样本中的部分估计波动更大","caption":"沿用同一批对象，纵轴给出估计的不确定性。"}
]}
```

同一分组字段跨图按名称配色。不同字段表示同一维度时给它们相同的 `colorScope`，同名字段含义不同时分开。需要共享坐标时优先把同量纲数据放入同一张多系列图。

## 选择展示

先确定[同图的比较范围](visualization.md#一张图保留哪些数据)。`fact.key` 可引用其中一条记录，`visual.mark` 在完整图上标出重点。例如正文引用周二线上的订单量，图中仍画一周内所有渠道的走势。只有确实要单独展示一条记录时才用 `visual.select`。

方法底表按 evidenceColumns 保留分母、支持状态等核验依据，图表加载失败时原位显示。会改变读者判断的分母、样本不足和限制，应在正文中可见。局部选择或更换图型、度量、分组时检查 review，保留必要的总体对照。图注用 `@事实名` 时应与图表共用查询和视图。跨来源解释放在独立段落，并核对所选对象。

| 表达 | 绑定方式 |
| --- | --- |
| 趋势和对比 | line、area、column、bar、scatter 使用 x、y 和可选 group。宽表折线、分组柱或条形图可用 series 列出同单位数值列，y 指向其中一列。长表分组柱、条、面积的 stack 可取 amount 或 percent，后者每类合计 100 |
| 总量构成 | pie、treemap 用 x 绑定互斥完整的类别，y 绑定非负可加总的数值。环形加 `"innerRadius":0.6`。矩形树图支持单层。先核对分母和范围，去掉合计行。接近的份额优先用条形比较 |
| 日期覆盖 | 等间隔的 line、area、column 声明 `"calendar":{"unit":"day","start":"2026-01-01","end":"2026-01-31"}`。日或周用 YYYY-MM-DD，周锚点在同一星期几，月用 YYYY-MM，年用 YYYY。unit 为 day、week、month 或 year。省略边界按观测起止检查，无法识别窗外漏采。不规则采样需另核对应有日期 |
| 重点标注 | 图注引用唯一观测时用 `"caption":"@peak","mark":true` 自动定位。手动定位用 `"mark":{"x":"周二","group":"线上"}`，单系列省去 group。多点用数组，如 `"mark":[true,{"x":"周五","group":"线上","note":"复测"}]`。x 和组名保持原值类型。数值自动读取，note 留给人工复核 |
| 参考线 | line、area、column、scatter 的非堆叠视图可用 `"reference":"目标（秒）"`。该列须为同一数值，和 y 的字段标签有相同明确单位。逐期变化的基线用单独系列 |
| 点区间图 | `"type":"interval","x":"组名","y":"估计（秒）","low":"下界（秒）","high":"上界（秒）"`。可用 adjusted 绑定同单位的校正值。提供每组唯一键，按查询顺序显示。用图注说明区间性质、置信水平和独立单位。报告将 interval 转为 GPT-Vis 条形或柱形坐标上的 path 和 point 标注，保留数值表。以零为参照，比值等其他参照需定制 |
| 瀑布与漏斗 | waterfall 用 start、end 和带符号 steps（减项用 -字段名），或 x、y 的逐行贡献。funnel 用 x、y 和连续阶段序号 order。分解来自同一对象，多个事件可用 `"select":{"by":"episode_id","key":1}` 选中一个 |
| 精确值 | table 用 columns 数组，表头取已声明标签。需要自定义列名时用字段到表头的对象，避免混淆其他字段和单位 |

只有一条结果的调流与统计视图默认纵列展示，便于同时看到门槛和上下界。任意单行表可显式指定 `"layout":"fields"` 纵向排列。多行表保留横表，单行表指定 `"layout":"rows"` 或只指定 columns 也可保留横表。

单系列长时序柱图和堆叠图过密时先隐藏数值标签。对照仍过密时保留矩阵或已可见的完整表。声明日历后有缺期时报告会指出缺口并展示已有记录。检查 review，按实际图面调整说明。

## 从计数到报告

读者想知道总体转化率为何下降，接着追问调整流量能否恢复原有水平。若只问原因，讲清分解和证据边界就可以结束，删掉示例中的 transfer、情景事实、摘要里的调流建议和最后一节。此例使用合成数据和 [AVA CLI](setup.md)。在空任务目录执行，先设好 AVA_SKILL。

### 取数

```sh
S="$AVA_SKILL/scripts"
cat > channels.csv <<'CSV'
period,segment,successes,eligible
p0,A,81,90
p0,B,2,10
p1,A,10,10
p1,B,27,90
CSV
ava source channels.csv > session.json
id=$(node -p 'require("./session.json").datasetId')
ava schema "$id" > schema.json
cat > params.json <<'JSON'
{"source_relation":"data","period":"period","baseline_period":"'p0'","current_period":"'p1'","segment":"segment","successes":"successes","eligible":"eligible"}
JSON
node "$S/method.mjs" contribution/structural-effect params.json > measure.sql
cat > check.sql <<'SQL'
SELECT segment,
  sum(successes) FILTER (WHERE period = 'p0') AS n0,
  sum(eligible) FILTER (WHERE period = 'p0') AS d0,
  sum(successes) FILTER (WHERE period = 'p1') AS n1,
  sum(eligible) FILTER (WHERE period = 'p1') AS d1,
  count(*)=2 AND count(DISTINCT period)=2 AND min(eligible)>0
    AND count(*) FILTER (WHERE (successes BETWEEN 0 AND eligible) IS NOT TRUE)=0 AS ok_pair
FROM data WHERE period IN ('p0','p1') GROUP BY segment
SQL
node "$S/evidence.mjs" query "$id" --dsl check.sql --source channels --evidence proof > checked.json
node "$S/evidence.mjs" query "$id" --dsl measure.sql --source channels --evidence proof > result.json
ava dispose "$id"
```

此处原始粒度是每期每渠道一行。真实交易表应按业务主键检查重复，再独立汇总。A 与 B 的组内转化率均提高 10 个百分点，但 A 的流量占比从 90% 降为 10%。若维持旧权重，本期总体转化率为 93%。两组改善幅度相同，所以本例固定旧权重与对称分解得到相同的组内变化，两种算法通常会有差异。

### 交付与复核

从一个看似矛盾的结果讲起。两个渠道各自都在改善，为什么合起来反而变差？读者先看到两个渠道之间的差距，才容易理解流量分配为何重要。算清这次下降后，再回到 A 的实际访问次数。这个分母既解释了 A 对总体的影响为什么小，也提醒读者，扩大流量后能否维持表现还很难说。

```sh
node > report.json <<'JS'
const source = 'mix';
const value = (field,view) => ({source,view,fact:{op:'value',field}});
const mix = {
  method:'contribution/structural-effect',params:require('./params.json'),
  queryId:require('./result.json').queryId,
  scope:{queryId:require('./checked.json').queryId,by:'segment',totals:['n0','d0','n1','d1']},
  transfer:{from:'B',to:'A',target:0.83,capacity:0.8}
};
console.log(JSON.stringify({
  title:'流量转向 B，拉低了总体转化率',
  subtitle:'基期和本期各有 100 次合格访问，总体转化率按转化次数除以合格访问次数计算。',
  sources:{mix},claims:{
    change:{source,fact:{op:'change',before:'baseline_overall_rate',field:'current_overall_rate'}},
    within:value('total_within_effect'), structure:value('total_mix_effect'),
    fixed:value('fixed_weight_rate'), threshold:value('requiredSharePct','transfer'),
    slope:value('slopePP','transfer')
  },summary:[{text:['@change','虽然两个渠道各自的转化率都提高了，本期却有九成访问来自转化率较低的 B。把部分流量调回 A 有望缩小差距，但 A 本期只接到 10 次访问，建议先小范围验证扩量后的表现。']}],
  sections:[
    {heading:'两个渠道都在改善，总体转化率为什么还会降？',blocks:[
      {text:'基期的 83 次转化中，A 贡献了 81 次，本期却只贡献了 10 次。光看这两个数字，很容易以为 A 表现变差了。但如果 A 接到的访问少了，即使转化率提高，转化次数也可能减少。'},
      {visual:{source,type:'column',x:'segment',y:'r0',series:['r0','r1'],caption:'每个渠道的转化率都按该渠道的合格访问次数计算。'}},
      {text:'把访问次数考虑进来，A 的转化率从 90% 升到了 100%，B 也从 20% 升到了 30%。两个渠道都提高了 10 个百分点，彼此的差距仍有 70 个百分点。这么大的差距意味着，即使总访问量不变，访问集中在哪个渠道也会影响总体结果。'},
      {visual:{source,type:'bar',x:'segment',y:'w0',series:['w0','w1'],caption:'各渠道的访问次数占当期全部合格访问次数的比例。'}},
      {text:'基期有 90 次访问来自 A，本期只剩 10 次。这 10 次访问全部转化，另外 90 次访问都去了 B，其中有 27 次转化。两者加起来，正好是本期的 37 次。'}
    ]},
    {heading:'流量转移抵消了两个渠道的改善',blocks:[
      {text:['如果访问仍像基期那样分配，A 接到 90 次，B 接到 10 次，按本期的转化率又会怎样？','@fixed','与实际的 37% 相比，仅仅换回原来的流量比例，结果就高出 56 个百分点。']},
      {text:['为什么这个差距比总体降幅还大？因为两个渠道各自的改善挽回了一部分损失。按两期的平均流量占比计算，','@within','两个渠道恰好提高了相同的幅度，所以即使用基期的占比来算，也会得到相同的结果。']},
      {visual:{source,type:'waterfall',caption:'从基期的 83% 出发，依次计入渠道自身的改善和流量占比的变化。'}},
      {text:['按两期的平均转化率计算流量从 A 转向 B 的影响，','@structure','两个渠道的改善弥补了其中的 10 个百分点，剩下的 46 个百分点就是总体降幅。至于访问为什么转向 B，还要核对两期的流量来源和分配规则。']}
    ]},
    {heading:'调回多少流量才有可能恢复到 83%？',blocks:[
      {text:'前面算出的 93% 有个前提，A 得能接下九成流量。假设 A 现在最多只能承接八成，照搬原来的分配就行不通了。好在我们的目标是恢复到 83%，未必需要调回那么多流量。'},
      {text:['如果总访问量不变，A 和 B 仍能保持本期 100% 和 30% 的转化率，那么每把总流量的 1% 从 B 调回 A，总体转化率就会提高 0.7 个百分点。要补回 46 个百分点，除了 A 已有的一成流量，还要再给它约占总量 66% 的访问。','@threshold']},
      {visual:{source,view:'transfer',title:'从 B 转给 A 的流量占比与总体转化率，目标线为基期的 83%',caption:'@slope'}},
      {text:'按这个估计，八成的容量够用。真正拿不准的是，A 能否继续保持 100% 的转化率。回看本期的 10 次访问，只要少转化一次，A 就会回到基期的 90%。如果扩量后 A 的转化率为 90%，B 仍为 30%，即使把八成流量给 A，总体也只能达到 78%。'},
      {text:'建议先把少量流量调回 A，单独跟踪这批新增访问的转化情况。再用实测结果估算，在八成的容量上限内还有没有机会恢复到 83%。'}
    ]}
  ],sourceNote:'合成示例。按渠道独立核对两期转化次数和合格访问次数。情景测算允许连续调整份额，执行时需按可用精度向上取整。'
},null,2));
JS
node "$S/report/report.mjs" report.json proof report.html
node "$S/report/report.mjs" check --evidence proof --spec report.json --html report.html
```

核对 83% 到 37%、组内 +10 与结构 −56 个百分点。每从 B 向 A 调整一个百分点流量，总体率在假设下提高 0.7 个百分点。恢复基期水平需要 A 的流量份额达到约 75.71%。若配置精度为 0.01 个百分点，应向上取整到 75.72%。若仍只有 100 次流量，可在 transfer 中加 `"discrete":true,"unit":"次"`，将 threshold 的字段改为 requiredUnits。至少要转移 66 次，A 获得 76 次。少转一次时总体率为 82.5%，刚达标方案为 83.2%。若上限只有 70%，总体率最高为 79%，应撤回“可达”的判断，并将 threshold 改为引用 maxRatePct。不要继续展示不可达的临界值。更改假设后，重新核对摘要、正文和图注中的数字及建议。
