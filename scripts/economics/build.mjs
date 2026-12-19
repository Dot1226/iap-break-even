import { origin, theme } from '../site/identity.mjs';
import { cells, table } from './data.mjs';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { project } from '../payback/model.mjs';
import { join } from 'node:path';

const repo = 'https://github.com/Dot1226/iap-break-even';
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const site = process.argv[2];
for (const zh of [false, true]) {
  const t = (en, cn) => (zh ? cn : en);
  const link = (name) => origin + name + '/' + t('', 'zh/');
  for (const slug of ['report', 'economics']) {
    const report = slug === 'report';
    const title =
      (report
        ? t('Subscription App Economics Report 2026', '2026 订阅应用回本报告')
        : t('App revenue, contribution LTV and runway calculator', 'App 商业化与现金储备')) +
      ' | IAP Break-Even';
    const intro = report
      ? t(
          'In 1,000 fictional plans, 712 recover their cash in two years with immediate payouts. With a two-month wait, only 583 do. Prices, acquisition and retention stay the same.',
          '同样的 1,000 组假设，立即到账时有 712 组能在两年内收回投入。推迟两个月到账，只剩 583 组。定价、获客和续订都没变。',
        )
      : t(
          'Set your subscription price and acquisition budget. See how much one subscriber contributes and when your cash reserve could run out.',
          '输入订阅价格和投放预算，看一位订阅用户能贡献多少钱，手上的现金能否撑到回本。',
        );
    const heading = report
      ? t('Can your app afford to wait for payouts?', '回款晚两个月，还能按时回本吗？')
      : t('How much cash will your app need?', '做一款订阅 App，要预留多少现金？');
    const url = origin + slug + '/';
    const html = `<!doctype html>
<html lang="${t('en', 'zh-CN')}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><meta name="description" content="${intro}">
<link rel="canonical" href="${link(slug)}">
<link rel="alternate" hreflang="en" href="${url}">
<link rel="alternate" hreflang="zh-CN" href="${url}zh/">
<meta property="og:title" content="${title}"><meta property="og:description" content="${intro}">
<meta property="og:image" content="${report ? link(slug) + 'chart.png' : origin + 'cover.png'}">
<meta name="twitter:card" content="summary_large_image">
<style>${read('layout.css')}</style></head><body>
<header><a id="language" href="${url + t('zh/', '')}">${t('中文', 'English')}</a></header>
<main><div class="hero"><h1>${heading}</h1><p>${intro}</p></div>
${report ? reportBody() : calculator()}
<footer class="next"><a href="${link(report ? 'economics' : 'report')}">${report ? t('Check your own cash reserve', '测算我的资金储备') : t('Read the 2026 report', '阅读 2026 回本报告')}</a>
<a href="${origin}?lang=${t('en', 'zh')}">${t('Full IAP model', '完整 IAP 测算台')}</a>
<a href="${repo}">${t('Save on GitHub with a star', '在 GitHub 上加星收藏')}</a></footer></main></body></html>`;
    const dir = join(site, slug, zh ? 'zh' : '');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), theme(html, slug, zh));
    if (report)
      copyFileSync(new URL(t('chart-en.png', 'chart-zh.png'), import.meta.url), join(dir, 'chart.png'));
    if (report && !zh) writeFileSync(join(dir, 'plans.csv'), table);
  }
  function reportBody() {
    const labels = [
      t('Payout delay', '延迟到账'),
      t('Standard cost', '基准服务成本'),
      t('Double cost', '双倍服务成本'),
    ];
    const bars = cells
      .slice(0, 5)
      .map(
        (cell, i) => `<div class="pair">
    <b>${i} ${t(i === 1 ? 'month' : 'months', '个月')}</b>
    ${[cell, cells[i + 5]].map((c) => `<span><i style="width:${c.recovered / 10}%"></i>${c.recovered}</span>`).join('')}</div>`,
      )
      .join('');
    return `<figure id="plot">
    <figcaption>IAP Break-Even &nbsp; / &nbsp; ${t('Subscription App Economics Report 2026', '2026 订阅应用回本报告')}</figcaption>
    <h2>${t('Cash recovered by month 24', '24 个月内收回投入的方案数')}</h2>
    <div class="pair legend">${labels.map((l) => '<strong>' + l + '</strong>').join('')}</div>${bars}
    <p>${t('Each bar represents 1,000 hypothetical plans. Counts are model outputs, not market estimates.', '每条横轴对应 1,000 组假设。数据来自模型计算，不代表行业回本率。')}</p>
    </figure>
    <div class="next"><a href="${origin}report/plans.csv" download>${t('Download 10,000 rows (CSV)', '下载 10,000 行数据（CSV）')}</a>
    <a href="chart.png" download>${t('Save chart', '保存图表')}</a><a href="${repo}/tree/main/scripts/economics">${t('Reproduce the results', '复算结果与源码')}</a></div>
    <article><h2>${t('Why 337 profitable plans still need cash', '为什么 337 组已实现单月盈利，却还没收回投入？')}</h2>
    <p>${t(
      'With standard costs and a two-month delay, 920 plans reach monthly operating break-even. Only 583 recover their initial investment and accumulated cash outflows by month 24. In the final two months, the business still pays for installs and service while the store holds the newest receipts.',
      '在基准服务成本、回款延迟两个月的条件下，920 组方案能做到单月收支平衡或盈利，只有 583 组在第 24 个月末收回全部投入。最后两个月的收入仍在平台账上，投放和服务费用却要照付。',
    )}</p>
    <h2>${t('What if serving a subscriber costs twice as much?', '如果每位订阅用户的服务成本翻倍呢？')}</h2>
    <p>${t('At the same two-month delay, the count falls from 583 to 389. For an AI app, try replacing the average service cost with the cost of a heavy user. Keep the payout delay fixed so you can isolate the effect.', '保持两个月的回款周期不变，能回本的方案从 583 组降至 389 组。做 AI 应用时，可以把平均推理成本换成重度用户的成本，单独看这个变化会吃掉多少利润。')}</p>
    <h2>${t('How to read the data', '如何使用这份数据')}</h2><p>${t('Ten fictional profiles each vary churn, price and conversion across 100 combinations. Every plan runs at five payout delays and two service costs per active subscriber. Compare matching case_id values. A recovery month must hold through month 24. An empty month means the target was not reached in that window. All amounts are USD.', '10 个虚构应用原型，各取 100 组流失率、价格和转化率组合。每组再测试 5 种回款周期和 2 档活跃订阅用户服务成本。按 case_id 配对比较。回本后须持续到第 24 个月都不再为负，月份留空表示期内没达到。金额单位为美元。')}</p>
    <p>${t('This monthly model assumes constant new installs and immediate costs. It excludes taxes, refunds and annual plans. The grid gives each case equal weight, so the counts cannot predict the odds of success for a real app.', '按月付费，每月新增安装量固定，成本当月支付，未纳入税费、退款和年付。每组假设权重相同，不能据此推断真实产品的成功概率。')}</p>
    <a href="${link('study')}">${t('Explore the original 1,000 plans', '查看原始 1,000 组方案')}</a></article>`;
  }
  function calculator() {
    const fields = [
      ['Monthly installs', '月新增安装', 500, 10000000, 1],
      ['Cost per install', '每次安装成本', 2],
      ['Paid conversion %', '安装付费率 %', 6, 100],
      ['Monthly price', '月订阅价格', 9.99],
      ['Monthly churn %', '月流失率 %', 10, 100],
      ['Store fee %', '平台费率 %', 15, 100],
      ['Service incl. AI / payer / mo', '每人每月服务成本（含 AI）', 1],
      ['Monthly overhead', '月固定开支', 200],
      ['Upfront investment', '前期投入', 2000],
      ['Payout delay (mo)', '到账延迟（月）', 2, 24, 1],
      ['Starting cash incl. investment', '启动资金（含前期投入）', 8000],
    ];
    return `<section class="sheet"><form id="assumptions">
      <h2>${t('Monthly plan in USD', '月订阅方案 · 美元')}</h2>
      ${fields.map(([en, cn, v, max = 100000000, step = 'any']) => `<label>${t(en, cn)}<input type="number" required min="0" max="${max}" step="${step}" value="${v}"></label>`).join('')}
      <button type="reset">${t('Reset', '还原示例')}</button></form>
      <section class="result"><h2>${t('Cash outlook over 24 months', '未来 24 个月的资金需求')}</h2><output id="peak"></output><p id="status" aria-live="polite"></p>
      <dl>${['Cash payback|现金回本', 'Gross sales in month 12|第 12 个月订阅流水', 'Contribution margin|贡献毛利率', '24-month contribution LTV|24 个月贡献 LTV', 'Cost per new payer|每位付费用户获客成本'].map((s, i) => `<div><dt>${s.split('|')[+zh]}</dt><dd id="m${i}"></dd></div>`).join('')}</dl>
      <label><input type="checkbox" id="opt"> ${t('Include funding, payback and margin in a PNG. Inputs and notes stay private.', '允许将资金需求、回本时间和贡献毛利率写入 PNG，不含输入与笔记。')}</label>
      <button type="button" id="save" disabled>${t('Download result card', '下载结果图')}</button></section></section>
      <details><summary>${t('Formulas and limits', '公式与适用范围')}</summary>
      <p>${t('Peak funding is the largest cumulative shortfall before starting cash, including setup. Sales are before fees. Margin equals price after fees less service cost, divided by gross price. Contribution LTV sums that dollar contribution over the first 24 months weighted by survival. Both exclude overhead and ads. Acquisition cost divides CPI by paid conversion. No refunds, taxes, trials or annual billing.', '所需资金为计入前期投入、未抵扣启动资金时的最大累计缺口。流水未扣手续费。贡献毛利率等于扣平台费和服务成本后的金额除以原价。贡献 LTV 按留存概率加总单个用户前 24 个月的贡献金额。两者均未扣固定开支与广告费。付费获客成本为单次安装成本除以付费率。未纳入退款、税费、试用及年付。')}</p></details>
      <details><summary>${t('Business model canvas · print or save as PDF', '商业模式画布 · 打印或存为 PDF')}</summary><p>${t('Notes clear on reload. Print before leaving.', '笔记仅保留在当前页面，刷新前请先打印。')}</p>
      <div class="canvas">${['Customers|客户细分', 'Value proposition|价值主张', 'Channels|渠道', 'Customer relationships|客户关系', 'Revenue streams|收入来源', 'Resources|核心资源', 'Activities|关键活动', 'Partners|合作伙伴', 'Cost structure|成本结构'].map((l) => `<label>${l.split('|')[+zh]}<textarea rows="3" maxlength="180"></textarea></label>`).join('')}</div>
      <button id="print">${t('Print this plan', '打印方案')}</button></details>
      <script>(()=>{const zh=${zh}; ${project.toString()}
      ${read('calculator.js')}
      })()</script>`;
  }
}
