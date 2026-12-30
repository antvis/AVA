import {
  STATUSPAGE_RESOURCES,
  statuspageOptionsSchema,
} from '../../contracts/source/statuspage';
import { sqlIdentifier, sqlStringLiteral } from '../../util/sql';
import { getDuckDBSchema } from '../util/schema';

import {
  DEFAULT_STATUSPAGE_MAX_BYTES,
  DEFAULT_STATUSPAGE_TIMEOUT_MS,
  StatuspageClient,
  StatuspageError,
} from './statuspage/client';
import { parseStatuspageTablePrefix, parseStatuspageTarget } from './statuspage/config';
import {
  componentsTable,
  convertComponent,
  convertIncident,
  convertScheduledMaintenance,
  extractEnvelopeItems,
  incidentsTable,
  scheduledMaintenancesTable,
} from './statuspage/convert';

import type { StatuspageResource } from '../../contracts/source/statuspage';
import type { StatuspageEndpointPath } from './statuspage/client';
import type { StatuspageColumn, StatuspageRow, StatuspageTable } from './statuspage/convert';
import type { DuckDBConnection, LoadedSource, StatuspageSourceOptions } from '../../types';

const DEFAULT_MAX_INCIDENTS = 50;
const DEFAULT_MAX_MAINTENANCES = 50;
const MAX_COMPONENTS = 10_000;

const RESOURCE_SPECS: Record<
  StatuspageResource,
  {
    endpoint: StatuspageEndpointPath;
    table: StatuspageTable;
    convert: (raw: unknown, pageId: string) => StatuspageRow;
  }
> = {
  incidents: {
    endpoint: '/incidents.json',
    table: incidentsTable,
    convert: convertIncident,
  },
  components: {
    endpoint: '/components.json',
    table: componentsTable,
    convert: convertComponent,
  },
  scheduled_maintenances: {
    endpoint: '/scheduled-maintenances.json',
    table: scheduledMaintenancesTable,
    convert: convertScheduledMaintenance,
  },
};

function columnType(column: StatuspageColumn): string {
  if (!column.values) return column.type;
  return `ENUM(${[...column.values].sort().map(sqlStringLiteral).join(', ')})`;
}

async function createTable(
  conn: DuckDBConnection,
  tableName: string,
  table: StatuspageTable,
  rows: StatuspageRow[]
): Promise<void> {
  const name = sqlIdentifier(tableName);
  const columns = table.columns.map(
    (column) => `${sqlIdentifier(column.name)} ${columnType(column)}${column.notNull ? ' NOT NULL' : ''}`
  );
  await conn.run(`CREATE TABLE ${name} (${columns.join(', ')}, PRIMARY KEY (id))`);
  const structure = Object.fromEntries(
    table.columns.map((column) => [column.name, column.values ? 'VARCHAR' : column.type])
  );
  await conn.run(`INSERT INTO ${name} SELECT item.* FROM (SELECT unnest(from_json_strict($1::JSON, $2)) AS item)`, [
    JSON.stringify(rows),
    JSON.stringify([structure]),
  ]);
}

function convertUniqueRows(
  items: unknown[],
  resource: StatuspageResource,
  pageId: string,
  maxCount: number,
  limitName: string,
  convert: (raw: unknown, pageId: string) => StatuspageRow
): StatuspageRow[] {
  if (items.length > maxCount) {
    throw new StatuspageError(
      `Statuspage returned ${items.length} ${resource} records, exceeding ${limitName} (${maxCount}).`
    );
  }
  const seen = new Set<string>();
  const rows: StatuspageRow[] = [];
  for (const [index, item] of items.entries()) {
    const row = convert(item, pageId);
    if (seen.has(row.id)) {
      throw new StatuspageError(`Statuspage returned duplicate ${resource} id at row ${index + 1}. Nothing was loaded.`);
    }
    seen.add(row.id);
    rows.push(row);
  }
  return rows;
}

/** Read one public Atlassian Statuspage snapshot into DuckDB tables (`incidents`, `components`, `scheduled_maintenances`). */
export async function loadStatuspage(input: StatuspageSourceOptions): Promise<LoadedSource> {
  const options = statuspageOptionsSchema.parse(input);
  const { pageId, apiBase } = parseStatuspageTarget(options.pageId, options.baseUrl);
  const tablePrefix = parseStatuspageTablePrefix(options.tablePrefix);
  const resources: readonly StatuspageResource[] = options.resources ?? STATUSPAGE_RESOURCES;
  const maxIncidents = options.maxIncidents ?? DEFAULT_MAX_INCIDENTS;
  const maxMaintenances = options.maxMaintenances ?? DEFAULT_MAX_MAINTENANCES;
  const maxBytes = options.maxBytes ?? DEFAULT_STATUSPAGE_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_STATUSPAGE_TIMEOUT_MS;

  const client = new StatuspageClient(apiBase, timeoutMs, maxBytes);
  const loadedTables: Array<{ tableName: string; table: StatuspageTable; rows: StatuspageRow[] }> = [];

  for (const resource of resources) {
    const spec = RESOURCE_SPECS[resource];
    const payload = await client.getJson(spec.endpoint);
    const items = extractEnvelopeItems(payload, resource, pageId);
    const maxCount =
      resource === 'incidents' ? maxIncidents : resource === 'scheduled_maintenances' ? maxMaintenances : MAX_COMPONENTS;
    const limitName =
      resource === 'incidents'
        ? 'maxIncidents'
        : resource === 'scheduled_maintenances'
        ? 'maxMaintenances'
        : 'the 10000-component safety limit';
    const rows = convertUniqueRows(items, resource, pageId, maxCount, limitName, spec.convert);
    loadedTables.push({
      tableName: `${tablePrefix}${resource}`,
      table: spec.table,
      rows,
    });
  }

  const tableNames = loadedTables.map((entry) => entry.tableName);

  return {
    register: async (conn) => {
      for (const entry of loadedTables) {
        await createTable(conn, entry.tableName, entry.table, entry.rows);
      }
      return tableNames;
    },
    getSchema: (conn) => getDuckDBSchema(conn, tableNames),
    allowedPaths: [],
    cleanup: async () => {},
  };
}
