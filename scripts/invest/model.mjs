// All amounts are monthly USD, except the one-time upgrade. Use integer cents.
export function compareInvestment({
  months,
  upgrade,
  baseReceipts,
  baseCosts,
  newReceipts,
  newCosts,
  delay,
}) {
  const amounts = [upgrade, baseReceipts, baseCosts, newReceipts, newCosts];
  if (
    !Number.isInteger(months) ||
    months < 1 ||
    months > 60 ||
    !Number.isInteger(delay) ||
    delay < 0 ||
    delay > 60 ||
    amounts.some(
      (x) => !Number.isFinite(x) || x < 0 || x > 1e9 || Math.abs(x * 100 - Math.round(x * 100)) > 0.0001,
    )
  )
    throw RangeError('Use nonnegative currency amounts (up to two decimals) and whole months');
  const [investment, before, cost, after, expense] = amounts.map((x) => Math.round(x * 100));
  const rows = [];
  let peak = investment;
  for (let m = 0; m <= months; m++) {
    const keep = m * (before - cost);
    const build = -investment + before * Math.min(m, delay) + after * Math.max(m - delay, 0) - expense * m;
    const delta = build - keep;
    peak = Math.max(peak, -delta);
    rows.push({ month: m, keep: keep / 100, build: build / 100, delta: delta / 100 });
  }
  const month = rows.find((_, i) => rows.slice(i).every((r) => r.delta >= 0))?.month ?? null;
  return { rows, peak: peak / 100, month, delta: rows.at(-1).delta };
}
