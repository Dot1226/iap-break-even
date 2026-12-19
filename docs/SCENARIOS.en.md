# Nine business decisions, 29 reproducible scenarios

[Home](../README.en.md) · [中文](SCENARIOS.md) · [Scenario tests](../src/engine/__tests__/cases.test.ts)

Select any value in the first column to open the calculator at that setting. Each group changes one input. Switching variants resets manual edits and leaves the regular workspace untouched. All inputs are synthetic.

Amounts in USD. M followed by a number denotes the month since launch. A dash indicates no recovery within the forecast. Paid contribution ROI divides net contribution per paid install by CPI. Break-even is 100%. The AI and weekly subscription examples use day 180. The others use day 90. Calculations use unrounded values.

## 1. Can you scale once the first profitable month arrives?

12 months and $2,600,625 in ad spend. The subscription mix is 40% weekly, 40% monthly and 20% annual, with token packs available. Only base cost per paid install changes.

| CPI | Unit ROI | Monthly profit | Bookings profit | After obligations | Payback |
| ---: | ---: | ---: | ---: | ---: | ---: |
| [$2.45](https://dot1226.github.io/iap-break-even/?case=cpi&v=2.45) | 102.05% | — | −$1,507,176 | −$2,168,738 | — |
| [$2.00](https://dot1226.github.io/iap-break-even/?case=cpi&v=2) | 125.01% | M9 | −$872,342 | −$1,682,755 | — |
| [$1.50](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.5) | 166.68% | M6 | $279,765 | −$800,785 | — |
| [$1.10](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.1) | 227.29% | M4 | $1,955,557 | $482,079 | M12 |

At $1.50 the first sustained monthly profit is in M6. Cumulative bookings profit recovers in M11. At M12 there is $279,765 in profit against $1,080,551 of remaining service costs. Try $1.10 and check cash recovery in M12. The four price points do not establish the exact break-even boundary.

## 2. What if subscribers use 50% more tokens?

12 months at $2.45 CPI. Input costs $1.25 per million tokens and output costs $6. Output represents 25% of tokens. Cache hits cover 35% of input and save 75% on those tokens. M means million tokens.

| Monthly usage | Monthly cost / subscriber | Total API cost | Unit ROI | After obligations |
| ---: | ---: | ---: | ---: | ---: |
| [1.6 M](https://dot1226.github.io/iap-break-even/?case=usage&v=1.6) | $3.5063 | $2,244,950 | 102.05% | −$2,168,738 |
| [2.4 M](https://dot1226.github.io/iap-break-even/?case=usage&v=2.4) | $5.2594 | $2,698,559 | 83.74% | −$2,923,105 |
| [3.2 M](https://dot1226.github.io/iap-break-even/?case=usage&v=3.2) | $7.0125 | $3,152,168 | 65.42% | −$3,677,473 |

Effective cost per million = 75% × $1.25 × (1 − 35% × 75%) + 25% × $6 = $2.19140625. Moving from 1.6M to 2.4M adds about $1.75 per subscriber per month. Retention is held constant. If heavier use improves renewal, adjust that separately in SKU.

## 3. Does the pack still make money at full redemption?

Same 12-month AI business. Packs sell for $4.99 / 1M, $14.99 / 3.5M and $39.99 / 10M tokens. Sales weights are 45%, 40% and 15%. Both subscriber top-ups and standalone purchases are enabled.

| Redemption | Net / pack | API cost / pack | Contribution / pack | Unit ROI |
| ---: | ---: | ---: | ---: | ---: |
| [60%](https://dot1226.github.io/iap-break-even/?case=packs&v=60) | $9.1687 | $4.3442 | $4.8245 | 112.60% |
| [80%](https://dot1226.github.io/iap-break-even/?case=packs&v=80) | $9.1687 | $5.7922 | $3.3765 | 102.05% |
| [100%](https://dot1226.github.io/iap-break-even/?case=packs&v=100) | $9.1687 | $7.2403 | $1.9284 | 91.50% |

At full redemption the weighted pack still contributes about $1.93. Yet the acquired cohort falls below 100% D180 ROI. Inspect individual tiers in 单客与 Token. Total API cost also includes free users, trials and subscription allowances.

## 4. How much can a better trial change a subscription business?

24 months at $3 CPI. Annual plans account for 70% of the mix at $49.99 initially and $59.99 on renewal. Of installs, 80% reach the paywall. Of those, 28% start a seven-day trial and 0.8% buy directly.

| Trial-to-paid | Base install-to-paid | New subscribers | Monthly profit | After obligations | Payback |
| ---: | ---: | ---: | ---: | ---: | ---: |
| [34%](https://dot1226.github.io/iap-break-even/?case=trial&v=34) | 8.256% | 199,196 | M17 | −$1,081,798 | — |
| [44%](https://dot1226.github.io/iap-break-even/?case=trial&v=44) | 10.496% | 253,242 | M10 | $636,625 | M22 |
| [50%](https://dot1226.github.io/iap-break-even/?case=trial&v=50) | 11.840% | 285,669 | M7 | $1,667,679 | M17 |

For 10,000 installs, the base funnel gives 8,000 paywall views, 2,240 trial starts and 64 direct buyers. Raising conversion from 34% to 44% adds 224 expected subscribers per 10,000 installs. The full model also accounts for trial delay, organic traffic quality and conversion dilution at scale.

### What trial conversion rate recovers ad spend?

Consider one cohort in **IAP Break-Even**. The team spends $30,000 for 10,000 installs. Assume each new subscriber contributes $25 over the chosen period after store fees, refunds and service costs. This fixed contribution applies only to this example. The 24-month forecast above calculates contribution from the actual plan mix and renewals.

| Trial to paid | Expected subscribers | Cost per subscriber (CAC) | Ad spend still to recover |
| ---: | ---: | ---: | ---: |
| 34% | 825.6 | $36.34 | $9,360 |
| 44% | 1,049.6 | $28.58 | $3,760 |
| 50% | 1,184 | $25.34 | $400 |

At 44%, the install-to-paid rate is `80% × (0.8% + 28% × 44%) = 10.496%`. Divide $3 per install by 0.10496 to get **$28.58 per subscriber**. Keep fractional expected counts until rounding the final dollar amounts.

The campaign needs `30,000 ÷ 25 = 1,200` subscribers. Direct purchases account for 64, leaving **1,136 conversions from 2,240 trials**. That’s about **50.71%**. If you can only set targets in whole percentage points, round up to **51%**. Development costs, overhead and store payout delays still affect when the business recovers its cash.

[Compare the three conversion rates](https://dot1226.github.io/iap-break-even/app-monetization/en/#trial) · [Calculate a CPI ceiling for a payback deadline](https://dot1226.github.io/iap-break-even/cpi/)

## 5. Why can the same subscriber count produce very different profit?

24-month annual-heavy preset with 34% trial conversion and a 7.5% renewal refund assumption. Annual plans carry an extra 3.5 percentage points of refund risk. Each run has about 199,196 new subscriptions.

| Initial refund rate | Total refunds | Unit ROI | Monthly profit | After obligations |
| ---: | ---: | ---: | ---: | ---: |
| [4.5%](https://dot1226.github.io/iap-break-even/?case=refund&v=4.5) | $843,716 | 99.15% | M17 | −$1,081,798 |
| [10%](https://dot1226.github.io/iap-break-even/?case=refund&v=10) | $1,308,239 | 93.42% | M19 | −$1,468,813 |
| [15%](https://dot1226.github.io/iap-break-even/?case=refund&v=15) | $1,730,533 | 88.21% | — | −$1,820,645 |

Going from 4.5% to 10% adds roughly $464,523 in total refunds. The profit change differs because revoked access affects future service costs and renewals. Service already delivered can still cost money. Separate first charges from renewals.

## 6. How can identical profit require $624k more cash?

24-month annual-heavy preset. Only channel collection timing changes. Ad bills are paid after 15 days. Peak funding includes $120,000 spent before launch and the modeled remaining service costs.

| Payout lag | Bookings profit | After obligations | Peak funding |
| ---: | ---: | ---: | ---: |
| [7 days](https://dot1226.github.io/iap-break-even/?case=cash&v=7) | −$907,484 | −$1,081,798 | $1,094,822 |
| [35 days](https://dot1226.github.io/iap-break-even/?case=cash&v=35) | −$907,484 | −$1,081,798 | $1,427,612 |
| [60 days](https://dot1226.github.io/iap-break-even/?case=cash&v=60) | −$907,484 | −$1,081,798 | $1,718,458 |

Moving from 7 to 60 days adds about $623,636 to peak funding. Compare profit and cash in 经营总览 → 累计 and inspect receivables and payables in 财务明细 → 现金流. Deduct pre-launch spending already paid when estimating incremental funding.

## 7. What is the value of a stronger first week?

24-month tool preset at $1.25 CPI and 7.78% initial paid conversion. Weekly subscriptions at $6.99 make up 75%. Only the first weekly renewal probability changes. Later decay settings stay fixed.

| Weekly first renewal | Unit ROI | Profit recovery | Cash recovery | After obligations |
| ---: | ---: | ---: | ---: | ---: |
| [62%](https://dot1226.github.io/iap-break-even/?case=renewal&v=62) | 133.62% | M16 | M22 | $856,752 |
| [72%](https://dot1226.github.io/iap-break-even/?case=renewal&v=72) | 146.43% | M13 | M17 | $1,820,878 |
| [82%](https://dot1226.github.io/iap-break-even/?case=renewal&v=82) | 159.24% | M10 | M14 | $2,785,003 |

All three runs acquire roughly 498,931 subscribers. A ten-point lift from 62% to 72% moves sustained cash recovery forward by five months. More users also become eligible for subsequent renewals.

## 8. Will a larger daily budget always shorten payback?

24-month annual-heavy preset at $2 base CPI. Daily spend starts at $1,200 and ramps over five months. The cost premium per doubling is set to 6% and conversion dilution to 3%.

| Peak daily spend | Total ad spend | Final CPI | New subscribers | Peak funding | Payback |
| ---: | ---: | ---: | ---: | ---: | ---: |
| [$3,000](https://dot1226.github.io/iap-break-even/?case=scale&v=3000) | $2,053,126 | $2.16 | 116,382 | $420,075 | M22 |
| [$6,000](https://dot1226.github.io/iap-break-even/?case=scale&v=6000) | $4,015,000 | $2.28 | 210,285 | $459,147 | M16 |
| [$9,000](https://dot1226.github.io/iap-break-even/?case=scale&v=9000) | $5,976,876 | $2.35 | 298,795 | $511,639 | M14 |
| [$12,000](https://dot1226.github.io/iap-break-even/?case=scale&v=12000) | $7,938,750 | $2.40 | 384,024 | $576,468 | M14 |

From $6k to $12k, new subscriptions grow about 83% and payback moves forward two months. Compare $9k with $12k and payback stays at M14 while peak funding increases about $64,829. More volume and faster recovery are separate objectives.

## 9. Is a 30-cent transaction fee worth negotiating?

24 months, $4.20 CPI and an illustrative 4.8% variable fee plus a flat fee per charge. Weekly, monthly and quarterly plans account for 40%, 45% and 15%, with additional consumable purchases.

| Fixed fee / charge | Unit ROI | Bookings profit | After obligations |
| ---: | ---: | ---: | ---: |
| [$0.00](https://dot1226.github.io/iap-break-even/?case=web&v=0) | 72.28% | −$3,002,385 | −$3,009,390 |
| [$0.30](https://dot1226.github.io/iap-break-even/?case=web&v=0.3) | 70.35% | −$3,175,850 | −$3,182,855 |
| [$0.60](https://dot1226.github.io/iap-break-even/?case=web&v=0.6) | 68.41% | −$3,349,315 | −$3,356,320 |

A $0.30 fee alone absorbs 4.29% of a $6.99 introductory week and 0.75% of a $39.99 introductory quarter. Eliminating it saves about $173,465 over two years but leaves a loss. Count renewal and extra purchase transactions too.

Replace the illustrative assumptions with your own settlements, cohort data and API invoices before making a budget decision.
