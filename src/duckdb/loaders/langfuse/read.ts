import { z } from 'zod';

import { langfuseTimestamp } from '../../../contracts/source/langfuse';

import type { LangfuseSourceOptions } from '../../../types';

const MAX_PAGE_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_PAGES = 1000;

// The API returns other fields even with a narrow projection. Strip them at the page boundary.
const pageSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      traceId: z.string().nullish(),
      projectId: z.string(),
      type: z.literal('GENERATION'),
      startTime: langfuseTimestamp,
      endTime: langfuseTimestamp.nullish(),
      model: z.string().nullish(),
      level: z.enum(['DEBUG', 'DEFAULT', 'WARNING', 'ERROR']).nullish(),
      usageDetails: z.object({ total: z.number().int().nonnegative().nullish() }).nullish(),
    })
  ),
  meta: z.object({ cursor: z.string().min(1).nullish() }),
});

type Generation = {
  start_time: string;
  end_time: string | null;
  model: string | null;
  total_tokens: number | null;
  level: string | null;
};

const hints: Record<number, string> = {
  401: 'Check the secret key and Cloud region.',
  403: 'Check the project ID and Viewer permissions.',
  429: 'Rate limit reached. Retry later or narrow the time range.',
};

class LangfuseError extends Error {
  constructor(message: string) {
    super('Langfuse: ' + message);
    this.name = 'LangfuseError';
  }
}

/** Count decoded bytes as they arrive, including across empty and duplicate pages. */
async function readPage(response: Response, pageSize: number, budget: { remaining: number }) {
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    const retry = response.headers.get('retry-after');
    const wait = response.status === 429 && retry && /^\d{1,8}$/.test(retry) ? ` Retry after ${retry}s.` : '';
    throw new LangfuseError(`HTTP ${response.status}. ${hints[response.status] ?? 'Request failed.'}${wait}`);
  }
  if (!response.body) throw new LangfuseError('Missing observations response body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  function decode(chunk?: Uint8Array) {
    try {
      return decoder.decode(chunk, { stream: chunk !== undefined });
    } catch {
      throw new LangfuseError('Invalid UTF-8 from the observations API.');
    }
  }

  let text = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      budget.remaining -= value.byteLength;
      if (size > MAX_PAGE_BYTES || budget.remaining < 0) {
        throw new LangfuseError(
          'Response exceeds 16 MiB per page or 64 MiB per load. Reduce pageSize or the time range.'
        );
      }
      text += decode(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }

  text += decode();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new LangfuseError('Invalid JSON from the observations API.');
  }
  // Reject oversized arrays before generating per-item validation errors.
  if (!body || typeof body !== 'object' || !('data' in body) || !Array.isArray(body.data)) {
    throw new LangfuseError('Invalid observations page.');
  }
  if (body.data.length > pageSize) {
    throw new LangfuseError('Response exceeded the requested pageSize.');
  }
  const page = pageSchema.safeParse(body);
  if (!page.success) throw new LangfuseError('Invalid observations page or cursor.');
  return page.data;
}

/** Read one Cloud project within a fixed [from, to) interval. Never publish a partial snapshot. */
export async function readGenerations(options: LangfuseSourceOptions): Promise<Generation[]> {
  const to = options.toStartTime ? Date.parse(options.toStartTime) : Date.now();
  const from = options.fromStartTime ? Date.parse(options.fromStartTime) : to - 7 * 24 * 60 * 60 * 1000;
  if (!(from < to)) throw new LangfuseError('fromStartTime must precede toStartTime.');

  const pageSize = options.pageSize ?? 100;
  const url = new URL('/api/public/v2/observations', options.baseUrl);
  url.search = new URLSearchParams({
    type: 'GENERATION',
    fields: 'core,basic,model,usage',
    fromStartTime: new Date(from).toISOString(),
    toStartTime: new Date(to).toISOString(),
    limit: String(pageSize),
  }).toString();
  const headers = { Authorization: 'Bearer ' + options.secretKey, 'langfuse-project-id': options.projectId };
  const maxRecords = options.maxRecords ?? 10000;
  const signal = AbortSignal.timeout(options.timeoutMs ?? 60000);
  const budget = { remaining: MAX_TOTAL_BYTES };
  const cursors = new Set<string>();
  const rows = new Map<string, Generation>();

  try {
    for (let i = 0; i < MAX_PAGES; i++) {
      const response = await fetch(url.href, { method: 'GET', headers, signal, redirect: 'error' });
      const { data, meta } = await readPage(response, pageSize, budget);
      for (const item of data) {
        const start = Date.parse(item.startTime);
        if (item.projectId !== options.projectId || start < from || start >= to) {
          throw new LangfuseError('Observation outside the requested project or time range.');
        }
        // Span IDs are scoped by trace. Keep the last copy if a page boundary repeats an observation.
        rows.set(JSON.stringify([item.traceId, item.id]), {
          start_time: new Date(start).toISOString(),
          end_time: item.endTime ? new Date(item.endTime).toISOString() : null,
          model: item.model ?? null,
          total_tokens: item.usageDetails?.total ?? null,
          level: item.level ?? null,
        });
        if (rows.size > maxRecords) throw new LangfuseError('Exceeded maxRecords. Narrow the time range.');
      }
      if (!meta.cursor) return [...rows.values()];
      if (cursors.has(meta.cursor)) throw new LangfuseError('Repeated pagination cursor.');
      cursors.add(meta.cursor);
      url.searchParams.set('cursor', meta.cursor);
    }
    throw new LangfuseError('Exceeded 1000 pages. Increase pageSize or narrow the time range.');
  } catch (error) {
    // Neither an upstream body nor a fetch exception is safe to include in diagnostics.
    if (signal.aborted) throw new LangfuseError('Observation load timed out.');
    if (error instanceof LangfuseError) throw error;
    throw new LangfuseError('Could not read observations. Check the Cloud region and network.');
  }
}
