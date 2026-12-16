<div align="center">

<img src="docs/assets/cover.svg" width="100%" alt="IAP Break-Even · 应用回本测算台">

**一款应用，多久能回本？**<br>
An open-source simulator for subscription apps and AI products.

[![Verify](https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml/badge.svg)](https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/Dot1226/iap-break-even?color=1967d2)](https://github.com/Dot1226/iap-break-even/releases/latest) [![License](https://img.shields.io/badge/license-MIT-087c57)](LICENSE)

**[在线试算 · Demo](https://dot1226.github.io/iap-break-even/)** · [离线下载 · HTML](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html)　｜　[简体中文](#user-content-zh)&nbsp;·&nbsp;[English](#user-content-en)

</div>

---

<details name="language">
<summary><strong>When does your app break even?</strong></summary>

<div id="en" align="center"><strong>English</strong> · <a href="#user-content-zh">简体中文</a></div>

A customer pays for a year today. Your inference bills arrive every month, and the store pays out on its own schedule. **How much of that sale can you spend on the next customer?**

IAP Break-Even follows subscriptions from the first paid install through trials, renewals, refunds and settlement. Compare projected profit with the cash you need to keep serving existing customers.

### Explore a question

| Question | What to change |
| :--- | :--- |
| [What can I bid?](https://dot1226.github.io/iap-break-even/?case=cpi) | Conversion and renewals |
| [Raise AI limits?](https://dot1226.github.io/iap-break-even/?case=usage) | Usage and redemption |
| [Cash needed?](https://dot1226.github.io/iap-break-even/?case=cash) | Spend and payout delays |

All examples are fictional. [Browse the assumptions and calculations →](docs/SCENARIOS.en.md)

### Try it with your own numbers

1. **Pick a model.** Open the [calculator](https://dot1226.github.io/iap-break-even/) or download the [offline HTML](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html). The calculator interface is in Simplified Chinese.
2. **Change one input.** Use 测算参数 (Inputs) to enter prices, acquisition costs or renewal rates. Compare monthly profit with cumulative cash in 经营总览 (Overview).
3. **Work backward.** Set a return target in 目标倒推 (Goal seek) and test the suggested bid. Save your inputs as JSON or export the results to Excel.

<details>
<summary>Preview the calculator</summary>

![Calculator with synthetic inputs, payback milestones and monthly cash trends](docs/assets/dashboard.png)

</details>

No account or API key is required. Calculations run in the browser. Export your inputs before clearing browser storage. The Excel workbook includes a full copy of your inputs.

[Interface guide](README.en.md) · [Example JSON](docs/examples/ai-subscription.json) · [Model tests](src/engine/__tests__/cases.test.ts)

</details>

<details name="language" open>
<summary><strong>收到年费，就能加预算吗？</strong></summary>

<div id="zh" align="center"><strong>简体中文</strong> · <a href="#user-content-en">English</a></div>

用户今天买了一年的会员，渠道可能下个月才打款，服务成本还会逐月发生。**一笔订单卖出去、开始赚钱、收回现金，可能是三个不同的时间点。**

IAP Break-Even 是一款开源的应用回本测算工具。把订阅、内购、广告投放和 AI 用量放进同一份方案，就能对照每月利润、现金缺口和预计回本时间。

### 你想先算哪一笔？

| 经营问题 | 可以调整的参数 |
| :--- | :--- |
| [一次安装值多少？](https://dot1226.github.io/iap-break-even/?case=cpi) | 转化率、续订率 |
| [能多送额度吗？](https://dot1226.github.io/iap-break-even/?case=usage) | 用量、核销率 |
| [要垫多少钱？](https://dot1226.github.io/iap-break-even/?case=cash) | 预算、回款周期 |

案例均为虚构演示。[查看完整假设与计算过程 →](docs/SCENARIOS.md)

### 用自己的数据试一遍

1. **选模板**　[打开测算台](https://dot1226.github.io/iap-break-even/)，选择通用订阅、AI 订阅与充值、试用转年付或 Web2App。
2. **看差异**　在「测算参数」中替换价格、获客成本和续订率。切换「经营总览」的月度与累计视图，对照利润和现金。
3. **倒推目标**　在「目标倒推」里设定回报要求，把建议的获客成本填回方案，再检查回本时间和资金峰值。

<details>
<summary>展开查看测算台截图</summary>

![虚构方案的参数、回本进度与经营趋势](docs/assets/dashboard.png)

</details>

无需注册或 API Key，计算在浏览器本地完成。可[下载单文件离线版](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html)，用 JSON 保存和恢复方案，导出 Excel 供复核。工作簿含完整输入，公开分享前请替换敏感数据。

[计算口径](docs/MODEL.md) · [示例参数](docs/examples/ai-subscription.json) · [回归测试](src/engine/__tests__/cases.test.ts)

</details>

---

<details>
<summary><strong>本地开发 · Development</strong></summary>

Node.js 24 + npm · [SheetJS CDN](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)

```sh
npm ci
npm run dev
```

[http://127.0.0.1:5173](http://127.0.0.1:5173)

| 命令 · Command | 用途 · Purpose |
| :--- | :--- |
| `npm test` | 模型与案例测试 · Regression tests |
| `npm run audit` | 模型一致性检查 · Model consistency checks |
| `npm run offline` | 生成离线文件 · Build `dist/IAP.html` |

</details>

<div align="center">

[贡献指南 · Contribute](CONTRIBUTING.md) · [安全反馈 · Security](SECURITY.md) · [版本记录 · Releases](https://github.com/Dot1226/iap-break-even/releases) · [MIT](LICENSE)

</div>
