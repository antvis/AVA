import { z } from 'zod';

import { createClient } from './client';
import { resolveConfig } from './config';
import { createSnapshot } from './snapshot';

import type { DingTalkSourceOptions } from '../../../types';

const nonBlank = z.string().regex(/\S/);
const fields = z
  .array(z.object({ id: nonBlank, name: nonBlank, type: nonBlank }))
  .min(1)
  .max(1000);
const metadata = z.union([fields, z.object({ value: fields }).transform(({ value }) => value)]);
const isRecordObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const pageSchema = z.object({
  // z.record drops own __proto__ keys when copying into a plain object literal.
  records: z.array(z.object({ id: nonBlank, fields: z.custom<Record<string, unknown>>(isRecordObject) })),
  hasMore: z.boolean(),
  nextToken: z.string().nullish(),
});

async function readFields(client: ReturnType<typeof createClient>) {
  const result = metadata.safeParse(await client.getFields());
  if (!result.success) throw new Error('Invalid or empty DingTalk field list.');
  return result.data;
}

export async function readDingTalk(input: DingTalkSourceOptions) {
  const config = resolveConfig(input);
  const client = createClient(config);
  const before = await readFields(client);
  const snapshot = createSnapshot(before, config.maxRecords);
  const tokens = new Set<string>();
  let nextToken: string | undefined;
  for (;;) {
    const page = pageSchema.safeParse(await client.listRecords(nextToken));
    if (!page.success || page.data.records.length > config.pageSize) throw new Error('Invalid DingTalk record page.');
    const { records, hasMore, nextToken: next } = page.data;
    for (const record of records) snapshot.append(record.id, record.fields);
    if (!hasMore) break;
    if (snapshot.count >= config.maxRecords)
      throw new Error('DingTalk record limit exceeded. No partial snapshot loaded.');
    if (!records.length || !next?.trim() || tokens.has(next)) throw new Error('DingTalk pagination did not advance.');
    tokens.add(next);
    nextToken = next;
  }
  // A removed column otherwise looks exactly like blanks in all subsequent pages.
  const after = await readFields(client);
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error('DingTalk field list changed during the read. Retry the snapshot.');
  return snapshot.finish();
}
