// Follow one group of installs for 12 months. All three routes use the same acquisition spend.
export const inputs = [
  // key, English label, Chinese label, initial, min, max
  ['installs', 'Installs', '安装量', 1000, 1, 10000000],
  ['cpi', 'Cost per install ($)', '每次安装成本（美元）', 1.5, 0, 10000],
  ['fee', 'Store fee (%)', '商店抽成（%）', 15, 0, 100],
  ['price', 'Monthly price ($)', '订阅月价（美元）', 5, 0, 10000],
  ['paid', 'Subscribe (%)', '订阅转化率（%）', 6, 0, 100],
  ['churn', 'Monthly churn (%)', '月流失率（%）', 10, 0, 100],
  ['unlock', 'Price ($)', '买断价格（美元）', 29, 0, 100000],
  ['buyers', 'Buy once (%)', '买断转化率（%）', 7, 0, 100],
  ['views', 'Ad views per install in year 1', '首年每次安装带来的广告展示数', 180, 0, 1000000],
  ['ecpm', 'Net eCPM ($)', '千次展示净收入（美元）', 8, 0, 10000],
];
export function compare(x) {
  let months = 0;
  for (let i = 0; i < 12; i++) months += (1 - x.churn / 100) ** i;
  const spend = x.installs * x.cpi;
  const keep = 1 - x.fee / 100;
  const sub = ((x.installs * x.paid) / 100) * months * x.price;
  const sale = ((x.installs * x.buyers) / 100) * x.unlock;
  const ads = ((x.installs * x.views) / 1000) * x.ecpm;
  const rows = [sub * keep, sale * keep, ads].map((net) => ({ net, balance: net - spend }));
  return {
    rows,
    spend,
    months,
    target: x.ecpm > 0 ? (Math.max(rows[0].net, rows[1].net) * 1000) / (x.installs * x.ecpm) : null,
  };
}

// Solve for churn at which subscription and unlock receipts match.
// Both routes use the same acquisition cost and store fee.
export function crossover(x) {
  if (x.fee === 100 || !x.price || !x.paid) return null;
  const target = (x.unlock * x.buyers) / (x.price * x.paid);
  if (target < 1 || target > 12) return null;
  if (target === 1) return 100;
  if (target === 12) return 0;
  let low = 0,
    high = 100;
  for (let i = 0; i < 48; i++) {
    const churn = (low + high) / 2;
    if (compare({ ...x, churn }).months > target) low = churn;
    else high = churn;
  }
  return (low + high) / 2;
}
