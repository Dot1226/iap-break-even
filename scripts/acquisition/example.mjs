import { calculate } from './ceiling.mjs';
import { project } from '../payback/model.mjs';

// This reference table stays fixed while the visitor edits the calculator.
export function example(zh) {
  const t = (en, cn) => zh ? cn : en;
  const money = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const rows = [0, 1, 2, 3].map(lag => {
    const cap = calculate(12, 500, 9.99, 6, 10, lag, 15, 1, 200, 2000);
    const { rows, milestones } = project([500, 1, 6, 9.99, 10, 15, 1, 200, 2000, lag]);
    return { lag, bid: money(cap / 100), cash: money(rows[11].cash), month: milestones[2] };
  });
  const cell = (tag, en, cn) => `<${tag} data-en="${en}" data-zh="${cn}">${t(en, cn)}</${tag}>`;
  const [one, two] = rows.slice(1);
  return `<article id="payout-lag">
    ${cell('h2', 'How does payout delay affect cost per install?', '商店晚一个月回款，每次安装还能花多少钱？')}
    ${cell('p',
      `For a subscription app targeting cash payback in 12 months, the maximum cost per install (CPI) falls from ${one.bid} to ${two.bid} when payouts take two months instead of one in this example. You pay for ads immediately, but one more month of sales is still outstanding.`,
      `这款订阅 App 希望一年内回本。商店回款从次月延至两个月后，每次安装成本（CPI）上限从 ${one.bid} 降至 ${two.bid}。广告费当月就要付，到第 12 个月时，手里少了一整个月的销售回款。`)}
    <table>
      ${cell('caption', 'Fixed example · Cash and payback use a $1 CPI', '固定算例 · 现金余额与回本月份按每次安装 $1 计算')}
      <thead><tr>${cell('th','Lag (mo)','延迟月数')}${cell('th','Max CPI','出价上限')}${cell('th','Cash at M12','第 12 月余额')}${cell('th','Payback (mo)','回本月份')}</tr></thead>
      <tbody>${rows.map(r => `<tr><th scope="row">${r.lag}</th><td>${r.bid}</td><td>${r.cash}</td><td>${r.month}</td></tr>`).join('')}</tbody>
    </table>
    ${cell('p',
      'Assume 500 paid installs per month, 6% paid conversion, a $9.99 monthly price, 10% monthly churn, a 15% store fee, $1 per subscriber per month in service costs, $200 monthly overhead and $2,000 upfront. The bid ceiling keeps cash nonnegative from month 12 through month 24.',
      '假设每月付费获客 500 次安装，6% 转为付费用户，月价 $9.99，月流失率 10%，商店抽成 15%，每名订户每月服务成本 $1，每月固定支出 $200，前期投入 $2,000。出价上限要求第 12 至 24 月的累计现金余额始终不低于零。')}
    ${cell('h3', 'What can I calculate from a RevenueCat CSV?', '用 RevenueCat 交易数据能算出什么？')}
    ${cell('p',
      'Import a monthly subscription CSV locally to estimate net proceeds per payment after refunds, tax and store fees. Apply that amount and the calculator sets the fee to zero. Supply install volume, conversion rate, churn and payout delay separately.',
      '在本机导入同一月订阅商品的交易 CSV，估算扣除退款、税费和平台费用后每笔实际可得的金额。应用该金额后工具会将抽成设为零，避免重复扣费。安装量、付费转化率、流失率与回款延迟仍需单独填写。')}
    <a href="https://gist.github.com/Dot1226/4bfb767508ff3aace1c976cdeb06f195" data-en="Reproduce the table with Node.js" data-zh="用 Node.js 复算这张表">${t('Reproduce the table with Node.js','用 Node.js 复算这张表')}</a>
  </article>`;
}
