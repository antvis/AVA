import { githubOptionsSchema, githubTableSchema } from '../../contracts/source/github';
import { sqlIdentifier, sqlQualifiedName, sqlStringLiteral } from '../../util/sql';
import { getDuckDBSchema } from '../util/schema';

import { GitHubClient, GitHubError } from './github/client';
import { githubSince, parseRepository } from './github/config';
import { convertItem, convertRelease, convertRepository, convertStarWeek, githubTables, utc } from './github/convert';

import type { GitHubColumn, GitHubRow, ReleaseRow, StarHistoryRow } from './github/convert';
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

async function readIssueItems(
  client: GitHubClient,
  repository: string,
  tables: GitHubTableName[],
  since: string | undefined,
  maxRecords: number
) {
  const cutoff = utc(since);
  const path = `/repos/${repository}/issues`;
  const tooMany = `${repository} has more than ${maxRecords} issues and pull requests${
    since ? ` that are open or updated since ${since}` : ''
  }`;

  // Convert immediately so only the selected fields survive pagination. A repeated item
  // keeps its later state, including an item that closed between the two scans.
  const records = new Map<number, NonNullable<ReturnType<typeof convertItem>>>();
  const append = (item: unknown) => {
    const record = convertItem(item, tables);
    if (!record) return;
    if (cutoff && record.row.state === 'closed' && record.row.updated_at < cutoff) {
      records.delete(record.row.number);
      return;
    }
    records.set(record.row.number, record);
    if (records.size > maxRecords) {
      throw new GitHubError(`${tooMany}. Set a later "since", or raise "maxRecords".`);
    }
  };

  if (since) {
    // Start one second earlier so GitHub's strict cutoff also covers the first request's second.
    const startedAt = githubSince(new Date(Date.now() - 1000).toISOString());
    await client.forEachItem(path, { state: 'open' }, append);
    // Fetch both states to catch an item reopened after the first scan.
    await client.forEachItem(path, { state: 'all', since: since < startedAt ? since : startedAt }, append);
  } else {
    await client.forEachItem(path, { state: 'all' }, append);
  }

  return records.values();
}

async function readStarHistory(client: GitHubClient, repository: string, since?: string): Promise<StarHistoryRow[]> {
  const sinceDate = since?.slice(0, 10);
  const today = new Date(Date.now()).toISOString().slice(0, 10);
  const rows = new Map<string, StarHistoryRow>();
  await client.forEachItem(`/repos/${repository}/stargazers/history`, { per_page: '30' }, (item) => {
    const days = convertStarWeek(item);
    for (const day of days) {
      // The current week can include zero-count placeholders for future days.
      if (day.star_date > today && day.star_count === 0) continue;
      if (sinceDate && day.star_date < sinceDate) continue;
      rows.set(day.star_date, day);
    }
    // History is ordered from newest to oldest, including within a page.
    return !sinceDate || days[0].star_date > sinceDate;
  });
  return [...rows.values()];
}

async function readReleases(client: GitHubClient, repository: string, since?: string): Promise<ReleaseRow[]> {
  const cutoff = utc(since);
  const rows = new Map<number, ReleaseRow>();
  await client.forEachItem(`/repos/${repository}/releases`, {}, (item) => {
    const row = convertRelease(item);
    // GitHub does not guarantee publication-time ordering across pages.
    if (row && (!cutoff || row.published_at >= cutoff)) rows.set(row.id, row);
  });
  return [...rows.values()];
}

/** Read the selected tables for a GitHub repository. */
export async function loadGitHub(input: GitHubSourceOptions): Promise<LoadedSource> {
  const options = githubOptionsSchema.parse(input);
  const { owner, name } = parseRepository(options.repository);
  const repository = `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const tableNames = options.tables ?? githubTableSchema.options;
  const since = options.since === undefined ? undefined : githubSince(options.since);
  const client = new GitHubClient(options.token, options.timeoutMs ?? 60000);
  const rows: Record<GitHubTableName, GitHubRow[]> = {
    issues: [],
    pull_requests: [],
    star_history: [],
    releases: [],
    repository: [],
  };

  if (tableNames.includes('issues') || tableNames.includes('pull_requests')) {
    const items = await readIssueItems(client, repository, tableNames, since, options.maxRecords ?? 10000);
    for (const { table, row } of items) rows[table].push(row);
  }
  if (tableNames.includes('star_history')) {
    rows.star_history = await readStarHistory(client, repository, since);
  }
  if (tableNames.includes('releases')) {
    rows.releases = await readReleases(client, repository, since);
  }
  if (tableNames.includes('repository')) {
    rows.repository = [convertRepository(await client.readResource(`/repos/${repository}`))];
  }
  return {
    register: async (conn, namespace) => {
      for (const table of tableNames) await createTable(conn, table, rows[table], namespace);
      return tableNames;
    },
    getSchema: (conn, namespace) => getDuckDBSchema(conn, tableNames, namespace),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
