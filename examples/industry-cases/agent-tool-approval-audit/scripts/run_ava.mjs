import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AVA } from '../../../../esm/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const caseDir = resolve(__dirname, '..');
const sqlitePath = resolve(caseDir, 'data', 'agent_audit.sqlite');
const queriesDir = resolve(caseDir, 'queries');
const resultsDir = resolve(caseDir, 'results');

const QUERY_FILES = [
  '01_naive_vs_correct_cost.sql',
  '02_tool_retry_cost_breakdown.sql',
  '03_shift_approval_tail_latency.sql',
  '04_retry_cap_and_shift_policy_impact.sql',
  '05_single_run_audit.sql',
];

async function main() {
  const ava = new AVA({ llm: { model: 'unused' }, engine: { type: 'duckdb' } });
  const output = { dataset: 'agent_audit.sqlite', queries: {} };

  try {
    await ava.source({ type: 'sqlite', options: { path: sqlitePath } });
    const schema = await ava.schema();
    output.tables = schema.models.map((m) => m.name).sort();

    for (const filename of QUERY_FILES) {
      const sql = await readFile(resolve(queriesDir, filename), 'utf8');
      const res = await ava.query(sql, { maxRows: 200 });
      output.queries[filename] = res.data;
    }

    await mkdir(resultsDir, { recursive: true });
    await writeFile(resolve(resultsDir, 'reference_results.json'), JSON.stringify(output, null, 2) + '\n', 'utf8');
    console.log('AVA DuckDB queries completed:', output.tables);
  } finally {
    await ava.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
