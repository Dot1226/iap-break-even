import { readFileSync, writeFileSync } from 'node:fs';
import { mark } from './theme.mjs';
import { experiments } from '../lab/data.mjs';

export function renderCover() {
  const [monthly, accrued, cash] = experiments[0].milestones;
  const labels = ['Monthly profit', 'Cumulative profit', 'Cash payback'];
  const palette = ['#cdddf6', '#a3c3fb', '#7aa8f8', '#4e8de8', '#075dd6'];
  const lines = [];
  for (let row = 0; row < 3; row++) {
    const y = 81 + row * 66;
    for (let x = 400; x < 795; x += 8) {
      const progress = (x - 400) / 400;
      const offset = Math.cos(x / 59 + row) * 27 + 55 * (row - 1);
      const center = y + offset * (1 - progress);
      const amp = (0.65 + 0.35 * Math.cos(x / 46 + row)) * Math.min(1, progress * 3);
      for (let j = -3; j <= 3; j++) {
        const a = amp * Math.exp(-((j * j) / (3.4 - progress * 3.2)));
        if (a < 0.045) continue;
        lines.push(
          '<text x="' +
            x +
            '" y="' +
            (Math.round(center / 14) * 14 + 14 * j + 2) +
            '" fill="' +
            palette[Math.floor(a * 4.99)] +
            '">' +
            '..:-=+*#%@'[Math.floor(a * 9.99)] +
            '</text>',
        );
      }
    }
    lines.push(
      '<path stroke="#075dd6" d="M793 ' +
        y +
        'h10"/><path stroke="#9ac1f6" d="M808 ' +
        y +
        'h360" stroke-dasharray="2 5"/>',
    );
  }
  const font = readFileSync('src/fonts/familjen-grotesk.woff2').toString('base64');
  const wordmark = mark.replace('width="32" height="40"', 'x="52" y="52" width="40" height="50"');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="296" viewBox="0 0 1200 296" role="img" aria-labelledby="title desc">
 <title id="title">IAP Break-Even</title><desc id="desc">An illustrative monthly subscription reaches operating profit in month ${monthly}, cumulative profit in month ${accrued} and cash recovery in month ${cash}.</desc>
 <!--${readFileSync('src/fonts/familjen-grotesk-LICENSE.txt', 'utf8').replaceAll('--', '—')}-->
 <style>@font-face{font-family:Familjen;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:400 700}</style>
 <rect width="1200" height="296" fill="#f8fafd"/>
 <g font-family="monospace" font-size="13">${lines.join('')}</g>
 <path d="M798 46v201" stroke="#5594eb"/>
 ${wordmark}
 <g font-family="Familjen,Arial,sans-serif" font-weight="600" fill="#101827">
 <text x="52" y="172" font-size="71" letter-spacing="-3">IAP Break-Even</text>
 <text x="56" y="220" font-size="25" font-weight="500" fill="#455670">Subscription app economics</text>
 ${[monthly, accrued, cash].map((m, i) => `<g transform="translate(838 ${81 + i * 66})" fill="${i === 2 ? '#075dd6' : '#172134'}"><rect y="-19" width="208" height="38" fill="#f8fafd"/><text x="6" y="7" font-size="22" font-weight="500">${labels[i]}</text><rect x="245" y="-21" width="80" height="42" rx="4" fill="${i === 2 ? '#e3eeff' : '#f8fafd'}"/><text x="285" y="8" text-anchor="middle" font-size="26">M${m}</text></g>`).join('')}
 <text x="845" y="266" font-size="16" font-weight="500" fill="#52647a">Simulated monthly plan</text>
 </g></svg>`;
  writeFileSync('docs/assets/cover.svg', svg);
}
