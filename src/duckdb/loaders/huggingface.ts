import { huggingfaceOptionsSchema } from '../../contracts/source/huggingface';
import { snapshotSource, typedTable } from '../util/snapshot';

import { HuggingFaceClient, HuggingFaceError } from './huggingface/client';
import { parseHuggingFaceAuthor } from './huggingface/config';
import { convertDataset, convertModel, datasetsTable, modelsTable } from './huggingface/convert';

import type { HuggingFaceRow } from './huggingface/convert';
import type { HuggingFaceSourceOptions, LoadedSource } from '../../types';

/** Read one Hugging Face author/organization's models and datasets into `models` and `datasets`. */
export async function loadHuggingFace(input: HuggingFaceSourceOptions): Promise<LoadedSource> {
  const options = huggingfaceOptionsSchema.parse(input);
  const { author, apiBase } = parseHuggingFaceAuthor(options.author, options.baseUrl);
  const maxRecords = options.maxRecords ?? 5000;
  const client = new HuggingFaceClient(apiBase, options.token, options.timeoutMs ?? 60000);

  async function read(path: '/models' | '/datasets', convert: (raw: unknown) => HuggingFaceRow, priorCount = 0) {
    const records = new Map<string, HuggingFaceRow>();
    await client.forEachItem(path, author, (item) => {
      const row = convert(item);
      records.set(row.id, row);
      if (records.size + priorCount > maxRecords) {
        throw new HuggingFaceError(
          `${author} has more than ${maxRecords} models and datasets. Raise "maxRecords" to load more records.`
        );
      }
    });
    return [...records.values()];
  }

  const models = await read('/models', convertModel);
  const datasets = await read('/datasets', convertDataset, models.length);
  return snapshotSource([typedTable(modelsTable, models), typedTable(datasetsTable, datasets)]);
}
