# Rewarded ads vs. in-app purchases

[Open calculator](https://dot1226.github.io/iap-break-even/rewarded-ads/) · [中文试算](https://dot1226.github.io/iap-break-even/rewarded-ads/zh/) · [Source](../scripts/rewarded/model.mjs) · [Broader pricing model](PRICING.md)

**How often must players come back for rewarded ads to match a $2 pack?** In this fictional daily puzzle, the two offers tie at 60 solved days per original install in year one. [A reader asked](https://github.com/Dot1226/iap-break-even/discussions/2#discussioncomment-20694982) how to use the first 14 days to test that target. You can [calculate the two weekly inputs in SQLite](#measure-the-first-two-weeks-in-sqlite) and check the result against your own cohort without uploading any player data.

[![Revenue per 1,000 installs under three different activity half-lives](assets/rewarded-ads.png)](https://dot1226.github.io/iap-break-even/rewarded-ads/)

## Find the threshold before forecasting

- Pack net per install = $2 × 3% purchase rate × (1 − 0% store fee) = **$0.06**.
- Ad net per completed day = 0.2 paid impressions × $5 net eCPM ÷ 1,000 = **$0.001**.
- Required completed days per install = $0.06 ÷ $0.001 = **60**. At a 15% store fee the threshold falls to 51.

Assume at most one eligible action per day and no overlap between the offers. Include people who never solve. The paid impression rate must account for opt-in, fill and delivery. Use revenue divided by paid impressions for the eCPM denominator. Compare net proceeds before operating costs. To model funding or cash recovery, use the [full model](https://dot1226.github.io/iap-break-even/?lang=en).

## Turn 14 days into a decision

Use a cohort where every install has had 14 full days to participate. Count distinct install-day pairs with a solve. Divide weeks 1 and 2 separately by the number of original installs. Segment by acquisition source and country when the sample permits.

Suppose the first two weeks average 4 and 2 days respectively. The remaining 351 days must contribute another 54 days per install, or **15.38% of the original cohort solving each day on average**. Holding week 2 flat yields 106.29 days. This assumes no further decline.

Let H be the weeks required for weekly activity to halve after week 2. Week 3 contributes 2 × 2^(-1/H), week 4 contributes 2 × 2^(-2/H), and so on. Add weeks 3 through 52, then one seventh of week 53 for day 365. Each H is an assumption. The first two weeks cannot tell you which one is right.

| Activity half-life | Days by day 28 | Days by day 56 | Days by day 365 | Year-one ad proceeds per 1,000 installs |
|---|---:|---:|---:|---:|
| 4 weeks | 9.10 | 12.83 | 16.57 | $16.57 |
| 12 weeks | 9.67 | 15.85 | 37.78 | $37.78 |
| 26 weeks | 9.84 | 16.94 | 60.58 | $60.58 |

**The two slower paths differ by just 0.17 solved days per install at day 28.** By year end, the gap reaches $22.80 per 1,000 installs. Only the 26-week path clears the pack, by $0.58. Keep the pack as a baseline and test the ad in a randomized group. At days 28 and 56, check cumulative solved days per original install and paid impressions per solve. Replace the assumed tail with mature cohort data when available.

## Measure the first two weeks in SQLite

Suppose 300 out of 1,000 installs solve on four days each in week two. Enter **1.2 days** in the calculator (300 × 4 ÷ 1,000). Entering four would exclude the 700 silent installs and more than triple the estimate.

Use one cohort with one row per install in `cohort(install_id, installed_at)` and one row per completion in `solves(install_id, solved_at)`. Use integer Unix seconds in UTC. Bind `:cutoff` to the end of the fully ingested period, exclusive. The query counts consecutive 24-hour windows since install. If puzzles reset at midnight, group by puzzle date and use complete puzzle days instead.

```sql
WITH eligible AS (
  SELECT install_id, installed_at
  FROM cohort
  WHERE installed_at + 14 * 86400 <= :cutoff
), days AS (
  SELECT DISTINCT i.install_id,
         CAST((s.solved_at - i.installed_at) / 86400 AS INTEGER) AS d
  FROM eligible AS i
  JOIN solves AS s ON s.install_id = i.install_id
  WHERE s.solved_at >= i.installed_at
    AND s.solved_at < i.installed_at + 14 * 86400
)
SELECT n AS installs,
       1.0 * (SELECT COUNT(*) FROM days WHERE d < 7) / NULLIF(n, 0) AS week1,
       1.0 * (SELECT COUNT(*) FROM days WHERE d >= 7) / NULLIF(n, 0) AS week2
FROM (SELECT COUNT(*) AS n FROM eligible);
```

Copy `week1` and `week2` into the [calculator](https://dot1226.github.io/iap-break-even/rewarded-ads/). If `installs` is zero, both averages are NULL. Wait until at least one install has a complete observation window.

<details>
<summary>Run a five-install example in the SQLite CLI</summary>

Open a fresh in-memory database with `sqlite3 :memory:`. Paste this setup, then run the query above. Expect `5|1.0|0.4`. Install 1 solves twice on its first day, install 5 never solves and install 6 is one second short of eligibility. The solve exactly at the cutoff falls outside the window.

```sql
.parameter init
.parameter set :cutoff 1209600
CREATE TEMP TABLE cohort(install_id INTEGER PRIMARY KEY, installed_at INTEGER);
CREATE TEMP TABLE solves(install_id INTEGER, solved_at INTEGER);
INSERT INTO cohort VALUES (1,0),(2,0),(3,0),(4,0),(5,0),(6,1);
INSERT INTO solves VALUES
  (1,0),(1,1),(1,86400),(2,172800),(3,259200),(4,604799),
  (1,604800),(3,1209599),(4,1209600),(6,900000);
```

</details>

## Reproduce in Node.js

Run this from a local checkout or copy the [single dependency-free module](../scripts/rewarded/model.mjs). Download the CSV in the calculator to keep a dated record of your inputs.

```js
import { evaluateCohort } from './scripts/rewarded/model.mjs'
const result = evaluateCohort({
  price: 2, buyers: 3, fee: 0, ecpm: 5, yieldPct: 20,
  days1: 4, days2: 2, halfLife: 12
})
console.log(result.target, result.selected.days.toFixed(2)) // 60 37.78
```

## 中文说明

每次安装带来的付费包净收入为 0.06 美元。平均每完成 5 次才产生 1 次有效广告展示，每千次展示净收入为 5 美元。两者持平需要每次安装贡献 60 个完成日。

前两周分别完成 4 天和 2 天，余下 351 天还差 54 天。即使算上从未回来的用户，平均每天仍需有原始安装用户的 15.38% 完成任务。第 2 周的水平不能直接外推全年。用第 28 天、第 56 天的累计结果检查不同假设，再用成熟用户群的实际记录修正长期估计。

[用 SQLite 提取前两周数据](#measure-the-first-two-weeks-in-sqlite)时，以观察满 14 天的全部安装为分母。同一安装在同一观察日内完成多次只算一天。假设 1,000 次安装中有 300 人在第二周各完成 4 天，试算页应填 **1.2 天**。第 28 天，两条较慢衰减路径的人均完成天数仅相差 0.17 天，但首年每千次安装的广告净收入会相差 22.80 美元。

[讨论其他经营问题](https://github.com/Dot1226/iap-break-even/discussions/2) · [完整商业模型](https://dot1226.github.io/iap-break-even/?lang=zh)
