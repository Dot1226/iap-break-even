/** @jsxImportSource ../../locale */
import React from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildRetentionSeries,
  fitPowerLaw,
  floorSafeTokenLimit,
  getEffectiveRenewalSpec,
  ModelInputs,
  ModelOutput,
  SKU_ORDER,
} from '../../engine';
import { formatDays, formatMoney, formatPercent } from '../../utils/format';
import { SectionCard } from '../ControlField';
import { AlertTriangle, Cpu, RotateCcw } from 'lucide-react';

interface UnitEconomicsTabProps {
  inputs: ModelInputs;
  output: ModelOutput;
  onChangeInputs?: (next: ModelInputs) => void;
}

export const UnitEconomicsTab: React.FC<UnitEconomicsTabProps> = ({ inputs, output, onChangeInputs }) => {
  const ccy = inputs.displayCurrency;
  const fx = inputs.fxRate;
  const ue = output.unitEconomics;
  const te = ue.tokenSummary;

  const roiCurveData = ue.dailyRoiCurve.map((pt) => ({
    day: pt.day,
    dayLabel: `D${pt.day}`,
    grossRoas: Number((pt.grossRoas * 100).toFixed(1)),
    netRevRoi: Number((pt.netRevRoi * 100).toFixed(1)),
    netContribRoi: Number((pt.netContributionRoi * 100).toFixed(1)),
    blendedRoi: Number((pt.blendedNetContributionRoi * 100).toFixed(1)),
  }));

  const enabledRecurring = SKU_ORDER.filter(
    (id) => id !== 'lifetime' && inputs.skus[id].enabled && inputs.skus[id].mixPercent > 0
  );
  const maxPlotCycles = 24;
  const retentionData = Array.from({ length: maxPlotCycles + 1 }, (_, k) => {
    const row: Record<string, number | string> = { cycle: `第${k}期` };
    for (const id of enabledRecurring) {
      const series = buildRetentionSeries(inputs.skus[id], maxPlotCycles);
      row[id] = Number((series[k] * 100).toFixed(1));
    }
    return row;
  });

  const skuColors: Record<string, string> = {
    weekly: '#4f46e5',
    monthly: '#0ea5e9',
    quarterly: '#14b8a6',
    annual: '#f59e0b',
  };

  const showDualTierNotice =
    inputs.economics.enableSmallBizCap &&
    (inputs.economics.commissionMode === 'apple_small_biz' ||
      inputs.economics.commissionMode === 'apple_cn' ||
      inputs.economics.commissionMode === 'google_play') &&
    Math.abs(ue.standardTierNetRoiAtTarget - ue.targetWindowMetrics.netContributionRoi) > 0.005;

  return (
    <div className="space-y-4">
      {/* Dual-Tier Commission Notice when Small-Biz / Google Cap Mode Active (Fixes P0-03!) */}
      {showDualTierNotice && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            <strong>阶梯抽成双口径提示：</strong>优惠费率下 D{inputs.targets.evaluationWindowDays} 纯买量净贡献 ROI 为{' '}
            <strong className="tabular-nums">{formatPercent(ue.targetWindowMetrics.netContributionRoi)}</strong>；一旦突破自然年 $1M 门槛切回标准费率，该窗口 ROI 将降至{' '}
            <strong className="tabular-nums text-rose-700">{formatPercent(ue.standardTierNetRoiAtTarget)}</strong>（差额{' '}
            {formatPercent(ue.standardTierNetRoiAtTarget - ue.targetWindowMetrics.netContributionRoi, 1, true)}），放量决策请以标准费率为底线。
          </span>
        </div>
      )}

      {/* Unit Economics Key KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <div className="text-[11px] text-slate-500">{ue.hasEnabledSubSku ? '等效订阅 CPA' : 'PAYG 买包 CPA'}</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
            {ue.hasEnabledSubSku
              ? ue.cpa !== null
                ? formatMoney(ue.cpa, ccy, fx, { decimals: 2 })
                : '不适用'
              : ue.paygCpa !== null
              ? formatMoney(ue.paygCpa, ccy, fx, { decimals: 2 })
              : '不适用'}
          </div>
          <div className="text-[10px] text-slate-400">
            订阅率 {formatPercent(ue.effectivePaidCvr, 2)} · 总付费率 {formatPercent(ue.totalPayingInstallCvr, 2)}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <div className="text-[11px] text-slate-500">{ue.hasEnabledSubSku ? '首单客均净收入' : 'PAYG 首购客均净收入'}</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
            {ue.hasEnabledSubSku
              ? formatMoney(ue.firstChargeNetArppu, ccy, fx, { decimals: 2 })
              : formatMoney(ue.paygFirstOrderNetArppu, ccy, fx, { decimals: 2 })}
          </div>
          <div className="text-[10px] text-slate-400">
            {ue.hasEnabledSubSku
              ? `首单毛 ARPPU ${formatMoney(ue.firstChargeGrossArppu, ccy, fx, { decimals: 2 })}`
              : `单包净入 ${formatMoney(te.weightedPackNetRevenue, ccy, fx, { decimals: 2 })}`}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <div className="text-[11px] text-slate-500">D{inputs.targets.evaluationWindowDays} 纯买量净贡献 ROI</div>
          <div
            className={`text-lg font-bold tabular-nums mt-0.5 ${
              ue.targetWindowMetrics.netContributionRoi >= 1 ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            {formatPercent(ue.targetWindowMetrics.netContributionRoi)}
          </div>
          <div className="text-[10px] text-slate-400">
            含自然量 {formatPercent(ue.targetWindowMetrics.blendedNetContributionRoi)}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <div className="text-[11px] text-slate-500">纯买量持续回本</div>
          <div className={`text-lg font-bold tabular-nums mt-0.5 ${ue.paybackRelapsed ? 'text-rose-600' : 'text-indigo-700'}`}>
            {ue.paybackRelapsed ? `D${ue.firstPaidPaybackDay}后跌破` : formatDays(ue.paidPaybackDay)}
          </div>
          <div className="text-[10px] text-slate-400">
            含自然量 {formatDays(ue.blendedPaybackDay)} · 目标 D{inputs.targets.targetPaybackDays}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <div className="text-[11px] text-slate-500">成熟周期 ({ue.matureMetrics.horizonMonths}月) 净 ROI</div>
          <div
            className={`text-lg font-bold tabular-nums mt-0.5 ${
              ue.matureMetrics.maturePaidRoi >= 1 ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            {formatPercent(ue.matureMetrics.maturePaidRoi)}
          </div>
          <div className="text-[10px] text-slate-400">
            完整周期成本全匹配 · 含自然量 {formatPercent(ue.matureMetrics.matureBlendedRoi)}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-3 shadow-2xs">
          <div className="text-[11px] text-slate-500">单安装 D365 净贡献</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
            {formatMoney(ue.windows[ue.windows.length - 1].contributionLtvPerInstall, ccy, fx, { decimals: 2 })}
          </div>
          <div className="text-[10px] text-slate-400">
            对比 CPI {formatMoney(inputs.acquisition.baseCpi, ccy, fx, { decimals: 2 })}
          </div>
        </div>
      </div>

      {/* NEW: Token Economy & Token IAP Packs Unit Economics Card */}
      {te.enabled && (
        <SectionCard
          title="AI Token 单客算力成本与 Token 充值包经济性拆解"
          subtitle="核算单用户免费/试用/订阅内含 Token API 成本、安全用量红线与各档充值包真实毛利"
          rightSlot={
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-purple-50 text-purple-800 border border-purple-200 tabular-nums">
              <Cpu className="w-3.5 h-3.5" />
              综合单价 ${te.effectiveCostPer1MTokens.toFixed(3)} / 1M Tokens
            </span>
          }
        >
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-3">
              <div className="text-[11px] text-slate-500">单安装免费 Token 成本</div>
              <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                {formatMoney(te.freeUserTokenCostPerInstall, ccy, fx, { decimals: 3 })}
              </div>
              <div className="text-[10px] text-slate-400">
                赠 {inputs.tokenEconomy.freeInstallGrantTokensK}K × 消耗 {formatPercent(inputs.tokenEconomy.freeInstallUtilization, 0)}
              </div>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200/70 p-3">
              <div className="text-[11px] text-slate-500">单试用用户额外算力成本</div>
              <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                {formatMoney(te.trialExtraTokenCostPerStarter, ccy, fx, { decimals: 3 })}
              </div>
              <div className="text-[10px] text-slate-400">
                试用额 {inputs.tokenEconomy.trialExtraTokensK}K · 试用开启率 {formatPercent(ue.trialStartInstallRate, 1)}
              </div>
            </div>

            <div className="rounded-lg bg-purple-50/70 border border-purple-200/80 p-3">
              <div className="text-[11px] text-purple-800">订阅会员月均 Token 成本</div>
              <div className="text-base font-bold text-purple-950 tabular-nums mt-0.5">
                {formatMoney(te.subMonthlyTokenCost, ccy, fx, { decimals: 2 })} / 月
              </div>
              <div className="text-[10px] text-purple-700/80">
                月耗 {inputs.tokenEconomy.subMonthlyTokensM}M · 含其他 COGS 共 {formatMoney(te.subTotalMonthlyVariableCogs, ccy, fx, { decimals: 2 })}
              </div>
            </div>

            <div
              className={`rounded-lg border p-3 ${
                te.pureSafetyStatus === 'already_negative' ||
                te.blendedSafetyStatus === 'already_negative' ||
                te.pureSafetyStatus === 'uncertain' ||
                te.effectiveSafetyStatus === 'already_negative' ||
                (te.maxSafeSubMonthlyTokensPureM !== null &&
                  inputs.tokenEconomy.subMonthlyTokensM > te.maxSafeSubMonthlyTokensPureM) ||
                (te.standardTierCapTriggeredInHorizon &&
                  te.maxSafeSubMonthlyTokensPureStdM !== null &&
                  inputs.tokenEconomy.subMonthlyTokensM > te.maxSafeSubMonthlyTokensPureStdM)
                  ? 'bg-rose-50 border-rose-200'
                  : 'bg-emerald-50/70 border-emerald-200'
              }`}
            >
              <div className="text-[11px] text-slate-600">纯订阅安全用量上限 (不含增购补贴)</div>
              <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                {te.pureSafetyStatus === 'not_applicable'
                  ? '不适用 (无订阅)'
                  : te.pureSafetyStatus === 'unlimited'
                  ? '无算力上限'
                  : te.pureSafetyStatus === 'already_negative'
                  ? '纯订阅已倒挂 (0 M)'
                  : te.pureSafetyStatus === 'uncertain'
                  ? '尾部未证/发散 (不可承诺)'
                  : te.maxSafeSubMonthlyTokensPureM !== null
                  ? (() => {
                      const safeP = floorSafeTokenLimit(te.maxSafeSubMonthlyTokensPureM);
                      return `${safeP.value.toFixed(safeP.decimals)} M / 月`;
                    })()
                  : '—'}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums space-y-0.5 mt-0.5">
                <div>
                  含增购混合上限{' '}
                  {te.blendedSafetyStatus === 'not_applicable'
                    ? '不适用'
                    : te.blendedSafetyStatus === 'unlimited'
                    ? '无上限'
                    : te.blendedSafetyStatus === 'already_negative'
                    ? '已倒挂 (0 M)'
                    : te.blendedSafetyStatus === 'uncertain'
                    ? '尾部未证'
                    : te.maxSafeSubMonthlyTokensBlendedM !== null
                    ? (() => {
                        const safeB = floorSafeTokenLimit(te.maxSafeSubMonthlyTokensBlendedM);
                        return `${safeB.value.toFixed(safeB.decimals)}M`;
                      })()
                    : '—'}{' '}
                  · 当前 {inputs.tokenEconomy.subMonthlyTokensM}M
                </div>
                {inputs.economics.enableSmallBizCap &&
                  te.maxSafeSubMonthlyTokensPureStdM !== null &&
                  (te.maxSafeSubMonthlyTokensPureM === null ||
                    Math.abs(te.maxSafeSubMonthlyTokensPureStdM - te.maxSafeSubMonthlyTokensPureM) > 1e-9 ||
                    te.standardTierCapTriggeredInHorizon) && (
                    <div
                      className={`font-semibold ${
                        te.standardTierCapTriggeredInHorizon &&
                        inputs.tokenEconomy.subMonthlyTokensM > te.maxSafeSubMonthlyTokensPureStdM
                          ? 'text-rose-700'
                          : 'text-amber-700'
                      }`}
                    >
                      标准档($1M+)安全上限{' '}
                      {(() => {
                        const safeStd = floorSafeTokenLimit(te.maxSafeSubMonthlyTokensPureStdM);
                        return `${safeStd.value.toFixed(safeStd.decimals)} M/月`;
                      })()}
                      {te.standardTierCapTriggeredInHorizon ? ' (本周期已跨档生效!)' : ' (超$1M预警)'}
                    </div>
                  )}
              </div>
            </div>
          </div>

          {inputs.tokenEconomy.packsEnabled && te.packBreakdowns.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="text-left py-2 pr-3 font-medium">Token 充值包档位</th>
                    <th className="py-2 px-2 font-medium">购包占比</th>
                    <th className="py-2 px-2 font-medium">售价</th>
                    <th className="py-2 px-2 font-medium">包内 Token</th>
                    <th className="py-2 px-2 font-medium text-rose-600">退款+税+抽成</th>
                    <th className="py-2 px-2 font-medium text-sky-700">单包净收入</th>
                    <th className="py-2 px-2 font-medium text-purple-700">API 兑付成本 (核销 {formatPercent(inputs.tokenEconomy.packUtilizationRate, 0)})</th>
                    <th className="py-2 px-2 font-semibold text-emerald-700">单包贡献毛利</th>
                    <th className="py-2 pl-2 font-semibold">净毛利率</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {te.packBreakdowns.map((p) => (
                    <tr key={p.id} className={p.contributionProfit < 0 ? 'bg-rose-50/60' : 'hover:bg-slate-50'}>
                      <td className="text-left py-2 pr-3 font-semibold text-slate-800">{p.name}</td>
                      <td className="py-2 px-2 text-slate-600">{formatPercent(p.normalizedMix, 0)}</td>
                      <td className="py-2 px-2 font-medium">{formatMoney(p.price, ccy, fx, { decimals: 2 })}</td>
                      <td className="py-2 px-2">{p.tokensM.toFixed(1)} M</td>
                      <td className="py-2 px-2 text-rose-600">
                        -{formatMoney(p.refund + p.tax + p.commission, ccy, fx, { decimals: 2 })}
                      </td>
                      <td className="py-2 px-2 font-semibold text-sky-700">
                        {formatMoney(p.netRevenue, ccy, fx, { decimals: 2 })}
                      </td>
                      <td className="py-2 px-2 text-purple-700">
                        -{formatMoney(p.tokenApiCost, ccy, fx, { decimals: 2 })}
                      </td>
                      <td
                        className={`py-2 px-2 font-bold ${
                          p.contributionProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatMoney(p.contributionProfit, ccy, fx, { decimals: 2, signed: true })}
                      </td>
                      <td
                        className={`py-2 pl-2 font-bold ${
                          p.contributionMarginRate >= 0.4
                            ? 'text-emerald-700'
                            : p.contributionMarginRate >= 0
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {formatPercent(p.contributionMarginRate, 1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* Charts Row: D0-D365 Payback Curve + SKU Retention Curves */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <SectionCard
          title="D0 – D365 单客回本曲线 (ROAS vs 真实净贡献 ROI)"
          subtitle="区分毛 ROAS 与扣除退款、税费、抽成、Token API 与其他变动 COGS 后的真实净 ROI"
        >
          <div className="h-[290px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={roiCurveData} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="dayLabel" tick={{ fontSize: 11, fill: '#64748b' }} interval="preserveStartEnd" />
                <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748b' }} width={48} />
                <Tooltip
                  formatter={(value: number, name: string) => [`${value}%`, name]}
                  contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <ReferenceLine
                  y={100}
                  stroke="#e11d48"
                  strokeDasharray="4 4"
                  label={{ value: '100% 打平线', position: 'insideTopRight', fontSize: 10, fill: '#e11d48' }}
                />
                <ReferenceLine
                  y={Math.round(inputs.targets.targetNetRoi * 100)}
                  stroke="#10b981"
                  strokeDasharray="3 3"
                  label={{
                    value: `目标 ${Math.round(inputs.targets.targetNetRoi * 100)}%`,
                    position: 'insideBottomRight',
                    fontSize: 10,
                    fill: '#059669',
                  }}
                />
                <Line type="monotone" dataKey="grossRoas" name="毛流水 ROAS" stroke="#94a3b8" strokeDasharray="4 2" strokeWidth={1.6} dot={false} />
                <Line type="monotone" dataKey="netRevRoi" name="净收入 ROI (未扣COGS)" stroke="#38bdf8" strokeWidth={1.8} dot={false} />
                <Line type="monotone" dataKey="netContribRoi" name="纯买量净贡献 ROI (L1)" stroke="#4f46e5" strokeWidth={2.6} dot={false} />
                <Line type="monotone" dataKey="blendedRoi" name="含自然量混合 ROI" stroke="#10b981" strokeWidth={2.2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard
          title="各 SKU 独立续订留存曲线 S(k)"
          subtitle="第 0 期为首单付费 (100%)，实际扣款概率同步受退款撤销规则约束"
        >
          {enabledRecurring.length === 0 ? (
            <div className="h-[245px] flex items-center justify-center text-xs text-slate-400">
              当前未启用周期性订阅 SKU（纯终身买断 / 按量 Token 包 / IAA 模式）
            </div>
          ) : (
            <>
              <div className="h-[245px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={retentionData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="cycle" tick={{ fontSize: 11, fill: '#64748b' }} interval={3} />
                    <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748b' }} width={44} />
                    <Tooltip
                      formatter={(value: number, name: string) => [`${value}%`, name]}
                      contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    {enabledRecurring.map((id) => (
                      <Line
                        key={id}
                        type="monotone"
                        dataKey={id}
                        name={inputs.skus[id].name}
                        stroke={skuColors[id] || '#4f46e5'}
                        strokeWidth={2.3}
                        dot={{ r: 2 }}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {enabledRecurring.map((id) => {
                  const sku = inputs.skus[id];
                  const fit = sku.renewalModel === 'power_law' ? fitPowerLaw(sku.anchors) : null;
                  const spec = getEffectiveRenewalSpec(sku);
                  const hasOverride =
                    sku.renewalModel === 'power_law' &&
                    typeof sku.powerLawAOverride === 'number' &&
                    fit !== null &&
                    Math.abs(sku.powerLawAOverride - fit.a) > 1e-6;
                  return (
                    <span
                      key={id}
                      className={`inline-flex items-center gap-1.5 text-[11px] rounded-md px-2 py-0.5 tabular-nums border ${
                        hasOverride
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      <strong className="text-slate-800">{sku.name}</strong>：
                      {sku.renewalModel === 'power_law'
                        ? hasOverride && spec.mode === 'power_law'
                          ? `生效曲线 S(k)=${spec.a.toFixed(4)}·k^(${spec.b.toFixed(2)}) [已覆盖原锚点拟合 a=${fit?.a.toFixed(2)}, R²=${fit?.rSquared !== null && fit ? fit.rSquared.toFixed(2) : 'N/A'}]`
                          : `幂拟合 S(k)=${spec.mode === 'power_law' ? spec.a.toFixed(2) : fit?.a.toFixed(2)}·k^(${fit?.b.toFixed(2)}) (R²=${fit?.rSquared !== null && fit ? fit.rSquared.toFixed(2) : 'N/A'})`
                        : `首续 ${formatPercent(sku.r1, 0)} · 后续留存 ${formatPercent(sku.decayRate, 0)}`}
                      {hasOverride && onChangeInputs && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextSku = { ...sku };
                            delete nextSku.powerLawAOverride;
                            onChangeInputs({
                              ...inputs,
                              skus: { ...inputs.skus, [id]: nextSku },
                            });
                          }}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white border border-amber-300 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                          title="清除反向锚定覆盖值，恢复原锚点拟合曲线"
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          恢复原拟合
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            </>
          )}
        </SectionCard>
      </div>

      {/* Per-SKU Independent LTV Table */}
      {ue.skuBreakdownsAtTarget.length > 0 && (
        <SectionCard
          title={`分 SKU 独立 LTV 与净毛利对比 (截至 D${inputs.targets.evaluationWindowDays})`}
          subtitle="与上方总 UE 和瀑布图共用同一份计费事件列表，零口径差异"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="text-left py-2 pr-3 font-medium">SKU 档位</th>
                  <th className="py-2 px-2 font-medium">占比</th>
                  <th className="py-2 px-2 font-medium">平均付费期数</th>
                  <th className="py-2 px-2 font-medium">毛 LTV</th>
                  <th className="py-2 px-2 font-medium text-rose-600">退款</th>
                  <th className="py-2 px-2 font-medium text-amber-600">税费+抽成</th>
                  <th className="py-2 px-2 font-medium text-sky-700">净收入 LTV</th>
                  {te.enabled && <th className="py-2 px-2 font-medium text-purple-700">Token 算力成本</th>}
                  <th className="py-2 px-2 font-medium text-pink-600">总变动 COGS</th>
                  <th className="py-2 pl-2 font-semibold text-emerald-700">真实贡献 LTV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ue.skuBreakdownsAtTarget.map((s) => (
                  <tr key={s.skuId} className="hover:bg-slate-50/80">
                    <td className="text-left py-2.5 pr-3 font-semibold text-slate-800">{s.name}</td>
                    <td className="py-2.5 px-2 text-slate-600">{formatPercent(s.normalizedMix, 1)}</td>
                    <td className="py-2.5 px-2 text-slate-700">{s.avgBillingCycles.toFixed(2)} 期</td>
                    <td className="py-2.5 px-2 font-medium text-slate-800">
                      {formatMoney(s.grossLtv, ccy, fx, { decimals: 2 })}
                    </td>
                    <td className="py-2.5 px-2 text-rose-600">
                      -{formatMoney(s.refunds, ccy, fx, { decimals: 2 })}
                    </td>
                    <td className="py-2.5 px-2 text-amber-700">
                      -{formatMoney(s.tax + s.commission, ccy, fx, { decimals: 2 })}
                    </td>
                    <td className="py-2.5 px-2 font-semibold text-sky-700">
                      {formatMoney(s.netRevenueLtv, ccy, fx, { decimals: 2 })}
                    </td>
                    {te.enabled && (
                      <td className="py-2.5 px-2 text-purple-700">
                        -{formatMoney(s.tokenCogs, ccy, fx, { decimals: 2 })}
                      </td>
                    )}
                    <td className="py-2.5 px-2 text-pink-600">
                      -{formatMoney(s.variableCogs, ccy, fx, { decimals: 2 })}
                    </td>
                    <td
                      className={`py-2.5 pl-2 font-bold ${
                        s.contributionLtv >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {formatMoney(s.contributionLtv, ccy, fx, { decimals: 2, signed: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Window Milestones Table */}
      <SectionCard
        title="关键时间窗口 ROI 里程碑 (D0 – D365)"
        subtitle="包含订阅、Token 充值包（增购+按量PAYG）、IAA 及全部 Token/服务器成本"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="text-left py-2 pr-3 font-medium">周期窗口</th>
                <th className="py-2 px-2 font-medium">订阅客均净 LTV</th>
                {te.enabled && <th className="py-2 px-2 font-medium text-purple-700">单安装 Token 成本</th>}
                <th className="py-2 px-2 font-medium">单安装净贡献</th>
                <th className="py-2 px-2 font-medium">毛 ROAS</th>
                <th className="py-2 px-2 font-medium">净收入 ROI</th>
                <th className="py-2 px-2 font-semibold text-indigo-700">纯买量净贡献 ROI</th>
                <th className="py-2 pl-2 font-semibold text-emerald-700">含自然量混合 ROI</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ue.windows.map((w) => {
                const isTarget = w.day === inputs.targets.evaluationWindowDays;
                return (
                  <tr
                    key={w.day}
                    className={isTarget ? 'bg-indigo-50/60 font-medium' : 'hover:bg-slate-50/70'}
                  >
                    <td className="text-left py-2 pr-3 font-semibold text-slate-800">
                      {w.label}
                      {isTarget && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-indigo-600 text-white font-medium">
                          当前评估窗
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2">{formatMoney(w.netRevLtvPerPaid, ccy, fx, { decimals: 2 })}</td>
                    {te.enabled && (
                      <td className="py-2 px-2 text-purple-700">
                        -{formatMoney(w.tokenCogsPerInstall, ccy, fx, { decimals: 3 })}
                      </td>
                    )}
                    <td className="py-2 px-2">{formatMoney(w.contributionLtvPerInstall, ccy, fx, { decimals: 2 })}</td>
                    <td className="py-2 px-2 text-slate-600">{formatPercent(w.grossRoas)}</td>
                    <td className="py-2 px-2 text-sky-700">{formatPercent(w.netRevRoi)}</td>
                    <td
                      className={`py-2 px-2 font-bold ${
                        w.netContributionRoi >= 1 ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {formatPercent(w.netContributionRoi)}
                    </td>
                    <td
                      className={`py-2 pl-2 font-bold ${
                        w.blendedNetContributionRoi >= 1 ? 'text-emerald-700' : 'text-amber-600'
                      }`}
                    >
                      {formatPercent(w.blendedNetContributionRoi)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
};
