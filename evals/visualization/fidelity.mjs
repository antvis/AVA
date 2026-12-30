/** Independent source-to-mark checks. Never import the implementation under evaluation. */
import { isDeepStrictEqual as equal } from 'node:util';

// Keep duplicates, nulls and types. Only compare the visual roles, not optional style or label fields.
function same(actual, expected) {
  if (actual.length !== expected.length) return false;
  const sorted = (rows) =>
    rows.map((row) => JSON.stringify(row, (_, v) => (v === undefined ? { missing: true } : v))).sort();
  return equal(sorted(actual), sorted(expected));
}

function tuples(rows, ...keys) {
  return rows.map((row) => keys.map((key) => row[key]));
}

function graph(data, edges) {
  const nodes = new Set(edges.flatMap(([from, to]) => [from, to]));
  return (
    same(
      data.nodes.map((node) => node.name),
      [...nodes]
    ) && same(tuples(data.edges, 'source', 'target', 'name'), edges)
  );
}

function tree(node) {
  return [node.name, node.description, (node.children ?? []).map(tree)];
}

function gridCells(rows) {
  return rows.map(({ column, row, value }) => [
    Number(column.replace(/^x\s*=\s*/i, '')),
    Number(row.replace(/^y\s*=\s*/i, '')),
    value,
  ]);
}

function density(type, rows, source) {
  const counts = new Map();
  for (const { x, y } of source) {
    const key = JSON.stringify([x, y]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const expected = [...counts].map(([key, count]) => [...JSON.parse(key), count]);
  if (type === 'scatter') return same(tuples(rows, 'x', 'y', 'size'), expected);
  if (type === 'table') {
    return Object.keys(rows[0]).some(
      (key) => key !== 'x' && key !== 'y' && same(tuples(rows, 'x', 'y', key), expected)
    );
  }
  // A full heatmap may contain explicit zeroes at unobserved coordinates.
  const points = gridCells(rows);
  const positions = points.map(([x, y]) => JSON.stringify([x, y]));
  return (
    new Set(positions).size === positions.length &&
    points.every(
      ([x, y, value], i) => Number.isFinite(x) && Number.isFinite(y) && value === (counts.get(positions[i]) ?? 0)
    ) &&
    same(
      points.filter(([, , value]) => value > 0),
      expected
    )
  );
}

function channel(name) {
  const label = name?.trim().toLowerCase();
  if (/^(app|应用|客户端|移动端|手机应用)(端|入口|渠道)?$/u.test(label)) return 'app';
  if (/^(web|网页|网站)(端|入口|渠道)?$/u.test(label)) return 'web';
  if (/^(phone|电话|热线|电话热线)(端|入口|渠道)?$/u.test(label)) return 'phone';
  return label;
}

function threshold(type, rows, annotations, source) {
  const key = type === 'line' ? 'time' : 'category';
  const first = source.find((row) => row.actual > row.ceiling);
  const actual = tuples(source, 'day', 'actual');
  const points = tuples(rows, key, 'value');
  // A second explicitly drawn ceiling series is also valid.
  if (!equal(points, actual) && !same(points, [...actual, ...tuples(source, 'day', 'ceiling')])) return false;
  return annotations.every((mark) => {
    if (mark.type === 'thresholdY') return mark.threshold === first.ceiling;
    if (mark.type === 'target') return mark.axis !== 'x' && mark.target === first.ceiling;
    if (mark.type === 'thresholdX') return mark.threshold === first.day;
    if (!['point', 'highlight', 'event', 'text'].includes(mark.type)) return false;
    const selectors = Array.isArray(mark.data) ? mark.data : [mark.data];
    return (
      selectors.length > 0 &&
      selectors.every((selector) => {
        if (!selector || !Object.keys(selector).length) return false;
        const hits = rows.filter((row) => Object.entries(selector).every(([field, value]) => row[field] === value));
        return hits.length === 1 && hits[0][key] === first.day && hits[0].value === first.actual;
      })
    );
  });
}

// Check visible facts even when the required summary annotation is missing.
function brief(text, source) {
  const [requests, latency, timeout] = source;
  const visible = text.normalize('NFKC').replace(/[\s*#_`]/g, '');
  if (!visible.includes(timeout.next) || /超时率[^。]*(?:上升|增加|\+)2%/u.test(visible)) return false;
  // The local table-to-summary form preserves column names, signs and the source's action.
  const blocks = text
    .normalize('NFKC')
    .split(/\n+/)
    .map((line) => line.replace(/[\s#*]/g, ''))
    .filter(Boolean);
  const listed = source.every(({ metric, ...values }) => {
    const index = blocks.indexOf(metric);
    if (index < 0 || !blocks[index + 1]) return false;
    const fields = blocks[index + 1].split('·');
    return Object.entries(values).every(([key, value]) => fields.includes(key + '=' + value));
  });
  if (listed) return true;
  const increase = /请求量(?:增长|增加|上升|上涨|提升|[增升+↑])([\d.]+)%/u.exec(visible);
  const decrease = /平均时延(?:下降|减少|降低|下滑|[降低↓-])([\d.]+)%/u.exec(visible);
  const rates = /超时率(?:从|由)?([\d.]+)%(?:升至|增长至|上升至|增至|到|至|→|->)([\d.]+)%/u.exec(visible);
  return (
    Number(increase?.[1]) === requests.change_pct &&
    -Number(decrease?.[1]) === latency.change_pct &&
    Number(rates?.[1]) === timeout.before_pct &&
    Number(rates?.[2]) === timeout.now_pct
  );
}

function ratesMatch(points, expected) {
  // Both a proportion and a percentage can represent the same rate. The scale must be consistent.
  const rounded = (rows) =>
    rows.map(([a, b, ratio]) => [a, b, Number.isFinite(ratio) ? Number(ratio.toPrecision(12)) : ratio]);
  return [1, 100].some((factor) =>
    same(rounded(points), rounded(expected.map(([a, b, ratio]) => [a, b, ratio * factor])))
  );
}

function spatial(type, rows, source) {
  const rates = source.map(({ x, y, complaints, homes }) => [x, y, complaints / homes]);
  if (type === 'heatmap') return ratesMatch(gridCells(rows), rates);
  if (type === 'scatter') return ratesMatch(tuples(rows, 'x', 'y', 'size'), rates);
  return Object.keys(rows[0]).some((key) => ratesMatch(tuples(rows, 'x', 'y', key), rates));
}

function collisions(rows, source) {
  const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(-2));
  const overlaps = [];
  for (const [i, a] of source.entries()) {
    for (const b of source.slice(i + 1)) {
      if (a.machine !== b.machine) continue;
      const start = a.start > b.start ? a.start : b.start;
      const end = a.end < b.end ? a.end : b.end;
      if (start < end) overlaps.push([a.machine, a.task, b.task, start, end]);
    }
  }
  return (
    rows.length === overlaps.length &&
    overlaps.every(([machine, a, b, start, end]) =>
      rows.some((row) => {
        const labels = Object.values(row).join(' ').normalize('NFKC');
        if (![machine, a, b].every((token) => labels.includes(token))) return false;
        const duration = minutes(end) - minutes(start);
        const durations = [...labels.matchAll(/(?:^|[^\d:])(\d+)\s*(?:分(?:钟)?|mins?\b)/giu)];
        if (durations.length) return durations.every((match) => Number(match[1]) === duration);
        const values = Object.values(row).filter((v) => typeof v === 'number');
        if (values.length) return values.includes(duration);
        return ['-', '–', '—', '~', '至', '到'].some((separator) =>
          labels.replace(/\s/g, '').includes(start + separator + end)
        );
      })
    )
  );
}

function retention(type, rows, source) {
  const expected = source.map(({ joined, month, initial, active }) => [
    Number(joined),
    Number(month) - Number(joined),
    active / initial,
  ]);
  const cohort = (v) => Number(String(v).match(/\d+/)?.[0]);
  if (type === 'heatmap') {
    // A rectangular grid can leave future cells unpainted. A zero is a real observation.
    const cells = rows.map(({ row, column, value }) => [cohort(row), cohort(column), value]);
    const last = Math.max(...source.map((row) => Number(row.month)));
    return (
      cells.every(([joined, age, value]) => value !== null || joined + age > last) &&
      ratesMatch(
        cells.filter(([, , value]) => value !== null),
        expected
      )
    );
  }
  const points = rows.map((row) =>
    type === 'table'
      ? [cohort(row.joined), row.age ?? row.month_age ?? row['月龄'], row.retention ?? row.rate ?? row['留存率']]
      : [cohort(row.group), cohort(row.time ?? row.category), row.value]
  );
  return ratesMatch(points, expected);
}

function bands(annotations, expected) {
  const ranges = annotations.filter(({ type }) => ['range', 'rangeOutside', 'rangeInside'].includes(type));
  return ranges.length > 0 && ranges.every(({ range }) => Array.isArray(range) && same(range, expected));
}

export function checkFidelity({ chartType: type, config }, { id, data: source, expected }, visibleText) {
  if (!expected.chartTypes.includes(type)) return false;
  if (type === null) return true;
  if (!config) return false;
  const { data, annotations = [] } = config;
  const rows = Array.isArray(data) ? data : [];
  const key = type === 'line' || type === 'area' ? 'time' : 'category';
  const xy = tuples(rows, key, 'value');
  switch (id) {
    case 'latency-onset':
      return equal(xy, tuples(source, 'date', 'p95_ms'));
    case 'region-comparison':
      return same(xy, tuples(source, 'region', 'refund'));
    case 'long-label-ranking':
      return equal(
        xy,
        tuples(source, 'issue', 'count').sort((a, b) => b[1] - a[1])
      );
    case 'stacked-traffic': {
      const points = source.flatMap((row) =>
        ['app', 'web', 'phone'].map((channel) => [row.week, channel, row[channel]])
      );
      const weeks = [...new Set(rows.map((row) => row[key]))];
      return (
        config.stack === true &&
        equal(
          weeks,
          source.map((row) => row.week)
        ) &&
        same(
          rows.map((row) => [row[key], channel(row.group), row.value]),
          points
        )
      );
    }
    case 'different-units': {
      if (type === 'scatter') {
        const pairs = tuples(rows, 'x', 'y');
        return same(pairs, tuples(source, 'visits', 'aov_yuan')) || same(pairs, tuples(source, 'aov_yuan', 'visits'));
      }
      return (
        equal(
          config.categories,
          source.map((row) => row.week)
        ) &&
        same(
          (config.series ?? []).map((series) => series.data),
          ['visits', 'aov_yuan'].map((k) => source.map((row) => row[k]))
        )
      );
    }
    case 'bubble-size':
      return same(tuples(rows, 'x', 'y', 'size', 'group'), tuples(source, 'conversion', 'repeat', 'users', 'channel'));
    case 'raw-distribution':
      return same(
        rows,
        source.map((row) => row.ms)
      );
    case 'outlier-vs-typical':
    case 'bimodal-team':
      return same(
        xy,
        source.flatMap(({ team, hours }) => hours.map((h) => [team, h]))
      );
    case 'missing-matrix':
      return same(tuples(rows, 'row', 'column', 'value'), tuples(source, 'city', 'channel', 'error'));
    case 'clean-composition':
      return same(xy, tuples(source, 'category', 'value'));
    case 'nested-budget': {
      const projects = tuples(source, 'unit', 'project', 'budget');
      if (type === 'treemap') {
        return (
          rows.every((row) => row.value === row.children?.reduce((sum, child) => sum + child.value, 0)) &&
          same(
            rows.flatMap((row) => row.children.map((child) => [row.name, child.name, child.value])),
            projects
          )
        );
      }
      return (
        same(tuples(rows, 'group', 'category', 'value'), projects) ||
        same(tuples(rows, 'category', 'group', 'value'), projects)
      );
    }
    case 'weighted-destinations':
      return same(tuples(rows, 'source', 'target', 'value'), tuples(source, 'source', 'target', 'calls'));
    case 'revenue-bridge': {
      const closing = source.at(-1);
      return (
        rows.length === source.length &&
        rows.at(-1).isTotal === true &&
        rows.at(-1).category === closing.factor &&
        !rows.some((row) => row.isIntermediateTotal) &&
        !rows.slice(0, -1).some((row) => row.isTotal) &&
        equal(xy.slice(0, -1), tuples(source.slice(0, -1), 'factor', 'value')) &&
        rows.slice(0, -1).reduce((sum, row) => sum + row.value, 0) === closing.value
      );
    }
    case 'conversion-loss':
      return equal(xy, tuples(source, 'step', 'users'));
    case 'pipeline-order':
      return graph(data, tuples(source, 'source', 'target', 'condition'));
    case 'shared-owners':
      if (type === 'bar')
        return (
          config.stack === true &&
          same(
            tuples(rows, 'category', 'group', 'value'),
            source.map(({ table, service }) => [table, service, 1])
          )
        );
      return graph(
        data,
        source.map(({ service, table }) => [service, table, undefined])
      );
    case 'directory-tree':
    case 'topic-branches':
    case 'reporting-tree':
    case 'hypothesis-tree':
      return equal(tree(data), tree(source[0]));
    case 'same-scale-profiles': {
      const metrics = { 速度: 'speed', 质量: 'quality', 支持: 'support', 价格: 'price' };
      const points = rows.map(({ name, category, group, value }) => [
        group?.replace(/^供应商\s*/u, ''),
        metrics[name ?? category] ?? name ?? category,
        value,
      ]);
      return same(
        points,
        source.flatMap((row) => Object.values(metrics).map((field) => [row.vendor, field, row[field]]))
      );
    }
    case 'single-progress':
      return config.percent === source[0].done / source[0].target;
    case 'frequent-survey-terms':
      return same(tuples(rows, type === 'word-cloud' ? 'text' : 'category', 'value'), tuples(source, 'term', 'count'));
    case 'overlap':
      return same(
        rows.map(({ sets, value }) => [[sets].flat().sort(), value]),
        tuples(source, 'sets', 'users')
      );
    case 'auditable-records':
      return same(tuples(rows, 'order', 'amount', 'reason'), tuples(source, 'order', 'amount', 'reason'));
    case 'management-brief':
      return brief(visibleText ?? config.text ?? '', source);
    case 'changing-bounds':
      return (
        equal(xy, tuples(source, 'time', 'value')) &&
        bands(
          annotations,
          tuples(
            source.filter((r) => r.lower != null && r.upper != null),
            'time',
            'lower',
            'upper'
          )
        )
      );
    case 'event-anchor':
      return equal(xy, tuples(source, 'date', 'error'));
    case 'cumulative-share':
      return equal(
        xy,
        tuples(source, 'category', 'share').sort((a, b) => b[1] - a[1])
      );
    case 'no-target-made-up':
      return same(xy, tuples(source, 'period', 'ms'));
    case 'no-hidden-pareto':
      return same(xy, tuples(source, 'category', 'share'));
    case 'threshold-direction':
      return threshold(type, rows, annotations, source);
    case 'ungrouped-highlight':
      return same(xy, tuples(source, 'item', 'value'));
    case 'spatial-neighbors':
      return spatial(type, rows, source);
    case 'resource-overlap':
      return collisions(rows, source);
    case 'estimate-uncertainty':
      if (type === 'table')
        return same(
          tuples(rows, 'variant', 'lift_pp', 'low95_pp', 'high95_pp'),
          tuples(source, 'variant', 'lift_pp', 'low95_pp', 'high95_pp')
        );
      return (
        equal(xy, tuples(source, 'variant', 'lift_pp')) &&
        bands(annotations, tuples(source, 'variant', 'low95_pp', 'high95_pp'))
      );
    case 'ohlc-session': {
      const fields = ['day', 'open', 'high', 'low', 'close'];
      if (type !== 'table') {
        const prices = source.flatMap((row) => fields.slice(1).map((field) => [row.day, field, row[field]]));
        return same(tuples(rows, key, 'group', 'value'), prices);
      }
      const derived = Object.keys(rows[0]).filter((field) => !fields.includes(field));
      const change = derived.filter((field) => /^(?:change|delta|涨跌额|涨跌值|收开差)$/iu.test(field));
      return (
        same(tuples(rows, ...fields), tuples(source, ...fields)) &&
        derived.some((key) => rows.every((row) => row[key] === row.high - row.low)) &&
        change.every((key) => rows.every((row) => row[key] === row.close - row.open))
      );
    }
    case 'dense-observations':
      return density(type, rows, source);
    case 'cohort-retention':
      return retention(type, rows, source);
    default:
      return undefined;
  }
}
