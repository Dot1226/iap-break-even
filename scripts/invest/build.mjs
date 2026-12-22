import { readFileSync } from 'node:fs';
import { compareInvestment } from './model.mjs';
import { theme, origin } from '../site/identity.mjs';
const defs = [
  ['upgrade', 3000, 'One-time build cost', '一次性开发成本'],
  ['months', 12, 'Horizon in months', '观察月数'],
  ['baseReceipts', 2000, 'Current monthly receipts', '目前每月到账'],
  ['baseCosts', 1200, 'Current monthly costs', '目前每月支出'],
  ['newReceipts', 2600, 'New monthly receipts', '升级后每月到账'],
  ['newCosts', 1400, 'New monthly costs', '升级后每月支出'],
  ['delay', 1, 'Months until receipts change', '到账金额变化前的月数'],
];
function plot(result, zh) {
  const { rows, peak, month, delta } = result;
  const money = (n) =>
    (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const yMax = Math.max(0, ...rows.map((r) => r.delta)),
    span = yMax + peak || 1;
  const y = (n) => 22 + (142 * (yMax - n)) / span;
  const points = rows.map((r) => 16 + (r.month * 468) / (rows.length - 1) + ',' + y(r.delta)).join(' ');
  const t = (en, cn) => (zh ? cn : en);
  return (
    '<div class="net-change" role="status"><span>' +
    t('Extra cash at month ', '第 ') +
    rows.at(-1).month +
    t('', ' 个月末新增现金') +
    '</span><strong>' +
    money(delta) +
    '</strong></div>' +
    '<svg class="cashplot" viewBox="0 0 500 200" role="img" aria-label="' +
    t('Cumulative cash difference from month zero', '从第零月开始的累计现金差额') +
    '"><path d="M16 ' +
    y(0) +
    'h468" stroke="currentColor" stroke-dasharray="4 4"/><polyline fill="none" stroke="currentColor" stroke-width="4" points="' +
    points +
    '"/><text x="16" y="193">M0</text><text x="484" text-anchor="end" y="193">M' +
    rows.at(-1).month +
    '</text></svg>' +
    '<dl><dt>' +
    t('Peak incremental shortfall', '最大新增资金缺口') +
    '</dt><dd>' +
    money(peak) +
    '</dd><dt>' +
    t('Sustained crossover', '累计差额持续非负') +
    '</dt><dd>' +
    (month === null ? t('Outside horizon', '期内未达到') : 'M' + month) +
    '</dd></dl>' +
    '<details><summary>' +
    t('Compare monthly balances', '逐月对比现金余额') +
    '</summary><div class="scroll"><table><thead><tr>' +
    [t('Month', '月份'), t('Maintain', '维持'), t('Upgrade', '升级'), t('Difference', '差额')]
      .map((i) => '<th>' + i + '</th>')
      .join('') +
    '</tr></thead><tbody>' +
    rows
      .map(
        (r) =>
          '<tr><th>' +
          r.month +
          '</th><td>' +
          money(r.keep) +
          '</td><td>' +
          money(r.build) +
          '</td><td>' +
          money(r.delta) +
          '</td></tr>',
      )
      .join('') +
    '</tbody></table></div></details>'
  );
}
export function investment(zh) {
  const t = (en, cn) => (zh ? cn : en);
  const base = origin + 'invest/',
    url = base + t('', 'zh/');
  const title = t('App investment calculator | IAP Break-Even', 'App 追加投入计算器 | IAP Break-Even');
  const description = t(
    'Compare maintaining a subscription app with funding the next release. Calculate incremental cash, peak funding and payback.',
    '比较维持现状与开发新版本的新增现金、资金峰值和回本月份。',
  );
  const initial = compareInvestment(Object.fromEntries(defs.map(([k, v]) => [k, v])));
  const style = readFileSync(new URL('style.css', import.meta.url), 'utf8');
  return theme(
    `<!doctype html><html lang="${t('en', 'zh-CN')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><meta name="description" content="${description}"><meta property="og:title" content="${title}">
<meta property="og:image" content="${origin}social.png"><link rel="canonical" href="${url}">
<link rel="alternate" hreflang="en" href="${base}"><link rel="alternate" hreflang="zh-Hans" href="${base}zh/">
<style>${style}</style></head><body><header><a id="lang" href="${base + t('zh/', '')}">${t('中文', 'English')}</a></header>
<main><div class="intro"><h1>${t('Will the next release pay for itself?', '下一版值得继续投入吗？')}</h1><p>${t('Compare upgrading with keeping the app as it is. Past spending cancels out.', '把升级方案和维持现状放在一起，看看从今天开始投入的钱何时能赚回来。')}</p></div>
<div class="choices-grid"><section id="outcome" aria-label="${t('Cash difference', '现金差额')}">${plot(initial, zh)}</section>
<form id="plans"><h2>${t('Two plans in USD', '两种方案，单位美元')}</h2><div class="inputs">${defs
      .map(([k, v, en, cn]) => {
        const time = k === 'months' || k === 'delay';
        return `<label>${t(en, cn)}<input type="number" name="${k}" value="${v}" min="${k === 'months' ? 1 : 0}" max="${time ? 60 : 1000000000}" step="${time ? 1 : 0.01}" required></label>`;
      })
      .join('')}</div><button type="reset">${t('Reset example', '还原案例')}</button></form></div>
<article><h2>${t('Why month nine?', '每月多赚 400 美元，为什么第 9 个月才回本？')}</h2>
<p>${t('A fictional $3,000 upgrade costs $200 extra monthly. Eight $400 gains close the $3,200 gap in month nine.', '虚构案例中，开发先花 3,000 美元，月成本马上增加 200 美元，新收入晚一个月到账。第一个月末缺口达到 3,200 美元。此后每月多收 600 美元、多支出 200 美元，到第 9 个月填平缺口，第 12 个月末比维持现状多 1,200 美元。')}</p>
<details><summary>${t('Assumptions and limits', '计算假设与限制')}</summary><p>${t('Use monthly net receipts. Old receipts continue during the delay. Costs change immediately. No discounting.', '两种方案都从今天零余额开始，填入扣费后实际到账额。延迟期间仍按旧金额到账。缺口只衡量两种方案的差额，项目总资金需求需另算。假设各阶段金额固定，不含折现。')}</p></details>
<a href="${origin}payback/${t('', 'zh/')}">${t('Total funding', '检查总资金需求')}</a> / <a href="https://github.com/Dot1226/iap-break-even/blob/main/docs/INVESTMENT.md">${t('View the math', '在本地复算')}</a></article></main>
<script>
${compareInvestment}
${plot}
const zh=${zh}, form=document.querySelector('#plans'), output=document.querySelector('#outcome')
function render(){
 const wasOpen=output.querySelector('details')?.open
 if(!form.checkValidity()){output.textContent=zh?'请检查输入金额和月数。':'Check amounts and months.';return}
 let state
 try {state=compareInvestment(Object.fromEntries([...form.querySelectorAll('input')].map(el=>[el.name,el.valueAsNumber])))}
 catch {output.textContent=zh?'输入超出范围。':'Inputs outside range.';return}
 output.innerHTML=plot(state,zh)
 output.querySelector('details').open=!!wasOpen
}
form.addEventListener('input',render)
form.addEventListener('reset',()=>setTimeout(render,0))
</script></body></html>`,
    'invest',
    zh,
  );
}
