import { gitlabOptionsSchema } from '../../contracts/source/gitlab';
import { sqlIdentifier, sqlStringLiteral } from '../../util/sql';
import { getDuckDBSchema } from '../util/schema';

import { GitLabClient, GitLabError } from './gitlab/client';
import { gitlabSince, parseGitLabProject } from './gitlab/config';
import { convertIssue, convertMergeRequest, issuesTable, mergeRequestsTable, utc } from './gitlab/convert';

import type { GitLabColumn, GitLabRow, GitLabTable } from './gitlab/convert';
import type { DuckDBConnection, GitLabSourceOptions, LoadedSource } from '../../types';

/** Categorical columns are ENUMs, so the schema lists the values that generated SQL can use. */
function columnType(column: GitLabColumn, rows: GitLabRow[]): string {
  if (!column.values) return column.type;
  const values = new Set(column.values);
  for (const row of rows) {
    const value = row[column.name];
    if (typeof value === 'string') values.add(value);
  }
  return `ENUM(${[...values].sort().map(sqlStringLiteral).join(', ')})`;
}

async function createTable(conn: DuckDBConnection, table: GitLabTable, rows: GitLabRow[]): Promise<void> {
  const name = sqlIdentifier(table.name);
  const columns = table.columns.map(
    (column) => `${sqlIdentifier(column.name)} ${columnType(column, rows)}${column.notNull ? ' NOT NULL' : ''}`
  );
  await conn.run(`CREATE TABLE ${name} (${columns.join(', ')}, PRIMARY KEY (iid))`);
  // Bind rows and their explicit structure as parameters: no temporary files or interpolated values.
  const structure = Object.fromEntries(
    table.columns.map((column) => [
      column.name,
      column.values ? 'VARCHAR' : column.type === 'VARCHAR[]' ? ['VARCHAR'] : column.type,
    ])
  );
  await conn.run(`INSERT INTO ${name} SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)`, [
    JSON.stringify(rows),
    JSON.stringify([structure]),
  ]);
}

async function fetchResource(
  client: GitLabClient,
  path: string,
  convert: (raw: unknown) => GitLabRow,
  since: string | undefined,
  cutoff: string | null,
  countOther: () => number,
  maxRecords: number,
  tooMany: string
): Promise<GitLabRow[]> {
  const records = new Map<number, GitLabRow>();
  const append = (item: unknown) => {
    const row = convert(item);
    if (cutoff && row.state !== 'opened' && row.updated_at < cutoff) {
      records.delete(row.iid);
      return;
    }
    records.set(row.iid, row);
    if (records.size + countOther() > maxRecords) {
      throw new GitLabError(`${tooMany}. Set a later "since", or raise "maxRecords".`);
    }
  };

  if (since) {
    // GitLab's updated_after filter compares whole seconds and its pagination Link
    // echoes whole seconds too, so start at the whole second at or before
    // `since - 1s`. The cutoff below still filters every returned row with
    // millisecond precision, so the relaxed request never widens the snapshot.
    const requestSince = new Date(Math.floor((Date.parse(since) - 1000) / 1000) * 1000).toISOString();
    await client.forEachItem(path, { scope: 'all', state: 'opened' }, append);
    await client.forEachItem(path, { scope: 'all', state: 'all', updated_after: requestSince }, append);
  } else {
    await client.forEachItem(path, { scope: 'all', state: 'all' }, append);
  }

  return [...records.values()];
}

/** Read one GitLab project's issues and merge requests into the tables `issues` and `merge_requests`. */
export async function loadGitLab(input: GitLabSourceOptions): Promise<LoadedSource> {
  const options = gitlabOptionsSchema.parse(input);
  const { projectPath, encodedProject, apiBase } = parseGitLabProject(options.project, options.baseUrl);
  const since = options.since === undefined ? undefined : gitlabSince(options.since);
  const cutoff = utc(since);
  const maxRecords = options.maxRecords ?? 10000;
  const client = new GitLabClient(apiBase, options.token, options.timeoutMs ?? 60000);
  const tooMany = `${projectPath} has more than ${maxRecords} issues and merge requests${
    since ? ` that are open or updated since ${since}` : ''
  }`;

  let issueCount = 0;
  const issues = await fetchResource(
    client,
    `/projects/${encodedProject}/issues`,
    convertIssue,
    since,
    cutoff,
    () => 0,
    maxRecords,
    tooMany
  );
  issueCount = issues.length;

  const mergeRequests = await fetchResource(
    client,
    `/projects/${encodedProject}/merge_requests`,
    convertMergeRequest,
    since,
    cutoff,
    () => issueCount,
    maxRecords,
    tooMany
  );

  return {
    register: async (conn) => {
      await createTable(conn, issuesTable, issues);
      await createTable(conn, mergeRequestsTable, mergeRequests);
      return [issuesTable.name, mergeRequestsTable.name];
    },
    getSchema: (conn) => getDuckDBSchema(conn, [issuesTable.name, mergeRequestsTable.name]),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
