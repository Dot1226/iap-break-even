# 100 组 App 商业化实验 · Subscription economics

[中文实验台](https://dot1226.github.io/iap-break-even/lab/zh/) · [English lab](https://dot1226.github.io/iap-break-even/lab/) · [CSV](https://dot1226.github.io/iap-break-even/lab/scenarios.csv) · [Excel](https://dot1226.github.io/iap-break-even/lab/Payback.xlsx)

![Three simulated month-end cash balances for different price and conversion assumptions](assets/pricing.png)

## 涨价可以承受多大的转化损失？

虚构的月付应用每月获得 500 次安装，CPI 2 美元。月流失 10%，商店费率 15%，每名付费用户每月服务成本 1 美元，月固定费用 200 美元，初始投入 2,000 美元，收入延后一个月到账。这里把价格和转化率当作独立输入，无法由涨价幅度预测真实转化率。

| 方案 | 月价 | 付费率 | 新增付费/月 | 现金回本 | 资金峰值 | 24 月末现金 |
|---|---:|---:|---:|---:|---:|---:|
| [S001](https://dot1226.github.io/iap-break-even/lab/zh/#S001) | $9.99 | 6% | 30 | M22 | $6,591 | +$2,181 |
| [S002](https://dot1226.github.io/iap-break-even/lab/zh/#S002) | $12.99 | 5% | 25 | M18 | $6,055 | +$6,118 |
| [S003](https://dot1226.github.io/iap-break-even/lab/zh/#S003) | $12.99 | 4.5% | 22.5 | M22 | $6,521 | +$2,426 |
| [S004](https://dot1226.github.io/iap-break-even/lab/zh/#S004) | $12.99 | 4% | 20 | 期内未回本 | $7,150 | −$1,266 |

S004 的累计利润为正 766 美元。还有约 2,032 美元没到账，现金仍为负。22.5 人是按概率计算的期望值。对比 S002 和 S004，验证转化变化比单独估算涨价收入更有用。

### 24 个月现金回本所需付费率

在 [S004](https://dot1226.github.io/iap-break-even/lab/zh/#S004) 中，固定月价 12.99 美元和其他假设。付费率为 4.17% 时，期末现金为 −10.70 美元。提高到 4.18% 时，期末现金为 +63.14 美元。点击「试算临界值」可查看这组输入的逐月结果。

这套简化模型的第 24 个月现金余额随付费率线性变化。设 C₀ 和 C₁ 分别是付费率为 0% 和 100% 的期末现金，临界付费比例为 −C₀ / (C₁ − C₀)，向上取整到 0.01 个百分点。若 C₀ 已非负则取 0%，若两端均为负则无解。该目标只适用于本页的固定参数，无法预测用户对涨价的反应。

**Minimum conversion for cash recovery.** At $12.99 per month, S004 ends month 24 at −$10.70 with 4.17% conversion and +$63.14 with 4.18%. Select **Test this rate** to inspect the monthly schedule. The model changes only conversion, finds the zero of the linear ending-cash function and rounds up to the nearest basis point. Use **Save result** for a shareable image of a synthetic case.

## What changes across 100 simulations?

Ten fictional profiles cover AI photo, video, chat and coding tools, fitness, language learning, productivity, photography, micro SaaS and web checkout. Each block of ten starts with a baseline, tests three price and conversion pairs, then varies acquisition cost, churn, service cost, settlement, fees and scale. Each variant restarts from its baseline.

**26 scenarios** sustain monthly operating profit but do not sustain cash recovery by month 24. This is a count inside a designed experiment. It says nothing about the prevalence of losses among real apps. The AI examples use a flat monthly service assumption. Model free credits, inference and top-ups separately in the [full engine](https://dot1226.github.io/iap-break-even/?lang=en&case=usage).

## Formula sheet · 公式速查

| Quantity | Monthly calculation |
|---|---|
| Active payers | Previous payers × (1 − churn) + installs × conversion |
| Net sales | Active payers × monthly price × (1 − fees) |
| Expense | Installs × CPI + fixed overhead + active payers × service cost |
| Operating profit | Current net sales − expense |
| Cash change | Net sales from the payout month − current expense |
| Peak funding | Largest deficit from launch through all month ends, floored at zero |

Profit and cash both start at negative build cost. Each milestone must hold through month 24. A blank milestone in the CSV means it was not reached on this basis. Rates in CSV are percentage points. Excel uses percentage-formatted fractions. The simplified model excludes trials, taxes, refunds and intramonth swings. [Inputs and transformations](../scripts/lab/data.mjs) · [Formula implementation](../scripts/payback/model.mjs) · [Independent cohort check](../scripts/launch/check.mjs)

## 项目评审清单 · Review checklist

- [ ] 按渠道核对安装、首扣与退款。Reconcile paid installs, first charges and refunds.
- [ ] 用实测续订数据替代演示值。Replace sample retention with observed renewals.
- [ ] 单独记录赠送、试用、套餐与增购消耗。Separate free, trial, included and top-up usage.
- [ ] 对照渠道回款和广告扣款日期。Compare payout dates with ad invoices.
- [ ] 区分已投入成本与新增预算。Keep historical costs fixed when comparing incremental plans.
- [ ] 检查低转化和高成本情景下的现金缺口。Check downside funding needs before scaling.
