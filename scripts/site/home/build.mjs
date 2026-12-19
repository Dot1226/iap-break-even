import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mark, tokens, fontLicenses } from '../theme.mjs';
import { drawing } from './drawing.mjs';
const read = (n) => readFileSync(new URL(n, import.meta.url), 'utf8');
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
      .replace(meta, () => meta + ui + '<style>' + read('style.css') + '</style>')
      .replace(mount, () => mount + bodyMarkup),
  );
}
