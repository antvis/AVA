import { figmaOptionsSchema } from '../../contracts/source/figma';
import { getDuckDBSchema } from '../util/schema';

import { createTable, figmaTables } from './figma/convert';
import { readFigmaSnapshot } from './figma/read';

import type { FigmaRow } from './figma/convert';
import type { FigmaSourceOptions, LoadedSource } from '../../types';

/** Read one Figma file into typed DuckDB tables. */
export async function loadFigma(input: FigmaSourceOptions): Promise<LoadedSource> {
  const options = figmaOptionsSchema.parse(input);
  const snapshot = await readFigmaSnapshot(options);
  const rowsByTable: Record<string, FigmaRow[]> = {
    file_info: [snapshot.fileInfo],
    pages: snapshot.pages,
    nodes: snapshot.nodes,
    components: snapshot.components,
    component_sets: snapshot.componentSets,
    styles: snapshot.styles,
    comments: snapshot.comments,
    versions: snapshot.versions,
  };
  const names = figmaTables.map((table) => table.name);

  return {
    register: async (conn) => {
      for (const table of figmaTables) {
        await createTable(conn, table, rowsByTable[table.name] ?? []);
      }
      return names;
    },
    getSchema: (conn) => getDuckDBSchema(conn, names),
    allowedPaths: [],
    cleanup: async () => {},
  };
}