/**
 * Pass the original CSV to DuckDB so reader options apply before any type conversion.
 */

import { fileSource, removeTempFile, writeTempFile } from '../util/file';

import type { CSVSourceOptions, LoadedSource } from '../../types';

export async function loadCSV(loaderOptions: CSVSourceOptions): Promise<LoadedSource> {
  const { csv, options } = loaderOptions;
  const tmpFile = await writeTempFile(csv, 'csv');
  return fileSource(tmpFile, 'csv', () => removeTempFile(tmpFile), options);
}
