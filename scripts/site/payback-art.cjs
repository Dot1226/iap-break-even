// Optional publishing step. Render the public illustrations with Playwright + Chrome.
const { chromium } = require('playwright');
const { writeFileSync } = require('node:fs');
async function main() {
  const { project } = await import('../payback/model.mjs');
  const { tokens, mark } = await import('./theme.mjs');
  const series = (lag) => [
    -2000,
    ...project([500, 2, 6, 9.99, 10, 15, 1, 200, 2000, lag]).rows.map((x) => x.cash),
  ];
  const one = series(1),
    two = series(2);
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 640 } });
    function chart(x, y, w, h, compare = false) {
      const X = (m) => x + (w * m) / 24,
        Y = (n) => y + (h * (3000 - n)) / 11500;
      const curve = (data) => data.map((v, i) => X(i).toFixed(2) + ',' + Y(v).toFixed(2)).join(' ');
      const point = (m, c) =>
        `<circle cx="${X(m)}" cy="${Y(one[m])}" r="8" fill="${c}" stroke="var(--paper)" stroke-width="3"/>`;
      return `<g font-family="var(--mono)" font-size="20" fill="var(--sub)">
   ${[0, 6, 12, 18, 24].map((m) => `<path d="M${X(m)} ${y}v${h}" stroke="var(--color-rule)" stroke-dasharray="3 5"/><text text-anchor="middle" x="${X(m)}" y="${y + h + 34}">M${m}</text>`).join('')}
   <path d="M${x} ${Y(0)}h${w}" stroke="var(--color-rule-2)" stroke-width="2"/><text x="${x}" y="${Y(0) - 13}">$0</text>
   <polygon points="${X(0)},${Y(0)} ${curve(one)} ${X(24)},${Y(0)}" fill="var(--primary)" opacity=".065"/>
   ${compare ? `<polyline fill="none" points="${curve(two)}" stroke="var(--ink)" stroke-width="4" stroke-dasharray="11 7"/>` : ''}
   <polyline fill="none" stroke="var(--primary)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" points="${curve(one)}"/>
   ${point(22, 'var(--primary)')}${point(8, 'var(--primary)')}
   <text x="${X(8)}" y="${Y(one[8]) - 26}" text-anchor="middle" font-size="26" fill="var(--ink)">−$6,591</text>
   <text x="${X(22) - 18}" y="${Y(one[22]) - 22}" text-anchor="end" font-weight="600" font-size="25" fill="var(--primary)">M22</text></g>`;
    }
    const brand = `<g transform="translate(72 60) scale(1.15)">${mark}</g><text x="117" y="95" font-size="37" font-weight="600">IAP Break-Even</text>`;
    const social =
      brand +
      `<g font-size="78" letter-spacing="-3" font-weight="600"><text x="70" y="238">Profitable in</text><text x="70" y="318">month 8.</text><text x="70" y="424" fill="var(--primary)">Paid back in</text><text x="70" y="504" fill="var(--primary)">month 22.</text></g>
 <text x="74" y="581" font-family="var(--body)" font-size="25" fill="var(--sub)">Illustrative monthly subscription</text>
 <text x="651" y="94" font-family="var(--body)" font-size="25">Cumulative cash (USD)</text>
 ${chart(658, 151, 534, 327)}
 <text x="651" y="581" font-size="24" fill="var(--sub)">Cumulative profit turns positive in month 19.</text>`;
    const detail =
      brand +
      `<text x="72" y="158" font-size="31">Cumulative cash at two payout delays</text>
 <path d="M800 86h48" stroke="var(--primary)" stroke-width="6"/><path d="M1017 86h48" stroke="var(--ink)" stroke-dasharray="9 6" stroke-width="4"/>
 <text x="862" y="95" font-size="27">1 month</text><text x="1081" y="95" font-size="27">2 months</text>
 ${chart(88, 204, 975, 305, true)}
 <g font-size="28" font-family="var(--mono)"><text x="1086" y="235" fill="var(--primary)">+$2,181</text><text x="1086" y="298">−$141</text></g>
 <text x="72" y="601" font-size="25" fill="var(--sub)">Same cumulative profit of $4,525 at month 24. Only the payout timing changes.</text>`;
    for (const [name, svg] of [
      ['social', social],
      ['payout-comparison', detail],
    ]) {
      await page.setContent(
        `<style>${tokens}body{margin:0;background:var(--paper)}svg{display:block}</style><svg width="1280" height="640" style="font-family:var(--display);fill:var(--ink)" xmlns="http://www.w3.org/2000/svg"><rect width="1280" height="640" fill="var(--paper)"/>${svg}</svg>`,
      );
      await page.evaluate(() => document.fonts.ready);
      const bytes = await page.screenshot();
      if (bytes.length >= 1000000) throw Error('Card exceeds 1 MB');
      writeFileSync('docs/assets/' + name + '.png', bytes);
    }
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
