import { githubOptionsSchema, githubTableSchema } from '../../contracts/source/github';
import { sqlIdentifier, sqlQualifiedName, sqlStringLiteral } from '../../util/sql';
import { getDuckDBSchema } from '../util/schema';

import { GitHubClient, GitHubError } from './github/client';
import { githubSince, parseRepository } from './github/config';
import { convertItem, convertRelease, convertRepository, convertStarWeek, githubTables, utc } from './github/convert';

import type { GitHubColumn, GitHubRow } from './github/convert';
import type { GitHubTableName } from '../../contracts/source/github';
import type { DuckDBConnection, GitHubSourceOptions, LoadedSource } from '../../types';

/** Categorical columns are ENUMs, so the schema lists the values that generated SQL can use. */
function columnType(column: GitHubColumn, rows: GitHubRow[]): string {
  if (!column.values) return column.type;
  const values = new Set(column.values);
  for (const row of rows) {
    const value = row[column.name];
    if (typeof value === 'string') values.add(value);
  }
  return `ENUM(${[...values].sort().map(sqlStringLiteral).join(', ')})`;
}

async function createTable(
  conn: DuckDBConnection,
  table: GitHubTableName,
  rows: GitHubRow[],
  namespace?: string
): Promise<void> {
  const name = sqlQualifiedName(table, namespace);
  const { primaryKey, columns } = githubTables[table];
  const definitions = columns.map(
    (column) => `${sqlIdentifier(column.name)} ${columnType(column, rows)}${column.notNull ? ' NOT NULL' : ''}`
  );
  await conn.run(`CREATE TABLE ${name} (${definitions.join(', ')}, PRIMARY KEY (${sqlIdentifier(primaryKey)}))`);
  // Bind the rows and their explicit structure as parameters: no temporary files or interpolated values.
  // Categorical values are read as text and cast to the column's ENUM on insert.
  const structure = Object.fromEntries(
    columns.map((column) => [
      column.name,
      column.values ? 'VARCHAR' : column.type === 'VARCHAR[]' ? ['VARCHAR'] : column.type,
    ])
  );
  await conn.run(`INSERT INTO ${name} SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)`, [
    JSON.stringify(rows),
    JSON.stringify([structure]),
  ]);
}

type ActivityRows = Record<'issues' | 'pull_requests', GitHubRow[]>;
type TableReader = (client: GitHubClient, repository: string, since?: string) => Promise<GitHubRow[]>;

async function readActivity(
  client: GitHubClient,
  repository: string,
  tables: GitHubTableName[],
  since: string | undefined,
  maxRecords: number
): Promise<ActivityRows> {
  const cutoff = utc(since);
  const path = `/repos/${repository}/issues`;
  const all: Record<string, string> = { state: 'all' };
  const queries = [all];
  if (since) {
    // Overlap the open and updated scans to catch changes made while reading.
    const startedAt = githubSince(new Date(Date.now() - 1000).toISOString());
    all.since = since < startedAt ? since : startedAt;
    queries.unshift({ state: 'open' });
  }

  const records = new Map<number, NonNullable<ReturnType<typeof convertItem>>>();
  for (const query of queries) {
    for await (const item of client.items(path, query)) {
      const record = convertItem(item, tables);
      if (!record) continue;
      const { number, state, updated_at } = record.row;
      if (cutoff && state === 'closed' && updated_at < cutoff) {
        records.delete(number);
        continue;
      }
      records.set(number, record);
      if (records.size > maxRecords) {
        const period = since ? ` that are open or updated since ${since}` : '';
        throw new GitHubError(
          `${repository} has more than ${maxRecords} issues and pull requests${period}. Set a later "since", or raise "maxRecords".`
        );
      }
    }
  }

  const rows: ActivityRows = { issues: [], pull_requests: [] };
  for (const { table, row } of records.values()) rows[table].push(row);
  return rows;
}

async function readStarHistory(client: GitHubClient, repository: string, since?: string): Promise<GitHubRow[]> {
  const sinceDate = since?.slice(0, 10);
  const today = new Date(Date.now()).toISOString().slice(0, 10);
  const rows = new Map<string, GitHubRow>();
  for await (const item of client.items(`/repos/${repository}/stargazers/history`, { per_page: '30' })) {
    const days = convertStarWeek(item);
    for (const day of days) {
      // The current week can include zero-count placeholders for future days.
      if (day.star_date > today && day.star_count === 0) continue;
      if (sinceDate && day.star_date < sinceDate) continue;
      rows.set(day.star_date, day);
    }
    // History is ordered from newest to oldest, including within a page.
    if (sinceDate && days[0].star_date <= sinceDate) break;
  }
  return [...rows.values()];
}

async function readReleases(client: GitHubClient, repository: string, since?: string): Promise<GitHubRow[]> {
  const cutoff = utc(since);
  const rows = new Map<number, GitHubRow>();
  for await (const item of client.items(`/repos/${repository}/releases`)) {
    const row = convertRelease(item);
    // Publication dates can be out of order across pages.
    if (row && (!cutoff || row.published_at >= cutoff)) rows.set(row.id, row);
  }
  return [...rows.values()];
}

const tableReaders: Record<Exclude<GitHubTableName, keyof ActivityRows>, TableReader> = {
  star_history: readStarHistory,
  releases: readReleases,
  repository: async (client: GitHubClient, repository: string) => [
    convertRepository(await client.read(`/repos/${repository}`)),
  ],
};

/** Read the selected tables for a GitHub repository. */
export async function loadGitHub(input: GitHubSourceOptions): Promise<LoadedSource> {
  const options = githubOptionsSchema.parse(input);
  const { owner, name } = parseRepository(options.repository);
  const repository = `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const tableNames = options.tables ?? githubTableSchema.options;
  const since = options.since === undefined ? undefined : githubSince(options.since);
  const client = new GitHubClient(options.token, options.timeoutMs ?? 60000);
  const data = new Map<GitHubTableName, GitHubRow[]>();
  let activity: ActivityRows | undefined;
  for (const table of tableNames) {
    if (table === 'issues' || table === 'pull_requests') {
      activity ??= await readActivity(client, repository, tableNames, since, options.maxRecords ?? 10000);
      data.set(table, activity[table]);
    } else {
      data.set(table, await tableReaders[table](client, repository, since));
    }
  }
  return {
    register: async (conn, namespace) => {
      for (const [table, rows] of data) await createTable(conn, table, rows, namespace);
      return tableNames;
    },
    getSchema: (conn, namespace) => getDuckDBSchema(conn, tableNames, namespace),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
