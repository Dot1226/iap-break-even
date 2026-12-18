/** @jsxImportSource ../../locale */
import { ui } from "../../locale/text";
import React, { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LineChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Check } from 'lucide-react';
import { ModelInputs, ModelOutput } from '../../engine';
import { convertCurrency, formatMoney, formatNumber, formatPercent } from '../../utils/format';
import { SectionCard } from '../ControlField';

interface OverviewTabProps {
  inputs: ModelInputs;
  output: ModelOutput;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({ inputs, output }) => {
  const [cumulative, setCumulative] = useState(false);
  const [muted, setMuted] = useState<string[]>([]);
  const ccy = inputs.displayCurrency;
  const fx = inputs.fxRate;
  const { monthly, totals, unitEconomics } = output;

  const toDisp = (usd: number) => convertCurrency(usd, ccy, fx);
  const fmtCompact = (val: number) => {
    const abs = Math.abs(val);
    const sign = val < 0 ? '-' : '';
    const sym = ccy === 'CNY' ? '¥' : '$';
    if (ccy === 'CNY') {
      if (abs >= 1e8) return `${sign}${sym}${(abs / 1e8).toFixed(1)}亿`;
      if (abs >= 1e4) return `${sign}${sym}${(abs / 1e4).toFixed(0)}万`;
      return `${sign}${sym}${abs.toFixed(abs > 0 && abs < 10 ? 2 : 0)}`;
    }
    if (abs >= 1e6) return `${sign}${sym}${(abs / 1e6).toFixed(1)}M`;
    if (abs >= 1e3) return `${sign}${sym}${(abs / 1e3).toFixed(0)}K`;
    return `${sign}${sym}${abs.toFixed(abs > 0 && abs < 10 ? 2 : 0)}`;
  };

  const pnlSeries = monthly.map((m) => ({
    label: m.label,
    netRevenue: toDisp(m.netRevenue),
    recognizedRevenue: toDisp(m.recognizedRevenue),
    totalCost: toDisp(m.variableCogs + m.totalMarketingSpend + m.fixedOpex),
    operatingProfit: toDisp(m.operatingNetProfit),
    recognizedProfit: toDisp(m.recognizedOperatingProfit),
    cumProfit: toDisp(m.cumulativeNetProfit),
    cumRecogProfit: toDisp(m.cumulativeRecognizedProfit),
    cumCash: toDisp(m.cumulativeCashBalance),
    weekly: toDisp(m.netRevBySku.weekly),
    monthly: toDisp(m.netRevBySku.monthly),
    quarterly: toDisp(m.netRevBySku.quarterly),
    annual: toDisp(m.netRevBySku.annual),
    lifetime: toDisp(m.netRevBySku.lifetime),
    tokenPack: toDisp(m.tokenPackNetRevenue),
    secondary: toDisp(m.secondaryNetRev),
  }));

  const wf = unitEconomics.waterfallAtTarget;
  const gBase = wf.grossBookings > 0 ? wf.grossBookings : 1;
  const waterfallData = [
    { name: ui('毛流水'), amount: toDisp(wf.grossBookings), pct: 100, color: '#1967d2' },
    { name: ui('退款'), amount: -toDisp(wf.refunds), pct: -(wf.refunds / gBase) * 100, color: '#f43f5e' },
    { name: ui('税费'), amount: -toDisp(wf.tax), pct: -(wf.tax / gBase) * 100, color: '#fb923c' },
    { name: ui('平台抽成'), amount: -toDisp(wf.commission), pct: -(wf.commission / gBase) * 100, color: '#f59e0b' },
    { name: ui('净收入'), amount: toDisp(wf.netRevenue), pct: (wf.netRevenue / gBase) * 100, color: '#0ea5e9' },
    ...(inputs.tokenEconomy.enabled
      ? [
          {
            name: ui('Token算力'),
            amount: -toDisp(wf.tokenCogs),
            pct: -(wf.tokenCogs / gBase) * 100,
            color: '#9333ea',
          },
          {
            name: ui('其他COGS'),
            amount: -toDisp(wf.nonTokenCogs),
            pct: -(wf.nonTokenCogs / gBase) * 100,
            color: '#ec4899',
          },
        ]
      : [
          {
            name: ui('变动COGS'),
            amount: -toDisp(wf.variableCogs),
            pct: -(wf.variableCogs / gBase) * 100,
            color: '#ec4899',
          },
        ]),
    {
      name: ui('贡献毛利'),
      amount: toDisp(wf.contributionProfit),
      pct: (wf.contributionProfit / gBase) * 100,
      color: wf.contributionProfit >= 0 ? '#10b981' : '#e11d48',
    },
  ];

  const lastMonthly = monthly[monthly.length - 1];
  const endingRecurringSubs = lastMonthly?.endingActiveRecurringSubscribers ?? 0;
  const endingLifetimeUsers = lastMonthly?.endingActiveLifetimeUsers ?? 0;
  const paidShare =
    totals.totalNetRevenue !== 0
      ? totals.paidNetRevenueTotal / totals.totalNetRevenue
      : null;
  const smallBizTriggeredMonth = monthly.find((m) => m.smallBizCapTriggered)?.month ?? null;

  const metrics = cumulative ? [
    { key: 'cumProfit', label: '累计净利 · 账单', value: totals.endingCumulativeProfit, color: 'blue' },
    { key: 'cumRecogProfit', label: '累计净利 · 履约', value: totals.endingRecognizedCumulativeProfit, color: 'orange' },
    { key: 'cumCash', label: '现金余额', value: totals.endingCashBalance, color: 'green' },
  ] : [
    { key: 'netRevenue', label: '净账单', value: totals.totalNetRevenue, color: 'blue' },
    { key: 'totalCost', label: '总支出', value: totals.totalVariableCogs + totals.totalMarketingSpend + totals.totalFixedOpex, color: 'red' },
    { key: 'operatingProfit', label: '经营净利 · 账单', value: totals.totalOperatingProfit, color: 'green' },
    { key: 'recognizedProfit', label: '经营净利 · 履约', value: totals.totalRecognizedOperatingProfit, color: 'orange' },
  ];
  const visible = metrics.filter(m => !muted.includes(m.key));
  const precise = (value: number) => formatMoney(value, ccy, 1, {decimals: Math.abs(value) < 0.01 && value !== 0 ? 6 : 2});
  return (
    <div className="space-y-4">
      <section className="trend">
        <div className="trend-head">
          <h2>{cumulative ? '回本与现金流' : '经营趋势'}</h2>
          <small>{cumulative ? '期末余额' : inputs.horizonMonths + ' 个月合计'} · {ccy}</small>
          <div className="segment" role="group" aria-label="趋势口径">
            <button aria-pressed={!cumulative} onClick={()=>setCumulative(false)}>月度</button>
            <button aria-pressed={cumulative} onClick={()=>setCumulative(true)}>累计</button>
          </div>
        </div>
        <div className={'metrics' + (cumulative ? ' three' : '')}>
          {metrics.map(m => {
            const active = !muted.includes(m.key);
            const last = active && visible.length === 1;
            return <button key={m.key} className={m.color} aria-pressed={active} aria-disabled={last}
              title={formatMoney(m.value,ccy,fx,{decimals:2}) + (last ? ' · 至少保留一项' : ' · 点击切换曲线')}
              onClick={() => { if(!last) setMuted(active ? [...muted, m.key] : muted.filter(k => k !== m.key)); }}>
              <span><i>{active && <Check size={13} strokeWidth={3}/>}</i>{m.label}</span>
              <strong>{formatMoney(m.value,ccy,fx,{compact:true})}</strong>
            </button>;
          })}
        </div>
        <div className="plot">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={pnlSeries} margin={{ top: 12, right: 22, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--line)" vertical={false}/>
              <XAxis dataKey="label" tick={{fontSize:11}} tickMargin={9} minTickGap={14} axisLine={false} tickLine={false}/>
              <YAxis tickFormatter={fmtCompact} width={68} tick={{fontSize:11}} axisLine={false} tickLine={false}/>
              <Tooltip formatter={(v:number) => precise(v)} contentStyle={{borderRadius:8,fontSize:13}}/>
              <ReferenceLine y={0} stroke="#9aa0a6"/>
              {visible.map(m => <Line key={m.key} dataKey={m.key} name={m.label}
                stroke={`var(--series-${m.color})`} strokeWidth={2.5} dot={false} activeDot={{r:4}}
                isAnimationActive={false} strokeDasharray={m.color==='orange' ? '6 4' : undefined}/>)}
            </LineChart>
          </ResponsiveContainer>
        </div>
        {cumulative && <p>含前期投入 {formatMoney(inputs.economics.preLaunchSunkCost,ccy,fx)}，结清期末应收应付后现金为 {formatMoney(totals.postHorizonSettledCash,ccy,fx)}。</p>}
      </section>
      {/* Summary KPI strip */}
      <div className="summary grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <div className="text-xs text-slate-500">{inputs.horizonMonths}个月权责收入</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">
            {formatMoney(totals.totalRecognizedRevenue, ccy, fx, { compact: true })}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            净账单 {formatMoney(totals.totalNetRevenue, ccy, fx, { compact: true })} · 递延{' '}
            {formatMoney(totals.endingDeferredRevenue, ccy, fx, { compact: true })}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <div className="text-xs text-slate-500">
            {inputs.tokenEconomy.enabled ? 'Token 充值包净收入 / API 总账单' : `${inputs.horizonMonths}个月总营销投入`}
          </div>
          {inputs.tokenEconomy.enabled ? (
            <>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">
                {formatMoney(totals.totalTokenPackNetRevenue, ccy, fx, { compact: true })}{' '}
                <span className="text-slate-300 font-normal">/</span>{' '}
                <span className="text-purple-700">
                  -{formatMoney(totals.totalTokenApiCogs, ccy, fx, { compact: true })}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                总营销 {formatMoney(totals.totalMarketingSpend, ccy, fx, { compact: true })} · 净 MER{' '}
                {formatPercent(totals.overallNetMer)}
              </div>
            </>
          ) : (
            <>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">
                {formatMoney(totals.totalMarketingSpend, ccy, fx, { compact: true })}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                买量 {formatMoney(totals.totalAdSpend, ccy, fx, { compact: true })} · 综合净 MER{' '}
                {formatPercent(totals.overallNetMer)}
              </div>
            </>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <div className="text-xs text-slate-500">期末有效订阅</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">
            {formatNumber(endingRecurringSubs, 0)} <span className="text-xs font-normal text-slate-400">人</span>
            {endingLifetimeUsers > 0 && (
              <span className="text-xs font-medium text-indigo-600 ml-1.5">
                + 买断 {formatNumber(endingLifetimeUsers, 0)}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            累计新增付费 {formatNumber(totals.totalNewSubscribers, 0)} · 总安装{' '}
            {formatNumber(totals.totalInstalls, 0)}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3.5 shadow-2xs">
          <div className="text-xs text-slate-500">买量 / 自然量净收入占比</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">
            {paidShare === null ? '—' : formatPercent(paidShare, 0)}{' '}
            <span className="text-slate-300 font-normal">/</span>{' '}
            <span className="text-emerald-600">{paidShare === null ? '—' : formatPercent(1 - paidShare, 0)}</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {smallBizTriggeredMonth !== null
              ? `提示：M${smallBizTriggeredMonth} 触达自然年 $1M 阶梯切换`
              : `期末应收 AR ${formatMoney(totals.endingAR, ccy, fx, { compact: true })}`}
          </div>
        </div>
      </div>

      {/* Bottom 2 Charts: Gross-to-Net Waterfall and SKU + Token Pack Revenue Stack */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <SectionCard
          title={`${wf.basisLabel} 收入与成本拆解 (D${inputs.targets.evaluationWindowDays})`}
          subtitle="毛流水扣除退款、税费与平台抽成后得到净收入"
        >
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={waterfallData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" interval={0} tick={{ fontSize: 10.5, fill: '#475569' }} />
                <YAxis tickFormatter={fmtCompact} tick={{ fontSize: 11, fill: '#64748b' }} width={52} />
                <Tooltip
                  formatter={(value: number, _name: string, props: { payload?: { pct?: number } }) => [
                    `${precise(value)} (${(props.payload?.pct ?? 0).toFixed(1)}%)`,
                    '客均金额',
                  ]}
                  contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}
                />
                <ReferenceLine y={0} stroke="#94a3b8" />
                <Bar isAnimationActive={false} dataKey="amount" radius={[4, 4, 4, 4]} maxBarSize={34}>
                  {waterfallData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="月度净收入构成"
          subtitle="按订阅周期、买断、Token 充值和广告等来源拆分"
        >
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={pnlSeries} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tickFormatter={fmtCompact} tick={{ fontSize: 11, fill: '#64748b' }} width={58} />
                <Tooltip
                  formatter={(value: number, name: string) => [precise(value), name]}
                  contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area isAnimationActive={false} type="linear" stackId="1" dataKey="weekly" name="周订阅" stroke="#1967d2" fill="#4285f4" fillOpacity={0.75} />
                <Area isAnimationActive={false} type="linear" stackId="1" dataKey="monthly" name="月订阅" stroke="#0284c7" fill="#38bdf8" fillOpacity={0.75} />
                <Area isAnimationActive={false} type="linear" stackId="1" dataKey="quarterly" name="季订阅" stroke="#0d9488" fill="#2dd4bf" fillOpacity={0.75} />
                <Area isAnimationActive={false} type="linear" stackId="1" dataKey="annual" name="年订阅" stroke="#d97706" fill="#fbbf24" fillOpacity={0.78} />
                <Area isAnimationActive={false} type="linear" stackId="1" dataKey="lifetime" name="终身买断" stroke="#9333ea" fill="#c084fc" fillOpacity={0.75} />
                <Area isAnimationActive={false} type="linear" stackId="1" dataKey="tokenPack" name="Token充值包" stroke="#db2777" fill="#f472b6" fillOpacity={0.80} />
                <Area isAnimationActive={false} type="linear" stackId="1" dataKey="secondary" name="其他消耗/IAA" stroke="#64748b" fill="#94a3b8" fillOpacity={0.65} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>
      </div>
    </div>
  );
};
