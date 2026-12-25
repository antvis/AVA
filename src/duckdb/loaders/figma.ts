import { figmaOptionsSchema } from '../../contracts/source/figma';
import { snapshotSource, typedTable } from '../util/snapshot';

import { FigmaError } from './figma/client';
import { figmaTables } from './figma/convert';
import { readFigmaSnapshot } from './figma/read';

import type { FigmaSourceOptions, LoadedSource } from '../../types';

/** Read one Figma file into typed DuckDB tables. */
export async function loadFigma(input: FigmaSourceOptions): Promise<LoadedSource> {
  const options = figmaOptionsSchema.parse(input);
  const snapshot = await readFigmaSnapshot(options);
  const rowsByTable = {
    file_info: [snapshot.fileInfo],
    pages: snapshot.pages,
    nodes: snapshot.nodes,
    components: snapshot.components,
    component_sets: snapshot.componentSets,
    styles: snapshot.styles,
    comments: snapshot.comments,
    versions: snapshot.versions,
  };
  let cells = 0;
  let bytes = 0;
  const tables = figmaTables.map((table) => {
    const rows = rowsByTable[table.name];
    cells += rows.length * table.columns.length;
    if (cells > 2_000_000) throw new FigmaError('Expanded snapshot exceeds the 2000000-cell read limit.');
    const result = typedTable(table, rows);
    bytes += Buffer.byteLength(result.data);
    if (bytes > 64 * 1024 * 1024) throw new FigmaError('Expanded snapshot exceeds the 67108864-byte read limit.');
    return result;
  });
  return snapshotSource(tables);
}
