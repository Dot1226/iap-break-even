# Downloads / 下载指南

[Version 2.2.0](https://github.com/Dot1226/iap-break-even/releases/tag/v2.2.0) · [All releases](https://github.com/Dot1226/iap-break-even/releases)

| Goal / 用途 | Download / 文件 | How to use / 操作 |
|---|---|---|
| Full dashboard / 完整模型 | [IAP.html](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html) | Open locally in a desktop browser. 用桌面浏览器打开，在线与离线存储分开。 |
| Acquisition / 获客上限 | [CPI.html](https://github.com/Dot1226/iap-break-even/releases/latest/download/CPI.html) | Select a cash deadline and test the [sample CSV](https://github.com/Dot1226/iap-break-even/releases/latest/download/revenuecat-sample.csv). 选择回本期限，本地导入虚构样例。 |
| Monthly cash / 回本表 | [Payback.xlsx](https://github.com/Dot1226/iap-break-even/releases/latest/download/Payback.xlsx) | Change one input in the spreadsheet. 调整一项输入。 |
| AI subscription / AI 订阅 | [ai-subscription.json](examples/ai-subscription.json) | Import into the dashboard. 在完整模型导入。 |
| Local tools / 本地工具 | [Node package](PACKAGE.md) · [MCP bundle](https://github.com/Dot1226/iap-break-even/releases/latest/download/iap-break-even.mcpb) | Use Node.js 22+ or an MCPB-compatible client. 使用对应客户端。 |
| Research / 数据研究 | [100 scenarios](https://github.com/Dot1226/iap-break-even/releases/latest/download/scenarios.csv) · [10,000 scenarios](RESEARCH.md) | Synthetic inputs only. 虚构参数组合，不代表真实 App。 |

Verify downloads against [SHA256SUMS](https://github.com/Dot1226/iap-break-even/releases/latest/download/SHA256SUMS) from the same release. On macOS use `shasum -a 256 IAP.html`. 仅与同一版本的校验值比较。分享前移除交易明细，方案和导出工作簿可能包含全部输入。
