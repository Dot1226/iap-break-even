# IAP Break-Even — In-App Purchase Calculator

**Can your app recover its acquisition and development costs?** Model monthly profit, peak funding needs and cash payback locally.

[Open calculator](https://dot1226.github.io/iap-break-even/?lang=en) · [20-second pricing example](https://dot1226.github.io/iap-break-even/iap-calculator/churn.mp4) · [Offline HTML](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html)

### When does a $29 unlock beat $5/month?

[Try a 12% monthly churn rate](https://dot1226.github.io/iap-break-even/iap-calculator/#churn=12). The one-time option retains $225.50 after acquisition in year one, versus $166.70 for subscriptions. At 10% churn the subscription leaves $329.80. [Check the assumptions and reproduce all three comparisons](docs/PRICING.md).

<details>
<summary>Research, calculators and agent tools</summary>

[Reproduce the $7,000 launch budget example in Python](https://gist.github.com/Dot1226/5b7093525526a9a649ad97d720117b80)

[2026 Subscription App Economics Report](https://dot1226.github.io/iap-break-even/report/) · [Revenue, LTV and runway](https://dot1226.github.io/iap-break-even/economics/) · [Methods and citation](docs/RESEARCH.md) · [Download 10,000 synthetic rows](https://dot1226.github.io/iap-break-even/report/plans.csv)

[Project overview](https://dot1226.github.io/iap-break-even/en/) · [README](README.md) · [Open calculator](https://dot1226.github.io/iap-break-even/?lang=en) · [Download offline HTML](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html)

**Try it in English** · [24-month cash payback calculator](https://dot1226.github.io/iap-break-even/payback/) · [AI subscription costs](https://dot1226.github.io/iap-break-even/tokens/?lang=en)

[**CPI calculator**](https://dot1226.github.io/iap-break-even/cpi/) · [Watch 20 seconds](https://dot1226.github.io/iap-break-even/overview-en.mp4) · [RevenueCat data and JS guide](docs/ACQUISITION.md) · [Add to a starter](docs/STARTERS.md)

Select EN or 中文 in the top bar. This guide includes the original Chinese labels for reference. Choose a task below to find the matching control. All example inputs are fictional.

[Compare 100 synthetic scenarios](docs/EXPERIMENTS.md) · [Run locally with an agent, CLI or MCP](docs/TOOLS.md)

**[Install the agent skill](docs/TOOLS.md#agent-skill)** · Node 24 · Local calculations

```sh
npx skills add Dot1226/iap-break-even --skill iap-break-even
```

[**1,000-case study**](https://dot1226.github.io/iap-break-even/study/) · [AI credit pricing](docs/AI-CREDITS.md) · [Embed & badges](docs/STUDY.md#embed-the-calculator)

</details>

## Start a scenario

Open **看案例** (Examples) to explore a saved comparison. Select an input value at the top to rerun the example. This resets manual edits in example mode. **返回我的方案** takes you back to your own workspace.

To start from scratch, choose a template from the menu beside **测算参数** (Inputs). Set the forecast horizon with **财务预测周期**. The templates cover subscriptions, AI subscriptions with token top-ups, annual plans with trials and Web2App payments.

## Read the results

| Dashboard tab | Where to look |
| :--- | :--- |
| 经营总览 · Overview | Compare monthly (月度) and cumulative (累计) results. Check when profit and cash recover. |
| 单客与 Token · Unit economics | Inspect acquisition costs, renewals, usage and contribution by pack. |
| 目标倒推 · Goal seek | Find the acquisition cost or conversion rate needed to meet your target. Apply it and check the forecast. |
| 敏感性分析 · Sensitivity | Test several changes at once. |
| 财务明细 · Financial details | Compare bookings with costs over the service period and cash movements. |

Contribution ROI divides net contribution per paid install by its acquisition cost. At 100% the install has recovered that cost. Check fixed expenses, past losses, future service obligations and payout timing before interpreting company payback.

## Keep a copy

- **保存方案** saves your assumptions as JSON. **导入** restores them. Try the [AI example](docs/examples/ai-subscription.json).
- **导出 Excel** downloads seven sheets including a copy of all inputs. Use fictional data when sharing a report publicly.

[Worked examples](docs/SCENARIOS.en.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
