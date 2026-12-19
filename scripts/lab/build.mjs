import {theme} from '../site/identity.mjs';
import {writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {experiments,profiles,variants} from './data.mjs';
const dir=join(process.argv[2],'lab');
mkdirSync(dir,{recursive:true});
const columns='id,profile,variant,installs,cpi_usd,conversion_pct,price_usd,churn_pct,fee_pct,service_usd,fixed_usd,build_usd,lag_months,monthly_month,profit_month,cash_month,peak_usd,profit_usd,cash_usd';
const csv=experiments.map(r=>[r.id,r.profile,r.variant,...r.args,...r.milestones,...[r.funding,r.profit,r.cash].map(n=>n.toFixed(2))].join(','));
writeFileSync(join(dir,'scenarios.csv'),[columns,...csv].join('\r\n')+'\r\n');
const data=JSON.stringify(experiments);
const template=readFileSync(new URL('page.html',import.meta.url),'utf8');
for(const cn of [false,true]){
 const lang=cn?1:0;
 const root=cn?'../':'./';
 const path=cn?join(dir,'zh'):dir;
 mkdirSync(path,{recursive:true});
 const markup=template.replace(/\[\[(.*?)\|(.*?)\]\]/g,(_,en,zh)=>cn?zh:en)
  .replaceAll('ROOT/',root).replace('PROFILE_OPTIONS',profiles.map((p,i)=>'<option value="'+i+'">'+p[lang]+'</option>').join(''))
  .replace('VARIANT_OPTIONS',variants.map((v,i)=>'<option value="'+i+'">'+v[lang]+'</option>').join(''))
  .replace('SCENARIO_DATA',()=>data);
 writeFileSync(join(path,'index.html'),theme(markup,'lab',cn));
}
