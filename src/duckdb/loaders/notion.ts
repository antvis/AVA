import { snapshotSource } from '../util/snapshot';

import { columnTypes, NOTION_DATE_RANGE_SQL_TYPE } from './notion/convert';
import { readNotionTable } from './notion/read';

import type { LoadedSource, NotionSourceOptions } from '../../types';

export async function loadNotion(options: NotionSourceOptions): Promise<LoadedSource> {
  const { fields, rows } = await readNotionTable(options);
  const columns = columnTypes(fields);
  const structure = Object.fromEntries(
    Object.entries(columns).map(([name, type]) => {
      if (type === 'VARCHAR[]') return [name, ['VARCHAR']];
      if (type === NOTION_DATE_RANGE_SQL_TYPE)
        return [name, { start: 'VARCHAR', end: 'VARCHAR', time_zone: 'VARCHAR' }];
      return [name, type];
    })
  );
  return snapshotSource([{ name: 'data', data: JSON.stringify(rows), structure: JSON.stringify([structure]) }]);
}
