import {theme} from '../site/identity.mjs';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {profiles} from '../lab/data.mjs';
import {project} from '../payback/model.mjs';
import {cases,stats,churnFactors,priceFactors,paidFactors,vary} from './data.mjs';

const site = process.argv[2];
if (!site) throw Error('Pass an output directory');
const base='https://dot1226.github.io/iap-break-even/';
const repo='https://github.com/Dot1226/iap-break-even';
const read = name=>readFileSync(new URL(name,import.meta.url),'utf8');
const [total,monthly,recovered,gap,unsettled]=stats(cases);
const dir=join(site,'study');
mkdirSync(dir,{recursive:true});
const columns='id,profile,installs,cpi_usd,conversion_pct,price_usd,churn_pct,fee_pct,service_usd,fixed_usd,upfront_usd,lag_months,monthly_profit_month,cumulative_profit_month,cash_recovery_month,peak_funding_usd,profit_usd,cash_usd';
const csv=cases.map(x=>[x.id,x.name,...x.args,...x.milestones,...[x.funding,x.profit,x.cash].map(v=>v.toFixed(2))].join(','));
writeFileSync(join(dir,'grid.csv'),[columns,...csv].join('\r\n')+'\r\n');
for(const zh of [false,true]){
  for(const widget of [false,true]){
    const path=widget?'embed/':'study/';
    const title=widget?'[[Subscription payback calculator|订阅回本计算器]]':'[[Subscription app economics · 1,000 pricing scenarios|App 商业化模型 · 1,000 组订阅定价与现金回本模拟]]';
    const intro=widget?'[[Edit any input to recalculate 24 months in USD.|修改参数即刻试算 24 个月，单位为美元。]]':'[[Explore how price, conversion and churn affect app cash flow. All 1,000 scenarios are synthetic.|比较价格、转化率和流失率如何影响现金回本时间。1,000 组情景均为虚构模拟。]]';
    const root=base+path;
    const lang=zh?'zh-CN':'en';
    const here=root+(zh?'zh/':'');
    const heading=zh?'模拟现金回本':'Simulated payback';
    const data={profiles,churnFactors,priceFactors,paidFactors};
    let html=`<!doctype html><html lang="${lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | IAP Break-Even</title><meta name="description" content="${intro}">
<link rel="canonical" href="${here}"><meta property="og:title" content="${title}"><meta property="og:description" content="${intro}">
<link rel="alternate" hreflang="en" href="${root}"><link rel="alternate" hreflang="zh-Hans" href="${root}zh/">
${widget?'<meta name="robots" content="noindex,follow">':'<meta property="og:image" content="'+root+'study.png"><meta name="twitter:card" content="summary_large_image">'}
<style>${read('style.css')}</style></head><body class="${widget?'widget':'report'}">
<header><a href="${base}?lang=${zh?'zh':'en'}" target="_blank" rel="noopener">IAP Break-Even</a><nav><a id="lang" href="${zh?'../':'zh/'}">${zh?'English':'中文'}</a><a href="${repo}" target="_blank" rel="noopener">GitHub ↗</a></nav></header>
${read(widget?'widget.html':'report.html')}
<script>const zh=${zh}, repo='${repo}', home='${base}', label='${heading}';
const by=id=>document.getElementById(id);
const money=n=>(n<-.005?'−':'')+'$'+Math.abs(n).toLocaleString('en-US',{maximumFractionDigits:2,minimumFractionDigits:2});
const period=n=>n?'M'+n:(zh?'24 个月内未回本':'Unrecovered at M24');
${project.toString()}
${widget?read('widget.js'):'const {profiles,churnFactors,priceFactors,paidFactors}='+JSON.stringify(data)+';\n'+vary.toString()+'\n'+read('report.js')}
</script></body></html>`;
    const checkpoints=[6,12,18,24].map(m=>{
      const n=cases.filter(r=>r.milestones[2] && r.milestones[2]<=m).length;
      return '<div><span>M'+m+'</span><i><b style="width:'+n/total*100+'%"></b></i><strong>'+n+'</strong></div>';
    }).join('');
    const vars={checkpoints,total,monthly,recovered,gap,unsettled,repo,base,suffix:zh?'zh/':''};
    html=html.replace(/\[\[(.*?)\|(.*?)\]\]/g,(_,en,cn)=>zh?cn:en).replace(/@@(\w+)@@/g,(_,k)=>vars[k]);
    const dest=join(site,path,zh?'zh':'');
    mkdirSync(dest,{recursive:true});
    writeFileSync(join(dest,'index.html'),theme(html,widget?'embed':'study',zh));
  }
}
