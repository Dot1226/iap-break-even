import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { origin } from './identity.mjs';

// Check the response a reader without JavaScript receives, before publishing.
export function checkPages(site, paths) {
  const expected = new Set(paths.map((path) => origin + path));
  const languages = new Map();
  const titles = new Set();
  const homeLinks = new Map();
  assert.equal(expected.size, paths.length, 'Duplicate sitemap URL');
  const requiredLinks = new Map();
  for (const path of paths) {
    const html = readFileSync(join(site, path, 'index.html'), 'utf8');
    const page = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
    const url = origin + path;
    const head = html.slice(0, html.indexOf('</head>'));
    const title = head.match(/<title>([^<]+)<\/title>/)?.[1].trim();
    assert.ok(title && !titles.has(title), 'Empty or duplicate title on ' + url);
    titles.add(title);
    const zh = /<html lang="zh(?:-CN)?"/.test(head);
    if (path === '' || path === 'en/') {
      const links = new Set();
      for (const [, href] of page.matchAll(/<a\b[^>]*?\shref="([^"]+)"/gi)) {
        const link = new URL(href, url);
        link.hash = '';
        links.add(link.href);
      }
      homeLinks.set(url, links);
    } else {
      requiredLinks.set(url, zh ? origin : origin + 'en/');
    }
    if (zh) {
      assert.ok([...title].length <= 32 && title.includes('IAP Break-Even'), 'Chinese title on ' + url);
      const dates = [...head.matchAll(/<meta name="dateUpdate" content="(\d{4}-\d{2}-\d{2})"/g)];
      assert.equal(dates.length, 1, 'Missing or duplicate update date on ' + url);
    }
    const records = [...head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.ok(records.length, 'Missing structured data on ' + url);
    for (const [, data] of records) {
      const record = JSON.parse(data);
      assert.equal(record.url ?? record.mainEntityOfPage, url, 'Schema URL on ' + url);
      if (record.inLanguage) assert.equal(record.inLanguage, zh ? 'zh-CN' : 'en', url);
      if (zh && record.dateModified)
        assert.equal(record.dateModified, head.match(/name="dateUpdate" content="([^"]+)"/)[1], url);
    }
    assert.equal((head.match(/rel="canonical"/g) ?? []).length, 1, url);
    assert.ok(head.includes('<meta property="og:url" content="' + url + '"'), 'Sharing URL on ' + url);
    assert.match(head, /<meta name="description" content="[^"]+"/, url);
    assert.match(head, /<meta property="og:description" content="[^"]+"/, url);
    assert.equal((page.match(/<h1\b/gi) ?? []).length, 1, 'Heading count on ' + url);
    if (path.startsWith('iap-calculator/')) {
      for (const amount of ['$1,829.80', '$1,725.50', '$1,440.00', '-$60.00', '228.73'])
        assert.ok(page.includes(amount), url);
      assert.ok(page.includes('href="' + origin + 'payback/' + (zh ? 'zh/' : '') + '"'), url);
    }
    const heading = page
      .match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
      .replace(/<[^>]+>/g, '')
      .trim();
    assert.ok(heading, 'Empty heading on ' + url);
    assert.ok(page.includes('<link rel="canonical" href="' + url + '"'), 'Canonical for ' + url);
    assert.doesNotMatch(page, /@@\w+@@|<meta[^>]*noindex/i, url);
    const group = Array.from(page.matchAll(/<link rel="alternate" hreflang="[^"]+" href="([^"]+)"/g), (m) => m[1]);
    languages.set(url, group);
    if (path.startsWith('app-monetization/')) {
      assert.doesNotMatch(html, /\[\[.*?\|.*?\]\]|@@root@@/, url);
      const record = JSON.parse(head.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
      assert.equal(record.mainEntityOfPage, url);
      assert.equal(record.inLanguage, zh ? 'zh-CN' : 'en');
      const payers = 10000 * 0.8 * (0.28 * 0.44 + 0.008);
      const required = (30000 / 25 - 64) / 2240;
      const gap = Math.round(30000 - payers * 25).toLocaleString('en-US');
      for (const figure of ['$' + (30000 / payers).toFixed(2), (required * 100).toFixed(2) + '%', gap]) {
        assert.ok(page.includes(figure), 'Missing trial example ' + figure + ' on ' + url);
      }
    }
    if (path.startsWith('cpi/')) {
      assert.ok(page.includes('id="payout-lag"') && page.includes('$0.74') && page.includes('$1.03'), url);
    }
  }
  for (const [url, home] of requiredLinks) {
    assert.ok(homeLinks.get(home)?.has(url), 'Missing canonical link on ' + home + ' to ' + url);
  }
  for (const [url, group] of languages) {
    assert.ok(new Set(group).size >= 2 && group.includes(url), 'Missing self alternate on ' + url);
    for (const alternate of group) {
      assert.ok(languages.get(alternate)?.includes(url), 'Missing return link from ' + alternate + ' to ' + url);
    }
  }
}
