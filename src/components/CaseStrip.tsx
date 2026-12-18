/** @jsxImportSource ../locale */
import { cases, loadCase } from '../cases';
import { ModelInputs, ModelOutput } from '../engine';
import { formatMoney, formatNumber } from '../utils/format';

type Example = NonNullable<ReturnType<typeof loadCase>>;
export function CaseStrip({ example, inputs, output }: {
  example: Example; inputs: ModelInputs; output: ModelOutput;
}) {
  const lang = document.documentElement.lang==='en'?'en':'zh';
  const {item, value} = example;
  const { totals: t, unitEconomics: {tokenSummary: token} } = output;
  const money = (n:number, decimals=0) => formatMoney(n, inputs.displayCurrency, inputs.fxRate, {decimals});
  const results: Record<string,string> = {
    cpi: `剩余履约成本 ${money(t.unfulfilledFutureCogs)} · 履约后累计净利 ${money(t.postFulfillmentCumulativeProfit)}`,
    usage: `每位订阅用户每月 ${money(token.subMonthlyTokenCost,2)} · 全部 API 成本 ${money(t.totalTokenApiCogs)}`,
    packs: `加权单包贡献 ${money(token.weightedPackContribution,2)} · 充值包净收入 ${money(t.totalTokenPackNetRevenue)}`,
    trial: `累计新增订阅 ${formatNumber(t.totalNewSubscribers)} · 履约后累计净利 ${money(t.postFulfillmentCumulativeProfit)}`,
    refund: `退款总额 ${money(t.totalRefunds)} · 履约后累计净利 ${money(t.postFulfillmentCumulativeProfit)}`,
    cash: `完整履约资金峰值 ${money(t.fullObligationPeakCashBurn)} · 期末累计净利 ${money(t.endingCumulativeProfit)}`,
    renewal: `履约后累计净利 ${money(t.postFulfillmentCumulativeProfit)} · 新增订阅 ${formatNumber(t.totalNewSubscribers)}`,
    scale: `广告投入 ${money(t.totalAdSpend)} · 新增订阅 ${formatNumber(t.totalNewSubscribers)} · 完整履约资金峰值 ${money(t.fullObligationPeakCashBurn)}`,
    web: `期末累计净利 ${money(t.endingCumulativeProfit)} · 履约后累计净利 ${money(t.postFulfillmentCumulativeProfit)}`,
  };
  const label = (n:number) => item.unit === 'usd' ? formatMoney(n,'USD',1,{decimals: n>=1000 ? 0 : 2})
    : n + ({days:' 天', percent:'%', millions:' M'})[item.unit];
  const edited = inputs !== example.inputs;
  return <section className="case-strip" aria-label="经营案例">
    <div>
      <select aria-label="切换经营案例" value={item.id} onChange={e => location.assign('?lang='+lang+'&case='+e.target.value)}>
        {cases.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <strong>{item.question}</strong>
      <a href={location.pathname+'?lang='+lang}>返回我的方案</a>
    </div>
    <div>
      <span>{item.variable}</span>
      {item.choices.map(v => <a key={v} aria-current={!edited && v===value ? 'true' : undefined}
        href={`?lang=${lang}&case=${item.id}&v=${v}`}>{label(v)}</a>)}
      <b aria-live="polite">{results[item.id]}</b>
    </div>
    <small>{edited ? '已修改 · ' : ''}虚构参数，仅供试算。示例模式不自动保存。切换档位会重置参数，保留修改请先保存方案。</small>
  </section>;
}
