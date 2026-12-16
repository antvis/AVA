import assert from 'node:assert/strict';

const close = (x, y) => assert.ok(Number.isFinite(x) && Math.abs(x - y) < 1e-9, `${x} vs ${y}`);
const data = (columns, values) => ({ source_relation: `(VALUES ${values}) t(${columns})` });
const periods = { period: 'p', baseline_period: '0', current_period: '1' };
const months = {
  event_date: 'd',
  baseline_start: "'2026-01-01'",
  baseline_end: "'2026-02-01'",
  current_start: "'2026-02-01'",
  current_end: "'2026-03-01'",
};
const transactions = {
  ...months,
  amount: 'v',
  ...data(
    'd,g,r,v',
    "('2026-01-01','A','E',8), ('2026-02-03','A','E',2), ('2026-01-25','B','E',4), ('2026-02-03','B','E',7)"
  ),
};
const segments = { segment: 'g', amount: 'v', ...data('g,v', "('A',2), ('B',3), ('A',4), ('C',1)") };
const people = {
  entity_id: 'id',
  success: 'won',
  minimum_support: '2',
  ...data('id,g,c,won', "(1,'A','X',true),(2,'A','Y',true),(3,'B','X',false),(4,'B','Y',true)"),
};
export default [
  {
    name: 'contribution/change-contribution',
    params: { ...transactions, segment: 'g' },
    bad: { baseline_end: "'2026-02-02'" },
    verify([a, b]) {
      assert.deepEqual([a.segment, a.delta, b.delta, a.net_change], ['A', -6, 3, -3]);
      close(a.net_contribution_share, 2);
      close(b.net_contribution_share, -1);
    },
  },
  {
    name: 'contribution/increment-change',
    params: {
      period: 'p',
      segment: 'g',
      amount: 'v',
      start_period: 0,
      middle_period: 1,
      end_period: 2,
      ...data('p,g,v', "(0,'甲',10),(1,'甲',30),(2,'甲',35),(0,'乙',10),(1,'乙',20),(2,'乙',35)"),
    },
    bad: { amount: "CASE WHEN g='甲' AND p=1 THEN NULL ELSE v END" },
    verify([a, b]) {
      assert.deepEqual([a.segment, a.contribution, b.contribution], ['甲', -15, 5]);
      assert.deepEqual([a.earlier_total, a.later_total, a.gain_change], [30, 20, -10]);
    },
  },
  {
    name: 'contribution/multidimensional-contribution',
    params: { ...transactions, region: 'r', channel: 'g' },
    bad: { amount: "CASE WHEN g='B' THEN NULL ELSE v END" },
    verify(rows) {
      assert.equal(rows.length, 5);
      assert.ok(rows.every((r) => r.partition_net_change === -3));
      assert.equal(rows.find((r) => r.partition_name === 'region_channel' && r.key2 === 'B').delta, 3);
    },
  },
  {
    name: 'contribution/recursive-drilldown',
    params: { ...transactions, product: 'g', region: 'r', selected_region: "'E'", min_parent_net_for_share: '5' },
    bad: { amount: "CASE WHEN g='B' AND v=7 THEN NULL ELSE v END" },
    verify([a, b]) {
      assert.deepEqual([a.parent_delta, a.parent_net_share, b.delta], [-3, null, 3]);
      close(a.parent_movement_share, 2 / 3);
    },
  },
  {
    name: 'contribution/entry-exit-decomposition',
    params: { ...periods, entity_id: 'id', amount: 'v', ...data('p,id,v', "(0,'A',12),(0,'B',2),(1,'A',8),(1,'C',5)") },
    bad: { entity_id: 'NULL' },
    verify(rows) {
      assert.deepEqual(
        rows.map((r) => r.contribution),
        [5, -2, -4]
      );
      assert.equal(rows[0].net_change, -1);
    },
  },
  {
    name: 'contribution/factor-decomposition',
    params: {
      ...months,
      units: 'qty',
      revenue: 'v',
      ...data('d,qty,v', "('2026-01-02',10,80), ('2026-02-02',10,60), ('2026-02-05',5,30)"),
    },
    bad: { revenue: 'NULLIF(v,30)' },
    verify([r]) {
      assert.deepEqual([r.total_change, r.quantity_effect, r.unit_value_effect], [10, 35, -25]);
    },
  },
  {
    name: 'contribution/structural-effect',
    params: {
      ...periods,
      segment: 'g',
      successes: 'n',
      eligible: 'd',
      ...data('p,g,n,d', "(0,'A',81,90),(0,'B',2,10),(1,'A',10,10),(1,'B',27,90)"),
    },
    bad: { ...data('p,g,n,d', "(0,'A',81,90),(0,'B',0,0),(1,'A',10,10),(1,'B',27,90)") },
    verify([r]) {
      close(r.baseline_overall_rate, 0.83);
      close(r.current_overall_rate, 0.37);
      close(r.fixed_weight_rate, 0.93);
      close(r.total_mix_effect, -0.56);
      close(r.total_within_effect, 0.1);
      close(r.reconciliation_residual, 0);
    },
  },
  {
    name: 'distribution/concentration',
    params: { ...segments, top_n: '2' },
    bad: { top_n: '0' },
    verify([r]) {
      close(r.hhi, 0.46);
      close(r.top_n_share, 0.9);
      close(r.effective_segments, 1 / 0.46);
    },
  },
  {
    name: 'distribution/pareto',
    params: { ...segments, head_share: '0.75' },
    bad: { amount: 'v-2' },
    verify(rows) {
      assert.deepEqual(
        rows.map((r) => r.cumulative_amount),
        [6, 9, 10]
      );
      close(rows[2].cumulative_share, 1);
      assert.deepEqual(
        rows.map((r) => [r.bucket, r.bucket_segments, r.bucket_amount]),
        [
          ['head', 2, 9],
          ['head', 2, 9],
          ['tail', 1, 1],
        ]
      );
      close(rows[2].bucket_amount_share, 0.1);
    },
  },
  {
    name: 'distribution/distribution-pattern',
    params: {
      entity_id: 'id',
      segment: 'g',
      metric_value: 'v',
      ...data('id,g,v', "(1,'A',-1),(2,'A',0),(3,'A',NULL),(4,'B',5),(5,'B',5)"),
    },
    bad: { entity_id: 'g' },
    verify([a, b]) {
      assert.deepEqual([a.observed_n, a.missing_n, a.median_value, b.median_value], [2, 1, -0.5, 5]);
    },
    detail(rows) {
      assert.equal(
        rows.reduce((n, r) => n + r.bin_count, 0),
        4
      );
      const a = rows.filter((r) => r.segment === 'A'),
        b = rows.filter((r) => r.segment === 'B');
      assert.deepEqual(
        a.map((r) => r.interval_label),
        b.map((r) => r.interval_label)
      );
      assert.equal(a[0].bin_count, 2);
      assert.equal(b[0].bin_count, 0);
      assert.equal(b.at(-1).bin_count, 2);
    },
  },
  {
    name: 'opportunity/benchmark-gap',
    params: {
      segment: 'g',
      eligible: 'n',
      successes: 's',
      target_rate: 'goal',
      ...data('g,n,s,goal', "('A',80,40,0.6),('B',20,16,0.6)"),
    },
    bad: { target_rate: '1.01' },
    verify([a, b]) {
      close(a.scenario_additional_successes, 8);
      close(b.scenario_additional_successes, 0);
      close(b.gap_percentage_points, -20);
    },
  },
  {
    name: 'opportunity/funnel-bottleneck',
    params: {
      user_id: 'id',
      event_name: 'e',
      event_at: 'd',
      entry_start: "'2026-01-01'",
      entry_end: "'2026-01-03'",
      complete_before: "'2026-01-10'",
      followup_days: '7',
      step_improvement: '0.25',
      entry_event: "'visit'",
      second_event: "'signup'",
      final_event: "'pay'",
      ...data(
        'id,e,d',
        "(1,'visit','2026-01-01'),(1,'signup','2026-01-02'),(1,'pay','2026-01-03'),(2,'visit','2026-01-02'),(2,'pay','2026-01-03'),(2,'signup','2026-01-04'),(3,'visit','2026-01-02')"
      ),
    },
    bad: { complete_before: "'2026-01-08'" },
    verify(rows) {
      assert.deepEqual(
        rows.map((r) => r.users),
        [3, 2, 1]
      );
      close(rows[1].scenario_additional_completions, 0.375);
      close(rows[2].scenario_additional_completions, 0.5);
    },
  },
  {
    name: 'opportunity/input-output-efficiency',
    params: {
      segment: 'g',
      spend: 's',
      other_cost: 'c',
      attributed_revenue: 'v',
      ...data('g,s,c,v', "('A',2,6,10), ('B',1,8,6)"),
    },
    bad: { other_cost: '-c' },
    verify([a, b]) {
      assert.deepEqual([a.included_cost_profit, b.included_cost_profit], [2, -3]);
      close(a.included_cost_roi, 0.25);
      close(b.roas, 6);
    },
  },
  {
    name: 'opportunity/quadrant-analysis',
    params: {
      segment: 'g',
      volume: 'n',
      performance: 'r',
      volume_cutoff: '100',
      performance_cutoff: '0.5',
      ...data('g,n,r', "('A',100,0.49), ('B',10,0.5)"),
    },
    bad: { volume: '-n' },
    verify(rows) {
      assert.deepEqual(
        rows.map((r) => r.quadrant),
        ['规模高、指标低', '规模低、指标高']
      );
    },
  },
  {
    name: 'segment/segment-lift',
    params: { ...people, segment: 'g' },
    bad: { success: 'NULLIF(won,false)' },
    verify([a, b]) {
      assert.equal(a.lift, 2);
      assert.equal(b.difference_percentage_points, -50);
    },
  },
  {
    name: 'segment/subgroup-discovery',
    params: { ...people, region: 'g', channel: 'c' },
    bad: { success: 'NULLIF(won,false)' },
    verify(rows) {
      assert.equal(rows.filter((r) => r.sufficient_screening_support).length, 4);
      const a = rows.find((r) => r.predicate_type === 'region' && r.key1 === 'A');
      close(a.rate_gap, 0.5);
      close(a.successes_relative_to_complement, 1);
    },
  },
  {
    name: 'segment/segment-stability',
    params: {
      period_start: 'd',
      segment: 'g',
      successes: 's',
      eligible: 'n',
      minimum_support: '10',
      minimum_periods: '2',
      minimum_gap: '0.1',
      start_month: "'2026-01-01'",
      end_month: "'2026-03-01'",
      ...data(
        'd,g,s,n',
        "('2026-01-01','A',8,10),('2026-02-01','A',7,10),('2026-01-01','B',5,10),('2026-02-01','B',5,10)"
      ),
    },
    bad: { segment: "'A'" },
    verify(rows) {
      assert.deepEqual([...new Set(rows.map((r) => r.stability_status))], ['consistently_above', 'consistently_below']);
      close(rows[1].rate_gap, 0.2);
    },
  },
];
