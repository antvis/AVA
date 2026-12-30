#!/usr/bin/env node
/**
 * Zero-key AVA runner for the RAG Chunking & Reranker Cost Audit case pack.
 *
 * Uses the local @antv/ava DuckDB engine with NO LLM API key required.
 *   - Default (`--mode sdk`): loads local `AVA` from `lib/index.js` in-process (cross-platform,
 *     no daemon/ACL issues on Windows/macOS/Linux, identical DuckDB execution engine).
 *   - Optional (`--mode cli`): invokes `lib/cli/index.js` (`ava source`, `ava schema`,
 *     `ava query --dsl`, `ava dispose`).
 *
 * Usage:
 *   node scripts/run_ava.mjs
 *   node scripts/run_ava.mjs --mode cli
 *   node scripts/run_ava.mjs --sqlite /tmp/tampered.sqlite --output /tmp/out.json --only 05_reconciliation.sql
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const caseDir = resolve(__dirname, '..');
const repoRoot = resolve(caseDir, '../../..');
const queriesDir = resolve(caseDir, 'queries');
const defaultSqlite = resolve(caseDir, 'data', 'rag_audit.sqlite');
const defaultResultsDir = resolve(caseDir, 'results');

const ALL_QUERIES = [
  '01_overall_vs_stratified_precision.sql',
  '02_join_double_counting_audit.sql',
  '03_null_timeout_latency_bias.sql',
  '04_hybrid_routing_evaluation.sql',
  '05_reconciliation.sql',
  '06_sample_query_audit.sql',
];

function parseArgs(argv) {
  const opts = {
    mode: 'sdk',
    sqlite: defaultSqlite,
    output: resolve(defaultResultsDir, 'reference_results.json'),
    schemaOutput: resolve(defaultResultsDir, 'ava_schema.json'),
    only: null,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--mode' && i + 1 < argv.length) {
      opts.mode = argv[++i];
    } else if (arg === '--sqlite' && i + 1 < argv.length) {
      opts.sqlite = resolve(argv[++i]);
    } else if (arg === '--output' && i + 1 < argv.length) {
      opts.output = resolve(argv[++i]);
      opts.schemaOutput = null;
    } else if (arg === '--only' && i + 1 < argv.length) {
      opts.only = argv[++i];
    } else if (arg === '--quiet') {
      opts.quiet = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (opts.mode !== 'sdk' && opts.mode !== 'cli') {
    throw new Error(`Unsupported --mode "${opts.mode}". Expected "sdk" or "cli".`);
  }
  return opts;
}

function resolveFirstExisting(candidates, hint) {
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  throw new Error(hint);
}

function readAvaVersion() {
  for (const pkgPath of [
    resolve(repoRoot, 'package.json'),
    resolve(caseDir, 'node_modules', '@antv', 'ava', 'package.json'),
  ]) {
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (pkg.name === '@antv/ava' && pkg.version) return pkg.version;
    }
  }
  return 'unknown';
}

async function runViaSdk(opts, queryFiles) {
  const sdkPath = resolveFirstExisting(
    [
      process.env.AVA_SDK ? resolve(process.env.AVA_SDK) : null,
      resolve(repoRoot, 'lib', 'index.js'),
      resolve(caseDir, 'node_modules', '@antv', 'ava', 'lib', 'index.js'),
    ],
    'Built AVA CJS entry not found. Run `npm install --legacy-peer-deps` then `npm run build:cjs` at the repository root.'
  );
  const require = createRequire(import.meta.url);
  const { AVA } = require(sdkPath);

  const ava = new AVA({ llm: { model: 'unused' }, engine: { type: 'duckdb' } });
  try {
    await ava.source({ type: 'sqlite', options: { path: opts.sqlite } });
    const schema = await ava.schema();
    const tables = (schema.models || []).map((m) => m.name).sort();
    const queriesOutput = {};

    for (const filename of queryFiles) {
      const sql = readFileSync(resolve(queriesDir, filename), 'utf8');
      const res = await ava.query(sql, { maxRows: 200 });
      if (res.truncated) {
        throw new Error(`Query ${filename} returned truncated results.`);
      }
      queriesOutput[filename] = res.data;
      if (!opts.quiet) {
        console.log(`[AVA SDK] ${filename}: ${res.data.length} rows`);
      }
    }

    return { schema, tables, queriesOutput };
  } finally {
    await ava.dispose();
  }
}

function runViaCli(opts, queryFiles) {
  const cliPath = resolveFirstExisting(
    [
      process.env.AVA_CLI ? resolve(process.env.AVA_CLI) : null,
      resolve(repoRoot, 'lib', 'cli', 'index.js'),
      resolve(caseDir, 'node_modules', '@antv', 'ava', 'lib', 'cli', 'index.js'),
    ],
    'Built AVA CLI not found. Run `npm install --legacy-peer-deps` then `npm run build:cjs` at the repository root or set AVA_CLI.'
  );

  const isoHome = mkdtempSync(join(tmpdir(), 'ava-rag-audit-'));
  let datasetId = null;

  const execAva = (args) => {
    const stdout = execFileSync(process.execPath, [cliPath, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      cwd: caseDir,
      env: process.platform === 'win32' ? process.env : { ...process.env, HOME: isoHome },
    });
    return JSON.parse(stdout);
  };

  try {
    const sourceRes = execAva(['source', opts.sqlite]);
    datasetId = sourceRes.datasetId;
    if (!datasetId) {
      throw new Error(`AVA CLI source did not return datasetId: ${JSON.stringify(sourceRes)}`);
    }
    const schema = execAva(['schema', datasetId]);
    const tables = (schema.models || []).map((m) => m.name).sort();
    const queriesOutput = {};

    for (const filename of queryFiles) {
      const sqlPath = resolve(queriesDir, filename);
      const res = execAva(['query', datasetId, '--dsl', `@${sqlPath}`, '--max-rows', '200']);
      if (res.truncated) {
        throw new Error(`Query ${filename} returned truncated results.`);
      }
      queriesOutput[filename] = res.data;
      if (!opts.quiet) {
        console.log(`[AVA CLI] ${filename}: ${res.rowCount} rows`);
      }
    }

    return { schema, tables, queriesOutput };
  } finally {
    if (datasetId) {
      try {
        execAva(['dispose', datasetId]);
      } catch {
        // Ignore cleanup errors on already-disposed sessions.
      }
    }
    rmSync(isoHome, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!existsSync(opts.sqlite)) {
    throw new Error(`SQLite database not found: ${opts.sqlite}. Run \`python scripts/generate_data.py\` first.`);
  }

  const queryFiles = opts.only ? [opts.only] : ALL_QUERIES;
  const { schema, tables, queriesOutput } =
    opts.mode === 'cli' ? runViaCli(opts, queryFiles) : await runViaSdk(opts, queryFiles);

  const payload = {
    ava_version: readAvaVersion(),
    runner_mode: opts.mode,
    engine: 'duckdb',
    dataset: 'data/rag_audit.sqlite',
    tables,
    queries: queriesOutput,
  };

  mkdirSync(dirname(opts.output), { recursive: true });
  writeFileSync(opts.output, JSON.stringify(payload, null, 2) + '\n', 'utf8');

  if (opts.schemaOutput) {
    const cleanSchema = {
      language: schema.language,
      models: schema.models,
    };
    mkdirSync(dirname(opts.schemaOutput), { recursive: true });
    writeFileSync(opts.schemaOutput, JSON.stringify(cleanSchema, null, 2) + '\n', 'utf8');
  }

  if (!opts.quiet) {
    console.log(`[AVA] Wrote results to ${opts.output}`);
  }
}

main().catch((err) => {
  console.error(err?.stderr ? String(err.stderr) : err);
  process.exit(1);
});
