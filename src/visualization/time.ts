// Never parse a machine-local date. A clock, a calendar without an offset and
// an absolute instant are comparable only within their own time basis.
const clock = /^([01]\d|2[0-3]):([0-5]\d)$/;
const iso =
  /^(\d{4}-\d\d-\d\d)(?:T((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?)(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;

export function timePoint(value: unknown, path: string) {
  if (typeof value !== 'string') throw new Error(`${path}: expected HH:mm or an ISO date/time`);
  const parts = clock.exec(value);
  if (parts) return { value, basis: 'clock', ms: (Number(parts[1]) * 60 + Number(parts[2])) * 60_000 };

  const match = iso.exec(value);
  if (!match) throw new Error(`${path}: expected HH:mm or an ISO date/time`);
  const [, day, time, offset] = match;
  const midnight = Date.parse(day);
  // Date.parse can normalize e.g. February 30 into March.
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) {
    throw new Error(`${path}: invalid calendar date`);
  }
  const ms = time ? Date.parse(day + 'T' + time + (offset ?? 'Z')) : midnight;
  if (!Number.isFinite(ms)) throw new Error(`${path}: invalid ISO time`);
  return { value, basis: offset ? 'absolute' : 'calendar', ms };
}

// Calendar month differences use the year and month as written. A bare MM is
// relative to a single shared year, never inferred to roll over on January 1.
function monthPoint(value: unknown, path: string) {
  if (typeof value === 'string') {
    if (/^(0[1-9]|1[0-2])$/.test(value)) return { basis: 'month', index: Number(value) };
    if (/^\d{4}-(0[1-9]|1[0-2])(?:$|-)/.test(value)) {
      if (value.length > 7) timePoint(value, path);
      return { basis: 'calendar', index: Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) };
    }
  }
  throw new Error(`${path}: expected MM, YYYY-MM or an ISO date`);
}

export function dateDiff(left: unknown, right: unknown, unit: 'month' | 'minute', path: string) {
  const a = path + '.fields[0]';
  const b = path + '.fields[1]';
  if (unit === 'month') {
    const end = monthPoint(left, a);
    const start = monthPoint(right, b);
    if (end.basis !== start.basis) throw new Error(`${b}: incompatible month formats`);
    return end.index - start.index;
  }
  const end = timePoint(left, a);
  const start = timePoint(right, b);
  if (end.basis !== start.basis) throw new Error(`${b}: incompatible time formats`);
  return (end.ms - start.ms) / 60_000;
}
