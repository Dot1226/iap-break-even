# When does a $29 unlock beat a $5 subscription?

[Compare the two offers](https://dot1226.github.io/iap-break-even/iap-calculator/#churn=12) · [20-second video](https://dot1226.github.io/iap-break-even/iap-calculator/churn.mp4) · [Python](pricing/pricing.py) · [Spreadsheet](https://dot1226.github.io/iap-break-even/iap-calculator/pricing.tsv) · [中文](#中文复算)

Imagine 1,000 new installs and a $1,500 acquisition bill. You have three separate offers to evaluate. Each example below changes one assumption. The numbers are illustrative, in USD, for the first 12 months of that one cohort.

| Offer | Assumptions | Net receipts | Left after acquisition |
| --- | --- | ---: | ---: |
| Monthly | 60 subscribe at $5, 10% monthly churn | $1,829.80 | $329.80 |
| One-time | 70 buyers pay $29 each | $1,725.50 | $225.50 |
| Ads | 180 views per install, $8 net eCPM | $1,440.00 | −$60.00 |

Both purchases include a 15% store fee. The first subscription payment happens immediately. Customers who leave do so before the next renewal. The ad rate already accounts for the network's share. These balances exclude taxes, refunds, support, hosting and development. They say nothing about when a store will pay you. For cash timing, [model the payout delay](https://dot1226.github.io/iap-break-even/payback/).

[Rewarded ads vs. a paid pack](REWARDED-ADS.md) uses two weeks of activity to test how many days users need to return. [中文试算](https://dot1226.github.io/iap-break-even/rewarded-ads/zh/)

## 1. Losing two more subscribers per hundred each month

![Subscription balance slopes down as churn rises. It meets the flat one-time balance near 11.25% monthly churn.](pricing/churn.png)

At **10%** monthly churn, 60 subscribers become 54 in month two and an expected 48.6 in month three. Across 12 months they buy about 430.54 subscriber-months. At **12%**, the same 60 subscribers buy about 392.16. After the store fee, those missing months cost about $163.11.

The $29 unlock brings in $225.50 after acquisition either way. At 12% churn it beats the subscription by **$58.80** in year one. At 10% the subscription leads by **$104.30**.

To find where the two offers tie, solve for monthly churn c in the following equation. The common acquisition bill and fee cancel.

~~~
60 × 5 × (1 + (1−c) + … + (1−c)^11) = 70 × 29
~~~

The crossing is about **11.2488%**. The interface rounds it to 11.25%. Different prices, conversion rates or observation windows will move it. A lifetime unlock may create ongoing support costs after year one.

## 2. How many ad views replace the subscription?

![The ad balance crosses the subscription balance at about 228.73 first-year ad views per install.](pricing/views.png)

At $8 net per 1,000 views, an extra view per install across this cohort adds $8. At 180 views per install, ads fall $60 short of covering acquisition. **187.5** views cover it. Matching subscription receipts takes about **228.73**. These are two different targets.

[Try 229 views per install](https://dot1226.github.io/iap-break-even/iap-calculator/#views=229). Ads leave $332.00, just $2.20 ahead. The comparison assumes the higher ad load changes neither retention nor the net rate.

## 3. Why the bid shown to two decimals can still lose money

![The first-year subscription balance crosses zero at about $1.83 per install.](pricing/cpi.png)

With the original 10% churn, net subscription receipts per install are approximately **$1.82980468**. A bid of [$1.83](https://dot1226.github.io/iap-break-even/iap-calculator/#cpi=1.83) spends $1,830 and leaves a $0.20 deficit across the cohort. At [$1.82](https://dot1226.github.io/iap-break-even/iap-calculator/#cpi=1.82) the balance is $9.80. When bidding in whole cents, round a strict ceiling down. This example still excludes operating costs.

## Check the figures locally

Download [pricing.py](pricing/pricing.py) or run these commands from the repository root. Python 3 uses the standard library and rolls monthly subscribers forward independently of the browser code.

~~~sh
python3 docs/pricing/pricing.py --churn 10 11 12 13
python3 docs/pricing/pricing.py --churn 10 --views 229
python3 docs/pricing/pricing.py --churn 10 --cpi 1.83
~~~

For Google Sheets or Excel, download the [tab-separated worksheet](https://dot1226.github.io/iap-break-even/iap-calculator/pricing.tsv). Import into a blank sheet at A1 with tab separation, decimal points and formula conversion enabled. Columns B–K contain inputs and L–N give subscription, unlock and ad balances. Set B2 to 0% to check a full year of payments. Both English formula names and comma separators are used.

The [JavaScript module](../scripts/site/iap-model.mjs) has no runtime dependencies. Save the following in a file with an .mjs extension at the repo root and run it with Node. Supply valid inputs in the ranges defined in the module.

~~~js
import { compare, crossover, inputs } from './scripts/site/iap-model.mjs';
const plan = Object.fromEntries(inputs.map(([key, , , value]) => [key, value]));
const alternative = { ...plan, churn: 12 };
console.table(compare(alternative).rows);
console.log(crossover(plan)); // monthly churn in percentage points
~~~

To share a comparison, choose **Share comparison**. The default PNG shows the ranking only. The default link opens the original example. Opting into amounts puts the inputs you changed into a readable link. Use fictional inputs in public. **Copy embed** generates an iframe for a blog or a documentation page. X and LinkedIn open a composer. Attach the PNG separately if you want to include the image.

## 中文复算

[打开中文计算器](https://dot1226.github.io/iap-break-even/iap-calculator/zh/#churn=12)，用同一批 1,000 次安装比较首年收入。示例假设每次安装花费 1.50 美元，商店抽成 15%，6% 的用户愿意每月付 5 美元，另一种定价下 7% 愿意一次付 29 美元。

- 月流失率从 10% 增至 12%，订阅扣除获客费后的余额从 329.80 美元降至 166.70 美元。买断始终为 225.50 美元。两者在月流失率约 11.25% 时持平。
- 千次广告展示净收入为 8 美元时，每次安装首年平均展示 187.5 次能覆盖获客费。约 228.73 次能追平月流失率为 10% 的订阅收入。
- 订阅方案每次安装带来的首年净收入约为 1.82980468 美元。出价 1.83 美元会略微超支，出价 1.82 美元还剩 9.80 美元。

以上均为假设算例，未扣除研发、服务、退款等成本。比较完成后可以用「分享对比结果」导出图片或嵌入页面。公开分享前请确认链接中的参数可以披露。

[Suggest the next pricing question · 提交下一道定价问题](https://github.com/Dot1226/iap-break-even/issues/1)
