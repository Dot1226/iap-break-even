import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { example } from './example.mjs';
import { project } from '../payback/model.mjs';
import { calculate } from './ceiling.mjs';
import { summarizeCSV } from './revenuecat.mjs';
import { theme, origin } from '../site/identity.mjs';
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
for (const zh of [false, true]) {
  const text = read('page.html')
    .replace('@@import@@', read('import.html'))
    .replace(
      /<([^<>]+data-[^<>]+)><\//g,
      (match, tag) => '<' + tag + '>' + tag.match(zh ? /data-zh="([^"]*)"/ : /data-en="([^"]*)"/)[1] + '</',
    );
  const base = origin + 'cpi/';
  const url = base + (zh ? 'zh/' : '');
  const title = zh ? 'App 获客成本上限计算器' : 'Subscription app CPI calculator with RevenueCat CSV import';
  const desc = zh
    ? '反推 6、12、18、24 个月现金回本需要的获客成本上限，支持 RevenueCat 月订阅交易 CSV 本地试算。'
    : 'Calculate the maximum cost per install for a subscription app. Set a cash payback deadline or import monthly RevenueCat transactions locally.';
  const html = `<!doctype html><html lang="${zh ? 'zh-CN' : 'en'}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | IAP Break-Even</title><meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="en" href="${base}"><link rel="alternate" hreflang="zh-Hans" href="${base}zh/">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:image" content="${url}card.png"><meta name="twitter:card" content="summary_large_image">
<style>${read('style.css')}</style></head><body>${text.replace('<footer>', () => example(zh) + '<p><a href="https://github.com/Dot1226/iap-break-even/blob/main/docs/ACTION.md">' + (zh?'复算 AI 月成本增加 0.25 美元的情况':'Check the $0.25 AI cost increase in your project') + '</a></p><footer>')}
<script>
${project}
${calculate}
${summarizeCSV}
const sampleCSV=${JSON.stringify(read('sample.csv'))};
${read('app.js')}
${read('import.js')}
localize();
</script></body></html>
<!--
${read('../../LICENSE')}
-->`;
  const dest = join(process.argv[2], 'cpi', zh ? 'zh' : '');
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, 'index.html'), theme(html, 'cpi', zh));
}
