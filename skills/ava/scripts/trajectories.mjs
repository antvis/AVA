// Positive level series on a common calendar. No inferred frequency or benchmark.
import { rows, requireValue as check, sum, rateGapPP } from './analyze.mjs';

const pct = (end, start) => rateGapPP(1, 1, end, start);
function centered(values) {
  // Center relative to one observation so constant changes have exactly zero variance.
  const offsets = values.map((v) => v - values[0]);
  const avg = sum(offsets) / offsets.length;
  return offsets.map((v) => v - avg);
}
const dot = (a, b) => sum(a.map((v, i) => v * b[i]));
function decline(values) {
  let high = 0,
    peak = 0,
    bottom = 0,
    depth = 0;
  values.forEach((v, i) => {
    if (v >= values[high]) high = i; // Latest tied peak, first tied trough.
    const change = pct(v, values[high]);
    if (change < depth) {
      depth = change;
      peak = high;
      bottom = i;
    }
  });
  if (!depth) return null;
  const recovery = values.findIndex((v, i) => i > bottom && v >= values[peak]);
  return { peak, bottom, depth, recovery };
}

export function trajectoryViews(result, { period, measures, benchmark, window, periodsPerYear }, zh = false) {
  const data = [...rows(result)];
  check(
    Array.isArray(measures) &&
      measures.length >= 2 &&
      new Set([period, ...measures]).size === measures.length + 1 &&
      measures.every((k) => typeof k === 'string' && k && !k.startsWith('ok_')),
    'Specify distinct level columns.'
  );
  check(benchmark === undefined || measures.includes(benchmark), 'Unknown benchmark.');
  check(
    [window, periodsPerYear].every((n) => n === undefined || (Number.isSafeInteger(n) && n > 0)),
    'Invalid observation window.'
  );
  const date = (r) => String(r[period]);
  const size = date(data[0]).length;
  check(
    data.length >= 3 &&
      data.every((r) => {
        const d = date(r);
        if (size !== d.length || !/^\d{4}(-\d\d(-\d\d)?)?$/.test(d)) return false;
        const t = Date.parse(d);
        return Number.isFinite(t) && new Date(t).toISOString().startsWith(d);
      }),
    'Use consistent ISO days, months or years and at least three observations.'
  );
  data.sort((a, b) => date(a).localeCompare(date(b)));
  const dates = data.map(date),
    last = data.length - 1;
  check(new Set(dates).size === dates.length, 'Duplicate period.');
  // Only count calendar gaps. Session-based calendars can legitimately omit dates.
  const ordinal = (d) =>
    size === 10 ? Date.parse(d) / 86400000 : size === 7 ? Number(d.slice(0, 4)) * 12 + Number(d.slice(5)) : Number(d);
  const gaps = dates.slice(1).filter((d, i) => ordinal(d) !== ordinal(dates[i]) + 1).length;
  const calendar = gaps
    ? {
        gaps,
        basis: 'observed',
        warning:
          'Observations span gaps in the calendar. Check the expected frequency before interpreting volatility and time windows.',
      }
    : { gaps };
  const raw = new Map(
    measures.map((key) => {
      const values = data.map((r) => r[key]);
      check(
        values.every((p) => Number.isFinite(p) && p > 0 && p <= Number.MAX_SAFE_INTEGER),
        'Incomplete or nonpositive series: ' + key
      );
      return [
        key,
        { values, dd: decline(values), changes: centered(values.slice(1).map((v, i) => pct(v, values[i]))) },
      ];
    })
  );
  const ref = raw.get(benchmark),
    common = ref?.dd;
  const monthly = [],
    annual = [];
  const observations = window ?? Math.floor(last / 2);
  const metrics = measures.map((entity) => {
    const { values, dd, changes } = raw.get(entity);
    const variance = dot(changes, changes);
    const scale = ref && Math.sqrt(variance * dot(ref.changes, ref.changes));
    const recovered = dd && dd.recovery >= 0;
    let previous = 0;
    dates.forEach((day, i) => {
      const next = dates[i + 1];
      if (!i || day.slice(0, 7) !== next?.slice(0, 7))
        monthly.push({ entity, date: day, index: rateGapPP(0, 1, values[i], values[0]) });
      if (day.slice(0, 4) !== next?.slice(0, 4)) {
        const year = day.slice(0, 4);
        const boundary = year === dates[0].slice(0, 4) || i === last;
        annual.push({
          entity,
          year,
          changePct:
            i > previous && +year - +dates[previous].slice(0, 4) <= 1 ? pct(values[i], values[previous]) : null,
          boundary,
        });
        previous = i;
      }
    });
    return {
      entity,
      totalPct: pct(values[last], values[0]),
      recentPct: last >= observations ? pct(values[last], values[last - observations]) : null,
      volatilityPct: Math.sqrt((variance / (last - 1)) * (periodsPerYear ?? 1)),
      drawdownPct: dd?.depth ?? 0,
      peak: dd ? dates[dd.peak] : null,
      trough: dd ? dates[dd.bottom] : null,
      recovered: recovered ? dates[dd.recovery] : null,
      recoverySteps: recovered ? dd.recovery - dd.peak : null,
      recoveryDays:
        recovered && size === 10 ? (Date.parse(dates[dd.recovery]) - Date.parse(dates[dd.peak])) / 86400000 : null,
      reboundSteps: recovered ? dd.recovery - dd.bottom : null,
      commonPct: common ? pct(values[common.bottom], values[common.peak]) : null,
      correlation: scale ? dot(changes, ref.changes) / scale : null,
    };
  });
  const coverage = {
    ...calendar,
    first: dates[0],
    last: dates[last],
    observations: data.length,
    changePairs: last,
    periodsPerYear,
    recentStart: dates[last - observations] ?? null,
    window: observations,
    benchmark,
    commonStart: common ? dates[common.peak] : null,
    commonEnd: common ? dates[common.bottom] : null,
  };
  // Only propagate checks that actually came from the input query.
  const checked = data.every((r) => Object.keys(r).some((k) => k.startsWith('ok_')));
  for (const table of [metrics, monthly, annual]) {
    for (const row of table) {
      check(
        Object.values(row).every((v) => typeof v !== 'number' || Number.isFinite(v)),
        'Nonfinite series statistic.'
      );
      if (checked) row.ok_input = true;
    }
  }
  // Keep names and units with the formulas so a report cannot relabel one metric as another.
  const definitions = zh
    ? {
        totalPct: ['全期累计变化率', '%'],
        recentPct: [`近 ${observations} 个观测间隔的变化率`, '%'],
        volatilityPct: [periodsPerYear ? '年化波动率' : '逐期变化率的标准差', '%'],
        drawdownPct: ['最大回撤', '%'],
        recoveryDays: ['收复前高用时', ' 天'],
        recoverySteps: ['收复前高所需的间隔数', ' 个观测间隔'],
        reboundSteps: ['从谷底回升至前高所需的间隔数', ' 个观测间隔'],
        commonPct: ['基准下行区间内的变化率', '%'],
        correlation: ['与基准变化率的相关系数', ''],
      }
    : {
        totalPct: ['Cumulative change', '%'],
        recentPct: [`Change over the last ${observations} observation intervals`, '%'],
        volatilityPct: [periodsPerYear ? 'Annualized volatility' : 'Standard deviation of period returns', '%'],
        drawdownPct: ['Maximum drawdown', '%'],
        recoveryDays: ['Time to regain the prior peak', ' days'],
        recoverySteps: ['Time from peak to recovery', ' observation intervals'],
        reboundSteps: ['Time from trough to recovery', ' observation intervals'],
        commonPct: ['Change during the benchmark drawdown', '%'],
        correlation: ['Correlation with benchmark returns', ''],
      };
  return { metrics, monthly, annual, coverage, definitions };
}
