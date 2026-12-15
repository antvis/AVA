// Assertions run on the whole comparison set before selecting any display row.
// Values embedded in prose are never parsed back as input for the computation.
import { ok as check } from 'node:assert/strict';

const tests = {
  gt: (a, b) => a > b,
  gte: (a, b) => a >= b,
  lt: (a, b) => a < b,
  lte: (a, b) => a <= b,
  eq: (a, b) => a === b,
};
function numeric(row, key) {
  check(
    typeof key === 'string' &&
      Object.hasOwn(row, key) &&
      Number.isFinite(row[key]) &&
      Math.abs(row[key]) <= Number.MAX_SAFE_INTEGER,
    'Missing or invalid comparison value: ' + key
  );
  return row[key];
}

// Optional legacy assertions check measurements only. Free prose is never certified.
export function evaluate(data, index, template, assertions = []) {
  check(Array.isArray(assertions), 'Expected assert array.');
  check(typeof template === 'string', 'Supply claim text.');
  check(Number.isSafeInteger(index) && index >= 0 && index < data.length, 'Invalid claim row.');
  const row = data[index],
    extra = {};
  const uses = (key) => template.includes('{{' + key + '}}');
  const bind = (key, value) => {
    check(
      uses(key) && !Object.hasOwn(row, key) && !Object.hasOwn(extra, key),
      'Use a distinct {{' + key + '}} placeholder.'
    );
    extra[key] = value;
  };
  const distinct = new Set();
  for (const rule of assertions) {
    check(rule && typeof rule === 'object' && !Array.isArray(rule), 'Invalid assertion.');
    const { op, field, against, test, order, expect, by, n, ascending = false } = rule;
    const signature = JSON.stringify(Object.entries(rule).sort(([a], [b]) => a.localeCompare(b)));
    check(!distinct.has(signature), 'Duplicate assertion.');
    distinct.add(signature);
    const values = data.map((r) => numeric(r, field));
    const selected = values[index];
    const fail = 'False or unsupported ' + op + ' assertion for ' + field;
    const allowed = (...keys) =>
      check(
        Object.keys(rule).every((k) => ['op', 'field', ...keys].includes(k)),
        'Unexpected assertion parameter for ' + op
      );
    if (['argmax', 'argmin', 'rank', 'topn'].includes(op)) {
      check(data.length >= 2, 'Supply the complete comparison set.');
      check(typeof ascending === 'boolean', 'ascending must be boolean.');
      const direction = op === 'argmin' || (op !== 'argmax' && ascending) ? 1 : -1;
      const positions = values.map((v, i) => i).sort((a, b) => direction * (values[a] - values[b]));
      if (op === 'topn') {
        allowed('by', 'n', 'ascending');
        const names = data.map((r) => r[by]);
        check(
          names.every((v) => typeof v === 'string' && v.trim()) && new Set(names).size === data.length,
          'Need distinct topn labels.'
        );
        check(
          Number.isInteger(n) &&
            n > 0 &&
            n <= data.length &&
            (n === data.length || values[positions[n - 1]] !== values[positions[n]]),
          fail + ' (check ties)'
        );
        bind(
          'top',
          positions
            .slice(0, n)
            .map((i) => names[i])
            .join(', ')
        );
        if (uses('n')) bind('n', n);
      } else {
        check(uses(field), 'Bind the compared field {{' + field + '}}.');
        if (op === 'rank') {
          allowed('ascending', 'expect');
          const rank = 1 + values.filter((v) => direction * (v - selected) < 0).length;
          check(rank === expect, fail + '; actual rank ' + rank);
          bind('rank', rank);
        } else {
          allowed();
          check(positions[0] === index && selected !== values[positions[1]], fail + ' (including ties)');
        }
      }
    } else if (op === 'trend' || op === 'cross') {
      allowed('order', 'against', 'test');
      const seq = data.map((r) => numeric(r, order));
      check(
        seq.length >= 2 && seq.every((v, i) => Number.isSafeInteger(v) && (!i || v === seq[i - 1] + 1)),
        'Need ordered consecutive period indexes with no gaps.'
      );
      check(test === 'gt' || test === 'lt', 'Specify gt or lt for ' + op);
      if (op === 'cross') {
        const other = data.map((r) => numeric(r, against));
        check(
          index > 0 && uses(field) && uses(against) && values.findIndex((v, i) => tests[test](v, other[i])) === index,
          fail
        );
      } else {
        check(
          against === undefined && uses(field) && values.every((v, i) => !i || tests[test](v, values[i - 1])),
          fail
        );
      }
    } else {
      allowed('test', 'against');
      check(Object.hasOwn(tests, test), 'Need comparison test gt, gte, lt, lte or eq.');
      const matches = values.map((v, i) =>
        tests[test](v, Number.isFinite(against) ? against : numeric(data[i], against))
      );
      if (op === 'compare') check(uses(field) && matches[index], fail);
      else if (op === 'all') check(matches.every(Boolean), fail);
      else if (op === 'unique') check(uses(field) && matches[index] && matches.filter(Boolean).length === 1, fail);
      else if (op === 'count') bind('count', matches.filter(Boolean).length);
      else throw new Error('Unknown assertion: ' + op);
    }
  }
  return { ...row, ...extra };
}
