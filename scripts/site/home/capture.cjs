// Rebuild the homepage artwork independently from the calculator tours.
// Run after scripts/site/build.mjs with Playwright and Chrome available.
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

async function captureHome(browser, site) {
  const entry = pathToFileURL(join(site, 'index.html')).href;
  const page = await browser.newPage({
    locale: 'en-US',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    deviceScaleFactor: 1.5,
  });
  try {
    await page.goto(entry);
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.current').screenshot({ path: 'docs/assets/home.png' });
    await page.setViewportSize({ width: 1440, height: 810 });
    await page.locator('.current').screenshot({ path: join(site, 'cover.png') });
  } finally {
    await page.close();
  }

  // Keep each product screenshot separate from the saved state of every other capture.
  for (const language of ['en', 'zh']) {
    const studio = await browser.newPage({
      locale: language === 'zh' ? 'zh-CN' : 'en-US',
      viewport: { width: 1320, height: 918 },
      deviceScaleFactor: 1.5,
    });
    try {
      await studio.goto(entry + '?lang=' + language);
      await studio.waitForSelector('.appbar');
      await studio.evaluate(() => document.fonts.ready);
      const cpi = studio.locator('input[type=number]').first();
      await cpi.fill('1.25');
      await cpi.blur();
      await studio.waitForTimeout(1150);
      await studio.screenshot({ path: join(site, 'workspace-' + language + '.png') });
    } finally {
      await studio.close();
    }
  }
}

module.exports = { captureHome };
if (require.main === module) {
  if (!process.argv[2]) throw Error('Specify the built site folder');
  chromium
    .launch({ channel: 'chrome' })
    .then(async (browser) => {
      try {
        await captureHome(browser, resolve(process.argv[2]));
      } finally {
        await browser.close();
      }
    })
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    });
}
