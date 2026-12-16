import assert from 'node:assert/strict';

const close = (actual, expected) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-9);
const daily = { day: 'd', value: 'v' };
const days = (values) => '(VALUES ' + values.map((v, i) => `(DATE '2026-01-01' + ${i},${v})`).join(',') + ') t(d,v)';
const pairs = { entity_id: 'i', x: 'a', y: 'b' };
const event = {
  ...daily,
  baseline: 'b',
  screening_flag: 'flag',
  minimum_run: '2',
  source_relation: `(VALUES ('2026-01-01',12,10,true),('2026-01-02',14,10,true),
                   ('2026-01-03',5,10,true),('2026-01-04',10,10,false)) t(d,v,b,flag)`,
};

export default [
  {
    name: 'behavior/event-transitions',
    params: {
      path_id: 'p',
      position: 'i',
      state: 'x',
      source_relation: "(VALUES (1,1,'A'),(1,2,'A'),(1,3,'B'),(2,1,'A'),(2,2,'B'),(3,1,'C')) t(p,i,x)",
    },
    bad: { position: '1' },
    verify(rows) {
      assert.deepEqual(
        rows.map((r) => [r.state_from, r.state_to, r.transitions, r.paths_with_pair]),
        [
          ['A', 'B', 2, 2],
          ['A', 'A', 1, 1],
        ]
      );
      const [first] = rows;
      assert.deepEqual([first.paths_total, first.paths_changing, first.pairs_total, first.outgoing], [3, 2, 3, 3]);
      close(first.transition_rate, 2 / 3);
    },
  },
  {
    name: 'behavior/cohort-retention',
    params: {
      entity: 'id',
      period: 'p',
      is_entry: 'en',
      is_return: 'ret',
      last_complete: 3,
      horizon: 3,
      source_relation:
        "(VALUES ('a',1,true,false),('a',2,true,true),('a',2,false,true),('b',1,true,false),('c',3,true,false),('c',4,false,true),('d',3,true,false)) t(id,p,en,ret)",
    },
    bad: { period: 'p+0.4' },
    verify(rows) {
      assert.deepEqual(
        rows.map((r) => [r.cohort, r.age, r.cohort_size, r.returning_members, r.retention]),
        [
          [1, 1, 2, 1, 0.5],
          [1, 2, 2, 0, 0],
          [1, 3, 2, null, null],
          [3, 1, 2, null, null],
          [3, 2, 2, null, null],
          [3, 3, 2, null, null],
        ]
      );
    },
  },
  {
    name: 'trend/seasonal-profile',
    params: {
      series: 'g',
      cycle: 'p',
      slot: 'i',
      value: 'v',
      slots: 2,
      source_relation:
        "(VALUES ('A',1,1,2),('A',1,2,6),('A',2,1,6),('A',2,2,8),('A',3,1,100),('A',3,2,NULL)) t(g,p,i,v)",
    },
    bad: { slot: '1' },
    verify(rows) {
      assert.deepEqual(
        rows.map((r) => [r.phase, r.observed_cycles, r.complete_cycles, r.mean_value, r.mean_deviation, r.above_mean]),
        [
          [1, 3, 2, 4, -1.5, 0],
          [2, 3, 2, 7, 1.5, 2],
        ]
      );
    },
  },
  {
    name: 'trend/period-change',
    params: {
      source_relation: "(VALUES ('A',2024,12),('A',2023,10),('A',2025,9)) t(g,p,v)",
      series: 'g',
      period: 'p',
      value: 'v',
      start_period: 2023,
      end_period: 2025,
    },
    bad: { source_relation: "(VALUES ('A',2023,10),('A',2023,12)) t(g,p,v)" },
    verify: (data) =>
      assert.deepEqual(
        data.map((r) => [r.period, r.increment, r.growth_pct]),
        [
          ['2023', null, null],
          ['2024', 2, 20],
          ['2025', -3, -25],
        ]
      ),
  },
  {
    name: 'anomaly/anomaly-impact',
    params: {
      episode_id: 'e',
      cell_id: 'c',
      observed: 'v',
      expected: 'b',
      source_relation: '(VALUES (1,1,7,10),(1,2,12,10)) t(e,c,v,b)',
    },
    bad: { source_relation: '(VALUES (1,1,7,10),(1,1,12,10)) t(e,c,v,b)' },
    verify: ([r]) => assert.deepEqual([r.net_gap, r.baseline_shortfall, r.baseline_excess], [-1, 3, 2]),
  },
  {
    name: 'anomaly/dynamic-baseline',
    params: {
      ...daily,
      display_start: "'2026-01-15'",
      display_end: "'2026-01-17'",
      history_weeks: '2',
      screening_threshold: '2',
      source_relation: `(VALUES ('2026-01-01',8),('2026-01-08',12),('2026-01-15',20),
                        ('2026-01-02',3),('2026-01-09',3),('2026-01-16',4)) t(d,v)`,
    },
    bad: { history_weeks: '1' },
    verify: ([a, b]) => {
      assert.deepEqual([a.baseline, a.absolute_gap, a.screening_flag], [10, 10, true]);
      close(a.baseline_sd, Math.sqrt(8));
      assert.deepEqual([b.screening_score, b.screening_status], [null, 'constant_baseline_departure']);
    },
  },
  {
    name: 'anomaly/multidimensional-anomaly',
    params: {
      ...daily,
      region: 'r',
      channel: 'c',
      baseline: 'b',
      baseline_sd: 's',
      baseline_n: 'n',
      minimum_history: '3',
      score_threshold: '2',
      source_relation: "(VALUES ('2026-01-01','N','A',7,10,1,4),('2026-01-01','N','B',11,10,2,4)) t(d,r,c,v,b,s,n)",
    },
    bad: { channel: "'A'" },
    verify: ([a, b]) => {
      assert.deepEqual([a.gap, a.total_gap, a.region_gap, a.movement_share], [-3, -2, -2, 0.75]);
      assert.deepEqual([a.screening_flag, b.screening_flag], [true, false]);
    },
  },
  {
    name: 'anomaly/persistent-anomaly',
    params: event,
    bad: { minimum_run: '0' },
    verify: (rows) => {
      assert.equal(rows.length, 1);
      assert.deepEqual([rows[0].direction, rows[0].flagged_days, rows[0].total_gap], [1, 2, 6]);
    },
    detail: (rows) => {
      assert.equal(rows.length, 4);
      assert.deepEqual(
        rows.map((r) => r.value - r.baseline),
        [2, 4, -5, 0]
      );
    },
  },
  {
    name: 'association/correlation-matrix',
    params: {
      entity_id: 'i',
      feature: 'f',
      value: 'v',
      target_feature: "'y'",
      minimum_pairs: '3',
      source_relation: "(VALUES (1,'x',2),(2,'x',3),(3,'x',4),(1,'y',9),(2,'y',7),(3,'y',5)) t(i,f,v)",
    },
    bad: { target_feature: "'missing'" },
    verify: ([r]) => {
      assert.deepEqual([r.paired_n, r.involves_target], [3, true]);
      close(r.pearson_r, -1);
    },
  },
  {
    name: 'association/nonlinear-association',
    params: {
      ...pairs,
      bin_count: '3',
      minimum_pairs_per_bin: '2',
      source_relation: '(VALUES (1,1,9),(2,2,7),(3,3,2),(4,4,2),(5,5,7),(6,6,9)) t(i,a,b)',
    },
    bad: { entity_id: '1' },
    verify: (rows) =>
      assert.deepEqual(
        rows.map((r) => r.profile_value),
        [8, 2, 8]
      ),
  },
  {
    name: 'association/simpsons-paradox',
    params: {
      stratum: 's',
      exposure: 'g',
      successes: 'n',
      eligible: 'd',
      exposure_a: "'a'",
      exposure_b: "'b'",
      source_relation: "(VALUES ('X','a',81,90),('X','b',10,10),('Y','a',2,10),('Y','b',27,90)) t(s,g,n,d)",
    },
    bad: {
      eligible: "CASE WHEN g='a' AND s='Y' THEN 0 ELSE d END",
      successes: "CASE WHEN g='a' AND s='Y' THEN 0 ELSE n END",
    },
    verify: ([a, b]) => {
      assert.equal(a.reversal_status, 'strict_reversal');
      close(a.overall_difference, -0.46);
      close(b.standardized_rate_b - b.standardized_rate_a, 0.1);
    },
  },
  {
    name: 'association/stratified-association',
    params: {
      ...pairs,
      stratum: 's',
      minimum_pairs: '3',
      source_relation: `(VALUES (1,'A',1,3),(2,'A',2,2),(3,'A',3,1),
                        (4,'B',10,12),(5,'B',11,11),(6,'B',12,10),(7,'B',NULL,12)) t(i,s,a,b)`,
    },
    bad: { entity_id: '1' },
    verify: ([total, a, b]) => {
      assert.equal(total.scope, 'overall');
      assert.ok(total.pearson_r > 0.9);
      assert.equal(total.excluded_pairs, 1);
      close(a.pearson_r, -1);
      close(b.pearson_r, -1);
    },
    detail: (rows) =>
      assert.deepEqual(
        rows.map((r) => r.x + r.y),
        [4, 4, 4, 22, 22, 22]
      ),
  },
  {
    name: 'trend/change-point',
    params: {
      ...daily,
      candidate_start: "'2026-01-03'",
      candidate_end: "'2026-01-06'",
      window_days: '2',
      source_relation: days([2, 2, 2, 6, 6, 6]),
    },
    bad: { window_days: '0' },
    verify: (rows) =>
      assert.deepEqual(
        rows.map((r) => r.level_shift),
        [2, 4, 2]
      ),
  },
  {
    name: 'trend/significant-change',
    params: {
      event_date: 'd',
      amount: 'v',
      segment: "'A'",
      minimum_amount_change: '5',
      baseline_start: "'2026-01-01'",
      baseline_end: "'2026-01-03'",
      current_start: "'2026-01-03'",
      current_end: "'2026-01-05'",
      source_relation: days([10, 10, 14, 14]),
    },
    bad: { current_start: "'2026-01-02'" },
    verify: ([r]) => assert.deepEqual([r.absolute_change, r.material_change_flag, r.relative_change], [8, true, 0.4]),
  },
  {
    name: 'trend/sustained-trend',
    params: {
      ...daily,
      display_start: "'2026-01-04'",
      display_end: "'2026-01-07'",
      window_days: '2',
      minimum_gap: '1',
      minimum_run: '2',
      source_relation: days([1, 2, 3, 4, 5, 1]),
    },
    bad: { minimum_gap: '0' },
    verify: (rows) => {
      assert.deepEqual(
        rows.map((r) => r.run_days),
        [1, 2, 0]
      );
      assert.deepEqual(
        rows.map((r) => r.sustained_flag),
        [false, true, false]
      );
    },
  },
  {
    name: 'trend/trend-divergence',
    params: {
      ...daily,
      series: 's',
      is_overall: 'o',
      start_date: "'2026-01-01'",
      end_date: "'2026-01-04'",
      minimum_days: '3',
      minimum_slope: '0.5',
      source_relation: `(VALUES ('2026-01-01','all',true,20),('2026-01-02','all',true,22),('2026-01-03','all',true,24),
                        ('2026-01-01','part',false,10),('2026-01-02','part',false,9),('2026-01-03','part',false,8)) t(d,s,o,v)`,
    },
    bad: { is_overall: 'false' },
    verify: ([a, b]) => {
      assert.equal(b.comparison_status, 'opposite_direction');
      assert.deepEqual([a.daily_slope, b.daily_slope, b.endpoint_index], [2, -1, 80]);
    },
    detail: (rows) => {
      assert.equal(rows.length, 6);
      assert.deepEqual(
        rows.filter((r) => r.series === 'part').map((r) => r.level_index),
        [100, 90, 80]
      );
    },
  },
  {
    name: 'scenario/opportunity-impact',
    params: {
      segment: 's',
      eligible: 'd',
      successes: 'n',
      target_rate: 'target',
      adoption_fraction: 'adoption',
      unit_benefit: 'benefit',
      unit_targeting_cost: 'cost',
      fixed_cost: 'fixed',
      source_relation: "(VALUES ('X',100,40,0.6,0.5,10,1,20)) t(s,d,n,target,adoption,benefit,cost,fixed)",
    },
    bad: { adoption_fraction: '1.1' },
    verify: ([r]) => {
      close(r.additional_successes, 10);
      close(r.scenario_net_value, 30);
      close(r.break_even_fraction, 0.2);
    },
  },
];
