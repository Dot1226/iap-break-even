import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const read = (f) => readFileSync(f, 'utf8');
const article = read('README.md');
const { version } = JSON.parse(read('package.json'));
const blocks = article.match(/<details\b/g) || [];
assert.ok(blocks.length <= 6);
assert.equal(blocks.length, (article.match(/<\/details>/g) || []).length);
assert.match(article, /<details name="language" open>\s*<summary><strong>English/);
const header = article.split('<details')[0];
assert.ok(header.includes('href="https://dot1226.github.io/iap-break-even/?lang=en"'));
assert.ok(header.includes('releases/latest/download/IAP.html'));
assert.ok(!header.includes('/payback/'));
for (const [, file] of header.matchAll(/(?:src|srcset|href)="([^"]+)"/g)) {
  if (!file.startsWith('#') && !file.startsWith('https://')) assert.ok(existsSync(file), file);
}
const commands = [...article.matchAll(/```sh\n([^`]+)```/g)].map((m) => m[1].trim());
const cli = 'npx --yes iap-break-even@' + version;
const exampleRun = cli + ' example > scenario.json\n' + cli + ' full scenario.json';
assert.deepEqual(commands, [exampleRun, exampleRun]);
for (const lang of ['zh', 'en']) {
  assert.ok(header.includes('href="#user-content-' + lang + '"'));
  assert.ok(article.includes('https://dot1226.github.io/iap-break-even/?lang=' + lang));
  const guide = read(lang === 'zh' ? 'README.zh-CN.md' : 'README.en.md');
  assert.ok(article.includes('id="' + lang + '"'));
  for (const id of ['start', 'features', 'results', 'code', 'help']) {
    const anchor = 'id="' + lang + '-' + id + '"';
    assert.ok(article.includes(anchor) && guide.includes(anchor), anchor);
  }
}
for (const file of [
  'README.md',
  'README.en.md',
  'README.zh-CN.md',
  'docs/PAYBACK.md',
  'docs/INVESTMENT.md',
  'docs/ACTION.md',
  'docs/DOWNLOADS.md',
  'docs/MODEL.en.md',
  'docs/TOOLS.md',
]) {
  for (const [, link] of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (link.startsWith('#') || /^[a-z]+:/.test(link)) continue;
    assert.ok(existsSync(resolve(dirname(file), link.split('#')[0])), file + ' ' + link);
  }
}
assert.ok(read('docs/PACKAGE.md').includes('iap-break-even-' + version + '.tgz'));
assert.ok(read('docs/ACTION.md').includes('iap-break-even@v' + version));
assert.ok(read('.github/ISSUE_TEMPLATE/config.yml').includes('/discussions/2'));
const example = read('docs/PAYBACK.md').split("<<'JS'\n")[1].split('\nJS\n')[0];
assert.match(example, /^import \{ payback \}/);
const result = execFileSync(process.execPath, ['--input-type=module'], { input: example, encoding: 'utf8' });
assert.equal(result.trim(), '1 22 6591 4525 2181\n2 >24 7975 4525 -141');
console.log('Bilingual anchors, guide links, release references and monthly API results verified.');
