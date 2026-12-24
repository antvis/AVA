import { utf8ByteLength } from './bytes';

import type { ExecutionOptions, ExecutionResult, QueryColumn } from '../types';

const DEFAULT_MAX_ROWS = 200;
const MAX_ROWS = 1_000_000;
const DEFAULT_MAX_RESULT_BYTES = 1024 * 1024; // 1M
const MAX_FIELD_BYTES = 1024 * 1024; // 1M

/**
 * Get the bounded maximum row count.
 */
export function maxRows(options: ExecutionOptions = {}): number {
  const value = Math.floor(options.maxRows ?? DEFAULT_MAX_ROWS);
  return Number.isSafeInteger(value) ? Math.min(Math.max(value, 1), MAX_ROWS) : DEFAULT_MAX_ROWS;
}

/**
 * Get the bounded maximum serialized result size.
 */
export function maxResultBytes(options: ExecutionOptions = {}): number {
  const value = options.maxResultBytes ?? DEFAULT_MAX_RESULT_BYTES;
  return Number.isFinite(value) ? Math.max(Math.floor(value), 1) : DEFAULT_MAX_RESULT_BYTES;
}

function serializedBytes(value: unknown): number {
  return utf8ByteLength(JSON.stringify(value) ?? '');
}

/** Serialized row size, rejecting fields that exceed the shared 1 MiB limit. */
export function resultRowBytes(row: unknown): number {
  const fields = row !== null && typeof row === 'object' && !Array.isArray(row) ? Object.values(row) : [row];
  if (fields.some((field) => serializedBytes(field) > MAX_FIELD_BYTES)) {
    throw new Error('Result field exceeds the 1 MiB limit');
  }
  return serializedBytes(row);
}

/**
 * Create a SQL query with a row limit.
 */
export function limitedQuery(sql: string, limit: number): string {
  const query = sql.trim().replace(/;+\s*$/, '');
  return `SELECT * FROM (\n${query}\n) AS __ava_query LIMIT ${limit + 1}`;
}

/**
 * Create a bounded execution result, preserving upstream truncation unless a local limit truncates further.
 */
export function executionResult<T>(
  rows: T[],
  schema: QueryColumn[],
  options: ExecutionOptions = {},
  upstreamTruncatedBy?: ExecutionResult<T>['truncatedBy']
): ExecutionResult<T> {
  const limit = maxRows(options);
  const limitedRows = rows.slice(0, limit);

  const maxBytes = maxResultBytes(options);
  const data: T[] = [];
  let bytes = 0;
  let truncatedBy: ExecutionResult<T>['truncatedBy'];

  for (const row of limitedRows) {
    const rowBytes = resultRowBytes(row);
    if (bytes + rowBytes > maxBytes) {
      truncatedBy = 'maxResultBytes';
      break;
    }
    data.push(row);
    bytes += rowBytes;
  }

  truncatedBy ??= rows.length > limit ? 'maxRows' : upstreamTruncatedBy;
  return {
    data,
    ...(truncatedBy ? { truncated: true as const, truncatedBy } : {}),
    schema,
    rowCount: truncatedBy ? undefined : data.length,
  };
}

/**
 * Infer column metadata from result rows.
 */
export function inferQuerySchema(rows: unknown[]): QueryColumn[] {
  const types = new Map<string, QueryColumn['type']>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    for (const [name, value] of Object.entries(row)) {
      if (types.get(name) === undefined) {
        types.set(name, value == null ? undefined : Array.isArray(value) ? 'array' : typeof value);
      }
    }
  }
  return Array.from(types, ([name, type]) => ({ name, type }));
}
