import type { AVA } from '@antv/ava/browser';
import type { AIDataset } from './types';

export function datasetTables(dataset: AIDataset) {
  if (dataset.tables) {
    if (!dataset.tables.length) throw new Error('Workbook has no worksheets');
    const names = dataset.tables.map((table) => table.name.trim().toLowerCase());
    if (names.some((name) => !name || name.includes('\0')) || new Set(names).size !== names.length) {
      throw new Error('Worksheet names must be nonempty and unique after trimming');
    }
    // 与 SDK 的源名称归一化保持一致，预览、提示词和查询使用同一名称。
    return dataset.tables.map((table) => ({ ...table, name: table.name.trim() }));
  }
  return [{ name: 'data', rows: dataset.rows ?? [] }];
}

export function datasetRowCount(dataset: AIDataset) {
  return datasetTables(dataset).reduce((count, table) => count + table.rows.length, 0);
}

export async function loadDataset(ava: AVA, dataset: AIDataset) {
  if (dataset.tables) {
    await ava.source(
      datasetTables(dataset).map((table) => ({
        name: table.name,
        type: 'json' as const,
        options: { data: table.rows },
      }))
    );
  } else {
    await ava.source({ type: 'json', options: { data: dataset.rows ?? [] } });
  }
  if (dataset.semantic) await ava.semantic(undefined, () => dataset.semantic!);
}
