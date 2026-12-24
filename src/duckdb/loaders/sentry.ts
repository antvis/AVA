import { sentryOptionsSchema } from '../../contracts/source/sentry';
import { getDuckDBSchema } from '../util/schema';

import { readIssues } from './sentry/read';

import type { LoadedSource, SentrySourceOptions } from '../../types';

// A fixed projection keeps empty snapshots queryable. Never import titles, stacks or user identities.
const columns = {
  issue_id: 'VARCHAR',
  short_id: 'VARCHAR',
  project_id: 'VARCHAR',
  status: 'VARCHAR',
  level: 'VARCHAR',
  event_count: 'BIGINT',
  user_count: 'BIGINT',
  first_seen: 'TIMESTAMP',
  last_seen: 'TIMESTAMP',
};

export async function loadSentry(input: SentrySourceOptions): Promise<LoadedSource> {
  const rows = await readIssues(sentryOptionsSchema.parse(input));
  return {
    register: async (conn) => {
      await conn.run(
        'CREATE TABLE issues AS SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)',
        [JSON.stringify(rows), JSON.stringify([columns])]
      );
      return ['issues'];
    },
    getSchema: (conn) => getDuckDBSchema(conn, ['issues']),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
