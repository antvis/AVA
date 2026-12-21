/**
 * CSV file loader: read a CSV file (local path or http(s) URL) through
 * DuckDB's CSV reader.
 */

import { createFileLoader } from '../util/file';

import type { CSVFileSourceOptions } from '../../types';

export const loadCSVFile = createFileLoader<CSVFileSourceOptions>('csv');
