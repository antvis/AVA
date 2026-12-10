const endpoints = ['start', 'middle', 'end'];

function increments({ start, middle, end }) {
  const before = middle - start;
  const after = end - middle;
  return { before, after, difference: after - before };
}

export function compareIncrements(total, groups, tolerance = 0) {
  if (!groups.length || new Set(groups.map(({ name }) => name)).size !== groups.length) {
    throw new Error('Supply non-empty groups with unique names.');
  }
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error('Supply a nonnegative reconciliation tolerance.');
  for (const key of endpoints) {
    if (!Number.isFinite(total[key]) || groups.some((row) => !Number.isFinite(row[key]))) {
      throw new Error(`The total and every group need a finite ${key} observation.`);
    }
    const residual = total[key] - groups.reduce((sum, row) => sum + row[key], 0);
    if (Math.abs(residual) > tolerance) throw new Error(`Groups leave a residual of ${residual} at ${key}.`);
  }
  const overall = increments(total);
  const contributions = groups.map((group) => {
    const change = increments(group);
    return {
      name: group.name,
      ...change,
      share: overall.difference === 0 ? null : change.difference / overall.difference,
    };
  });
  contributions.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
  return { ...overall, contributions };
}
