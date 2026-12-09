/**
 * StarRocks loader: ATTACH a StarRocks (MySQL-protocol) database through DuckDB's mysql extension and
 * register one view per table in the database. Supports an optional SSH tunnel.
 * https://duckdb.org/docs/lts/core_extensions/mysql
 */

import { sqlIdentifier, sqlQualifiedName, sqlStringLiteral } from '../../util/sql';
import { createMySQLAttachment } from '../util/mysql-protocol';

import type { LoadedSource, StarRocksSourceOptions } from '../../types';

export async function loadStarRocks(options: StarRocksSourceOptions, alias = 'starrocks_source'): Promise<LoadedSource> {
  const { attach, getSchema, cleanup } = await createMySQLAttachment({ ...options, port: options.port ?? 3306 }, alias, {
    readOnly: false,
    disableTransactions: true,
  });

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
    getSchema,
    allowedPaths: [],
    cleanup,
  };
}
