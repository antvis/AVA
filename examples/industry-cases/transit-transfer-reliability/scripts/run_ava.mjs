import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AVA } from '../../../../esm/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const caseDir = resolve(__dirname, '..');
const sqlitePath = resolve(caseDir, 'data', 'transit_reliability.sqlite');
const queriesDir = resolve(caseDir, 'queries');
const resultsDir = resolve(caseDir, 'results');

const QUERY_FILES = [
  '01_overall_on_time.sql',
  '02_line_period_on_time.sql',
  '03_transfer_wait_summary.sql',
  '04_late_arrivals_missed_rate.sql',
  '05_missed_connection_records.sql',
];

async function main() {
  const ava = new AVA({ llm: { model: 'unused' }, engine: { type: 'duckdb' } });
  const output = { dataset: 'transit_reliability.sqlite', queries: {} };

  try {
    await ava.source({ type: 'sqlite', options: { path: sqlitePath } });
    const schema = await ava.schema();
    output.tables = schema.models.map((model) => model.name).sort();

    for (const filename of QUERY_FILES) {
      const sql = await readFile(resolve(queriesDir, filename), 'utf8');
      const result = await ava.query(sql, { maxRows: 200 });
      output.queries[filename] = result.data;
    }

    await mkdir(resultsDir, { recursive: true });
    await writeFile(
      resolve(resultsDir, 'reference_results.json'),
      JSON.stringify(output, null, 2) + '\n',
      'utf8'
    );
    console.log('AVA DuckDB queries completed:', output.tables.join(', '));
  } finally {
    await ava.dispose();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
