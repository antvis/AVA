// Diagnose field roles conservatively. A sample can refute a proposed grain, never prove uniqueness.
const pieces = (name) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\W_]+/u);
const clock = /^(utc|local|timestamp|datetime|date_time|time|ts|event_time|时间|时间戳)$/i;
const calendar = /^(year|quarter|month|week|day|period|年份|月份|季度|日期)$/i;
const identifier = /(?:^|[ _-])(?:id|code|key|serial|serial_number|index|reference)$|编号|编码|标识/i;
const category = /^(?:class|grade|type|status|category|kind|group|wave|round|severity|rank|flag|ordinal|reference)$/;
const dateLike = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}.*)?$/;

export function profile(columns, sampleRows = [], checks = []) {
  const sample = Array.isArray(sampleRows)
    ? sampleRows.slice(0, 100).filter((row) => row && typeof row === 'object')
    : [];
  const fields = columns.filter((c) => !c.name.startsWith('ok_'));
  const names = fields.map((c) => c.name);
  const nested = fields.filter((c) => /^(STRUCT|MAP|JSON|LIST)|\[\]$/i.test(c.type));
  const values = (k) => sample.map((row) => row[k]).filter((v) => v != null && (typeof v !== 'string' || v.trim()));
  const dates = [],
    clocks = [],
    parts = [],
    measures = [],
    dims = [];
  const ids = [],
    unknown = [];
  for (const c of fields) {
    const k = c.name,
      vals = values(k);
    const temporal =
      /^(DATE|TIMESTAMP|DATETIME)/i.test(c.type) ||
      /(?:^|[ _])date$|日期$/i.test(k) ||
      /Date$/.test(k) ||
      /(_at|_time)$/i.test(k) ||
      (vals.length > 0 && vals.every((v) => typeof v === 'string' && dateLike.test(v)));
    const role = String(c.role ?? c.semanticType ?? '').toLowerCase();
    if (clock.test(k)) clocks.push(k);
    else if (calendar.test(k)) parts.push(k);
    else if (temporal) dates.push(k);
    else if (!nested.includes(c)) {
      const numeric = /^(U?(?:TINY|SMALL|BIG|HUGE)?INT|DECIMAL|DOUBLE|NUMBER|FLOAT|NUMERIC|REAL|LONG)/i.test(c.type);
      const id = identifier.test(k) || /(?:Id|ID|Code|Key)$/.test(k) || ['id', 'identifier', 'key'].includes(role);
      const categorical =
        ['category', 'dimension', 'ordinal'].includes(role) ||
        pieces(k).some((w) => category.test(w)) ||
        /类别|分类|等级|标志/.test(k);
      if (id) ids.push(k);
      if (!numeric || id || categorical) dims.push(k);
      else {
        measures.push(k);
        if (!['measure', 'metric', 'count'].includes(role)) unknown.push(k);
      }
    }
  }
  const priority = ['day', '日期', 'week', 'month', '月份', 'quarter', '季度', 'year', '年份'];
  parts.sort((a, b) => priority.indexOf(a.toLowerCase()) - priority.indexOf(b.toLowerCase()));
  const period = dates[0] ?? clocks[0] ?? parts[0];
  const group = ids.length === 1 ? ids[0] : dims.length === 1 ? dims[0] : undefined;
  if (clocks.length) checks.push('确认文本时间、时区和粒度。按统一时刻判断间隔，区分重复时段、缺期与事件起止。');
  if (parts.length + clocks.length + dates.length > 1)
    checks.push('检查时间字段是否为同一时刻的不同表示、分区字段或独立事件。');
  if (ids.length > 1) checks.push('有多个标识列，核实复合键、配对单位及各表的一对多关系。');
  if (unknown.length > 1)
    checks.push('数值列可能是分类码或不同单位的指标。核实字段定义、可加性及同一分母后再选择扫描。');
  const keys = [group, period].filter(Boolean);
  const seen = new Set();
  let missingKeys = 0,
    repeatedKeys = 0;
  if (keys.length)
    for (const row of sample) {
      if (keys.some((k) => row[k] == null || String(row[k]).trim() === '')) {
        missingKeys++;
        continue;
      }
      const signature = JSON.stringify(keys.map((k) => row[k]));
      if (seen.has(signature)) repeatedKeys++;
      seen.add(signature);
    }
  if (missingKeys || repeatedKeys) checks.push('样本中候选键重复或缺失。先核查粒度与多表连接，聚合后再扫描。');
  // Never send sample values or identifiers back as free text.
  const diagnostics = sample.length
    ? {
        rows: sample.length,
        keys,
        distinctKeys: seen.size,
        missingKeys,
        repeatedKeys,
        missing: Object.fromEntries(names.map((k) => [k, sample.length - values(k).length]).filter(([, n]) => n)),
        distinct: Object.fromEntries(
          names.filter((k) => !nested.some((c) => c.name === k)).map((k) => [k, new Set(values(k)).size])
        ),
        nonpositive: measures.filter((k) => values(k).some((v) => Number.isFinite(v) && v <= 0)),
      }
    : undefined;
  const fits = (test) =>
    measures.every((k) => {
      const vals = values(k);
      return !sample.length || (vals.length > 0 && vals.every(test));
    });
  const positive = fits((v) => Number.isFinite(v) && v > 0);
  const counts = fits((v) => Number.isSafeInteger(v) && v >= 0);
  // A month or week number alone can alias equal periods across years.
  const splitCalendar =
    parts.length > 1 &&
    !dates.length &&
    !clocks.length &&
    !fields.some((c) => c.name === period && /^(DATE|TIMESTAMP)/i.test(c.type));
  if (splitCalendar) checks.push('日期分列时，先合成年月、年周等完整期间键再比较。');
  const ambiguous =
    !!(missingKeys || repeatedKeys) ||
    ids.length > 1 ||
    nested.length > 0 ||
    (!period && dims.length > 1 && unknown.length > 0) ||
    clocks.length > 0 ||
    splitCalendar;
  return {
    fields,
    names,
    period,
    nested,
    measures,
    dims,
    dates,
    group,
    ambiguous,
    positive,
    counts,
    sample: diagnostics,
  };
}
