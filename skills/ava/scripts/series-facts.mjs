function extreme(rows, field, preferred) {
  let result = null;
  for (const row of rows) {
    if (row[field] !== null && (!result || preferred(row[field], result[field]))) result = row;
  }
  return result;
}

export function seriesFacts(observations) {
  const ordered = [...observations].sort((a, b) => a.index - b.index);
  if (!ordered.length || new Set(ordered.map(({ key }) => key)).size !== ordered.length) {
    throw new Error('Supply observations with unique period keys.');
  }
  const rows = ordered.map(({ key, index, value }, i) => {
    const previous = ordered[i - 1];
    if (!Number.isSafeInteger(index) || index === previous?.index || (value !== null && !Number.isFinite(value))) {
      throw new Error(`Invalid period index or value at ${key}.`);
    }
    const contiguous = previous?.index === index - 1 && Number.isFinite(previous.value) && value !== null;
    const delta = contiguous ? value - previous.value : null;
    const rate = contiguous && previous.value > 0 ? delta / previous.value : null;
    return { key, index, value, delta, rate };
  });
  const highRate = extreme(rows, 'rate', (a, b) => a > b);
  const lowRate = extreme(rows, 'rate', (a, b) => a < b);
  const highDelta = extreme(rows, 'delta', (a, b) => a > b);
  const latest = rows.at(-1);
  return { rows, highRate, lowRate, highDelta, latest };
}
