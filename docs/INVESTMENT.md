# Should I fund the next release?

[Try it in English](https://dot1226.github.io/iap-break-even/invest/) · [中文试算](https://dot1226.github.io/iap-break-even/invest/zh/) · [Editable inputs](examples/upgrade.json) · [Implementation](../scripts/invest/model.mjs)

A fictional app collects $2,000 and spends $1,200 per month. An upgrade costs $3,000 today. Starting next month expenses rise to $1,400. Net receipts remain $2,000 for the first month, then rise to $2,600. A positive cash flow in both plans can hide a poor investment.

| From today | Maintain | Upgrade | Increment |
|---|---:|---:|---:|
| Today | $0 | −$3,000 | −$3,000 |
| Month 1 | $800 | −$2,400 | −$3,200 |
| Month 9 | $7,200 | $7,200 | $0 |
| Month 12 | $9,600 | $10,800 | +$1,200 |

The incremental gap peaks at $3,200. Eight months of $400 gains close it at month 9. If new receipts reach only $2,400, the extra $200 per month leaves the upgrade **$1,000 behind** at month 12.

## Reuse the calculation

Run from the repository root on Node.js 22 or later.

```sh
node skills/iap-break-even/scripts/iap.mjs invest docs/examples/upgrade.json
```

```js
import { compareInvestment } from './scripts/invest/model.mjs'
const result = compareInvestment({
  months: 12, upgrade: 3000, baseReceipts: 2000, baseCosts: 1200,
  newReceipts: 2600, newCosts: 1400, delay: 1
})
console.log(result.month, result.peak, result.delta) // 9 3200 1200
```

At month m, subtract the one-time investment and m months of additional costs from the difference in monthly receipts multiplied by max(0, m − delay). The earliest month with a nonnegative difference through the selected horizon is the crossover. A null month means no sustained crossover inside that window. Use actual net receipts after refunds and fees. Amounts in USD are limited to cents. Months range from 1 to 60, delay from 0 to 60.

Both plans start from the same history. The comparison does not discount cash flows, infer adoption or estimate total runway. Check the [whole project](https://dot1226.github.io/iap-break-even/payback/) separately.

## 追加投入还是维持现状

只比较从今天开始不同的资金流。过去的开发费已由两个方案共同承担。虚构案例中，第一月新增支出 200 美元，新增收入还未到账，加上 3,000 美元开发费，新增缺口达到 3,200 美元。从第二月起每月净增加 400 美元，到第 9 月追平。若新版本每月只到账 2,400 美元，第 12 月仍比维持现状少 1,000 美元。

计算时填入实际到账净额。延迟期间维持原收入，升级后的每月成本立即生效。最大新增缺口表示相对于维持现状的资金压力，不能代替整个项目的启动资金。假设各阶段金额固定，不考虑折现。修改上方 JSON 后执行同一命令即可复算。
