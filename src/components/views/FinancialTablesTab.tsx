/** @jsxImportSource ../../locale */
import React, { useState } from 'react';
import { ModelInputs, ModelOutput } from '../../engine';
import { formatMoney, formatNumber, formatPercent } from '../../utils/format';
import { SectionCard } from '../ControlField';

interface FinancialTablesTabProps {
  inputs: ModelInputs;
  output: ModelOutput;
}

type TableSubTab = 'pnl' | 'cashflow' | 'cohort';

export const FinancialTablesTab: React.FC<FinancialTablesTabProps> = ({ inputs, output }) => {
  const [subTab, setSubTab] = useState<TableSubTab>('pnl');
  const ccy = inputs.displayCurrency;
  const fx = inputs.fxRate;
  const { monthly, totals, cohortMatrix } = output;

  const fmtM = (usd: number, signed = false) =>
    formatMoney(usd, ccy, fx, { compact: false, decimals: 0, signed });

  const totalNetCashflowSum = monthly.reduce((s, m) => s + m.monthlyNetCashflow, 0);

  return (
    <SectionCard
      title="损益、现金流与用户队列"
      subtitle="期末现金 = 累计账单净利 − 应收 + 应付。净账单 = 履约收入 + 递延增量。"
      rightSlot={
        <div className="flex bg-slate-100 p-0.5 rounded-lg text-xs">
          {(
            [
              { id: 'pnl', label: '损益与递延' },
              { id: 'cashflow', label: '现金流' },
              { id: 'cohort', label: '队列 ROI' },
            ] as Array<{ id: TableSubTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={subTab === t.id} onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-md font-medium transition-all ${
                subTab === t.id
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      }
    >
      {subTab === 'pnl' && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] text-right tabular-nums whitespace-nowrap">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="sticky left-0 bg-slate-50 text-left py-2.5 px-2.5 font-semibold">月份</th>
                <th className="py-2.5 px-2 font-medium">买量消耗</th>
                <th className="py-2.5 px-2 font-medium">实际 CPI</th>
                <th className="py-2.5 px-2 font-medium">首扣付费人数</th>
                <th className="py-2.5 px-2 font-medium">期末周期订阅</th>
                <th className="py-2.5 px-2 font-medium">期末买断用户</th>
                <th className="py-2.5 px-2 font-medium">毛流水</th>
                <th className="py-2.5 px-2 font-semibold text-indigo-700">净账单收入</th>
                {inputs.tokenEconomy.enabled && (
                  <th className="py-2.5 px-2 font-medium text-pink-700">其中Token包</th>
                )}
                <th className="py-2.5 px-2 font-medium text-amber-700">预计履约收入</th>
                <th className="py-2.5 px-2 font-medium text-slate-500">期末递延收入</th>
                {inputs.tokenEconomy.enabled && (
                  <th className="py-2.5 px-2 font-medium text-purple-700">Token API成本</th>
                )}
                <th className="py-2.5 px-2 font-medium">总变动 COGS</th>
                <th className="py-2.5 px-2 font-medium">全口径营销</th>
                <th className="py-2.5 px-2 font-semibold">L2 贡献毛利</th>
                <th className="py-2.5 px-2 font-semibold">L3 账单净利</th>
                <th className="py-2.5 px-2 font-semibold text-amber-700">L3 履约净利</th>
                <th className="py-2.5 px-2 font-semibold">L4 累计净利</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {monthly.map((m) => (
                <tr key={m.month} className="hover:bg-slate-50/80">
                  <td className="sticky left-0 bg-white text-left py-2 px-2.5 font-semibold text-slate-800">
                    {m.label}
                    {m.smallBizCapTriggered && (
                      <span
                        className="ml-1 text-[9px] bg-amber-100 text-amber-800 px-1 rounded"
                        title="已触达自然年 $1M 门槛，边际切换为标准费率"
                      >
                        标准费
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-2">{fmtM(m.adSpend)}</td>
                  <td className="py-2 px-2 text-slate-600">
                    {formatMoney(m.effectiveCpi, ccy, fx, { decimals: 2 })}
                  </td>
                  <td className="py-2 px-2">{formatNumber(m.firstTimeSubCharges, 0)}</td>
                  <td className="py-2 px-2 text-slate-700 font-medium">
                    {formatNumber(m.endingActiveRecurringSubscribers, 0)}
                  </td>
                  <td className="py-2 px-2 text-slate-500">
                    {formatNumber(m.endingActiveLifetimeUsers, 0)}
                  </td>
                  <td className="py-2 px-2">{fmtM(m.grossBookings)}</td>
                  <td className="py-2 px-2 font-semibold text-indigo-700">{fmtM(m.netRevenue)}</td>
                  {inputs.tokenEconomy.enabled && (
                    <td className="py-2 px-2 text-pink-700">{fmtM(m.tokenPackNetRevenue)}</td>
                  )}
                  <td className="py-2 px-2 text-amber-700">{fmtM(m.recognizedRevenue)}</td>
                  <td className="py-2 px-2 text-slate-500">{fmtM(m.endingDeferredRevenue)}</td>
                  {inputs.tokenEconomy.enabled && (
                    <td className="py-2 px-2 text-purple-700">-{fmtM(m.tokenApiCogs)}</td>
                  )}
                  <td className="py-2 px-2 text-slate-600">-{fmtM(m.variableCogs)}</td>
                  <td className="py-2 px-2 text-slate-600">-{fmtM(m.totalMarketingSpend)}</td>
                  <td
                    className={`py-2 px-2 font-semibold ${
                      m.contributionMargin >= 0 ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {fmtM(m.contributionMargin, true)}
                  </td>
                  <td
                    className={`py-2 px-2 font-semibold ${
                      m.operatingNetProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {fmtM(m.operatingNetProfit, true)}
                  </td>
                  <td
                    className={`py-2 px-2 font-semibold ${
                      m.recognizedOperatingProfit >= 0 ? 'text-amber-700' : 'text-rose-600'
                    }`}
                  >
                    {fmtM(m.recognizedOperatingProfit, true)}
                  </td>
                  <td
                    className={`py-2 px-2 font-bold ${
                      m.cumulativeNetProfit >= 0 ? 'text-emerald-700' : 'text-slate-700'
                    }`}
                  >
                    {fmtM(m.cumulativeNetProfit, true)}
                  </td>
                </tr>
              ))}
              {/* Totals Row */}
              <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-300">
                <td className="sticky left-0 bg-slate-100 text-left py-2.5 px-2.5 text-slate-900">
                  合计/期末
                </td>
                <td className="py-2.5 px-2">{fmtM(totals.totalAdSpend)}</td>
                <td className="py-2.5 px-2 text-slate-500">—</td>
                <td className="py-2.5 px-2">
                  {formatNumber(monthly.reduce((s, m) => s + m.firstTimeSubCharges, 0), 0)}
                </td>
                <td className="py-2.5 px-2">
                  {formatNumber(monthly[monthly.length - 1]?.endingActiveRecurringSubscribers ?? 0, 0)}
                </td>
                <td className="py-2.5 px-2 text-slate-600">
                  {formatNumber(monthly[monthly.length - 1]?.endingActiveLifetimeUsers ?? 0, 0)}
                </td>
                <td className="py-2.5 px-2">{fmtM(totals.totalGrossBookings)}</td>
                <td className="py-2.5 px-2 text-indigo-800">{fmtM(totals.totalNetRevenue)}</td>
                {inputs.tokenEconomy.enabled && (
                  <td className="py-2.5 px-2 text-pink-800">{fmtM(totals.totalTokenPackNetRevenue)}</td>
                )}
                <td className="py-2.5 px-2 text-amber-800">{fmtM(totals.totalRecognizedRevenue)}</td>
                <td className="py-2.5 px-2 text-slate-600">{fmtM(totals.endingDeferredRevenue)}</td>
                {inputs.tokenEconomy.enabled && (
                  <td className="py-2.5 px-2 text-purple-800">-{fmtM(totals.totalTokenApiCogs)}</td>
                )}
                <td className="py-2.5 px-2">-{fmtM(totals.totalVariableCogs)}</td>
                <td className="py-2.5 px-2">-{fmtM(totals.totalMarketingSpend)}</td>
                <td
                  className={`py-2.5 px-2 ${
                    totals.totalContributionMargin >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {fmtM(totals.totalContributionMargin, true)}
                </td>
                <td
                  className={`py-2.5 px-2 ${
                    totals.totalOperatingProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {fmtM(totals.totalOperatingProfit, true)}
                </td>
                <td
                  className={`py-2.5 px-2 ${
                    totals.totalRecognizedOperatingProfit >= 0 ? 'text-amber-700' : 'text-rose-700'
                  }`}
                >
                  {fmtM(totals.totalRecognizedOperatingProfit, true)}
                </td>
                <td
                  className={`py-2.5 px-2 ${
                    totals.endingCumulativeProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {fmtM(totals.endingCumulativeProfit, true)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'cashflow' && (
        <div className="overflow-x-auto">
          <div className="mb-3 flex flex-wrap items-center gap-3 text-xs bg-indigo-50/70 border border-indigo-100 rounded-lg px-3 py-2 text-indigo-900 tabular-nums">
            <span>
              期初沉没投入：<strong>-{fmtM(inputs.economics.preLaunchSunkCost)}</strong>
            </span>
            <span>·</span>
            <span>
              日级最大垫资峰值：
              <strong className="text-rose-700">
                {fmtM(totals.peakCashBurn)} (M{totals.peakCashBurnMonth}/D{totals.peakCashBurnDay})
              </strong>
            </span>
            <span>·</span>
            <span>
              期末未到账应收 AR：<strong>{fmtM(totals.endingAR)}</strong>
            </span>
            <span>·</span>
            <span>
              期末未付广告 AP：<strong>{fmtM(totals.endingAP)}</strong>
            </span>
            <span>·</span>
            <span>
              结清尾款后最终现金：
              <strong className={totals.postHorizonSettledCash >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                {fmtM(totals.postHorizonSettledCash, true)}
              </strong>
            </span>
          </div>
          <table className="w-full text-[11px] text-right tabular-nums whitespace-nowrap">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="sticky left-0 bg-slate-50 text-left py-2.5 px-2.5 font-semibold">月份</th>
                <th className="py-2.5 px-2 font-medium">当月净账单</th>
                <th className="py-2.5 px-2 font-semibold text-sky-700">实际到账现金流入</th>
                <th className="py-2.5 px-2 font-medium text-rose-600">实际现金流出</th>
                <th className="py-2.5 px-2 font-semibold">当月净现金流</th>
                <th className="py-2.5 px-2 font-semibold text-indigo-700">月末累计现金</th>
                <th className="py-2.5 px-2 font-medium text-rose-700">月内日级最低现金</th>
                <th className="py-2.5 px-2 font-medium">期末应收 AR</th>
                <th className="py-2.5 px-2 font-medium">期末应付 AP</th>
                <th className="py-2.5 px-2 font-medium">月度净 MER</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {monthly.map((m) => {
                const isPeakBurn = m.month === totals.peakCashBurnMonth;
                return (
                  <tr
                    key={m.month}
                    className={isPeakBurn ? 'bg-rose-50/70' : 'hover:bg-slate-50/80'}
                  >
                    <td className="sticky left-0 bg-white text-left py-2 px-2.5 font-semibold text-slate-800">
                      {m.label}
                      {isPeakBurn && (
                        <span className="ml-1.5 text-[9px] bg-rose-600 text-white px-1.5 py-0.5 rounded">
                          垫资谷值
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-slate-600">{fmtM(m.netRevenue)}</td>
                    <td className="py-2 px-2 font-semibold text-sky-700">{fmtM(m.cashInflow)}</td>
                    <td className="py-2 px-2 text-rose-600">-{fmtM(m.cashOutflow)}</td>
                    <td
                      className={`py-2 px-2 font-semibold ${
                        m.monthlyNetCashflow >= 0 ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {fmtM(m.monthlyNetCashflow, true)}
                    </td>
                    <td
                      className={`py-2 px-2 font-bold ${
                        m.cumulativeCashBalance >= 0 ? 'text-emerald-700' : 'text-indigo-900'
                      }`}
                    >
                      {fmtM(m.cumulativeCashBalance, true)}
                    </td>
                    <td className="py-2 px-2 text-rose-700 font-medium">
                      {fmtM(m.intraMonthMinCashBalance, true)}
                    </td>
                    <td className="py-2 px-2 text-slate-600">{fmtM(m.endingAR)}</td>
                    <td className="py-2 px-2 text-slate-600">{fmtM(m.endingAP)}</td>
                    <td className="py-2 px-2 text-slate-600">{formatPercent(m.monthlyNetMer, 0)}</td>
                  </tr>
                );
              })}
              <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-300">
                <td className="sticky left-0 bg-slate-100 text-left py-2.5 px-2.5 text-slate-900">
                  合计/期末
                </td>
                <td className="py-2.5 px-2">{fmtM(totals.totalNetRevenue)}</td>
                <td className="py-2.5 px-2 text-sky-800">
                  {fmtM(monthly.reduce((s, m) => s + m.cashInflow, 0))}
                </td>
                <td className="py-2.5 px-2 text-rose-700">
                  -{fmtM(monthly.reduce((s, m) => s + m.cashOutflow, 0))}
                </td>
                <td
                  className={`py-2.5 px-2 ${
                    totalNetCashflowSum >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {fmtM(totalNetCashflowSum, true)}
                </td>
                <td className="py-2.5 px-2">{fmtM(totals.endingCashBalance, true)}</td>
                <td className="py-2.5 px-2 text-rose-700">-{fmtM(totals.peakCashBurn)}</td>
                <td className="py-2.5 px-2">{fmtM(totals.endingAR)}</td>
                <td className="py-2.5 px-2">{fmtM(totals.endingAP)}</td>
                <td className="py-2.5 px-2">{formatPercent(totals.overallNetMer, 0)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'cohort' && (
        <div className="overflow-x-auto">
          <p className="text-xs text-slate-500 mb-3">
            追踪前 12 个月每个独立买量队列（不含自然量）累计实现的
            <strong>全口径纯买量净贡献 ROI</strong>（完整计入订阅、Token 充值包增购与按量 PAYG、消耗品、免费 IAA 并扣除全部 Token 与非 Token 变动 COGS，与 P&L 精确对账）。严格仅当 ≥ 100% 时亮绿。
          </p>
          <table className="w-full text-[11px] text-center tabular-nums border-separate border-spacing-0.5">
            <thead>
              <tr className="bg-slate-50 text-slate-600">
                <th className="text-left p-2 font-semibold rounded-l">买量批次</th>
                <th className="p-2 font-medium">批次广告费</th>
                <th className="p-2 font-medium">批次订阅人数</th>
                {Array.from({ length: 12 }, (_, i) => (
                  <th key={i} className="p-2 font-medium">
                    M+{i}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {cohortMatrix.map((row) => (
                <tr key={row.cohortMonth}>
                  <td className="text-left p-2 font-semibold text-slate-800 bg-slate-50/70 rounded-l">
                    {row.label}
                  </td>
                  <td className="p-2 text-slate-600 bg-slate-50/40">
                    {formatMoney(row.adSpend, ccy, fx, { compact: true })}
                  </td>
                  <td className="p-2 text-slate-600 bg-slate-50/40">
                    {formatNumber(row.newSubscribers, 0)}
                  </td>
                  {row.roiByMonthOffset.map((roi, idx) => {
                    if (roi === null) {
                      return (
                        <td key={idx} className="p-2 text-slate-300 bg-slate-50/30">
                          —
                        </td>
                      );
                    }
                    // Fix P2-08: Never paint green unless ROI >= 1.0 (100% breakeven)!
                    const greenTarget = Math.max(1.0, inputs.targets.targetNetRoi);
                    const cls =
                      roi >= greenTarget
                        ? 'bg-emerald-500 text-white font-bold'
                        : roi >= 1.0
                        ? 'bg-emerald-100 text-emerald-900 font-semibold'
                        : roi >= 0.7
                        ? 'bg-amber-50 text-amber-900'
                        : 'bg-slate-100 text-slate-600';
                    return (
                      <td key={idx} className={`p-2 rounded-xs ${cls}`}>
                        {formatPercent(roi, 1)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
};
