#!/usr/bin/env node
// In-process AVA for a local file when the environment cannot host an IPC session.
import { createRequire } from 'node:module';
import { readFile, realpath, stat } from 'node:fs/promises';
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

const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Detect refreshes, replacements and SQLite WAL writes without reading a large input twice.
async function version(path, sqlite) {
  const stamp = async (p) => {
    const s = await stat(p, { bigint: true });
    return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].map(String);
  };
  const parts = [path, await stamp(path)];
  if (sqlite) {
    try {
      parts.push(await stamp(path + '-wal'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return 'local_' + fingerprint(parts);
}

async function run([file, dsl, evidence, ...rest]) {
  if (!file || rest.length || !formats.has(extname(file).toLowerCase()))
    throw new Error('Usage: node local.mjs file.csv [query.sql [evidence-directory]]');
  const path = resolve(file);
  const info = await stat(path);
  if (!info.isFile()) throw new Error('Expected a local file.');
  const canonical = await realpath(path);
  const sqlite = formats.get(extname(path).toLowerCase()) === 'sqlite';
  const datasetId = evidence && (await version(canonical, sqlite));
  const require = createRequire(import.meta.url);
  const { AVA } = require(require.resolve('@antv/ava', { paths: [import.meta.dirname, process.cwd()] }));
  const ava = new AVA({ engine: { type: 'duckdb' } });
  try {
    await ava.source([{ type: formats.get(extname(file).toLowerCase()), options: { path } }]);
    if (!dsl) return await ava.schema();
    const query = (sql) => ava.query(sql, { maxRows: 10000 });
    if (!evidence) return await query(await readFile(dsl, 'utf8'));
    const { recordQuery } = await import('./evidence.mjs');
    return await recordQuery(
      { evidence, datasetId, source: basename(file), sourceId: fingerprint(canonical), dsl, maxRows: 10000 },
      async (_, sql) => {
        const result = await query(sql);
        if ((await realpath(path)) !== canonical || (await version(canonical, sqlite)) !== datasetId)
          throw new Error('Source changed during the query. Use a stable snapshot and rerun.');
        return result;
      }
    );
  } finally {
    await ava.dispose();
  }
}
run(process.argv.slice(2)).then(
  (output) => process.stdout.write(JSON.stringify(output) + '\n'),
  (error) => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
);
