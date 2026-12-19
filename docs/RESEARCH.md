# Subscription App Economics Report 2026

[Read in English](https://dot1226.github.io/iap-break-even/report/) · [中文报告](https://dot1226.github.io/iap-break-even/report/zh/) · [CSV snapshot](https://raw.githubusercontent.com/Dot1226/iap-break-even/d6e9a699949a7fe025eabd385a5276d6258250fe/report/plans.csv) · [Summary JSON](https://dot1226.github.io/iap-break-even/report/summary.json)

**How much of a cash deficit can payout timing explain?** Across the same 1,000 fictional subscription plans, 712 recover the initial investment within 24 months when proceeds arrive immediately. With a two-month payout lag, 583 recover it. This is a controlled comparison. None of these rows describe actual customers or market shares.

## What changes when cash arrives late?

| By the end of month 24 | Same month | Two months later |
| --- | ---: | ---: |
| Monthly operating costs covered | 920 | 920 |
| Cumulative profit nonnegative | 712 | 712 |
| Cumulative cash nonnegative | 712 | 583 |

At a two-month lag, 337 plans cover ongoing costs but still have a cash deficit. In 208, cumulative earnings fall short of all costs including the initial investment. The other 129 have already earned enough, but the last payments are outstanding. Accelerating settlement alone can only resolve the second group's month-24 deficit.

[Open G0034](https://dot1226.github.io/iap-break-even/report/#G0034-2-1). Its $4,525.19 cumulative profit less $4,665.92 in outstanding proceeds leaves a $140.73 deficit. [Edit the assumptions](https://dot1226.github.io/iap-break-even/economics/#G0034-2-1) to see how much funding is needed before the end of the forecast.

## What the rows represent

Ten [starting profiles](../scripts/lab/data.mjs) each use four churn factors, five prices and five paid conversion factors. See [the parameter grid](../scripts/study/data.mjs). Each plan gets five payout delays (0 to 4 months) and two service cost multipliers (1 or 2). The new lag replaces the profile's original lag. All 10,000 rows carry equal weight. No statistical sampling or store transaction data is involved.

The [monthly model](../scripts/payback/model.mjs) assumes a constant number of installs and a constant monthly churn probability. New payers start immediately. Subscription fees accrue for active subscribers each month. The store remits net proceeds after the specified delay. Costs are paid as incurred. Taxes, trials, annual billing, refunds and financing costs are outside the model.

| Columns | Interpretation |
| --- | --- |
| `case_id`, `profile` | Matched plan and fictional product category. IDs run from G0001 to G1000. |
| `cost_multiplier`, `payout_months` | Together with `case_id` these uniquely identify a row. |
| `monthly_installs`, `cpi` | Installs per month and USD spent per install. |
| `paid_pct`, `churn_pct`, `fee_pct` | Paid conversion, monthly churn and store commission in percentage points. A value of 6 means 6%. |
| `monthly_price`, `service_per_active` | USD per active subscriber per month. The service cost already includes the multiplier. |
| `monthly_fixed`, `upfront` | Monthly overhead and the initial outlay, in USD. |
| `monthly_profit_month`, `profit_payback_month`, `cash_payback_month` | First month when monthly operating profit, cumulative profit or cumulative cash, respectively, stays nonnegative through month 24. Empty means no such month in the window. |
| `peak_funding`, `cash_m24` | Largest cash shortfall including setup, and closing cash after 24 months, in USD. |

## Reproduce the result without installing packages

Download the CSV above as `plans.csv`. Run this Python 3 example in the same directory.

```python
import csv
from pathlib import Path
from hashlib import sha256

data = Path("plans.csv").read_bytes()
assert sha256(data).hexdigest() == "3ab2ab75040d00d4eef2aa58bc8432cbb5f75b340787eaff8173dcbf227c1e18"
rows = list(csv.DictReader(data.decode("utf-8").splitlines()))
assert len(rows) == 10_000
def recovered(delay):
    return {r["case_id"] for r in rows
            if r["cost_multiplier"] == "1" and r["payout_months"] == delay
            and r["cash_payback_month"]}

now, later = recovered("0"), recovered("2")
assert later <= now
print(len(now), len(later), len(now - later))  # 712 583 129
```

To regenerate the data directly from source with Node 24, see [local commands](TOOLS.md#reproduce-the-2026-report). The generator checks 240,000 monthly cash balances against a separate cohort sum and verifies the peak funding and sustained cash recovery month for every row.

## Cite and reuse

> Dot1226 (2026). Subscription App Economics Report 2026. IAP Break-Even, dataset version 2026.1. Published December 19, 2026. [Report](https://dot1226.github.io/iap-break-even/report/) and [versioned CSV](https://raw.githubusercontent.com/Dot1226/iap-break-even/d6e9a699949a7fe025eabd385a5276d6258250fe/report/plans.csv).

The code and dataset are available under the [MIT license](../LICENSE). When quoting a count, include the horizon, delay, cost multiplier and denominator. A link fragment such as `#G0034-2-1` identifies the plan, payout delay and multiplier in that order.

## 中文引用说明

这份数据包含 1,000 组虚构的订阅方案，每组有 5 种到账周期和 2 档服务成本。每行都能按方案编号、到账月数和成本倍数定位。所有金额均为美元，月份留空表示 24 个月内未达到目标。每位订阅用户的服务成本已计入倍数。

基准服务成本下，回款延迟两个月，有 920 组能覆盖当月成本，712 组累计利润非负，583 组已收回全部现金投入。其余 337 组中，208 组累计利润仍为负，129 组累计利润非负但回款尚未到账。各组权重相同，结果不能用于推断行业回本率。

引用时请注明 Dot1226，《2026 订阅应用回本报告》，IAP Break-Even，数据版本 2026.1，2026 年 12 月 19 日。可直接链接 [G0034 方案](https://dot1226.github.io/iap-break-even/report/zh/#G0034-2-1) 或[调整输入](https://dot1226.github.io/iap-break-even/economics/zh/#G0034-2-1)。
