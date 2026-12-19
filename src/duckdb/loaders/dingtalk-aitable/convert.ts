export interface Field {
  id: string;
  name: string;
  type: string;
}

function columnType(field: Field) {
  switch (field.type.toLowerCase()) {
    case 'number':
    case 'currency':
    case 'percent':
      return 'DOUBLE';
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
  if (type === 'VARCHAR') return typeof value === 'string' ? value : JSON.stringify(value);
  if (type === 'BOOLEAN' && typeof value === 'boolean') return value;
  if (type === 'DOUBLE') {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) && Number.isFinite(Number(value)))
      return Number(value);
  }
  if (type === 'TIMESTAMPTZ') {
    // Unix milliseconds or ISO date/time. Treat zone-less wall times as UTC.
    if (typeof value === 'string' && /^-?\d{13}$/.test(value)) value = Number(value);
    if (typeof value === 'number' && Number.isSafeInteger(value)) {
      const date = new Date(value);
      if (Number.isFinite(date.getTime())) return date.toISOString();
    }
    if (
      typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(value)
    ) {
      const zone = value.length === 10 ? 'T00:00:00Z' : /Z$|[+-]\d{2}:\d{2}$/.test(value) ? '' : 'Z';
      const date = new Date(value.replace(' ', 'T') + zone);
      const day = new Date(value.slice(0, 10) + 'T00:00:00Z');
      if (Number.isFinite(date.getTime()) && day.toISOString().slice(0, 10) === value.slice(0, 10))
        return date.toISOString();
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
