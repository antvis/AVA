import type { AVA } from '@antv/ava/browser';
import type { AIDataset } from './types';

export async function loadDataset(ava: AVA, dataset: AIDataset) {
  await ava.source({ type: 'json', options: { data: dataset.rows } });
  // JSON inference treats identifiers such as "001" as numbers. Respect Excel's cell types when profiling.
  if (dataset.textColumns?.length) {
    const text = new Set(dataset.textColumns);
    const schema = await ava.schema();
    await ava.schema({}, () => ({
      ...schema,
      models: schema.models.map((model) => ({
        ...model,
        columns: model.columns.map((column) => (text.has(column.name) ? { ...column, type: 'string' } : column)),
      })),
    }));
  }
  if (dataset.semantic) await ava.semantic(undefined, () => dataset.semantic!);
}
