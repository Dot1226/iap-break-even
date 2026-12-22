import { pageMetadata } from './metadata.mjs';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
export const origin = 'https://dot1226.github.io/iap-break-even/';
const repo = 'https://github.com/Dot1226/iap-break-even';
import { mark, tokens, fontLicenses } from './theme.mjs';
const uri = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
const styles = tokens + read('identity.css');
const illustration = '<canvas class="flow" aria-hidden="true"></canvas>';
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
        origin + (slug ? slug + '/' : '') +
        (!slug ? '?lang=' + locale : slug === 'tokens' ? (zh ? '' : 'en/') : zh ? 'zh/' : '');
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
  if (!widget) {
    html = html.replace('</head>', () => pageMetadata(page, html, zh) + '</head>');
  }
  if(page==='tokens') html=html.replace('</main>', '<p><a href="'+repo+'/blob/main/docs/AI-CREDITS.md">'+t('Check subscription usage and prepaid credit margins','分别核算订阅用量与充值包毛利')+'</a></p></main>');
  const old = html.match(/<header>.*?<\/header>/s)[0];
  const lang = old.match(/<(?:button|a) id="lang(?:uage)?".*?<\/(?:button|a)>/)?.[0] || '';
  const header = `<header class="mast">
 <a class="wordmark" href="${origin}${zh || widget ? '' : 'en/'}" target="_blank" rel="noopener">${mark}IAP Break-Even</a>
${widget ? '' : '<nav aria-label="' + t('Calculators', '分析工具') + '">' + links + '</nav>'}
 <div class="tools">${lang}<a class="git" target="_blank" rel="noopener" href="${repo}">GitHub</a></div></header>`;
  html = html
    .replace(old, header)
    .replace('<body>', '<body class="' + page + '">')
    .replace(/<link rel="icon"[^>]*>/g, '')
    .replace('</head>', () => '<link rel="icon" href="' + uri(mark) + '"><style>' + styles + '</style></head>');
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
    html = html.slice(0, start) + '<div class="banner">' + html.slice(start, end) + '</div>' + html.slice(end);
  }
  html = html
    .replace('<div class="hero">', '<div class="banner">')
    .replace('<div class="intro">', '<div class="banner">');
  if (!widget) {
    html = html
      .replace('<div class="banner">', '<div class="banner">' + illustration)
      .replace(
        '</body>',
        () =>
          '<script>(()=>{' +
          read('field.js') +
          ';flowField(document.querySelector(".flow"),true)(true)})();</script></body>',
      );
  }
  return html.replaceAll(' ↗', '') + '\n<!--' + fontLicenses + '-->';
}
