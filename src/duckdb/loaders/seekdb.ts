import { sqlIdentifier, sqlQualifiedName } from '../../util/sql';
import { createMySQLAttachment } from '../util/mysql-protocol';

import type { DuckDBConnection, LoadedSource, Schema, SeekDBSourceOptions } from '../../types';

const TABLES_SQL = `
SELECT t.TABLE_NAME AS table_name, c.COLUMN_NAME AS enum_column
FROM information_schema.TABLES t
LEFT JOIN information_schema.COLUMNS c
  ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME AND c.DATA_TYPE = 'enum'
WHERE t.TABLE_SCHEMA = DATABASE()
ORDER BY t.TABLE_NAME, c.ORDINAL_POSITION`.trim();

/** Classify scalar fields using the DuckDB view types while keeping serialized document and vector types. */
async function getProfileColumnTypes(
  conn: DuckDBConnection,
  table: Schema['models'][number]
): Promise<ReadonlyMap<string, string>> {
  const { table: name, schema } = table.tableReference;
  const reader = await conn.runAndReadAll(`DESCRIBE ${sqlQualifiedName(name, schema)}`);
  const types = new Map(reader.getRowObjectsJson().map((row) => [String(row.column_name), String(row.column_type)]));
  for (const column of table.columns) {
    if (/^(JSON|VECTOR)\b/i.test(column.type)) types.delete(column.name);
  }
  return types;
}

export async function loadSeekDB(options: SeekDBSourceOptions, alias = 'seekdb_source'): Promise<LoadedSource> {
  const { attach, query, getSchema, cleanup } = await createMySQLAttachment(
    { ...options, port: options.port ?? 2881 },
    alias
  );

  return {
    register: async (conn, namespace) => {
      try {
        await attach(conn);
        const reader = await query(conn, TABLES_SQL);
        const tables = new Map<string, string[]>();
        for (const { table_name: table, enum_column: column } of reader.getRowObjectsJson()) {
          if (typeof table !== 'string') continue;
          const enums = tables.get(table) ?? [];
          if (typeof column === 'string') enums.push(sqlIdentifier(column));
          tables.set(table, enums);
        }

        for (const [table, enums] of tables) {
          // shortcut: Project ENUM labels locally until seekdb handles string predicates on native ENUM columns.
          const columns = enums.length
            ? `* REPLACE (${enums.map((name) => `format('{}', ${name}) AS ${name}`).join(', ')})`
            : '*';
          const remoteTable = [alias, options.database, table].map(sqlIdentifier).join('.');
          await conn.run(
            `CREATE OR REPLACE VIEW ${sqlQualifiedName(table, namespace)} AS SELECT ${columns} FROM ${remoteTable}`
          );
        }
        return [...tables.keys()];
      } catch (error) {
        await cleanup();
        throw error;
      }
    },
    getSchema,
    getProfileColumnTypes,
    allowedPaths: [],
    cleanup,
  };
}
