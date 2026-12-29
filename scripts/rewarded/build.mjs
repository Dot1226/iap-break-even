import { readFileSync } from 'node:fs';
import { fields, evaluateCohort } from './model.mjs';
import { theme, origin } from '../site/identity.mjs';

function render(x, zh) {
  const t = (en, cn) => (zh ? cn : en);
  const f = (v) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const usd = (v) =>
    v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
  const { pack, target, observed, flat, scenarios, selected } = evaluateCohort(x);
  const gap = 1000 * (selected.ads - pack);
  const need =
    target === null ? t('No ad revenue', '广告收入为零') : t(f(target) + ' days', f(target) + ' 天');
  const next =
    target === null
      ? t('Check the eCPM and paid impression rate.', '请检查千次展示净收入与有效展示率。')
      : target <= observed
        ? t('The first 14 days already cover the target.', '前 14 天已达到目标。')
        : target > observed + 351
          ? t('Even one action every remaining day falls short.', '即使余下每天都完成一次也无法追平。')
          : t(
              'Over the remaining 351 days, average ' +
                f(((target - observed) / 351) * 100) +
                '% of original installs must complete the action daily.',
              '余下 351 天，平均每天需有最初安装用户的 ' +
                f(((target - observed) / 351) * 100) +
                '% 完成一次。',
            );
  const cap = Math.max(pack, ...scenarios.map((s) => s.ads), 0.000001);
  const verdict =
    Math.abs(gap) < 1e-9
      ? t('Equal proceeds', '两者持平')
      : gap > 0
        ? t('Ads lead by ', '广告领先 ') + usd(gap)
        : t('The pack leads by ', '付费包领先 ') + usd(-gap);
  const bar = (name, amount, pick) =>
    '<div class="bar ' +
    (pick ? 'picked' : '') +
    '"><span>' +
    name +
    '</span><b>' +
    usd(amount * 1000) +
    '</b><div><i style="width:' +
    (amount / cap) * 100 +
    '%"></i></div></div>';
  return `<div role="status"><small>${t('Ad break-even per install in year one', '首年每次安装的广告持平门槛')}</small><strong class="target">${need}</strong><p>${next}</p></div>
 <h2>${t('Net revenue per 1,000 installs', '每千次安装净收入')}</h2>
 ${bar(t('Paid pack', '付费包'), pack, false)}
 ${scenarios.map((s) => bar(t(f(s.weeks) + ' week half-life', '半衰期 ' + f(s.weeks) + ' 周'), s.ads, s.weeks === x.halfLife)).join('')}
 <p class="verdict"><b>${verdict}</b><br>${t('At the selected half-life of ' + f(x.halfLife) + ' weeks, expect ' + f(selected.days) + ' days per install.', '按选定的 ' + f(x.halfLife) + ' 周半衰期计算，每次安装预计贡献 ' + f(selected.days) + ' 个完成日。')}</p>
 <p>${t('Holding week 2 flat would give ' + f(flat) + ' days. The bars test alternative assumptions, not confidence intervals.', '若一直保持第 2 周水平，则为 ' + f(flat) + ' 天。图中各项代表不同假设，不代表统计置信区间。')}</p>`;
}

function connect(zh) {
  const form = document.querySelector('form'),
    out = document.getElementById('outcome'),
    csv = document.getElementById('csv');
  let blob;
  function update() {
    const ok = form.checkValidity();
    out.hidden = csv.hidden = !ok;
    document.getElementById('error').hidden = ok;
    if (blob) URL.revokeObjectURL(blob);
    if (!ok) return;
    const x = Object.fromEntries([...form.querySelectorAll('input')].map((i) => [i.name, i.valueAsNumber]));
    out.innerHTML = render(x, zh);
    const r = evaluateCohort(x);
    const data = [
      [
        ...Object.keys(x),
        'scenario_weeks',
        'days_per_install',
        'ad_usd_per_1000',
        'pack_usd_per_1000',
        'required_days_per_install',
      ],
      ...r.scenarios.map((s) => [
        ...Object.values(x),
        s.weeks,
        s.days,
        s.ads * 1000,
        r.pack * 1000,
        r.target ?? 'NA',
      ]),
    ];
    blob = URL.createObjectURL(
      new Blob([data.map((row) => row.join(',')).join('\r\n')], { type: 'text/csv' }),
    );
    csv.href = blob;
  }
  form.addEventListener('input', update);
  form.addEventListener('reset', () => requestAnimationFrame(update));
  form.onsubmit = (e) => e.preventDefault();
  form.querySelector('fieldset').disabled = false;
  update();
}
export function rewarded(zh) {
  const t = (en, cn) => (zh ? cn : en),
    base = origin + 'rewarded-ads/',
    url = base + t('', 'zh/');
  const title = t(
    'Rewarded ads vs in-app purchases calculator | IAP Break-Even',
    '激励广告与内购收入测算 | IAP Break-Even',
  );
  const desc = t(
    'Estimate how many active days rewarded ads need to match a paid pack. Use two weeks of cohort data to test first-year revenue under different retention assumptions.',
    '用前两周的用户数据，计算激励广告追平一次性内购需要的活跃天数，对比不同留存假设下的首年收入。',
  );
  const defaults = Object.fromEntries(fields.map(([k, v]) => [k, v]));
  const style = readFileSync(new URL('style.css', import.meta.url), 'utf8');
  const repo = 'https://github.com/Dot1226/iap-break-even';
  return theme(
    `<!doctype html><html lang="${t('en', 'zh-CN')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
 <title>${title}</title><meta name="description" content="${desc}"><meta property="og:title" content="${title}">
 <link rel="canonical" href="${url}"><link rel="alternate" hreflang="en" href="${base}"><link rel="alternate" hreflang="zh-Hans" href="${base}zh/">
 <meta property="og:image" content="${base}card.png"><style>${style}</style></head><body>
 <header><a id="lang" href="${base + t('zh/', '')}">${t('中文', 'English')}</a></header><main>
 <div class="intro"><h1>${t('Rewarded ads or a paid pack?', '激励广告还是付费解锁？')}</h1>
 <p>${t('How many days must people come back for ads to match a one-time purchase?', '用户要回来多少天，广告收入才能追平一次性内购？')}</p></div>
 <div class="grid"><form><h2>${t('First 14 days', '前 14 天')}</h2>
 <p>${t('Count at most one completed action per day, such as solving a daily puzzle. Divide each week’s total by all original installs, including people who never returned.', '以每日解谜为例，每人每天最多计一次完成。将每周完成总次数除以最初的全部安装量，包括没有回来的用户。')}</p>
 <fieldset disabled>${[5, 6, 7, 0, 1, 2, 3, 4]
   .map((i) => {
     const [k, v, max, en, cn] = fields[i];
     return (
       (i === 0 ? '<h2>' + t('Revenue assumptions', '收入假设') + '</h2>' : '') +
       `<label>${t(en, cn)}<input type="number" step="any" min="${i === 7 ? 0.01 : 0}" max="${max}" name="${k}" value="${v}" required></label>` +
       (i === 7
         ? '<small>' +
           t(
             'After week 2, how long until weekly activity halves? Test several values.',
             '第 2 周后，每周完成量减半需要多久？可修改假设对比。',
           ) +
           '</small>'
         : '')
     );
   })
   .join('')}</fieldset>
 <p id="error" role="alert" hidden>${t('Check the highlighted fields. Each week allows 0–7 days.', '请检查标记的输入，每周允许 0 至 7 天。')}</p>
 <noscript>${t('Static example. Enable JavaScript to edit.', '开启 JavaScript 后可修改参数。')}</noscript>
 <div class="actions"><a id="csv" hidden download="rewarded-ads.csv">${t('Download CSV', '下载 CSV')}</a><button type="reset">${t('Reset', '重置')}</button></div>
 <small>${t('Fictional inputs. CSV includes your assumptions. Calculations stay in this tab.', '默认为虚构数据。只在本页计算，CSV 包含输入参数。')}</small></form>
 <section id="outcome">${render(defaults, zh)}</section></div>
 <article><h2>${t('What can two weeks tell you?', '两周数据能告诉你什么？')}</h2>
 <p>${t('In the example, 3% of installs buy a $2 pack with no fee. That earns $60 per 1,000 installs. At $5 net eCPM, one paid impression per five solves earns $0.001 per solve. Ads need 60 solves per install, including zeroes.', '虚构示例中，3% 的用户购买 2 美元的内容包，不计抽成，每千次安装收入 60 美元。千次展示净收入为 5 美元，每完成五次产生一次有效展示，每次完成贡献 0.001 美元，平均每次安装需完成 60 次才能持平。')}</p>
 <p>${t('The first two weeks establish the activity already earned. They cannot identify long-term retention. Replace the half-life with evidence from mature cohorts. Recheck at days 28 and 56, using the original denominator. If ad exposure changes return rates, compare randomized groups.', '前两周能确定已完成的次数，无法确定长期留存。用成熟用户群的数据校准半衰期，在第 28 天和第 56 天沿用原分母复核。如果广告会影响回访，需比较随机分组结果。')}</p>
 <p>${t('Use net ad revenue divided by paid impressions, multiplied by 1,000. Weight time periods by actual impressions. This compares alternative year-one proceeds before operating costs, not profit or cash payback.', '千次展示净收入等于广告净收入除以有效展示量再乘 1,000。跨时段按实际展示量加权。此处比较不同方案扣除运营成本前的首年收入，未计算利润和现金回本。')}</p>
 <p><a href="${repo}/blob/main/docs/REWARDED-ADS.md">${t('Get the formulas and reusable cohort model on GitHub', '在 GitHub 查看公式与可复用模型')}</a></p>
 <p><a href="${repo}#readme">${t('Star IAP Break-Even to revisit the model', '在 GitHub 收藏完整商业模型')}</a>　<a href="${origin}iap-calculator/${t('', 'zh/')}">${t('Compare subscriptions', '比较订阅方案')}</a></p></article></main>
 <script>(()=>{const fields=${JSON.stringify(fields)}; ${evaluateCohort.toString()} ${render.toString()} (${connect.toString()})(${zh});})();</script></body></html>`,
    'rewarded-ads',
    zh,
  );
}
