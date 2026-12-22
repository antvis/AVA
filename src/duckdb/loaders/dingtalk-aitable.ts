import { getDuckDBSchema } from '../util/schema';

import { readDingTalk } from './dingtalk-aitable/read';

import type { DingTalkSourceOptions, LoadedSource } from '../../types';

export async function loadDingTalk(input: DingTalkSourceOptions): Promise<LoadedSource> {
  const { data, structure } = await readDingTalk(input);
  return {
    register: async (conn) => {
      // Bind both JSON values so even an empty sheet retains its declared types.
      await conn.run(
        'CREATE TABLE data AS SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)',
        [data, structure]
      );
      return ['data'];
    },
    getSchema: (conn) => getDuckDBSchema(conn, ['data']),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
