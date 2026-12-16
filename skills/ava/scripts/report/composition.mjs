import { requireValue as check, sum } from '../result.mjs';

// One checked row per part. Selecting one member would redefine the denominator.
export function composition(spec, rows, cell) {
  const { type, x, y, innerRadius } = spec;
  check(type === 'pie' || type === 'treemap', 'Choose pie or treemap.');
  check(x && y && x !== y, 'Bind distinct category and amount fields.');
  const options = [
    'source',
    'queryId',
    'view',
    'caption',
    'type',
    'x',
    'y',
    'xTitle',
    'unit',
    'decimals',
    'innerRadius',
  ];
  check(
    Object.keys(spec).every((k) => options.includes(k)),
    'Bind only x and y over a complete partition.'
  );
  if (innerRadius !== undefined)
    check(
      type === 'pie' && Number.isFinite(innerRadius) && innerRadius >= 0 && innerRadius < 1,
      'Use innerRadius in [0, 1) for a pie.'
    );

  const seen = new Set();
  const data = rows.map((row) => {
    const key = cell(row, x),
      value = cell(row, y);
    check(
      (typeof key === 'string' && key.trim()) || (Number.isFinite(key) && Math.abs(key) <= Number.MAX_SAFE_INTEGER),
      'Missing or unsafe category.'
    );
    const category = String(key);
    check(!seen.has(category.trim()), 'Duplicate category. Aggregate the partition first.');
    seen.add(category.trim());
    check(Number.isFinite(value) && value >= 0, 'Bind a nonnegative amount for each part.');
    return type === 'pie' ? { category, value } : { name: category, value };
  });
  check(data.length >= 2 && sum(data.map((d) => d.value)) > 0, 'Supply multiple parts with a positive total.');
  // GPT-Vis assigns treemap colors in descending tile order, regardless of the input order.
  if (type === 'treemap') data.sort((a, b) => b.value - a.value);
  return innerRadius === undefined ? { data } : { data, innerRadius };
}
