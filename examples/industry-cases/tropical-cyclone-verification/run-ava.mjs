// Actual AVA CLI integration gate. No mock fallback and no model key required for SQL.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const out=resolve(process.env.AVA_OUTPUT_DIR || join(root,'run-output'));
mkdirSync(out,{recursive:true});
const bin=process.env.AVA_BIN || join(root,'node_modules','.bin',process.platform==='win32'?'ava.cmd':'ava');
const report={status:'NOT_EXECUTED',targetVersion:'4.0.5',actualVersion:null,commands:[],queries:{},startedAt:new Date().toISOString()};
let id;
function cli(args,file){
  const p=spawnSync(bin,args,{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:16*1024*1024,shell:process.platform==='win32'});
  report.commands.push({args,exitCode:p.status,error:p.error?.message??null});
  if(p.stderr) writeFileSync(join(out,file+'.stderr.txt'),p.stderr);
  if(p.status!==0||p.error) throw Error(`AVA ${args[0]} failed: ${p.error?.message||p.status}`);
  const result=JSON.parse(p.stdout);writeFileSync(join(out,file+'.json'),JSON.stringify(result,null,2)+'\n');return result;
}
function equalRows(got,expected,label){
  if(!Array.isArray(got)||got.length!==expected.length) throw Error(`${label}: row count/shape mismatch`);
  for(let i=0;i<expected.length;i++){
    if(Object.keys(got[i]).sort().join('|')!==Object.keys(expected[i]).sort().join('|'))throw Error(`${label}: column mismatch at row ${i}`);
    for(const [k,v] of Object.entries(expected[i])){
      const x=got[i][k];
      if(typeof v==='number'?(typeof x!=='number'||!Number.isFinite(x)||Math.abs(x-v)>1e-6):x!==v)throw Error(`${label}: row ${i} column ${k} mismatch`);
    }
  }
}
try{
  const pkg=join(root,'node_modules','@antv','ava','package.json');
  if(existsSync(pkg))report.actualVersion=JSON.parse(readFileSync(pkg,'utf8')).version;
  if(!existsSync(bin)&&!process.env.AVA_BIN)throw Error('AVA CLI not installed; run npm install after confirming the target package version is published');
  const session=cli(['source',join(root,'data','gtcs_october.sqlite')],'session');
  id=session.datasetId;
  if(typeof id!=='string'||!id)throw Error('source did not return datasetId');
  cli(['schema',id],'schema');
  cli(['semantic',id,'--file',join(root,'data','semantic.json')],'semantic');
  const refs=JSON.parse(readFileSync(join(root,'reference-results','expected-results.json'),'utf8'));
  for(const name of readdirSync(join(root,'queries')).filter(n=>n.endsWith('.sql')).sort()){
    const key=name.slice(0,-4),result=cli(['query',id,'--dsl','@'+join(root,'queries',name),'--max-rows','1000'],key);
    const rows=result.rows??result.data;if(!Array.isArray(rows))throw Error(`${key}: query response does not contain rows; inspect saved response and installed CLI contract`);
    equalRows(rows,refs[key],key);report.queries[key]={status:'PASS',rowCount:rows.length};
  }
  report.status='PASS';
}catch(e){report.status='FAILED_OR_BLOCKED';report.error=e.message;process.exitCode=1;console.error(e.message);}
finally{
  if(id){try{cli(['dispose',id],'dispose');}catch(e){report.disposeError=e.message;report.status='FAILED_OR_BLOCKED';process.exitCode=1;}}
  report.endedAt=new Date().toISOString();writeFileSync(join(out,'ava-run-receipt.json'),JSON.stringify(report,null,2)+'\n');
}
