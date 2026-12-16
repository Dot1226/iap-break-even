# IAP Break-Even

**How much can you spend on an install and still afford to serve that customer?**

[![Verify](https://github.com/sunchupeng/iap-break-even/actions/workflows/ci.yml/badge.svg)](https://github.com/sunchupeng/iap-break-even/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/sunchupeng/iap-break-even?color=1967d2)](https://github.com/sunchupeng/iap-break-even/releases/latest) [![License](https://img.shields.io/badge/license-MIT-087c57)](LICENSE)

**[Live demo](https://sunchupeng.github.io/iap-break-even/)** · [Download the offline app](https://github.com/sunchupeng/iap-break-even/releases/latest/download/IAP.html) · [Example inputs](docs/examples/ai-subscription.json) · [中文](README.md) · [MIT](LICENSE)

IAP Break-Even is a browser-based financial simulator for subscription apps and AI products that sell token packs. The dashboard is in Simplified Chinese. It runs locally, requires no account or API key, and exports JSON scenarios and seven-sheet Excel workbooks.

![The example AI subscription app clears 100% unit ROI but still loses money over twelve months.](docs/assets/dashboard.png)

## The $1.08 million gap

An annual subscriber pays today. You may owe them another eleven months of inference. What happens if you count the sale now and account for that remaining cost later?

Run the same synthetic AI business three times, changing only cost per install. All amounts are USD over a 12-month forecast.

| CPI | Day 180 contribution ROI | Sustained monthly profit from | Cumulative bookings profit | After remaining service costs |
| ---: | ---: | :---: | ---: | ---: |
| $2.45 | 102.0% | — | −$1,507,176 | −$2,168,738 |
| $2.00 | 125.0% | Month 9 | −$872,342 | −$1,682,755 |
| $1.50 | 166.7% | Month 6 | +$279,765 | **−$800,785** |

At $1.50 per install, about $1.08 million in future costs remain on orders already sold. The [example tests](src/engine/__tests__/readme.test.ts) check all three rows against the model.

## Reproduce it

Try the [live dashboard](https://sunchupeng.github.io/iap-break-even/) with sample data. Use the offline build for confidential scenarios.

1. Get `IAP.html` and `ai-subscription.json` from the [latest release](https://github.com/sunchupeng/iap-break-even/releases/latest). Open the HTML in a desktop browser and select **导入** (Import).
2. In **目标倒推** (Goal seek), click **将 CPI 设为红线值试算** to apply the calculated CPI ceiling. The model checks the rounded input against the target.
3. Under **获客** (Acquisition), set CPI to 1.50. Expand **查看回本依据与目标进度** to see remaining obligations. Use **累计** (Cumulative) in the overview to compare profit and cash.
4. Try the four presets, adjust renewal curves, refunds, platform fees and token redemption, then run **敏感性分析** (Sensitivity). **保存方案** saves a JSON copy.

Amounts are entered in USD. CNY is a display conversion. The app uses browser storage when available. Export before switching templates or moving devices. Workbook sheet seven contains a recoverable copy of all inputs. Keep real scenarios out of public issues.

## What the results mean

- **L1** checks paid acquisition contribution at the evaluation day and over the modeled lifetime. Here 100% means break-even. Your custom ROI and payback targets are tracked separately.
- **L2** checks sustained contribution after marketing. **L3** includes fixed operating expenses and checks the durability of monthly profit.
- **L4** checks cumulative profit, recovery of cash, remaining obligations and mature economics. Inspect peak funding needs even if the forecast ends in profit.

The model supports 12, 18 and 24 months. Channel rules are configurable assumptions. Calibrate them against actual settlements and invoices. Passing simulation tests cannot validate demand, retention or future policy changes.

## Develop

Use Node.js 24 and npm. From the repository root, run `npm ci` and `npm run dev`, then visit [localhost](http://127.0.0.1:5173). Installation downloads SheetJS from its [official CDN](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/).

- `npm test` runs regressions and worked scenarios.
- `npm run audit` runs 65 model checks and deterministic simulations. Allow several minutes.
- `npm run offline` type-checks and builds `dist/IAP.html`.
- `npm audit` checks dependency advisories.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Release notes](docs/RELEASE.md) · [MIT license](LICENSE)
