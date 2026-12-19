const root = document.getElementById('front');
if (!root) return;
if (!document.documentElement.classList.contains('is-home') && document.getElementById('root')) {
  root.remove();
  return;
}
const el = (id) => root.querySelector('#' + id);
const base = root.dataset.base || './';
// The first visit should match the language of the linked page.
let en = document.documentElement.lang === 'en';
try {
  const lang = localStorage.getItem('iap-language');
  if (lang) en = lang === 'en';
} catch {}
if (root.dataset.base) en = true;
const pick = (zh, us) => (en ? us : zh);
function labels() {
  el('jump').ariaLabel = el('jump').title = pick('查找工具', 'Find a tool');
  el('jump').querySelector('kbd').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  el('guide').href = 'https://github.com/Dot1226/iap-break-even#user-content-' + pick('zh', 'en');
  if (el('find')) {
    el('decisions').ariaLabel = pick('投入决策', 'Investment decisions');
    root.querySelector('.choices').ariaLabel = pick('项目阶段', 'Project stage');
    el('find').ariaLabel =
      el('query').ariaLabel =
      el('query').placeholder =
        pick('搜索工具或需求', 'Search by tool or task');
    root.querySelectorAll('dialog button').forEach((b) => (b.ariaLabel = pick('关闭', 'Close')));
  }
}
function localize() {
  document.documentElement.lang = en ? 'en' : 'zh-CN';
  document.title = pick(
    'IAP 商业模型与 App 商业化｜IAP Break-Even',
    'Subscription app payback calculator and IAP financial model | IAP Break-Even',
  );
  root.querySelectorAll('[data-us]').forEach((n) => (n.textContent = pick(n.dataset.cn, n.dataset.us)));
  el('locale').href = base + pick('en/', '');
  el('locale').textContent = pick('English', '中文');
  for (const a of root.querySelectorAll('[data-route]')) {
    const slug = a.dataset.route;
    a.href =
      slug === 'model'
        ? base + '?lang=' + pick('zh', 'en')
        : slug === 'tokens' || slug === 'app-monetization'
          ? base + slug + '/' + pick('', 'en/')
          : base + slug + '/' + pick('zh/', '');
  }
  if (el('product')) {
    el('product').src = base + 'workspace-' + pick('zh', 'en') + '.png';
    el('product').alt = pick(
      '完整测算台的参数设置、经营评估与月度趋势',
      'Full model with inputs, decision report and monthly trends',
    );
  }
  labels();
}
el('locale').onclick = (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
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

const matches = () => {
  const choices = Array.from(root.querySelectorAll('a[data-tags]')).filter((a) =>
    (
      a.dataset.tags +
      ' ' +
      a.textContent +
      ' ' +
      Array.from(a.querySelectorAll('[data-us]'), (node) => node.dataset.us + ' ' + node.dataset.cn).join(' ')
    )
      .toLowerCase()
      .includes(query.value.toLowerCase().trim()),
  );
  el('matches').replaceChildren(
    ...choices.map((a) => {
      const link = document.createElement('a');
      link.href = a.href;
      link.textContent = (a.querySelector('h3') || a).textContent;
      return link;
    }),
  );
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
  movie.poster = base + 'workspace-' + pick('zh', 'en') + '.png';
  movie.src = base + 'overview-' + pick('zh', 'en') + '.mp4';
  film.showModal();
  movie.play().catch(() => {});
};
film.onclose = () => movie.pause();
for (const dlg of [film, menu])
  dlg.onclick = (e) => {
    if (e.target !== dlg) return;
    const box = dlg.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
      dlg.close();
  };
const choices = root.querySelectorAll('[data-mode]');
for (const option of choices)
  option.onclick = () => {
    choices.forEach((b, i) => {
      const selected = b === option;
      b.setAttribute('aria-pressed', String(selected));
      root.querySelectorAll('.advice article')[i].hidden = !selected;
      root.querySelectorAll('.desk figure')[i].hidden = !selected;
    });
  };
