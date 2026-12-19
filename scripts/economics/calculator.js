const el = (id) => document.getElementById(id);
const form = el('assumptions');
const t = (en, cn) => (zh ? cn : en);
const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const month = (n) => t('Month ' + n, '第 ' + n + ' 个月');
function loadRow() {
  const row = publicRow(location.hash);
  if (!row) return;
  const inputs = form.querySelectorAll('input');
  row.args.forEach((value, i) => (inputs[i].defaultValue = inputs[i].value = String(value)));
  el('sourceRow').hidden = false;
  const back = el('backToCase');
  back.hash = location.hash;
  back.textContent = t('Original plan ', '查看原始方案 ') + row.id + ' / ' + row.profile;
  el('language').hash = location.hash;
}
loadRow();
let results;
function update() {
  const inputs = Array.from(form.querySelectorAll('input'));
  const valid = inputs.every((e) => e.validity.valid);
  el('save').disabled = !valid || !el('opt').checked;
  if (!valid) {
    el('status').textContent = t('Check the highlighted inputs.', '请检查标出的输入项。');
    for (const node of document.querySelectorAll('dd,output')) node.textContent = '—';
    return;
  }
  const args = inputs.map((e) => e.valueAsNumber);
  const [, cpi, rate, price, churn, fee, service, , , , capital] = args;
  const { rows, funding, milestones } = project(args);
  const deficit = rows.find((r) => r.cash + capital < -1e-8);
  const contribution = price * (1 - fee / 100) - service;
  const ltv = rows.reduce((a, r) => a + contribution * (1 - churn / 100) ** (r.month - 1), 0);
  const gap = funding - capital;
  el('peak').textContent = money(funding);
  el('status').textContent =
    gap <= 1e-8
      ? t('Your reserve covers all 24 months.', '启动资金能覆盖 24 个月的现金缺口。')
      : t('First shortfall: ', '首次资金不足出现在') +
        (capital < args[8] - 1e-8 ? t('before launch', '上线前') : month(deficit.month)) +
        t('. Extra funding needed: ', '，还需预留 ') +
        money(gap);
  results = [
    milestones[2] ? month(milestones[2]) : t('Beyond 24 months or never', '24 个月内未回本'),
    money(rows[11].active * price),
    price ? ((100 * contribution) / price).toFixed(1) + '%' : '—',
    money(ltv),
    rate ? money((cpi * 100) / rate) : '—',
  ];
  results.forEach((v, i) => (el('m' + i).textContent = v));
}
form.oninput = update;
form.onsubmit = (e) => e.preventDefault();
form.onreset = () => {
  el('opt').checked = false;
  setTimeout(update);
};
el('opt').onchange = update;
el('save').onclick = () => {
  update();
  if (el('save').disabled) return;
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f6f9fc';
  ctx.fillRect(0, 0, 1200, 630);
  function line(text, x, y, size, color = '#111928') {
    ctx.fillStyle = color;
    ctx.font = '600 ' + size + 'px system-ui';
    ctx.fillText(text, x, y, 1030);
  }
  line('IAP Break-Even  /  ' + t('24-month plan', '24 个月方案'), 70, 88, 34, '#005edc');
  line(t('Peak funding needed', '所需资金峰值'), 70, 184, 32);
  line(el('peak').textContent, 70, 280, 80, '#005edc');
  line(t('Cash payback', '现金回本') + '     ' + results[0], 70, 373, 38);
  line(t('Contribution margin', '贡献毛利率') + '     ' + results[2], 70, 445, 38);
  line(t('Scenario only', '仅供方案评估') + '   /   github.com/Dot1226/iap-break-even', 70, 562, 27);
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = 'iap-cash-plan.png';
  a.click();
};
el('print').onclick = () => window.print();
update();
