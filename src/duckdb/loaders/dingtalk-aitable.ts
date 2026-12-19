import { z } from 'zod';

import { dingTalkOptionsSchema } from '../../contracts/source/dingtalk-aitable';
import { getDuckDBSchema } from '../util/schema';

import type { DingTalkSourceOptions, LoadedSource } from '../../types';

const MAX_BYTES = 16 * 1024 * 1024;
const fieldSchema = z.object({ id: z.string().min(1), name: z.string().min(1), type: z.string().min(1) });
const fieldList = z.array(fieldSchema).min(1).max(1000);
const metadata = z.union([fieldList, z.object({ value: fieldList }).transform(({ value }) => value)]);
const pageSchema = z.object({
  records: z.array(z.object({ id: z.string().min(1), fields: z.record(z.string(), z.unknown()) })),
  hasMore: z.boolean(),
  nextToken: z.string().nullish(),
});
type Field = z.infer<typeof fieldSchema>;

function columnType(field: Field) {
  switch (field.type.toLowerCase()) {
    case 'number':
    case 'currency':
    case 'percent':
      return 'DOUBLE';
    case 'checkbox':
      return 'BOOLEAN';
    default:
      return 'VARCHAR';
  }
}

// Preserve identifiers, dates and structured values without guessing a time zone or display label.
function cell(field: Field, value: unknown) {
  if (value == null) return null;
  const type = columnType(field);
  if (field.type.toLowerCase() === 'date' && typeof value === 'number') {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) throw new Error('Invalid DingTalk date.');
    return date.toISOString();
  }
  if (type === 'VARCHAR') return typeof value === 'string' ? value : JSON.stringify(value);
  if (type === 'BOOLEAN' && typeof value === 'boolean') return value;
  if (type === 'DOUBLE') {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) && Number.isFinite(Number(value)))
      return Number(value);
  }
  throw new Error('DingTalk returned an invalid numeric or checkbox value.');
}

function readSheet(options: DingTalkSourceOptions) {
  const { baseId, sheetId, operatorId, accessToken, timeoutMs = 60000 } = options;
  if (!accessToken) throw new Error('DingTalk requires an application access token.');
  const root =
    'https://api.dingtalk.com/v1.0/notable/bases/' +
    encodeURIComponent(baseId) +
    '/sheets/' +
    encodeURIComponent(sheetId);
  const query = new URLSearchParams({ operatorId });
  const signal = AbortSignal.timeout(timeoutMs);
  let remaining = MAX_BYTES;

  return async (path: 'fields' | 'records/list', body?: { maxResults: number; nextToken?: string }) => {
    let response: Response;
    try {
      response = await fetch(root + '/' + path + '?' + query, {
        method: path === 'fields' ? 'GET' : 'POST',
        headers: { 'x-acs-dingtalk-access-token': accessToken, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal,
      });
    } catch {
      throw new Error(signal.aborted ? 'DingTalk snapshot timed out.' : 'DingTalk request failed.');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const hint =
        response.status === 429
          ? 'Rate limited. Retry later.'
          : [401, 403].includes(response.status)
          ? 'Check token, Notable.Base.Read.All and operator access.'
          : 'Check sheet and request parameters.';
      throw new Error('DingTalk HTTP ' + response.status + '. ' + hint);
    }
    if (!response.body) throw new Error('Empty DingTalk response.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new Error(signal.aborted ? 'DingTalk snapshot timed out.' : 'DingTalk response interrupted.');
      });
      if (done) break;
      remaining -= value.byteLength;
      if (remaining < 0) {
        await reader.cancel();
        throw new Error('DingTalk snapshot exceeds 16 MiB.');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error('Invalid DingTalk JSON response.');
    }
  };
}

export async function loadDingTalk(input: DingTalkSourceOptions): Promise<LoadedSource> {
  const options = dingTalkOptionsSchema.parse(input);
  const { pageSize = 100, maxRecords = 10000 } = options;
  const read = readSheet(options);
  const fields = metadata.safeParse(await read('fields'));
  if (!fields.success) throw new Error('Invalid or empty DingTalk field list.');
  const types = new Map([['_record_id', 'VARCHAR']]);
  const names = new Set(['_record_id']);
  const keys = new Map<string, Field>();
  for (const field of fields.data) {
    const name = field.name.toLowerCase();
    if (names.has(name) || keys.has(field.id) || keys.has(field.name))
      throw new Error('Ambiguous DingTalk field name or ID.');
    names.add(name);
    types.set(field.name, columnType(field));
    keys.set(field.id, field);
    keys.set(field.name, field);
  }

  const rows: string[] = [];
  let bytes = 2; // JSON array brackets
  const maxRows = Math.floor(1000000 / types.size);
  const ids = new Set<string>();
  const tokens = new Set<string>();
  let nextToken: string | undefined;
  for (;;) {
    const page = pageSchema.safeParse(await read('records/list', { maxResults: pageSize, nextToken }));
    if (!page.success || page.data.records.length > pageSize) throw new Error('Invalid DingTalk record page.');
    const { records, hasMore, nextToken: next } = page.data;
    if (rows.length + records.length > maxRecords || (hasMore && rows.length + records.length === maxRecords))
      throw new Error('DingTalk record limit exceeded. No partial snapshot loaded.');
    for (const record of records) {
      if (ids.has(record.id)) throw new Error('Duplicate DingTalk record ID. Retry the snapshot.');
      ids.add(record.id);
      const row = new Map<string, unknown>([['_record_id', record.id]]);
      for (const [key, value] of Object.entries(record.fields)) {
        const field = keys.get(key);
        if (!field || row.has(field.name)) throw new Error('Unexpected DingTalk field. Reload the schema.');
        row.set(field.name, cell(field, value));
      }
      // DingTalk may omit blank cells. DuckDB strict mode requires every key.
      if (rows.length >= maxRows) throw new Error('DingTalk snapshot exceeds one million cells.');
      for (const name of types.keys()) {
        if (!row.has(name)) row.set(name, null);
      }
      const json = JSON.stringify(Object.fromEntries(row));
      bytes += Buffer.byteLength(json) + (rows.length ? 1 : 0);
      if (bytes > MAX_BYTES) throw new Error('Expanded DingTalk snapshot exceeds 16 MiB.');
      rows.push(json);
    }
    if (!hasMore) break;
    if (!records.length || !next || tokens.has(next)) throw new Error('DingTalk pagination did not advance.');
    tokens.add(next);
    nextToken = next;
  }
  const structure = JSON.stringify([Object.fromEntries(types)]);
  return {
    register: async (conn) => {
      await conn.run(
        'CREATE TABLE data AS SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)',
        ['[' + rows.join(',') + ']', structure]
      );
      return ['data'];
    },
    getSchema: (conn) => getDuckDBSchema(conn, ['data']),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
