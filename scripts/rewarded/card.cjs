// Optional export for community posts. Run from the repository root with sharp installed.
const sharp = require('sharp');
async function main() {
  const { fields, evaluateCohort } = await import('./model.mjs');
  const { readFileSync } = require('node:fs');
  const { pack, scenarios } = evaluateCohort(Object.fromEntries(fields.map(([k, v]) => [k, v])));
  const data = [
    ['Paid pack', pack],
    ...scenarios.filter((s) => s.weeks !== 16).map((s) => [s.weeks + ' weeks', s.ads]),
  ];
  const mark = readFileSync('src/mark.svg', 'utf8');
  const svg = `<svg width="1280" height="640" xmlns="http://www.w3.org/2000/svg" font-family="Arial, sans-serif" fill="#121a27">
 <rect width="1280" height="640" fill="#f7fafc"/>
 <g transform="translate(60,45) scale(1.2)">${mark}</g>
 <text x="105" y="81" font-size="32" font-weight="bold">IAP Break-Even</text>
 <g font-size="68" font-weight="bold" letter-spacing="-2"><text x="60" y="215">Rewarded ads</text><text x="60" y="295">or a $2 pack?</text></g>
 <g font-size="30"><text x="62" y="386">Ads need 60 completed days</text><text x="62" y="428">per install to match the pack.</text></g>
 <rect x="601" y="45" width="620" height="466" fill="#131d2b" rx="8"/>
 <g fill="#f7fafc"><text x="638" y="101" font-size="27" font-weight="bold">Year-one proceeds per 1,000 installs</text>
 <text x="638" y="142" font-size="22" fill="#afc6e6">Ad scenarios by weekly activity half-life</text>
 ${data.map(([label, v], i) => `<g transform="translate(638,${202 + i * 78})"><text font-size="24">${label}</text><text x="544" text-anchor="end" font-size="24">$${(v * 1000).toFixed(2)}</text><rect y="14" width="${v * 8600}" height="12" fill="${i ? '#62acff' : '#f7fafc'}"/></g>`).join('')}</g>
 <path d="M60 545H1220" stroke="#b6c8dd"/><text x="60" y="592" font-size="22" fill="#3f5268">Illustrative cohort. 3% purchase rate, no store fee, $5 net eCPM and one paid impression per five solves.</text></svg>`;
  await sharp(Buffer.from(svg)).png().toFile('docs/assets/rewarded-ads.png');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
