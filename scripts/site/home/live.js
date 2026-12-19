const root = document.getElementById('front');
if (!root) return;
if (!document.documentElement.classList.contains('is-home') && document.getElementById('root')) {
  root.remove();
  return;
}
const el = (id) => root.querySelector('#' + id);
let en = !navigator.language.startsWith('zh');
try {
  const lang = localStorage.getItem('iap-language');
  if (lang) en = lang === 'en';
} catch {}
const pick = (zh, us) => (en ? us : zh);
const bid = el('bid'),
  money = (n) => '$' + Math.round(Math.abs(n)).toLocaleString('en-US');
const render = () => {
  const valid = bid.value !== '' && bid.validity.valid;
  const args = [500, valid ? bid.valueAsNumber : 2, 6, 9.99, 10, 15, 1, 200, 2000, 1];
  const { milestones, rows, funding } = project(args),
    cash = rows[23].cash;
  const results = [
    ...milestones.map((m) => (m ? pick('第 ' + m + ' 个月', 'Month ' + m) : pick('未达到', '> 24 mo'))),
    money(funding),
    (cash < 0 ? '−' : '+') + money(cash),
  ];
  root.querySelectorAll('.readout dd').forEach((dd, i) => (dd.textContent = valid ? results[i] : '—'));
  if (valid) el('details').href = './payback/' + pick('zh/', '') + '#v1=' + args.join(',');
  else el('details').removeAttribute('href');
  bid.setAttribute('aria-invalid', String(!valid));
  el('details').setAttribute('aria-disabled', String(!valid));
};
el('details').onclick = (e) => {
  if (!bid.reportValidity() || !bid.value) e.preventDefault();
};
bid.required = true;
bid.oninput = render;
for (const k of ['minus', 'plus'])
  el(k).onclick = () => {
    const cents = Math.round((bid.valueAsNumber || 0) * 100) + (k === 'minus' ? -10 : 10);
    bid.value = (Math.min(99900, Math.max(0, cents)) / 100).toFixed(2);
    render();
  };
const pause = flowField(el('stream'));
el('still').onclick = () => {
  const stop = el('still').getAttribute('aria-pressed') !== 'true';
  el('still').setAttribute('aria-pressed', String(stop));
  el('still')
    .querySelector('path')
    .setAttribute('d', stop ? 'M3 1L15 8 3 15Z' : 'M4 2h3v12H4zm5 0h3v12H9z');
  pause(stop);
  labels();
};
function labels() {
  const stop = el('still').getAttribute('aria-pressed') === 'true';
  el('still').ariaLabel = stop ? pick('继续动画', 'Resume animation') : pick('暂停动画', 'Pause animation');
  el('minus').ariaLabel = pick('减少 0.10 美元', 'Decrease CPI by ten cents');
  el('plus').ariaLabel = pick('增加 0.10 美元', 'Increase CPI by ten cents');
  el('jump').ariaLabel = pick('查找工具', 'Jump to a tool');
  if (el('find')) {
    el('find').ariaLabel = el('query').ariaLabel = pick('搜索工具', 'Search tools');
    root.querySelector('.trials').ariaLabel = pick('订阅月价与付费转化率', 'Monthly price and conversion');
    root.querySelectorAll('dialog button').forEach((b) => (b.ariaLabel = pick('关闭', 'Close')));
  }
}
function localize() {
  document.documentElement.lang = en ? 'en' : 'zh-CN';
  document.title = pick(
    'IAP 商业模型与 App 商业化测算工具 | IAP Break-Even',
    'Subscription app economics and payback | IAP Break-Even',
  );
  root.querySelectorAll('[data-us]').forEach((n) => (n.textContent = pick(n.dataset.cn, n.dataset.us)));
  el('locale').textContent = pick('English', '中文');
  for (const a of root.querySelectorAll('[data-route]')) {
    const slug = a.dataset.route;
    a.href =
      slug === 'model'
        ? '?lang=' + pick('zh', 'en')
        : slug === 'tokens'
          ? './tokens/?lang=' + pick('zh', 'en')
          : './' + slug + '/' + pick('zh/', '');
  }
  labels();
  render();
}
el('locale').onclick = () => {
  en = !en;
  try {
    localStorage.setItem('iap-language', en ? 'en' : 'zh');
  } catch {}
  localize();
};
localize();
if (!el('find')) return;
const menu = el('find'),
  query = el('query'),
  film = el('film'),
  movie = film.querySelector('video');
let plan = 0;
const matches = () => {
  const choices = Array.from(el('tools').querySelectorAll('a')).filter((a) =>
    a.textContent.toLowerCase().includes(query.value.toLowerCase().trim()),
  );
  el('matches').replaceChildren(...choices.map((a) => a.cloneNode(true)));
  el('empty').hidden = !!choices.length;
};
query.oninput = matches;
query.onkeydown = (e) => {
  if (e.key === 'Escape' && !e.isComposing) {
    e.preventDefault();
    menu.close();
  }
};
menu.querySelector('button').onclick = () => menu.close();
menu.querySelector('form').onsubmit = (e) => {
  e.preventDefault();
  el('matches').querySelector('a')?.click();
};
el('jump').onclick = () => {
  query.value = '';
  matches();
  menu.showModal();
  query.focus();
};
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !film.open) {
    e.preventDefault();
    if (menu.open) menu.close();
    else el('jump').click();
  }
});
el('watch').onclick = () => {
  movie.src = './overview-' + pick('zh', 'en') + '.mp4';
  film.showModal();
  movie.play().catch(() => {});
};
film.onclose = () => movie.pause();
for (const dlg of [film, menu])
  dlg.onclick = (e) => {
    if (e.target === dlg && !dlg.matches(':hover')) dlg.close();
  };
function compare() {
  const [rate, price, id] = [
    [6, 9.99, 'S001'],
    [5, 12.99, 'S002'],
    [4, 12.99, 'S004'],
  ][plan];
  const { rows, milestones } = project([500, 2, rate, price, 10, 15, 1, 200, 2000, 1]);
  const cash = rows[23].cash,
    m = milestones[2];
  el('balance').textContent = (cash < 0 ? '−' : '+') + money(cash);
  el('status').textContent = m
    ? pick('第 ' + m + ' 个月现金回本', 'Cash recovery in month ' + m)
    : pick('24 个月内现金未回本', 'Cash still negative in month 24');
  el('experiment').href = './lab/' + pick('zh/', '') + '#' + id;
  const x = (i) => 90 + i * 22,
    y = (n) => 115 - n / 80;
  const levels = [8000, 0, -8000]
    .map(
      (v) =>
        '<path d="M90 ' +
        y(v) +
        'H624" stroke="currentColor" opacity=".32" stroke-dasharray="4 5"/><text x="74" text-anchor="end" y="' +
        (y(v) + 6) +
        '">' +
        (v === 0 ? '$0' : v > 0 ? '$8k' : '−$8k') +
        '</text>',
    )
    .join('');
  el('curve').innerHTML =
    levels +
    '<polyline stroke="currentColor" stroke-width="4" stroke-linejoin="round" fill="none" points="' +
    [-2000, ...rows.map((r) => r.cash)].map((n, i) => x(i) + ',' + y(n)).join(' ') +
    '"/><circle cx="618" cy="' +
    y(cash) +
    '" r="7" fill="currentColor"/>' +
    [0, 6, 12, 18, 24]
      .map((i) => '<text text-anchor="middle" x="' + x(i) + '" y="252">M' + i + '</text>')
      .join('');
  el('curve').ariaLabel = el('status').textContent + ', ' + el('balance').textContent;
  root
    .querySelectorAll('[data-plan]')
    .forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.plan === plan)));
  query.placeholder = pick('搜索工具', 'Search tools');
}
root.querySelectorAll('[data-plan]').forEach(
  (b) =>
    (b.onclick = () => {
      plan = +b.dataset.plan;
      compare();
    }),
);
el('locale').addEventListener('click', compare);
compare();
