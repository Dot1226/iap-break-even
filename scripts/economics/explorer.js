const t = (en, cn) => (zh ? cn : en);
const el = (id) => document.getElementById(id);
const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const fields = ['caseNo', 'lag', 'factor'].map(el);
const normal = '#G0034-2-1';

function display(row) {
  const { args, profile, id } = row;
  const { rows, milestones, funding } = project(args);
  const { profit, cash } = rows.at(-1);
  el('scenario').textContent =
    id +
    ' / ' +
    profile +
    ' / ' +
    t(
      args[0] +
        ' installs per month, ' +
        args[2] +
        '% paid conversion, ' +
        money(args[3]) +
        ' monthly price, ' +
        money(args[6]) +
        ' service cost per subscriber.',
      '每月新增 ' +
        args[0] +
        ' 次安装，付费率 ' +
        args[2] +
        '%，月价 ' +
        money(args[3]) +
        '，每位订阅用户每月服务成本 ' +
        money(args[6]) +
        '。',
    );
  // Present the difference of the displayed figures so the ledger reconciles to the cent.
  const due = (Math.round(profit * 100) - Math.round(cash * 100)) / 100;
  [profit, due, cash].forEach((v, i) => (el('amount' + i).textContent = money(v)));
  const [monthly, earned, paid] = milestones;
  const note = paid
    ? t('Cash recovers in month ' + paid + '.', '第 ' + paid + ' 个月现金回本。')
    : earned
      ? t(
          'Profit recovers in month ' + earned + ', but pending payouts leave a cash deficit at month 24.',
          '第 ' +
            earned +
            ' 个月累计利润回正。到第 24 个月，仍有款项未到账，现金还差 ' +
            money(-cash) +
            ' 才能回本。',
        )
      : monthly
        ? t(
            'Operations break even in month ' +
              monthly +
              '. Immediate payouts alone would still leave a loss at month 24.',
            '第 ' + monthly + ' 个月单月收支平衡。但即使销售款当月到账，两年内仍收不回全部投入。',
          )
        : t(
            'The plan never sustains monthly break-even in this window.',
            '在这 24 个月内，单月收入未能持续覆盖成本。',
          );
  el('interpret').textContent =
    note + t(' Peak funding needed is ' + money(funding) + '.', '期间最多需要准备 ' + money(funding) + '。');
  const hash = '#' + id + '-' + row.lag + '-' + row.factor;
  el('language').hash = hash;
  el('openRow').hash = hash;
  el('copied').textContent = '';
  el('manualLink').hidden = true;
  el('ledger').hidden = false;
  el('invalid').hidden = true;
}
function load() {
  const row = publicRow(location.hash);
  const selected = row || publicRow(normal);
  fields[0].value = Number(selected.id.slice(1));
  fields[1].value = selected.lag;
  fields[2].value = selected.factor;
  display(selected);
  if (row) el('example').scrollIntoView({ block: 'start' });
}
el('example').hidden = false;
for (const input of fields)
  input.addEventListener('input', () => {
    if (!fields[0].validity.valid) {
      el('invalid').hidden = false;
      el('ledger').hidden = true;
      return;
    }
    const hash =
      '#G' + String(fields[0].valueAsNumber).padStart(4, '0') + '-' + fields[1].value + '-' + fields[2].value;
    const row = publicRow(hash);
    if (row) {
      history.replaceState(null, '', hash);
      display(row);
    }
  });
el('permalink').onclick = async () => {
  const url = location.origin + location.pathname + el('openRow').hash;
  try {
    await navigator.clipboard.writeText(url);
    el('copied').textContent = t('Copied', '已复制');
  } catch {
    const link = el('manualLink');
    link.value = url;
    link.hidden = false;
    link.focus();
    link.select();
  }
};
addEventListener('hashchange', load);
load();
