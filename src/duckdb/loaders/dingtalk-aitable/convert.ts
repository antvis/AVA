import { isRawJsonNumber, RAW_JSON_NUMBER } from './client';

export interface Field {
  id: string;
  name: string;
  type: string;
}

const DECIMAL_PRECISION = 38;
const DECIMAL_SCALE = 6;
const DECIMAL_INT_DIGITS = DECIMAL_PRECISION - DECIMAL_SCALE;
const DECIMAL_TYPE = `DECIMAL(${DECIMAL_PRECISION},${DECIMAL_SCALE})`;

function stringifyPreservingRawNumbers(value: unknown): string {
  if (isRawJsonNumber(value)) return value[RAW_JSON_NUMBER];
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => stringifyPreservingRawNumbers(item)).join(',') + ']';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
    parts.push(`${JSON.stringify(k)}:${stringifyPreservingRawNumbers(v)}`);
  }
  return '{' + parts.join(',') + '}';
}

function expandScientific(text: string): string | null {
  const match = text.match(/^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/);
  if (!match) return null;
  const [, sign, intPart, fracPart = '', expRaw] = match;
  const exp = Number(expRaw);
  if (!Number.isSafeInteger(exp)) return null;
  // Trim insignificant outer zeros before checking bounds to avoid huge allocations on inputs like 1e1000000000.
  const combined = intPart + fracPart;
  const firstNonZero = combined.search(/[1-9]/);
  if (firstNonZero === -1) return '0';
  const lastNonZero = combined.length - 1 - [...combined].reverse().findIndex((ch) => ch !== '0');
  const significant = combined.slice(firstNonZero, lastNonZero + 1);
  const decimalPos = intPart.length + exp - firstNonZero;
  if (decimalPos > DECIMAL_INT_DIGITS || significant.length - decimalPos > DECIMAL_SCALE) return null;
  if (decimalPos <= 0) return `${sign}0.${'0'.repeat(-decimalPos)}${significant}`;
  if (decimalPos >= significant.length) return `${sign}${significant}${'0'.repeat(decimalPos - significant.length)}`;
  return `${sign}${significant.slice(0, decimalPos)}.${significant.slice(decimalPos)}`;
}

function normalizeDecimal(value: unknown): string {
  let raw: string;
  if (isRawJsonNumber(value)) {
    const src = value[RAW_JSON_NUMBER];
    if (/^-?\d+(\.\d+)?$/.test(src)) {
      raw = src;
    } else {
      const expanded = expandScientific(src);
      if (!expanded) throw new Error('DingTalk decimal value exceeds supported DECIMAL(38,6) precision.');
      raw = expanded;
    }
  } else if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)) {
    raw = value;
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    const str = String(value);
    const expanded = str.includes('e') || str.includes('E') ? expandScientific(str) : str;
    if (!expanded) throw new Error('DingTalk decimal value exceeds supported DECIMAL(38,6) precision.');
    raw = expanded;
  } else {
    throw new Error('DingTalk returned an invalid numeric or checkbox value.');
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [rawInt, rawFrac = ''] = unsigned.split('.');
  const intPart = rawInt.replace(/^0+/, '') || '0';
  const fracPart = rawFrac.replace(/0+$/, '');
  if (intPart.length > DECIMAL_INT_DIGITS || fracPart.length > DECIMAL_SCALE) {
    throw new Error('DingTalk decimal value exceeds supported DECIMAL(38,6) precision.');
  }
  const normalized = fracPart ? `${intPart}.${fracPart}` : intPart;
  return negative && normalized !== '0' ? `-${normalized}` : normalized;
}

function columnType(field: Field) {
  switch (field.type.toLowerCase()) {
    case 'number':
    case 'currency':
    case 'percent':
      return DECIMAL_TYPE;
    case 'checkbox':
      return 'BOOLEAN';
    case 'date':
      return 'TIMESTAMPTZ';
    default:
      return 'VARCHAR';
  }
}

function cell(field: Field, value: unknown) {
  if (value == null) return null;
  const type = columnType(field);
  if (type === 'VARCHAR') return typeof value === 'string' ? value : stringifyPreservingRawNumbers(value);
  if (type === 'BOOLEAN' && typeof value === 'boolean') return value;
  if (type === DECIMAL_TYPE) return normalizeDecimal(value);
  if (type === 'TIMESTAMPTZ') {
    // Unix milliseconds or ISO date/time. Treat zone-less wall times as UTC.
    if (isRawJsonNumber(value)) {
      const src = value[RAW_JSON_NUMBER];
      const expanded = /^-?\d+(\.\d+)?$/.test(src) ? src : expandScientific(src);
      if (!expanded) {
        if (/\.\d*[1-9]/.test(src)) throw new Error('DingTalk timestamp precision exceeds milliseconds.');
        throw new Error('Invalid DingTalk date.');
      }
      const [intPart, frac = ''] = expanded.split('.');
      if (/[1-9]/.test(frac)) throw new Error('DingTalk timestamp precision exceeds milliseconds.');
      const ms = Number(intPart);
      if (!Number.isSafeInteger(ms)) throw new Error('Invalid DingTalk date.');
      value = ms;
    }
    if (typeof value === 'string' && /^-?\d{13}$/.test(value)) value = Number(value);
    if (typeof value === 'number' && Number.isFinite(value) && !Number.isInteger(value)) {
      throw new Error('DingTalk timestamp precision exceeds milliseconds.');
    }
    if (typeof value === 'number' && Number.isSafeInteger(value)) {
      const date = new Date(value);
      if (Number.isFinite(date.getTime())) return date.toISOString();
    }
    if (typeof value === 'string') {
      const match = value.match(
        /^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?)?$/
      );
      if (match) {
        const frac = match[2] ?? '';
        if (frac.length > 3 && /[1-9]/.test(frac.slice(3))) {
          throw new Error('DingTalk timestamp precision exceeds milliseconds.');
        }
        const zone = value.length === 10 ? 'T00:00:00Z' : /Z$|[+-]\d{2}:\d{2}$/.test(value) ? '' : 'Z';
        const date = new Date(value.replace(' ', 'T') + zone);
        const day = new Date(match[1] + 'T00:00:00Z');
        if (Number.isFinite(date.getTime()) && day.toISOString().slice(0, 10) === match[1])
          return date.toISOString();
      }
    }
    throw new Error('Invalid DingTalk date.');
  }
  throw new Error('DingTalk returned an invalid numeric or checkbox value.');
}

export function createConverter(fields: Field[]) {
  const types = new Map([['_record_id', 'VARCHAR']]);
  const names = new Set(['_record_id']);
  const keys = new Map<string, Field>();
  for (const field of fields) {
    const name = field.name.toLowerCase();
    if (names.has(name) || keys.has(field.id) || keys.has(field.name))
      throw new Error('Ambiguous DingTalk field name or ID.');
    names.add(name);
    types.set(field.name, columnType(field));
    keys.set(field.id, field);
    keys.set(field.name, field);
  }
  return {
    structure: JSON.stringify([Object.fromEntries(types)]),
    convert(id: string, values: Record<string, unknown>) {
      const row = new Map<string, unknown>([['_record_id', id]]);
      for (const [key, value] of Object.entries(values)) {
        const field = keys.get(key);
        if (!field || row.has(field.name)) throw new Error('Unexpected DingTalk field. Reload the schema.');
        row.set(field.name, cell(field, value));
      }
      // A sparse record omits blank cells. DuckDB strict mode needs every key.
      for (const name of types.keys()) if (!row.has(name)) row.set(name, null);
      return JSON.stringify(Object.fromEntries(row));
    },
  };
}
