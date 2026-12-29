# Rewarded ads vs. in-app purchases

[Open calculator](https://dot1226.github.io/iap-break-even/rewarded-ads/) · [中文试算](https://dot1226.github.io/iap-break-even/rewarded-ads/zh/) · [Source](../scripts/rewarded/model.mjs) · [Broader pricing model](PRICING.md)

**How many days do people have to come back for a rewarded ad to beat a $2 pack?** In this fictional daily puzzle, the answer is 60 completed days per original install to tie. This is a revenue threshold, not a prediction of retention.

[![Revenue per 1,000 installs under three different activity half-lives](assets/rewarded-ads.png)](https://dot1226.github.io/iap-break-even/rewarded-ads/)

## Find the threshold before forecasting

- Pack net per install = $2 × 3% purchase rate × (1 − 0% store fee) = **$0.06**.
- Ad net per completed day = 0.2 paid impressions × $5 net eCPM ÷ 1,000 = **$0.001**.
- Required completed days per install = $0.06 ÷ $0.001 = **60**. At a 15% store fee the threshold falls to 51.

Assume at most one eligible action per day and no overlap between the offers. Include people who never solve. The paid impression rate must account for opt-in, fill and delivery. Use revenue divided by paid impressions for the eCPM denominator. Compare net proceeds before operating costs. To model funding or cash recovery, use the [full model](https://dot1226.github.io/iap-break-even/?lang=en).

## Turn 14 days into a decision

Use a cohort where every install has had 14 full days to participate. Count distinct install-day pairs with a solve. Divide weeks 1 and 2 separately by the number of original installs. Segment by acquisition source and country when the sample permits.

Suppose the first two weeks average 4 and 2 days respectively. The remaining 351 days must contribute another 54 days per install, or **15.38% of the original cohort solving each day on average**. Holding week 2 flat yields 106.29 days. This assumes no further decline.

Let H be the weeks required for weekly activity to halve after week 2. Week 3 contributes 2 × 2^(-1/H), week 4 contributes 2 × 2^(-2/H), and so on. Add weeks 3 through 52, then one seventh of week 53 for day 365. Each H is an assumption. The first two weeks cannot tell you which one is right.

| Activity half-life | Year-one days per install | Ad proceeds per 1,000 installs |
|---|---:|---:|
| 4 weeks | 16.57 | $16.57 |
| 12 weeks | 37.78 | $37.78 |
| 26 weeks | 60.58 | $60.58 |

The 26-week path beats the pack by just $0.58 per thousand installs. Check days 28 and 56 against these paths and replace the assumed tail with mature cohort data. Keep the original denominator. If ads affect return rates, compare randomized groups using the same observation window.

## Reproduce in Node.js

Run this from a local checkout or copy the [single dependency-free module](../scripts/rewarded/model.mjs). Download the CSV in the calculator to keep a dated record of your inputs.

```js
import { evaluateCohort } from './scripts/rewarded/model.mjs'
const result = evaluateCohort({
  price: 2, buyers: 3, fee: 0, ecpm: 5, yieldPct: 20,
  days1: 4, days2: 2, halfLife: 12
})
console.log(result.target, result.selected.days.toFixed(2)) // 60 37.78
```

## 中文说明

每次安装带来的付费包净收入为 0.06 美元。平均每完成 5 次才产生 1 次有效广告展示，每千次展示净收入为 5 美元。两者持平需要每次安装贡献 60 个完成日。

前两周分别完成 4 天和 2 天，余下 351 天还差 54 天。即使算上从未回来的用户，平均每天仍需有原始安装用户的 15.38% 完成任务。第 2 周的水平不能直接外推全年。用第 28 天、第 56 天的累计结果检查不同假设，再用成熟用户群的实际记录修正长期估计。

[讨论其他经营问题](https://github.com/Dot1226/iap-break-even/discussions/2) · [完整商业模型](https://dot1226.github.io/iap-break-even/?lang=zh)
