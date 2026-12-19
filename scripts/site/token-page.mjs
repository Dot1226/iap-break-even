import { origin, theme } from './identity.mjs';

export function tokenPage(source, zh) {
  const base = origin + 'tokens/';
  const url = base + (zh ? '' : 'en/');
  const title = zh ? 'AI 订阅 App 的 Token 成本与获客回收率' : 'AI subscription app token costs and acquisition payback';
  const description = zh
    ? '用 36 组案例比较每位订阅用户的 Token 用量、加购包核销率与获客成本，查看 180 天回收率和资金缺口。'
    : 'Compare 36 combinations of token usage per subscriber, cost per install and top-up redemption. Check day 180 acquisition recovery and peak funding.';
  const data = JSON.parse(source.match(/const data=(\[.*?\]);/)[1]);
  const example = data.filter(row => row.cpi === 2.45 && row.pack === 80);
  const [a, b] = [1.6, 2.4].map(n => example.find(row => row.usage === n).roi.toFixed(2) + '%');
  const lede = zh
    ? `每位订阅用户月均用量从 160 万增至 240 万，180 天获客成本回收率从 ${a} 降到 ${b}。`
    : `At 1.6M tokens per subscriber per month, you recover ${a} of acquisition spend by day 180. At 2.4M, that falls to ${b}.`;
  const html = source
    .replace('lang="zh-CN"', zh ? 'lang="zh-CN"' : 'lang="en"')
    .replace('@@metadata@@', `<title>${title} | IAP Break-Even</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="zh-Hans" href="${base}">
<link rel="alternate" hreflang="en" href="${base}en/">
<meta property="og:type" content="website"><meta property="og:url" content="${url}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}">`)
    .replace('id="lede"></p>', 'id="lede">' + lede + '</p>')
    .replace(/data-cn="([^"]*)" data-us="([^"]*)"[^>]*></g, (match, cn, en) => match.slice(0, -1) + (zh ? cn : en) + '<');
  return theme(html, 'tokens', zh);
}
