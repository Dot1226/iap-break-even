// Dates reflect published edits. Rebuilding an unchanged page must not advance its date.
export const updated = {
  report: '2026-12-19',
  economics: '2026-12-19',
  home: '2026-12-29',
  'rewarded-ads': '2026-12-29',
  invest: '2026-12-22',
  'iap-calculator': '2026-12-29',
  'app-monetization': '2026-12-20',
  payback: '2026-12-22',
  cpi: '2026-12-22',
  tokens: '2026-12-22',
  study: '2026-12-19',
  lab: '2026-12-19',
};

export function pageMetadata(page, html, zh) {
  const date = updated[page];
  if (!date) throw Error('Missing publication date for ' + page);
  const head = html.slice(0, html.indexOf('</head>'));
  const url = head.match(/<link rel="canonical" href="([^"]+)"/)[1];
  const description = head.match(/<meta name="description" content="([^"]+)"/)[1];
  const parts = [];
  if (zh) parts.push(`<meta name="dateUpdate" content="${date}">`);
  if (!head.includes('property="og:url"')) parts.push(`<meta property="og:url" content="${url}">`);
  if (!head.includes('property="og:description"'))
    parts.push(`<meta property="og:description" content="${description}">`);
  // The homepage, guide, report and payback calculator supply their own schema.
  if (['rewarded-ads', 'invest', 'cpi', 'tokens', 'study', 'lab', 'economics'].includes(page)) {
    const record = {
      '@context': 'https://schema.org',
      '@type': page === 'study' ? 'WebPage' : 'WebApplication',
      name: head.match(/<title>([^<]+)<\/title>/)[1],
      url,
      description,
      inLanguage: zh ? 'zh-CN' : 'en',
      dateModified: date,
      isAccessibleForFree: true,
    };
    if (record['@type'] === 'WebApplication') {
      record.applicationCategory = 'BusinessApplication';
      record.operatingSystem = 'Web';
    }
    const json = JSON.stringify(record).replaceAll('<', '\\u003c');
    parts.push(`<script type="application/ld+json">${json}</script>`);
  }
  return parts.length ? parts.join('\n') + '\n' : '';
}
