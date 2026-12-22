# Will an extra $0.25 per subscriber change the bid?

[Try the CPI calculator](https://dot1226.github.io/iap-break-even/cpi/) · [中文试算](https://dot1226.github.io/iap-break-even/cpi/zh/) · [Action inputs](../action.yml)

This fictional campaign buys 500 installs per month at $1. Six percent subscribe at $9.99, 10% churn monthly, store fees are 15% and payouts arrive one month later. Budget $2,000 upfront and $200 per month in overhead. Change only **Service / payer** under **Costs and payout timing**.

| Monthly service per active subscriber | Highest whole-cent CPI for recovery by month 12 | Month 12 cash at $1 CPI | Recovery | Check |
|---:|---:|---:|---:|---|
| $1.00 | $1.03 | +$227.09 | M12 | Pass |
| $1.25 | $0.96 | −$188.55 | M13 | Miss |

The extra cost applies to about 1,662.56 subscriber-months during year one. For free usage or prepaid tokens use the [full model](AI-CREDITS.md). An acquisition ceiling assumes volume and conversion stay fixed.

## Add a pull request check

Save this as `.github/workflows/bid.yml` in a starter project. Commit only synthetic inputs. Change `service` to 1.25 on a feature branch to see the failed deadline. Lower `cpi` to 0.96 to meet the same target with the new costs. The example uses Linux, Bash and Node 24.

```yaml
name: Check subscription cash
on: [pull_request, workflow_dispatch]
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v6
        with:
          node-version: 24
      - uses: Dot1226/iap-break-even@v2.2.0
        id: bid
        with:
          deadline: '12'
          scenario: >
            {"installs":500,"cpi":1,"conversionPct":6,"price":9.99,"churnPct":10,
             "feePct":15,"service":1,"overhead":200,"upfront":2000,"lagMonths":1}
      - if: always()
        env:
          MONTH: ${{ steps.bid.outputs.cash-month }}
          CENTS: ${{ steps.bid.outputs.max-cpi-cents }}
        run: echo "Cash month $MONTH / maximum CPI in cents $CENTS"
```

Exit code 1 means the plan missed the target. Code 2 indicates invalid inputs. A missing milestone or ceiling returns `none`. Cash must remain nonnegative through month 24. For local calls see the [JavaScript example](ACQUISITION.md#javascript).

## 在合并前检查回本期限

将以上工作流保存到自己的仓库。虚构案例每次安装 1 美元，每位订户的服务成本从每月 1 美元变成 1.25 美元，12 个月内回本的最高出价从 1.03 美元降至 0.96 美元。维持原出价会晚一个月回本。把出价改为 0.96 美元再跑一次，观察检查恢复通过。不要把真实经营数据放进公开 PR、工作流或日志。
