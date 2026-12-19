# When does a profitable app pay for itself?

[Interactive study](https://dot1226.github.io/iap-break-even/study/) · [中文报告](https://dot1226.github.io/iap-break-even/study/zh/) · [1,000 rows of CSV](https://dot1226.github.io/iap-break-even/study/grid.csv) · [Embed a calculator](#embed-the-calculator)

![Out of 1,000 synthetic scenarios, 4 recovered cash by M6, 234 by M12, 510 by M18 and 661 by M24.](assets/study.png)

## What if you have only twelve months?

Only **234** of these 1,000 scenarios reach sustained cash recovery by month 12. By month 24, **661** do. A two-year horizon hides a timing problem in 427 cases if the business needs its money back within a year.

| Cash deadline | M6 | M12 | M18 | M24 |
| --- | ---: | ---: | ---: | ---: |
| Cases meeting the target | 4 | 234 | 510 | 661 |

Each count includes earlier recoveries. All balances must remain nonnegative through M24. These are deliberately constructed cases, with no real-world frequency weights. [Reverse the calculation to find your CPI ceiling](https://dot1226.github.io/iap-break-even/cpi/).

## Three different clocks

A founder needs to know when revenue covers current costs, when cumulative earnings cover the initial investment, and when the money actually reaches the bank. A payout delay can put all three events in different months.

| Result by month 24 | Cases |
|---|---:|
| Sustained monthly operating profit | 920 |
| Sustained cash recovery | 661 |
| Sustained monthly profit with a cash shortfall | 259 |
| Of those 259, cumulative profit was also nonnegative | 51 |

The rows overlap. These are counts from a deliberately designed simulation grid. **They cannot estimate how often real apps succeed.**

Take a fictional photo app. Every month, 500 installs at $2 per install produce an expected 22.5 new subscriptions. The price is $12.99, the store fee is 15%, the monthly service cost is $1 per subscriber and overhead is $200. Upfront cost is $2,000. Sales settle one month later.

| Case | Monthly churn | Monthly profit from | Cash recovery | Cash at month 24 |
|---|---:|---:|---:|---:|
| [G0042](https://dot1226.github.io/iap-break-even/study/#G0042) | 10% | M8 | M22 | +$2,425.87 |
| [G0067](https://dot1226.github.io/iap-break-even/study/#G0067) | 12% | M8 | Unrecovered | −$752.07 |

Both cases cover their monthly bills from month eight. The extra two percentage points of churn reduce future renewal receipts enough to reverse the investment decision at a two-year deadline.

## Reproduce the results

We used [ten synthetic cost profiles](../scripts/lab/data.mjs). Each profile takes five price multipliers (0.8, 1, 1.15, 1.3, 1.5), five paid-conversion multipliers (2/3, 3/4, 5/6, 1, 7/6) and four churn multipliers (0.8, 1, 1.2, 1.4). For each of those 100 combinations the model starts from the original profile. Price rounds to cents. Conversion and churn round to six decimal places in percentage points. The grid does not estimate demand elasticity.

The [monthly engine](../scripts/payback/model.mjs) books net sales when earned, recognizes cash after the payout lag and pays costs immediately. A milestone must hold through the final month. Empty milestone cells indicate no sustained crossing. The calculator assumes a fixed service cost per active subscriber, immediate conversion and constant rates. It excludes taxes, refunds, annual plans and intramonth timing. See [AI credit economics](AI-CREDITS.md) for variable token usage.

Use Node 24 from a checkout. These two commands need no external packages. The [independent test](../scripts/study/check.mjs) reconstructs the series from cohort sums and checks the entire export.

```sh
node scripts/study/check.mjs
node scripts/study/build.mjs dist
```

For a self-hosted copy, also copy [the preview image](assets/study.png) into `dist/study/`. The public links point back to the official project.

## Embed the calculator

[Try the widget](https://dot1226.github.io/iap-break-even/embed/) · [中文组件](https://dot1226.github.io/iap-break-even/embed/zh/)

```html
<iframe src="https://dot1226.github.io/iap-break-even/embed/"
  title="Subscription payback calculator" width="100%" height="760"
  loading="lazy" style="border:0"></iframe>
```

Visitors can adjust ten assumptions locally. Input values stay inside the frame. The **Save SVG badge** action generates a snapshot with just the simulated cash recovery period. Review it before sharing. To display it in a GitHub README, save the downloaded file next to that README and use the following Markdown.

```md
[![Simulated payback](./iap-payback.svg)](https://dot1226.github.io/iap-break-even/study/)
```

## 中文使用说明

在[中文版报告](https://dot1226.github.io/iap-break-even/study/zh/)选择应用类型和月流失率，点击价格与转化率交叉处的格子，查看回本时间、利润和期末现金。点击「修改这组假设」可查看逐月明细。上表的 51 组是 259 组的子集。全部数据来自设计好的虚构实验，不能当作行业统计。

网页可复制报告底部的 HTML，或将上面的地址换成 `https://dot1226.github.io/iap-break-even/embed/zh/`。GitHub README 可用组件下载的 SVG 徽章，里面仅包含模拟回本周期。调整参数后需要重新下载并替换徽章。
