# How much free AI usage can a $9.99 subscription support?

[Try the AI model](https://dot1226.github.io/iap-break-even/?lang=en&case=usage) · [Token scenarios](https://dot1226.github.io/iap-break-even/tokens/) · [Run locally](TOOLS.md)

Suppose an app has 20 paid subscribers and 980 free users in one month. A subscriber makes 100 calls. Each user in this example consumes the entire free allowance if they are on the free plan. For arithmetic, assume an average API expense of $0.00237 per call across all users. This is a fictional blended rate, not a vendor quotation.

At $9.99 per subscription and a hypothetical 15% store fee, the 20 subscriptions earn $169.83 after fees. The subscribers themselves use $4.74 of API capacity. The rest depends on the free allowance.

| Calls per free user | Total API calls | API bill | API cost per paying subscriber | Net sales less API bill |
|---:|---:|---:|---:|---:|
| 0 | 2,000 | $4.74 | $0.24 | $165.09 |
| 10 | 11,800 | $27.97 | $1.40 | $141.86 |
| 20 | 21,600 | $51.19 | $2.56 | $118.64 |
| 70 | 70,600 | $167.32 | $8.37 | $2.51 |
| 72 | 72,560 | $171.97 | $8.60 | −$2.14 |

A one-call increase across 980 free users costs $2.3226 a month. Holding everything else fixed, 71 free calls is the last whole-number allowance covered by net sales. At that point the remaining $0.19 must cover every other expense. **That is a theoretical ceiling, not a recommended plan.**

## Leave room for the rest of the business

Suppose you need to reserve $100 per month for acquisition, hosting and support. The same calculation now gives a ceiling of 28 calls. The example keeps conversion and retention fixed. A tighter allowance could change both.

```js
const netSales = 20 * 9.99 * 0.85
const paidCost = 20 * 100 * 0.00237
const ceiling = reserve => Math.floor((netSales - paidCost - reserve) / (980 * 0.00237))
console.log(ceiling(0), ceiling(100)) // 71, 28
```

## Replace the blended rate with your own usage

In the full simulator, model free grants, trial credits, included subscription credits and separate top-ups. Estimate actual consumption for each group. Use distinct input and output token costs when estimating the effective rate for a task. Vary answer length, retries, caching and the share of heavy users. Keep pack purchases separate from redemptions so you can see the future cost of outstanding service.

To test continued investment, keep historical costs the same in both runs and change the future allowance. Compare cash troughs and profit after remaining service obligations. This simple one-month illustration omits settlement timing, taxes and refunds. Its final column is contribution after API expense, not profit or cash.
