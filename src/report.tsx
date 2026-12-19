import {useState} from 'react';
import {PRESETS,cloneInputs,ModelInputs,ModelOutput,validateAndSanitizeInputs} from './engine';
import {translate} from './locale/text';

const base = 'https://dot1226.github.io/iap-break-even/';
const fields = [
  ['cpi','Base CPI ($)','基准 CPI ($)'],['paid','Trial conversion','试用转化'],['usage','Included tokens (M)','月用量 (M)'],
  ['lag','Payout lag (days)','回款天数'],['refund','Initial refunds','首扣退款率'],['price','Monthly renewal ($)','月续订价 ($)']
] as const;
type Key=typeof fields[number][0];
function allowed(x:ModelInputs){
  return {cpi:x.acquisition.baseCpi,paid:x.funnel.trialToPaidRate,usage:x.tokenEconomy.subMonthlyTokensM,
    lag:x.economics.storePayoutLagDays,refund:x.economics.initialRefundRate,price:x.skus.monthly.price};
}
export function readShared(hash:string) {
  if(!hash.startsWith('#plan='))return null;
  const params=new URLSearchParams(hash.slice(1));
  const preset=PRESETS.find(p=>p.id===params.get('plan'));
  if(!preset)return null;
  const x=cloneInputs(preset.inputs);
  const target=allowed(x);
  for(const [key] of fields)if(params.has(key)){
    const raw=params.get(key);
    if(!raw?.trim()||!Number.isFinite(Number(raw)))return null;
    target[key]=Number(raw);
  }
  x.acquisition.baseCpi=target.cpi;
  x.funnel.trialToPaidRate=target.paid;
  x.tokenEconomy.subMonthlyTokensM=target.usage;
  x.economics.storePayoutLagDays=target.lag;
  x.economics.initialRefundRate=target.refund;
  x.skus.monthly.price=target.price;
  const result=validateAndSanitizeInputs(x);
  return result.ok?result.inputs:null;
}
function download(blob:Blob,name:string){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}
function snapshot(x:ModelInputs,y:ModelOutput){
  const {totals:t,ladder:l}=y;
  return {name:x.projectName,months:x.horizonMonths,cpi:x.acquisition.baseCpi,
    monthly:l.l3MonthlyOperatingProfit.sustainedMonth,cash:l.l4CumulativeAndCashflow.sustainedCashPaybackMonth,
    complete:l.l4CumulativeAndCashflow.passed,profit:t.postFulfillmentCumulativeProfit,peak:t.fullObligationPeakCashBurn,
    ending:t.endingCashBalance,api:t.totalTokenApiCogs,pack:t.totalTokenPackNetRevenue};
}
type Snapshot=ReturnType<typeof snapshot>;
const usd=(n:number)=>n.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0,minimumFractionDigits:0});
const period=(n:number|null)=>n===null?'—':'M'+n;

export function Reports({x,y,en}:{x:ModelInputs,y:ModelOutput,en:boolean}){
  const [saved,save]=useState<Snapshot[]>([]);
  const [keys,pick]=useState<Key[]>([]);
  const [message,say]=useState('');
  const t=(a:string,b:string)=>en?a:b;
  const current=snapshot(x,y);
  const metrics=[t('Months','周期'), 'CPI',t('Monthly profit','单月盈利'),t('Cash recovery','现金回本'),t('Peak funding','资金峰值'),t('Closing cash','期末现金'),t('After service','履约后利润'),t('API bill','API 成本'),t('Net pack sales','充值净收入'),t('Full recovery','完整回本')];
  const values=(s:Snapshot)=>[s.months,'$'+s.cpi,period(s.monthly),period(s.cash),usd(s.peak),usd(s.ending),usd(s.profit),usd(s.api),usd(s.pack),s.complete?t('Met','达标'):t('Unmet','未达标')];
  const status=y.ladder.hasBusinessActivity?current.complete?t('Full payback conditions met','完整回本达标'):current.profit<0?t('Loss after service costs','履约后仍亏损'):t('Check cash and recovery timing','检查现金与回本时间'):t('No activity','暂无经营活动');
  const summary=t('USD · Simulation only. A dash indicates no sustained crossing within the forecast. Compare equal horizons.','美元模拟值。横线表示预测期内未持续达标，比较方案时请保持周期一致。');
  function report(){
    const esc=(s:unknown)=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const rows=[current,...saved];
    const table=(a:(string|number)[][])=>'<table>'+a.map((r,i)=>'<tr>'+r.map(c=>i?'<td>'+esc(c)+'</td>':'<th>'+esc(c)+'</th>').join('')+'</tr>').join('')+'</table>';
    const html='<!doctype html><html lang="'+(en?'en':'zh-CN')+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>IAP Break-Even</title><style>body{font:15px/1.55 system-ui;color:#10283a;margin:5%}h1{padding:24px;background:#f8fafd;color:#101827;border-bottom:3px solid #075dd6;border-radius:12px}table{border-collapse:collapse;width:100%}td,th{padding:7px;text-align:right;border-bottom:1px solid #d8e2e8}td:first-child,th:first-child{text-align:left}th{background:#e8f0ff}pre{white-space:pre-wrap;overflow-wrap:anywhere}tr{break-inside:avoid}</style><h1>IAP Break-Even · '+esc(status)+'</h1><p>'+summary+'</p>'+
      table([[t('Metric','指标'),...rows.map(s=>s.name)],...metrics.map((m,i)=>[m,...rows.map(s=>values(s)[i])])])+
      '<h2>'+t('Current projection','当前方案逐月预测')+'</h2>'+table([[t('Month','月份'),t('Net bookings','净账单'),t('Operating profit','经营净利'),t('Cumulative profit','累计利润'),t('Cash','现金'),t('API cost','API 成本')],...y.monthly.map(m=>[m.month,...[m.netRevenue,m.operatingNetProfit,m.cumulativeNetProfit,m.cumulativeCashBalance,m.tokenApiCogs].map(usd)])])+
      '<details><summary>'+t('Private · current inputs','私密 · 当前方案参数')+'</summary><pre>'+esc(JSON.stringify(x,null,2))+'</pre></details><p>github.com/Dot1226/iap-break-even</p></html>';
    download(new Blob([html],{type:'text/html;charset=utf-8'}),'IAP-report.html');
  }
  function card(){
    const canvas=document.createElement('canvas');canvas.width=1440;canvas.height=810;
    const c=canvas.getContext('2d')!;
    c.fillStyle='#f8fafd';c.fillRect(0,0,1440,810);
    function text(s:string,x:number,y:number,sz:number,color='#101827',limit=1290){c.fillStyle=color;c.font='600 '+sz+'px "Familjen Grotesk",system-ui';c.fillText(s,x,y,limit);}
    text('IAP Break-Even     /     '+x.horizonMonths+' '+t('months','个月模拟'),68,80,25,'#075dd6');
    text(status,66,181,70);
    [3,4,6].forEach((i,j)=>{text(metrics[i],70+j*454,266,27,'#516077');text(String(values(current)[i]),68+j*454,340,52,'#101827',406);});
    const series=y.monthly.map(m=>m.cumulativeCashBalance);
    const lo=Math.min(0,...series),hi=Math.max(0,...series);
    const point=(v:number)=>424+210*(hi-v)/(hi-lo||1);
    c.strokeStyle='#b8c4d4';c.lineWidth=2;c.beginPath();c.moveTo(70,point(0));c.lineTo(1370,point(0));c.stroke();
    c.strokeStyle='#075dd6';c.lineWidth=6;c.beginPath();series.forEach((v,i)=>c.lineTo(70+i*1300/(series.length-1),point(v)));c.stroke();
    text('M1',70,684,23);text(t('Closing cash · USD','月末现金 · 美元'),555,684,23,'#075dd6');text('M'+series.length,1310,684,23);
    text('github.com/Dot1226/iap-break-even',70,765,24);text(t('Illustrative scenario','情景模拟'),1070,765,22,'#075dd6');
    canvas.toBlob(b=>{if(b)download(b,'IAP-outlook.png')});
  }
  const preset=PRESETS.find(p=>p.id===x.presetId);
  const params=new URLSearchParams({plan:x.presetId});
  const shareable=fields.filter(([k])=>!(k==='paid'&&x.funnel.mode!=='funnel'||k==='usage'&&!x.tokenEconomy.enabled||k==='price'&&!x.skus.monthly.enabled));
  for(const [k] of shareable)if(keys.includes(k))params.set(k,String(allowed(x)[k]));
  const link=base+'?lang='+(en?'en':'zh')+'#'+params;
  return <details className="brief">
    <summary>{t('Decision report','经营评估')}　·　{status}　<span>{t('Compare / Export / Share','对比 / 导出 / 分享')}</span></summary>
    <p>{summary}</p>
    <div className="gridwrap"><table><thead><tr><th>{t('Metric','指标')}</th><th>{t('Current','当前')}</th>{saved.map((s,i)=><th key={i}>{en?translate(s.name):s.name} <button onClick={()=>save(saved.filter((_,j)=>i!==j))} aria-label={t('Remove','移除')}>×</button></th>)}</tr></thead>
    <tbody>{metrics.map((m,i)=><tr key={m}><td>{m}</td>{[current,...saved].map((s,j)=><td key={j}>{values(s)[i]}</td>)}</tr>)}</tbody></table></div>
    <div className="brief-actions">
      <button onClick={()=>save([...saved,current])} disabled={saved.length>=3}>{t('Pin for comparison','固定当前方案对比')} ({saved.length}/3)</button>
      <button onClick={report}>{t('Report · private HTML','私密报告 HTML')}</button>
      <button onClick={card}>{t('Result card · PNG','结果图片 PNG')}</button>
      <a href={base+'lab/'+(en?'':'zh/')}>{t('100 experiments','100 组实验')} ↗</a>
      <a href="https://github.com/Dot1226/iap-break-even">☆ GitHub</a>
    </div>
    <p>{t('Pinned results last until reload. The report includes your inputs. The image omits names and shows headline results and cash only.','固定结果刷新后清空。报告含当前参数，图片仅含摘要与现金走势，不含项目名。')}</p>
    {preset&&<details><summary>{t('Share selected assumptions','分享选定的参数')}</summary>
      <p>{t('Anyone with the link can read the selected values. Everything else reverts to the public template','任何持有链接的人都能读取勾选值。其余参数恢复为公开模板默认值')} · {en?translate(preset.name):preset.name}</p>
      <div className="brief-actions">{shareable.map(([key,a,b])=><label key={key}><input type="checkbox" checked={keys.includes(key)} onChange={e=>{say('');pick(e.target.checked?[...keys,key]:keys.filter(k=>k!==key))}}/> {t(a,b)} {allowed(x)[key]}</label>)}</div>
      <code>{link}</code>
      <button onClick={async()=>{try{await navigator.clipboard.writeText(link);say(t('Copied','已复制'))}catch{prompt('URL',link)}}}>{t('Copy link','复制链接')}</button> {message}
    </details>}
  </details>;
}
