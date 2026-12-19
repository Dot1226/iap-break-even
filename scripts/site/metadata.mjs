// Dates reflect published edits. Rebuilding an unchanged page must not advance its date.
const updated = {
  report: '2026-12-19',
  economics: '2026-12-19',
  home: '2026-12-19',
  'app-monetization': '2026-12-19',
  payback: '2026-12-19',
  cpi: '2026-12-19',
  tokens: '2026-12-19',
  study: '2026-12-19',
  lab: '2026-12-19',
};

export function chineseMetadata(page, html) {
  const date = updated[page];
  if (!date) throw Error('Missing publication date for ' + page);
  const parts = [`<meta name="dateUpdate" content="${date}">`];
  // The homepage, guide and payback calculator supply their own schema.
  if (['cpi', 'tokens', 'study', 'lab', 'report', 'economics'].includes(page)) {
    const head = html.slice(0, html.indexOf('</head>'));
    const record = {
      '@context': 'https://schema.org',
      '@type': ['study', 'report'].includes(page) ? 'WebPage' : 'WebApplication',
      name: head.match(/<title>([^<]+)<\/title>/)[1],
      url: head.match(/<link rel="canonical" href="([^"]+)"/)[1],
      description: head.match(/<meta name="description" content="([^"]+)"/)[1],
      inLanguage: 'zh-CN',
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
  return parts.join('\n') + '\n';
}
