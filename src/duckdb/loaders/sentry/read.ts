import { z } from 'zod';

import { nextCursor, PaginationError } from './pagination';

import type { SentrySourceOptions } from '../../../types';

const count = z
  .union([
    z.number().int().nonnegative(),
    z
      .string()
      .regex(/^(0|[1-9]\d{0,18})$/)
      .refine((v) => v.length < 19 || v <= '9223372036854775807'),
  ])
  .nullable();

// DuckDB TIMESTAMP has microsecond precision. Normalize offsets without losing sub-ms digits.
const instant = z.iso
  .datetime({ offset: true })
  .refine((s) => !/\.\d{7}/.test(s) && Number.isFinite(Date.parse(s)))
  .transform((s) => new Date(s).toISOString().slice(0, -1) + (s.match(/\.\d{3}(\d+)/)?.[1] ?? ''));

const nonBlank = z.string().regex(/\S/);
const issue = z
  .object({
    id: z.string().regex(/^[1-9]\d*$/),
    shortId: nonBlank,
    project: z.object({ id: z.string() }),
    status: nonBlank,
    level: nonBlank.nullable(),
    count,
    userCount: count,
    firstSeen: instant.nullable(),
    lastSeen: instant.nullable(),
  })
  .transform((item) => ({
    issue_id: item.id,
    short_id: item.shortId,
    project_id: item.project.id,
    status: item.status,
    level: item.level,
    event_count: item.count,
    user_count: item.userCount,
    first_seen: item.firstSeen,
    last_seen: item.lastSeen,
  }));

class SentryError extends Error {}

const hints: Record<number, string> = {
  401: 'Check the authentication token.',
  403: 'Check event:read and project access.',
  404: 'Check the organization and project.',
};

async function readPage(response: Response, remaining: number) {
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 429) {
      const delay = response.headers.get('retry-after');
      const retry = delay && /^\d{1,8}$/.test(delay) ? 'Retry after ' + delay + 's.' : 'Retry later.';
      throw new SentryError('Sentry: HTTP 429. Rate limit reached. ' + retry);
    }
    throw new SentryError('Sentry: HTTP ' + response.status + '. ' + (hints[response.status] ?? 'Request failed.'));
  }
  if (!response.body) throw new SentryError('Sentry: missing response body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 16 * 1024 * 1024 || bytes > remaining) {
        throw new SentryError('Sentry: exceeded 16 MiB per page or 64 MiB per load.');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  try {
    return { body: JSON.parse(text) as unknown, bytes };
  } catch {
    throw new SentryError('Sentry: invalid JSON.');
  }
}

/** Fully validate the snapshot before registering anything in DuckDB. */
export async function readIssues(options: SentrySourceOptions) {
  const { organization, projectId, token, pageSize = 100, maxRecords = 5000, timeoutMs = 60000 } = options;
  const url = new URL('/api/0/organizations/' + organization + '/issues/', 'https://sentry.io');
  // Omitting query would silently restrict the result to unresolved issues.
  url.search = new URLSearchParams({ project: projectId, query: '', limit: String(pageSize) }).toString();
  const signal = AbortSignal.timeout(timeoutMs);
  const headers = { Authorization: 'Bearer ' + token };
  const rows = new Map<string, z.output<typeof issue>>();
  const seen = new Set<string>();
  let remaining = 64 * 1024 * 1024;
  try {
    for (let page = 0; page < 1000; page++) {
      const response = await fetch(url.href, { method: 'GET', headers, redirect: 'error', signal });
      const { body, bytes } = await readPage(response, remaining);
      remaining -= bytes;
      if (!Array.isArray(body) || body.length > pageSize) throw new SentryError('Sentry: invalid issues page.');
      for (const item of body) {
        const row = issue.safeParse(item);
        if (!row.success) throw new SentryError('Sentry: invalid issue fields.');
        if (row.data.project_id !== projectId) throw new SentryError('Sentry: unexpected project.');
        rows.set(row.data.issue_id, row.data);
        if (rows.size > maxRecords) throw new SentryError('Sentry: exceeded maxRecords.');
      }
      const cursor = nextCursor(response.headers.get('link'), url);
      if (!cursor) return [...rows.values()];
      if (seen.has(cursor)) throw new SentryError('Sentry: repeated pagination cursor.');
      seen.add(cursor);
      url.searchParams.set('cursor', cursor);
    }
    throw new SentryError('Sentry: exceeded 1000 pages.');
  } catch (error) {
    if (signal.aborted) throw new SentryError('Sentry: load timed out.');
    if (error instanceof SentryError || error instanceof PaginationError) throw error;
    throw new SentryError('Sentry: could not read issues. Check network connectivity and response encoding.');
  }
}
