# How IAP Break-Even measures payback

[Guide](../README.en.md) · [中文](MODEL.md) · [Model code](../src/engine/index.ts) · [Worked scenarios](SCENARIOS.en.md)

## Choose the right calculation

| Question | Output | Boundary |
|---|---|---|
| How much does the app need before cash recovers? | [Monthly cash](PAYBACK.md) | Fixed monthly cohort assumptions over 24 months |
| What can I pay per install? | [Maximum CPI](ACQUISITION.md) | Sustainable cash at a chosen deadline, rounded down to cents |
| Which offer leaves the most after acquisition? | [Subscription, unlock, ads](PRICING.md) | First-year net receipts minus acquisition. No overhead or payout timing |
| Is the next feature worth funding? | [Incremental cash](INVESTMENT.md) | Future difference from maintaining the app |
| Can the entire business recover its investment? | [Full model](https://dot1226.github.io/iap-break-even/?lang=en) | Cohort renewals, service obligations, cash settlement and fixed costs |

## Three timelines in the full model

A yearly plan can be billed today, delivered over a year and paid out by the store later. Compare bookings after refunds, tax and platform fees with the expected delivery schedule. Follow actual cash receipts and payments to estimate the maximum shortfall. The delivery schedule is a planning estimate, not an audited statement.

A positive cash balance may coexist with prepaid service obligations. Subtract the expected cost of serving outstanding orders when assessing what remains after fulfilling them. Check the remaining service and settlement period even if no new customers arrive.

## Four different decisions

1. **Paid unit economics.** Divide the contribution per paid install by its acquisition cost. A ratio of 100% covers acquisition. Include applicable free, trial and token costs. Do not spread organic traffic or fixed payroll across this ratio. Check the evaluation horizon and later performance.
2. **Monthly acquisition margin.** Compare monthly net bookings with variable costs and marketing spend. A sustained milestone holds for the remainder of the relevant operating horizon.
3. **Monthly operating result.** Include staff and infrastructure. A profitable month can arrive well before prior losses have been recovered.
4. **Cumulative recovery.** Check accumulated results, remaining fulfillment costs, cash recovery and longer-term blended returns. Distinguish a milestone after the forecast from one reached during it.

## AI products

Budget for usage by free, trial and paid users. Calculate included usage separately from paid top-ups. A prepaid token pack generates receipts before the redemption cost is known. Stress-test high redemption and changes in inference pricing. [Review the arithmetic](AI-CREDITS.md).

## Reproduce a result

Use the [fictional JSON](examples/ai-subscription.json), state the version, change one input, and compare the same observation date. Run `npm ci`, `npm test` and `npm run audit` on Node.js 24 to check the model. Never post real transaction exports.
