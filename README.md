<div align="center">

# IAP Break-Even · 应用回本测算台

**一个安装值多少钱？一份年费能覆盖多少 Token？投出去的钱，几个月能收回来？**

A local-first simulator for subscription apps, in-app purchases and AI token packs.

[![Verify](https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml/badge.svg)](https://github.com/Dot1226/iap-break-even/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/Dot1226/iap-break-even?color=1967d2)](https://github.com/Dot1226/iap-break-even/releases/latest) [![License](https://img.shields.io/badge/license-MIT-087c57)](LICENSE)

**[打开测算台](https://dot1226.github.io/iap-break-even/)** · **[9 个经营案例](docs/SCENARIOS.md)** · [下载离线版](https://github.com/Dot1226/iap-break-even/releases/latest/download/IAP.html) · [计算口径](docs/MODEL.md) · [English](README.en.md)

</div>

**一款 AI 应用第 6 个月开始持续盈利，第 11 个月补回了早期亏损。第 12 个月，团队能放心加预算吗？**

打开 [每次安装 $1.50 的方案](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.5)。账单累计净利约 **28 万美元**，但已卖出的订阅还要花约 **108 万美元** 才能服务完。即使今天停止获客，给老用户履约还差约 **80 万美元**。

IAP Break-Even 帮独立开发者、产品经理和增长团队把一次安装追踪到最后一次续订和回款。用同一组参数，算出广告出价上限、订阅和充值包的利润、现金最紧的月份，以及整个项目何时回本。**无需账号或 API Key，下载一个 HTML 就能离线运行。**

[![AI 订阅与充值包案例。单客 ROI 为 166.7%，扣除剩余履约成本后仍亏损约 80 万美元。点击进入同一方案。](docs/assets/dashboard.png)](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.5)

## 从你正在做的决定开始

每行都能直接试算。以下是虚构产品的模拟结果，金额为美元。每组对照只改一项输入，其他假设保持不变。

| 你要做的决定 | 改一个参数 | 案例里发生了什么 |
| --- | --- | --- |
| [增长团队该出多少钱买一个安装？](https://dot1226.github.io/iap-break-even/?case=cpi&v=2) | CPI 从 $2.45 降到 $2.00 | 180 天单客 ROI 达到 125%，12 个月内项目仍未回本 |
| [AI 助手能否放宽月额度？](https://dot1226.github.io/iap-break-even/?case=usage&v=2.4) | 实际月均用量从 160 万升到 240 万 Token | 每位订阅用户月成本多 $1.75，180 天单客 ROI 从 102.05% 降到 83.74% |
| [充值包定价经得起重度使用吗？](https://dot1226.github.io/iap-break-even/?case=packs&v=100) | 核销率从 80% 升到 100% | 平均每包贡献从 $3.38 降到 $1.93，整个获客队列的 ROI 跌破 100% |
| [年付产品值得优化试用体验吗？](https://dot1226.github.io/iap-break-even/?case=trial&v=44) | 7 天试用转付费从 34% 升到 44% | 从两年内未回本变为第 22 个月回本 |
| [新增付费没变，为什么利润跌了？](https://dot1226.github.io/iap-break-even/?case=refund&v=10) | 基础首扣退款率从 4.5% 升到 10% | 两年新增订阅仍约 19.9 万，退款多了约 $464,523 |
| [渠道回款慢，需要多备多少钱？](https://dot1226.github.io/iap-break-even/?case=cash&v=60) | 回款从 7 天延至 60 天 | 账单利润不变，资金峰值多了约 $623,636 |
| [健身应用该不该优先改首周体验？](https://dot1226.github.io/iap-break-even/?case=renewal&v=72) | 周包首续率从 62% 升到 72% | 现金持续回正从第 22 个月提前到第 17 个月 |
| [还能加多少投放预算？](https://dot1226.github.io/iap-break-even/?case=scale&v=12000) | 峰值日预算从 $9,000 增至 $12,000 | 两档都在第 14 个月回本，后者需要多准备约 $64,829 |
| [Web2App 每笔 30 美分值得谈吗？](https://dot1226.github.io/iap-break-even/?case=web&v=0.3) | 固定费从 $0.30 降到零 | 两年节省约 $173,465，仍不足以扭亏 |

**[查看全部 29 组结果、假设与计算过程 →](docs/SCENARIOS.md)**

## 单客回本与项目回本隔了多远？

这款 AI 应用用 12 个月投放 $2,600,625。周订阅、月订阅、年订阅分别占 40%、40%、20%，用户还可以买 Token 充值包。点击第一列，查看四种出价下的同一个产品。

| 基准 CPI | 第 180 天单客 ROI | 持续单月盈利起点 | 期末累计账单净利 | 扣完剩余履约成本 | 项目累计回本 |
| ---: | ---: | :---: | ---: | ---: | :---: |
| [$2.45](https://dot1226.github.io/iap-break-even/?case=cpi&v=2.45) | 102.05% | — | −$1,507,176 | −$2,168,738 | — |
| [$2.00](https://dot1226.github.io/iap-break-even/?case=cpi&v=2) | 125.01% | 第 9 月 | −$872,342 | −$1,682,755 | — |
| [$1.50](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.5) | 166.68% | 第 6 月 | +$279,765 | −$800,785 | — |
| [$1.10](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.1) | 227.29% | 第 4 月 | +$1,955,557 | **+$482,079** | **第 12 月** |

这里的单客 ROI = 每次买量安装带来的净贡献 ÷ CPI。100% 表示收回获客成本。破折号表示预测期内未达标。各列独立四舍五入。

- **投放能出到多少？** 第 180 天每次安装的净贡献约 $2.50。目标定为 125%，倒推 CPI 上限约为 $2.50 ÷ 1.25 = $2.00。这个上限回答的是广告出价问题。
- **团队能养活自己吗？** 继续扣除固定人力和基础设施，再看从哪一月起能持续盈利，以及前几个月的亏损还剩多少。
- **旧订单还欠多少服务？** 以 $1.50 那一行为例，年费收在前面，推理成本逐月发生。给已售订单预留未来成本，才能看出真正的缺口。
- **现金能撑到那一天吗？** 在「财务明细」核对应收和应付，再看完整履约资金峰值。$1.10 是已验证的一档，精确边界可以继续缩小区间试算。

## 把业务问题拆成可核对的数字

### 试用漏斗里，每万次安装，多了几位付费用户？

[年付案例](https://dot1226.github.io/iap-break-even/?case=trial&v=44)中，10,000 次安装 × 80% 付费墙曝光率 × 28% 试用开启率 = 2,240 人试用。另有 64 人直接购买。试用转化提高 10 个百分点，每万次安装预计多 **224 位**订阅用户。把试用等待期、各档续费价格、退款和放量后的转化下降都算进去，才能得到每月实际可用的现金。

### AI 定价要把免费额度、订阅用量和充值包分开算

[用量案例](https://dot1226.github.io/iap-break-even/?case=usage&v=2.4)按输入、输出分别计价，并考虑输入缓存折扣。混合成本约为每百万 Token $2.19。一个用户每月用 240 万，订阅内推理成本就约为 $5.26。免费体验和试用还会消耗另一笔预算。

[充值案例](https://dot1226.github.io/iap-break-even/?case=packs&v=100)同时模拟订阅用户增购和非订阅用户按量购买。核算每包贡献时，从每包净收入中扣掉对应的实际核销成本。再到「单客与 Token」检查各档套餐，看看低价包是否靠用户没用完额度才盈利。

### 用同一份方案评审预算

1. **产品** 从通用订阅、AI 订阅与充值、试用转年付、Web2App 四个模板里选一个。配置周、月、季、年订阅或终身买断，区分首期优惠与后续价格。
2. **增长** 设 12、18 或 24 个月预测，在「目标倒推」找出 CPI、付费率或首续率需要达到的水平。去「队列 ROI」对比不同月份获客的回收进度。
3. **运营与财务** 用「敏感性分析」检查多个条件同时恶化时的结果，核对账单、履约和现金流。用七表 Excel 复核，保留 JSON 供下次复盘。

## 试用与数据保存

- **在线** 打开任一案例，点击顶部数值就能切换档位。「返回我的方案」回到原工作区。示例模式不会覆盖本地方案，切换前请用「保存方案」保留手动修改。
- **离线** 从 [Releases](https://github.com/Dot1226/iap-break-even/releases/latest) 下载 `IAP.html`，用桌面浏览器打开，点「看案例」。也可以导入 [AI 示例 JSON](docs/examples/ai-subscription.json)，在「目标倒推」点击「将 CPI 设为红线值试算」。
- **保存** 输入金额用美元，可切换人民币展示。常规方案保存在当前浏览器中。换设备、网址或模板前先导出 JSON。Excel 第七张表包含完整输入，公开反馈请用虚构数据。

## 本地开发

使用 Node.js 24 和 npm。在仓库根目录运行以下命令。

```bash
npm ci
npm run dev
```

打开 [127.0.0.1:5173](http://127.0.0.1:5173)。首次安装需要访问 npm registry 和 [SheetJS 官方 CDN](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 回归、跨模板情景及 29 组互动案例测试 |
| `npm run audit` | 65 项模型一致性检查，包含固定种子的模拟，通常需要数分钟 |
| `npm run offline` | 类型检查、生产构建并生成可独立打开的 `dist/IAP.html` |
| `npm audit` | 检查依赖的已知安全公告 |

## 模型边界与贡献

默认数字是演示假设。请用实际的投放、退款、商店结算及 API 账单校准。模型没有实时同步渠道条款，也无法替代会计核算或预测真实市场需求。

发现一个能手算出不同结果的例子？请保留模板名、改动字段、预期公式和实际结果。我们尤其欢迎临界值、跨年结算和充值核销的反例。

[贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [版本说明](docs/RELEASE.md) · [MIT 许可证](LICENSE)
