import { GitLabError } from './client';

export type GitLabCell = string | number | boolean | string[] | null;
export type GitLabRow = Record<string, GitLabCell> & { iid: number; updated_at: string };

export interface GitLabColumn {
  name: string;
  /** DuckDB type. */
  type: string;
  notNull?: boolean;
  /** Documented values of a categorical column; it becomes an ENUM of these and any other value read. */
  values?: readonly string[];
}

export interface GitLabTable {
  name: 'issues' | 'merge_requests';
  columns: GitLabColumn[];
}

const column = (name: string, type: string, notNull = false): GitLabColumn => ({ name, type, notNull });
const category = (name: string, values: readonly string[], notNull = false): GitLabColumn => ({
  name,
  type: 'VARCHAR',
  notNull,
  values,
});

const times = [
  column('created_at', 'TIMESTAMP', true),
  column('updated_at', 'TIMESTAMP', true),
  column('closed_at', 'TIMESTAMP'),
];

export const issuesTable: GitLabTable = {
  name: 'issues',
  columns: [
    column('iid', 'INTEGER', true),
    column('title', 'VARCHAR'),
    category('state', ['closed', 'opened'], true),
    column('issue_type', 'VARCHAR'),
    column('author', 'VARCHAR'),
    column('assignees', 'VARCHAR[]'),
    column('labels', 'VARCHAR[]'),
    column('milestone', 'VARCHAR'),
    column('comments', 'INTEGER'),
    column('upvotes', 'INTEGER'),
    column('confidential', 'BOOLEAN'),
    ...times,
    column('web_url', 'VARCHAR'),
  ],
};

export const mergeRequestsTable: GitLabTable = {
  name: 'merge_requests',
  columns: [
    column('iid', 'INTEGER', true),
    column('title', 'VARCHAR'),
    category('state', ['closed', 'locked', 'merged', 'opened'], true),
    column('is_draft', 'BOOLEAN'),
    column('is_merged', 'BOOLEAN'),
    column('author', 'VARCHAR'),
    column('assignees', 'VARCHAR[]'),
    column('reviewers', 'VARCHAR[]'),
    column('labels', 'VARCHAR[]'),
    column('milestone', 'VARCHAR'),
    column('source_branch', 'VARCHAR'),
    column('target_branch', 'VARCHAR'),
    column('comments', 'INTEGER'),
    column('upvotes', 'INTEGER'),
    ...times,
    column('merged_at', 'TIMESTAMP'),
    column('web_url', 'VARCHAR'),
  ],
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(): never {
  throw new GitLabError('GitLab returned an invalid issue or merge request; nothing was loaded.');
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function usernames(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.flatMap((value) => {
    const name = isObject(value) ? text(value.username) : text(value);
    return name === null ? [] : [name];
  });
}

function labelNames(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.flatMap((value) => {
    const name = isObject(value) ? text(value.name) : text(value);
    return name === null ? [] : [name];
  });
}

/** An ISO 8601 time as a UTC `YYYY-MM-DD HH:MM:SS.SSS` TIMESTAMP, keeping milliseconds. */
export function utc(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) invalid();
  return new Date(time).toISOString().replace('T', ' ').slice(0, 23);
}

function baseRow(raw: Record<string, unknown>): GitLabRow {
  if (!Number.isSafeInteger(raw.iid) || typeof raw.state !== 'string' || !raw.state) invalid();
  const createdAt = utc(raw.created_at);
  const updatedAt = utc(raw.updated_at);
  if (createdAt === null || updatedAt === null) invalid();
  const author = isObject(raw.author) ? raw.author : {};
  const milestone = isObject(raw.milestone) ? raw.milestone : {};
  return {
    iid: raw.iid as number,
    title: text(raw.title),
    state: raw.state,
    author: text(author.username),
    assignees: usernames(raw.assignees),
    labels: labelNames(raw.labels),
    milestone: text(milestone.title),
    comments: Number.isSafeInteger(raw.user_notes_count) ? (raw.user_notes_count as number) : null,
    upvotes: Number.isSafeInteger(raw.upvotes) ? (raw.upvotes as number) : null,
    created_at: createdAt,
    updated_at: updatedAt,
    closed_at: utc(raw.closed_at),
    web_url: text(raw.web_url),
  };
}

/** Convert a GitLab REST v4 issue item into a DuckDB row. */
export function convertIssue(raw: unknown): GitLabRow {
  if (!isObject(raw)) invalid();
  const row = baseRow(raw);
  if (row.state !== 'opened' && row.state !== 'closed') invalid();
  return {
    ...row,
    issue_type: text(raw.issue_type),
    confidential: typeof raw.confidential === 'boolean' ? raw.confidential : null,
  };
}

/** Convert a GitLab REST v4 merge request item into a DuckDB row. */
export function convertMergeRequest(raw: unknown): GitLabRow {
  if (!isObject(raw)) invalid();
  const row = baseRow(raw);
  if (!['opened', 'closed', 'merged', 'locked'].includes(row.state as string)) invalid();
  const mergedAt = utc(raw.merged_at);
  const isDraft =
    typeof raw.draft === 'boolean'
      ? raw.draft
      : typeof raw.work_in_progress === 'boolean'
      ? raw.work_in_progress
      : null;
  return {
    ...row,
    is_draft: isDraft,
    is_merged: row.state === 'merged' || mergedAt !== null,
    reviewers: usernames(raw.reviewers),
    source_branch: text(raw.source_branch),
    target_branch: text(raw.target_branch),
    merged_at: mergedAt,
  };
}
