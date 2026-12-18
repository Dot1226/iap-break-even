import { profiles } from '../lab/data.mjs';
import { project } from '../payback/model.mjs';

export const churnFactors = [0.8, 1, 1.2, 1.4];
export const priceFactors = [0.8, 1, 1.15, 1.3, 1.5];
export const paidFactors = [2/3, 3/4, 5/6, 1, 7/6];
export function vary(base, churn, price, paid) {
  const a = [...base];
  a[2] = Number((base[2]*paid).toFixed(6));
  a[3] = Number((base[3]*price).toFixed(2));
  a[4] = Number((base[4]*churn).toFixed(6));
  return a;
}
export const cases = [];
for (const [name, , base] of profiles) {
  for (const churn of churnFactors) {
    for (const price of priceFactors) {
      for (const paid of paidFactors) {
        const args = vary(base, churn, price, paid);
        const {rows, funding, milestones} = project(args);
        const {cash, profit} = rows.at(-1);
        const id = 'G'+String(cases.length+1).padStart(4,'0');
        cases.push({id,name,args,profit,cash,funding,milestones});
      }
    }
  }
}
export function stats(rows) {
  const recovered = rows.filter(x=>x.milestones[2]);
  const monthly = rows.filter(x=>x.milestones[0]);
  const gap = monthly.filter(x=>!x.milestones[2]);
  const unsettled = rows.filter(x=>x.profit>=0 && x.cash<0);
  return [rows.length,monthly.length,recovered.length,gap.length,unsettled.length];
}
