import { checkPages } from './check.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tokenPage } from './token-page.mjs';
import { home } from './home/build.mjs';
import { origin, theme } from './identity.mjs';
const site = process.argv[2];
if (!site) throw Error('Specify a site output folder');
mkdirSync(site, { recursive: true });
home(site);
const paths = ['', 'en/', 'tokens/', 'tokens/en/', 'app-monetization/', 'app-monetization/en/'];
const tokenSource = readFileSync(new URL('tokens.html', import.meta.url), 'utf8');
mkdirSync(join(site, 'tokens/en'), { recursive: true });
writeFileSync(join(site, 'tokens/index.html'), tokenPage(tokenSource, true));
writeFileSync(join(site, 'tokens/en/index.html'), tokenPage(tokenSource, false));
const guide = readFileSync(new URL('app-monetization.html', import.meta.url), 'utf8');
for (const zh of [true, false]) {
  const dir = join(site, 'app-monetization', zh ? '' : 'en');
  mkdirSync(dir, { recursive: true });
  const localized = guide.replace(/\[\[(.*?)\|(.*?)\]\]/g, (_, en, cn) => zh ? cn : en)
    .replaceAll('@@root@@', zh ? '../' : '../../');
  writeFileSync(join(dir, 'index.html'), theme(localized, 'app-monetization', zh));
}
for (const page of ['payback', 'lab', 'study', 'acquisition']) {
  execFileSync(process.execPath, ['scripts/' + page + '/build.mjs', site], { stdio: 'inherit' });
  const path = page === 'acquisition' ? 'cpi' : page;
  paths.push(path + '/', path + '/zh/');
}
execFileSync(process.execPath, ['scripts/economics/build.mjs', site], { stdio: 'inherit' });
paths.push('report/', 'report/zh/', 'economics/', 'economics/zh/');
checkPages(site, paths);
writeFileSync(
  join(site, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    paths.map((p) => '<url><loc>' + origin + p + '</loc></url>').join('\n') +
    '\n</urlset>\n',
);
// A plain-text alternative for crawlers. Keep both outputs on the same canonical list.
writeFileSync(join(site, 'sitemap.txt'), paths.map((p) => origin + p).join('\n') + '\n');
