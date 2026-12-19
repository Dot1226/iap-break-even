# A subscription economics check for starter projects

A team building a StoreKit, Flutter or React Native starter can give developers a way to test pricing before connecting a store account. All examples here use synthetic data and run separately from the app.

## One README link

Paste this into your pricing or launch checklist. No dependency, account or customer data is needed.

```md
### Before you set a subscription price

[Find the highest CPI that fits your payback deadline](https://dot1226.github.io/iap-break-even/cpi/).
Enter monthly price, expected paid conversion, churn, service cost and payout delay.
[Compare monthly profit with cash recovery](https://dot1226.github.io/iap-break-even/payback/).
```

## A calculator inside your docs

```html
<iframe src="https://dot1226.github.io/iap-break-even/embed/"
  title="Monthly subscription payback" width="100%" height="800"
  loading="lazy" style="border:0"></iframe>
```

Use this in an HTML site that allows frames. For a GitHub README, use the link above. For a Chinese audience, add `zh/` after `embed/`, `cpi/` or `payback/`.

## A pricing change in a pull request

1. Start with the [synthetic assumptions](ACQUISITION.md#javascript) in a separate example file. Keep store transactions and customer identifiers out of version control.
2. Test the current monthly price. A $2 CPI recovers cash at month 22 in this example. Raising the CPI by 25% exceeds the 24-month ceiling of $2.18.
3. Add the [workflow step](ACQUISITION.md#github-actions) to a pricing experiment. Decide whether a failed target should block a change. The limits depend on assumptions the team chooses.

## 中文接入

在开源 App 模板的定价或上线清单中加入[获客成本计算器](https://dot1226.github.io/iap-break-even/cpi/zh/)和[现金回本试算](https://dot1226.github.io/iap-break-even/payback/zh/)。GitHub README 使用普通链接，独立文档网站可使用上面的 iframe。若希望在修改定价时自动复算，参考 [GitHub Actions 示例](ACQUISITION.md#github-actions)。请只提交虚构或可公开的假设。
