/**
 * MySQL loader: ATTACH a MySQL database through DuckDB's mysql extension and
 * register one view per table in the database. Supports an optional SSH tunnel.
 * https://duckdb.org/docs/lts/core_extensions/mysql
 */

import { escapeSql, sqlIdentifier, sqlStringLiteral, sqlQualifiedName, sqlUnionAll } from '../../util/sql';
import { rowObjects2Schema } from '../../util/schema';
import { createSshTunnel } from '../util/ssh';

import type { DuckDBConnection, LoadedSource, MySQLSourceOptions, Schema } from '../../types';

const ATTACH_ALIAS = 'mysql_source';

const SEEKDB_TABLES_SQL = `
SELECT t.TABLE_NAME AS table_name, c.COLUMN_NAME AS enum_column
FROM information_schema.TABLES t
LEFT JOIN information_schema.COLUMNS c
  ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME AND c.DATA_TYPE = 'enum'
WHERE t.TABLE_SCHEMA = DATABASE()
ORDER BY t.TABLE_NAME, c.ORDINAL_POSITION`.trim();

function tablesSQL(database: string): string {
  return `
SELECT
  'table' AS kind,
  TABLE_NAME AS table_name,
  '{}' AS metadata
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = ${sqlStringLiteral(database)}`.trim();
}

/** Preserve native types and column order. */
function columnsSQL(database: string): string {
  return `
SELECT
  'column' AS kind,
  TABLE_NAME AS table_name,
  JSON_OBJECT(
    'name', COLUMN_NAME,
    'type', COLUMN_TYPE,
    'notNull', IS_NULLABLE = 'NO',
    'position', ORDINAL_POSITION
  ) AS metadata
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = ${sqlStringLiteral(database)}`.trim();
}

/** Preserve index column order and primary/unique flags. */
function indexesSQL(database: string): string {
  return `
SELECT
  'index-column' AS kind,
  TABLE_NAME AS table_name,
  JSON_OBJECT(
    'name', INDEX_NAME,
    'column', COLUMN_NAME,
    'unique', NON_UNIQUE = 0,
    'primary', INDEX_NAME = 'PRIMARY',
    'position', SEQ_IN_INDEX
  ) AS metadata
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = ${sqlStringLiteral(database)}`.trim();
}

/** Preserve composite FK pairs within the source database. */
function foreignKeysSQL(database: string): string {
  return `
SELECT
  'foreign-key-column' AS kind,
  TABLE_NAME AS table_name,
  JSON_OBJECT(
    'name', CONSTRAINT_NAME,
    'column', COLUMN_NAME,
    'referencedTable', REFERENCED_TABLE_NAME,
    'referencedColumn', REFERENCED_COLUMN_NAME,
    'position', ORDINAL_POSITION
  ) AS metadata
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = ${sqlStringLiteral(database)}
  AND REFERENCED_TABLE_SCHEMA = ${sqlStringLiteral(database)}
  AND REFERENCED_TABLE_NAME IS NOT NULL`.trim();
}

/** Build the space-separated `key=value` connection string DuckDB's mysql extension expects */
function buildConnectionString(options: MySQLSourceOptions): string {
  const parts: Array<[string, string]> = [
    ['host', options.host],
    ['port', String(options.port ?? 3306)],
    ['database', options.database],
  ];
  if (options.user) parts.push(['user', options.user]);
  if (options.password) parts.push(['password', options.password]);
  return parts.map(([key, value]) => `${key}=${value}`).join(' ');
}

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

export async function loadMySQL(
  options: MySQLSourceOptions,
  alias = ATTACH_ALIAS,
  dialect: 'mysql' | 'seekdb' = 'mysql'
): Promise<LoadedSource> {
  // Open the SSH tunnel first; ATTACH then targets the local forwarded port
  const tunnel = options.ssh ? await createSshTunnel(options.ssh, options.host, options.port ?? 3306) : undefined;
  const attachOptions = tunnel ? { ...options, host: '127.0.0.1', port: tunnel.localPort, ssh: undefined } : options;

  return {
    register: async (conn, namespace) => {
      try {
        await conn.run('INSTALL mysql');
        await conn.run('LOAD mysql');
        // READ_ONLY keeps the analysis read-only against the source database
        await conn.run(
          `ATTACH '${escapeSql(buildConnectionString(attachOptions))}' AS ${sqlIdentifier(
            alias
          )} (TYPE mysql, READ_ONLY)`
        );

        const discoverySQL =
          dialect === 'seekdb'
            ? `SELECT * FROM mysql_query(${sqlStringLiteral(alias)}, ${sqlStringLiteral(SEEKDB_TABLES_SQL)})`
            : `SELECT table_name FROM information_schema.tables
               WHERE table_catalog = ${sqlStringLiteral(alias)}
                 AND table_schema = ${sqlStringLiteral(options.database)}
               ORDER BY table_name`;
        const reader = await conn.runAndReadAll(discoverySQL);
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
        await tunnel?.close();
        throw error;
      }
    },
    getSchema: async (conn, namespace) => {
      const catalogSQL = sqlUnionAll([
        tablesSQL(options.database),
        columnsSQL(options.database),
        indexesSQL(options.database),
        foreignKeysSQL(options.database),
      ]);
      // Some MySQL versions expose the mixed string and JSON UNION result as a BLOB.
      const sql = `SELECT kind, table_name, CAST(metadata AS CHAR CHARACTER SET utf8mb4) AS metadata
        FROM (${catalogSQL}) AS catalog_rows`;

      const reader = await conn.runAndReadAll(
        `SELECT * FROM mysql_query(${sqlStringLiteral(alias)}, ${sqlStringLiteral(sql)})`
      );
      return rowObjects2Schema(reader.getRowObjectsJson(), namespace);
    },
    getProfileColumnTypes: dialect === 'seekdb' ? getProfileColumnTypes : undefined,
    // Pure remote source — no local file access needed after ATTACH
    allowedPaths: [],
    cleanup: async () => {
      await tunnel?.close();
    },
  };
}
