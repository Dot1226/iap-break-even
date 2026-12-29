import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mark, tokens, fontLicenses } from '../theme.mjs';
import { pageMetadata } from '../metadata.mjs';
import { origin } from '../identity.mjs';
import { drawing } from './drawing.mjs';
const read = (n) => readFileSync(new URL(n, import.meta.url), 'utf8');
const alternates = `<link rel="alternate" hreflang="zh-Hans" href="${origin}">
<link rel="alternate" hreflang="en" href="${origin}en/">
<link rel="alternate" hreflang="x-default" href="${origin}">`;

// The English landing page links to the same dashboard. It needs no React bundle.
function englishHome(site, shell, markup) {
  const title = 'IAP Calculator for In-App Purchases and Payback | IAP Break-Even';
  const description = 'Compare in-app purchase (IAP) revenue from one-time sales and subscriptions against ads. Calculate launch funding, cash payback and how much you can spend per install.';
  const head = shell
    .replace('lang="zh-CN"', 'lang="en"')
    .replace(/<title>.*?<\/title>/, '<title>' + title + '</title>')
    .replace(/(og:title" content=")[^"]+/, '$1' + title)
    .replace(/(description" content=")[^"]+/g, '$1' + description)
    .replaceAll(origin + '"', origin + 'en/"')
    .replace(/(<script type="application\/ld\+json">)(.*?)(<\/script>)/, (_, open, json, close) =>
      open + JSON.stringify({ ...JSON.parse(json), description, inLanguage: 'en' }) + close);
  const page = markup
    .replace(/(data-us="([^"]*)">)[^<]*/g, '$1$2')
    .replace('id="locale" href="en/">English', 'id="locale" href="../">中文')
    .replace('id="front"', 'id="front" data-base="../"')
    .replaceAll('href="?lang=zh"', 'href="../?lang=en"')
    .replace(/href="(payback|invest|rewarded-ads|cpi|lab|study|report|economics|iap-calculator)\/zh\/"/g, 'href="../$1/"')
    .replace('href="tokens/"', 'href="../tokens/en/"')
    .replace('href="app-monetization/"', 'href="../app-monetization/en/"')
    .replace('#user-content-zh"', '#user-content-en"')
    .replace('poster="./cover.png"', 'poster="../cover.png"')
    .replace('src="./workspace-zh.png"', 'src="../workspace-en.png"')
    .replace('alt="完整测算台的参数设置、经营评估与月度趋势"', 'alt="Inputs, decision report and monthly trends"')
    .replace('aria-label="查找工具"', 'aria-label="Find a tool"')
    .replace('aria-label="投入决策"', 'aria-label="Investment decisions"')
    .replace('aria-label="项目阶段"', 'aria-label="Project stage"');
  mkdirSync(join(site, 'en'), { recursive: true });
  writeFileSync(join(site, 'en/index.html'),
    head + alternates + '<style>' + tokens + read('style.css') +
    '</style></head><body style="margin:0">' + page + '<!--' + fontLicenses + '--></body></html>');
}
export function home(site, preview = false) {
  const shell = read('../../../index.html')
    .split('</head>')[0]
    .replace('/src/mark.svg', 'data:image/svg+xml;base64,' + Buffer.from(mark).toString('base64'))
    .replace('payback/card.png', 'cover.png');
  const panels = read('hero.html') + (preview === 'hero' ? '' : read('explore.html'));
  const body = panels
    .replaceAll('@@mark@@', mark)
    .replace('@@drawing@@', drawing())
    .replaceAll(
      '@@go@@',
      '<svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" aria-hidden="true"><path d="M3 12h17m-7-7 7 7-7 7"/></svg>',
    )
    .replace(
      /\[\[(.*?)\|(.*?)\]\]/g,
      (_, en, cn) => '<span data-cn="' + cn + '" data-us="' + en + '">' + cn + '</span>',
    );
  const bodyMarkup =
    '<div class="front" id="front">' +
    body +
    (preview === 'hero' ? '</main>' : '') +
    '</div><script>\n(()=>{\n' +
    read('live.js') +
    '\n})();\n</script>';
  const app = preview ? '' : readFileSync('dist/IAP.html', 'utf8');
  if (preview) {
    const page =
      shell +
      '<style>' +
      tokens +
      '</style><style>' +
      read('style.css') +
      '</style></head><body style="margin:0">' +
      bodyMarkup +
      '<!--' +
      fontLicenses +
      '--></body></html>';
    writeFileSync(join(site, 'index.html'), page);
    return;
  }
  englishHome(site, shell, bodyMarkup);
  // Insert at unique, validated anchors. Reports within the bundle also contain HTML tags.
  const meta = '<meta charset="UTF-8" />',
    mount = '<div id="root"></div>';
  if (app.split(meta).length !== 2 || app.split(mount).length !== 2) throw Error('Unexpected dashboard HTML');
  const initial =
    '<script>const params=new URLSearchParams(location.search);document.documentElement.classList.add("js");document.documentElement.classList.toggle("is-home",!["lang","case","v","model"].some(k=>params.has(k))&&!location.hash.startsWith("#plan="))</script>';
  const ui = '<style>html.js:not(.is-home) .front,.is-home body>details{display:none}</style>' + initial;
  writeFileSync(
    join(site, 'index.html'),
    app
      .replace('payback/card.png', 'cover.png')
      .replace(meta, () => meta + pageMetadata('home', app, true) + alternates + ui + '<style>' + read('style.css') + '</style>')
      .replace(mount, () => mount + bodyMarkup),
  );
}
