import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { origin } from './identity.mjs';

// Check the response a reader without JavaScript receives, before publishing.
export function checkPages(site, paths) {
  const expected = new Set(paths.map(path => origin + path));
  const languages = new Map();
  assert.equal(expected.size, paths.length, 'Duplicate sitemap URL');
  for (const path of paths) {
    const html = readFileSync(join(site, path, 'index.html'), 'utf8');
    const page = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
    const url = origin + path;
    const heading = page.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1].replace(/<[^>]+>/g, '').trim();
    assert.ok(heading, 'Empty heading on ' + url);
    assert.ok(page.includes('<link rel="canonical" href="' + url + '"'), 'Canonical for ' + url);
    assert.doesNotMatch(page, /@@\w+@@|<meta[^>]*noindex/i, url);
    const group = Array.from(page.matchAll(/<link rel="alternate" hreflang="[^"]+" href="([^"]+)"/g), m => m[1]);
    languages.set(url, group);
    if (path.startsWith('cpi/')) {
      assert.ok(page.includes('id="payout-lag"') && page.includes('$0.74') && page.includes('$1.03'), url);
    }
  }
  for (const [url, group] of languages) {
    if (group.length) assert.ok(group.includes(url), 'Missing self alternate on ' + url);
    for (const alternate of group) {
      assert.ok(languages.get(alternate)?.includes(url), 'Missing return link from ' + alternate + ' to ' + url);
    }
  }
}
