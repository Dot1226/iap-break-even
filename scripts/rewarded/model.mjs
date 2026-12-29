// One eligible action per install per day. Weekly inputs include all zero-action installs.
export const fields = [
  ['price', 2, 10000, 'Pack price ($)', '付费包价格（美元）'],
  ['buyers', 3, 100, 'Buyers / installs (%)', '购买率（%）'],
  ['fee', 0, 100, 'Store fee (%)', '商店抽成（%）'],
  ['ecpm', 5, 10000, 'Net eCPM ($)', '千次展示净收入（美元）'],
  ['yieldPct', 20, 100, 'Paid impressions / actions (%)', '有效展示占完成次数（%）'],
  ['days1', 4, 7, 'Week 1 days / install', '第 1 周人均完成天数'],
  ['days2', 2, 7, 'Week 2 days / install', '第 2 周人均完成天数'],
  ['halfLife', 16, 520, 'Activity half-life (weeks)', '活跃度半衰期（周）'],
];

export function evaluateCohort(x) {
  for (const [name, , max] of fields) {
    if (!Number.isFinite(x[name]) || x[name] < (name === 'halfLife' ? 0.01 : 0) || x[name] > max)
      throw RangeError(name);
  }
  const pack = x.price * (x.buyers / 100) * (1 - x.fee / 100);
  const unit = ((x.yieldPct / 100) * x.ecpm) / 1000;
  const target = pack === 0 ? 0 : unit ? pack / unit : null;
  const observed = x.days1 + x.days2;
  // Weeks 3–52 and the single remaining day in week 53.
  function daysAt(h) {
    let days = observed;
    for (let w = 1; w <= 50; w++) days += x.days2 * 2 ** (-w / h);
    return days + (x.days2 / 7) * 2 ** (-51 / h);
  }
  const flat = observed + (x.days2 * 351) / 7;
  const scenarios = [...new Set([4, 12, 26, x.halfLife])]
    .sort((a, b) => a - b)
    .map((weeks) => {
      const days = daysAt(weeks);
      return { weeks, days, ads: days * unit };
    });
  const selected = scenarios.find((s) => s.weeks === x.halfLife);
  return { pack, unit, target, observed, flat, scenarios, selected };
}
