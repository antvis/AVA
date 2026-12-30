// Run from the case directory. No model or network calls.
const { AVA } = require('@antv/ava');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const sql = name => fs.readFileSync(path.join('queries',name), 'utf8');

async function main() {
  const names = fs.readFileSync('scripts/queries.txt', 'utf8').trim().split(/\s+/);
  const found = fs.readdirSync('queries').filter(x => /^\d.*\.sql$/.test(x)).sort();
  if (names.map(n => n+'.sql').join() !== found.join()) throw Error('SQL inventory mismatch');
  execFileSync('python3', ['-B','scripts/audit.py'], {stdio:'inherit'});

  const dir = process.argv[2] || 'results';
  fs.mkdirSync(dir, {recursive:true});
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flight-case-'));
  const ava = new AVA({engine:{type:'duckdb'}});
  try {
    const input = zlib.gunzipSync(fs.readFileSync('data/quotes.csv.gz'));
    const meta = JSON.parse(fs.readFileSync('data/manifest.json','utf8'));
    if (crypto.createHash('sha256').update(input).digest('hex') !== meta.sha256) {
      throw Error('Snapshot checksum failed');
    }
    const source = path.join(temp, 'quotes.csv');
    fs.writeFileSync(source, input);
    await ava.source({type:'csv-file', options:{path:source}});
    for (const name of names) {
      const query = sql('base.sql') + '\n' + sql(name+'.sql');
      const result = await ava.query(query, {maxRows:10000});
      if (result.truncated || result.truncatedBy || !result.data.length ||
          result.rowCount !== result.data.length) throw Error(name+' incomplete');
      fs.writeFileSync(path.join(temp, name+'.json'), JSON.stringify(result.data,null,2)+'\n');
      console.log(name, result.rowCount);
    }
    // Publish only after every expected query has returned a fresh result.
    for (const name of names) {
      fs.copyFileSync(path.join(temp, name+'.json'), path.join(dir, name+'.json'));
    }
  } finally {
    try { await ava.dispose(); }
    finally { fs.rmSync(temp,{recursive:true,force:true}); }
  }
}
main().catch(e => { console.error(e); process.exitCode=1; });
