import { z } from 'zod';

import { thingSpeakOptionsSchema } from '../../contracts/source/thingspeak';
import { getDuckDBSchema } from '../util/schema';

import type { LoadedSource, ThingSpeakSourceOptions } from '../../types';

const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const fields = Array.from({ length: 8 }, (_, i) => `field${i + 1}`);
const columns = {
  channel_id: 'BIGINT',
  entry_id: 'BIGINT',
  created_at: 'TIMESTAMP',
  ...Object.fromEntries(fields.map((field) => [field, 'DOUBLE'])),
};
const record = z
  .object({
    entry_id: z.int().positive(),
    created_at: z.iso.datetime({ offset: true }).refine((s) => !/\.\d{4}/.test(s)),
  })
  .catchall(z.unknown());
const envelope = z.object({ channel: z.object({ id: z.int() }).catchall(z.unknown()), feeds: z.array(z.unknown()) });
const statusHints: Record<number, string> = {
  206: 'Incomplete channel response.',
  401: 'Access denied. Check the channel Read API Key.',
  403: 'Access denied. Check the channel Read API Key.',
  404: 'Channel not found.',
  429: 'Rate limit reached. Retry later.',
};

function numeric(value: unknown): number | null {
  if (typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
    value = Number(value);
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

async function readFeeds(options: ThingSpeakSourceOptions, limit: number) {
  const url = new URL(`https://api.thingspeak.com/channels/${options.channelId}/feeds.json`);
  url.searchParams.set('results', String(limit));
  if (options.readApiKey) url.searchParams.set('api_key', options.readApiKey);
  const signal = AbortSignal.timeout(30000);
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'error', signal });
  } catch {
    throw new Error(signal.aborted ? 'ThingSpeak request timed out.' : 'Could not reach ThingSpeak.');
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`ThingSpeak HTTP ${response.status}. ${statusHints[response.status] ?? 'Service request failed.'}`);
  }
  if (!response.body) throw new Error('Missing ThingSpeak response body.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
  } catch {
    throw new Error(signal.aborted ? 'ThingSpeak request timed out.' : 'Interrupted ThingSpeak response.');
  } finally {
    reader.releaseLock();
  }
  if (bytes > MAX_RESPONSE_BYTES) throw new Error('ThingSpeak response exceeds 32 MiB. Reduce results.');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as unknown;
  } catch {
    throw new Error('Invalid ThingSpeak JSON.');
  }
}

export async function loadThingSpeak(input: ThingSpeakSourceOptions): Promise<LoadedSource> {
  const options = thingSpeakOptionsSchema.parse(input);
  const limit = options.results ?? 100;
  const page = envelope.safeParse(await readFeeds(options, limit));
  if (!page.success) throw new Error('Invalid ThingSpeak channel or feeds.');
  const { channel, feeds } = page.data;
  if (channel.id !== options.channelId) throw new Error('ThingSpeak channel ID mismatch.');
  if (feeds.length > limit) throw new Error('ThingSpeak returned more feeds than requested.');
  const seen = new Set<number>();
  const rows = feeds.map((feed) => {
    const parsed = record.safeParse(feed);
    if (!parsed.success) throw new Error('Invalid ThingSpeak entry_id or created_at.');
    const { entry_id, created_at } = parsed.data;
    if (seen.has(entry_id)) throw new Error('Duplicate ThingSpeak entry_id.');
    seen.add(entry_id);
    return {
      channel_id: channel.id,
      entry_id,
      created_at: new Date(created_at).toISOString(),
      ...Object.fromEntries(fields.map((field) => [field, numeric(parsed.data[field])])),
    };
  });
  return {
    register: async (conn) => {
      await conn.run(
        'CREATE TABLE thingspeak_feeds AS SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item) ORDER BY item.created_at, item.entry_id',
        [JSON.stringify(rows), JSON.stringify([columns])]
      );
      const labels = fields
        .filter((field) => typeof channel[field] === 'string')
        .map((field) => ({ field, label: channel[field] }));
      await conn.run(
        'CREATE TABLE thingspeak_fields AS SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)',
        [JSON.stringify(labels), '[{"field":"VARCHAR","label":"VARCHAR"}]']
      );
      return ['thingspeak_feeds', 'thingspeak_fields'];
    },
    getSchema: (conn) => getDuckDBSchema(conn, ['thingspeak_feeds', 'thingspeak_fields']),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
