# IAP Break-Even

Financial models for subscription app developers. Check cash payback, maximum CPI and the incremental return on an upgrade. Runs locally with Node.js 22+. MIT. All examples are fictional.

[Calculator](https://dot1226.github.io/iap-break-even/payback/) · [Full guide](https://github.com/Dot1226/iap-break-even/blob/main/README.en.md) · [中文](https://github.com/Dot1226/iap-break-even/blob/main/README.zh-CN.md)

## Install and run

```sh
npm install iap-break-even@2.2.0
npx iap-break-even quick 500 2 6 9.99 10 15 1 200 2000 1
npx iap-break-even example > scenario.json
npx iap-break-even full scenario.json
```

[Download the same archive from GitHub](https://github.com/Dot1226/iap-break-even/releases/download/v2.2.0/iap-break-even-2.2.0.tgz). The quick arguments follow the fields in the object below. Use monthly paid installs, USD and percentages from 0 to 100. All CLI reports are JSON. Keep exports private.

```js
import { payback, compareInvestment, summarizeCSV } from 'iap-break-even'
const plan = {
  installs: 500, cpi: 2, conversionPct: 6, price: 9.99, churnPct: 10,
  feePct: 15, service: 1, overhead: 200, upfront: 2000, lagMonths: 1
}
const r = payback(plan, 12)
console.log(r.cashMonth, r.maxCpiCents, r.passes) // 22 103 false
const upgrade = compareInvestment({
  months: 12, upgrade: 3000, baseReceipts: 2000, baseCosts: 1200,
  newReceipts: 2600, newCosts: 1400, delay: 1
})
console.log(upgrade.delta) // 1200
```

Run `npx iap-break-even invest upgrade.json` with the second input object saved as JSON. The investment comparison measures future differences from maintaining the app. Payback checks for sustained nonnegative cash through month 24. For CSV inputs see the [RevenueCat schema](https://github.com/Dot1226/iap-break-even/blob/main/docs/ACQUISITION.md#import-revenuecat-transactions-locally).

## MCP over standard input and output

From a project with the package installed, use the command `npx` and arguments `["--offline","iap-break-even","mcp"]`. Tools include `iap_payback` for a monthly plan and `iap_scenario` for a full scenario, and `iap_invest` for the upgrade comparison. A client may forward prompts to a model provider. Use synthetic inputs. [Source and limits](https://github.com/Dot1226/iap-break-even/blob/main/docs/TOOLS.md)
