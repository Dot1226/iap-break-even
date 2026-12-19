import {fontLicenses} from './site/theme.mjs';
// Inline only Vite's generated assets so the calculator also works over file://.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const output = resolve(process.argv[2] || resolve(dist, 'IAP.html'));
let page = await readFile(resolve(dist, 'index.html'), 'utf8');
for (const [tag, asset] of page.matchAll(/<(?:script|link) [^>]*?(?:src|href)="\/(assets\/[^"]+)"[^>]*>(?:<\/script>)?/g)) {
  const code = await readFile(resolve(dist, asset), 'utf8');
  if (asset.endsWith('.svg') && tag.startsWith('<link rel="icon"')) {
    page = page.replace(tag, '<link rel="icon" href="data:image/svg+xml;base64,' + Buffer.from(code).toString('base64') + '">');
    continue;
  }
  const inline = asset.endsWith('.css') ? `<style>${code}</style>`
    : `<script type="module">${code.replace(/<\/script/gi, '<\\/script')}</script>`;
  page = page.replace(tag, () => inline);
}
if (!page.includes('<style>') || !page.includes('<script type="module">') || page.includes('="/assets/')) {
  throw new Error('Unexpected Vite output. Check the generated asset tags.');
}
// Include notices in the file that is actually redistributed.
const root = resolve(dist, '..');
const lock = JSON.parse(await readFile(resolve(root, 'package-lock.json'), 'utf8'));
const notices = [fontLicenses, await readFile(resolve(root, 'LICENSE'), 'utf8')];
for (const [dir, pkg] of Object.entries(lock.packages)) {
  if (!dir || pkg.dev || dir.startsWith('node_modules/@types/')) continue;
  const name = dir.split('node_modules/').at(-1);
  const files = (await readdir(resolve(root, dir))).filter(f => /^(licen[cs]e|notice)(\.|$)/i.test(f));
  if (name === 'victory-vendor') {
    for (const sub of await readdir(resolve(root, dir, 'lib-vendor'))) {
      files.push(`lib-vendor/${sub}/LICENSE`);
    }
  }
  if (!files.length) throw new Error(`Check license for ${name}`);
  notices.push(`${name} ${pkg.version} (${pkg.license})`);
  for (const file of files) notices.push(await readFile(resolve(root, dir, file), 'utf8'));
}
const plain = notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;');
// Bundled libraries can themselves contain HTML strings.
const endBody = page.lastIndexOf('</body>');
if (endBody < page.lastIndexOf('</script>') || endBody < 0) throw new Error('Missing closing body');
page = page.slice(0, endBody) + `<details style="padding:1rem"><summary>License · 第三方许可</summary><pre style="white-space:pre-wrap">${plain}</pre></details>` + page.slice(endBody);
// Catch broken script embedding, including HTML accidentally inserted into JS strings.
const script = page.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
if (!script) throw new Error('Missing application script');
const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: script, encoding: 'utf8' });
if (check.status !== 0) throw new Error(check.stderr?.slice(-600) || 'Invalid inline JavaScript');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, page);
console.log(output);
