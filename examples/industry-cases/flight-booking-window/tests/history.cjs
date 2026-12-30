// Run the actual policy queries with a controlled same-lead future observation.
const { AVA } = require('@antv/ava');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const sql = name => fs.readFileSync('queries/'+name+'.sql','utf8');
async function check() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'history-'));
  const ava = new AVA({engine:{type:'duckdb'}});
  try {
    for (const [n,future,expected] of [[13,1,0],[14,1,1],[14,999,1]]) {
      const csv = ['q,d,origin,dest,cents,matched7,same_basis7'];
      function add(q,d,v) {
        for (let i=-2;i<=2;i++) csv.push([q,d+i,'ATL','BOS',v,'',''].join(','));
      }
      for (let j=1;j<=n;j++) add(93-j,114-j,j<=3?10:100);
      add(64,85,1); // outside 28 calendar days
      add(93,114,100);
      add(94,115,future); // same lead, different departure
      add(100,114,200);
      const file = path.join(dir,'test.csv');
      fs.writeFileSync(file,csv.join('\n')+'\n');
      await ava.source({type:'csv-file',options:{path:file}});
      const run = async name => (await ava.query(sql('base')+'\n'+sql(name))).data;
      const row = (await run('05_threshold')).find(r=>r.pct===25 && r.period_name==='holdout');
      assert.equal(row.starts,1);
      assert.equal(row.immediate,expected);
      assert.equal(row.deadline,1-expected);
      assert.equal((await run('11_trigger')).find(r=>r.period_name==='holdout').band,expected?'low':'thin');
      const le = (await run('19_policy')).find(r=>r.rule==='le' && r.cohort==='common');
      assert.equal(le.immediate,expected);
      assert.equal(le.deadline,1-expected);
      const grid = (await run('20_grid')).find(r=>r.period_name==='holdout' && r.days===28 && r.pct===25);
      assert.equal(grid.delay,expected?0:7);
      const ties = await run('14_ties');
      assert.deepEqual(ties.map(r=>r.band),expected?['equal']:[]);
    }
  } finally {
    await ava.dispose();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
check().catch(e=>{console.error(e);process.exitCode=1;});
