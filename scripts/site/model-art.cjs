// Repository artwork. Run from the repository root with Playwright and Chrome.
const { chromium } = require('playwright');
const { writeFileSync } = require('node:fs');

async function main() {
  const { project } = await import('../payback/model.mjs');
  const { tokens, mark } = await import('./theme.mjs');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const width = 1600;
    const page = await browser.newPage();
    // Offset 49 synthetic cash curves in depth. The field is decorative, not a forecast.
    const surface = Array.from({ length: 49 }, (_, i) => {
      const { rows } = project([500, 2, 5 + i / 10, 9.99, 10, 15, 1, 200, 2000, 1]);
      return [-2000, ...rows.map((r) => r.cash)].map((cash, m) => {
        const x = 905 + m * 30 + i * 5;
        const y = 231 - i * 3.3 - cash * 0.0205 + m * 1.5;
        return [x, y];
      });
    });
    const line = (points) => points.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
    for (const [name, dark, share] of [
      ['model', false, false],
      ['model-night', true, false],
      ['model-share', false, true],
    ]) {
      const height = share ? 800 : 440;
      const ink = dark ? 'var(--color-paper)' : 'var(--color-ink)';
      const muted = dark ? 'var(--color-graphite-muted)' : 'var(--color-ink-2)';
      const paper = dark ? 'var(--color-graphite)' : 'var(--color-paper)';
      const accent = dark ? 'var(--color-accent-2)' : 'var(--color-accent)';
      const secondary = dark ? 'var(--color-graphite-glyph-2)' : 'var(--color-glyph-2)';
      const paths = surface
        .map(
          (curve, i) =>
            `<polyline points="${line(curve)}" stroke-width="${i === 0 ? 4 : 1.9}" stroke-opacity="${1 - i * 0.009}"/>`,
        )
        .join('');
      const cross = surface[0]
        .map(
          (_, m) =>
            `<polyline points="${line(surface.map((curve) => curve[m]))}" stroke-width="1.1" opacity=".42"/>`,
        )
        .join('');
      const glyphs = Array.from({ length: 37 }, (_, row) =>
        Array.from({ length: 52 }, (_, col) => {
          const x = 800 + 16 * col,
            y = row * 24;
          return (row + col) % 5 === 0
            ? `<path d="M${x - 3} ${y}h6m-3 -3v6"/>`
            : `<path d="M${x} ${y}h1.4"/>`;
        }).join(''),
      ).join('');
      const svg = `<svg width="100%" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="${paper}"/>
        <g stroke="${secondary}" stroke-width="1.6" opacity=".8">${glyphs}</g>
        <g fill="none" stroke="${accent}" transform="${share ? 'translate(-340 240) scale(1.25)' : ''}" stroke-linejoin="round">${cross}${paths}</g>
        <g transform="translate(80 ${share ? 206 : 68})">
          <g transform="scale(1.85)">${mark.replaceAll('#075dd6', accent)}</g>
          <text x="-5" y="185" font-family="var(--font-display)" letter-spacing="-5" font-weight="600" font-size="116" fill="${ink}">IAP Break-Even</text>
          <text y="263" font-family="var(--font-body)" font-size="44" letter-spacing="-1.1" fill="${muted}">Financial modeling for mobile apps</text>
        </g></svg>`;
      await page.setViewportSize({ width: share ? 1280 : width, height: share ? 640 : height });
      await page.setContent(`<style>${tokens}body{margin:0}svg{display:block}</style>${svg}`);
      await page.evaluate(() => document.fonts.ready);
      const bytes = await page.screenshot();
      if (bytes.length >= 1000000) throw Error('Image exceeds 1 MB');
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
