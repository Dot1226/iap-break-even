import { readFileSync } from 'node:fs';
import { compare, inputs, crossover } from './iap-model.mjs';
import { origin, theme } from './identity.mjs';
import { shareCard, setupShare } from './iap-share.mjs';
import { updated } from './metadata.mjs';

// The builder and the browser use the same arithmetic and formatting.
// Only formatted numbers and fixed labels enter the markup.
function results(x, zh) {
  const { rows, spend, months, target } = compare(x);
  const t = (en, cn) => (zh ? cn : en);
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const money = (n) => dollars.format(Math.abs(n) < 0.005 ? 0 : n);
  const scale = Math.max(spend, ...rows.map((row) => row.net)) || 1;
  const labels = zh ? ['月订阅', '一次买断', '广告'] : ['Subscription', 'One-time purchase', 'Ads'];
  const lines = rows
    .map(
      ({ net, balance }, i) =>
        `<div class="route"><div class="amounts"><b>${labels[i]}</b><span>${money(net)}</span><strong>${money(balance)}</strong></div>
      <div class="track" aria-hidden="true"><i style="transform:scaleX(${net / scale})"></i><span style="left:${(spend / scale) * 100}%"></span></div></div>`,
    )
    .join('');
  const point = crossover(x);
  const threshold =
    point === null
      ? ''
      : '<p><b>' +
        t(
          `Subscription and one-time revenue match at about ${point.toFixed(2)}% monthly churn.`,
          `月流失率约为 ${point.toFixed(2)}% 时，订阅和买断的首年净收入相同。`,
        ) +
        '</b></p>';
  const needed =
    target === null
      ? t('At zero eCPM, more ad views bring in no revenue.', '千次展示收入为零，增加展示量也不会产生广告收入。')
      : t(
          `To match the higher IAP proceeds, ads need ${target.toLocaleString('en-US', { maximumFractionDigits: 2 })} views per install on average.`,
          `要赶上两种内购中较高的净收入，广告方案平均每次安装需要 ${target.toLocaleString('en-US', { maximumFractionDigits: 2 })} 次展示。`,
        );
  return `<h2>${t('First-year comparison', '首年收入对比')}</h2>
    <p class="legend">${t('Acquisition spend', '获客总支出')} <b>${money(spend)}</b></p>
    <div class="amounts headings"><span>${t('Model', '模式')}</span><span>${t('Net revenue', '净收入')}</span><span>${t('After acquisition', '扣除获客费后')}</span></div>
    ${lines}${threshold}<p class="insight">${needed}</p>
    <p>${t(
      `Each subscriber pays for an expected ${months.toFixed(2)} months in year one. Operating costs are excluded.`,
      `每位订阅用户首年预计付费 ${months.toFixed(2)} 个月。以上结果尚未扣除运营成本。`,
    )}</p>`;
}

function connect(zh) {
  const form = document.querySelector('#plan');
  const result = document.querySelector('#proceeds');
  const share = setupShare(zh);
  for (const group of form.querySelectorAll('fieldset')) group.disabled = false;
  form.querySelector('button').disabled = false;
  const fields = [...form.querySelectorAll('input')];
  const other = document.querySelector('#language');
  const languageURL = other.href;
  const preset = new URLSearchParams(location.hash.slice(1));
  for (const input of fields) {
    const value = preset.get(input.name);
    if (value !== null && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) {
      input.value = value;
      if (!input.validity.valid) input.value = input.defaultValue;
    }
  }
  function update() {
    const invalid = fields.find((field) => !field.validity.valid);
    const warning = document.querySelector('#problem');
    result.hidden = Boolean(invalid);
    for (const link of document.querySelectorAll('a[href="#proceeds"]')) link.hidden = Boolean(invalid);
    other.href = languageURL;
    for (const input of fields) input.setAttribute('aria-invalid', String(!input.validity.valid));
    if (invalid) {
      share(null);
      warning.textContent =
        (zh ? '请检查' : 'Check ') +
        invalid.labels[0].firstElementChild.textContent +
        (zh ? '，范围为 ' : ' (') +
        invalid.min +
        '–' +
        invalid.max +
        (zh ? '。' : ').') +
        (invalid.validity.stepMismatch ? (zh ? ' 安装量须为整数。' : ' Use a whole install count.') : '');
      return;
    }
    warning.textContent = '';
    const x = Object.fromEntries(fields.map((el) => [el.name, el.valueAsNumber]));
    result.innerHTML = results(x, zh);
    // The other language receives only changed values, via a local fragment.
    const changes = new URLSearchParams(
      fields.filter((el) => +el.value !== +el.defaultValue).map((el) => [el.name, String(el.valueAsNumber)]),
    );
    share(x, changes.toString());
    if (changes.size) other.hash = changes.toString();
  }
  form.oninput = update;
  form.onsubmit = (e) => e.preventDefault();
  form.onreset = (event) => {
    event.preventDefault();
    for (const input of fields) input.value = input.defaultValue;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    update();
  };
  update();
}

export function calculator(zh) {
  const t = (en, cn) => (zh ? cn : en);
  const url = origin + 'iap-calculator/';
  const canonical = url + t('', 'zh/');
  const title = t('IAP Revenue Calculator for Apps', 'IAP 收入计算器｜内购与广告') + ' | IAP Break-Even';
  const description = t(
    'Compare subscription, one-time purchase and ad revenue after acquisition costs. Find the monthly churn rate where a one-time purchase matches a subscription.',
    '用同一批新增用户比较月订阅、一次买断和广告的首年净收入。调整定价和转化率，找到订阅与买断收入持平的月流失率。',
  );
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: t('IAP Revenue Calculator', 'IAP 收入计算器'),
    url: canonical,
    description,
    inLanguage: t('en', 'zh-CN'),
    dateModified: updated['iap-calculator'],
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  };
  const group = (label, start, end) =>
    `<fieldset disabled><legend>${label}</legend>` +
    inputs
      .slice(start, end)
      .map(
        ([key, en, cn, value, min, max]) =>
          `<label><span>${t(en, cn)}</span><input name="${key}" type="number" inputmode="${key === 'installs' ? 'numeric' : 'decimal'}" min="${min}" max="${max}" step="${key === 'installs' ? 1 : 'any'}" value="${value}" required></label>`,
      )
      .join('') +
    '</fieldset>';
  const defaults = Object.fromEntries(inputs.map(([key, , , v]) => [key, v]));
  const link = (slug) => origin + slug + t('/', '/zh/');
  const page = `<!doctype html>
<html lang="${t('en', 'zh-CN')}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="description" content="${description}">
<link rel="canonical" href="${canonical}">
<link rel="alternate" hreflang="en" href="${url}">
<link rel="alternate" hreflang="zh-Hans" href="${url}zh/">
<link rel="alternate" hreflang="x-default" href="${url}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}">
<meta property="og:description" content="${description}"><meta property="og:url" content="${canonical}">
<meta property="og:image" content="${origin}${t('iap-calculator/churn.png', 'cover.png')}"><meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(schema)}</script>
<style>${readFileSync(new URL('iap.css', import.meta.url), 'utf8')}</style></head>
<body><header><a id="language" href="${url + t('zh/', '')}">${t('中文', 'English')}</a></header>
<main><div class="banner"><h1>${schema.name}</h1>
<p>${t('Compare subscriptions, one-time purchases and ads for the same group of installs.', '同一批新增用户，月订阅、买断和广告哪种方式能留下更多收入？')}</p></div>
<noscript>${t('The example below is fixed. Enable JavaScript to edit it.', '当前为静态算例，开启 JavaScript 后可以调整参数。')}</noscript>
<nav class="jump-links"><a href="#plan">${t('Edit assumptions', '调整参数')}</a><a href="#proceeds">${t('View results', '查看结果')}</a></nav>
<div class="comparison">
<form id="plan" autocomplete="off"><div class="bar"><h2>${t('Example in USD', '示例参数（美元）')}</h2><button disabled type="reset">${t('Reset', '重置')}</button></div>
${group(t('Acquisition and store', '用户与商店'), 0, 3)}
${group(t('Monthly subscription', '月订阅'), 3, 6)}
${group(t('One-time purchase', '一次买断'), 6, 8)}
${group(t('Ad-supported access', '广告变现'), 8, 10)}
<p id="problem" role="alert"></p><a class="back" href="#proceeds">${t('View results', '查看结果')}</a></form>
<div><section id="proceeds" aria-live="polite" aria-atomic="true">${results(defaults, zh)}</section>
<div class="share-row">
<button type="button" id="share-open" aria-haspopup="dialog" hidden>${t('Share comparison', '分享对比结果')}</button>
<a href="https://github.com/Dot1226/iap-break-even" target="_blank" rel="noopener">${t('Star on GitHub', '在 GitHub 收藏')}</a>
<a href="https://github.com/Dot1226/iap-break-even/issues/1">${t('Suggest a case', '提交案例')}</a>
</div></div>
</div>
<dialog id="share-panel" aria-labelledby="share-title">
<form class="bar" method="dialog"><h2 id="share-title">${t('Share comparison', '分享对比结果')}</h2><button autofocus>${t('Close', '关闭')}</button></form>
<canvas width="1440" height="756" aria-label="${t('Preview of the three ranked models', '三种商业模式的排序预览')}"></canvas>
<label><input type="checkbox" autocomplete="off">${t('Show amounts and include inputs in links', '图片显示金额，链接包含输入参数')}</label>
<p>${t('By default the image shows ranks only and links open the original example. With inputs included, anyone with the link can read your assumptions.', '默认图片仅显示排名，链接打开原始示例。勾选后，获得链接的人都能查看你的参数。')}</p>
<div class="share-tools">
<button type="button" id="save-png">${t('Save PNG', '保存图片')}</button>
<button type="button" id="copy-url">${t('Copy link', '复制链接')}</button>
<button type="button" id="copy-embed">${t('Copy embed', '复制嵌入代码')}</button>
<a id="post-x" target="_blank" rel="noopener noreferrer">X ↗</a>
<a id="post-in" target="_blank" rel="noopener noreferrer">LinkedIn ↗</a>
</div>
<p role="status"></p><textarea hidden readonly aria-label="${t('Copy manually', '手动复制')}"></textarea>
</dialog>
<section class="notes">
<h2>${t('How is IAP revenue calculated?', 'IAP 收入怎么算？')}</h2>
<div><p>${t('In-app purchases (IAP) include both recurring subscriptions and one-time purchases. This example compares three separate ways to monetize one cohort over 12 months. All inputs are fictional.', '应用内购买（IAP）包括订阅和一次性解锁。这里用一组虚构参数，分别计算同一批用户在三种独立方案下的首年收入，各方案不叠加。')}</p>
<h3>${t('Subscription vs. one-time purchase', '订阅与买断')}</h3>
<p>${t('For either sale, multiply installs by paid conversion, price and the share kept after the store fee. For subscriptions, multiply again by expected paid months. Everyone who converts pays in month one. Each following month retains the previous month’s subscribers less churn.', '两种内购都先用安装量乘以付费率、价格和扣除抽成后的到手比例。订阅还要乘以预计付费月数。订阅用户首月即付费，之后每月按上月订阅人数扣除流失用户。')}</p>
<p>${t('In the default example, 60 subscribers pay $5 each in month one. At 10% churn, 54 renew in month two. Over 12 months the cohort generates $1,829.80 after fees. If 70 people pay $29 once, the app receives $1,725.50.', '按默认值，首月 60 人各付 5 美元，月流失率为 10%，次月剩 54 人续订。首年扣除抽成后共得 1,829.80 美元。若改成 29 美元买断、70 人购买，到手 1,725.50 美元。')}</p>
<p>${t('Try raising monthly churn from 10% to 12%. The subscription balance falls from $329.80 to $166.70 while the one-time balance stays at $225.50.', '将月流失率从 10% 调到 12%，订阅扣除获客费后的余额从 329.80 美元降到 166.70 美元，买断仍为 225.50 美元。')} <a href="https://github.com/Dot1226/iap-break-even/blob/main/docs/PRICING.md">${t('Reproduce the calculation', '查看复算过程')}</a></p>
<h3>${t('IAP vs. ads', '内购与广告')}</h3>
<p>${t('Multiply installs by first-year ad impressions per install and net eCPM, then divide by 1,000. Net eCPM is what you receive per thousand impressions. At $8, the example needs about 229 views per install to match subscriptions.', '安装量乘以每次安装首年带来的展示次数，再乘以每千次展示的净收入（eCPM），除以 1,000。按示例的 8 美元 eCPM，每次安装平均需约 229 次展示才能追平订阅。')}</p>
<p><a href="${origin}rewarded-ads/${t('','zh/')}">${t('Use 14 days of activity to compare rewarded ads with a paid pack','用前 14 天的活跃数据比较激励广告和付费包')}</a></p>
<h3>${t('When does this become profit?', '这些钱都算利润吗？')}</h3>
<p>${t('The last column deducts acquisition spend once. Before estimating profit, account for refunds, tax, development, hosting and ongoing service costs. Providing lifetime access may incur costs long after year one.', '最后一列只在净收入上扣除一次获客费用。估算利润时还需考虑退款、税费、开发、服务器和履约成本。买断用户在首年之后仍可能产生服务成本。')}</p>
<p><a href="${link('economics')}">${t('Estimate subscriber margins and cash needs', '测算订阅毛利与现金需求')}</a>　<a href="${link('payback')}">${t('Check cash payback', '计算现金回本周期')}</a></p>
</div></section>
<footer><a href="${origin}app-monetization/${t('en/', '')}">${t('App monetization guide', 'App 商业化指南')}</a>
<a href="${link('lab')}">${t('Pricing lab', '定价实验')}</a>
<a href="${origin}tokens/${t('en/', '')}">${t('AI usage costs', 'AI 用量成本')}</a>
<a href="${link('report')}">${t('Research and CSV', '研究与数据')}</a>
<a href="https://github.com/Dot1226/iap-break-even/blob/main/scripts/site/iap-model.mjs">${t('Source on GitHub', '查看计算源码')}</a></footer></main>
<script>(() => {${compare.toString()}\n${crossover.toString()}\n${shareCard.toString()}\n${setupShare.toString()}\n${results.toString()}\n(${connect.toString()})(${zh})})();</script></body></html>`;
  return theme(page, 'iap-calculator', zh);
}
