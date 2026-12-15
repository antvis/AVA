# 从计数到报告

读者想知道总体转化率为何下降，接着追问调整流量能否恢复原有水平。若只问原因，讲清分解和证据边界就可以结束，删掉示例中的 transfer、情景事实和最后一节。此例使用合成数据、Node.js ≥22.13 和可解析 @antv/ava 的[进程内模式](setup.md#本地文件的进程内查询)。在空任务目录执行，先设好 AVA_SKILL。

## 取数

```sh
S="$AVA_SKILL/scripts"
cat > channels.csv <<'CSV'
period,segment,successes,eligible
p0,A,81,90
p0,B,2,10
p1,A,10,10
p1,B,27,90
CSV
node "$S/local.mjs" channels.csv > schema.json
cat > params.json <<'JSON'
{"source_relation":"data","period":"period","baseline_period":"'p0'","current_period":"'p1'","segment":"segment","successes":"successes","eligible":"eligible"}
JSON
node "$S/method.mjs" contribution/structural-effect sql params.json > measure.sql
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
node "$S/local.mjs" channels.csv check.sql proof > checked.json
node "$S/local.mjs" channels.csv measure.sql proof > result.json
```

此处原始粒度是每期每渠道一行。真实交易表应按业务主键检查重复，再独立汇总。A 与 B 的组内转化率均提高 10 个百分点，但 A 的流量占比从 90% 降为 10%。若维持旧权重，本期总体转化率为 93%。两组改善幅度相同，所以本例固定旧权重与对称分解得到相同的组内变化，两种算法通常会有差异。

## 交付与复核

标题点出 B，两张对比图都保留 A、B 两个渠道和两期数据。转化率与流量占比的分母不同，分图展示，中间解释为什么要换分母。放在一起看，还会发现转化率最高的 A 恰好只有一成流量。回查计数，A 在本期仅有 10 次访问。这不影响实测分解，却会改变对扩量的建议。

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
  title:'两个渠道都在改善，流量转向 B 却拉低了总体转化率',
  subtitle:'基期和本期各有 100 次合格访问，总体转化率按转化次数除以合格访问次数计算。',
  sources:{mix},claims:{
    change:{source,fact:{op:'change',before:'baseline_overall_rate',field:'current_overall_rate'}},
    within:value('total_within_effect'), structure:value('total_mix_effect'),
    fixed:value('fixed_weight_rate'), threshold:value('requiredSharePct','transfer'),
    slope:value('slopePP','transfer')
  },summary:['change'],
  sections:[
    {heading:'B 的转化率仍然较低，流量占比却从一成升至九成',blocks:[
      {text:'A 和 B 的转化率都提高了 10 个百分点。即便如此，本期 A 的 10 次访问全部转化，B 的 90 次访问中却只有 27 次转化。'},
      {visual:{source,type:'column',x:'segment',y:'r0',series:['r0','r1'],caption:'各渠道的转化率。每个渠道只用自己的合格访问次数作分母。'}},
      {text:'两个渠道的表现差距这么大，访问集中在哪个渠道就会左右总体结果。基期大部分访问来自 A，本期大部分来自 B，所以总体转化率更接近 B 的水平。'},
      {visual:{source,type:'bar',x:'segment',y:'w0',series:['w0','w1'],caption:'各渠道的流量占比。这里的分母换成了当期全部合格访问次数。'}},
      {text:['如果流量仍按基期比例分配，只替换各渠道的转化率，结果就会反过来。','@fixed','这比实际的 37% 高 56 个百分点。']}
    ]},
    {heading:'渠道改善拉高了 10 个百分点，流量转移却拉低了 56 个百分点',blocks:[
      {text:['按两期平均流量占比计算各渠道自身的改善。','@within','再按两期平均转化率计算流量重新分配的影响。','@structure','两者相抵，整体转化率比基期低了 46 个百分点。']},
      {visual:{source,type:'waterfall',caption:'从基期到本期，中间两步分别表示渠道自身改善和流量占比变化的影响。'}},
      {text:'这解释了总体转化率为何下降。要查清访问为什么转向 B，还需要核对两期的流量来源和分配规则。'}
    ]},
    {heading:'按本期转化率估算，A 需承接约 76% 的流量才能恢复原水平',blocks:[
      {text:'先估算一个理想情况。总访问量不变，新增访问也能保持 A 本期的转化率，只把部分流量从 B 调往 A。'},
      {text:['@slope','据此可以倒推出恢复到基期水平所需的流量比例。']},
      {claim:'threshold'},
      {visual:{source,view:'transfer',caption:'假设 A 最多承接八成流量。横轴表示从 B 转给 A 的份额，目标线对应基期的总体转化率。'}},
      {text:'A 本期只有 10 次访问，少转化一次就会回到基期的 90%。如果扩量后 A 整体转化率为 90%，B 仍为 30%，即便 A 接满八成流量，总体也只有 78%，达不到 83% 的目标。建议先小范围验证扩量后的表现。'}
    ]}
  ],sourceNote:'合成示例。按渠道独立核对两期转化次数和合格访问次数。情景测算允许连续调整份额，执行时需按可用精度向上取整。'
},null,2));
JS
node "$S/report.mjs" report.json proof report.html
node "$S/evidence.mjs" check --evidence proof --spec report.json --html report.html
```

核对 83% 到 37%、组内 +10 与结构 −56 个百分点。每从 B 向 A 调整一个百分点流量，总体率在假设下提高 0.7 个百分点。恢复基期水平需要 A 的流量份额达到约 75.71%。若配置精度为 0.01 个百分点，应向上取整到 75.72%。若仍只有 100 次流量，可在 transfer 中加 `"discrete":true,"unit":"次"`，将 threshold 的字段改为 requiredUnits。至少要转移 66 次，A 获得 76 次。少转一次时总体率为 82.5%，刚达标方案为 83.2%。若上限只有 70%，总体率最高为 79%，应撤回“可达”的判断，并将 threshold 改为引用 maxRatePct。不要继续展示不可达的临界值。不同可行假设应重新检查图注和解释。
