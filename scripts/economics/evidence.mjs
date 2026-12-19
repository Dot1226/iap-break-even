import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { cases } from '../study/data.mjs';
import { profiles } from '../lab/data.mjs';
import { cells, table } from './data.mjs';
import { origin } from '../site/identity.mjs';

const repo = 'https://github.com/Dot1226/iap-break-even';
const snapshot = 'd6e9a699949a7fe025eabd385a5276d6258250fe';
const archive = 'https://raw.githubusercontent.com/Dot1226/iap-break-even/' + snapshot + '/report/plans.csv';
const sha256 = createHash('sha256').update(table).digest('hex');
// Never silently attach a later grid to an older citation.
assert.equal(sha256, '3ab2ab75040d00d4eef2aa58bc8432cbb5f75b340787eaff8173dcbf227c1e18');
const records = table
  .trim()
  .split('\n')
  .slice(1)
  .map((row) => row.split(','));
export const summary = {
  version: '2026.1',
  datePublished: '2026-12-19',
  synthetic: true,
  currency: 'USD',
  horizonMonths: 24,
  description:
    '10,000 synthetic model outputs. Each cell contains the same 1,000 hypothetical subscription plans. Counts describe this grid only. They do not estimate population rates.',
  report: origin + 'report/',
  csv: origin + 'report/plans.csv',
  archive,
  sha256,
  methods: repo + '/blob/main/docs/RESEARCH.md',
  definitions: {
    monthly: 'Sustained monthly operating break-even',
    cumulative: 'Sustained cumulative profit after upfront investment',
    recovered: 'Sustained cumulative cash recovery by month 24',
    waiting: 'Cumulative profit recovered but cash still negative',
    unrecoveredCosts: 'Monthly operating break-even reached but cumulative profit still negative',
    lag: 'Payout delay in whole months',
    factor: 'Multiplier on service cost per active payer',
  },
  cells: cells.map(({ factor, lag, monthly, recovered }) => {
    const cumulative = cells.find((c) => c.factor === factor && !c.lag).recovered;
    // Zero-lag receipts equal earned amounts in every month.
    const rows = records.filter((r) => +r[2] === factor && +r[12] === lag);
    const waiting = rows.filter((r) => r[14] && !r[15]).length;
    const unrecoveredCosts = rows.filter((r) => r[13] && !r[14]).length;
    assert.equal(rows.length, 1000);
    assert.equal(rows.filter((r) => r[14]).length, cumulative);
    assert.equal(waiting, cumulative - recovered);
    assert.equal(unrecoveredCosts, monthly - cumulative);
    return { factor, lag, monthly, cumulative, recovered, waiting, unrecoveredCosts };
  }),
};
export function schema(zh) {
  const url = origin + 'report/' + (zh ? 'zh/' : '');
  const record = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    url,
    identifier: archive,
    name: zh
      ? '2026 订阅应用回本报告的 10,000 组假设数据'
      : 'Subscription App Economics Report 2026 — 10,000 synthetic scenarios',
    description: zh
      ? '1,000 组虚构的月订阅方案分别采用 5 种到账周期和 2 档服务成本，对比 24 个月内的利润、现金回本时间和资金缺口。数据不代表真实应用表现。'
      : summary.description,
    version: summary.version,
    datePublished: summary.datePublished,
    dateModified: summary.datePublished,
    creator: { '@type': 'Person', name: 'Dot1226', url: 'https://github.com/Dot1226' },
    measurementTechnique: zh
      ? '按月跟踪订阅用户留存、收入、支出与到账金额'
      : 'Monthly subscriber cohorts with delayed store receipts',
    variableMeasured: [
      'payout_months',
      'service_per_active',
      'cash_payback_month',
      'peak_funding',
      'cash_m24',
    ],
    isAccessibleForFree: true,
    license: repo + '/blob/main/LICENSE',
    image: url + 'chart.png',
    distribution: { '@type': 'DataDownload', contentUrl: summary.csv, encodingFormat: 'text/csv' },
  };
  return '<script type="application/ld+json">' + JSON.stringify(record) + '</script>';
}

// A deep link can only select a row in the published grid. Never serialize private inputs.
export function rowScript(zh) {
  const names = Object.fromEntries(profiles.map((p) => [p[0], p[+zh]]));
  const data = cases.map((c) => [names[c.name], ...c.args.slice(0, 9)]);
  return `const grid=${JSON.stringify(data)};
 function publicRow(hash){
   const m=/^#G([0-9]{4})-([0-4])-([12])$/.exec(hash);
   if(!m||!grid[+m[1]-1])return null;
   const [profile,...args]=grid[+m[1]-1];
   args[6]*=+m[3];args.push(+m[2]);
   return {id:'G'+m[1],lag:+m[2],factor:+m[3],profile,args};
 }`;
}

export function explorer(t, link) {
  return `<section class="trace" id="example" aria-labelledby="trace-heading" hidden>
 <h2 id="trace-heading">${t('Follow one plan from sale to payout', '跟着一组方案，看利润何时变成现金')}</h2>
 <p>${t('Choose a row from the CSV. Change just the payout date or service cost to see what moves.', '选择 CSV 里的方案编号，单独调整回款周期或服务成本，比较结果。')}</p>
 <div class="controls">
 <label>${t('Plan number (1 to 1000)', '方案序号（1 至 1000）')}<input id="caseNo" type="number" min="1" max="1000" step="1" required value="34"></label>
 <label>${t('Payout delay', '回款周期')}<select id="lag">${[0, 1, 2, 3, 4].map((n) => `<option value="${n}">${n ? t(n + (n === 1 ? ' month' : ' months'), n + ' 个月') : t('Immediate', '当月到账')}</option>`).join('')}</select></label>
 <label>${t('Cost per subscriber', '每位用户服务成本')}<select id="factor"><option value="1">${t('Standard', '基准')}</option><option value="2">${t('Double', '翻倍')}</option></select></label>
 </div>
 <p id="invalid" role="alert" hidden>${t('Enter a whole number from 1 to 1000.', '请输入 1 至 1000 之间的整数。')}</p>
 <div id="ledger">
 <p id="scenario"></p>
 <dl class="bridge" aria-live="polite">${[t('Profit through month 24', '24 个月累计利润'), t('Pending payouts', '待到账款项'), t('Cash after 24 months', '第 24 个月末现金余额')].map((s, i) => `<div><dt>${s}</dt><dd id="amount${i}"></dd></div>`).join('')}</dl>
 <p id="interpret"></p>
 <div class="next"><a id="openRow" href="${link('economics')}">${t('Edit all assumptions', '修改全部假设')}</a>
 <button type="button" id="permalink">${t('Copy case link', '复制案例链接')}</button>
 <span id="copied" role="status"></span></div>
 <input id="manualLink" readonly aria-label="${t('Case link', '案例链接')}" hidden>
 </div></section>`;
}
