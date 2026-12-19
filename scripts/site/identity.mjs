import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
export const origin = 'https://dot1226.github.io/iap-break-even/';
const repo = 'https://github.com/Dot1226/iap-break-even';
// The chart motif is cropped from the README artwork. It never represents a user's forecast.
const cover = read('../../docs/assets/cover.svg')
  .replace('width="1200"', 'width="582"')
  .replace('viewBox="0 0 1200 268"', 'viewBox="618 0 582 268"')
  .replace(/<g font-family=[\s\S]+?<\/g>/, '')
  .replace(/<path d="M0 0H1200.*?\/>/, '');
const uri = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
const mark = read('../../src/mark.svg');
const styles = read('../../src/identity.css') + read('identity.css').replace('COVER_DATA', uri(cover));
export function theme(html, page, zh = false) {
  const widget = page === 'embed';
  const locale = zh ? 'zh' : 'en';
  const t = (en, cn) => (zh ? cn : en);
  const nav = [
    ['', 'Model', '测算台'],
    ['payback', 'Payback', '回本'],
    ['cpi', 'Acquisition', '获客'],
    ['lab', 'Pricing', '定价'],
    ['study', 'Research', '研究'],
    ['tokens', 'AI costs', 'AI 成本'],
  ];
  const links = nav
    .map(([slug, en, cn]) => {
      const url =
        origin +
        (slug ? slug + '/' : '') +
        (!slug || slug === 'tokens' ? '?lang=' + locale : zh ? 'zh/' : '');
      return (
        '<a data-zh="' +
        cn +
        '" data-en="' +
        en +
        '" href="' +
        url +
        '" ' +
        (page === slug ? 'aria-current="page"' : '') +
        '>' +
        t(en, cn) +
        '</a>'
      );
    })
    .join('');
  const old = html.match(/<header>.*?<\/header>/s)[0];
  const lang = old.match(/<(?:button|a) id="lang(?:uage)?".*?<\/(?:button|a)>/)?.[0] || '';
  const header = `<header class="mast">
 <a class="wordmark" href="${origin}?lang=${locale}" target="_blank" rel="noopener">${mark}IAP Break-Even</a>
${widget ? '' : '<nav aria-label="' + t('Calculators', '分析工具') + '">' + links + '</nav>'}
 <div class="tools">${lang}<a class="git" target="_blank" rel="noopener" href="${repo}">GitHub ↗</a></div></header>`;
  html = html
    .replace(old, header)
    .replace('<body>', '<body class="' + page + '">')
    .replace(/<link rel="icon"[^>]*>/g, '')
    .replace(
      '</head>',
      () => '<link rel="icon" href="' + uri(mark) + '"><style>' + styles + '</style></head>',
    );
  if (['study', 'lab', 'payback', 'cpi'].includes(page)) {
    const begin = {
      study: '<aside>',
      lab: '<aside>',
      payback: '<div class="eyebrow">',
      cpi: '<small data-en=',
    }[page];
    const start = html.indexOf(begin),
      end = html.indexOf('</p>', start) + 4;
    if (start < 0 || end < 4) throw Error('Missing intro for ' + page);
    html =
      html.slice(0, start) + '<div class="banner">' + html.slice(start, end) + '</div>' + html.slice(end);
  }
  return html
    .replace('<div class="hero">', '<div class="banner">')
    .replace('<div class="intro">', '<div class="banner">');
}
