/**
 * StarRocks loader: ATTACH a StarRocks (MySQL-protocol) database through DuckDB's mysql extension and
 * register one view per table in the database. Supports an optional SSH tunnel.
 * https://duckdb.org/docs/lts/core_extensions/mysql
 */

import { rowObjects2Schema } from '../../util/schema';
import { sqlIdentifier, sqlQualifiedName, sqlStringLiteral } from '../../util/sql';
import { createMySQLAttachment } from '../util/mysql-protocol';

import type { LoadedSource, StarRocksSourceOptions } from '../../types';

export async function loadStarRocks(
  options: StarRocksSourceOptions,
  alias = 'starrocks_source'
): Promise<LoadedSource> {
  const { attach, query, cleanup } = await createMySQLAttachment(
    { ...options, port: options.port ?? 9030 },
    alias,
    'starrocks'
  );

  return {
    register: async (conn, namespace) => {
      try {
        await attach(conn);
        const reader = await conn.runAndReadAll(
          `SELECT table_name FROM information_schema.tables
           WHERE table_catalog = ${sqlStringLiteral(alias)}
             AND table_schema = ${sqlStringLiteral(options.database)}
           ORDER BY table_name`
        );
        const tableNames = reader.getRowObjectsJson().map((row) => String(row.table_name));
        for (const table of tableNames) {
          const remoteTable = [alias, options.database, table].map(sqlIdentifier).join('.');
          await conn.run(
            `CREATE OR REPLACE VIEW ${sqlQualifiedName(table, namespace)} AS SELECT * FROM ${remoteTable}`
          );
        }
        return tableNames;
      } catch (error) {
        await cleanup();
        throw error;
      }
    },
    getSchema: async (conn, namespace) => {
      // StarRocks exposes key types in COLUMNS and rejects MySQL's CHAR CHARACTER SET cast.
      // Use base names for integer and text profiling, but preserve decimal precision and scale.
      const reader = await query(
        conn,
        `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name,
          CASE WHEN DATA_TYPE IN ('tinyint', 'smallint', 'int', 'bigint', 'char', 'varchar')
            THEN DATA_TYPE ELSE COLUMN_TYPE END AS column_type,
          IS_NULLABLE AS nullable, ORDINAL_POSITION AS ordinal, COLUMN_KEY AS key_type
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
        ORDER BY TABLE_NAME, ORDINAL_POSITION`
      );
      const rows = reader.getRowObjectsJson().flatMap((row) => {
        const column = {
          kind: 'column',
          table_name: row.table_name,
          metadata: {
            name: row.column_name,
            type: row.column_type,
            notNull: row.nullable === 'NO',
            position: row.ordinal,
          },
        };
        // DUP and AGG keys do not guarantee uniqueness.
        if (row.key_type !== 'PRI') return [column];
        return [
          column,
          {
            kind: 'index-column',
            table_name: row.table_name,
            metadata: { name: 'PRIMARY', column: row.column_name, primary: true, unique: true, position: row.ordinal },
          },
        ];
      });
      return rowObjects2Schema(rows, namespace);
    },
    allowedPaths: [],
    cleanup,
  };
}
