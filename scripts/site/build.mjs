import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { origin, theme } from './identity.mjs';
const site = process.argv[2];
if (!site) throw Error('Specify a site output folder');
mkdirSync(site, { recursive: true });
copyFileSync('dist/IAP.html', join(site, 'index.html'));
const paths = [''];
for (const page of ['tokens', 'app-monetization']) {
  const dir = join(site, page);
  mkdirSync(dir, { recursive: true });
  const src = readFileSync(new URL(page + '.html', import.meta.url), 'utf8');
  writeFileSync(join(dir, 'index.html'), theme(src, page, true));
  paths.push(page + '/');
}
for (const page of ['payback', 'lab', 'study', 'acquisition']) {
  execFileSync(process.execPath, ['scripts/' + page + '/build.mjs', site], { stdio: 'inherit' });
  const path = page === 'acquisition' ? 'cpi' : page;
  paths.push(path + '/', path + '/zh/');
}
writeFileSync(
  join(site, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    paths.map((p) => '<url><loc>' + origin + p + '</loc></url>').join('\n') +
    '\n</urlset>\n',
);
