import { StatuspageError } from './client';

import type { StatuspageResource } from '../../../contracts/source/statuspage';

export type StatuspageCell = string | number | boolean | null;
export type StatuspageRow = Record<string, StatuspageCell> & { id: string };

export interface StatuspageColumn {
  name: string;
  /** DuckDB type. */
  type: string;
  notNull?: boolean;
  /** Fixed set of allowed values; becomes a DuckDB ENUM. */
  values?: readonly string[];
}

export interface StatuspageTable {
  resource: StatuspageResource;
  columns: StatuspageColumn[];
}

export const INCIDENT_STATUSES = ['investigating', 'identified', 'monitoring', 'resolved', 'postmortem'] as const;
export const IMPACT_LEVELS = ['none', 'minor', 'major', 'critical', 'maintenance'] as const;
export const COMPONENT_STATUSES = [
  'operational',
  'degraded_performance',
  'partial_outage',
  'major_outage',
  'under_maintenance',
] as const;
export const MAINTENANCE_STATUSES = ['scheduled', 'in_progress', 'verifying', 'completed'] as const;

const INCIDENT_STATUS_SET = new Set<string>(INCIDENT_STATUSES);
const IMPACT_LEVEL_SET = new Set<string>(IMPACT_LEVELS);
const COMPONENT_STATUS_SET = new Set<string>(COMPONENT_STATUSES);
const MAINTENANCE_STATUS_SET = new Set<string>(MAINTENANCE_STATUSES);

const MAX_INT32 = 2_147_483_647;
const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

const column = (name: string, type: string, notNull = false): StatuspageColumn => ({ name, type, notNull });
const category = (name: string, values: readonly string[], notNull = false): StatuspageColumn => ({
  name,
  type: 'VARCHAR',
  notNull,
  values,
});

export const incidentsTable: StatuspageTable = {
  resource: 'incidents',
  columns: [
    column('id', 'VARCHAR', true),
    column('name', 'VARCHAR', true),
    category('status', INCIDENT_STATUSES, true),
    category('impact', IMPACT_LEVELS, true),
    column('created_at', 'TIMESTAMP'),
    column('updated_at', 'TIMESTAMP'),
    column('started_at', 'TIMESTAMP'),
    column('resolved_at', 'TIMESTAMP'),
    column('duration_minutes', 'DOUBLE'),
    column('update_count', 'INTEGER', true),
    column('affected_component_count', 'INTEGER', true),
    column('shortlink', 'VARCHAR'),
    column('page_id', 'VARCHAR', true),
  ],
};

export const componentsTable: StatuspageTable = {
  resource: 'components',
  columns: [
    column('id', 'VARCHAR', true),
    column('name', 'VARCHAR', true),
    category('status', COMPONENT_STATUSES, true),
    column('position', 'INTEGER'),
    column('is_group', 'BOOLEAN', true),
    column('group_id', 'VARCHAR'),
    column('only_show_if_degraded', 'BOOLEAN', true),
    column('created_at', 'TIMESTAMP'),
    column('updated_at', 'TIMESTAMP'),
    column('page_id', 'VARCHAR', true),
  ],
};

export const scheduledMaintenancesTable: StatuspageTable = {
  resource: 'scheduled_maintenances',
  columns: [
    column('id', 'VARCHAR', true),
    column('name', 'VARCHAR', true),
    category('status', MAINTENANCE_STATUSES, true),
    category('impact', IMPACT_LEVELS, true),
    column('scheduled_for', 'TIMESTAMP'),
    column('scheduled_until', 'TIMESTAMP'),
    column('planned_duration_minutes', 'DOUBLE'),
    column('created_at', 'TIMESTAMP'),
    column('updated_at', 'TIMESTAMP'),
    column('resolved_at', 'TIMESTAMP'),
    column('update_count', 'INTEGER', true),
    column('shortlink', 'VARCHAR'),
    column('page_id', 'VARCHAR', true),
  ],
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(detail: string): never {
  throw new StatuspageError(`Statuspage returned invalid data (${detail}); nothing was loaded.`);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    invalid(`expected non-empty string for "${field}"`);
  }
  return value;
}

function optionalString(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    invalid(`expected string or null for "${field}"`);
  }
  return value === '' ? null : value;
}

function requiredBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    invalid(`expected boolean for "${field}"`);
  }
  return value;
}

function optionalNonNegativeInt32(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_INT32) {
    invalid(`expected non-negative integer or null for "${field}"`);
  }
  return value;
}

function arrayCountInt32(value: unknown, field: string): number {
  if (!Array.isArray(value)) {
    invalid(`expected array for "${field}"`);
  }
  if (!Number.isSafeInteger(value.length) || value.length < 0 || value.length > MAX_INT32) {
    invalid(`invalid array length for "${field}"`);
  }
  return value.length;
}

function requiredEnum(value: unknown, allowed: Set<string>, field: string): string {
  if (typeof value !== 'string' || !allowed.has(value)) {
    invalid(`unrecognized value for "${field}"`);
  }
  return value;
}

function requiredPageId(value: unknown, expectedPageId?: string): string {
  const pageId = requiredString(value, 'page_id');
  if (expectedPageId !== undefined && pageId.toLowerCase() !== expectedPageId.toLowerCase()) {
    invalid('record page_id does not match requested pageId');
  }
  return pageId;
}

export interface ParsedTimestamp {
  formatted: string;
  ms: number;
}

/**
 * Parse an ISO 8601 timestamp with explicit timezone offset into UTC
 * `YYYY-MM-DD HH:MM:SS.SSS` preserving millisecond precision.
 * Returns `null` only for `null` / `undefined`; malformed values fail closed.
 */
export function parseTimestamp(value: unknown, field: string): ParsedTimestamp | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    invalid(`expected ISO 8601 timestamp string or null for "${field}"`);
  }
  const match = ISO_TIMESTAMP_PATTERN.exec(value);
  if (!match) {
    invalid(`invalid ISO 8601 timestamp for "${field}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = match[9] ? Number(match[9]) : 0;
  const offsetMinute = match[10] ? Number(match[10]) : 0;
  if (hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) {
    invalid(`out-of-range timestamp component for "${field}"`);
  }
  const calendarCheck = new Date(0);
  calendarCheck.setUTCFullYear(year, month - 1, day);
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    invalid(`invalid calendar date in "${field}"`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    invalid(`unparseable timestamp for "${field}"`);
  }
  const iso = new Date(ms).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(iso)) {
    invalid(`timestamp out of supported UTC range for "${field}"`);
  }
  return {
    formatted: iso.replace('T', ' ').slice(0, 23),
    ms,
  };
}

/** Format an ISO 8601 UTC timestamp string keeping millisecond precision, or return `null` when absent. */
export function utc(value: unknown, field = 'timestamp'): string | null {
  return parseTimestamp(value, field)?.formatted ?? null;
}

function durationMinutes(start: ParsedTimestamp | null, end: ParsedTimestamp | null): number | null {
  if (start === null || end === null || end.ms < start.ms) return null;
  return (end.ms - start.ms) / 60_000;
}

/** Validate the Statuspage v2 envelope and extract the resource array. */
export function extractEnvelopeItems(
  payload: unknown,
  resource: StatuspageResource,
  expectedPageId: string
): unknown[] {
  if (!isObject(payload)) {
    invalid(`expected JSON object for "${resource}"`);
  }
  if (!isObject(payload.page)) {
    invalid(`missing "page" metadata in "${resource}" response`);
  }
  const responsePageId = requiredString(payload.page.id, 'page.id');
  if (responsePageId.toLowerCase() !== expectedPageId.toLowerCase()) {
    invalid(`response page.id does not match requested pageId for "${resource}"`);
  }
  const items = payload[resource];
  if (!Array.isArray(items)) {
    invalid(`expected array at "${resource}"`);
  }
  return items;
}

/** Convert one `/api/v2/incidents.json` item into a normalized DuckDB row. */
export function convertIncident(raw: unknown, expectedPageId?: string): StatuspageRow {
  if (!isObject(raw)) invalid('incident must be an object');
  const id = requiredString(raw.id, 'id');
  const name = requiredString(raw.name, 'name');
  const status = requiredEnum(raw.status, INCIDENT_STATUS_SET, 'status');
  const impact = requiredEnum(raw.impact, IMPACT_LEVEL_SET, 'impact');
  const createdAt = parseTimestamp(raw.created_at, 'created_at');
  const updatedAt = parseTimestamp(raw.updated_at, 'updated_at');
  const startedAt = parseTimestamp(raw.started_at, 'started_at');
  const resolvedAt = parseTimestamp(raw.resolved_at, 'resolved_at');
  const effectiveStart = startedAt ?? createdAt;
  const closed = status === 'resolved' || status === 'postmortem';

  return {
    id,
    name,
    status,
    impact,
    created_at: createdAt?.formatted ?? null,
    updated_at: updatedAt?.formatted ?? null,
    started_at: startedAt?.formatted ?? null,
    resolved_at: resolvedAt?.formatted ?? null,
    duration_minutes: closed ? durationMinutes(effectiveStart, resolvedAt) : null,
    update_count: arrayCountInt32(raw.incident_updates, 'incident_updates'),
    affected_component_count: arrayCountInt32(raw.components, 'components'),
    shortlink: optionalString(raw.shortlink, 'shortlink'),
    page_id: requiredPageId(raw.page_id, expectedPageId),
  };
}

/** Convert one `/api/v2/components.json` item into a normalized DuckDB row. */
export function convertComponent(raw: unknown, expectedPageId?: string): StatuspageRow {
  if (!isObject(raw)) invalid('component must be an object');
  return {
    id: requiredString(raw.id, 'id'),
    name: requiredString(raw.name, 'name'),
    status: requiredEnum(raw.status, COMPONENT_STATUS_SET, 'status'),
    position: optionalNonNegativeInt32(raw.position, 'position'),
    is_group: requiredBoolean(raw.group, 'group'),
    group_id: optionalString(raw.group_id, 'group_id'),
    only_show_if_degraded: requiredBoolean(raw.only_show_if_degraded, 'only_show_if_degraded'),
    created_at: utc(raw.created_at, 'created_at'),
    updated_at: utc(raw.updated_at, 'updated_at'),
    page_id: requiredPageId(raw.page_id, expectedPageId),
  };
}

/** Convert one `/api/v2/scheduled-maintenances.json` item into a normalized DuckDB row. */
export function convertScheduledMaintenance(raw: unknown, expectedPageId?: string): StatuspageRow {
  if (!isObject(raw)) invalid('scheduled maintenance must be an object');
  const scheduledFor = parseTimestamp(raw.scheduled_for, 'scheduled_for');
  const scheduledUntil = parseTimestamp(raw.scheduled_until, 'scheduled_until');

  return {
    id: requiredString(raw.id, 'id'),
    name: requiredString(raw.name, 'name'),
    status: requiredEnum(raw.status, MAINTENANCE_STATUS_SET, 'status'),
    impact: requiredEnum(raw.impact, IMPACT_LEVEL_SET, 'impact'),
    scheduled_for: scheduledFor?.formatted ?? null,
    scheduled_until: scheduledUntil?.formatted ?? null,
    planned_duration_minutes: durationMinutes(scheduledFor, scheduledUntil),
    created_at: utc(raw.created_at, 'created_at'),
    updated_at: utc(raw.updated_at, 'updated_at'),
    resolved_at: utc(raw.resolved_at, 'resolved_at'),
    update_count: arrayCountInt32(raw.incident_updates, 'incident_updates'),
    shortlink: optionalString(raw.shortlink, 'shortlink'),
    page_id: requiredPageId(raw.page_id, expectedPageId),
  };
}
