#!/usr/bin/env node
// In-process AVA for a local file when the environment cannot host an IPC session.
import { createRequire } from 'node:module';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, extname, resolve } from 'node:path';

const formats = new Map([
  ['.csv', 'csv-file'],
  ['.json', 'json-file'],
  ['.parquet', 'parquet'],
  ['.xlsx', 'excel'],
  ['.sqlite', 'sqlite'],
  ['.sqlite3', 'sqlite'],
  ['.db', 'sqlite'],
]);

async function run([file, dsl, evidence, ...rest]) {
  if (!file || rest.length || !formats.has(extname(file).toLowerCase()))
    throw new Error('Usage: node local.mjs file.csv [query.sql [evidence-directory]]');
  const path = resolve(file);
  const info = await stat(path);
  if (!info.isFile()) throw new Error('Expected a local file.');
  const require = createRequire(import.meta.url);
  const { AVA } = require(require.resolve('@antv/ava', { paths: [import.meta.dirname, process.cwd()] }));
  const ava = new AVA({ engine: { type: 'duckdb' } });
  try {
    await ava.source([{ type: formats.get(extname(file).toLowerCase()), options: { path } }]);
    if (!dsl) return await ava.schema();
    const query = (sql) => ava.query(sql, { maxRows: 10000 });
    if (!evidence) return await query(await readFile(dsl, 'utf8'));
    const { recordQuery } = await import('./evidence.mjs');
    const datasetId =
      'local_' +
      createHash('sha256')
        .update(JSON.stringify([path, info.size, info.mtimeMs]))
        .digest('hex');
    return await recordQuery({ evidence, datasetId, source: basename(file), dsl, maxRows: 10000 }, (_, sql) =>
      query(sql)
    );
  } finally {
    await ava.dispose();
  }
}
run(process.argv.slice(2)).then(
  (output) => console.log(JSON.stringify(output)),
  (error) => {
    console.error(error.message);
    process.exitCode = 1;
  }
);
