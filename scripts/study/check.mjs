import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {cases,stats} from './data.mjs';

const seen=new Set();
assert.deepEqual(stats(cases),[1000,920,661,259,51]);
for(const row of cases){
  const key=JSON.stringify(row.args);
  assert.ok(!seen.has(key),row.id);
  seen.add(key);
  const [n,cpi,rate,price,churn,fee,unit,fixed,build,lag]=row.args;
  // Sum the contribution of each installation cohort over its lifetime, independently
  // of the monthly forward recurrence used in the calculator.
  const active=m=>Array.from({length:m},(_,i)=>n*rate/100*(1-churn/100)**i).reduce((s,x)=>s+x,0);
  const totals=[0];
  for(let m=1;m<=24;m++)totals.push(totals[m-1]+active(m));
  const sales=months=>totals[Math.max(0,months)]*price*(1-fee/100);
  const schedule=totals.slice(1).map((payerMonths,i)=>{
    const m=i+1;
    const cost=build+m*(fixed+n*cpi)+payerMonths*unit;
    return [active(m)*(price*(1-fee/100)-unit)-fixed-n*cpi,sales(m)-cost,sales(m-lag)-cost];
  });
  const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,row.id);
  near(schedule[23][1],row.profit);
  near(schedule[23][2],row.cash);
  near(Math.max(build,...schedule.map(v=>-v[2])),row.funding);
  assert.deepEqual(row.milestones,[0,1,2].map(k=>schedule.findIndex((_,i)=>schedule.slice(i).every(v=>v[k]>=-1e-8))+1||null),row.id);
}
const tmp=mkdtempSync(join(tmpdir(),'iap-study-'));
try{
  execFileSync(process.execPath,['scripts/study/build.mjs',tmp]);
  const read=file=>readFileSync(join(tmp,file),'utf8');
  const lines=read('study/grid.csv').trimEnd().split('\r\n');
  assert.equal(lines.length,1001);
  for(const [i,line] of lines.slice(1).entries()){
    const x=cases[i];
    assert.deepEqual(line.split(','),[x.id,x.name,...x.args.map(String),...x.milestones.map(m=>String(m??'')),...[x.funding,x.profit,x.cash].map(v=>v.toFixed(2))]);
  }
  for(const d of ['study','study/zh','embed','embed/zh']){
    const html=read(d+'/index.html');
    assert.doesNotMatch(html,/@@\w+@@|\[\[[A-Za-z]+\|/);
    execFileSync(process.execPath,['--check'],{input:html.split('<script>')[1].split('</script>')[0]});
  }
}finally{rmSync(tmp,{recursive:true,force:true})}
console.log('Verified 1,000 unique scenarios, independent cohort sums, milestones, funding peaks, CSV and four web pages.');
