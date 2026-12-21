import { langfuseOptionsSchema } from '../../contracts/source/langfuse';
import { sqlQualifiedName } from '../../util/sql';
import { getDuckDBSchema } from '../util/schema';

import { readGenerations } from './langfuse/read';

import type { LangfuseSourceOptions, LoadedSource } from '../../types';

const columns = {
  start_time: 'TIMESTAMP',
  end_time: 'TIMESTAMP',
  model: 'VARCHAR',
  total_tokens: 'BIGINT',
  level: 'VARCHAR',
};

/** One row per model call. Bind a fixed structure so empty projects and all-NULL fields keep their types. */
export async function loadLangfuse(input: LangfuseSourceOptions): Promise<LoadedSource> {
  const rows = await readGenerations(langfuseOptionsSchema.parse(input));
  return {
    register: async (conn, namespace) => {
      const name = sqlQualifiedName('generations', namespace);
      await conn.run(
        `CREATE TABLE ${name} AS SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)`,
        [JSON.stringify(rows), JSON.stringify([columns])]
      );
      return ['generations'];
    },
    getSchema: (conn, namespace) => getDuckDBSchema(conn, ['generations'], namespace),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
