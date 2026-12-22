# IAP Break-Even user guide

[Home](README.md) · [中文](README.zh-CN.md) · [Downloads](docs/DOWNLOADS.md) · [Invest or maintain](docs/INVESTMENT.md)

[Start](#user-content-en-start) · [Inputs](#user-content-en-features) · [Results](#user-content-en-results) · [Code](#user-content-en-code) · [Help](#user-content-en-help)

[English overview](https://dot1226.github.io/iap-break-even/en/) · [Watch the full model](https://dot1226.github.io/iap-break-even/overview-en.mp4) · [10,000 scenarios and CSV](https://dot1226.github.io/iap-break-even/report/) · [LTV and runway](https://dot1226.github.io/iap-break-even/economics/)

[![From app development costs and subscriptions to cash payback](docs/assets/home.png)](https://dot1226.github.io/iap-break-even/?lang=en)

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

**Scenarios**　[Trial conversion and subscriber CAC](https://dot1226.github.io/iap-break-even/app-monetization/en/#trial) · [Scale](https://dot1226.github.io/iap-break-even/?lang=en&case=scale) · [Cash flow](https://dot1226.github.io/iap-break-even/?lang=en&case=cash)

<details>
<summary>Preview the financial dashboard</summary>

![The input panel, payback milestones and monthly trends for a fictional app](docs/assets/dashboard.png)

</details>

<h2 id="en-start">Quick start</h2>

**In English**　[Model a monthly subscription](https://dot1226.github.io/iap-break-even/payback/) or [compare 36 AI usage scenarios](https://dot1226.github.io/iap-break-even/tokens/?lang=en). The quick calculator uses a [simplified monthly model](scripts/payback/model.mjs).

**Online**　[Open the calculator](https://dot1226.github.io/iap-break-even/?lang=en). Choose subscriptions, AI with token top-ups, annual trials or Web2App. No sign-up or API key is required. Use the language switch without resetting inputs. See the [monthly cash example](docs/PAYBACK.md).

**Offline**　Download [IAP.html](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html) and open it in a desktop browser. To start from a saved example, download `ai-subscription.json` from the [same release](https://github.com/Dot1226/iap-break-even/releases/latest) and choose Import.

### Build a project assessment

1. **Establish the baseline.** Choose a 12, 18 or 24 month horizon. In Costs, enter initial investment, payroll and infrastructure, then set ad payment and store payout delays.
2. **Model revenue and delivery.** Enter acquisition budgets, conversion, plan prices and renewals. For AI products, estimate usage across free access, trials, subscriptions and top-ups. Use Save JSON to preserve the baseline.
3. **Test feasibility.** Set the evaluation day, target ROI and payback deadline in Targets. Under Goal seek, apply the calculated CPI ceiling. Return to Overview to check full project payback.
4. **Compare investment plans.** Change the budget or pricing and save a second scenario. Export both to Excel and compare cumulative profit, remaining obligations and the funding gap. In Sensitivity, test rising costs and falling conversion together.

> Example mode leaves your regular workspace untouched. Switching example values resets edits. Save a JSON copy first if you want to keep changes. All examples are fictional. See the [casebook](docs/SCENARIOS.en.md) for assumptions and calculations.

<h2 id="en-features">Model inputs and assumptions</h2>

| Input panel | What you can model |
| :--- | :--- |
| [Acquisition](https://dot1226.github.io/iap-break-even/?lang=en&case=scale) | Monthly budgets, spend ramps, organic traffic and the increase in CPI as spend grows. |
| [Funnel](https://dot1226.github.io/iap-break-even/?lang=en&case=trial) | Enter a known install-to-paid rate or split it into paywall reach, trial starts, conversion and direct purchases. |
| [SKU · Plans](https://dot1226.github.io/iap-break-even/?lang=en&case=renewal) | Weekly, monthly, quarterly and annual plans plus lifetime access. Separate introductory pricing, first renewal and later retention. |
| [Token · Usage](https://dot1226.github.io/iap-break-even/?lang=en&case=packs) | Free usage, trials, subscriber allowances and top-ups. Price input and output separately and account for cached inputs. |
| [Costs](https://dot1226.github.io/iap-break-even/?lang=en&case=refund) | Initial and renewal refunds, taxes, commission, overhead, payout timing and [flat web checkout fees](https://dot1226.github.io/iap-break-even/?lang=en&case=web). |
| [Targets](https://dot1226.github.io/iap-break-even/?lang=en&case=cpi) | Choose the evaluation day, contribution ROI and payback deadline. Explore feasible bids, conversion, first renewal and spend. |

<details>
<summary><strong>How do I separate subscription costs from top-up margins?</strong></summary>

- Use a blended cost per million tokens when only an aggregate invoice is available. Otherwise enter input and output prices, output share and the cache discount separately.
- Estimate actual usage for free, trial and subscribed users. K means thousands of tokens and M means millions. A plan allowance can exceed actual use.
- Model subscriber top-ups and purchases by other users separately. Compare expected and full redemption for each pack.
- Subtract the cost of tokens redeemed from that pack's net receipts. Total API costs also include the free, trial and subscription allowances.

[Change monthly usage](https://dot1226.github.io/iap-break-even/?lang=en&case=usage) · [Test full redemption](https://dot1226.github.io/iap-break-even/?lang=en&case=packs&v=100)

</details>

<h2 id="en-results">Profitability and payback</h2>

Open Payback details in the overview. The four milestones answer different questions.

| Level | What to check |
| :--- | :--- |
| **L1 · Install** | Does contribution per paid install cover acquisition cost? Check the target day and whether later costs reverse an early gain. |
| **L2 · Marketing** | Does monthly contribution stay positive after variable costs and marketing? |
| **L3 · Operations** | When does monthly profit stay positive after payroll and fixed overhead? |
| **L4 · Payback** | Can cumulative profit and cash recover after initial spending, earlier losses and the remaining cost of prepaid orders? |

**Contribution ROI = net contribution per paid install ÷ CPI.** At 100% the install has recovered its acquisition cost. Project payback also depends on overhead, service obligations and settlement.

- **Unit economics** shows which plans contribute least and what each pack earns after redemption.
- **Goal seek** finds feasible inputs. Apply the suggested value to test the payback deadline.
- **Sensitivity** compares downside, baseline and upside scenarios and shows how budget and CPI interact.
- **Financial details** reconciles bookings, service delivery and cash. Compare acquisition cohorts to see which months still need time to recover.

[Worked examples](docs/SCENARIOS.en.md) · [Input JSON](docs/examples/ai-subscription.json) · [Methodology](docs/MODEL.en.md)

<h2 id="en-code">Integration and scripting</h2>

Use a link for a public example, a local script to compare bids or the TypeScript engine inside your own interface. Calculations run locally without a hosted API.

<details>
<summary><strong>Link to a specific example</strong> · URL parameters</summary>

[Open the trial example at a preset conversion rate](https://dot1226.github.io/iap-break-even/?lang=en&case=trial&v=44)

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

The first invocation compares baseline CPI with a 10% decrease and increase. The next invocation runs two explicit bids. Replace the file path with a scenario exported via Save JSON.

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

The regular workspace uses browser storage when available. Online and local files may use different storage. Save a JSON file before changing templates, browsers, sites or devices. Use Import to restore it. There is no cloud backup.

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


<details>
<summary><strong>Development & verification</strong></summary>

Node.js 24 + npm · [SheetJS CDN](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)

```sh
npm ci
npm run dev
```

[http://127.0.0.1:5173](http://127.0.0.1:5173)

| Command | Purpose |
| :--- | :--- |
| `npm test` | Regression tests |
| `npm run verify:launch` | Verify experiments and local tools |
| `npm run audit` | Model consistency checks |
| `npm run offline` | Build `dist/IAP.html` |
| `npm run build` | Type-check and build |
| `npm run preview` | Preview the built app |

</details>

<div align="center">

[Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [Releases](https://github.com/Dot1226/iap-break-even/releases) · [MIT](LICENSE)

</div>

[Visual guidelines](docs/DESIGN.md)　·　[Starter integrations](docs/STARTERS.md)
