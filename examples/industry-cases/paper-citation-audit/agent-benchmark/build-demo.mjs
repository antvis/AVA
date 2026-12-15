import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readTable } from '../prepare.mjs';

const sourceQuery = '05-agent-baseline-source';
const comparisonQuery = '06-agent-baseline-comparison';
const aggregationQuery = '07-task-aggregation';
const dataBlock = /(<script id="agent-demo-data" type="application\/json">)[\s\S]*?(<\/script>)/;
const templatePath = new URL('demo.html', import.meta.url);
const samplePath = new URL('sample.csv', import.meta.url);

// Every link must refer to the selected task, including ties with the same score.
const columns = ['Pick', 'Clean', 'Heat', 'Cool', 'Look', 'Pick 2', 'All'];
const rows = {
  react_avg: ['ReAct (avg)', 2],
  react_best: ['ReAct (best of 6)', 3],
  tuning_avg: ['ReAct-Tuning (avg)', 8],
  tuning_best: ['ReAct-Tuning (best of 3)', 9],
  ltc_avg: ['LTC (avg)', 10],
  ltc_best: ['LTC (best of 3)', 11],
};

export function renderAgentDemo(template, scores, reports) {
  const provenance = reports[sourceQuery];
  const comparisons = reports[comparisonQuery];
  const cells = [...readTable(scores).records()];
  const tasks = {};
  const issue = provenance.find((pair) => pair.status !== 'match');
  if (issue) {
    const { task, row_label, status, source_pct, quoted_pct } = issue;
    throw new Error(`Unverified quotation: ${task} / ${row_label} (${status}, source ${source_pct}, quote ${quoted_pct})`);
  }
  if (provenance.length !== columns.length * 2 || comparisons.length !== columns.length ||
      cells.length !== columns.length * (Object.keys(rows).length + 2)) {
    throw new Error('Incomplete ALFWorld dataset');
  }
  for (const [index, task] of columns.entries()) {
    const comparison = comparisons.find((row) => row.task === task);
    const { task: name, status, ...values } = comparison ?? {};
    if (status !== 'complete') throw new Error(`Incomplete comparison for ${task}`);
    const links = {};
    for (const [key, [label, row]] of Object.entries(rows)) {
      const matches = (cell) => cell.task === task && cell.row_label === label;
      const wang = cells.find((cell) => cell.paper === 'wang' && matches(cell));
      const column = index + 2;
      if (!wang || !wang.success_pct.trim() || Number(wang.success_pct) !== values[key] ||
          wang.source_url !== `https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.${row}.${column}`) {
        throw new Error(`Check Table 1: ${task} / ${label}`);
      }
      links[key] = wang.source_url;
      if (key.startsWith('react_')) {
        const pair = provenance.find(matches);
        const yao = cells.find((cell) => cell.paper === 'yao' && matches(cell));
        if (!pair || pair.source_pct !== values[key] || pair.quoted_pct !== values[key] ||
            pair.quoted_url !== wang.source_url || pair.source_url !== yao?.source_url ||
            pair.source_url !== `https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1.${row + 1}.${column}` ||
            !yao.success_pct.trim() || Number(yao.success_pct) !== pair.source_pct) {
          throw new Error(`Unverified quotation: ${task} / ${label}`);
        }
        links['original_' + key] = pair.source_url;
      }
    }
    tasks[name] = { ...values, links };
  }
  const equalGap = {};
  for (const stat of ['best', 'avg']) {
    const summary = reports[aggregationQuery]?.find((row) => row.stat === stat);
    if (summary?.tasks !== columns.length - 1 || !Number.isFinite(summary.equal_gap_pp) ||
        summary.reported_ltc !== tasks.All['ltc_' + stat] || summary.reported_tuning !== tasks.All['tuning_' + stat]) {
      throw new Error(`Incomplete or inconsistent aggregation for ${stat}`);
    }
    equalGap['tuning_' + stat] = summary.equal_gap_pp;
  }
  const data = { tasks, cellCount: provenance.length, equalGap };
  if (!dataBlock.test(template)) throw new Error('The demo data block is missing');
  const embedded = JSON.stringify(data).replaceAll('<', '\\u003c');
  const eol = template.includes('\r\n') ? '\r\n' : '\n';
  return template.replace(dataBlock, (_match, open, close) => [open, embedded, '  ' + close].join(eol));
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
    const reports = Object.fromEntries([sourceQuery, comparisonQuery, aggregationQuery].map((name) => {
      const sql = fileURLToPath(new URL(`../queries/${name}.sql`, import.meta.url));
      return [name, run('query', datasetId, '--dsl', '@' + sql).data];
    }));
    const rendered = renderAgentDemo(readFileSync(templatePath, 'utf8'), readFileSync(samplePath, 'utf8'), reports);
    writeFileSync(values.out, rendered, 'utf8');
  } finally {
    run('dispose', datasetId);
  }
}
