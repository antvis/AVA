// Evidence statements are generated from measured columns, never inferred from prose.
import { ok as check } from 'node:assert/strict';

import { displayNumber, sum } from './analyze.mjs';

const label = (s) => typeof s === 'string' && s.trim() && !s.startsWith('ok_');
function read(row, field) {
  check(label(field) && Object.hasOwn(row, field), 'Missing field: ' + field);
  return row[field];
}
function value(row, field) {
  const n = read(row, field);
  check(Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER, 'Expected a finite number: ' + field);
  return n;
}
function members(data, by) {
  check(Array.isArray(data) && data.length, 'Empty population.');
  const index = new Map();
  for (const row of data) {
    const checks = Object.keys(row).filter((k) => k.startsWith('ok_'));
    check(checks.length && checks.every((k) => row[k] === true), 'Require passing ok_* checks on every row.');
    const key = read(row, by);
    check(
      (typeof key === 'string' && key.trim() === key && key) || Number.isSafeInteger(key),
      'Missing or invalid member key.'
    );
    check(typeof key === typeof data[0][by], 'Use a consistent member key type.');
    check(!index.has(key), 'Duplicate member. Aggregate at the intended grain first.');
    index.set(key, row);
  }
  return index;
}

// A reference is one row per eligible member, independently derived upstream.
// Avoid comparing totals alone: a dropped member can be masked by another duplicated one.
export function auditScope(data, reference, { by, totals = [] }) {
  check(Array.isArray(totals) && totals.every(label), 'Invalid reconciliation columns.');
  const observed = members(data, by),
    expected = members(reference, by);
  check(observed.size === expected.size, 'Population size mismatch.');
  for (const [key, row] of expected) {
    check(observed.has(key), 'Population membership mismatch.');
    for (const field of totals)
      check(value(row, field) === value(observed.get(key), field), 'Reconciliation failed for ' + field);
  }
}

// Method results can repeat a window total. Never silently select the first group.
export function sharedValue(rows, field) {
  check(rows.length, 'Missing total.');
  const first = value(rows[0], field);
  for (const row of rows) {
    const tests = Object.keys(row).filter((k) => k.startsWith('ok_'));
    check(tests.length && tests.every((k) => row[k] === true), 'Require passing ok_* checks on every row.');
    check(value(row, field) === first, 'Select one entity or compute an explicit total for ' + field);
  }
  return first;
}

export function supportNotice(rows, by, zh = false) {
  const small = rows.filter((r) => r.sufficient_screening_support === false);
  if (!small.length) return '';
  const names = small
    .slice(0, 3)
    .map((r) => {
      const n = r.group_n ?? r.support_n ?? r.eligible,
        other = r.reference_n ?? r.complement_n ?? r.referenceEligible;
      const fallback = zh ? '该组' : 'Group';
      const id = (by && r[by]) ?? r.segment ?? ([r.key1, r.key2].filter((v) => v != null).join(' / ') || fallback);
      if (zh)
        return (
          id + (Number.isFinite(n) ? '（本组 ' + n + (Number.isFinite(other) ? '，对照 ' + other : '') + '）' : '')
        );
      return (
        id +
        (Number.isFinite(n)
          ? ' (group n = ' + n + (Number.isFinite(other) ? ', reference n = ' + other : '') + ')'
          : '')
      );
    })
    .join(zh ? '、' : ', ');
  if (zh) return names + (small.length > 3 ? '等 ' + small.length + ' 组' : '') + '样本不足，未达筛选门槛，仅供描述。';
  return (
    'Insufficient sample size for screening. Treat the following as descriptive only — ' +
    names +
    (small.length > 3 ? ' and ' + (small.length - 3) + ' more' : '') +
    '.'
  );
}

export const isPercentagePoint = (unit) => /^(?:pp|percentage points?|个?百分点)$/i.test(unit.trim());

// Share explicit unit parsing with chart axes and table headings.
export function measureLabel(title) {
  const match = /^(.+?)\s*[（(]([^()（）]+)[）)]$/u.exec(title);
  if (!match) return { name: title };
  const unit = match[2].trim().replace('％', '%');
  return { name: match[1].trimEnd(), unit: unit || undefined };
}

function describeFact(data, fact, definitions, labels, changes, zh, choose, highlight) {
  check(fact && typeof fact === 'object' && !Array.isArray(fact), 'Expected a structured fact.');
  const { op, by, field, key, before, decimals = 2, n } = fact;
  const comparison = ['test', 'against'];
  const fields = {
    all: comparison,
    unique: comparison,
    count: comparison,
    compare: [...comparison, 'key'],
    cross: [...comparison, 'order'],
    trend: ['test', 'order'],
    argmax: ['population'],
    argmin: ['population'],
    rank: ['key', 'population'],
    topn: ['n', 'population'],
    value: ['key'],
    share: ['key', 'denominator', 'threshold'],
    change: ['before', 'key', 'reverse'],
  };
  check(Object.hasOwn(fields, op), 'Unknown fact operation.');
  check(
    Object.keys(fact).every((k) => ['op', 'by', 'field', 'decimals', ...fields[op]].includes(k)),
    'Unexpected fact parameter.'
  );
  check(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10, 'Invalid precision.');
  const show = (x) => {
    check(Number.isFinite(x) && Math.abs(x) <= Number.MAX_SAFE_INTEGER, 'Unsafe derived value.');
    return displayNumber(x, decimals);
  };
  check(field !== by && label(field), 'Choose a metric distinct from the entity key.');
  const single = ['value', 'change', 'share'].includes(op);
  const common = by === undefined && key === undefined && single;
  const items = common ? null : members(data, by);
  const points = zh ? ' 个百分点' : ' pp';
  const describe = (column) => {
    if (Object.hasOwn(definitions, column)) return definitions[column];
    // Only infer a unit from an explicit label. A ratio stored in [0,1] needs conversion upstream.
    if (Object.hasOwn(labels, column)) column = labels[column];
    const { name, unit } = measureLabel(column);
    return [name, !unit || unit === '%' ? unit ?? '' : isPercentagePoint(unit) ? points : ' ' + unit];
  };
  const [name, unit] = describe(field);
  const format = (x) => show(x) + unit;
  const subjectLabel = (id) => (zh ? String(id) + (/\p{Script=Han}$/u.test(id) ? '的' : ' 的') : `For ${id}, `);

  if (['all', 'unique', 'count', 'compare', 'cross', 'trend'].includes(op)) {
    const { against, test, order } = fact;
    const states = [...items].map(([id, row]) => ({ id, row, x: value(row, field) }));
    if (op === 'trend' || op === 'cross') {
      check(test === 'gt' || test === 'lt', 'Specify gt or lt for ordered comparisons.');
      for (const state of states) state.index = value(state.row, order);
      states.sort((a, b) => a.index - b.index);
      const times = states.map((s) => s.index);
      check(
        times.length >= 2 && times.every((t, i) => Number.isSafeInteger(t) && (!i || t === times[i - 1] + 1)),
        'Ordered comparisons need complete calendar indexes.'
      );
      if (op === 'trend') {
        check(
          states.every((s, i) => !i || (test === 'gt' ? s.x > states[i - 1].x : s.x < states[i - 1].x)),
          'The full series is not strictly monotone.'
        );
        const start = states[0],
          end = states.at(-1);
        check(show(start.x) !== show(end.x), 'Increase display precision to preserve the trend.');
        if (zh)
          return `${start.id} 至 ${end.id}，${name}从 ${format(start.x)} 逐期${
            test === 'gt' ? '上升' : '下降'
          }至 ${format(end.x)}。`;
        return `${name} ${test === 'gt' ? 'rose' : 'fell'} every period from ${format(start.x)} in ${
          start.id
        } to ${format(end.x)} in ${end.id}.`;
      }
    }
    const ops = {
      gt: [zh ? '高于' : 'exceeded', (a, b) => a > b],
      lt: [zh ? '低于' : 'fell below', (a, b) => a < b],
      gte: [zh ? '不低于' : 'met or exceeded', (a, b) => a >= b],
      lte: [zh ? '不高于' : 'did not exceed', (a, b) => a <= b],
      eq: [zh ? '等于' : 'equaled', (a, b) => a === b],
    };
    check(Object.hasOwn(ops, test) && against !== field && against !== by, 'Invalid comparison.');
    const [verb, match] = ops[test];
    const hits = states.filter(({ x, row }) => match(x, value(row, against)));
    const [other, otherUnit] = describe(against);
    check(unit === otherUnit, 'Compare metrics in the same units.');
    const predicate = zh ? name + verb + other : `${name} ${verb} ${other}`;
    if (op === 'count')
      return zh
        ? `核对的 ${items.size} 个对象中，${hits.length} 个满足${predicate}。`
        : `${predicate} in ${hits.length} of ${items.size} cases.`;
    if (op === 'all') {
      check(hits.length === items.size, 'Not every member matches.');
      return zh ? `核对的 ${items.size} 个对象均满足${predicate}。` : `${predicate} in all ${items.size} cases.`;
    }
    if (op === 'cross') check(hits.length && hits[0] !== states[0], 'Missing observed transition.');
    if (op === 'unique') check(hits.length === 1, 'Not a unique match.');
    const hit = op === 'compare' ? hits.find((s) => s.id === key) : hits[0];
    check(hit, 'Selected member does not meet the stated relation.');
    choose([hit.row]);
    const y = value(hit.row, against);
    check(hit.x === y || show(hit.x) !== show(y), 'Increase display precision to preserve the comparison.');
    if (zh) {
      const subject = op === 'unique' ? '仅 ' + hit.id : hit.id;
      const qualifier = op === 'cross' ? '在观察期内首次' : '';
      return `${subjectLabel(subject)}${name}（${format(hit.x)}）${qualifier}${verb}${other}（${format(y)}）。`;
    }
    const contrast = `${name} (${format(hit.x)}) ${verb} ${other} (${format(y)})`;
    if (op === 'unique') return `${contrast} only for ${hit.id}.`;
    if (op === 'cross') return `${hit.id} was the first observed period in which ${contrast}.`;
    return `${subjectLabel(hit.id)}${contrast}.`;
  }
  if (single) {
    if (!common) check(items.has(key), 'Unknown member.');
    const row = common ? data[0] : items.get(key);
    if (!common) choose([row]);
    const subject = common ? '' : subjectLabel(key);
    const current = common ? sharedValue(data, field) : value(row, field);
    if (op === 'share') {
      const { denominator, threshold } = fact;
      check(label(denominator) && denominator !== field && denominator !== by, 'Supply a distinct denominator.');
      const total = common ? sharedValue(data, denominator) : value(row, denominator);
      const [base, baseUnit] = describe(denominator);
      check(baseUnit === unit && unit !== '%' && !isPercentagePoint(unit), 'Share requires counts in the same units.');
      check(
        Number.isSafeInteger(current) && Number.isSafeInteger(total) && current >= 0 && current <= total && total > 0,
        'Share requires nonnegative integer counts within a positive total.'
      );
      // Round the exact ratio once. For example, 29/200 is exactly 14.5%.
      const scale = 10n ** BigInt(decimals);
      const numerator = 100n * BigInt(current);
      const divisor = BigInt(total);
      const rounded = (2n * numerator * scale + divisor) / (2n * divisor);
      check(
        (current === 0 || rounded > 0n) && (current === total || rounded < 100n * scale),
        'Increase display precision to distinguish a partial share from 0% or 100%.'
      );
      const shown = show(Number(rounded) / Number(scale));
      let relation = '';
      if (threshold !== undefined) {
        check(
          Number.isInteger(threshold) && threshold >= 0 && threshold <= 100,
          'Expected an integer threshold (0–100).'
        );
        // Compare counts before rounding, including near the safe integer limit.
        const difference = numerator - BigInt(threshold) * divisor;
        check(
          difference === 0n || rounded !== BigInt(threshold) * scale,
          'Increase display precision to preserve the threshold.'
        );
        const [above, below, equal] = zh ? ['，高于', '，低于', '，等于'] : [', above ', ', below ', ', equal to '];
        relation = (difference > 0n ? above : difference < 0n ? below : equal) + threshold + '%';
      }
      if (zh) return `${subject}${name}（${format(current)}）占${base}（${format(total)}）的 ${shown}%${relation}。`;
      return `${subject}${name} (${format(current)}) accounted for ${shown}% of ${base} (${format(total)})${relation}.`;
    }
    if (op === 'value') {
      const prefix = subject + name + (zh ? '为 ' : ' stood at ');
      const shown = format(current);
      highlight(prefix, shown);
      return prefix + shown + (zh ? '。' : '.');
    }
    check(before !== by && before !== field, 'Specify two distinct measures.');
    check(fact.reverse === undefined || fact.reverse === true, 'Use reverse:true for an explicit reverse comparison.');
    if (changes) {
      const [from, to] = fact.reverse ? [field, before] : [before, field];
      check(
        changes.some(([a, b]) => a === from && b === to),
        'Incompatible metric or period order: ' +
          from +
          ' → ' +
          to +
          '. Use a declared pair, compare, or explicit reverse:true.'
      );
    }
    const base = common ? sharedValue(data, before) : value(row, before),
      delta = sum([current, -base]);
    check(delta === 0 || show(base) !== show(current), 'Increase display precision to preserve the change.');
    const [up, down, unchanged] = zh ? ['上升', '下降', '持平'] : ['up', 'down', 'unchanged'];
    const direction = delta > 0 ? up : delta < 0 ? down : unchanged;
    const [past, pastUnit] = describe(before);
    check(unit === pastUnit, 'Compare metrics in the same units.');
    const relative =
      unit !== '%' && !isPercentagePoint(unit) && base > 0 && delta !== 0
        ? (zh ? '（' : ' (') + show(Math.abs(delta / base) * 100) + (zh ? '%）' : '%)')
        : '';
    const amount = delta ? ' ' + show(Math.abs(delta)) + (unit === '%' ? points : unit) : '';
    if (zh)
      return (
        (fact.reverse ? '反向比较，' : '') +
        `${subject}${past}为 ${format(base)}，${name}为 ${format(current)}，${direction}${amount}${relative}。`
      );
    return (
      (fact.reverse ? 'Reverse comparison. ' : '') +
      `${subject}${past} stood at ${format(base)} and ${name} at ${format(current)}, ${direction}${amount}${relative}.`
    );
  }
  // Reconcile the entire population before screening. Never shrink the control
  // counts or recompute lift on only the retained candidates.
  const gated = data.some((r) => Object.hasOwn(r, 'sufficient_screening_support'));
  if (fact.population !== undefined)
    check(
      gated && ['observed', 'eligible'].includes(fact.population),
      'Ranking population requires screening support.'
    );
  if (gated)
    check(
      data.every((r) => typeof r.sufficient_screening_support === 'boolean'),
      'Missing screening support.'
    );
  const screened = gated && fact.population !== 'observed';
  const order = [...items]
    .filter(([, row]) => !screened || row.sufficient_screening_support)
    .map(([id, row]) => ({ id, row, x: value(row, field) }));
  check(order.length >= 2, 'Need at least two comparable members with sufficient support.');
  const excluded = items.size - order.length;
  let range = '';
  if (excluded)
    range = zh
      ? `在 ${order.length} 个达标对象中（样本不足排除 ${excluded} 个），`
      : `The ranking covers ${order.length} eligible members and excludes ${excluded} for insufficient support. `;
  else if (gated && !screened) range = zh ? '按全部观测描述，' : 'This descriptive ranking includes all observations. ';
  order.sort((a, b) => (op === 'argmin' ? a.x - b.x : b.x - a.x));
  if (op === 'rank') {
    const target = order.find((x) => x.id === key);
    check(target, 'Unknown member or insufficient support.');
    choose([target.row]);
    const tied = order.filter((r) => r.x === target.x).length > 1;
    const rank = order.findIndex((r) => r.x === target.x) + 1;
    if (zh) return range + `${subjectLabel(key)}${name}为 ${format(target.x)}，按降序${tied ? '并列' : ''}第 ${rank}。`;
    return range + `${key} ${tied ? 'tied for' : 'held'} rank ${rank} by ${name} (${format(target.x)}), highest first.`;
  }
  const cutoff = op === 'topn' ? n : 1;
  check(Number.isSafeInteger(cutoff) && cutoff > 0 && cutoff <= order.length, 'Invalid cutoff.');
  const edge = order[cutoff - 1].x;
  const selected = order.filter((r, i) => i < cutoff || r.x === edge);

  const next = order[selected.length];
  if (next) check(show(edge) !== show(next.x), 'Increase display precision to preserve the difference.');
  choose(selected.map((r) => r.row));
  if (op === 'topn') {
    const list = selected
      .map((r) => (zh ? `${r.id}（${format(r.x)}）` : `${r.id} (${format(r.x)})`))
      .join(zh ? '、' : ', ');
    if (zh) return range + `${name}前 ${cutoff} 名${selected.length > cutoff ? '（含并列）' : ''}为 ${list}。`;
    return range + `Top ${cutoff} by ${name}${selected.length > cutoff ? ' (including ties)' : ''} — ${list}.`;
  }
  const duration = /^(?:days?|seconds?|hours?|minutes?|observation intervals?|天|秒|小时|分钟|个观测间隔)$/i.test(
    unit.trim()
  );
  const length = zh ? ['最长', '最短'] : ['longest', 'shortest'];
  const level = zh ? ['最高', '最低'] : ['highest', 'lowest'];
  const direction = duration ? length : level;
  const names = selected.map((r) => r.id).join(zh ? '、' : ', ');
  const rank = direction[op === 'argmax' ? 0 : 1];
  if (zh)
    return (
      range + `${subjectLabel(names)}${name}${selected.length > 1 ? '并列' : ''}${rank}，为 ${format(order[0].x)}。`
    );
  return range + `${names} ${selected.length > 1 ? 'tied for' : 'had'} the ${rank} ${name} at ${format(order[0].x)}.`;
}

// A subject is the actual row supporting a statement. Keep its position in the
// original result so another identifier can select the same row in a visual.
export function resolveFact(data, fact, definitions = {}, labels = {}, changes, zh = false) {
  let subjects = data;
  const choose = (rows) => {
    subjects = rows;
  };
  let emphasis;
  const statement = describeFact(data, fact, definitions, labels, changes, zh, choose, (prefix, shown) => {
    emphasis = { prefix, shown };
  });
  return {
    emphasis,
    text: [statement, supportNotice(subjects, fact.by, zh)].filter(Boolean).join(zh ? '' : ' '),
    rowIndex: subjects.length === 1 ? data.indexOf(subjects[0]) : null,
  };
}

export function factText(...args) {
  return resolveFact(...args).text;
}
