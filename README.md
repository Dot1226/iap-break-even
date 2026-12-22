# IAP Break-Even

An open-source financial model for apps with in-app purchases. **How much cash will you need, and when will you earn it back?**

**[Try the demo](https://dot1226.github.io/iap-break-even/payback/)** · [Offline HTML](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html) · [English](#user-content-en) · [中文](#user-content-zh)

<details name="language" open>
<summary><strong>English</strong></summary>

<a id="en"></a>

## Profitable in month 8. Paid back in month 22.

This fictional app earns a monthly profit from month 8. Cumulative profit turns positive in month 19. Cash catches up in month 22.

**What if the store pays one month later?** Amounts in USD.

| Payout lag | [1 mo](https://dot1226.github.io/iap-break-even/payback/) | [2 mo](https://dot1226.github.io/iap-break-even/payback/#v1=500,2,6,9.99,10,15,1,200,2000,2) |
|:--|--:|--:|
| Peak gap | 6,591 | 7,975 |
| Payback | M22 | —¹ |
| M24 profit | +4,525 | +4,525 |
| M24 cash | **+2,181** | **−141** |

¹ No payback within 24 months. M24 means cumulative totals through month 24. Profit stays the same. The store owes you an extra $2,322 at that point. To keep operating, you need about $1,384 more at the peak.

![Cumulative cash under one- and two-month payout schedules](docs/assets/payout-comparison.png)

<details>
<summary>Check the assumptions and repeat the calculation locally</summary>

Each month, 500 installs at $2 bring in 30 paying subscribers at $9.99. Monthly churn is 10%. The store keeps 15%. Each active subscriber costs $1 per month, plus $200 in monthly overhead and $2,000 upfront. Only payout timing changes. The example excludes taxes, trials and refunds. Payback must hold through month 24.

[See the cash curve and formulas](docs/PAYBACK.md). From a local checkout, use Node.js 24. No package install required for this example.

```sh
node --input-type=module <<'JS'
import { payback } from './scripts/acquisition/index.mjs'
const plan = {
  installs: 500, cpi: 2, conversionPct: 6, price: 9.99, churnPct: 10,
  feePct: 15, service: 1, overhead: 200, upfront: 2000
}
for (const lagMonths of [1, 2]) {
  const { cashMonth, funding, rows } = payback({ ...plan, lagMonths }, 24)
  console.log(lagMonths, cashMonth ?? '>24', Math.round(funding),
              Math.round(rows[23].profit), Math.round(rows[23].cash))
}
JS
```

</details>

### Which decision are you making?

- **Build or keep investing** · [Open the full model](https://dot1226.github.io/iap-break-even/?lang=en) to compare upfront spending, future costs and subscription revenue. [Compare the next investment with maintaining the app](https://dot1226.github.io/iap-break-even/invest/).
- **Choose a price** · [Compare subscriptions, one-time purchases and ads](https://dot1226.github.io/iap-break-even/iap-calculator/). This separate tool shows first-year balances after acquisition, before operating expenses.
- **Set a bid** · [Find your cost-per-install ceiling](https://dot1226.github.io/iap-break-even/cpi/) for a chosen cash deadline. Try the sample RevenueCat CSV locally.
- **Price an AI feature** · [Check usage costs](https://dot1226.github.io/iap-break-even/tokens/en/) and [separate included tokens from paid top-ups](docs/AI-CREDITS.md).

<a id="en-start"></a><a id="en-features"></a><a id="en-results"></a><a id="en-code"></a><a id="en-help"></a>

**[User guide](README.en.md)**　Setup, inputs, results, API examples and troubleshooting.

[Run the model on a pull request](docs/ACTION.md) · [CLI and MCP](docs/TOOLS.md) · [29 worked examples](docs/SCENARIOS.en.md)

</details>

<details name="language">
<summary><strong>简体中文 · 这款 App 值得做吗，多久能回本？</strong></summary>

<a id="zh"></a>

[在线试算](https://dot1226.github.io/iap-break-even/payback/zh/) · [离线下载](docs/DOWNLOADS.md) · [English](#user-content-en)

## 第 8 个月开始盈利，第 22 个月才收回投入

这款虚构的月订阅 App 在第 8 个月实现单月盈利，第 19 个月累计利润转正。商店延后一个月打款，直到第 22 个月，实际到账的钱才覆盖全部投入。

**再晚一个月到账，资金还够吗？** 表中金额单位为美元，点击表头复算。

| 回款延迟 | [1 个月](https://dot1226.github.io/iap-break-even/payback/zh/) | [2 个月](https://dot1226.github.io/iap-break-even/payback/zh/#v1=500,2,6,9.99,10,15,1,200,2000,2) |
|:--|--:|--:|
| 最大缺口 | 6,591 | 7,975 |
| 现金回本 | 第 22 月 | 未回本¹ |
| 累计利润 | +4,525 | +4,525 |
| 累计现金 | **+2,181** | **−141** |

¹ 计算到第 24 个月末。回款延后两个月的方案在期内尚未回本，累计利润不变。多出的 2,322 美元还没到账，期间资金缺口峰值增加了约 1,384 美元。

[查看两种到账周期的现金曲线](docs/assets/payout-comparison.png)

<details>
<summary>查看计算条件</summary>

每月付费获客 500 次安装，每次 2 美元，付费率 6%，月价 9.99 美元，月流失 10%，商店抽成 15%。每位活跃订户每月服务成本 1 美元，月固定成本 200 美元，初始投入 2,000 美元。只改变到账时间。未计税费、试用和退款。回本后累计现金需保持非负至第 24 个月。

</details>

### 你在做哪项决定？

- **立项或追加投入** · [完整商业模型](https://dot1226.github.io/iap-break-even/?lang=zh)可测算总投入与回报。[比较追加投入与维持现状](https://dot1226.github.io/iap-break-even/invest/zh/)。
- **选择收费方式** · [订阅、买断与广告](https://dot1226.github.io/iap-break-even/iap-calculator/zh/)单独比较首年扣除获客费用后的余额，尚未扣除运营费。
- **确定获客出价** · [反推每次安装的成本上限](https://dot1226.github.io/iap-break-even/cpi/zh/)，可在本地试用 RevenueCat 示例数据。
- **确定 AI 用量与充值价格** · [测算用量成本](https://dot1226.github.io/iap-break-even/tokens/?lang=zh)，分开核算订阅内赠送额度与额外充值收入。

<a id="zh-start"></a><a id="zh-features"></a><a id="zh-results"></a><a id="zh-code"></a><a id="zh-help"></a>

**[使用指南](README.zh-CN.md)**　快速上手、输入参数、结果解读、调用与常见问题。

[本地复算](docs/PAYBACK.md) · [计算口径](docs/MODEL.md) · [29 组案例](docs/SCENARIOS.md)

</details>

---

[Suggest a case · 提交案例](https://github.com/Dot1226/iap-break-even/discussions/2) · [Report a bug · 报错](https://github.com/Dot1226/iap-break-even/issues/new/choose) · [Contribute](CONTRIBUTING.md) · [MIT](LICENSE)

[Downloads](docs/DOWNLOADS.md) · [Research](docs/RESEARCH.md) · [Node package](docs/PACKAGE.md) · [Agent skill](docs/TOOLS.md#agent-skill) · [Methods](docs/MODEL.en.md)

Use fictional inputs in public. Shared links can include your assumptions. 公开讨论请使用虚构数字，分享前请检查链接中包含的参数。
