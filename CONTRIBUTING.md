# Contributing · 参与贡献

Issues and pull requests in English or Chinese are welcome. A small, hand-checkable counterexample is especially useful. Use fictional inputs throughout.

## Reproduce a result

Start from one of the four presets or [the AI example](docs/examples/ai-subscription.json). Report the fields you changed, display currency, month, evaluation day and expected arithmetic. Say whether the discrepancy concerns bookings, fulfillment or cash. Exported workbooks contain the entire scenario, including a recoverable JSON copy.

## Develop locally

Use Node.js 24 and npm. Run `npm ci`, then `npm run dev`. Create a branch from `main` in your fork. Keep changes scoped to one behavior.

| Change | Where to start |
| --- | --- |
| Interactive examples | [Inputs](src/cases.ts), [expected results](src/engine/__tests__/cases.test.ts), [worked examples](docs/SCENARIOS.en.md) |
| Scenario schema and defaults | [types](src/engine/types.ts), [presets and validation](src/engine/presets.ts) |
| Renewal, retention and user contribution | [retention](src/engine/retention.ts), [economics](src/engine/economics.ts) |
| Token packs and service costs | [tokenEconomy](src/engine/tokenEconomy.ts) |
| Cash and cohort timing | [cohortModel](src/engine/cohortModel.ts) |
| Feasible ranges and target seeking | [solver](src/engine/solver.ts) |
| Dashboard and workbook | [components](src/components), [Excel export](src/utils/excelExport.ts) |

Before opening a pull request, run `npm test` and `npm run offline`. Open `dist/IAP.html` locally. For model changes, run `npm run audit` and add a small regression. For threshold changes, check both neighboring values and reapply the displayed result in the forward model. Explain changes to units, rounding or tolerances. For UI changes, include a desktop and mobile screenshot with synthetic numbers.

## 中文

提交计算问题时，请给出模板、修改的参数、币种、月份、预期公式与实际结果。注明账单、履约或现金口径。请勿上传真实业务表格，工作簿第七张表含可还原的完整参数。

从 `main` 建立分支，使用 Node.js 24，运行 `npm ci` 和 `npm run dev`。提交前执行测试与离线构建，模型改动请补充可手算的回归用例并跑完全部校验。涉及边界值时，检查两侧相邻值和界面回填后的正向结果。欢迎中英文讨论。

Contributions are distributed under the [MIT license](LICENSE).

## Good first contributions / 适合首次参与的任务

- Try the [two payout links](docs/PAYBACK.md) in both languages. If the results differ, give the month, browser width and the first inconsistent value.
- Compare a change to [upgrade.json](docs/examples/upgrade.json) by hand with the [investment model](scripts/invest/model.mjs). Include a failing check and your expected arithmetic.
- Run `npm run verify:guides` after updating links, aliases or examples. Keep release assets and the standalone package version in sync.

业务案例统一到 [Discussions](https://github.com/Dot1226/iap-break-even/discussions/2)。计算偏差请附可复算的虚构输入及预期结果。请遵守[社区行为准则](CODE_OF_CONDUCT.md)。
