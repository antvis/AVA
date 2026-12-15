// A method may show a comparison alongside its full support table. Work only
// with projected fields so display units, missing values and row checks survive.
export function summaryChart({ visual, data, labels, method }, mapping = visual.companions?.[0]) {
  if (!mapping) return null;
  const { caption, where = {}, exclude = {}, keys, ...chart } = mapping;
  const filters = Object.entries(where);
  const excluded = Object.entries(exclude);
  let rows = data.filter(
    (row) =>
      filters.every(([key, value]) => row[key] === value) &&
      excluded.every(([key, value]) => Object.hasOwn(row, key) && row[key] !== value)
  );
  const measures = chart.series ?? [chart.y];
  // Leave density to the renderer. It can retain the full comparison as a matrix.
  if (rows.length * measures.length < 2) return null;
  if (rows.some((row) => measures.some((key) => !Number.isFinite(row[key])))) return null;
  if (chart.type !== 'interval' && rows.every((row) => measures.every((key) => row[key] === 0))) return null;
  if (chart.type === 'pie' && rows.some((r) => r[chart.y] < 0)) return null;

  // Display names never replace original keys. In particular, keep singleton
  // groups separate from intersections and check for delimiter collisions.
  if (keys) {
    const name = '_comparison';
    if (rows.some((row) => Object.hasOwn(row, name) || keys.some((k) => !Object.hasOwn(row, k)))) return null;
    rows = rows.map((row) => ({ ...row, [name]: keys.map((k) => row[k] ?? '—').join(' / ') }));
    chart.x = name;
    labels = { ...labels, [name]: keys.map((k) => labels[k]).join(' / ') };
  }
  const categories = rows.map((row) => row[chart.x]);
  if (categories.some((x) => !(Number.isFinite(x) || (typeof x === 'string' && x.trim())))) return null;
  if (new Set(categories.map((x) => String(x).trim())).size !== categories.length) return null;
  if (chart.type === 'pie') {
    const dense = rows.length > 6 || categories.some((x) => String(x).length > 6);
    if (dense || rows.some((r) => r[chart.y] === 0))
      return {
        caption,
        projection: { visual: { type: 'table', columns: [chart.x, chart.y] }, data: rows, labels, method },
        fallback: {
          type: chart.type,
          display: 'table',
          reason: dense ? 'Too many slices or long labels' : 'Zero shares are invisible in pie charts',
        },
      };
  }
  return { caption, projection: { visual: chart, data: rows, labels, method } };
}
