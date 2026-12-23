import { HuggingFaceError } from './client';

export type HuggingFaceCell = string | number | boolean | string[] | null;
export type HuggingFaceRow = Record<string, HuggingFaceCell> & { id: string };

export interface HuggingFaceColumn {
  name: string;
  /** DuckDB type. */
  type: string;
  notNull?: boolean;
  /** Documented values of a categorical column; it becomes an ENUM of these and any other value read. */
  values?: readonly string[];
}

export interface HuggingFaceTable {
  name: 'models' | 'datasets';
  columns: HuggingFaceColumn[];
}

const column = (name: string, type: string, notNull = false): HuggingFaceColumn => ({ name, type, notNull });
const category = (name: string, values: readonly string[], notNull = false): HuggingFaceColumn => ({
  name,
  type: 'VARCHAR',
  notNull,
  values,
});

export const modelsTable: HuggingFaceTable = {
  name: 'models',
  columns: [
    column('id', 'VARCHAR', true),
    column('author', 'VARCHAR'),
    column('pipeline_tag', 'VARCHAR'),
    column('library_name', 'VARCHAR'),
    column('downloads', 'BIGINT'),
    column('likes', 'BIGINT'),
    column('trending_score', 'DOUBLE'),
    category('gated', ['auto', 'false', 'manual']),
    column('is_private', 'BOOLEAN'),
    column('is_disabled', 'BOOLEAN'),
    column('license', 'VARCHAR'),
    column('tags', 'VARCHAR[]'),
    column('sha', 'VARCHAR'),
    column('created_at', 'TIMESTAMP'),
    column('last_modified', 'TIMESTAMP'),
  ],
};

export const datasetsTable: HuggingFaceTable = {
  name: 'datasets',
  columns: [
    column('id', 'VARCHAR', true),
    column('author', 'VARCHAR'),
    column('downloads', 'BIGINT'),
    column('likes', 'BIGINT'),
    column('trending_score', 'DOUBLE'),
    category('gated', ['auto', 'false', 'manual']),
    column('is_private', 'BOOLEAN'),
    column('is_disabled', 'BOOLEAN'),
    column('license', 'VARCHAR'),
    column('size_category', 'VARCHAR'),
    column('tags', 'VARCHAR[]'),
    column('sha', 'VARCHAR'),
    column('created_at', 'TIMESTAMP'),
    column('last_modified', 'TIMESTAMP'),
  ],
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(): never {
  throw new HuggingFaceError('Hugging Face returned an invalid model or dataset record; nothing was loaded.');
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function nonNegativeCount(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid();
  return value;
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid();
  return value;
}

function optionalBoolean(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'boolean') invalid();
  return value;
}

function stringList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.flatMap((value) => {
    const entry = text(value);
    return entry === null ? [] : [entry];
  });
}

function tagValue(tags: string[], prefix: string): string | null {
  const match = tags.find((tag) => tag.startsWith(prefix) && tag.length > prefix.length);
  return match ? match.slice(prefix.length) : null;
}

function normalizeGated(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value === false) return 'false';
  if (value === true) return 'manual';
  if (value === 'auto' || value === 'manual') return value;
  invalid();
}

/** An ISO 8601 time as a UTC `YYYY-MM-DD HH:MM:SS.SSS` TIMESTAMP, keeping milliseconds. */
export function utc(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) invalid();
  return new Date(time).toISOString().replace('T', ' ').slice(0, 23);
}

function baseRow(raw: Record<string, unknown>): {
  row: HuggingFaceRow;
  tags: string[];
} {
  const id = text(raw.id) ?? text(raw.modelId);
  if (!id) invalid();
  const tags = stringList(raw.tags);
  const author = text(raw.author) ?? (id.includes('/') ? id.split('/', 1)[0] : null);
  return {
    tags,
    row: {
      id,
      author,
      downloads: nonNegativeCount(raw.downloads),
      likes: nonNegativeCount(raw.likes),
      trending_score: finiteNumber(raw.trendingScore),
      gated: normalizeGated(raw.gated),
      is_private: optionalBoolean(raw.private),
      is_disabled: optionalBoolean(raw.disabled),
      license: tagValue(tags, 'license:'),
      tags,
      sha: text(raw.sha),
      created_at: utc(raw.createdAt),
      last_modified: utc(raw.lastModified),
    },
  };
}

/** Convert a Hugging Face Hub `/api/models` item into a DuckDB row. */
export function convertModel(raw: unknown): HuggingFaceRow {
  if (!isObject(raw)) invalid();
  const { row } = baseRow(raw);
  return {
    ...row,
    pipeline_tag: text(raw.pipeline_tag),
    library_name: text(raw.library_name),
  };
}

/** Convert a Hugging Face Hub `/api/datasets` item into a DuckDB row. */
export function convertDataset(raw: unknown): HuggingFaceRow {
  if (!isObject(raw)) invalid();
  const { row, tags } = baseRow(raw);
  return {
    ...row,
    size_category: tagValue(tags, 'size_categories:'),
  };
}
