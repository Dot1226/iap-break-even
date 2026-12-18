import {labels} from './en';

export function language() {
  const preferred = new URLSearchParams(location.search).get('lang');
  if (preferred === 'en' || preferred === 'zh') return preferred;
  try { if (localStorage.getItem('iap-language') === 'en') return 'en'; } catch { /* file mode */ }
  return 'zh';
}

// The model returns diagnostic sentences with numeric values between known phrases.
// Match complete labels first and longer sentence fragments before individual units.
const fragments = Object.keys(labels).sort((a,b)=>b.length-a.length)
  .map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const parts = new RegExp(fragments.join('|'), 'gu');
export function translate(s:string) {
  if (!/[\u4e00-\u9fff]/.test(s)) return s;
  if (labels[s.trim()]) return s.replace(s.trim(), () => labels[s.trim()]);
  return s.replace(parts, v => ' '+labels[v]+' ').replace(/\s+/g,' ').trim()
    .replace(/（/g,'(').replace(/）/g,')').replace(/，/g,', ').replace(/。/g,'.');
}
export function ui(s:string) { return typeof document!=="undefined" && document.documentElement.lang==='en' ? translate(s) : s; }
