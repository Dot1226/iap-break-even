import { rewarded } from '../rewarded/build.mjs';
import { investment } from '../invest/build.mjs';
import { checkPages } from './check.mjs';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { tokenPage } from './token-page.mjs';
import { calculator } from './iap-page.mjs';
import { updated } from './metadata.mjs';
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
for (const zh of [false, true]) {
  const path = zh ? 'iap-calculator/zh/' : 'iap-calculator/';
  mkdirSync(join(site, path), { recursive: true });
  writeFileSync(join(site, path, 'index.html'), calculator(zh));
  paths.push(path);
}
for (const file of ['churn.mp4', 'churn.png', 'pricing.tsv', 'pricing.py']) {
  copyFileSync(join('docs/pricing', file), join(site, 'iap-calculator', file));
}
for (const zh of [false,true]) {
  const ads = zh ? 'rewarded-ads/zh/' : 'rewarded-ads/';
  mkdirSync(join(site, ads), {recursive:true});
  writeFileSync(join(site, ads, 'index.html'),rewarded(zh));
  paths.push(ads);
  const path = zh ? 'invest/zh/' : 'invest/';
  mkdirSync(join(site,path),{recursive:true});
  writeFileSync(join(site,path,'index.html'),investment(zh));
  paths.push(path);
}
copyFileSync('docs/assets/rewarded-ads.png',join(site,'rewarded-ads/card.png'));
copyFileSync('docs/assets/social.png',join(site,'social.png'));
copyFileSync('docs/llms.txt',join(site,'llms.txt'));
checkPages(site, paths);
const entries = paths.map(path => {
  const page = path === 'en/' || !path ? 'home' : path.split('/')[0];
  if (!updated[page]) throw Error('Missing sitemap date for ' + path);
  return '<url><loc>' + origin + path + '</loc><lastmod>' + updated[page] + '</lastmod></url>';
});
writeFileSync(
  join(site, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries.join('\n') +
    '\n</urlset>\n',
);
// A plain-text alternative for crawlers. Keep both outputs on the same canonical list.
writeFileSync(join(site, 'sitemap.txt'), paths.map((p) => origin + p).join('\n') + '\n');
