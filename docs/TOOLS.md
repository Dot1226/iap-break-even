# IAP Break-Even · Local tools

[Dashboard](https://dot1226.github.io/iap-break-even/?lang=en) · [100 experiments](https://dot1226.github.io/iap-break-even/lab/) · [ZIP](https://github.com/Dot1226/iap-break-even/releases/download/v2.2.0/iap-break-even.zip) · [中文用法](#中文用法)

[Monthly model for JavaScript and GitHub Actions](ACQUISITION.md#javascript) · [Starter project integrations](STARTERS.md)

[Install the standalone CLI](PACKAGE.md) · [Compare an upgrade](INVESTMENT.md) · [Check bids in CI](ACTION.md)

Use `iap_invest` to compare an upgrade with maintaining the app. Supply the [seven fields in this example](examples/upgrade.json). 峰值缺口仅代表新增投资产生的额外资金压力。

## Run from npm

With Node.js 22 or newer, run a fictional plan without cloning the repository.

```sh
npx --yes iap-break-even@2.2.0 quick 500 2 6 9.99 10 15 1 200 2000 1
```

For a client that supports local MCP servers, add this entry to its configuration. The first run downloads the [versioned package](https://www.npmjs.com/package/iap-break-even/v/2.2.0). No local project path is needed.

```json
{
  "mcpServers": {
    "iap-break-even": {
      "command": "npx",
      "args": ["--yes", "iap-break-even@2.2.0", "mcp"]
    }
  }
}
```

## Desktop bundle and coding agents

[Download the MCP bundle](https://github.com/Dot1226/iap-break-even/releases/download/v2.2.0/iap-break-even.mcpb) · [SHA-256 checksums](https://github.com/Dot1226/iap-break-even/releases/download/v2.2.0/MCP-SHA256SUMS) · [Registry metadata](https://github.com/Dot1226/iap-break-even/releases/download/v2.2.0/server.json)

Use an MCPB-compatible client with a Node runtime. Review the package before installing. The archive contains the MIT license, a manifest and a self-contained Node script. For clients that accept a local stdio command, use the configuration below. The server metadata is provided for validation and does not imply a registry listing.

支持 MCPB 的桌面客户端可使用上方安装包。也可以在支持本地 stdio 的客户端配置下方命令。仅用虚构参数或已脱敏的数字测试，客户端可能将对话内容发给模型提供商。

Try this with an agent that has access to the tools.

> Call iap_payback with the ten inputs in the JSON example below. Show monthly break-even, profit recovery, cash recovery and peak funding separately. Change only lagMonths from 1 to 2 and repeat. Flag any milestones missing at month 24.

For an app builder without MCP, use this implementation brief.

> Add a private planning page to my subscription app starter. Use the monthly example in [the starter guide](STARTERS.md). Render all ten inputs, show the units, handle missing recovery dates and keep billing records out of client logs. Test the one-month payout example against months 8, 19 and 22. Never request store credentials.

## Reproduce the 2026 report

[Methods, example and data dictionary](RESEARCH.md) · [Summary for agents](https://dot1226.github.io/iap-break-even/report/summary.json)

[Read the report](https://dot1226.github.io/iap-break-even/report/) · [中文报告](https://dot1226.github.io/iap-break-even/report/zh/) · [Download CSV](https://dot1226.github.io/iap-break-even/report/plans.csv)

Run these commands from the repository root with Node 24. The first prints the ten comparison cells. The second regenerates the CSV. No package installation is needed for this check.

```sh
node scripts/economics/data.mjs
node --input-type=module -e "import { table } from './scripts/economics/data.mjs'; process.stdout.write(table)" > plans.csv
```

Each of the 1,000 hypothetical plans has ten rows, one for each pair of payout delay and service cost multiplier. Match on `case_id`, use `payout_months` and `cost_multiplier` as filters, and count nonempty `cash_payback_month` cells. The cost column already includes the multiplier. The script checks all 240,000 monthly balances against a separate cohort sum. A zero-month delay means cash arrives during the sale month. A blank recovery month means no sustained recovery within 24 months.

## Choose a model

| Decision | Model | Input |
|---|---|---|
| Compare monthly prices and cash recovery | Quick, 24 months | Ten numbers, percentages in points |
| Forecast a launch with trials, annual renewals, refunds or token packs | Full cohort engine | A complete saved JSON. Rates are fractions except mixPercent |
| Estimate incremental investment | Full, two runs | Same history and horizon, change future assumptions |

## Run locally

Use Node 24. Extract the release ZIP and work inside the extracted `iap-break-even` directory. No account, cloud API or install step is required. From a Git checkout use `cd skills/iap-break-even`. The local engine is included.

```sh
node scripts/iap.mjs quick 500 2 6 9.99 10 15 1 200 2000 1
node scripts/iap.mjs example > sample.json
node scripts/iap.mjs full sample.json
python3 scripts/example.py
```

The quick arguments are monthly installs, cost per install, conversion %, monthly price, churn %, store fee %, monthly cost per subscriber, fixed monthly costs, build cost and payout lag in months. Amounts use USD. The first command returns month 8 for sustained monthly profit and month 22 for sustained cash recovery. A null month indicates that the milestone was not sustained in the forecast. Full recovery can also occur after settlement beyond the displayed horizon.

The [Python example](../skills/iap-break-even/scripts/example.py) calls Node using an argument list. From TypeScript use the same engine as the dashboard.

```ts
import { runModel, validateAndSanitizeInputs } from './src/engine/index';
import scenario from './docs/examples/ai-subscription.json';

const checked = validateAndSanitizeInputs(scenario);
if (!checked.ok) throw Error(checked.errors.join(', '));
const { totals, ladder } = runModel(checked.inputs);
console.log(totals.postFulfillmentCumulativeProfit, ladder.l4CumulativeAndCashflow.passed);
```

## Agent Skill

Install in your project with the [Skills CLI](https://skills.sh/docs/cli). Choose a compatible agent when prompted.

```sh
npx skills add Dot1226/iap-break-even --skill iap-break-even
```

The bundled calculation runs locally with Node 24. Installation fetches files from GitHub. To install manually, extract the ZIP so the skill manifest is at `~/.codex/skills/iap-break-even/SKILL.md` or in the skills directory supported by your host. The bundled script sits in `scripts/` next to the manifest. Reload your host and try the following with synthetic inputs.

> Use $iap-break-even to compare a $9.99 plan at 6% conversion against $12.99 at 5% and 4%. Assume 500 installs monthly, $2 CPI, 10% churn, 15% fees, $1 monthly service cost per subscriber, $200 monthly overhead, $2,000 upfront and a one-month payout lag. Compare cash troughs and sustained recovery.

## MCP over stdio

Use the absolute path to the extracted script. A client that uses JSON configuration can start the server as follows.

```json
{
  "mcpServers": {
    "iap-break-even": {
      "command": "node",
      "args": ["/absolute/path/iap-break-even/scripts/iap.mjs", "mcp"]
    }
  }
}
```

`iap_payback` accepts the ten named numbers below. `iap_scenario` accepts an object with a single `scenario` field containing the full exported JSON. Neither tool receives a filesystem path. The local process has no network calls. Treat prompts and inputs shared with an AI provider according to that provider's data policy.

```json
{"installs":500,"cpi":2,"conversionPct":6,"price":9.99,"churnPct":10,"feePct":15,"service":1,"overhead":200,"upfront":2000,"lagMonths":1}
```

## 中文用法

解压发布包，用 Node 24 在解压后的目录运行上面的命令。从 Git 仓库运行时直接进入 `skills/iap-break-even`，目录已包含本地计算引擎。Python 示例同样调用本机 Node。

- **快算**依次输入月安装、CPI、付费百分比、月价、月流失百分比、商店费率百分比、每位付费用户月服务费、月固定成本、开发费、回款月数。金额为美元，6% 输入 6。
- **完整引擎**使用测算台保存的 JSON。退款、续订率等通常用小数，计划或充值包占比 mixPercent 用百分数。比较增投时固定历史成本与周期，核对履约后利润、资金峰值及累计现金。
- **Skill** 可在目标项目运行 `npx skills add Dot1226/iap-break-even --skill iap-break-even`，或将解压目录放入技能目录，确认其中有 SKILL.md 和 scripts/iap.mjs。可以要求「用 $iap-break-even 对比订阅涨价前后的现金缺口，分开写明假设与实际数据」。
- **MCP** 按上面示例替换本机绝对路径。快算工具为 iap_payback，完整模型为 iap_scenario。请使用脱敏场景，避免将真实经营数据发给不受信任的客户端。

## Verify and reproduce

```sh
npm run verify:launch
node scripts/lab/build.mjs dist
node scripts/payback/build.mjs dist
```

Run these in the repository root after `npm ci`. After engine or CLI changes, regenerate the standalone skill with `npm run agents`. The verification command checks that its contents match a clean build. The HTML generators create the experiment pages, CSV and quick calculators. For a self-hosted mirror copy the release assets Payback.xlsx and docs/assets/pricing.png into dist/lab. The published version uses GitHub Pages under the project URL.
