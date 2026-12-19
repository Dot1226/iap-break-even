# IAP Break-Even · Local tools

[Dashboard](https://dot1226.github.io/iap-break-even/?lang=en) · [100 experiments](https://dot1226.github.io/iap-break-even/lab/) · [ZIP](https://github.com/Dot1226/iap-break-even/releases/download/v2.1.0/iap-break-even.zip) · [中文用法](#中文用法)

[Monthly model for JavaScript and GitHub Actions](ACQUISITION.md#javascript) · [Starter project integrations](STARTERS.md)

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
