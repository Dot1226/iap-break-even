import { readFileSync } from 'node:fs';
const read = (path, encoding = 'utf8') => readFileSync(new URL('../../src/' + path, import.meta.url), encoding);
export const mark = read('mark.svg').trim();
export const fontLicenses =
  read('HALLMARK-LICENSE.txt') +
  '\n' +
  ['familjen-grotesk', 'ibm-plex-sans', 'jetbrains-mono']
    .map((f) => read('fonts/' + f + '-LICENSE.txt'))
    .join('\n');
export const tokens = read('identity.css').replace(
  /\.\/fonts\/([a-z-]+\.woff2)\?inline/g,
  (_, font) => 'data:font/woff2;base64,' + read('fonts/' + font, null).toString('base64'),
);
