<div align="center">

<img src="docs/assets/cover.svg" width="100%" alt="IAP Break-Even 月订阅示例，单月盈利、累计利润回正和现金回本的三个时间点">

<h1>IAP Break-Even · 开源 IAP 商业模型</h1>

**Will your app earn back what you spend?**<br>
Compare in-app purchases, subscriptions and ads. See how much cash you need before the app pays for itself.

**一款 App 值得投入吗？多久能收回成本？**<br>
从订阅、买断和广告收入，算到获客成本上限、资金缺口和现金回本月份。

**[试算&nbsp;Demo](https://dot1226.github.io/iap-break-even/)** · [下载&nbsp;HTML](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html) | [中文](#user-content-zh)&nbsp;·&nbsp;[English](#user-content-en)

[![Verify](https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml/badge.svg)](https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/Dot1226/iap-break-even?color=075dd6)](https://github.com/Dot1226/iap-break-even/releases/latest) [![License](https://img.shields.io/badge/license-MIT-253349)](LICENSE)

<sub>MIT · Local calculations · CLI · MCP · RevenueCat CSV</sub>

</div>

---

### $5/month or $29 once? · 月订阅还是一次买断？

[10% monthly churn](https://dot1226.github.io/iap-break-even/iap-calculator/#churn=10) → **$329.80** left from subscriptions. [12% churn](https://dot1226.github.io/iap-break-even/iap-calculator/#churn=12) → **$166.70**. The one-time option stays at **$225.50**.

同一批 1,000 次安装，月流失率从 10% 增至 12%，首年余额更高的方案从订阅变成买断。[调整自己的参数](https://dot1226.github.io/iap-break-even/iap-calculator/zh/#churn=12)

<sub>Illustrative year-one balances after acquisition, before operating costs · 假设订阅转化率 6%、买断 7%、抽成 15%、每次安装 1.50 美元，未扣运营成本。</sub>

[Watch 20s](https://dot1226.github.io/iap-break-even/iap-calculator/churn.mp4) · [Python & Sheets](docs/PRICING.md) · [Suggest a case / 提交案例](https://github.com/Dot1226/iap-break-even/issues/1)

---

<details name="language">
<summary><strong>English · Model overview and guide</strong></summary>

<p id="en" align="center">
  <a href="#user-content-en-start">Start</a> ·
  <a href="#user-content-en-features">Features</a> ·
  <a href="#user-content-en-results">Results</a> ·
  <a href="#user-content-en-code">Code</a> ·
  <a href="#user-content-en-help">Help</a> · <a href="#user-content-zh">中文</a>
</p>

[English overview](https://dot1226.github.io/iap-break-even/en/) · [Watch the full model](https://dot1226.github.io/iap-break-even/overview-en.mp4) · [10,000 scenarios and CSV](https://dot1226.github.io/iap-break-even/report/) · [LTV and runway](https://dot1226.github.io/iap-break-even/economics/)

[![From app development costs and subscriptions to cash payback](docs/assets/home.png)](https://dot1226.github.io/iap-break-even/)

[**CPI calculator**](https://dot1226.github.io/iap-break-even/cpi/) · [1,000 cases](docs/STUDY.md) · [AI token costs](https://dot1226.github.io/iap-break-even/tokens/en/) · [Token model](docs/AI-CREDITS.md) · [JS & Actions](docs/ACQUISITION.md#javascript)

**[Install the agent skill](docs/TOOLS.md#agent-skill)** · Node 24 · Local calculations

```sh
npx skills add Dot1226/iap-break-even --skill iap-break-even
```

### How much is one cent worth?

At 500 paid installs per month, one extra cent per install costs $60 over a year. In this synthetic $9.99 subscription, **$1.03 CPI leaves $47.09 in cash** at month 12. At $1.04 the balance is **−$12.91**. Extend the cash deadline to month 18 and the ceiling rises to $1.72.

[Payout delay and maximum CPI](docs/ACQUISITION.md#how-does-payout-delay-change-the-maximum-cpi) · [Try it with your assumptions](https://dot1226.github.io/iap-break-even/cpi/) · [Import a RevenueCat CSV locally](docs/ACQUISITION.md#import-revenuecat-transactions-locally) · [Add a payback check to a starter](docs/STARTERS.md)

### The price of losing five new subscribers

In a fictional monthly app, raising the price from $9.99 to $12.99 while conversion drops from 6% to 5% cuts cash payback from month 22 to 18. At 4%, the app has positive cumulative profit and negative cash at month 24.

[Run the experiment](https://dot1226.github.io/iap-break-even/lab/) · [Download 100 cases](https://dot1226.github.io/iap-break-even/lab/scenarios.csv) · [Excel model](https://dot1226.github.io/iap-break-even/lab/Payback.xlsx) · [Local automation](docs/TOOLS.md)

In **Decision report**, pin up to three snapshots and compare them with the current case. Save the full report privately. Check the values before sharing a chart or a public template link. Unchecked fields revert to template defaults.

## From product feasibility to investment recovery

**IAP Break-Even** is an open-source financial model for apps that earn revenue through in-app purchases. It helps founders, product leads and operating teams decide whether to launch, continue investing or expand, and estimate how much cash they need before the project pays back.

The model follows each monthly acquisition cohort through conversion, renewals, refunds and service delivery. It separates bookings, earned revenue and cash flow. Teams can forecast outcomes from operating data or work back from a return target to the acquisition costs, conversion rates and renewals they need to validate.

### Four investment decisions

**01　Launch**　Estimate the paying audience and retention needed to cover development costs and ongoing operations at the proposed price.

**02　Continue**　Compare actual performance with the original plan. Can incremental revenue cover the next round of staffing, acquisition and service costs?

**03　Scale**　Test whether a larger budget still improves cumulative profit when acquisition gets more expensive, conversion falls or commission tiers change.

**04　Recover**　Identify when the cash deficit peaks. Estimate when both profit and cash recover after allowing for the remaining cost of prepaid services.

<details>
<summary><strong>Decision method · Total payback and the value of further investment</strong></summary>

**Project lifetime**　Include initial development costs, recurring overhead, acquisition budgets and service costs. Check full payback in Overview, then reconcile the cash deficit and outstanding receivables in Financial details.

**Next investment**　Keep historical assumptions and costs identical. Save two scenarios for the same horizon, one at the current scale and another with additional investment. Compare profit after outstanding obligations, peak funding and time to recovery. A more profitable plan may still require more cash than the team can commit.

**Limits**　The comparison depends on the assumptions. For an existing product, reconcile active subscriptions and pending settlements with actual records. Evaluate demand, alternative uses of the team's time and any contractual obligations on exit separately.

</details>

**Scenarios**　[Trial conversion and subscriber CAC](https://dot1226.github.io/iap-break-even/app-monetization/en/#trial) · [Scale](https://dot1226.github.io/iap-break-even/?case=scale) · [Cash flow](https://dot1226.github.io/iap-break-even/?case=cash)

<details>
<summary>Preview the financial dashboard</summary>

![The input panel, payback milestones and monthly trends for a fictional app](docs/assets/dashboard.png)

</details>

<h2 id="en-start">Quick start</h2>

**In English**　[Model a monthly subscription](https://dot1226.github.io/iap-break-even/payback/) or [compare 36 AI usage scenarios](https://dot1226.github.io/iap-break-even/tokens/?lang=en). The quick calculator uses a [simplified monthly model](scripts/payback/model.mjs).

**Online**　[Open the calculator](https://dot1226.github.io/iap-break-even/?lang=en). Choose subscriptions, AI with token top-ups, annual trials or Web2App. No sign-up or API key is required. Select **EN** for English or **中文** for Chinese without resetting inputs. See the [control guide](README.en.md).

**Offline**　Download [IAP.html](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html) and open it in a desktop browser. To start from a saved example, download `ai-subscription.json` from the [same release](https://github.com/Dot1226/iap-break-even/releases/latest) and choose 导入 (Import).

### Build a project assessment

1. **Establish the baseline.** Choose a 12, 18 or 24 month horizon. In 成本 (Costs), enter initial investment, payroll and infrastructure, then set ad payment and store payout delays.
2. **Model revenue and delivery.** Enter acquisition budgets, conversion, plan prices and renewals. For AI products, estimate usage across free access, trials, subscriptions and top-ups. Use 保存方案 (Save JSON) to preserve the baseline.
3. **Test feasibility.** Set the evaluation day, target ROI and payback deadline in 目标 (Targets). Under 目标倒推 (Goal seek), use 将 CPI 设为红线值试算 to apply a feasible CPI ceiling. Return to 经营总览 (Overview) to check full project payback.
4. **Compare investment plans.** Change the budget or pricing and save a second scenario. Export both to Excel and compare cumulative profit, remaining obligations and the funding gap. In 敏感性分析 (Sensitivity), test rising costs and falling conversion together.

> Example mode leaves your regular workspace untouched. Switching example values resets edits. Save a JSON copy first if you want to keep changes. All examples are fictional. See the [casebook](docs/SCENARIOS.en.md) for assumptions and calculations.

<h2 id="en-features">Model inputs and assumptions</h2>

| Input panel | What you can model |
| :--- | :--- |
| [获客 · Acquisition](https://dot1226.github.io/iap-break-even/?case=scale) | Monthly budgets, spend ramps, organic traffic and the increase in CPI as spend grows. |
| [漏斗 · Funnel](https://dot1226.github.io/iap-break-even/?case=trial) | Enter a known install-to-paid rate or split it into paywall reach, trial starts, conversion and direct purchases. |
| [SKU · Plans](https://dot1226.github.io/iap-break-even/?case=renewal) | Weekly, monthly, quarterly and annual plans plus lifetime access. Separate introductory pricing, first renewal and later retention. |
| [Token · Usage](https://dot1226.github.io/iap-break-even/?case=packs) | Free usage, trials, subscriber allowances and top-ups. Price input and output separately and account for cached inputs. |
| [成本 · Costs](https://dot1226.github.io/iap-break-even/?case=refund) | Initial and renewal refunds, taxes, commission, overhead, payout timing and [flat web checkout fees](https://dot1226.github.io/iap-break-even/?case=web). |
| [目标 · Targets](https://dot1226.github.io/iap-break-even/?case=cpi) | Choose the evaluation day, contribution ROI and payback deadline. Explore feasible bids, conversion, first renewal and spend. |

<details>
<summary><strong>How do I separate subscription costs from top-up margins?</strong></summary>

- Use a blended cost per million tokens when only an aggregate invoice is available. Otherwise enter input and output prices, output share and the cache discount separately.
- Estimate actual usage for free, trial and subscribed users. K means thousands of tokens and M means millions. A plan allowance can exceed actual use.
- Model subscriber top-ups and purchases by other users separately. Compare expected and full redemption for each pack.
- Subtract the cost of tokens redeemed from that pack's net receipts. Total API costs also include the free, trial and subscription allowances.

[Change monthly usage](https://dot1226.github.io/iap-break-even/?case=usage) · [Test full redemption](https://dot1226.github.io/iap-break-even/?case=packs&v=100)

</details>

<h2 id="en-results">Profitability and payback</h2>

Open 查看回本依据与目标进度 (Payback details) in the overview. The four milestones answer different questions.

| Level | What to check |
| :--- | :--- |
| **L1 · Install** | Does contribution per paid install cover acquisition cost? Check the target day and whether later costs reverse an early gain. |
| **L2 · Marketing** | Does monthly contribution stay positive after variable costs and marketing? |
| **L3 · Operations** | When does monthly profit stay positive after payroll and fixed overhead? |
| **L4 · Payback** | Can cumulative profit and cash recover after initial spending, earlier losses and the remaining cost of prepaid orders? |

**Contribution ROI = net contribution per paid install ÷ CPI.** At 100% the install has recovered its acquisition cost. Project payback also depends on overhead, service obligations and settlement.

- **单客与 Token · Unit economics** shows which plans contribute least and what each pack earns after redemption.
- **目标倒推 · Goal seek** finds feasible inputs. Apply the suggested value to test the payback deadline.
- **敏感性分析 · Sensitivity** compares downside, baseline and upside scenarios and shows how budget and CPI interact.
- **财务明细 · Financial details** reconciles bookings, service delivery and cash. Compare acquisition cohorts to see which months still need time to recover.

[Worked examples](docs/SCENARIOS.en.md) · [Input JSON](docs/examples/ai-subscription.json) · [Methodology in Chinese](docs/MODEL.md)

<h2 id="en-code">Integration and scripting</h2>

Use a link for a public example, a local script to compare bids or the TypeScript engine inside your own interface. Calculations run locally without a hosted API.

<details>
<summary><strong>Link to a specific example</strong> · URL parameters</summary>

[Open the trial example at a preset conversion rate](https://dot1226.github.io/iap-break-even/?case=trial&v=44)

```text
https://dot1226.github.io/iap-break-even/?case=trial&v=44
```

`case` selects an example and `v` selects an allowed value. Here `44` means 44%. Omitting the value or using an unsupported one loads the first option for that example. See the [list of values](src/cases.ts).

Links select public presets. To share manual edits, export JSON and review it for sensitive data first.

</details>

<details>
<summary><strong>Run locally and compare bids</strong> · Node.js</summary>

Use Git, Node.js 24 and npm.

```sh
git clone https://github.com/Dot1226/iap-break-even.git
cd iap-break-even
npm ci
npm run dev
```

Open [127.0.0.1:5173](http://127.0.0.1:5173). In a second terminal in the repository root, build and run the [comparison script](docs/examples/compare.mjs). The script can also run without the web server.

```sh
npx --no-install esbuild docs/examples/compare.mjs --bundle --platform=node --outfile=dist/compare.cjs
node dist/compare.cjs
node dist/compare.cjs docs/examples/ai-subscription.json 1.5 2
```

The first invocation compares baseline CPI with a 10% decrease and increase. The next invocation runs two explicit bids. Replace the file path with a scenario exported via 保存方案 (Save JSON).

The JSON array reports `unitROI` as a ratio where `1` means 100%. `afterServiceUSD` deducts remaining service costs. `peakFundingUSD` includes outstanding obligations. `paybackMonth` is `null` when the model cannot report a full payback month.

</details>

<details>
<summary><strong>Call the engine from source</strong> · TypeScript</summary>

Place this example under `src/`. Clone the preset before editing. Validate external JSON before passing it to the model as well.

```ts
import { PRESETS, cloneInputs, runModel, validateAndSanitizeInputs } from './engine';

const input = cloneInputs(PRESETS[0].inputs);
input.acquisition.baseCpi = 2;
input.targets.targetNetRoi = 1.25;

const checked = validateAndSanitizeInputs(input);
if (!checked.ok) throw new Error(checked.errors.join('\n'));

const { totals, reverseSeek, monthly } = runModel(checked.inputs);
console.log({
  months: monthly.length,
  maxCpiUSD: reverseSeek.maxAllowableCpiPaid,
  peakFundingUSD: totals.fullObligationPeakCashBurn,
  afterServiceUSD: totals.postFulfillmentCumulativeProfit,
});
```

`targets.targetNetRoi` is a ratio, so `1.25` means 125%. Plan `mixPercent` uses percentage points. The model returns unit economics, monthly records, totals, payback milestones, reverse targets and acquisition cohorts.

[Type definitions](src/engine/types.ts) · [Validation and presets](src/engine/presets.ts) · [Engine entry point](src/engine/index.ts)

</details>

<h2 id="en-help">Help</h2>

<details>
<summary><strong>How can I restore a scenario on another device?</strong></summary>

The regular workspace uses browser storage when available. Online and local files may use different storage. Save a JSON file before changing templates, browsers, sites or devices. Use 导入 to restore it. There is no cloud backup.

</details>

<details>
<summary><strong>Do I need JSON or Excel?</strong></summary>

Use JSON to restore inputs. The seven Excel sheets cover assumptions, unit economics and targets, financial statements, plan revenue, cohort ROI, sensitivity and a complete input snapshot. Keep real workbooks out of public issues.

</details>

<details>
<summary><strong>Why are the input fields still in USD?</strong></summary>

Inputs use USD. The currency toggle converts the displayed results using your configured exchange rate. Convert your acquisition costs, fees and API charges to a common currency before entering them.

</details>

<details>
<summary><strong>Why is there no feasible bid or full payback date?</strong></summary>

Check the target day and ROI. Refunds, first renewals, rising acquisition costs or a change in commission tier can make a target infeasible. Vary one assumption at a time. If monthly operations are profitable, check earlier losses, outstanding receivables and future service costs.

</details>

Calibrate assumptions against your own invoices and settlements. To [report a discrepancy](https://github.com/Dot1226/iap-break-even/issues/new/choose), include the preset, changed fields, month, expected calculation and observed result using fictional data.

[Back to top](#readme) · [简体中文](#user-content-zh)

</details>

<details name="language" open>
<summary><strong>简体中文 · 模型概览与使用指南</strong></summary>

<p id="zh" align="center">
  <a href="#user-content-zh-start">上手</a> ·
  <a href="#user-content-zh-features">功能</a> ·
  <a href="#user-content-zh-results">结果</a> ·
  <a href="#user-content-zh-code">调用</a> ·
  <a href="#user-content-zh-help">帮助</a> · <a href="#user-content-en">English</a>
</p>

[中文演示](https://dot1226.github.io/iap-break-even/overview-zh.mp4) · [2026 订阅应用回本报告](https://dot1226.github.io/iap-break-even/report/zh/) · [资金储备与 LTV](https://dot1226.github.io/iap-break-even/economics/zh/) · [复算与引用](docs/RESEARCH.md)

## 如何判断 App 是否值得投入

做 App 商业化决策时，团队往往同时关心两个问题。每次安装能带来多少净收入？把研发、投放和后续服务都算进去，项目什么时候能收回投入？

**IAP Break-Even** 按获客月份跟踪每批用户的试用、付费、续订和退款，把订单、履约成本和实际到账分开。既可以从现有数据预测利润和资金缺口，也可以从回本期限倒推可承受的获客成本与最低付费转化率。

| 想验证的假设 | 建议先看 | 直接复算 |
| --- | --- | --- |
| 付费墙改版能否缩短回本周期 | 安装转付费率、试用转付费率、累计回本月份 | [年付订阅漏斗](https://dot1226.github.io/iap-break-even/app-monetization/#trial) |
| 买量预算翻倍后是否仍值得追加投入 | 每次安装成本（CPI）、新增订阅、资金缺口峰值 | [投放规模对比](https://dot1226.github.io/iap-break-even/?case=scale&v=6000) |
| AI 会员重度使用后订阅价格是否还合理 | 人均推理成本、充值包毛利、180 天获客回收率 | [Token 成本模拟](https://dot1226.github.io/iap-break-even/tokens/) |

模型覆盖订阅、应用内购和 Token 加购。以广告展示为主要收入来源的 App 还需单独评估广告填充率、展示量和千次展示收入。

### 每次安装只差 1 美分，会影响回本吗？

以月价 $9.99、每月 500 次付费安装的虚构应用为例。保持转化率、流失率和成本不变，把每次安装成本从 $1.03 提高到 $1.04，一年多支出 $60。第 12 个月末，累计现金从 **+$47.09** 降至 **−$12.91**。

| 现金回本期限 | 每次安装成本上限 | 每月投放上限 |
| --- | ---: | ---: |
| 6 个月 | 免费获客也无法达标 | — |
| 12 个月 | $1.03 | $515 |
| 18 个月 | $1.72 | $860 |
| 24 个月 | $2.18 | $1,090 |

[回款周期与出价上限](docs/ACQUISITION.md#中文说明) · [按期限试算](https://dot1226.github.io/iap-break-even/cpi/zh/) · [本地导入 RevenueCat 交易 CSV](docs/ACQUISITION.md#中文说明) · [嵌入项目文档](docs/STARTERS.md)

<details>
<summary>查看获客成本计算器预览与适用范围</summary>

[![获客成本试算，选择 12 个月现金回本](docs/assets/acquisition-zh.png)](https://dot1226.github.io/iap-break-even/cpi/zh/)

按月订阅、当月转化、安装量固定估算。要求从目标月到第 24 个月，每个月末的累计现金均非负。含试用、年费和充值包的产品请用[完整模型](https://dot1226.github.io/iap-break-even/?lang=zh)复核。

</details>

### 四项核心决策

**01　立项评估**　结合定价、研发投入与运营成本，评估项目持续盈利所需的付费规模与留存水平。

**02　持续投入**　对照实际表现与立项假设，判断下一阶段的新增收入能否覆盖追加的人力、投放与服务成本。

**03　规模扩张**　模拟获客成本上升、转化率下降和渠道费率变化，检验扩大预算后累计利润能否继续增长。

**04　投资回收**　识别资金缺口的峰值与出现时间，预留已售订单的服务成本，估算利润和现金均持续回正的月份。

<details>
<summary><strong>决策方法 · 区分项目总回报与追加投入价值</strong></summary>

**项目全周期**　录入前期研发投入、每月固定支出、获客预算和履约成本。用「经营总览」核对累计回本月份，再用「财务明细」检查现金缺口和渠道应收款。

**下一阶段**　保留已发生的投入和相同的历史假设，分别保存维持当前规模与追加投入两份方案。使用同一预测期，比较履约后累计净利的差额、资金峰值和回收时间。如果追加投入预期增加利润，却让资金缺口超过可用预算，就需要重新评估投入节奏。

**结论边界**　两份方案的差额取决于输入假设。对已上线的产品，还需核对存量订阅、待结算款项和真实运营数据。市场需求、团队机会成本以及停止运营涉及的合同义务，需要另行评估。

</details>

**情景分析**　[订阅转化](https://dot1226.github.io/iap-break-even/?case=trial) · [规模扩张](https://dot1226.github.io/iap-break-even/?case=scale) · [现金流](https://dot1226.github.io/iap-break-even/?case=cash)

<details>
<summary>预览经营分析面板</summary>

![测算台的参数面板、回本进度与月度趋势，画面为虚构示例](docs/assets/dashboard.png)

</details>

<h2 id="zh-start">快速上手</h2>

**按任务选择**　[获客试算](https://dot1226.github.io/iap-break-even/cpi/zh/) · [现金回本](https://dot1226.github.io/iap-break-even/payback/zh/) · [1,000 组模拟](docs/STUDY.md) · [AI 成本](docs/AI-CREDITS.md) · [JS 与 Actions](docs/ACQUISITION.md#javascript)

**方案评估**　在「经营评估」固定最多三组快照，和当前方案对比。报告含当前参数，适合内部评审。PNG 省略项目名，仍含经营结果。分享链接只带公开模板及勾选的字段，其余设置恢复为模板默认值。快算页分享会单独确认全部十项输入。

**定价实验**　模拟月价从 9.99 美元涨到 12.99 美元。付费率降至 5% 时，现金回本从第 22 月提前至第 18 月。降至 4% 时，两年后仍有资金缺口。[100 组实验与公式](docs/EXPERIMENTS.md) · [Excel 模板](https://dot1226.github.io/iap-break-even/lab/Payback.xlsx) · [Skill、Python 与 MCP 接入](docs/TOOLS.md#中文用法)

**在线使用**　[打开测算台](https://dot1226.github.io/iap-break-even/)，选择通用订阅、AI 订阅与充值、免费试用转年付或 Web2App 模板。无需注册或 API Key。

**离线使用**　下载 [IAP.html](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html)，用桌面浏览器打开即可。首次体验可以从[发布页](https://github.com/Dot1226/iap-break-even/releases/latest)同时下载 `ai-subscription.json`，点击「导入」载入方案。

### 建立一份项目评估

1. **建立基准方案。** 选择 12、18 或 24 个月预测期。在「成本」中填入前期投入、人员和基础设施开支，设置广告付款与渠道回款周期。
2. **构建收入与成本假设。** 填入获客预算、付费漏斗、各档价格和续订率。AI 应用还需估算免费、试用、订阅及充值用量。点击「保存方案」保留基准 JSON。
3. **检验商业可行性。** 在「目标」中设定评估窗口、目标 ROI 和回收期限。在「目标倒推」中查看可行范围，有可用值时点击「将 CPI 设为红线值试算」，再回到「经营总览」核对整体回收期。
4. **比较不同投入方案。** 改变预算或定价，另存一份方案。对照两份 Excel 中的累计净利、剩余履约成本与现金缺口，在「敏感性分析」中检验成本上升与转化下降同时发生的影响。

> **示例模式** 不会覆盖常规工作区。切换档位会重置手动修改，想要保留请先保存 JSON。所有示例均为虚构参数，[案例手册](docs/SCENARIOS.md)列出了每组假设和计算过程。

<h2 id="zh-features">模型构成与关键假设</h2>

| 模块 | 关键假设与分析范围 |
| :--- | :--- |
| [获客](https://dot1226.github.io/iap-break-even/?case=scale) | 按月规划投放，设置预算爬坡、自然量和放量后的成本溢价，比较不同投放规模。 |
| [漏斗](https://dot1226.github.io/iap-break-even/?case=trial) | 已有安装付费率可以直接填写。需要拆解时，分别设置付费墙曝光、试用开启、转付费和直接购买。 |
| [SKU](https://dot1226.github.io/iap-break-even/?case=renewal) | 组合周、月、季、年订阅和终身买断。区分首期优惠、续订价格、首次续订与后续留存。 |
| [Token](https://dot1226.github.io/iap-break-even/?case=packs) | 分开计算免费、试用、订阅内用量和充值核销。支持输入与输出分开计价、缓存折扣和多档充值包。 |
| [成本](https://dot1226.github.io/iap-break-even/?case=refund) | 拆分首扣与续扣退款、税费、渠道抽成、固定开支和打款账期。网页支付还可以设置[每笔固定费](https://dot1226.github.io/iap-break-even/?case=web)。 |
| [目标](https://dot1226.github.io/iap-break-even/?case=cpi) | 分别指定评估天数、净贡献 ROI 和回本期限，查看 CPI、付费转化率、首续率与预算的可行范围。 |

<details>
<summary><strong>AI 应用如何区分订阅成本和充值包毛利？</strong></summary>

- 只拿得到综合账单时，填每百万 Token 混合成本。有输入、输出明细时，分别填单价、输出占比和输入缓存折扣。
- 给免费用户、试用用户和订阅用户分别填实际用量。字段中的 K 指千，M 指百万。套餐标称额度与实际消耗可以不同。
- 分开设置订阅用户增购与非订阅用户直接买包。先用实际核销率估算，再切到全额核销，查看各档充值包的单包贡献。
- 单包贡献只扣对应充值包的算力成本。全部 API 账单还包含免费、试用和订阅内用量。

[试算人均用量](https://dot1226.github.io/iap-break-even/?case=usage) · [试算全额核销](https://dot1226.github.io/iap-break-even/?case=packs&v=100)

</details>

<h2 id="zh-results">盈利能力与投资回收</h2>

在「经营总览」展开「查看回本依据与目标进度」，可依次核对单客经济性、投放贡献、经营利润与累计回收。

| 层级 | 判断依据 |
| :--- | :--- |
| **L1 单客** | 每次买量安装的净贡献能否覆盖 CPI？同时查看目标日、成熟期和回本后是否回落。 |
| **L2 投放** | 从净账单扣掉变动成本和营销投入，月度余额能否持续为正？ |
| **L3 经营** | 再扣除工资和固定开支后，从哪一月起能持续盈利？ |
| **L4 累计** | 加上前期投入和历史亏损，预留已售订单剩余成本，再看利润与现金能否持续回正。 |

**单客净贡献 ROI = 每次买量安装的净贡献 ÷ CPI。** 100% 表示收回获客成本。项目整体回本还要核对固定支出、剩余履约与实际回款。

- **单客与 Token**　找出贡献较低的订阅档位，核对充值包净收入、核销成本和每包贡献。
- **目标倒推**　从目标回报反推可行输入，回填后检查是否满足回本期限。
- **敏感性分析**　对照悲观、基准和乐观情景，比较预算与 CPI 同时变化时的表现。
- **财务明细**　分别查看账单、履约、现金流与获客队列，定位利润和现金出现差异的月份。

[计算口径与公式](docs/MODEL.md) · [完整案例手册](docs/SCENARIOS.md) · [示例输入](docs/examples/ai-subscription.json)

<h2 id="zh-code">调用与集成</h2>

分享演示用案例链接，批量对比用本地脚本，接入自己的界面可以直接调用 TypeScript 引擎。在线版没有提供远程计算 API。

<details>
<summary><strong>分享指定案例</strong> · URL 参数</summary>

[打开试用案例的指定档位](https://dot1226.github.io/iap-break-even/?case=trial&v=44)

```text
https://dot1226.github.io/iap-break-even/?case=trial&v=44
```

`case` 为案例标识，`v` 为预设档位。上例的 `44` 表示 44%。省略或传入不支持的档位时，会使用该案例的第一档。可用组合见[案例定义](src/cases.ts)。

链接只选择公开示例。分享手动修改的完整方案请导出 JSON，先检查其中的业务数据。

</details>

<details>
<summary><strong>本地运行与批量试算</strong> · Node.js</summary>

准备好 Git、Node.js 24 和 npm，在终端运行以下命令。

```sh
git clone https://github.com/Dot1226/iap-break-even.git
cd iap-break-even
npm ci
npm run dev
```

浏览器打开 [127.0.0.1:5173](http://127.0.0.1:5173)。在第二个终端进入同一仓库，执行以下命令即可运行[对比脚本](docs/examples/compare.mjs)。脚本无需启动网页服务。

```sh
npx --no-install esbuild docs/examples/compare.mjs --bundle --platform=node --outfile=dist/compare.cjs
node dist/compare.cjs
node dist/compare.cjs docs/examples/ai-subscription.json 1.5 2
```

先用 esbuild 打包脚本。不带参数运行时，对比基准 CPI 与上下浮动 10% 的结果。最后一条命令读取指定 JSON，按给定的两个 CPI 分别计算。可将文件路径替换为「保存方案」导出的 JSON。

输出为 JSON 数组。`unitROI` 以比值表示，`1` 即 100%。`afterServiceUSD` 为履约后累计净利，`peakFundingUSD` 为完整履约资金峰值，`paybackMonth` 为累计回本月份。没有可报告的回本月份时返回 `null`。

</details>

<details>
<summary><strong>在项目内调用测算引擎</strong> · TypeScript</summary>

下面的示例可放在仓库的 `src/` 目录。先复制模板，再修改输入并做校验。将外部 JSON 交给引擎前也要先校验。

```ts
import { PRESETS, cloneInputs, runModel, validateAndSanitizeInputs } from './engine';

const input = cloneInputs(PRESETS[0].inputs);
input.acquisition.baseCpi = 2;
input.targets.targetNetRoi = 1.25;

const checked = validateAndSanitizeInputs(input);
if (!checked.ok) throw new Error(checked.errors.join('\n'));

const { totals, reverseSeek, monthly } = runModel(checked.inputs);
console.log({
  months: monthly.length,
  maxCpiUSD: reverseSeek.maxAllowableCpiPaid,
  peakFundingUSD: totals.fullObligationPeakCashBurn,
  afterServiceUSD: totals.postFulfillmentCumulativeProfit,
});
```

`targets.targetNetRoi` 使用比值。`1.25` 表示 125%。订阅档位的 `mixPercent` 按百分数填写。`runModel` 返回单客结果、逐月明细、汇总、回本判断、目标倒推和队列数据。

[输入输出类型](src/engine/types.ts) · [校验与模板](src/engine/presets.ts) · [引擎入口](src/engine/index.ts)

</details>

<h2 id="zh-help">使用与常见问题</h2>

<details>
<summary><strong>换浏览器后方案不见了，怎么恢复？</strong></summary>

常规方案保存在当前浏览器的本地存储中，在线版和离线文件的存储可能不同。换浏览器、设备、域名或切换模板前先「保存方案」。恢复时点击「导入」，选择原来的 JSON。项目没有云端备份。

</details>

<details>
<summary><strong>Excel 和 JSON 分别用来做什么？</strong></summary>

JSON 用于恢复输入。Excel 用于复核，包含参数、单客与倒推、三账本、分档收入、队列 ROI、敏感性分析和原始参数快照七张表。网页导入按钮读取 JSON。第七张表含完整参数，公开反馈请使用虚构数据。

</details>

<details>
<summary><strong>为什么切换人民币后，输入框仍是美元？</strong></summary>

金额参数统一按美元录入。切换币种只改变结果展示，按设定汇率换算。请先统一币种，再把渠道费用、投放支出与 API 账单填入模型。

</details>

<details>
<summary><strong>倒推没有可用值，或单月盈利后仍未回本？</strong></summary>

先核对目标日和目标 ROI，再检查退款、首续、放量溢价或阶梯抽成。若当前可行区间为空，先单独调整一个假设再试算。若已单月盈利，请在「财务明细」核对前期投入、未收款项和剩余服务成本。

</details>

参数应按实际渠道结算和用量校准。发现计算差异时，欢迎附上模板、改动字段、月份、预期公式与实际结果，[提交可复算的问题](https://github.com/Dot1226/iap-break-even/issues/new/choose)。

[回到顶部](#readme) · [English](#user-content-en)

</details>

---

<details>
<summary><strong>开发与验证 · Development & verification</strong></summary>

Node.js 24 + npm · [SheetJS CDN](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)

```sh
npm ci
npm run dev
```

[http://127.0.0.1:5173](http://127.0.0.1:5173)

| 命令 · Command | 用途 · Purpose |
| :--- | :--- |
| `npm test` | 模型与案例测试 · Regression tests |
| `npm run verify:launch` | 构建本地工具并验证 100 组实验、CLI 和 MCP · Verify experiments and local tools |
| `npm run audit` | 模型一致性检查 · Model consistency checks |
| `npm run offline` | 生成离线文件 · Build `dist/IAP.html` |
| `npm run build` | 类型检查与生产构建 · Type-check and build |
| `npm run preview` | 本地预览 · Preview the built app |

</details>

<div align="center">

[贡献指南 · Contribute](CONTRIBUTING.md) · [安全反馈 · Security](SECURITY.md) · [版本记录 · Releases](https://github.com/Dot1226/iap-break-even/releases) · [MIT](LICENSE)

</div>

[Visual guidelines · 视觉规范](docs/DESIGN.md)　·　[Starter integrations · 接入示例](docs/STARTERS.md)
