# What can a subscription app afford to pay per install?

[Try the calculator](https://dot1226.github.io/iap-break-even/cpi/) · [Watch 20 seconds](https://dot1226.github.io/iap-break-even/cpi/demo.mp4) · [中文试算](https://dot1226.github.io/iap-break-even/cpi/zh/) · [中文说明](#中文说明) · [Offline HTML](https://github.com/Dot1226/iap-break-even/releases/download/v2.2.0/CPI.html)

[![Calculator with the 12-month deadline selected](https://raw.githubusercontent.com/Dot1226/iap-break-even/v2.2.0/docs/assets/acquisition.png)](https://dot1226.github.io/iap-break-even/cpi/)

## A one-cent decision

Start with 500 paid installs per month, 6% conversion, a $9.99 monthly subscription and 10% monthly churn. Assume a 15% store fee, $1 of service per active subscriber, $200 monthly overhead, $2,000 upfront and a one-month payout delay. These are fictional inputs. The **maximum CPI** is the highest whole-cent cost per paid install that meets the selected cash deadline.

| Deadline | CPI ceiling | Monthly acquisition budget | Interpretation |
| --- | ---: | ---: | --- |
| Month 6 | — | — | Free installs still miss the deadline. |
| Month 12 | $1.03 | $515 | Cash is +$47.09 at M12. A $1.04 bid leaves −$12.91. |
| Month 18 | $1.72 | $860 | Six additional months allow $345 more per month. |
| Month 24 | $2.18 | $1,090 | The model ends here. Later performance is unknown. |

Choose a deadline, adjust the inputs, then open **Costs and payout timing**. Click any bar to compare the same business at another deadline. Copying a result shares a short summary. The file and transaction IDs stay local. Offline calculations need no connection. Video and documentation links require internet access.

### Calculation

Each month, existing payers retain at one minus churn and new installs convert immediately. Receipts arrive after the specified lag. All costs are paid immediately. Compute cumulative cash after upfront costs at zero ad spend, then divide by cumulative paid installs for each month from the deadline through M24. The smallest ratio is the sustainable CPI ceiling. Round down to cents. A negative minimum returns `null`, while zero means only free installs work.

Higher bids can change volume and conversion in practice. This model holds both fixed and excludes trial delays, organic traffic, annual plans and future changes in fee or refund rates. Use the [full model](https://dot1226.github.io/iap-break-even/?lang=en) for those decisions.

## How does payout delay change the maximum CPI?

For a subscription app targeting 12-month cash payback, increasing payout lag from one month to two lowers the maximum cost per install from **$1.03 to $0.74** in this example. The store still owes one additional month of proceeds. Subscriber count and earned revenue are unchanged.

| Payout delay | Maximum CPI for 12-month payback | Cash at month 12 at $1 CPI | Peak funding at $1 CPI | Payback at $1 CPI |
| --- | ---: | ---: | ---: | ---: |
| Same month | $1.34 | $2,055.07 | $2,839.18 | Month 10 |
| 1 month | $1.03 | $227.09 | $3,642.35 | Month 12 |
| 2 months | $0.74 | −$1,520.94 | $4,465.20 | Month 14 |
| 3 months | $0.46 | −$3,180.15 | $5,305.77 | Month 16 |

The last three columns hold the actual bid at $1. Only the second column solves for an affordable bid. These are fictional monthly plans with immediate conversion, constant volume and no trial or refund period. The calculation checks the cash balance every month from the deadline through month 24.

Run this from the repository root with Node.js 24. No install or account is required.

```sh
node --input-type=module <<'JS'
import { payback } from './scripts/acquisition/index.mjs'
const plan = {
  installs: 500, cpi: 1, conversionPct: 6, price: 9.99, churnPct: 10,
  feePct: 15, service: 1, overhead: 200, upfront: 2000
}
console.table([0, 1, 2, 3].map(lagMonths => {
  const result = payback({ ...plan, lagMonths }, 12)
  return {
    lagMonths, maxCPI: result.maxCpiCents === null ? null : result.maxCpiCents / 100,
    cashAt12: result.rows[11].cash.toFixed(2),
    peakFunding: result.funding.toFixed(2), paybackMonth: result.cashMonth
  }
}))
JS
```

[Monthly cash flow](../scripts/payback/model.mjs) · [Bid ceiling calculation](../scripts/acquisition/ceiling.mjs) · [Standalone script with optional CSV import](https://gist.github.com/Dot1226/4bfb767508ff3aace1c976cdeb06f195)

## Import RevenueCat transactions locally

1. Export a comparable monthly product and stable price window using [Scheduled Data Exports](https://www.revenuecat.com/docs/integrations/scheduled-data-exports/transactions). Supply a single uncompressed UTF-8 CSV up to 5 MiB. Dashboard charts and customer lists have different schemas. [Inspect the synthetic sample](https://github.com/Dot1226/iap-break-even/blob/main/scripts/acquisition/sample.csv).
2. Open **Import monthly revenue from RevenueCat**. Choose a file or **Use sample**. Review included rows, exclusions, duplicate revisions and estimated proceeds. No account connection is needed.
3. Select **Use proceeds per payment**. This replaces monthly price with estimated mean net proceeds and sets the store fee to zero. Enter conversion, churn, volume and costs separately. Reset restores the fictional baseline.

| Required columns | Interpretation |
| --- | --- |
| `store`, `store_transaction_id`, `renewal_number`, `updated_at` | Keep the latest version per store, transaction and renewal in this file. Resolve conflicting simultaneous revisions before importing. |
| `product_duration`, `is_auto_renewable`, `is_trial_period`, `is_sandbox` | Use billed production P1M auto-renewable transactions outside trial periods. |
| `purchase_price_in_usd`, `price_in_usd` | Require a positive original bill and use the refund-adjusted value. A fully refunded bill contributes zero to the average. |
| `tax_percentage`, `commission_percentage` | Decimal fractions of the original price basis. Use 0.15 for 15%. |

Estimate proceeds per transaction as `price_in_usd × (1 − tax_percentage − commission_percentage)`. Sum before rounding the mean down to cents. The sample has two eligible bills after deduplication, $12.75 total proceeds and a $6.37 applied value. An incomplete file may omit revised refunds. The import does not measure subscriber lifetime value or reconcile payouts. Never attach real transaction data to a public issue.

## JavaScript

Install the dependency-free ESM package from npm or [download the same archive from GitHub](https://github.com/Dot1226/iap-break-even/releases/download/v2.2.0/iap-break-even-2.2.0.tgz). It includes the monthly model, CSV parser, investment comparison, CLI, quick start and MIT license.

```sh
npm install iap-break-even@2.2.0
```

```js
import { payback, summarizeCSV } from 'iap-break-even'

const scenario = {
  installs: 500, cpi: 2, conversionPct: 6, price: 9.99, churnPct: 10,
  feePct: 15, service: 1, overhead: 200, upfront: 2000, lagMonths: 1
}
const result = payback(scenario, 12)
console.log(result.cashMonth, result.maxCpiCents, result.passes) // 22, 103, false
console.log(payback(scenario, 24).passes) // true
// Optional local calibration in a browser with a File from an input
// const { cents } = summarizeCSV(await file.text())
// const calibrated = payback({ ...scenario, price: cents / 100, feePct: 0 }, 12)
```

Supply all ten numeric fields. `installs` is monthly volume, `conversionPct`, `churnPct` and `feePct` are percentages from 0 to 100. Monetary inputs are USD. `service` is monthly per payer, `overhead` monthly overhead, `upfront` the initial investment and `lagMonths` whole months (0 to 24). Deadline is an integer from 1 to 24, default 12. Results include 24 monthly `rows`, peak `funding`, and sustained `milestones` for monthly profit, cumulative profit and cash. Missing milestones are `null`.

## GitHub Actions

For a starter project, save a fictional pricing baseline in a workflow. Change the scenario whenever a pricing proposal changes. This step runs on a runner with Bash and Node 22 or later. It exits with 1 for a missed target and 2 for invalid input. Outputs are `cash-month` and `max-cpi-cents`, each using `none` if unavailable.

```yaml
- uses: Dot1226/iap-break-even@v2.2.0
  with:
    deadline: '24'
    scenario: >
      {"installs":500,"cpi":2,"conversionPct":6,"price":9.99,"churnPct":10,
       "feePct":15,"service":1,"overhead":200,"upfront":2000,"lagMonths":1}
```

For a copyable README link or an iframe, see the [starter integration](https://github.com/Dot1226/iap-break-even/blob/main/docs/STARTERS.md).

## 中文说明

[打开计算器](https://dot1226.github.io/iap-break-even/cpi/zh/) · [观看演示](https://dot1226.github.io/iap-break-even/cpi/zh/demo.mp4)

**先定回本期限，再定投放上限。** 选择 6、12、18 或 24 个月，输入每月付费安装量、月价、付费转化率和月流失率。展开成本区填写抽成、服务成本、固定开支、初始投入和回款周期。点击横条切换期限，其他参数保持不变。

在示例中，每月安装 500 次，一年共 6,000 次。每次安装多付 $0.01，一年多花 $60。第 12 个月末的累计现金由 +$47.09 降至 −$12.91。以目标月到第 24 个月每月末的累计现金均非负为约束，上限向下取到美分。横线表示即使免费获客也无法达标。

**回款慢一个月，投放上限会变多少？** 假设每月付费获客 500 次安装，6% 付费，月价 $9.99，月流失率 10%，抽成 15%，每位订户月服务费 $1，月固定开支 $200，前期投入 $2,000。目标是一年内持续回本，次月到账时每次安装最多花 **$1.03**，两个月后到账时上限为 **$0.74**。如果都按 $1 投放，第 12 个月末累计现金余额分别为 +$227.09 和 −$1,520.94。销售额相同，差额来自尚未到账的一个月净收入。[四种回款周期与复算命令](#how-does-payout-delay-change-the-maximum-cpi)

**使用 RevenueCat 数据时**，先按同类月订阅商品和价格稳定期筛选交易导出 CSV。页面按最新版本去重，排除沙盒、试用及非月订阅交易，再按退款后金额扣除预估税费和佣金。点击应用后，月价改为每笔净额，商店抽成归零以避免重复扣费。示例数据的 2 笔有效交易合计 $12.75，按每笔 $6.37 试算。导入无法推断转化率、流失率和安装量。请勿把真实交易明细上传到 GitHub。

**程序接入**可直接使用上方 JavaScript 或 GitHub Actions 示例。金额输入单位是美元，费率传百分数，例如 15 表示 15%。输出的获客上限单位为美分。对包含试用、年费和 AI 加购的产品，建议回到[完整测算台](https://dot1226.github.io/iap-break-even/?lang=zh)复核。
