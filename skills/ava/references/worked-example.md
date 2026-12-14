# 从计数到报告

场景为两个渠道的总体转化率下降。先核算两期总体，再区分组内改善和流量转移。只有读者关心可行性时才加调流情景。此例使用合成数据、Node.js ≥22.13 和可解析 @antv/ava 的[进程内模式](setup.md#本地文件的进程内查询)。在空任务目录执行，先设好 AVA_SKILL。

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
  title:'流量转向 B 渠道，拉低了总体转化率',
  subtitle:'基期 p0 与本期 p1，各渠道按合格流量加权',
  sources:{mix},claims:{
    change:{source,fact:{op:'change',before:'baseline_overall_rate',field:'current_overall_rate'}},
    within:value('total_within_effect'), structure:value('total_mix_effect'),
    fixed:value('fixed_weight_rate'), threshold:value('requiredSharePct','transfer'),
    slope:value('slopePP','transfer')
  },summary:['change'],
  sections:[
    {heading:'流量结构变化抵消了渠道自身的改善',blocks:[
      {visual:{source,caption:'两个渠道的转化率均有提高，但本期更多流量流向转化率较低的 B 渠道。'}},
      {claim:'within'},{claim:'structure'},
      {visual:{source,type:'table',columns:['segment','r0','r1','w0','w1'],caption:'两个渠道的转化率与流量占比'}},
      {claim:'fixed'}
    ]},
    {heading:'恢复基期水平需要多少流量',blocks:[
      {text:'假设总流量和渠道转化率不变，仅将流量从 B 调往 A。'},
      {claim:'slope'},{claim:'threshold'},
      {visual:{source,view:'transfer',caption:'假设 A 最多承接八成流量，目标为基期总体转化率。'}},
      {text:'临界值按四舍五入展示，实际配置应向上取整到可用精度。若扩量后客群或转化率改变，需要重新估计，不能据此承诺调流收益。'}
    ]}
  ],sourceNote:'合成示例。按渠道独立核对两期成功数与合格数，数据无法解释流量为何转移。'
},null,2));
JS
node "$S/report.mjs" report.json proof report.html
node "$S/evidence.mjs" check --evidence proof --spec report.json --html report.html
```

核对 83% 到 37%、组内 +10 与结构 −56 个百分点。每从 B 向 A 调整一个百分点流量，总体率在假设下提高 0.7 个百分点。恢复基期水平需要 A 的流量份额达到约 75.71%。若配置精度为 0.01 个百分点，应向上取整到 75.72%。若仍只有 100 次流量，至少要给 A 分配 76 次。若上限只有 70%，总体率最高为 79%，应撤回“可达”的判断，并将 threshold 改为引用 maxRatePct。不要继续展示不可达的临界值。不同可行假设应重新检查图注和解释。
