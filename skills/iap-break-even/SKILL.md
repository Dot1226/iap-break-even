---
name: iap-break-even
description: Compare subscription app pricing, churn, acquisition spend, payout timing, or AI token costs. Use for app launch and reinvestment decisions, IAP payback forecasts and cash shortfalls.
---

Use Node 24. Resolve `scripts/iap.mjs` relative to this SKILL.md, even if the current directory is elsewhere. The engine is included and runs offline. Do not request API keys, customer records or store access. When the user supplies a local JSON path, resolve it from their original working directory before calling the script.

1. Clarify whether the decision is to start, continue or scale. Record USD, timing, units, and which inputs are measured. Read existing assumptions with permission. If data is missing, name the unknowns and label any examples as synthetic.
2. For a single monthly subscription use `node scripts/iap.mjs quick 500 2 6 9.99 10 15 1 200 2000 1`. The ten fields are installs per month, CPI, conversion percent, price, churn percent, store fee percent, monthly service cost per subscriber, monthly overhead, upfront build cost, and whole months of payout lag. Use 6 for 6%. This 24-month teaching model excludes trials, refunds, taxes and intramonth cash timing.
3. For AI, mixed plans, refunds or daily cash use `node scripts/iap.mjs full <file.json>` with an exported scenario or start from `node scripts/iap.mjs example`. In full JSON, rates are fractions except mixPercent. Include free grants, trial usage, included subscription tokens, top-up sales, redemption and API expense. Keep full input records local. Confirm the horizon before changing it.
4. Vary one material assumption at a time. Compare at least a baseline and a downside. For further investment keep historical costs identical and compare incremental results. Return a small table of sustained monthly profit month, cash recovery, cash trough, ending cash and, when available, after-service profit. A null month means no sustained crossing in that horizon. Explain the most decision-sensitive assumption. Do not confuse modeled outcomes with observed demand.
