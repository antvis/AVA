import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readTable } from '../prepare.mjs';

const sourceQuery = '07-agent-baseline-source';
const comparisonQuery = '08-agent-baseline-comparison';
const dataBlock = /(<script id="agent-demo-data" type="application\/json">)[\s\S]*?(<\/script>)/;
const templatePath = new URL('demo.html', import.meta.url);
const samplePath = new URL('sample.csv', import.meta.url);

export function renderAgentDemo(template, scores, reports) {
  const provenance = reports[sourceQuery];
  const comparisons = reports[comparisonQuery];
  const overall = provenance.filter((row) => row.task === 'All');
  const reactAvg = overall.find((row) => row.row_label === 'ReAct (avg)');
  const reactBest = overall.find((row) => row.row_label === 'ReAct (best of 6)');
  const ltc = [...readTable(scores).records()].filter((row) => row.paper === 'wang' && row.task === 'All');
  const tasks = Object.fromEntries(comparisons.map(({ task, status, ...values }) => {
    if (status !== 'complete') throw new Error(`Incomplete comparison for ${task}`);
    return [task, values];
  }));
  const links = {
    react_avg: reactAvg?.source_url,
    react_best: reactBest?.source_url,
    ltc_avg: ltc.find((row) => row.row_label === 'LTC (avg)')?.source_url,
    ltc_best: ltc.find((row) => row.row_label === 'LTC (best of 3)')?.source_url,
    quoted: { react_avg: reactAvg?.quoted_url, react_best: reactBest?.quoted_url },
  };
  const urls = [links.react_avg, links.react_best, links.ltc_avg, links.ltc_best, ...Object.values(links.quoted)];
  if (!urls.every((url) => /^https:\/\/arxiv\.org\/html\/\d{4}\.\d{4,5}v\d+#[A-Za-z0-9._-]+$/.test(url))) {
    throw new Error('The demo requires versioned arXiv source links with row anchors');
  }
  const data = { tasks, links, cellCount: provenance.length, matchCount: provenance.filter((row) => row.status === 'match').length };
  if (!dataBlock.test(template)) throw new Error('The demo data block is missing');
  const embedded = JSON.stringify(data).replaceAll('<', '\\u003c');
  return template.replace(dataBlock, (_match, open, close) => `${open}\n${embedded}\n  ${close}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { 'ava-cli': { type: 'string' }, out: { type: 'string' } } });
  if (!values['ava-cli'] || !values.out) {
    throw new Error('Usage: node agent-benchmark/build-demo.mjs --ava-cli AVA_CLI --out FILE.html');
  }
  if (!values.out.toLowerCase().endsWith('.html')) throw new Error('Demo output must be an HTML file');
  const cli = resolve(values['ava-cli']);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' }));
  const { datasetId } = run('source', fileURLToPath(samplePath), '--engine', 'duckdb');
  if (!datasetId) throw new Error('AVA did not return a dataset ID');
  try {
    const reports = Object.fromEntries([sourceQuery, comparisonQuery].map((name) => {
      const sql = fileURLToPath(new URL(`../queries/${name}.sql`, import.meta.url));
      return [name, run('query', datasetId, '--dsl', '@' + sql).data];
    }));
    const rendered = renderAgentDemo(readFileSync(templatePath, 'utf8'), readFileSync(samplePath, 'utf8'), reports);
    writeFileSync(values.out, rendered, 'utf8');
  } finally {
    run('dispose', datasetId);
  }
}
