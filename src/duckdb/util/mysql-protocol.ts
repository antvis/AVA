import { escapeSql, sqlIdentifier, sqlStringLiteral, sqlUnionAll } from '../../util/sql';
import { rowObjects2Schema } from '../../util/schema';

import { createSshTunnel } from './ssh';

import type { z } from 'zod';
import type { database } from '../../contracts/source/shared';
import type { DuckDBConnection } from '../../types';

type ConnectionOptions = z.input<typeof database> & { port: number };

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

/** Build the space-separated connection string DuckDB's mysql extension expects. */
function buildConnectionString(options: ConnectionOptions): string {
  const parts: Array<[string, string]> = [
    ['host', options.host],
    ['port', String(options.port)],
    ['database', options.database],
  ];
  if (options.user) parts.push(['user', options.user]);
  if (options.password) parts.push(['password', options.password]);
  return parts.map(([key, value]) => `${key}=${value}`).join(' ');
}

/**
 * Open optional SSH forwarding and prepare a MySQL protocol attachment.
 *
 * By default read-only + transactions allowed. StarRocks/Doris reject the
 * READ ONLY transaction modifier, so callers can opt out via overrides.
 */
export async function createMySQLAttachment(
  options: ConnectionOptions,
  alias: string,
  overrides: { readOnly?: boolean; disableTransactions?: boolean } = {}
) {
  const readOnly = overrides.readOnly ?? true;
  const disableTransactions = overrides.disableTransactions ?? false;
  const tunnel = options.ssh ? await createSshTunnel(options.ssh, options.host, options.port) : undefined;
  const attachOptions = tunnel ? { ...options, host: '127.0.0.1', port: tunnel.localPort } : options;
  const query = (conn: DuckDBConnection, sql: string) =>
    conn.runAndReadAll(`SELECT * FROM mysql_query(${sqlStringLiteral(alias)}, ${sqlStringLiteral(sql)})`);

  return {
    attach: async (conn: DuckDBConnection) => {
      await conn.run('INSTALL mysql');
      await conn.run('LOAD mysql');
      // StarRocks/Doris reject START TRANSACTION READ ONLY. Disabling the
      // extension transactions keeps DuckDB from sending them; must run
      // before the engine locks the configuration.
      if (disableTransactions) {
        await conn.run('SET mysql_enable_transactions = false');
      }
      const attachClause = readOnly ? '(TYPE mysql, READ_ONLY)' : '(TYPE mysql)';
      await conn.run(
        `ATTACH '${escapeSql(buildConnectionString(attachOptions))}' AS ${sqlIdentifier(alias)} ${attachClause}`
      );
    },
    query,
    getSchema: async (conn: DuckDBConnection, namespace?: string) => {
      const catalog = options.database;
      const catalogSQL = sqlUnionAll([
        tablesSQL(catalog),
        columnsSQL(catalog),
        indexesSQL(catalog),
        foreignKeysSQL(catalog),
      ]);
      // The mixed string and JSON UNION result can be returned as a BLOB.
      const reader = await query(
        conn,
        `SELECT kind, table_name, CAST(metadata AS CHAR CHARACTER SET utf8mb4) AS metadata
        FROM (${catalogSQL}) AS catalog_rows`
      );
      return rowObjects2Schema(reader.getRowObjectsJson(), namespace);
    },
    cleanup: async () => {
      await tunnel?.close();
    },
  };
}
