import {strict as assert} from 'node:assert';
import {execFileSync,spawnSync} from 'node:child_process';
import {project} from '../payback/model.mjs';
import {experiments, minimumConversion} from '../lab/data.mjs';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,rmSync} from 'node:fs';

assert.equal(new Set(experiments.map(r=>r.id)).size,100);
assert.equal(experiments.filter(r=>r.milestones[0]&&!r.milestones[2]).length,26);
assert.equal(minimumConversion([0,1,0,1,0,0,0,0,0,0]),0);
assert.equal(minimumConversion([1,1,0,1,100,0,0,0,0,0]),100);
assert.equal(minimumConversion([1,1,0,1,0,0,2,0,1,0]),null);
for(const x of experiments){
  const at = rate => project(x.args.map((value,i)=>i===2?rate:value)).rows.at(-1).cash;
  if(x.floor===null) assert.ok(at(100)<-1e-8,x.id);
  else {
    assert.ok(x.floor>=0 && x.floor<=100 && at(x.floor)>=-1e-8,x.id);
    if(x.floor>0) assert.ok(at(x.floor-.01)<-1e-8,x.id);
  }
  const [n,cpi,paid,price,churn,fee,service,fixed,build,lag]=x.args;
  const payerMonths=m=>Array.from({length:Math.max(0,m)},(_,i)=>n*paid/100*(1-churn/100)**i*(m-i)).reduce((a,b)=>a+b,0);
  const r=Array.from({length:24},(_,i)=>{
    const m=i+1;
    const costs=build+m*(fixed+n*cpi)+payerMonths(m)*service;
    const net=month=>payerMonths(month)*price*(1-fee/100);
    return [net(m)-net(m-1)-fixed-n*cpi-(payerMonths(m)-payerMonths(m-1))*service,net(m)-costs,net(m-lag)-costs];
  });
  const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,x.id);
  near(x.cash,r[23][2]);near(x.profit,r[23][1]);near(x.funding,Math.max(build,...r.map(row=>-row[2])));
  assert.deepEqual(x.milestones,[0,1,2].map(k=>r.findIndex((_,i)=>r.slice(i).every(row=>row[k]>=-1e-8))+1||null));
}
const tmp=mkdtempSync(join(tmpdir(),'iap-lab-'));
try {
  execFileSync(process.execPath,['scripts/lab/build.mjs',tmp]);
  for(const dir of ['lab','lab/zh']){
    const page=readFileSync(join(tmp,dir,'index.html'),'utf8');
    // Syntax-check both script blocks without executing page content.
    const code=page.split('<script>')[1].split('</script>')[0];
    execFileSync(process.execPath,['--check'],{input:code});
  }
}finally{rmSync(tmp,{recursive:true,force:true})}
const cli='dist/iap-break-even/scripts/iap.mjs';
const cmd=(...args)=>JSON.parse(execFileSync(process.execPath,[cli,...args],{encoding:'utf8'}));
const quick=cmd('quick',...experiments[0].args.map(String));
assert.equal(quick.cashMonth,22);
assert.notEqual(spawnSync(process.execPath,[cli,'quick','a']).status,0);
const sample=cmd('example');
const full=cmd('full','docs/examples/ai-subscription.json');
assert.equal(Math.round(full.afterServiceUSD),-2168738);
const call=(id,method,params)=>JSON.stringify({id,jsonrpc:'2.0',method,params});
const input=[call(1,'initialize',{protocolVersion:'2025-11-25'}),call(undefined,'notifications/initialized'),call(2,'tools/list'),
  call(3,'tools/call',{name:'iap_payback',arguments:{installs:500,cpi:2,conversionPct:6,price:9.99,churnPct:10,feePct:15,service:1,overhead:200,upfront:2000,lagMonths:1}}),
  call(4,'tools/call',{name:'iap_scenario',arguments:{scenario:sample}}),
  call(5,'tools/call',{name:'iap_payback',arguments:{}}),call(6,'tools/call',{name:'missing'})].join('\n');
const result=execFileSync(process.execPath,[cli,'mcp'],{input,encoding:'utf8'}).trim().split('\n').map(v=>JSON.parse(v));
assert.equal(result.length,6);
assert.equal(result[0].result.protocolVersion,'2025-11-25');
assert.equal(result[1].result.tools.length,3);
assert.deepEqual(JSON.parse(result[2].result.content[0].text),quick);
assert.deepEqual(JSON.parse(result[3].result.content[0].text),full);
assert.equal(result[4].result.isError,true);
assert.equal(result[5].error.code,-32602);
console.log('100 simulations verified, both pages parsed, CLI and MCP agree.');
