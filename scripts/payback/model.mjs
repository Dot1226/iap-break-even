// A deliberately small, monthly-only teaching model, separate from the cohort engine.
export function project([installs, cpi, conversion, price, churn, fees, service, overhead, upfront, lag]) {
  const rows = [];
  let active = 0, profit = -upfront, cash = -upfront, funding = upfront;
  for (let month = 1; month <= 24; month++) {
    active = active * (1 - churn / 100) + installs * conversion / 100;
    const earned = active * price * (1 - fees / 100);
    const received = lag === 0 ? earned : (rows[month - 1 - lag]?.earned ?? 0);
    const cost = installs * cpi + overhead + active * service;
    const net = earned - cost;
    profit += net;
    cash += received - cost;
    funding = Math.max(funding, -cash);
    rows.push({ month, active, earned, received, cost, net, profit, cash });
  }
  // Treat sub-cent rounding noise as zero. Require recovery to hold through month 24.
  const milestones = ['net', 'profit', 'cash'].map(key =>
    rows.find((_, i) => rows.slice(i).every(row => row[key] >= -1e-8))?.month ?? null
  );
  return { rows, funding, milestones };
}
