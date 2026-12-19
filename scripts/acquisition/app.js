const $ = (id) => document.getElementById(id),
  pick = (zh, en) => (english ? en : zh);
let english = document.documentElement.lang === 'en',
  summary = '';
const items = [
  ['期望回本期限', 'Cash deadline', 12],
  ['每月付费安装量', 'Paid installs / month', 500, 1, 1000000, 1],
  ['月订阅费 ($)', 'Price / month ($)', 9.99, 0, 10000, 0.01],
  ['安装转付费 (%)', 'Install to paid (%)', 6, 0, 100, 0.01],
  ['月流失率 (%)', 'Monthly churn (%)', 10, 0, 100, 0.01],
  ['回款延迟 (月)', 'Payout lag (mo)', 1, 0, 24, 1],
  ['商店抽成 (%)', 'Store fee (%)', 15, 0, 100, 0.01],
  ['月服务费 / 订户 ($)', 'Service / payer ($)', 1, 0, 10000, 0.01],
  ['月固定成本 ($)', 'Fixed / month ($)', 200, 0, 10000000, 0.01],
  ['初始投入 ($)', 'Build cost ($)', 2000, 0, 10000000, 0.01],
];
const terms = [6, 12, 18, 24];
items.forEach(([zh, en, v, min, max, step], k) => {
  const e = document.createElement('label');
  e.innerHTML =
    '<span data-zh="' +
    zh +
    '" data-en="' +
    en +
    '"></span>' +
    (k
      ? '<input required id="x' +
        k +
        '" type="number" min="' +
        min +
        '" max="' +
        max +
        '" step="' +
        step +
        '" value="' +
        v +
        '">'
      : '<select id="x0">' +
        terms
          .map(
            (n) =>
              '<option value="' +
              n +
              '" ' +
              (n === 12 ? 'selected' : '') +
              ' data-zh="' +
              n +
              ' 个月" data-en="' +
              n +
              ' months"></option>',
          )
          .join('') +
        '</select>');
  $(k < 6 ? 'base' : 'extra').append(e);
});
const usd = (c) =>
  '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function draw() {
  $('cliff').textContent = '';
  $('fallback').hidden = true;
  $('plot').replaceChildren();
  summary = '';
  const args = items.map((_, k) => Number($('x' + k).value)),
    [n, vol] = args;
  $('target').textContent = pick(n + ' 个月内回本', 'Cash back by month ' + n);
  $('copy').textContent = pick('复制试算摘要', 'Copy result');
  const ok = $('f').checkValidity();
  $('copy').hidden = !ok;
  if (!ok) {
    $('big').textContent = '—';
    $('budget').textContent = pick(
      '请检查标记的数字，包括成本选项。',
      'Check the highlighted values, including costs.',
    );
    $('note').textContent = '';
    return;
  }
  const caps = terms.map((t) => calculate(t, ...args.slice(1))),
    max = Math.max(...caps, 1),
    cap = caps[terms.indexOf(n)];
  $('big').textContent = cap === null ? '—' : usd(cap);
  $('big').classList.toggle('long', cap >= 100000);
  $('budget').textContent =
    cap === null
      ? pick('即使获客免费，也无法按期回本。', 'Even free installs miss this deadline.')
      : pick('对应月投放上限 ', 'Monthly ad budget up to ') + usd(cap * vol);
  terms.forEach((t, i) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.setAttribute('aria-pressed', String(t === n));
    el.innerHTML =
      '<span>' +
      t +
      pick(' 个月', ' mo') +
      '</span><i><span style="width:' +
      (caps[i] / max) * 100 +
      '%"></span></i><b>' +
      (caps[i] === null ? '—' : usd(caps[i])) +
      '</b>';
    el.onclick = () => {
      $('x0').value = t;
      draw();
      $('plot').children[i].focus({ preventScroll: true });
    };
    $('plot').append(el);
  });
  $('note').textContent = pick(
    '上限按美分向下取整，要求从目标月到第 24 个月现金余额均不为负。横线表示无法达标。',
    'Rounded down to cents. Cash must stay nonnegative through month 24 after the deadline. A dash means the target is out of reach.',
  );
  const [, , price, conv, churn, lag, fee, unit, fixed, build] = args;
  if (cap !== null) {
    const balance = (c) =>
      project([vol, c / 100, conv, price, churn, fee, unit, fixed, build, lag]).rows[n - 1].cash;
    const delta = balance(cap + 1);
    const signed = (x) => (x < -0.005 ? '−' : '+') + usd(Math.abs(Math.round(x * 100)));
    $('cliff').textContent =
      delta < -0.005
        ? pick(
            '每次安装多花 $0.01，第 ' +
              n +
              ' 月末现金从 ' +
              signed(balance(cap)) +
              ' 变成 ' +
              signed(delta) +
              '。',
            'Add $0.01 per install and month ' +
              n +
              ' cash falls from ' +
              signed(balance(cap)) +
              ' to\u00a0' +
              signed(delta) +
              '.',
          )
        : pick(
            '每次安装再多花 $0.01，便无法持续达标。',
            'One cent more per install breaks the sustained payback target.',
          );
  }
  summary =
    pick(
      '月订阅模拟 · ' + n + ' 个月内现金回本 · ',
      'Monthly plan simulation · cash back by month ' + n + ' · ',
    ) +
    (cap === null
      ? $('budget').textContent
      : pick('每次安装成本上限 ', 'Maximum cost per install ') + usd(cap)) +
    '\n' +
    $('cliff').textContent +
    '\nhttps://github.com/Dot1226/iap-break-even';
}
function localize() {
  document.documentElement.lang = english ? 'en' : 'zh';
  $('lang').textContent = pick('English', '中文');
  document.querySelectorAll('[data-zh]').forEach((e) => (e.textContent = pick(e.dataset.zh, e.dataset.en)));
  for (const a of document.querySelectorAll('.mast nav a')) {
    const u = new URL(a.href);
    if (u.searchParams.has('lang')) u.searchParams.set('lang', english ? 'en' : 'zh');
    else if (u.pathname.includes('/tokens/')) u.pathname = u.pathname.replace(/tokens\/(en\/)?$/, english ? 'tokens/en/' : 'tokens/');
    else u.pathname = u.pathname.replace(/(zh\/)?$/, english ? '' : 'zh/');
    a.href = u.href;
  }
  $('watch').href = 'https://dot1226.github.io/iap-break-even/cpi/' + (english ? '' : 'zh/') + 'demo.mp4';
  reportImport();
  document.title = pick('App 获客成本上限计算器 · IAP 商业模型', 'Subscription app CPI calculator with RevenueCat CSV import') + ' | IAP Break-Even';
  $('full').href = 'https://dot1226.github.io/iap-break-even/?lang=' + document.documentElement.lang;
  draw();
}
$('lang').onclick = () => {
  english = !english;
  localize();
};
$('f').oninput = draw;
$('f').onreset = () => setTimeout(draw, 0);
$('f').onsubmit = (e) => e.preventDefault();
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(summary);
    $('copy').textContent = pick('已复制', 'Copied');
  } catch {
    $('fallback').value = summary;
    $('fallback').hidden = false;
    $('fallback').select();
  }
};
