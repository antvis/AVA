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

// Only report interior gaps for a single, unambiguous ISO calendar frequency.
function calendarCoverage(values) {
  const labels = [...new Set(values.map(String))];
  if (!labels.length || !labels.every((v) => /^\d{4}(-\d{2}(-\d{2})?)?$/.test(v) && v.length === labels[0].length))
    return;
  const suffix = { 4: '-01-01', 7: '-01', 10: '' }[labels[0].length];
  const indexes = [];
  for (const label of labels) {
    const iso = label + suffix;
    const date = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(+date) || !date.toISOString().startsWith(iso + 'T')) continue;
    indexes.push(
      label.length === 4
        ? date.getUTCFullYear()
        : label.length === 7
        ? date.getUTCFullYear() * 12 + date.getUTCMonth()
        : +date / 86400000
    );
  }
  return {
    unit: { 4: 'year', 7: 'month', 10: 'day' }[labels[0].length],
    invalidLabels: labels.length - indexes.length,
    unobservedInterior: indexes.length ? Math.max(...indexes) - Math.min(...indexes) + 1 - indexes.length : null,
  };
}

const roleOf = (column) => String(column.role ?? column.semanticType ?? '').toLowerCase();
const measureRoles = new Set(['measure', 'metric', 'count', 'numerator', 'denominator']);
const idRoles = new Set(['id', 'identifier', 'key']);
const dimensionRoles = new Set(['category', 'dimension', 'ordinal', 'cohort']);

// A confirmed field role takes precedence over spelling. Never silently
// coerce a non-numeric measure or a nested field to make a mapping fit.
export function profile(columns, sampleRows = [], checks = []) {
  const sample = Array.isArray(sampleRows)
    ? sampleRows.slice(0, 100).filter((row) => row && typeof row === 'object')
    : [];
  const fields = columns.filter((c) => !c.name.startsWith('ok_'));
  const names = fields.map((c) => c.name);
  const roles = new Map(fields.map((c) => [c.name, roleOf(c)]));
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
    const role = roleOf(c);
    if (nested.includes(c)) continue;
    const numeric = /^(U?(?:TINY|SMALL|BIG|HUGE)?INT|DECIMAL|DOUBLE|NUMBER|FLOAT|NUMERIC|REAL|LONG)/i.test(c.type);
    if (measureRoles.has(role)) {
      if (numeric) measures.push(k);
      else checks.push('度量列类型非数值，先验证解析覆盖和精度。');
    } else if (idRoles.has(role)) {
      ids.push(k);
      dims.push(k);
    } else if (dimensionRoles.has(role)) dims.push(k);
    else if (['date', 'period'].includes(role)) dates.push(k);
    else if (['time', 'timestamp', 'datetime'].includes(role) || clock.test(k)) clocks.push(k);
    else if (calendar.test(k)) parts.push(k);
    else if (temporal) dates.push(k);
    else {
      const id = identifier.test(k) || /(?:Id|ID|Code|Key)$/.test(k);
      const categorical = pieces(k).some((w) => category.test(w)) || /类别|分类|等级|标志/.test(k);
      if (id) ids.push(k);
      if (!numeric || id || categorical) dims.push(k);
      else {
        measures.push(k);
        unknown.push(k);
      }
    }
  }
  const times = [...dates, ...clocks, ...parts];
  const period = times.length === 1 ? times[0] : undefined;
  const group = ids.length === 1 ? ids[0] : dims.length === 1 ? dims[0] : undefined;
  if (clocks.length) checks.push('确认文本时间、时区和粒度。按统一时刻判断间隔，区分重复时段、缺期与事件起止。');
  if (times.length > 1) checks.push('检查时间字段是否为同一时刻的不同表示、分区字段或独立事件。');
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
        omittedRows: sampleRows.length - sample.length,
        calendar: period ? calendarCoverage(values(period)) : undefined,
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
  if (diagnostics) {
    const numericText = dims.filter(
      (k) =>
        !ids.includes(k) && !roles.get(k) && values(k).some((v) => typeof v === 'string' && Number.isFinite(Number(v)))
    );
    if (numericText.length) {
      diagnostics.numericText = numericText;
      checks.push('文本列中含可解析的数值。区分编码与度量，先确认单位和解析覆盖，保留标识中的前导零。');
    }
  }
  if (diagnostics && group && period && !missingKeys) {
    const combinations = diagnostics.distinct[group] * diagnostics.distinct[period];
    diagnostics.grid = { observed: seen.size, combinations, absentFromSample: combinations - seen.size };
  }
  if (diagnostics?.calendar?.invalidLabels) checks.push('样本含无效日历标签。先核实日期解析。');
  if (diagnostics?.calendar?.unobservedInterior || diagnostics?.grid?.absentFromSample)
    checks.push('样本没有覆盖所有期间或组合。回到应有日历和成员名单核对全集，不能用样本判定漏采。');
  const fits = (test) =>
    measures.every((k) => {
      const vals = values(k);
      return !sample.length || (vals.length > 0 && vals.every(test));
    });
  const unsafe = measures.filter((k) =>
    values(k).some((v) => !Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER)
  );
  if (unsafe.length) {
    diagnostics.unsafeNumeric = unsafe;
    checks.push('部分度量未解析为安全数值。先检查类型与精度，在数据库内聚合或换算。');
  }
  const positive = fits((v) => Number.isFinite(v) && v > 0);
  const counts = fits((v) => Number.isSafeInteger(v) && v >= 0);
  // A month or week number alone can alias equal periods across years.
  const splitCalendar = parts.length > 1 && !dates.length && !clocks.length;
  if (splitCalendar) checks.push('日期分列时，先合成年月、年周等完整期间键再比较。');
  const ambiguous =
    fields.some((c) => measureRoles.has(roleOf(c)) && !measures.includes(c.name)) ||
    !!(missingKeys || repeatedKeys || diagnostics?.calendar?.invalidLabels || unsafe.length) ||
    times.length > 1 ||
    ids.length > 1 ||
    nested.length > 0 ||
    (!period && dims.length > 1 && unknown.length > 0) ||
    clocks.length > 0 ||
    splitCalendar;
  return {
    fields,
    names,
    roles,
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
