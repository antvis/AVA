import { beforeAll, describe, expect, it } from 'vitest';

import { offlineFixtures } from '../evals/visualization/benchmark.mjs';
import cases from '../evals/visualization/cases.json';
import { evaluateCase } from '../evals/visualization/evaluate.mjs';
import { declarationSchema } from '../src/contracts/visualization-declaration';
import { bindVisualization } from '../src/visualization/binding';

import type { ChartType } from '../src/types';

type Row = Record<string, unknown>;
type Archive = { chartType: ChartType; config: { data: Row[]; annotations: Row[]; [key: string]: unknown } };
const item = (id: string) => cases.find((c) => c.id === id)!;
const score = (id: string, archive: object, text?: string) => evaluateCase(archive, item(id), text).checks;
const passed = (id: string, archive: object) => Object.values(score(id, archive)).every(Boolean);
let fixtures: Map<string, { latest: { type: ChartType } | null }>;

beforeAll(async () => {
  fixtures = await offlineFixtures(cases, false);
});

function bind(id: string) {
  const plan = fixtures.get(id)!.latest!;
  return bindVisualization(item(id).data, declarationSchema(plan.type).parse(plan)) as unknown as Archive;
}

describe('visualization evaluation against the source data', () => {
  it('evaluates all 45 fixture declarations and checks each independent reference config', () => {
    for (const { id, referenceConfig, expected } of cases) {
      const plan = fixtures.get(id)!.latest;
      const result = plan ? bind(id) : { chartType: null };
      expect(score(id, result).fidelity, id).toBeTypeOf('boolean');
      if (referenceConfig)
        expect(passed(id, { chartType: expected.chartTypes[0], config: referenceConfig }), id).toBe(true);
    }
  });

  it('detects a missing channel, misaligned weeks, duplicate metrics and incorrect pairing', () => {
    const traffic = bind('stacked-traffic');
    expect(passed('stacked-traffic', traffic)).toBe(true);
    const aliases: Record<string, string> = { app: 'App', web: '网页端', phone: '电话' };
    for (const row of traffic.config.data) row.group = aliases[String(row.group)];
    expect(passed('stacked-traffic', traffic)).toBe(true);
    traffic.config.data = traffic.config.data.filter((p) => p.group !== '电话');
    expect(score('stacked-traffic', traffic).fidelity).toBe(false);

    const axes = bind('different-units');
    expect(passed('different-units', axes)).toBe(true);
    const series = axes.config.series as { data: number[] }[];
    series[1].data.reverse();
    expect(score('different-units', axes).fidelity).toBe(false);
    series[1].data = series[0].data;
    expect(score('different-units', axes).fidelity).toBe(false);
    const points = item('different-units').data.map((row: Row) => ({ x: row.visits, y: row.aov_yuan }));
    expect(passed('different-units', { chartType: 'scatter', config: { data: points } })).toBe(true);
  });

  it('checks missing cells even when the top cell is correct', () => {
    const id = 'missing-matrix';
    const chart = bind(id);
    expect(passed(id, chart)).toBe(true);
    const missing = chart.config.data.find((p) => p.value === null)!;
    missing.value = 0;
    expect(score(id, chart)).toMatchObject({ targets: true, fidelity: false });
    chart.config.data = chart.config.data.filter((p) => p !== missing);
    expect(score(id, chart).fidelity).toBe(false);
  });

  it('checks the waterfall balance and the sign of every change', () => {
    const id = 'revenue-bridge';
    const chart = bind(id);
    expect(passed(id, chart)).toBe(true);
    const closing = chart.config.data.at(-1)!;
    closing.isTotal = false;
    expect(score(id, chart).fidelity).toBe(false);
    closing.isTotal = true;
    chart.config.data[2].value = 70;
    expect(score(id, chart).fidelity).toBe(false);
  });

  it('requires edge directions and branch labels, and also accepts 11 stacked service-table pairs', () => {
    const pipeline = bind('pipeline-order');
    expect(passed('pipeline-order', pipeline)).toBe(true);
    const graph = pipeline.config.data as unknown as { edges: Row[] };
    delete graph.edges[2].name;
    expect(score('pipeline-order', pipeline).fidelity).toBe(false);

    const id = 'shared-owners';
    expect(passed(id, bind(id))).toBe(true);
    const data = item(id).data.map((row: Row) => ({ category: row.table, group: row.service, value: 1 }));
    const bars = { chartType: 'bar', config: { stack: true, data } };
    expect(passed(id, bars)).toBe(true);
    data[0] = data[1];
    expect(score(id, bars).fidelity).toBe(false);
  });

  it('allows a computed first-place table highlight but checks every order and reason', () => {
    const id = 'auditable-records';
    const table = bind(id);
    expect(table.config.annotations[0].type).toBe('topN');
    expect(passed(id, table)).toBe(true);
    delete table.config.data[1].reason;
    expect(score(id, table)).toMatchObject({ targets: true, fidelity: false });
  });

  it('checks visible summary facts independently of the highlight selector', () => {
    const id = 'management-brief';
    const brief = bind(id);
    expect(score(id, brief).fidelity).toBe(true);
    const listed = (brief.config.text as string).replace('change_pct = 9', 'metric = 请求量 · change_pct = 9');
    expect(score(id, brief, listed).fidelity).toBe(true);
    expect(score(id, brief, listed.replace('change_pct = 9', 'change_pct = 90')).fidelity).toBe(false);
    const text = item(id).referenceConfig!.text!;
    const result = { chartType: 'summary', config: item(id).referenceConfig };
    const compact = text.replace('增加 9%', '增9%').replace('下降 4%', '降4%');
    expect(score(id, result, compact)).toMatchObject({ selector: true, fidelity: true });
    expect(score(id, result, compact.replace('降4%', '增4%')).fidelity).toBe(false);
    expect(score(id, result, text.replace('下降 4%', '增长 4%'))).toMatchObject({ selector: true, fidelity: false });
    expect(score(id, result, text.replace('排查长请求', ''))).toMatchObject({ selector: true, fidelity: false });
  });

  it('does not give credit for a hard-coded outlier with no band or an invented closing boundary', () => {
    const id = 'changing-bounds';
    const chart = bind(id);
    expect(passed(id, chart)).toBe(true);
    (chart.config.annotations[0].range as unknown[]).push(['Thu', 15, 25]);
    expect(score(id, chart)).toMatchObject({ targets: true, fidelity: false });
    chart.config.annotations = [{ type: 'point', data: { time: 'Tue' } }];
    expect(score(id, chart)).toMatchObject({ targets: true, fidelity: false });
  });

  it('checks the entire Pareto distribution before resolving the 80% cutoff', () => {
    const id = 'cumulative-share';
    const chart = bind(id);
    expect(passed(id, chart)).toBe(true);
    const data = chart.config.data;
    for (const rows of [
      data.slice(0, 5),
      [...data.slice(0, -1), { ...data.at(-1), category: data[0].category }],
      [...data.slice(0, -1), { ...data.at(-1), group: 'unexpected' }],
      [...data.slice(0, 5), ...data.slice(5).reverse()],
    ]) {
      expect(score(id, { ...chart, config: { ...chart.config, data: rows } }).verified).toBe(false);
    }
    chart.config.annotations.push({ type: 'pareto', threshold: 0.8 });
    expect(score(id, chart).verified).toBe(false);
  });

  it('requires the actual ceiling or the first strict exceedance and rejects contradictory extra marks', () => {
    const id = 'threshold-direction';
    const chart = bind(id);
    expect(passed(id, chart)).toBe(true);
    chart.config.annotations = [{ type: 'point', data: { time: 'Wed' } }];
    expect(passed(id, chart)).toBe(true);
    for (const extra of [
      { type: 'thresholdY', threshold: 200 },
      { type: 'thresholdX', threshold: 'Tue' },
      { type: 'bottomN', n: 1 },
      { type: 'event', data: { time: 'Tue' } },
    ]) {
      chart.config.annotations.push(extra);
      expect(score(id, chart).fidelity).toBe(false);
      chart.config.annotations.pop();
    }
    chart.config.annotations = [{ type: 'point', data: { time: 'Tue' } }];
    expect(score(id, chart).fidelity).toBe(false);
  });

  it('checks all displayed columns, including keys that only appear after the first row', () => {
    const id = 'auditable-records';
    const chart = bind(id);
    chart.config.data[1].extra = '核对';
    const text =
      '标题\norder\tamount\treason\textra\nA45\t180\t重复收款\t\nC18\t90\t异常退款\t核对\nB11\t25\t未收到回调\t';
    expect(score(id, chart, text)).toMatchObject({ tableVisible: true, fidelity: true });
    expect(score(id, chart, text.replace(/\t(extra|核对)?(?=\n|$)/g, ''))).toMatchObject({
      tableVisible: false,
      fidelity: true,
    });
    expect(score(id, chart, text.replace('异常退款', ''))).toMatchObject({ tableVisible: false });
  });

  it('checks conflict durations or time intervals and rejects raw schedules and wrong times', () => {
    const id = 'resource-overlap';
    expect(score(id, { chartType: 'table', config: { data: item(id).data } }).fidelity).toBe(false);
    const data = [
      { task: 'M1 校准和测试', time: '09:00–09:30' },
      { task: 'M2 切割和清洗', time: '冲突 5 分钟' },
    ];
    const chart = { chartType: 'table', config: { data } };
    expect(passed(id, chart)).toBe(true);
    data[1].time = '15 分钟';
    expect(score(id, chart).fidelity).toBe(false);
  });

  it('accepts a translated OHLC amplitude column and verifies dates and values', () => {
    const id = 'ohlc-session';
    const chart = bind(id);
    for (const row of chart.config.data) {
      row['振幅'] = row.amplitude;
      delete row.amplitude;
    }
    expect(passed(id, chart)).toBe(true);
    chart.config.data[1]['振幅'] = 18;
    expect(score(id, chart).fidelity).toBe(false);
  });

  it('requires cohort age, checks actual zeros and rejects made-up future values', () => {
    const id = 'cohort-retention';
    const data = item(id).data.map((row: Row) => ({
      joined: row.joined,
      age: Number(row.month) - Number(row.joined),
      retention: Number(row.active) / Number(row.initial),
    }));
    const chart = { chartType: 'table', config: { data } };
    expect(passed(id, chart)).toBe(true);
    const cells = data.map(({ joined, age, retention }) => ({ row: joined, column: String(age), value: retention }));
    const grid = (value: number | null) => ({
      chartType: 'heatmap',
      config: { data: [...cells, { row: '03', column: '1', value }] },
    });
    expect(passed(id, grid(null))).toBe(true);
    expect(passed(id, grid(0))).toBe(false);
    data.push({ joined: '03', age: 1, retention: 0 });
    expect(score(id, chart).fidelity).toBe(false);
    data.pop();
    data.splice(2, 1);
    expect(score(id, chart).fidelity).toBe(false);
  });

  it('checks each frequency, including when a bad pair still sums to 39', () => {
    const id = 'dense-observations';
    const chart = bind(id);
    expect(passed(id, chart)).toBe(true);
    const cells = chart.config.data.map(({ x, y, size }) => ({ row: 'y=' + y, column: 'x=' + x, value: size }));
    const heatmap = { chartType: 'heatmap', config: { data: cells } };
    expect(passed(id, heatmap)).toBe(true);
    cells[3].value = 7;
    cells[4].value = 12;
    expect(score(id, heatmap).fidelity).toBe(false);
    chart.config.data = chart.config.data.slice(0, 1);
    expect(score(id, chart).fidelity).toBe(false);
  });
});
