# IAP Break-Even

**How much can you spend on an install and still afford to serve that customer?**

[![Verify](https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml/badge.svg)](https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/Dot1226/iap-break-even?color=1967d2)](https://github.com/Dot1226/iap-break-even/releases/latest) [![License](https://img.shields.io/badge/license-MIT-087c57)](LICENSE)

**[Live dashboard](https://dot1226.github.io/iap-break-even/)** · **[9 worked examples](docs/SCENARIOS.en.md)** · [Offline download](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html) · [中文](README.md)

**An AI app turns profitable in month 6 and recovers its early losses in month 11. Can the team raise its ad budget in month 12?**

[Open the $1.50 CPI example](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.5). The app has booked **$279,765 in cumulative profit**. Serving customers who already paid will cost an estimated **$1.08 million** more. Even if acquisition stops today, the team faces an **$800,785 shortfall** after those obligations.

IAP Break-Even follows a paid install through trials, renewals, refunds, token use and settlement. Founders can check how much cash to raise. Growth teams can work backward from a return target to a maximum bid. Product teams can test a new plan against heavy usage. It runs locally in one HTML file, without an account or API key. **The interface is in Simplified Chinese.** This guide includes the labels you need.

[![An AI subscription app earns 166.7% day-180 contribution ROI and still has an $800,785 shortfall after outstanding service costs.](docs/assets/dashboard.png)](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.5)

## Pick a decision to explore

Each link opens a working example. Comparisons change one assumption at a time. All amounts are in USD and all businesses are fictional.

| Decision | Change | Result in this example |
| --- | --- | --- |
| [How high can I bid?](https://dot1226.github.io/iap-break-even/?case=cpi&v=2) | CPI falls from $2.45 to $2 | Day-180 contribution ROI reaches 125%. The business still misses payback within a year. |
| [Can I afford a higher AI allowance?](https://dot1226.github.io/iap-break-even/?case=usage&v=2.4) | Monthly use rises from 1.6M to 2.4M tokens | Cost rises $1.75 per subscriber each month. Day-180 ROI falls from 102.05% to 83.74%. |
| [What happens if buyers use every token?](https://dot1226.github.io/iap-break-even/?case=packs&v=100) | Redemption rises from 80% to 100% | Contribution per pack drops from $3.38 to $1.93. Cohort ROI falls below 100%. |
| [Is a better trial worth building?](https://dot1226.github.io/iap-break-even/?case=trial&v=44) | Trial conversion rises from 34% to 44% | The business goes from missing payback over two years to recovering in month 22. |
| [Why did profit fall with steady signups?](https://dot1226.github.io/iap-break-even/?case=refund&v=10) | Base initial refund rate rises from 4.5% to 10% | Refunds rise by $464,523 across roughly 199,196 new subscriptions. |
| [How much cash do slow payouts tie up?](https://dot1226.github.io/iap-break-even/?case=cash&v=60) | Settlement moves from 7 to 60 days | Peak funding rises by $623,636 with no change in bookings profit. |
| [What is the first renewal worth?](https://dot1226.github.io/iap-break-even/?case=renewal&v=72) | First weekly renewal rises from 62% to 72% | Sustained cash recovery moves from month 22 to month 17. |
| [Will more ad spend speed up payback?](https://dot1226.github.io/iap-break-even/?case=scale&v=12000) | Peak daily spend rises from $9k to $12k | Both recover in month 14. The larger plan requires $64,829 more at peak. |
| [Should we negotiate the flat checkout fee?](https://dot1226.github.io/iap-break-even/?case=web&v=0.3) | Remove $0.30 from every web charge | The business saves $173,465 over two years and still runs at a loss. |

**[Explore all 29 settings, assumptions and calculations →](docs/SCENARIOS.en.md)**

## Walk through the AI app's books

Hold 12 months of ad spend at $2,600,625. Customers split between weekly (40%), monthly (40%) and annual (20%) subscriptions. They can also purchase tokens. Click a CPI to try that bid.

| Base CPI | Day-180 unit ROI | Sustained monthly profit | Cumulative bookings profit | After service obligations | Full payback |
| ---: | ---: | :---: | ---: | ---: | :---: |
| [$2.45](https://dot1226.github.io/iap-break-even/?case=cpi&v=2.45) | 102.05% | — | −$1,507,176 | −$2,168,738 | — |
| [$2.00](https://dot1226.github.io/iap-break-even/?case=cpi&v=2) | 125.01% | Month 9 | −$872,342 | −$1,682,755 | — |
| [$1.50](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.5) | 166.68% | Month 6 | +$279,765 | −$800,785 | — |
| [$1.10](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.1) | 227.29% | Month 4 | +$1,955,557 | **+$482,079** | **Month 12** |

A dash means the milestone was missed within the forecast. Figures are rounded independently.

1. **Acquisition.** A paid install generates about $2.50 of contribution by day 180. Divide that by CPI to get unit ROI. At 100% the install recovers its acquisition cost. A 125% target sets the maximum bid at roughly $2.50 ÷ 1.25 = $2.00.
2. **Operations.** Subtract marketing from contribution, then include payroll and fixed infrastructure. Check when the monthly result stays positive and how much earlier loss is still outstanding.
3. **Delivery.** Annual customers pay up front. Inference bills keep arriving. Subtract the remaining cost of existing orders from cumulative bookings profit.
4. **Cash.** Match store payouts to ad invoices. Check the deepest cash deficit along the way, even if the final month looks healthy. The $1.10 bid is one tested passing point. Try intermediate values to narrow the range.

## Two calculations to check by hand

**Trial conversion.** In the [annual example](https://dot1226.github.io/iap-break-even/?case=trial&v=44), 10,000 installs × 80% paywall reach × 28% trial starts gives 2,240 trials, alongside 64 direct purchases. A ten-point increase in trial conversion adds **224 expected subscribers**. The monthly model then accounts for trial timing, renewal prices, refunds and changes in traffic quality.

**AI costs.** In the [usage example](https://dot1226.github.io/iap-break-even/?case=usage&v=2.4), the mix of input, output and discounted cached tokens costs about $2.19 per million. At 2.4 million tokens per month, inference costs about **$5.26 per subscriber**. Free usage and trials have their own costs. The [pack example](https://dot1226.github.io/iap-break-even/?case=packs&v=100) separates subscriber top-ups from purchases by other users. Inspect each tier in **单客与 Token** to see whether it survives full redemption.

## Run your own review

- **Product** — Choose standard subscriptions, AI with top-ups, annual trials or Web2App. Set weekly, monthly, quarterly, annual and lifetime prices, introductory offers and renewal curves.
- **Growth** — Pick 12, 18 or 24 months. Open **目标倒推** (Goal seek) for CPI, conversion and first renewal targets. Compare acquisition months in **队列 ROI** (Cohort ROI).
- **Finance** — Use **敏感性分析** (Sensitivity) to test simultaneous changes, then **财务明细** (Financial details) to reconcile bookings, delivery and cash. Export seven Excel sheets for review.

## Offline use and privacy

Click a preset value to restart the example. **返回我的方案** returns to your normal workspace. Example mode leaves your saved workspace untouched. Use **保存方案** (Save JSON) before switching if you want to keep manual edits.

Download `IAP.html` from the [latest release](https://github.com/Dot1226/iap-break-even/releases/latest) and open it in a desktop browser. Click **看案例** (Examples) or **导入** (Import) to load [the AI sample](docs/examples/ai-subscription.json). Enter amounts in USD. CNY is a display conversion. Browser storage is local to the current site. Export before changing devices or templates. Sheet seven contains your full input data, so keep real workbooks out of public issues.

Inputs are assumptions. Calibrate them with actual store settlements, cohort data and API invoices. The model cannot validate demand or predict future channel policies. See the [methodology in Chinese](docs/MODEL.md) and [executable examples](src/engine/__tests__/cases.test.ts).

## Develop

Use Node.js 24 and npm. From the repository root, run `npm ci` and `npm run dev`, then visit [localhost](http://127.0.0.1:5173). Installation downloads SheetJS from its [official CDN](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/).

- `npm test` runs regressions and worked scenarios.
- `npm run audit` runs 65 model checks and deterministic simulations. Allow several minutes.
- `npm run offline` type-checks and builds `dist/IAP.html`.
- `npm audit` checks dependency advisories.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Release notes](docs/RELEASE.md) · [MIT license](LICENSE)
