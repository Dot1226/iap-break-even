// Conceptual illustration. The two paths use the same origin in time.
// Receipts overtake all payments at x = 432, y = 190.
export function drawing() {
  const paths = [];
  const x0 = 36,
    x1 = 620,
    cross = 432;
  const receipts = (x) => 190 - (x - cross) * (0.88 + 0.00105 * (x - cross));
  const costs = (x) => 190 - (x - cross) * 0.245;
  const d = (fn, a = x0, b = x1) =>
    'M' +
    a +
    ' ' +
    fn(a).toFixed(2) +
    ' Q' +
    (a + b) / 2 +
    ' ' +
    (2 * fn((a + b) / 2) - (fn(a) + fn(b)) / 2).toFixed(2) +
    ' ' +
    b +
    ' ' +
    fn(b).toFixed(2);
  // Fan of fine ink strokes. The lower edge is deliberately open, like a printed plate.
  for (let i = 1; i <= 43; i++) {
    const u = i / 43;
    const f = (x) =>
      receipts(x) + u * (414 - receipts(x)) * (0.12 + 0.88 * Math.pow((x - x0) / (x1 - x0), 1.32));
    paths.push('<path opacity="' + (0.62 * (1 - u) ** 1.45 + 0.02).toFixed(3) + '" d="' + d(f) + '"/>');
  }
  return `<svg viewBox="0 0 660 460" width="660" height="460" aria-hidden="true" fill="none">
 <defs>
 <pattern id="fine" patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(32)"><path d="M0 0V7" stroke="var(--primary)" opacity=".34" stroke-width="1.7"/></pattern>
 <pattern id="grid" patternUnits="userSpaceOnUse" width="36" height="36" x="0" y="10"><path d="M0 36V0H36" stroke="var(--rim)" stroke-width="1"/><path d="M0 3V0H3" stroke="var(--sub)" stroke-width="1.6"/></pattern>
 <radialGradient id="fade"><stop offset=".52" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></radialGradient>
 <mask id="vignette"><ellipse cx="330" cy="245" rx="400" ry="238" fill="url(#fade)"/></mask>
 </defs>
 <path fill="url(#grid)" mask="url(#vignette)" d="M0 0H660V460H0Z"/>
 <g stroke="var(--primary)" stroke-width="1.25">${paths.join('')}</g>
 <path fill="url(#fine)" d="${d(receipts, x0, cross)} L36 ${costs(x0)}Z"/>
 <path d="${d(costs)}" stroke="var(--ink)" stroke-width="2"/>
 <path class="inkstroke" pathLength="1" d="${d(receipts)}" stroke="var(--primary)" stroke-width="4"/>
 <g stroke="var(--sub)" stroke-dasharray="3 4"><path d="M432 191V414M36 414H620"/></g>
 <path d="M432 180V94H393M155 309V378H186" stroke="var(--primary)" stroke-width="1.2"/>
 <circle cx="155" cy="309" r="3.5" fill="var(--primary)"/>
 <path d="M36 410V418M432 408V420M620 410V418" stroke="var(--sub)"/>
 <circle cx="432" cy="190" r="15" fill="var(--primary)" opacity=".12"/>
 <circle cx="432" cy="190" r="8" fill="var(--primary)" stroke="var(--paper)" stroke-width="3"/>
 </svg>`;
}
