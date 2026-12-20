import { compare } from './iap-model.mjs';

// Render locally. In private mode only the ordering (including ties) is drawn.
export function shareCard(canvas, x, zh, numbers) {
  const ctx = canvas.getContext('2d');
  const t = (en, cn) => (zh ? cn : en);
  const ink = '#131925',
    blue = '#075dd6',
    sub = '#485970';
  const labels = zh ? ['月订阅', '一次买断', '广告'] : ['Subscription', 'One-time purchase', 'Ads'];
  const rows = compare(x)
    .rows.map(({ balance }, i) => ({ label: labels[i], value: Math.round(balance * 100) / 100 }))
    .sort((a, b) => b.value - a.value);
  const money = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n || 0);
  const rect = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const text = (s, x, y, size, color = ink, align = 'left', width = 1280) => {
    ctx.fillStyle = color;
    ctx.font = '600 ' + size + 'px "Familjen Grotesk",system-ui,sans-serif';
    ctx.textAlign = align;
    ctx.fillText(s, x, y, width);
  };
  rect(0, 0, 1440, 756, '#f6f9fc');
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 2; j++) rect(74 + 14 * i, 63 - 10 * i + 16 * j, 8, 12, blue);
  }
  text('IAP Break-Even', 132, 86, 35);
  text(t('YEAR 1   /   USD', '首年   /   美元'), 1364, 84, 28, sub, 'right');
  text(t('After acquisition costs', '扣除获客费后，哪种模式收入更高？'), 74, 198, 70);
  text(
    numbers
      ? t('Net revenue less acquisition spend. Operating costs excluded.', '净收入扣除获客支出，未计运营成本。')
      : t(
          'Ranked by balance before operating costs. Amounts hidden.',
          '按扣除获客费后的余额排序，未计运营成本。金额已隐藏。',
        ),
    76,
    254,
    31,
    sub,
  );
  let rank = 0;
  rows.forEach(({ label, value }, i) => {
    if (!i || rows[i - 1].value !== value) rank = i + 1;
    const y = 300 + 107 * i;
    const top = rank === 1;
    rect(74, y, 1292, 99, top ? blue : '#e7eef6');
    const color = top ? 'white' : ink;
    text('0' + rank, 108, y + 66, 37, color);
    text(label, 215, y + 66, 44, color);
    text(numbers ? money(value) : '—', 1324, y + 66, 44, color, 'right', 655);
  });
  text(t('Illustrative comparison', '示例测算'), 74, 704, 29, sub);
  text('github.com/Dot1226/iap-break-even', 1364, 704, 30, blue, 'right');
}

export function setupShare(zh) {
  const panel = document.querySelector('#share-panel');
  const open = document.querySelector('#share-open');
  const opt = panel.querySelector('input');
  const canvas = panel.querySelector('canvas');
  const status = panel.querySelector('[role=status]');
  const fallback = panel.querySelector('textarea');
  const page = document.querySelector('link[rel=canonical]').href;
  const t = (en, cn) => (zh ? cn : en);
  let plan, hash, link;
  function refresh() {
    link = page + (opt.checked && hash ? '#' + hash : '');
    shareCard(canvas, plan, zh, opt.checked);
    const text = t(
      'Compare subscriptions, one-time purchases and ads for one group of installs.',
      '同一批新增用户，订阅、买断和广告哪种更划算？',
    );
    panel.querySelector('#post-x').href =
      'https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) + '&url=' + encodeURIComponent(link);
    panel.querySelector('#post-in').href =
      'https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(link);
    fallback.value = status.textContent = '';
    fallback.hidden = true;
  }
  open.onclick = () => {
    opt.checked = false;
    refresh();
    panel.showModal();
    document.fonts.ready.then(() => {
      if (panel.open) shareCard(canvas, plan, zh, opt.checked);
    });
  };
  opt.onchange = refresh;
  panel.onclose = () => {
    opt.checked = false;
    refresh();
  };
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = t('Copied', '已复制');
      fallback.hidden = true;
    } catch {
      fallback.hidden = false;
      fallback.value = value;
      fallback.select();
      status.textContent = t('Select and copy the text below.', '请手动复制下方内容。');
    }
  }
  panel.querySelector('#copy-url').onclick = () => copy(link);
  panel.querySelector('#copy-embed').onclick = () =>
    copy(
      '<iframe title="IAP Break-Even" src="' +
        link.replaceAll('&', '&amp;') +
        '" width="100%" height="900" loading="lazy"></iframe>',
    );
  panel.querySelector('#save-png').onclick = () => {
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'IAP-Break-Even.png';
    a.click();
  };
  return (next, params) => {
    plan = next;
    hash = params;
    open.hidden = !next;
  };
}
