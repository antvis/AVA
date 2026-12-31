import { MAX_BYTES } from './config';
import { createConverter } from './convert';

import type { Field } from './convert';

export function createSnapshot(fields: Field[], maxRecords: number) {
  const { structure, convert } = createConverter(fields);
  const ids = new Set<string>();
  const rows: string[] = [];
  const cellLimit = Math.floor(1000000 / (fields.length + 1));
  let bytes = 2;
  return {
    append(id: string, values: Record<string, unknown>) {
      if (ids.has(id)) throw new Error('Duplicate DingTalk record ID. Retry the snapshot.');
      if (rows.length >= maxRecords) throw new Error('DingTalk record limit exceeded. No partial snapshot loaded.');
      if (rows.length >= cellLimit) throw new Error('DingTalk snapshot exceeds one million cells.');
      const json = convert(id, values);
      bytes += Buffer.byteLength(json) + (rows.length ? 1 : 0);
      if (bytes > MAX_BYTES) throw new Error('Expanded DingTalk snapshot exceeds 16 MiB.');
      ids.add(id);
      rows.push(json);
    },
    get count() {
      return rows.length;
    },
    finish: () => ({ structure, data: '[' + rows.join(',') + ']' }),
  };
}
