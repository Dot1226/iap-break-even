<p align="center">
  <a href="https://dot1226.github.io/iap-break-even/?lang=en">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/model-night.png">
      <img width="100%" src="docs/assets/model.png" alt="IAP Break-Even — Financial modeling for mobile apps">
    </picture>
  </a>
</p>

<p align="center">
  <strong>An open-source financial model for subscriptions and in-app purchases.</strong><br>
  开源 App 商业模型，评估立项可行性、追加投资回报与现金回本周期。
</p>

<p align="center">
  <strong><a href="https://dot1226.github.io/iap-break-even/?lang=en">Open model</a></strong>　<a href="https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html">Offline HTML</a>　<a href="#user-content-en">English</a>　<a href="#user-content-zh">中文</a>
</p>

<p align="center">
  <a href="https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml"><img alt="Model verification" src="https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://www.npmjs.com/package/iap-break-even"><img alt="npm package" src="https://img.shields.io/npm/v/iap-break-even?color=075dd6"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-344259"></a>
</p>

<details name="language" open>
<summary><strong>English</strong></summary>

<a id="en"></a>

## App investment and profitability

**IAP Break-Even** helps founders, product leads and growth teams decide whether to launch an app, fund the next release or scale acquisition. Estimate the capital required, identify the assumptions that determine profitability and calculate when the business can recover its investment.

[![The full financial model with acquisition inputs, profitability measures and cash requirements. Illustrative inputs.](docs/assets/dashboard.png)](https://dot1226.github.io/iap-break-even/?lang=en)

[Open the model](https://dot1226.github.io/iap-break-even/?lang=en)　[Product tour](https://dot1226.github.io/iap-break-even/overview-en.mp4)　[User guide](README.en.md)　[Methodology](docs/MODEL.en.md)

<a id="en-features"></a>

## How the model works

The model follows each group of users acquired in the same month through trials, purchases, renewals and refunds. It tracks **net bookings, service delivery and cash settlement** separately. A prepaid annual subscription can generate a sale today, cash next month and service costs for the rest of the year.

| Model component | What it measures |
|:--|:--|
| Acquisition | Paid and organic installs, changes in acquisition cost as budgets grow, and conversion from trial to paid |
| Monetization | Revenue by product, billing period and renewal cohort, after refunds, taxes and store fees |
| Cost to serve | Free, trial and paid usage, including [AI inference and token purchases](docs/AI-CREDITS.md), plus fixed operating costs |
| Capital requirements | The peak cash deficit, the timing of store payouts and the cost of delivering outstanding orders |
| Goal seeking | The maximum acquisition cost or minimum conversion rate consistent with a return target |

<a id="en-results"></a>

## Reading the results

The dashboard separates four measures of financial performance. Each one adds costs or timing that the previous measure leaves out.

1. **Unit economics** — How much contribution does each paid install generate relative to its cost?
2. **Acquisition margin** — Does monthly contribution cover marketing spend?
3. **Operating profit** — Does the business also cover payroll and fixed infrastructure?
4. **Investment recovery** — When do cumulative profit and cash recover, and what service costs remain?

For an existing app, use the [incremental investment model](https://dot1226.github.io/iap-break-even/invest/) to compare future cash flows with and without an upgrade. Past spending belongs in the lifetime return calculation and cancels out of this comparison.

<a id="en-start"></a>

## Using the model

Open the [browser workspace](https://dot1226.github.io/iap-break-even/?lang=en) or download the [offline edition](docs/DOWNLOADS.md). Start with a preset, replace the assumptions with your own estimates, then use **Sensitivity** to identify the inputs that change your decision. Save inputs as JSON and export the financial schedules to Excel.

| Focused tools | Scope |
|:--|:--|
| [Cash payback](https://dot1226.github.io/iap-break-even/payback/) and [CPI ceiling](https://dot1226.github.io/iap-break-even/cpi/) | A simplified 24-month subscription model with payout delays |
| [Pricing](https://dot1226.github.io/iap-break-even/iap-calculator/) | First-year proceeds from subscriptions, paid unlocks or ads after acquisition and before operating costs |
| [AI costs](https://dot1226.github.io/iap-break-even/tokens/en/) | Included usage, free users and the margin on additional token sales |

<a id="en-code"></a>

### Developer access

Run the full model locally on Node.js 22+. The first command creates a new input file with fictional values. Use a fresh directory to avoid overwriting an existing file.

```sh
npx --yes iap-break-even@2.2.0 example > scenario.json
npx --yes iap-break-even@2.2.0 full scenario.json
```

[JavaScript API](docs/PACKAGE.md)　[CLI, MCP and agent skill](docs/TOOLS.md)　[GitHub Action](docs/ACTION.md)　[RevenueCat CSV](docs/ACQUISITION.md#import-revenuecat-transactions-locally)

<a id="en-help"></a>

### Methods and validation

Review the [engine](src/engine/index.ts), [worked calculations](docs/SCENARIOS.en.md) and [sensitivity research](docs/RESEARCH.md). The research uses synthetic inputs. The model estimates outcomes under your assumptions and does not predict market demand.

</details>

<details name="language">
<summary><strong>简体中文</strong></summary>

<a id="zh"></a>

## App 投资决策与盈利分析

**IAP Break-Even** 是面向创始人、产品负责人和增长团队的开源 IAP 商业模型。立项前，测算开发和运营需要多少资金。上线后，评估追加研发、调整订阅价格或扩大投放对利润和现金回本周期的影响。

[![完整商业模型工作台，展示获客参数、经营指标和资金需求。图中为虚构输入。](docs/assets/dashboard-zh.png)](https://dot1226.github.io/iap-break-even/?lang=zh)

[打开完整模型](https://dot1226.github.io/iap-break-even/?lang=zh)　[产品演示](https://dot1226.github.io/iap-break-even/overview-zh.mp4)　[使用指南](README.zh-CN.md)　[计算口径](docs/MODEL.md)

<a id="zh-features"></a>

## 模型原理

模型按获客月份划分用户群，逐批追踪试用、付费、续订和退款，并分开核算**净账单、服务履约与现金收付**。一笔年订阅可以在本月成交、下月到账，而服务成本会在未来一年内持续发生。

| 分析维度 | 核算内容 |
|:--|:--|
| 获客与转化 | 付费安装与自然新增、预算扩大后的获客成本、试用及付费转化率 |
| 收入结构 | 按产品、订阅周期和续订批次拆分收入，扣除退款、税费和平台抽成 |
| 成本结构 | 免费、试用与付费用户的服务成本、[AI 推理和 Token 加购](docs/AI-CREDITS.md)，以及人员与基础设施成本 |
| 资金需求 | 现金缺口峰值、商店结算周期、已售订单尚需承担的履约成本 |
| 目标倒推 | 从回报要求反推可承受的获客成本上限与最低付费转化率 |

<a id="zh-results"></a>

## 如何判断商业模式能否成立

1. **单客回报**　每次付费获客带来的净贡献，能否覆盖这次安装的成本？
2. **投放毛利**　扣除变动成本后，当月净账单能否覆盖全部营销支出？
3. **经营利润**　再计入人力与固定基础设施开支，何时开始持续盈利？
4. **累计回本**　何时补回前期亏损，何时收回实际投入的现金，还有多少服务成本尚未发生？

已上线的产品还可以[比较追加投入与维持现状](https://dot1226.github.io/iap-break-even/invest/zh/)。项目总回报计入过去的投入，下一笔投资的价值取决于从今天起两种方案的现金流差额。

<a id="zh-start"></a>

## 使用方法

打开[在线工作台](https://dot1226.github.io/iap-break-even/?lang=zh)或[下载离线版](docs/DOWNLOADS.md)，选择模板，输入实际预算、转化率、价格和成本。通过「敏感性分析」找出最影响决策的变量。方案可保存为 JSON，财务明细可导出为 Excel。

| 专项工具 | 适用范围 |
|:--|:--|
| [现金回本](https://dot1226.github.io/iap-break-even/payback/zh/)与[获客成本上限](https://dot1226.github.io/iap-break-even/cpi/zh/) | 简化月订阅模型，观察 24 个月内的资金需求和到账延迟 |
| [收费方式比较](https://dot1226.github.io/iap-break-even/iap-calculator/zh/) | 比较订阅、买断和广告的首年收入，已扣获客成本，未扣运营开支 |
| [AI 应用成本](https://dot1226.github.io/iap-break-even/tokens/?lang=zh) | 分开核算订阅内用量、免费用户成本与额外充值毛利 |

<a id="zh-code"></a>

### 开发者接入

使用 Node.js 22 或更高版本，在空目录中生成一份虚构输入并运行完整模型。第一条命令会写入同名文件。

```sh
npx --yes iap-break-even@2.2.0 example > scenario.json
npx --yes iap-break-even@2.2.0 full scenario.json
```

[JavaScript 接口](docs/PACKAGE.md)　[CLI、MCP 与 Agent Skill](docs/TOOLS.md)　[GitHub Action](docs/ACTION.md)　[RevenueCat 导入](docs/ACQUISITION.md)

<a id="zh-help"></a>

### 计算依据与验证

查看[计算引擎](src/engine/index.ts)、[可复算案例](docs/SCENARIOS.md)与[敏感性研究](docs/RESEARCH.md)。研究使用合成数据。模型用于检验经营假设，无法替代真实的市场需求验证。

</details>

---

[Documentation](README.en.md)　[中文文档](README.zh-CN.md)　[Discussions](https://github.com/Dot1226/iap-break-even/discussions/2)　[Issues](https://github.com/Dot1226/iap-break-even/issues/new/choose)　[Contributing](CONTRIBUTING.md)　[MIT](LICENSE)
