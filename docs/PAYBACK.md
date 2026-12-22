# When will a profitable subscription app pay for itself?

[One-month payout](https://dot1226.github.io/iap-break-even/payback/) · [Two-month payout](https://dot1226.github.io/iap-break-even/payback/#v1=500,2,6,9.99,10,15,1,200,2000,2) · [中文](https://dot1226.github.io/iap-break-even/payback/zh/) · [Source](../scripts/payback/model.mjs)

![At month 24, cash is positive $2,181 after one month of payout lag and negative $141 after two. Profit is unchanged.](assets/payout-comparison.png)

With $7,000 available, the first plan has about $409 of headroom. The second falls short by about $975. The first profitable month is 8 in both cases. Cumulative profit recovers the initial cost in month 19. Cash recovers in month 22 under the first plan and stays short at the end of the second.

## Check each month

This fictional example buys 500 installs every month at $2 per install. Six percent subscribe at $9.99. Each month 10% of existing subscribers churn before billing. The store keeps 15%. Service costs $1 per paying subscriber each month, overhead is $200 per month and initial investment is $2,000.

1. Active subscribers equal 90% of last month’s active subscribers plus 30 new payers.
2. Monthly earned proceeds equal active subscribers × $9.99 × 85%.
3. Monthly costs equal $1,000 in acquisition plus $200 overhead plus $1 per active subscriber.
4. Cumulative profit starts at −$2,000 and adds earned proceeds less costs. Cumulative cash starts at the same level but uses receipts from one or two months earlier. Receipts before launch are zero.
5. A milestone must hold through month 24. Peak funding is the largest cumulative cash deficit including month zero.

The extra $2,322 outstanding at month 24 differs from the $1,384 increase in peak cash needs. They measure different dates. This model excludes refunds, taxes, free trials, organic traffic, annual plans and intramonth swings.

From a checkout, run the monthly API with Node.js 22 or later. The columns are payout lag, cash recovery month, peak funding, cumulative profit and cumulative cash at month 24.

```sh
node --input-type=module <<'JS'
import { payback } from './scripts/acquisition/index.mjs'
const plan = {
  installs: 500, cpi: 2, conversionPct: 6, price: 9.99, churnPct: 10,
  feePct: 15, service: 1, overhead: 200, upfront: 2000
}
for (const lagMonths of [1, 2]) {
  const { cashMonth, funding, rows } = payback({ ...plan, lagMonths }, 24)
  console.log(lagMonths, cashMonth ?? '>24', Math.round(funding),
              Math.round(rows[23].profit), Math.round(rows[23].cash))
}
JS
```

## 中文复算

每月 500 次安装，每次 2 美元。每月新增 30 位付费订户，老订户续订率 90%。月价 9.99 美元，抽成 15%。成本包含每月 1,000 美元获客、200 美元固定支出、每名活跃订户每月 1 美元服务费和一次性投入 2,000 美元。

初始可用资金为 7,000 美元时，[一个月到账](https://dot1226.github.io/iap-break-even/payback/zh/)最紧张时还剩约 409 美元，[两个月到账](https://dot1226.github.io/iap-break-even/payback/zh/#v1=500,2,6,9.99,10,15,1,200,2000,2)则缺约 975 美元。两者第 24 个月累计利润相同，现金差额来自未到账收入。回本要求从该月起至第 24 月末累计现金持续非负。公式和代码见上方，完整队列模型另见[计算口径](MODEL.md)。
