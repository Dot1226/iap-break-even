import {theme} from '../site/identity.mjs';
// node scripts/payback/build.mjs <site-directory>
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project } from './model.mjs';
const origin = 'https://dot1226.github.io/iap-break-even/';
const repo = 'https://github.com/Dot1226/iap-break-even';
const out = process.argv[2];
if (!out) throw Error('Pass the target site directory');
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const defaults = [500,2,6,9.99,10,15,1,200,2000,1];
for (const zh of [false, true]) {
  const t = (en, cn) => zh ? cn : en;
  const lang = t('en','zh-CN');
  const url = origin + t('payback/','payback/zh/');
  const title = t('Subscription App Break-Even Calculator | IAP Break-Even','订阅 App 回本计算器 | IAP Break-Even');
  const desc = t('Forecast monthly profit, peak funding needs and cash payback for a subscription app. Change conversion, churn and payout delays in a free, open-source 24-month model.','免费开源的订阅应用回本计算器。调整获客成本、付费转化、流失率和商店回款账期，试算 24 个月的利润、现金流和最大资金缺口。');
  const fields = t(
    ['Installs / month','Cost per install ($)','Install to paid (%)','Monthly price ($)','Monthly churn (%)','Store fee (%)','Cost / payer ($/mo)','Fixed costs ($/mo)','Upfront cost ($)','Payout lag (months)'],
    ['每月安装量','每次安装成本 ($)','安装转付费率 (%)','月订阅价 ($)','月流失率 (%)','商店佣金 (%)','人均服务成本 ($/月)','每月固定费用 ($)','初始投入 ($)','回款延迟（月）']);
  const milestones = t(['Monthly break-even','Cumulative break-even','Cash payback','Peak funding need'],['单月盈亏平衡','累计利润回正','现金回本','峰值资金缺口']);
  const cols = t(['Month','Payers','Net sales','Receipts','Costs','Profit','Cumulative profit','Cash balance'],['月份','付费人数','净销售额','到账','成本','当月利润','累计利润','现金余额']);
  const html = `<!doctype html><html lang="${lang}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">
<title>${title}</title><meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="en" href="${origin}payback/">
<link rel="alternate" hreflang="zh-CN" href="${origin}payback/zh/">
<link rel="alternate" hreflang="x-default" href="${origin}payback/">
<meta property="og:type" content="website"><meta property="og:url" content="${url}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="${origin}payback/card.png"><meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org','@type':'WebApplication',name:title,url,description:desc,inLanguage:lang,operatingSystem:'Web',applicationCategory:'BusinessApplication',isAccessibleForFree:true,license:repo+'/blob/main/LICENSE',offers:{'@type':'Offer',price:'0',priceCurrency:'USD'}})}</script>
<style>${read('style.css')}</style></head><body>
<header><a href="${repo}" class="brand"><i></i>IAP Break-Even</a><nav><a id="language" href="${t('zh/','../')}">${t('中文','English')}</a><a class="cta" href="${repo}">☆ ${t('Star on GitHub','GitHub 加星')}</a></nav></header>
<main>
<div class="eyebrow">${t('SUBSCRIPTION APPS　/　24 MONTHS　/　USD','订阅应用　/　24 个月　/　美元')}</div>
<h1>${t('When will your app pay for itself?','订阅 App 多久才能回本？')}</h1>
<p>${t('Compare your first profitable month with the month your cash catches up. Edit any assumption to see how much funding you need.','对照单月盈利、累计盈利和现金回本的时间。修改任何一项假设，查看需要提前准备多少资金。')}</p>
<section id="results" aria-live="polite">${milestones.map((label,i)=>`<div><span>${label}</span><strong id="m${i}"></strong></div>`).join('')}</section>
<div class="panel">
<div class="plot"><div class="legend"><b>${t('Cumulative profit','累计利润')}</b><b>${t('Cash balance','现金余额')}</b></div><svg id="chart" viewBox="0 0 660 265" role="img" aria-label="${t('Cumulative profit and cash balances. Data table below.','逐月累计利润和现金余额，详见下方数据表。')}"></svg>
<div class="legend note" id="note"></div></div>
<form id="inputs"><div class="line"><h2>${t('Assumptions','测算假设')}</h2><button type="reset">${t('Reset','恢复示例')}</button></div>
<div class="fields">${fields.map((label,i)=>`<label>${label}<input required type="number" min="0" max="${[2,4,5].includes(i)?100:i===9?24:10000000}" step="${[0,9].includes(i)?'1':'any'}" value="${defaults[i]}"></label>`).join('')}</div>
<small>${t('Illustrative inputs. Calculations stay in your browser.','示例参数均为虚构，计算在浏览器本地完成。')}</small></form></div>
<div class="line" style="margin:18px 0;flex-wrap:wrap"><a href="${origin}lab/${zh?'zh/':''}">${t('Explore 100 simulations','对照 100 组实验')} ↗</a><button id="copy">${t('Copy scenario link','复制方案链接')}</button></div>
<details><summary>${t('Monthly data and CSV export','逐月数据与 CSV 导出')}</summary>
<a id="csv" download="app-payback.csv">${t('Download CSV','下载 CSV')}</a>
<div class="scroll"><table><thead><tr>${cols.map(col=>'<th>'+col+'</th>').join('')}</tr></thead><tbody id="data"></tbody></table></div></details>
<article><h2>${t('Why can an app be profitable and still need cash?','为什么已经盈利，还需要准备现金？')}</h2>${zh ? `
<p id="payout-example"><a href="${repo}">IAP Break-Even</a> 是 Dot1226 在 GitHub 开源的应用内购买（IAP）商业模型。下面的月订阅算例分别计算单月利润、累计利润和实际到账的现金。所有数字均为示例。</p>` : ''}
<p>${t('In the default example, 500 installs at $2 each bring in 30 new paying users a month. With a $9.99 subscription and 10% monthly churn, monthly profit turns positive in month 8. It takes until month 19 to cover the initial $2,000 and early losses. With a one-month payout lag, cash turns positive in month 22.','默认示例每月以 2 美元单价获得 500 次安装，新增 30 位付费用户。月费 9.99 美元，月流失率 10%。第 8 个月开始单月盈利，第 19 个月才覆盖初始投入的 2,000 美元和前期亏损。商店晚一个月打款，现金要到第 22 个月才回正。')}</p>
<p>${t('Try changing payout lag from 1 to 2. Cumulative profit stays at $4,525 after 24 months, while the cash balance falls from $2,181 to −$141. The missing cash is still due from the store.','把默认回款延迟从 1 个月改成 2 个月。24 个月累计利润仍为 4,525 美元，现金余额却从 2,181 美元降至负 141 美元，差额仍在等待商店结算。')}</p>${zh ? `
<p>上例的安装转付费率为 6%，商店抽成 15%，每位付费用户每月服务成本为 1 美元，每月固定开支为 200 美元。次月到账时，资金缺口在第 8 个月达到约 <strong>6,591 美元</strong>。两个月后到账时，缺口在第 9 个月达到约 <strong>7,975 美元</strong>，需要多准备约 1,384 美元，且 24 个月内仍未收回投入。</p>
<p>在上方恢复示例，把回款延迟改为 2 个月即可复算。也可以<a href="${repo}/blob/main/scripts/payback/model.mjs">核对逐月计算源码</a>，或用<a href="${origin}cpi/zh/">获客成本计算器</a>反推每次安装能花多少钱。</p>` : ''}
<h2>${t('How the break-even calculator works','如何计算回本周期')}</h2>
<p>${t('Each month, retained subscribers plus new payers generate sales after store fees. Subtract acquisition, fixed and per-payer costs to get monthly profit. Cash uses actual payouts instead of sales. Both cumulative balances start at minus the upfront cost. Funding need is the largest month-end deficit including launch. Each milestone must hold through month 24.','每月留存订阅用户与新增付费用户共同产生销售额。扣除商店佣金、获客、固定和人均服务费用后得到月利润。现金按实际到账月份计算。累计利润和现金余额均从负的初始投入起算，含启动时点的最大月末缺口即所需资金。首次达到的里程碑需持续到第 24 个月。')}</p>
<p>${t('This simplified monthly model assumes immediate conversion, constant rates and payment of costs in the same month. It excludes taxes, refunds, annual plans and within-month cash swings. For trial cohorts, renewals, refunds and remaining service costs, use the full IAP model.','简版假设当月转化、各项费率固定、成本当月支付，未计税收、退款、年付和月内现金波动。评估试用队列、续订、退款和剩余履约成本时，请使用完整模型。')}</p>
<h2>${t('Can $7,000 cover the wait for a payout?', '7,000 美元够撑到商店打款吗？')}</h2>
<p>${t('In the fictional default case the peak cash requirement is $6,591. If payouts arrive two months after billing instead of one, it rises to $7,975. Cumulative profit at month 24 stays at $4,525, but cash falls from +$2,181 to −$141. The difference is still receivable.', '默认虚构案例需要准备 6,591 美元。若打款延后两个月而非一个月，峰值资金需求变成 7,975 美元。第 24 月累计利润仍为 4,525 美元，累计现金却从 +2,181 变成 −141 美元，差额尚未到账。')}</p>
<p><a href="${url}#v1=500,2,6,9.99,10,15,1,200,2000,2" target="_blank" rel="noopener">${t('Open the two-month case','另开两个月回款案例')}</a> / <a href="${repo}/blob/main/docs/PAYBACK.md">${t('Verify the monthly calculation','复算逐月结果')}</a> / <a href="${origin}invest/${t('','zh/')}">${t('Compare a new investment','比较追加投入')}</a></p>
</article></main><footer><a href="${origin}app-monetization/${t('en/','')}">${t('App monetization guide','App 商业化与订阅转化指南')}</a><a href="${repo}">${t('Source on GitHub','GitHub 源码')} ↗</a><a href="${origin}tokens/${t('en/','')}">${t('AI token costs','AI 用量成本')}</a><a href="${origin}?lang=${zh?'zh':'en'}">${t('Full IAP model','完整测算台')}</a><a href="${repo}/blob/main/docs/SCENARIOS${t('.en','')}.md">${t('29 scenarios','29 组案例')}</a></footer>
<script>const zh=${zh},cols=${JSON.stringify(cols)};
${project.toString()}
${read('interact.js')}</script></body></html>`;
  const dir = join(out, 'payback', zh ? 'zh' : '');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir, 'index.html'),theme(html,'payback',zh));
}
