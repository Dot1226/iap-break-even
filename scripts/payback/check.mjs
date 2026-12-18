import assert from 'node:assert/strict';
import { project } from './model.mjs';

const sample = [500,2,6,9.99,10,15,1,200,2000,1];
assert.deepEqual(project(sample).milestones, [8,19,22]);
assert.deepEqual(project([...sample.slice(0,-1),2]).milestones, [8,19,null]);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-6, a+' vs '+b);
for (const churn of [0, 10, 100]) for (const lag of [0, 1, 2, 24]) for (const rate of [0, 5, 6, 100]) {
  const { rows, funding } = project([500,2,rate,9.99,churn,15,1,200,2000,lag]);
  const active = m => Array.from({ length: m }, (_,i) => 500*rate/100*(1-churn/100)**i).reduce((a,b) => a+b,0);
  const payerMonths = m => Array.from({length:Math.max(0,m)},(_,i)=>active(i+1)).reduce((a,b)=>a+b,0);
  for (const { month:m, active:n, profit, cash } of rows) {
    near(n,active(m));
    const costs = 2000 + 1200*m + payerMonths(m);
    near(profit,payerMonths(m)*9.99*.85-costs);
    near(cash,payerMonths(m-lag)*9.99*.85-costs);
  }
  near(funding,Math.max(2000,...rows.map(r=>-r.cash)));
}
console.log('48 scenarios verified over 24 months');
