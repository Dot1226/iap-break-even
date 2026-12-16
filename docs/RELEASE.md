# IAP Break-Even 1.1.0 · 9 个经营案例，29 组可复算结果

**[在线试算](https://dot1226.github.io/iap-break-even/)** · [中文案例手册](https://github.com/Dot1226/iap-break-even/blob/v1.1.0/docs/SCENARIOS.md) · [English casebook](https://github.com/Dot1226/iap-break-even/blob/v1.1.0/docs/SCENARIOS.en.md) · [Offline HTML](https://github.com/Dot1226/iap-break-even/releases/download/v1.1.0/IAP.html)

## 先试这三笔账

- [AI 订阅的 108 万美元履约成本](https://dot1226.github.io/iap-break-even/?case=cpi&v=1.5) · 第 180 天单客 ROI 达到 166.7%，一年累计账单净利约 28 万美元。把已售订单的未来推理成本等算进去，仍差约 80 万美元。
- [7 天试用转化](https://dot1226.github.io/iap-break-even/?case=trial&v=44) · 把试用转付费从 34% 调到 44%，基准漏斗每万次安装多 224 人付费。观察项目回本如何从两年内未达标变成第 22 个月。
- [回款与垫资](https://dot1226.github.io/iap-break-even/?case=cash&v=60) · 从 7 天切换到 60 天，利润不变，完整履约资金峰值多出约 62 万美元。

其余案例覆盖人均 Token 用量、充值包核销、首扣退款、周包首续、买量放大和 Web2App 固定手续费。案例参数均为虚构，计算公式沿用上一版。

打开网页或下载 `IAP.html` 后点「看案例」。每个档位有独立链接，切换会重置手动修改。请先「保存方案」导出 JSON。「返回我的方案」可回到原工作区。新域名与旧域名的本地存储独立，可通过已导出的 JSON 迁移。

## Nine decisions, 29 reproducible results

Explore [AI usage](https://dot1226.github.io/iap-break-even/?case=usage&v=2.4), [token pack redemption](https://dot1226.github.io/iap-break-even/?case=packs&v=100), [refunds](https://dot1226.github.io/iap-break-even/?case=refund&v=10), [renewals](https://dot1226.github.io/iap-break-even/?case=renewal&v=72), [ad budgets](https://dot1226.github.io/iap-break-even/?case=scale&v=12000) and [web payment fees](https://dot1226.github.io/iap-break-even/?case=web&v=0.3), plus the three examples above. Each link opens the calculator at the selected input. The underlying model is unchanged. All inputs are illustrative.

The interface is in Simplified Chinese. Open `IAP.html` offline and select **看案例** (Examples). Switching values resets edits in example mode. Use **保存方案** (Save JSON) to keep changes and **导入** (Import) to restore exported scenarios on the new domain. The optional `ai-subscription.json` provides the baseline AI scenario. `SHA256SUMS` covers both files.
