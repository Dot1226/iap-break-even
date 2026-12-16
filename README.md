<div align="center">

# IAP Break-Even · 应用回本测算台

**买一个用户，最多能花多少钱？订阅收入到账后，还要为他承担多少成本？**

A local-first simulator for subscription apps, in-app purchases and AI token packs.

[![Verify](https://github.com/sunchupeng/iap-break-even/actions/workflows/ci.yml/badge.svg)](https://github.com/sunchupeng/iap-break-even/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/sunchupeng/iap-break-even?color=1967d2)](https://github.com/sunchupeng/iap-break-even/releases/latest) [![License](https://img.shields.io/badge/license-MIT-087c57)](LICENSE)

**[在线试算](https://sunchupeng.github.io/iap-break-even/)** · [离线下载](https://github.com/sunchupeng/iap-break-even/releases/latest/download/IAP.html) · [示例参数](docs/examples/ai-subscription.json) · [计算口径](docs/MODEL.md) · [English](README.en.md) · [MIT](LICENSE)

</div>

![AI 订阅与充值包示例。单客 ROI 达到 102%，期末累计仍亏损 151 万美元。](docs/assets/dashboard.png)

## 单客回本了，项目为什么还在亏？

假设你在做一款 AI 订阅应用。用户按月或按年付费，用完额度后还能买 Token 包。今天收到的年费，可能要支撑接下来一整年的推理成本。

下面这三次测算只改了一个数，**每次安装的成本（CPI）**。预测期为 12 个月，金额为美元。

| CPI | 第 180 天单客净贡献 ROI | 开始持续单月盈利 | 期末累计账单净利 | 扣除剩余履约成本后 |
| ---: | ---: | :---: | ---: | ---: |
| $2.45 | 102.0% | 期内未达到 | −$1,507,176 | −$2,168,738 |
| $2.00 | 125.0% | 第 9 个月 | −$872,342 | −$1,682,755 |
| $1.50 | 166.7% | 第 6 个月 | +$279,765 | **−$800,785** |

最后一行里，已售订单未来还要花约 **108 万美元** 才能履约。只看账单，可能会在这个时候决定加大投放。

以上使用虚构参数。每一行都可以在网页里重现，也有对应的[回归测试](src/engine/__tests__/readme.test.ts)。

## 试一遍

直接打开[在线版](https://sunchupeng.github.io/iap-break-even/)即可调整参数。示例文件与离线版通用。在线版使用浏览器本地存储，敏感业务数据建议使用离线版。

1. 在 [Releases](https://github.com/sunchupeng/iap-break-even/releases/latest) 下载 `IAP.html` 和 `ai-subscription.json`。用桌面浏览器打开 HTML，点「导入」选择 JSON。无需注册、服务器或 API Key。
2. 进入「目标倒推」，点击「将 CPI 设为红线值试算」。在这组参数下，CPI 从 $2.45 降到 $2.00，达到 125% 的目标。
3. 在「获客」里把基准 CPI 改为 $1.50。展开「查看回本依据与目标进度」，对比累计净利和履约后累计净利。
4. 换成你的产品参数。先检查订阅价格、续订、退款和渠道费率，再调整 Token 核销率。进入「敏感性分析」观察多项假设一起变化时的结果。

> 金额参数以美元录入，可切换人民币展示。当前方案会尝试保存在浏览器本地。切换模板、清除浏览器数据或换设备前，先点「保存方案」。Excel 第七张表含可还原的完整参数，请勿将真实业务工作簿上传到公开 Issue。

## 你还可以算什么？

| 业务问题 | 在哪里看 |
| --- | --- |
| 周、月、季、年订阅和终身买断如何组合？试用和退款会带来多大差异？ | 漏斗、SKU、成本 |
| 免费赠送、订阅内用量和充值包各消耗多少 API 成本？ | Token、单客与 Token |
| 给定 ROI 和回本周期，CPI、付费率、首续率的可行范围是什么？ | 目标倒推 |
| 加大投放后，获客溢价、转化稀释和渠道费率变化会怎样影响利润？ | 敏感性分析 |
| 最多需要垫多少钱？哪一批用户还没回本？ | 经营总览、财务明细、队列 ROI |

四个内置模板覆盖通用订阅、AI 订阅与充值、试用转年付、Web2App。支持 12 / 18 / 24 个月预测，以及 JSON 方案和七表 Excel 导出。

## 本地开发

使用 Node.js 24 和 npm。在仓库根目录运行以下命令。

```bash
npm ci
npm run dev
```

打开 [127.0.0.1:5173](http://127.0.0.1:5173)。首次安装需要访问 npm registry 和 [SheetJS 官方 CDN](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 回归、跨模板情景和首页样例测试 |
| `npm run audit` | 65 项模型一致性检查，包含固定种子的模拟，通常需要数分钟 |
| `npm run offline` | 类型检查、生产构建并生成可独立打开的 `dist/IAP.html` |
| `npm audit` | 检查依赖的已知安全公告 |

## 模型边界与贡献

默认数字是演示假设。请用实际的投放、退款、商店结算及 API 账单校准。模型没有实时同步渠道条款，也无法替代会计核算或预测真实市场需求。

发现一个能手算出不同结果的例子？请保留模板名、改动字段、预期公式和实际结果。我们尤其欢迎临界值、跨年结算和充值核销的反例。

[贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [首版说明](docs/RELEASE.md) · [MIT 许可证](LICENSE)
