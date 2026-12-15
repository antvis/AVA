# From raw counts to a verified report

A reader asks why the overall conversion rate fell, then asks whether reallocating traffic could restore the baseline rate. For the first question alone, stop after the decomposition and its limitations. Remove `transfer`, the scenario claims, and the last section from the example. This example uses synthetic data, Node.js ≥22.13, and [in-process queries](setup.md#in-process-queries-for-local-files) with a resolvable installation of `@antv/ava`. Set `AVA_SKILL` and run the commands in an empty task directory.

## Query the data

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

The source has one row per channel per period. For transaction data, check for duplicate business keys before computing an independent aggregate. Conversion rose by 10 percentage points in both channels, but A’s traffic share fell from 90% to 10%. Applying baseline weights to current rates yields an overall conversion rate of 93%. Since both channels improved by the same amount, baseline weighting and symmetric decomposition give the same within-channel effect here. They generally differ.

## Generate and verify the report

The title highlights B. Both comparison charts retain both channels and periods. Separate charts show conversion rates and traffic shares because they have different denominators. Explain the change in denominator between the charts. Together they show that A, the channel with the highest conversion rate, received just 10% of traffic. The underlying counts reveal only 10 visits to A this period. That leaves the observed decomposition intact but changes the recommendation about scaling up.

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
  title:'Both channels improved, but the shift toward B lowered overall conversion',
  subtitle:'Each period had 100 eligible visits. Overall conversion is the number of conversions divided by eligible visits.',
  sources:{mix},claims:{
    change:{source,fact:{op:'change',before:'baseline_overall_rate',field:'current_overall_rate'}},
    within:value('total_within_effect'), structure:value('total_mix_effect'),
    fixed:value('fixed_weight_rate'), threshold:value('requiredSharePct','transfer'),
    slope:value('slopePP','transfer')
  },summary:['change'],
  sections:[
    {heading:'B’s traffic share rose from 10% to 90% despite its lower conversion rate',blocks:[
      {text:'Conversion rose by 10 percentage points in both channels. This period, all 10 visits to A converted, compared with 27 of the 90 visits to B.'},
      {visual:{source,type:'column',x:'segment',y:'r0',series:['r0','r1'],caption:'Each channel’s conversion rate uses its own eligible visits as the denominator.'}},
      {text:'With such a large gap, the traffic mix strongly influences the overall rate. Most visits went to A in the baseline period and to B this period, pulling the overall rate closer to B’s.'},
      {visual:{source,type:'bar',x:'segment',y:'w0',series:['w0','w1'],caption:'Each traffic share uses all eligible visits in that period as the denominator.'}},
      {text:['Holding the baseline traffic mix fixed and updating only the channel rates reverses the result.','@fixed','That is 56 percentage points above the observed 37%.']}
    ]},
    {heading:'Channel improvements added 10 percentage points while the shift in traffic cost 56',blocks:[
      {text:['Weight each channel’s improvement by its average traffic share across both periods.','@within','Then use each channel’s average conversion rate to isolate the effect of the traffic shift.','@structure','Together these effects put overall conversion 46 percentage points below baseline.']},
      {visual:{source,type:'waterfall',caption:'The two intermediate steps show how changes in channel rates and traffic shares contribute to the overall change.'}},
      {text:'This accounts for the decline. To explain why traffic shifted toward B, compare traffic sources and allocation rules across the two periods.'}
    ]},
    {heading:'At current rates, A needs about 76% of traffic to restore overall conversion',blocks:[
      {text:'Assume total visits stay fixed and additional visits to A convert at its current rate. Traffic can move only from B to A.'},
      {text:['@slope','This determines the traffic share needed to return to the baseline rate.']},
      {claim:'threshold'},
      {visual:{source,view:'transfer',caption:'A can take up to 80% of traffic. The horizontal axis shows the share transferred from B to A. The target line marks the baseline conversion rate.'}},
      {text:'A received only 10 visits this period. One fewer conversion would put it back at 90%. If A converts at 90% after expansion and B stays at 30%, even an 80% traffic share for A yields only 78% overall, below the 83% target. Test a small increase in traffic first.'}
    ]}
  ],sourceNote:'Synthetic data. Conversions and eligible visits were reconciled independently by channel in both periods. The scenario allows continuous traffic shares. Round the required share up to the smallest available increment before implementation.'
},null,2));
JS
node "$S/report.mjs" report.json proof report.html
node "$S/evidence.mjs" check --evidence proof --spec report.json --html report.html
```

Check the decline from 83% to 37%, the within-channel effect of +10 percentage points, and the composition effect of −56 points. Under these assumptions, shifting one percentage point of traffic from B to A increases the overall rate by 0.7 percentage points. To restore the baseline rate, A needs approximately 75.71% of traffic. With a resolution of 0.01 percentage points, round up to 75.72%.

For 100 indivisible visits, add `"discrete":true,"unit":"visits"` to `transfer` and change the `threshold` field to `requiredUnits`. Transfer at least 66 visits, giving A 76. One fewer transfer yields 82.5% overall. The smallest feasible allocation yields 83.2%. With a 70% capacity limit, the maximum overall rate falls to 79%. Retract the feasibility claim, point `threshold` to `maxRatePct`, and remove the infeasible threshold from the display. Recheck captions and explanations under each alternative assumption.
