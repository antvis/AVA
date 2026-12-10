// Analyze complete, scoped query results. The caller supplies business semantics.
import { createHash } from 'node:crypto';

export function formatNumber(value, locale = 'en-US') {
  if (!Number.isFinite(value)) return '—';
  const options =
    Math.abs(value) > 0 && Math.abs(value) < 0.01 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 };
  return new Intl.NumberFormat(locale, options).format(value);
}

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const clamp = (x) => Math.min(1, Math.max(0, x));
function quantile(xs, p) {
  const sorted = [...xs].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  return sorted[Math.floor(index)] + (sorted[Math.ceil(index)] - sorted[Math.floor(index)]) * (index % 1);
}
function number(value, field) {
  if (value === null || value === undefined || value === '') return null;
  requireValue(
    typeof value === 'number' ||
      (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)),
    'Non-numeric value in ' + field
  );
  const n = Number(value);
  requireValue(Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER, 'Unsafe number in ' + field);
  return n;
}
function label(value, field) {
  requireValue(
    ['number', 'string'].includes(typeof value) && String(value).trim(),
    'Missing group or period: ' + field
  );
  return String(value);
}
export const kinds = [
  'level-change',
  'streak',
  'largest-step',
  'unusual-period',
  'turning-point',
  'leader',
  'concentration',
  'group-gap',
  'outlier',
  'rank-change',
  'contribution',
  'rate-mix',
  'association',
  'crossing',
  'distribution-shift',
  'observed-range',
  'dominance',
  'evenness',
  'skewness',
  'tail-weight',
  'two-peaks',
  'weekday-pattern',
  'level-shift',
  'latest-step',
  'temporal-correlation',
  'rank-correlation-gap',
  'cross-cell',
  'sensitivity',
];
function checkedPeriods(labels, supplied) {
  if (supplied !== undefined) {
    requireValue(
      Array.isArray(supplied) &&
        supplied.length &&
        supplied.every((s) => typeof s === 'string' && s) &&
        new Set(supplied).size === supplied.length &&
        labels.every((s) => supplied.includes(s)),
      'periodOrder must list unique ordered labels covering every observed period'
    );
    return supplied;
  }
  // Expand calendar steps so renderer and adjacent-period checks preserve missing observations.
  const patterns = [
    [/^\d{4}$/, 'year'],
    [/^\d{4}-(0[1-9]|1[0-2])$/, 'month'],
    [/^\d{4}-\d{2}-\d{2}$/, 'day'],
  ];
  const kind = patterns.find(([re]) => labels.every((s) => re.test(s)))?.[1];
  requireValue(kind, 'Use ISO years, months, dates, or declare periodOrder.');
  const suffix = { year: '-01-01', month: '-01', day: '' }[kind];
  const parse = (s) => {
    const iso = s + suffix;
    const date = new Date(iso + 'T00:00:00Z');
    requireValue(Number.isFinite(+date) && date.toISOString().startsWith(iso + 'T'), 'Invalid calendar period: ' + s);
    return date;
  };
  const sorted = [...labels].sort();
  sorted.forEach(parse);
  const d = parse(sorted[0]),
    last = parse(sorted.at(-1)),
    periods = [];
  while (d <= last) {
    requireValue(periods.length < 20000, 'Aggregate to a coarser period before scanning.');
    periods.push(d.toISOString().slice(0, sorted[0].length));
    if (kind === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1);
    else if (kind === 'month') d.setUTCMonth(d.getUTCMonth() + 1);
    else d.setUTCDate(d.getUTCDate() + 1);
  }
  return periods;
}

function analyzeInput(input, query, plan) {
  const { id, metric, mode, group, period, compare, column } = input;
  const zh = plan.language === 'zh';
  const say = (cn, en) => (zh ? cn : en);
  const fmt = (n) => formatNumber(n, zh ? 'zh-CN' : 'en-US');
  requireValue(
    typeof metric === 'string' && metric.trim() && ['amount', 'level', 'rate'].includes(mode),
    id + ': supply metric and mode (amount, level, rate)'
  );
  requireValue(!query.result.truncated && query.result.data.length, id + ': evidence is empty or truncated');
  requireValue(
    !column || (group && !period && !compare && mode === 'amount'),
    id + ': column requires a count matrix with group, amount, and no time or compare field'
  );
  requireValue(group || period, id + ': supply a group, period, or both');
  const rate = mode === 'rate';
  requireValue(!rate || !input.value, id + ': a rate uses numerator and denominator');
  const fields = [group, period, compare, column]
    .filter(Boolean)
    .concat(rate ? [input.numerator, input.denominator] : [input.value]);
  const names = new Set(query.result.schema.map((c) => c.name));
  requireValue(
    fields.every((f) => typeof f === 'string' && names.has(f)),
    id + ': unknown or missing field'
  );
  requireValue(new Set(fields).size === fields.length, id + ': mapped fields must be distinct');
  requireValue(!rate || !input.unit || input.unit === '%', id + ': rate values are expressed as percentages');
  requireValue(!input.periodOrder || period, id + ': periodOrder requires period');
  requireValue(
    input.scope === undefined || (typeof input.scope === 'string' && input.scope.trim()),
    id + ': scope must be text'
  );
  requireValue(input.unit === undefined || typeof input.unit === 'string', id + ': unit must be text');
  const unit = rate ? '%' : input.unit || '';
  requireValue(
    input.materialChange === undefined || (Number.isFinite(input.materialChange) && input.materialChange > 0),
    id + ': materialChange must be a positive number'
  );
  const deltaUnit = rate ? say(' 个百分点', ' pp') : unit;
  const groups = new Set(),
    grid = new Map();
  let observed = 0;
  for (const row of query.result.data) {
    const p = period || column ? label(row[period || column], period || column) : '';
    const g = group ? label(row[group], group) : '';
    if (!grid.has(p)) grid.set(p, new Map());
    requireValue(!grid.get(p).has(g), id + ': duplicate group/period cell; aggregate to one row per cell in SQL');
    const n = rate ? number(row[input.numerator], input.numerator) : number(row[input.value], input.value);
    const d = rate ? number(row[input.denominator], input.denominator) : null;
    requireValue(!rate || d === null || d >= 0, id + ': negative denominator');
    requireValue(!rate || d !== 0 || n === null || n === 0, id + ': nonzero numerator with zero denominator');
    if (column)
      requireValue(n === null || (Number.isSafeInteger(n) && n >= 0), 'Matrix analysis requires nonnegative counts.');
    const value = rate ? (n !== null && d > 0 ? (n / d) * 100 : null) : n;
    const other = compare ? number(row[compare], compare) : null;
    grid.get(p).set(g, { n, d, value, other });
    groups.add(g);
    if (value !== null) observed++;
  }
  const periods = period
    ? checkedPeriods([...grid.keys()], input.periodOrder)
    : column
    ? [...grid.keys()].sort()
    : [''];
  const members = [...groups].sort();
  const coverage = observed / (members.length * periods.length);
  const exposures = rate
    ? [...grid.values()].flatMap((rows) => [...rows.values()].filter((r) => r.value !== null).map((r) => r.d))
    : [];
  const exposureSupport = exposures.length ? Math.min(1, Math.sqrt(Math.min(...exposures) / 30)) : 1;
  const cell = (p, g) => grid.get(p)?.get(g);
  const total = (p) => {
    const rows = grid.get(p);
    if (!rows || rows.size !== members.length || (group && mode === 'level')) return null;
    const values = [...rows.values()];
    if (rate) {
      if (values.some((r) => r.n === null || r.d === null || (r.d === 0 && r.n !== 0))) return null;
      const d = sum(values.map((r) => r.d));
      return d > 0 ? (100 * sum(values.map((r) => r.n))) / d : null;
    }
    return values.every((r) => r.value !== null) ? sum(values.map((r) => r.value)) : null;
  };
  const scenarios = input.scenarios;
  if (scenarios !== undefined) {
    requireValue(
      period &&
        group &&
        !column &&
        !compare &&
        Array.isArray(scenarios) &&
        scenarios.length === 2 &&
        new Set(scenarios).size === 2 &&
        members.length === 2 &&
        scenarios.every((name) => members.includes(name)),
      id + ': scenarios requires two distinct named series covering the supplied groups and a period'
    );
  }
  const first = periods[0],
    last = periods.at(-1);
  const scoped = period ? last + ' · ' + metric : metric;
  const present = (p) =>
    [...(grid.get(p) || [])]
      .filter(([, r]) => r.value !== null)
      .map(([key, r]) => ({ key, value: r.value }))
      .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  const latest = present(last),
    earliest = present(first),
    found = [];
  const trend = periods.map((key) => ({ key, value: total(key) }));
  const pct = (a, b) => clamp(Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-12));
  function add(kind, claim, effect, support, view, points, value, valueUnit, cue, followUp) {
    if (!Number.isFinite(value) || !points.length || !Number.isFinite(effect)) return;
    const factors = {
      impact: +clamp(effect).toFixed(3),
      support: +clamp(support * exposureSupport).toFixed(3),
      relevance: !plan.focus?.length || plan.focus.includes(kind) ? 1 : 0.35,
    };
    const score = Math.round(100 * factors.impact * (0.5 + 0.5 * factors.support) * factors.relevance);
    found.push({
      id: id + '.' + kind,
      kind,
      metric,
      scope: input.scope ?? query.source,
      queryId: query.queryId,
      claim,
      score,
      factors,
      value,
      valueUnit,
      cue,
      followUp,
      figure: { type: view, unit: view === 'signed' ? valueUnit : unit, points },
      coverage,
      sourceRows: query.result.data.length,
    });
  }
  const firstValue = trend[0].value,
    lastValue = trend.at(-1).value;
  const track = say(
    '比较各组在相同时段的变化，查明哪些组贡献了差额。',
    'Compare groups over the same window to locate contributions.'
  );
  const peer = say(
    '核对组别规模和分母，再看这一差异是否仍然成立。',
    'Check group sizes and denominators before interpreting the gap.'
  );
  const time = say(
    '核对前后时段的覆盖范围，并检查变化是否延续。',
    'Check coverage around this period and whether the change persists.'
  );
  const compareWord = (a, b) =>
    a > b ? say('上升', 'rose') : a < b ? say('下降', 'fell') : say('持平', 'was unchanged');
  function scanCountMatrix() {
    if (column && periods.length >= 2 && members.length >= 2 && coverage === 1) {
      const rowTotals = new Map(members.map((g) => [g, sum(periods.map((p) => cell(p, g).value))]));
      const colTotals = new Map(periods.map((p) => [p, total(p)])),
        overall = sum([...colTotals.values()]);
      const cells = [];
      for (const p of periods)
        for (const g of members) {
          const expected = (rowTotals.get(g) * colTotals.get(p)) / overall,
            actual = cell(p, g).value;
          if (expected >= 5)
            cells.push({
              key: g + ' · ' + p,
              value: actual - expected,
              actual,
              expected,
              residual: (actual - expected) / Math.sqrt(expected),
            });
        }
      cells.sort((a, b) => Math.abs(b.residual) - Math.abs(a.residual));
      const top = cells[0];
      if (top && Math.abs(top.residual) >= 2)
        add(
          'cross-cell',
          say(
            `${top.key}有 ${fmt(top.actual)}${unit}，按行列边际独立分配的参考值为 ${fmt(top.expected)}${unit}。`,
            `${top.key} has ${fmt(top.actual)}${unit} versus ${fmt(
              top.expected
            )}${unit} under the row/column independence reference.`
          ),
          Math.min(1, Math.abs(top.residual) / 5),
          coverage,
          'signed',
          cells.map(({ key, value }) => ({ key, value })),
          top.value,
          unit,
          top.key,
          say(
            '用独立样本核实筛出的格子，并检查是否存在多重比较。',
            'Check the screened cell on independent data and account for multiple comparisons.'
          )
        );
    }
  }
  function scanTime() {
    if (!period) return;
    if (periods.length >= 2 && firstValue !== null && lastValue !== null && firstValue !== lastValue) {
      add(
        'level-change',
        say(
          `${first} 至 ${last}，${metric}从 ${fmt(firstValue)}${unit} 变为 ${fmt(lastValue)}${unit}。`,
          `${metric} changed from ${fmt(firstValue)}${unit} in ${first} to ${fmt(lastValue)}${unit} in ${last}.`
        ),
        pct(firstValue, lastValue),
        coverage,
        'line',
        trend,
        lastValue - firstValue,
        deltaUnit,
        say('期末与期初之差', 'Endpoint difference'),
        track
      );
    }
    const changes = [];
    for (let i = 1; i < trend.length; i++) {
      if (trend[i - 1].value !== null && trend[i].value !== null)
        changes.push({ i, delta: trend[i].value - trend[i - 1].value });
    }
    if (changes.length >= 2) {
      const peak = [...changes].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
      if (peak.delta && changes.filter((c) => Math.abs(c.delta) === Math.abs(peak.delta)).length === 1) {
        const p = periods[peak.i];
        add(
          'largest-step',
          say(
            `在可比较的相邻期中，${metric}变动幅度最大的一次发生在 ${periods[peak.i - 1]} 至 ${p}，差值为 ${fmt(
              peak.delta
            )}${deltaUnit}。`,
            `The largest observed adjacent change in ${metric} was ${fmt(peak.delta)}${deltaUnit}, from ${
              periods[peak.i - 1]
            } to ${p}.`
          ),
          Math.abs(peak.delta) / sum(changes.map((c) => Math.abs(c.delta))),
          coverage,
          'line',
          trend,
          peak.delta,
          deltaUnit,
          p,
          time
        );
      }
      let end = trend.length - 1,
        start = end;
      const direction = Math.sign(changes.at(-1).delta);
      while (
        direction &&
        start > 0 &&
        trend[start].value !== null &&
        trend[start - 1].value !== null &&
        Math.sign(trend[start].value - trend[start - 1].value) === direction
      )
        start--;
      if (end - start >= 3)
        add(
          'streak',
          say(
            `从 ${periods[start]} 到 ${last}，${metric}连续 ${end - start} 期${compareWord(
              lastValue,
              trend[start].value
            )}。`,
            `${metric} ${compareWord(lastValue, trend[start].value)} for ${end - start} consecutive steps from ${
              periods[start]
            } to ${last}.`
          ),
          pct(lastValue, trend[start].value),
          coverage,
          'line',
          trend,
          end - start,
          say(' 期', ' steps'),
          last,
          time
        );
      const turns = [];
      for (let i = 1; i < trend.length - 1; i++) {
        const [a, b, c] = trend.slice(i - 1, i + 2).map((p) => p.value);
        if ([a, b, c].every(Number.isFinite) && (b - a) * (c - b) < 0)
          turns.push({
            i,
            size: Math.min(Math.abs(b - a), Math.abs(c - b)),
            base: Math.max(Math.abs(a), Math.abs(b), Math.abs(c)),
          });
      }
      const turn = turns.sort((a, b) => b.size - a.size)[0];
      if (turn)
        add(
          'turning-point',
          say(
            `${metric}在 ${periods[turn.i]} 出现局部转折，当期为 ${fmt(trend[turn.i].value)}${unit}。`,
            `${metric} reversed direction locally at ${periods[turn.i]}, at ${fmt(trend[turn.i].value)}${unit}.`
          ),
          turn.size / turn.base,
          coverage,
          'line',
          trend,
          trend[turn.i].value,
          unit,
          periods[turn.i],
          time
        );
    }
    if (lastValue !== null && trend.length >= 6) {
      const prior = trend
        .slice(0, -1)
        .map((p) => p.value)
        .filter(Number.isFinite);
      if (prior.length >= 5) {
        const mid = quantile(prior, 0.5),
          spread = quantile(prior, 0.75) - quantile(prior, 0.25);
        if (
          Math.abs(lastValue - mid) > 0 &&
          (lastValue < quantile(prior, 0.25) - 1.5 * spread || lastValue > quantile(prior, 0.75) + 1.5 * spread)
        ) {
          add(
            'unusual-period',
            say(
              `${last} 的${metric}为 ${fmt(lastValue)}${unit}，超出此前观测的四分位距筛查范围。`,
              `${metric} at ${last} (${fmt(lastValue)}${unit}) falls outside the earlier observations’ IQR fences.`
            ),
            pct(lastValue, mid),
            coverage * Math.min(prior.length / 10, 1),
            'line',
            trend,
            lastValue,
            unit,
            last,
            time
          );
        }
      }
    }
    if (period && trend.length > 2 && changes.at(-1)?.i === trend.length - 1) {
      const prev = trend.at(-2).value,
        delta = lastValue - prev;
      if (delta)
        add(
          'latest-step',
          say(
            `${metric}从 ${periods.at(-2)} 到 ${last} 变动 ${fmt(delta)}${deltaUnit}。`,
            `From ${periods.at(-2)} to ${last}, ${metric} changed by ${fmt(delta)}${deltaUnit}.`
          ),
          pct(lastValue, prev),
          coverage,
          'line',
          trend,
          delta,
          deltaUnit,
          last,
          time
        );
    }
    if (period && trend.length >= 10 && trend.every((p) => p.value !== null)) {
      const ys = trend.map((p) => p.value),
        avg = mean(ys),
        ss = sum(ys.map((v) => (v - avg) ** 2));
      let prefix = 0,
        best = 0,
        splitAt = 0,
        shift = 0;
      for (let i = 1; i < ys.length; i++) {
        prefix += ys[i - 1] - avg;
        if (i < 4 || ys.length - i < 4 || ss === 0) continue;
        const difference = -prefix / (ys.length - i) - prefix / i;
        const explained = (((i * (ys.length - i)) / ys.length) * difference ** 2) / ss;
        if (explained > best) {
          best = explained;
          splitAt = i;
          shift = difference;
        }
      }
      if (best >= 0.65) {
        const date = periods[splitAt];
        add(
          'level-shift',
          say(
            `以 ${date} 分成前后两段，${metric}的后段均值比前段相差 ${fmt(shift)}${deltaUnit}。`,
            `Splitting at ${date}, the later average ${metric} differs from the earlier average by ${fmt(
              shift
            )}${deltaUnit}.`
          ),
          best,
          coverage,
          'line',
          trend,
          shift,
          deltaUnit,
          date,
          say(
            '更换分段边界，检查差异是否仍在；平滑趋势也可能产生这一结果。',
            'Try nearby splits. A smooth trend can also produce this contrast.'
          )
        );
      }
      if (periods.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p)) && !input.periodOrder) {
        const weekdays = Array.from({ length: 7 }, () => []);
        for (const p of trend) weekdays[new Date(p.key + 'T00:00:00Z').getUTCDay()].push(p.value);
        if (weekdays.every((ds) => ds.length >= 4)) {
          const days = zh
            ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
            : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
          const pts = weekdays.map((ds, i) => ({ key: days[i], value: mean(ds) })),
            order = [...pts].sort((a, b) => b.value - a.value);
          const high = order[0],
            low = order.at(-1);
          if (high.value > order[1].value && pct(high.value, low.value) >= 0.1)
            add(
              'weekday-pattern',
              say(
                `按星期比较日均${metric}，${high.key}最高，比最低值高 ${fmt(high.value - low.value)}${deltaUnit}。`,
                `${high.key} had the highest weekday average for ${metric}, ${fmt(
                  high.value - low.value
                )}${deltaUnit} above the minimum.`
              ),
              pct(high.value, low.value),
              coverage,
              'bars',
              pts,
              high.value,
              unit,
              high.key,
              time
            );
        }
      }
    }
  }
  function scanGroups() {
    if (!column && group && latest.length >= 2 && latest.length === members.length) {
      const [top, next] = latest,
        bottom = latest.at(-1);
      if (top.value > next.value)
        add(
          'leader',
          say(
            `${scoped}以 ${top.key} 最高，为 ${fmt(top.value)}${unit}，领先 ${next.key} ${fmt(
              top.value - next.value
            )}${deltaUnit}。`,
            `${top.key} leads on ${scoped} at ${fmt(top.value)}${unit}, ahead of ${next.key} by ${fmt(
              top.value - next.value
            )}${deltaUnit}.`
          ),
          pct(top.value, next.value),
          1,
          'bars',
          latest,
          top.value,
          unit,
          top.key,
          peer
        );
      if (rate && top.value > bottom.value)
        add(
          'group-gap',
          say(
            `${scoped}最高与最低观测值相差 ${fmt(top.value - bottom.value)} 个百分点（${top.key}、${bottom.key}）。`,
            `The observed high–low gap in ${scoped} is ${fmt(top.value - bottom.value)} pp (${top.key} and ${
              bottom.key
            }).`
          ),
          pct(top.value, bottom.value),
          coverage,
          'bars',
          latest,
          top.value - bottom.value,
          deltaUnit,
          top.key,
          peer
        );
      if (mode === 'amount' && bottom.value >= 0 && total(last) > 0) {
        let accumulated = 0,
          count = 0;
        while (accumulated < total(last) * 0.8 && count < latest.length) accumulated += latest[count++].value;
        if (count < latest.length)
          add(
            'concentration',
            say(
              `${scoped}按贡献排序，前 ${count} 组占总量的 ${fmt((100 * accumulated) / total(last))}%。`,
              `The largest ${count} groups account for ${fmt((100 * accumulated) / total(last))}% of ${scoped}.`
            ),
            1 - count / latest.length,
            1,
            'bars',
            latest,
            (100 * accumulated) / total(last),
            '%',
            say(`前 ${count} / ${latest.length} 组累计占比`, `Share of top ${count} of ${latest.length} groups`),
            peer
          );
      }
      const values = latest.map((p) => p.value),
        mu = mean(values);
      const std = Math.sqrt(mean(values.map((v) => (v - mu) ** 2)));
      if (mode === 'amount' && bottom.value >= 0 && total(last) > 0 && top.value > total(last) / 2) {
        const share = (100 * top.value) / total(last);
        add(
          'dominance',
          say(
            `${top.key}占${scoped}总量的 ${fmt(share)}%。`,
            `${top.key} accounts for ${fmt(share)}% of total ${scoped}.`
          ),
          share / 100,
          coverage,
          'bars',
          latest,
          share,
          '%',
          top.key,
          peer
        );
      }
      if (latest.length >= 4 && bottom.value >= 0 && mu > 0 && std / mu <= 0.05) {
        add(
          'evenness',
          say(
            `${scoped}各组数值接近，最低为 ${fmt(bottom.value)}${unit}，最高为 ${fmt(top.value)}${unit}。`,
            `Values of ${scoped} are similar across groups, ranging from ${fmt(bottom.value)}${unit} to ${fmt(
              top.value
            )}${unit}.`
          ),
          0.5,
          coverage,
          'bars',
          latest,
          top.value - bottom.value,
          deltaUnit,
          say('极差', 'Range'),
          peer
        );
      }
      if (latest.length >= 8 && std > 0) {
        const median = quantile(values, 0.5),
          z = values.map((v) => (v - mu) / std),
          skew = mean(z.map((v) => v ** 3)),
          excess = mean(z.map((v) => v ** 4)) - 3;
        if (Math.abs(skew) >= 1)
          add(
            'skewness',
            say(
              `${scoped}分布不对称，均值 ${fmt(mu)}${unit}，中位数 ${fmt(median)}${unit}。`,
              `The distribution of ${scoped} is asymmetric: mean ${fmt(mu)}${unit}, median ${fmt(median)}${unit}.`
            ),
            clamp(Math.abs(skew) / 3),
            coverage,
            'bars',
            latest,
            median,
            unit,
            say('中位数', 'Median'),
            peer
          );
        if (latest.length >= 20 && excess >= 2)
          add(
            'tail-weight',
            say(
              `${scoped}有较远的尾部观测，样本的超额峰度为 ${fmt(excess)}。`,
              `The observed ${scoped} distribution has distant tails, with excess kurtosis ${fmt(excess)}.`
            ),
            clamp(excess / 8),
            coverage,
            'bars',
            latest,
            excess,
            '',
            say('超额峰度', 'Excess kurtosis'),
            peer
          );
        if (latest.length >= 40) {
          const n = Math.min(16, Math.ceil(Math.sqrt(latest.length))),
            bins = Array(n).fill(0),
            width = (top.value - bottom.value) / n;
          for (const v of values) bins[Math.min(n - 1, Math.floor((v - bottom.value) / width))]++;
          const peaks = bins.flatMap((v, i) =>
            v >= 0.12 * values.length && v > (bins[i - 1] ?? -1) && v > (bins[i + 1] ?? -1) ? [i] : []
          );
          const pair = peaks.flatMap((a, i) =>
            peaks
              .slice(i + 1)
              .filter((b) => b - a >= 2 && Math.min(...bins.slice(a + 1, b)) < 0.5 * Math.min(bins[a], bins[b]))
              .map((b) => [a, b])
          )[0];
          if (pair) {
            const pts = bins.map((v, i) => ({
              key: fmt(bottom.value + i * width) + '–' + fmt(bottom.value + (i + 1) * width),
              value: v,
            }));
            add(
              'two-peaks',
              say(
                `把${scoped}分为 ${n} 个等宽区间后，${pts[pair[0]].key} 与 ${pts[pair[1]].key} 各有一个计数峰。`,
                `In ${n} equal-width bins of ${scoped}, counts peak locally in ${pts[pair[0]].key} and ${
                  pts[pair[1]].key
                }.`
              ),
              0.65,
              coverage,
              'bars',
              pts,
              n,
              say(' 个区间', ' bins'),
              say('分箱数', 'Bins'),
              say('更换分箱宽度，检查两个峰是否保留。', 'Vary the bin width and check whether both peaks persist.')
            );
            found.at(-1).figure.unit = say(' 组', ' groups');
          }
        }
      }
      if (latest.length >= 5) {
        const vs = latest.map((p) => p.value),
          q1 = quantile(vs, 0.25),
          q3 = quantile(vs, 0.75),
          spread = q3 - q1;
        const unusual = latest.filter((p) => p.value < q1 - 1.5 * spread || p.value > q3 + 1.5 * spread);
        if (unusual.length) {
          const mid = quantile(vs, 0.5),
            point = unusual.sort((a, b) => Math.abs(b.value - mid) - Math.abs(a.value - mid))[0];
          add(
            'outlier',
            say(
              `${point.key}的${scoped}为 ${fmt(point.value)}${unit}，落在组间四分位距筛查界限以外。`,
              `${point.key} is outside the group IQR fences for ${scoped} at ${fmt(point.value)}${unit}.`
            ),
            pct(point.value, mid),
            Math.min(latest.length / 10, 1),
            'bars',
            latest,
            point.value,
            unit,
            point.key,
            peer
          );
        }
      }
      if (period && periods.length >= 2 && earliest.length === members.length) {
        if (earliest[0].value > earliest[1].value && top.value > next.value && earliest[0].key !== top.key) {
          const priorLeader = earliest[0].key;
          const oldRank = 1 + earliest.filter((p) => p.value > cell(first, top.key).value).length;
          add(
            'rank-change',
            say(
              `${metric}在 ${first} 的首位是 ${earliest[0].key}，到 ${last} 首位变为 ${top.key}。`,
              `The leader in ${metric} changed from ${earliest[0].key} in ${first} to ${top.key} in ${last}.`
            ),
            (oldRank - 1) / (members.length - 1),
            coverage,
            'bars',
            latest,
            top.value,
            unit,
            top.key,
            time
          );
          const aligned = periods.map((p) => ({
            key: p,
            value:
              cell(p, top.key)?.value == null || cell(p, priorLeader)?.value == null
                ? null
                : cell(p, top.key).value - cell(p, priorLeader).value,
          }));
          const cross = aligned.findIndex((p) => p.value !== null && p.value > 0);
          if (cross > 0) {
            const fullyObserved = aligned.slice(0, cross + 1).every((p) => p.value !== null);
            const date = aligned[cross].key;
            const scope = fullyObserved
              ? say('在该观察窗内首次领先', 'first led in this window')
              : say('在有双方记录的期次中最早确认领先', 'was first observed ahead in the available pairs');
            add(
              'crossing',
              say(
                `${top.key}相对${priorLeader}的${metric}于 ${date} ${scope}，领先 ${fmt(
                  aligned[cross].value
                )}${deltaUnit}。`,
                `${top.key} ${scope} against ${priorLeader} in ${date} by ${fmt(
                  aligned[cross].value
                )}${deltaUnit} on ${metric}.`
              ),
              pct(top.value, cell(last, priorLeader).value),
              coverage,
              'line',
              aligned,
              aligned[cross].value,
              deltaUnit,
              date,
              time
            );
            const figure = found.at(-1).figure;
            figure.unit = deltaUnit;
            figure.seriesUnit = unit;
            figure.series = [top.key, priorLeader].map((name) => ({
              name,
              values: periods.map((p) => cell(p, name)?.value ?? null),
            }));
          }
        }
        if (latest.length >= 5) {
          const med1 = quantile(
              earliest.map((p) => p.value),
              0.5
            ),
            med2 = quantile(
              latest.map((p) => p.value),
              0.5
            );
          if (med1 !== med2) {
            add(
              'distribution-shift',
              say(
                `${metric}的组别中位数从 ${first} 的 ${fmt(med1)}${unit} 变为 ${last} 的 ${fmt(med2)}${unit}。`,
                `The median group value of ${metric} changed from ${fmt(med1)}${unit} in ${first} to ${fmt(
                  med2
                )}${unit} in ${last}.`
              ),
              pct(med1, med2),
              coverage,
              'bars',
              [
                { key: first, value: med1 },
                { key: last, value: med2 },
              ],
              med2 - med1,
              deltaUnit,
              say('中位数变化', 'Median change'),
              peer
            );
          }
        }
        if (mode === 'amount') {
          const components = latest
            .map((p) => ({ key: p.key, value: p.value - cell(first, p.key).value }))
            .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
          const gross = sum(components.map((p) => Math.abs(p.value))),
            major = components[0];
          if (gross && Math.abs(major.value) > Math.abs(components[1].value))
            add(
              'contribution',
              say(
                `${first} 至 ${last}，${major.key}的${metric}变化幅度最大，差值为 ${fmt(
                  major.value
                )}${unit}，同期合计变化 ${fmt(lastValue - firstValue)}${unit}。`,
                `From ${first} to ${last}, ${major.key} had the largest absolute change in ${metric} (${fmt(
                  major.value
                )}${unit}), with a net change of ${fmt(lastValue - firstValue)}${unit}.`
              ),
              (Math.abs(major.value) / gross) *
                Math.min(
                  1,
                  gross / (input.materialChange ?? Math.max(Math.abs(firstValue), Math.abs(lastValue), 1e-12))
                ),
              coverage,
              'signed',
              components,
              major.value,
              unit,
              major.key,
              track
            );
        }
        if (rate) {
          const baseDen = sum(earliest.map((p) => cell(first, p.key).d)),
            endDen = sum(latest.map((p) => cell(last, p.key).d));
          let mix = 0,
            within = 0;
          for (const g of members) {
            const a = cell(first, g),
              b = cell(last, g),
              wa = a.d / baseDen,
              wb = b.d / endDen;
            mix += ((wb - wa) * (a.value + b.value)) / 2;
            within += ((b.value - a.value) * (wa + wb)) / 2;
          }
          const gross = Math.abs(mix) + Math.abs(within);
          if (gross > 1e-9 && Math.abs(mix + within - (lastValue - firstValue)) < 1e-8 * Math.max(1, gross)) {
            const m = say('组别权重', 'Group weights'),
              w = say('组内表现', 'Within groups');
            add(
              'rate-mix',
              say(
                `${first} 至 ${last}，${metric}净变动 ${fmt(lastValue - firstValue)} 个百分点。组别权重变化贡献 ${fmt(
                  mix
                )} 个百分点，组内变化贡献 ${fmt(within)} 个百分点。`,
                `From ${first} to ${last}, ${metric} changed by ${fmt(
                  lastValue - firstValue
                )} pp. Changing group weights contributed ${fmt(mix)} pp and within-group changes ${fmt(within)} pp.`
              ),
              ((gross / (gross + (input.materialChange ?? 5))) * Math.max(Math.abs(mix), Math.abs(within))) / gross,
              coverage,
              'signed',
              [
                { key: m, value: mix },
                { key: w, value: within },
              ],
              lastValue - firstValue,
              deltaUnit,
              say('净变化', 'Net change'),
              peer
            );
          }
        }
      }
    }
  }
  function scanPairs() {
    if (compare) {
      const rows = [...grid]
        .flatMap(([p, gs]) =>
          [...gs].map(([g, r]) => ({ key: [p, g].filter(Boolean).join(' · '), x: r.other, value: r.value }))
        )
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.value));
      if (rows.length >= 5) {
        const mx = mean(rows.map((p) => p.x)),
          my = mean(rows.map((p) => p.value));
        const den = Math.sqrt(sum(rows.map((p) => (p.x - mx) ** 2)) * sum(rows.map((p) => (p.value - my) ** 2)));
        const r = den ? sum(rows.map((p) => (p.x - mx) * (p.value - my))) / den : 0;
        if (Math.abs(r) >= 0.5)
          add(
            period && !group ? 'temporal-correlation' : 'association',
            say(
              `${rows.length} 个成对观测中，${metric}与 ${compare} 的相关系数为 ${fmt(r)}。`,
              `Across ${rows.length} paired observations, the correlation of ${metric} with ${compare} is ${fmt(r)}.`
            ),
            Math.abs(r),
            coverage * Math.min(1, rows.length / 20),
            'scatter',
            rows,
            r,
            '',
            compare,
            say(
              '在相似规模的组中重新比较，检查关联是否保留。',
              'Check whether the association holds within groups of comparable size.'
            )
          );
        if (den && rows.length >= 8) {
          function ranks(values) {
            const ordered = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v),
              out = [];
            for (let i = 0; i < ordered.length; ) {
              let j = i + 1;
              while (j < ordered.length && ordered[j].v === ordered[i].v) j++;
              for (let k = i; k < j; k++) out[ordered[k].i] = (i + j - 1) / 2;
              i = j;
            }
            return out;
          }
          const xs = ranks(rows.map((p) => p.x)),
            ys = ranks(rows.map((p) => p.value)),
            center = (rows.length - 1) / 2;
          const rho =
            sum(xs.map((v, i) => (v - center) * (ys[i] - center))) /
            Math.sqrt(sum(xs.map((v) => (v - center) ** 2)) * sum(ys.map((v) => (v - center) ** 2)));
          if (Math.abs(rho - r) >= 0.25)
            add(
              'rank-correlation-gap',
              say(
                `${metric}与 ${compare} 的按名次相关系数为 ${fmt(rho)}，按原值计算为 ${fmt(r)}。`,
                `For ${metric} and ${compare}, rank correlation is ${fmt(rho)} versus ${fmt(r)} using original values.`
              ),
              Math.min(1, Math.abs(rho - r)),
              coverage * Math.min(1, rows.length / 20),
              'scatter',
              rows,
              rho,
              '',
              compare,
              say(
                '检查个别极端观测或弯曲关系是否改变比较。',
                'Check influential points and the shape of the relationship.'
              )
            );
        }
      }
    }
  }
  if (scenarios) {
    // Build each trajectory independently, including genuine gaps in either series.
    const series = scenarios.map((name) => ({ name, values: periods.map((p) => cell(p, name)?.value ?? null) }));
    if (periods.length > 1 && series.every((s) => Number.isFinite(s.values[0]) && Number.isFinite(s.values.at(-1)))) {
      const [baseline, alternative] = series.map((s) => s.values.at(-1) - s.values[0]);
      const points = periods.map((key, i) => ({
        key,
        value: series.every((s) => s.values[i] !== null) ? series[1].values[i] - series[0].values[i] : null,
      }));
      const reverse = baseline * alternative < 0;
      const contrast = reverse ? say('变化方向相反。', 'The directions reverse.') : '';
      const claim = say(
        `${first} 至 ${last}，${metric}在“${scenarios[0]}”下变动 ${fmt(baseline)}${deltaUnit}，在“${
          scenarios[1]
        }”下变动 ${fmt(alternative)}${deltaUnit}。${contrast}`,
        `From ${first} to ${last}, ${metric} changed by ${fmt(baseline)}${deltaUnit} under "${scenarios[0]}" and ${fmt(
          alternative
        )}${deltaUnit} under "${scenarios[1]}". ${contrast}`.trim()
      );
      const scale = input.materialChange ?? Math.max(...series.map((s) => Math.abs(s.values[0])), 1e-12);
      add(
        'sensitivity',
        claim,
        clamp(Math.abs(baseline - alternative) / scale),
        coverage,
        'line',
        points,
        alternative,
        deltaUnit,
        scenarios[1],
        say(
          '核对两个口径的分母、剔除条件与可比时段。',
          'Check denominators, exclusions and time windows in both scenarios.'
        )
      );
      const figure = found.at(-1).figure;
      figure.series = series;
      figure.seriesUnit = unit;
      figure.unit = deltaUnit;
    }
    // The whole-population and restricted cases overlap and must not be pooled.
    return { found, coverage, observed, expected: members.length * periods.length };
  }
  scanCountMatrix();
  scanTime();
  scanGroups();
  scanPairs();
  if (!found.length && observed) {
    // A quiet or incomplete input can still support a scoped descriptive answer.
    const points = [...grid].flatMap(([p, rows]) =>
      [...rows]
        .filter(([, r]) => r.value !== null)
        .map(([g, r]) => ({ key: [p, g].filter(Boolean).join(' · '), value: r.value }))
    );
    const vs = points.map((p) => p.value),
      min = Math.min(...vs),
      max = Math.max(...vs);
    add(
      'observed-range',
      say(
        `${metric}共有 ${observed} 个有效观测，范围为 ${fmt(min)}${unit} 至 ${fmt(max)}${unit}。`,
        `Across ${observed} measured cells, ${metric} ranges from ${fmt(min)}${unit} to ${fmt(max)}${unit}.`
      ),
      0,
      coverage,
      'bars',
      points,
      max,
      unit,
      say('观测最大值', 'Observed maximum'),
      time
    );
  }
  return { found, coverage, observed, expected: members.length * periods.length };
}

export function discover(plan, available) {
  requireValue(
    plan && typeof plan.title === 'string' && plan.title.trim() && ['zh', 'en'].includes(plan.language),
    'Supply a topic title and language (zh or en).'
  );
  requireValue(Array.isArray(plan.inputs) && plan.inputs.length, 'Supply at least one scoped input.');
  requireValue(
    plan.focus === undefined || (Array.isArray(plan.focus) && plan.focus.every((k) => kinds.includes(k))),
    'Unknown focus kind; see discovery guide.'
  );
  const seen = new Set(),
    findings = [],
    coverage = [];
  for (const input of plan.inputs) {
    requireValue(
      input && typeof input.id === 'string' && /^[a-z][a-z0-9_-]*$/.test(input.id) && !seen.has(input.id),
      'Supply a unique lowercase input id.'
    );
    seen.add(input.id);
    const query = available.get(input.queryId);
    requireValue(query, 'Unknown evidence: ' + input.queryId);
    const result = analyzeInput(input, query, plan);
    findings.push(...result.found);
    coverage.push({ input: input.id, observed: result.observed, expected: result.expected });
  }
  findings.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, 'en'));
  const ranked = findings.map(({ figure, ...item }) => ({ ...item, figureType: figure.type }));
  const fingerprint = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
  return { findings, ranked, coverage, fingerprint };
}
