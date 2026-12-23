import { huggingfaceOptionsSchema } from '../../contracts/source/huggingface';
import { sqlIdentifier, sqlStringLiteral } from '../../util/sql';
import { getDuckDBSchema } from '../util/schema';

import { HuggingFaceClient, HuggingFaceError } from './huggingface/client';
import { parseHuggingFaceAuthor } from './huggingface/config';
import { convertDataset, convertModel, datasetsTable, modelsTable } from './huggingface/convert';

import type { HuggingFaceColumn, HuggingFaceRow, HuggingFaceTable } from './huggingface/convert';
import type { DuckDBConnection, HuggingFaceSourceOptions, LoadedSource } from '../../types';

/** Categorical columns are ENUMs, so the schema lists the values that generated SQL can use. */
function columnType(column: HuggingFaceColumn, rows: HuggingFaceRow[]): string {
  if (!column.values) return column.type;
  const values = new Set(column.values);
  for (const row of rows) {
    const value = row[column.name];
    if (typeof value === 'string') values.add(value);
  }
  return `ENUM(${[...values].sort().map(sqlStringLiteral).join(', ')})`;
}

async function createTable(conn: DuckDBConnection, table: HuggingFaceTable, rows: HuggingFaceRow[]): Promise<void> {
  const name = sqlIdentifier(table.name);
  const columns = table.columns.map(
    (column) => `${sqlIdentifier(column.name)} ${columnType(column, rows)}${column.notNull ? ' NOT NULL' : ''}`
  );
  await conn.run(`CREATE TABLE ${name} (${columns.join(', ')}, PRIMARY KEY (id))`);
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
  client: HuggingFaceClient,
  resourcePath: '/models' | '/datasets',
  author: string,
  convert: (raw: unknown) => HuggingFaceRow,
  countOther: () => number,
  maxRecords: number,
  tooMany: string
): Promise<HuggingFaceRow[]> {
  const records = new Map<string, HuggingFaceRow>();
  await client.forEachItem(resourcePath, author, (item) => {
    const row = convert(item);
    records.set(row.id, row);
    if (records.size + countOther() > maxRecords) {
      throw new HuggingFaceError(`${tooMany}. Raise "maxRecords" to load more records.`);
    }
  });
  return [...records.values()];
}

/** Read one Hugging Face author/organization's models and datasets into `models` and `datasets`. */
export async function loadHuggingFace(input: HuggingFaceSourceOptions): Promise<LoadedSource> {
  const options = huggingfaceOptionsSchema.parse(input);
  const { author, apiBase } = parseHuggingFaceAuthor(options.author, options.baseUrl);
  const maxRecords = options.maxRecords ?? 5000;
  const client = new HuggingFaceClient(apiBase, options.token, options.timeoutMs ?? 60000);
  const tooMany = `${author} has more than ${maxRecords} models and datasets`;

  const models = await fetchResource(client, '/models', author, convertModel, () => 0, maxRecords, tooMany);
  const datasets = await fetchResource(
    client,
    '/datasets',
    author,
    convertDataset,
    () => models.length,
    maxRecords,
    tooMany
  );

  return {
    register: async (conn) => {
      await createTable(conn, modelsTable, models);
      await createTable(conn, datasetsTable, datasets);
      return [modelsTable.name, datasetsTable.name];
    },
    getSchema: (conn) => getDuckDBSchema(conn, [modelsTable.name, datasetsTable.name]),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
