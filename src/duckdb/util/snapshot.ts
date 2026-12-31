import { sqlIdentifier, sqlQualifiedName, sqlStringLiteral } from '../../util/sql';

import { getDuckDBSchema } from './schema';

import type { LoadedSource } from '../../types';

export interface SnapshotColumn {
  name: string;
  /** DuckDB type. */
  type: string;
  notNull?: boolean;
  /** Documented values of a categorical column; it becomes an ENUM of these and any other value read. */
  values?: readonly string[];
}

export interface SnapshotTable {
  name: string;
  columns: SnapshotColumn[];
  primaryKey: string;
}

export const column = (name: string, type: string, notNull = false): SnapshotColumn => ({ name, type, notNull });
export const category = (name: string, values: readonly string[], notNull = false): SnapshotColumn => ({
  name,
  type: 'VARCHAR',
  notNull,
  values,
});

/** Categorical columns are ENUMs, so the schema lists the values that generated SQL can use. */
function columnType(column: SnapshotColumn, rows: Record<string, unknown>[]): string {
  if (!column.values) return column.type;
  const values = new Set(column.values);
  for (const row of rows) {
    const value = row[column.name];
    if (typeof value === 'string') values.add(value);
  }
  return `ENUM(${[...values].sort().map(sqlStringLiteral).join(', ')})`;
}

interface TableData {
  name: string;
  data: string;
  structure: string;
  definition?: string;
  orderBy?: string[];
}

/** Keep the declared types and constraints even for an empty result. */
export function typedTable(table: SnapshotTable, rows: Record<string, unknown>[]): TableData {
  const columns = table.columns.map(
    (column) => `${sqlIdentifier(column.name)} ${columnType(column, rows)}${column.notNull ? ' NOT NULL' : ''}`
  );

  const structure = Object.fromEntries(
    table.columns.map(({ name, type, values }) => [
      name,
      values ? 'VARCHAR' : type === 'VARCHAR[]' ? ['VARCHAR'] : type,
    ])
  );
  return {
    name: table.name,
    definition: `(${columns.join(', ')}, PRIMARY KEY (${sqlIdentifier(table.primaryKey)}))`,
    data: JSON.stringify(rows),
    structure: JSON.stringify([structure]),
  };
}

/** Register read-only snapshots from bound JSON without granting file access. */
export function snapshotSource(tables: TableData[]): LoadedSource {
  const names = tables.map((table) => table.name);
  return {
    async register(conn, namespace) {
      for (const table of tables) {
        const name = sqlQualifiedName(table.name, namespace);
        if (table.definition) await conn.run(`CREATE TABLE ${name} ${table.definition}`);
        const target = table.definition ? `INSERT INTO ${name}` : `CREATE TABLE ${name} AS`;
        const order = table.orderBy
          ? ` ORDER BY ${table.orderBy.map((key) => 'item.' + sqlIdentifier(key)).join(', ')}`
          : '';
        await conn.run(`${target} SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)${order}`, [
          table.data,
          table.structure,
        ]);
      }
      return names;
    },
    getSchema: (conn, namespace) => getDuckDBSchema(conn, names, namespace),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
