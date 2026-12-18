/** @jsxImportSource ../../locale */
import React from 'react';
import {
  applyFunnelTargetCvr,
  cloneInputs,
  computeUnitEconomics,
  floorSafeCpiCap,
  formatSafeBoundHeadline,
  getEffectiveRenewalSpec,
  getEffectiveSkuR1,
  ModelInputs,
  ModelOutput,
  SolverBound,
  validateAndSanitizeInputs,
} from '../../engine';
import { formatMoney, formatNumber, formatPercent } from '../../utils/format';
import { SectionCard } from '../ControlField';
import { AlertOctagon, ArrowRight, CheckCircle2, Compass, ShieldAlert, Target, Zap } from 'lucide-react';

interface ReverseSeekTabProps {
  inputs: ModelInputs;
  output: ModelOutput;
  onChangeInputs: (next: ModelInputs) => void;
}

export const ReverseSeekTab: React.FC<ReverseSeekTabProps> = ({
  inputs,
  output,
  onChangeInputs,
}) => {
  const ccy = inputs.displayCurrency;
  const fx = inputs.fxRate;
  const rs = output.reverseSeek;
  const ue = output.unitEconomics;

  const setTargetWindow = (d: number) =>
    onChangeInputs({ ...inputs, targets: { ...inputs.targets, evaluationWindowDays: d } });

  const setTargetRoi = (roi: number) =>
    onChangeInputs({ ...inputs, targets: { ...inputs.targets, targetNetRoi: roi } });

  // Verified Apply Helpers (fixes R5-P1-02 / T41!):
  // Tests candidate value forward through computeUnitEconomics; if coarse rounding overshoots a narrow interval,
  // falls back to exact interval midpoint/boundary so EVERY UI apply action STRICTLY achieves >= targetNetRoi!
  const pickVerifiedValue = (
    bound: SolverBound,
    decimals: number,
    buildNext: (v: number) => ModelInputs,
    preferCurrentVal?: number
  ): ModelInputs | null => {
    if (bound.intervals.length === 0) return null;
    const scale = Math.pow(10, decimals);
    // If current value is ALREADY inside a feasible interval near the boundary, keep exact current value first so same-value apply is a pure identity! (Fixes R7-P0-05 / T65!)
    if (
      preferCurrentVal !== undefined &&
      bound.intervals.some(([a, b]) => preferCurrentVal >= a - 1e-9 && preferCurrentVal <= b + 1e-9)
    ) {
      const nextCur = buildNext(preferCurrentVal);
      if (validateAndSanitizeInputs(nextCur).ok) {
        const fwdCur = computeUnitEconomics(nextCur, {
          maxCurveDay: rs.targetWindowDays,
          lightweightTargetOnly: true,
        }).targetWindowMetrics.netContributionRoi;
        if (fwdCur >= rs.targetNetRoi - 1e-9) {
          return nextCur;
        }
      }
    }
    for (const [a, b] of bound.intervals) {
      const candidates: number[] = [];
      if (bound.status === 'max_bound' && bound.maxVal !== null) {
        const floored = Math.max(a, Math.floor(bound.maxVal * scale) / scale);
        candidates.push(floored, bound.maxVal, (a + b) / 2);
      } else if (bound.status === 'zero_needed') {
        candidates.push(0, (a + b) / 2);
      } else {
        const ceilA = Math.min(1, Math.ceil(a * scale) / scale);
        if (ceilA >= a && ceilA <= b) candidates.push(ceilA);
        candidates.push((a + b) / 2, a, b);
      }
      for (const c of candidates) {
        const next = buildNext(c);
        if (!validateAndSanitizeInputs(next).ok) continue;
        const fwdRoi = computeUnitEconomics(next, {
          maxCurveDay: rs.targetWindowDays,
          lightweightTargetOnly: true,
        }).targetWindowMetrics.netContributionRoi;
        if (fwdRoi >= rs.targetNetRoi - 1e-9) {
          return next;
        }
      }
    }
    return null;
  };

  const MAX_LEGAL_CPI = 10000;
  const canApplyMaxCpi = rs.maxAllowableCpiPaid !== null && rs.maxAllowableCpiPaid >= 0.01;
  const maxCpiExceedsSystemCap = rs.maxAllowableCpiPaid !== null && rs.maxAllowableCpiPaid > MAX_LEGAL_CPI;
  const applyMaxCpi = () => {
    if (!canApplyMaxCpi || rs.maxAllowableCpiPaid === null) return;
    const cappedTheoretical = Math.min(MAX_LEGAL_CPI, rs.maxAllowableCpiPaid);
    // Unified downward-floored safe CPI helper (preserves $0.0199 instead of throwing away budget to $0.01! Fixes R9-P1-06 / T104!)
    const safeCap = floorSafeCpiCap(cappedTheoretical, 4).value;
    const safeCpi = Math.min(MAX_LEGAL_CPI, Math.max(0.01, safeCap <= cappedTheoretical ? safeCap : cappedTheoretical));
    const next = {
      ...inputs,
      acquisition: { ...inputs.acquisition, baseCpi: safeCpi },
    };
    if (!validateAndSanitizeInputs(next).ok) return;
    const fwdRoi = computeUnitEconomics(next, {
      maxCurveDay: rs.targetWindowDays,
      lightweightTargetOnly: true,
    }).targetWindowMetrics.netContributionRoi;
    if (fwdRoi >= rs.targetNetRoi - 1e-9) {
      onChangeInputs(next);
    }
  };

  const applyCvrBound = () => {
    if (!ue.hasEnabledSubSku) {
      const next = pickVerifiedValue(rs.paygCvrBound, 4, (v) => ({
        ...inputs,
        tokenEconomy: { ...inputs.tokenEconomy, paygBuyerCvr: v },
      }));
      if (next) onChangeInputs(next);
      return;
    }
    const next = pickVerifiedValue(
      rs.cvrBound,
      4,
      (v) => {
        const cloned = cloneInputs(inputs);
        if (inputs.funnel.mode === 'funnel') {
          applyFunnelTargetCvr(cloned, inputs.funnel, v);
        } else {
          cloned.funnel.mode = 'direct';
          cloned.funnel.directPaidCvr = v;
        }
        return cloned;
      },
      ue.effectivePaidCvr
    );
    if (next) onChangeInputs(next);
  };

  const applyPrimaryR1Bound = () => {
    if (!rs.primarySkuId) return;
    const skuId = rs.primarySkuId;
    const sku = inputs.skus[skuId];
    const spec = getEffectiveRenewalSpec(sku);
    const next = pickVerifiedValue(rs.primarySkuR1Bound, 3, (v) => ({
      ...inputs,
      skus: {
        ...inputs.skus,
        [skuId]: spec.mode === 'power_law' ? { ...sku, powerLawAOverride: v } : { ...sku, r1: v },
      },
    }));
    if (next) onChangeInputs(next);
  };

  const roiMet = ue.targetWindowMetrics.netContributionRoi >= rs.targetNetRoi - 1e-9;
  const currentPrimaryR1 = rs.primarySkuId ? getEffectiveSkuR1(inputs.skus[rs.primarySkuId]) : null;

  return (
    <div className="space-y-4">
      {/* Interactive Target Lock Control Bar */}
      <div className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-slate-900 rounded-2xl p-5 text-white shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-200 bg-white/10 px-2.5 py-1 rounded-full">
              <Compass className="w-3.5 h-3.5" />
              反向锚定引擎 v3.0 (跨币种原币复验、有界可行区间、冻结基准与冷启动核验)
            </div>
            <h2 className="text-lg font-bold mt-2">
              锁定目标：D{rs.targetWindowDays} 纯买量净贡献 ROI 达到{' '}
              <span className="text-emerald-300 tabular-nums">{formatPercent(rs.targetNetRoi, 0)}</span>
            </h2>
            <p className="text-xs text-indigo-200/90 mt-1">
              采用区间扫描与安全方向取整，点击「一键代入试算」保证正向复算严格达到目标 ROI。
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 bg-white/10 backdrop-blur-xs rounded-xl p-3.5 border border-white/15 shrink-0">
            <div>
              <div className="text-[11px] text-indigo-200 mb-1">评估窗口 T</div>
              <div className="flex gap-1">
                {[30, 60, 90, 180, 365].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setTargetWindow(d)}
                    className={`px-2 py-1 text-xs font-semibold rounded-md transition-all ${
                      rs.targetWindowDays === d
                        ? 'bg-white text-indigo-900'
                        : 'bg-white/10 text-indigo-100 hover:bg-white/20'
                    }`}
                  >
                    D{d}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-48">
              <div className="flex justify-between text-[11px] text-indigo-200 mb-1">
                <span>目标净贡献 ROI</span>
                <span className="font-bold text-emerald-300 tabular-nums">
                  {formatPercent(rs.targetNetRoi, 0)}
                </span>
              </div>
              <input
                type="range"
                min={80}
                max={220}
                step={5}
                value={Math.round(rs.targetNetRoi * 100)}
                onChange={(e) => setTargetRoi(parseFloat(e.target.value) / 100)}
                className="w-full h-1.5 bg-indigo-400/40 rounded-lg cursor-pointer accent-emerald-400"
              />
              <div className="flex justify-between text-[10px] text-indigo-300 mt-0.5">
                <span>80%</span>
                <span>100% 打平</span>
                <span>150%</span>
                <span>220%</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3 Unit Economics Redline Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Card 1: Max Allowable CPI */}
        <div className="bg-white rounded-xl border border-slate-200/90 p-4 shadow-2xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600">红线 1 · 最大可承受 CPI</span>
              {roiMet ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" /> 当前安全
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">
                  <ShieldAlert className="w-3.5 h-3.5" /> 超出红线
                </span>
              )}
            </div>

            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {rs.maxAllowableCpiPaid !== null
                  ? (() => {
                      const mult = ccy === 'CNY' ? fx : 1;
                      const safe = floorSafeCpiCap(rs.maxAllowableCpiPaid * mult, 4);
                      return `${ccy === 'CNY' ? '¥' : '$'}${safe.value.toFixed(safe.decimals)}`;
                    })()
                  : '单安装净贡献 ≤ 0'}
              </span>
              <span className="text-xs text-slate-400">纯买量上限</span>
            </div>

            <div className="mt-3 space-y-1.5 text-xs bg-slate-50 rounded-lg p-2.5 tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-500">当前基准 CPI</span>
                <span className="font-semibold text-slate-800">
                  {formatMoney(inputs.acquisition.baseCpi, ccy, fx, {
                    decimals: inputs.acquisition.baseCpi < 0.1 ? 4 : 2,
                  })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">CPI 安全边际</span>
                <span
                  className={`font-bold ${
                    (rs.cpiHeadroomPercent ?? -1) >= 0 ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {rs.cpiHeadroomPercent !== null ? formatPercent(rs.cpiHeadroomPercent, 1, true) : '—'}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-200/70 pt-1.5">
                <span className="text-slate-500">稳态自然量摊薄后 CPI 上限</span>
                <span className="font-semibold text-indigo-700">
                  {rs.maxAllowableCpiBlended !== null
                    ? (() => {
                        const mult = ccy === 'CNY' ? fx : 1;
                        const safeB = floorSafeCpiCap(rs.maxAllowableCpiBlended * mult, 4);
                        return `${ccy === 'CNY' ? '¥' : '$'}${safeB.value.toFixed(safeB.decimals)}`;
                      })()
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={!canApplyMaxCpi}
            onClick={applyMaxCpi}
            className="mt-3 w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            {rs.maxAllowableCpiPaid !== null && rs.maxAllowableCpiPaid < 0.01
              ? '红线低于 $0.01 物理下限，不可代入'
              : maxCpiExceedsSystemCap
              ? '按系统合法上限 $10,000 代入试算'
              : '将 CPI 设为红线值试算 (自动正向验算)'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Card 2: Paid CVR Bound */}
        <div className="bg-white rounded-xl border border-slate-200/90 p-4 shadow-2xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600">
                {ue.hasEnabledSubSku ? '红线 2 · 付费转化率边界' : '红线 2 · PAYG 买包转化率边界'}
              </span>
              {roiMet ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" /> 当前达标
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">
                  <ShieldAlert className="w-3.5 h-3.5" /> 未达标
                </span>
              )}
            </div>

            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {formatSafeBoundHeadline(ue.hasEnabledSubSku ? rs.cvrBound : rs.paygCvrBound, 'percent', 2)}
              </span>
            </div>

            <div className="mt-3 space-y-1.5 text-xs bg-slate-50 rounded-lg p-2.5 tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-500">当前综合订阅率</span>
                <span className="font-semibold text-slate-800">{formatPercent(ue.effectivePaidCvr, 2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">
                  {inputs.funnel.mode === 'funnel' ? '倒推所需试用转付费率' : '转化富余 / 缺口'}
                </span>
                <span className="font-semibold text-indigo-700">
                  {inputs.funnel.mode === 'funnel'
                    ? formatSafeBoundHeadline(rs.trialToPaidBound, 'percent', 1)
                    : rs.cvrGapPercent !== null
                    ? formatPercent(rs.cvrGapPercent, 1, true)
                    : '—'}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 border-t border-slate-200/70 pt-1.5 leading-snug">
                {(ue.hasEnabledSubSku ? rs.cvrBound : rs.paygCvrBound).note}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={
              (ue.hasEnabledSubSku ? rs.cvrBound : rs.paygCvrBound).status === 'infeasible' ||
              (ue.hasEnabledSubSku ? rs.cvrBound : rs.paygCvrBound).status === 'always_feasible'
            }
            onClick={applyCvrBound}
            className="mt-3 w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            将付费率设为边界值试算
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Card 3: Primary SKU Renewal Bound (Non-monotonic capable!) */}
        <div className="bg-white rounded-xl border border-slate-200/90 p-4 shadow-2xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600">
                红线 3 · {rs.primarySkuName}首续区间
              </span>
              {roiMet ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" /> 当前达标
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                  <Target className="w-3.5 h-3.5" /> 需调续订/定价
                </span>
              )}
            </div>

            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-slate-900 tabular-nums">
                {formatSafeBoundHeadline(rs.primarySkuR1Bound, 'percent', 1)}
              </span>
            </div>

            <div className="mt-3 space-y-1.5 text-xs bg-slate-50 rounded-lg p-2.5 tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-500">当前 {rs.primarySkuName} 首续率</span>
                <span className="font-semibold text-slate-800">
                  {currentPrimaryR1 !== null ? formatPercent(currentPrimaryR1, 1) : '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">全 SKU 同步续订倍数区间</span>
                <span className="font-semibold text-indigo-700">
                  {formatSafeBoundHeadline(rs.renewalMultiplierBound, 'multiplier', 2)}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 border-t border-slate-200/70 pt-1.5 leading-snug">
                {rs.primarySkuR1Bound.note}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={
              !rs.primarySkuId ||
              rs.primarySkuR1Bound.status === 'infeasible' ||
              rs.primarySkuR1Bound.status === 'always_feasible'
            }
            onClick={applyPrimaryR1Bound}
            className="mt-3 w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 transition-colors"
          >
            <Zap className="w-3.5 h-3.5" />
            将主力首续设为门槛值试算
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Card 4: Complete-Cycle Mature Average Breakeven vs Sustained Calendar-Month L3 Verification */}
      <SectionCard
        title={`红线 4 · 成熟平均打平规模 & 逐自然月持续 L3 盈利检验 (${ue.matureMetrics.horizonMonths}月完整周期)`}
        subtitle="区分“长期平均月度打平”与“完整重复自然年每月持续 L3 盈利（含 30/31 天错配、试用延迟及年度阶梯切换）”"
      >
        {!rs.steadyState.canScaleToBreakeven ? (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 flex items-start gap-3">
            <AlertOctagon className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-rose-900">
                {rs.steadyState.infeasibleReason === 'positive_divergent_tail'
                  ? '留存曲线正发散：数学上不存在有限稳态放量解（请修正幂律衰减锚点）'
                  : rs.steadyState.infeasibleReason === 'negative_divergent_tail'
                  ? '留存曲线负发散：长期续订边际贡献为负，放量将导致持续亏损'
                  : rs.steadyState.infeasibleReason === 'exceeds_max_budget'
                  ? `理论打平预算超出 $10 亿合法上限：在系统合法预算域内无可行解`
                  : rs.steadyState.scaleBlockedByTierCap
                  ? '阶梯抽成受阻：放量突破年 $1M 切回标准费率后回报 ≤ 1，无法靠加预算打正'
                  : rs.steadyState.scaleBlockedByElasticity
                  ? '放量弹性受阻：扩大投放前边际利润即转负，无法靠加预算打正'
                  : `完整周期稳态必亏：成熟回报倍数仅为 ${rs.steadyState.matureBlendedReturnMultiple.toFixed(2)}x (≤ 1.00x)`}
              </div>
              <p className="text-xs text-rose-800 mt-1 leading-relaxed">
                {rs.steadyState.explanation}
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5">
                <div className="text-xs text-slate-500">每月需覆盖固定开支</div>
                <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">
                  {formatMoney(rs.steadyState.monthlyFixedBurden, ccy, fx, { compact: true })}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">研发人力 + 固定基建 + 常态 KOL</div>
              </div>

              <div className="rounded-xl bg-indigo-50/70 border border-indigo-200/70 p-3.5">
                <div className="text-xs text-indigo-700 font-medium">稳态打平最低月广告费 (精确可执行)</div>
                <div className="text-lg font-bold text-indigo-950 tabular-nums mt-1">
                  {(() => {
                    const disp = rs.steadyState.minMonthlyAdSpendSafeDisplayBudget;
                    const usdVal = rs.steadyState.minMonthlyAdSpendSafeCent ?? rs.steadyState.minMonthlyAdSpend ?? 0;
                    if (ccy === 'CNY' && disp) {
                      return disp.executable && disp.amount !== null
                        ? `¥${disp.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : `$${usdVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (原币执行)`;
                    }
                    return `$${usdVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                  })()}
                  <span className="text-xs font-normal text-indigo-700">/月</span>
                </div>
                <div className="text-[11px] text-indigo-700/80 mt-0.5 tabular-nums">
                  {ccy === 'CNY' && rs.steadyState.minMonthlyAdSpendSafeDisplayBudget && (
                    <span>
                      {rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.executable &&
                      rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.amount !== null
                        ? `精确执行 ¥${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.amount.toFixed(2)} ÷ ${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.fxRate} · 原币安全替代 $${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.usdAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : `原币安全执行 $${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.usdAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}{' '}
                      ·{' '}
                    </span>
                  )}
                  日均约 {formatMoney(rs.steadyState.minDailyAdSpend ?? 0, ccy, fx, { decimals: 2 })}/天 · 月买量{' '}
                  {formatNumber(rs.steadyState.minMonthlyPaidInstalls ?? 0, 0)} 安装
                </div>
                {ccy === 'CNY' && rs.steadyState.minMonthlyAdSpendSafeDisplayBudget?.note && (
                  <div className="text-[10px] text-indigo-700/90 mt-0.5">
                    {rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.note}
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/70 p-3.5">
                <div className="text-xs text-emerald-700 font-medium">稳态全经营打平在册会员池</div>
                <div className="text-xl font-bold text-emerald-950 tabular-nums mt-1">
                  {rs.steadyState.minActiveSubscribersFullBreakeven !== null
                    ? `${formatNumber(rs.steadyState.minActiveSubscribersFullBreakeven, 0)} 人`
                    : '—'}
                </div>
                <div className="text-[11px] text-emerald-700/80 mt-0.5 tabular-nums">
                  仅覆盖固定OPEX需 {rs.steadyState.minActiveSubscribersOpexOnly !== null ? formatNumber(rs.steadyState.minActiveSubscribersOpexOnly, 0) : '—'} 人（不含获客补充）
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5">
                <div className="text-xs text-slate-500">活跃会员月均净贡献 (人月加权)</div>
                <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">
                  {formatMoney(rs.steadyState.avgMonthlyContributionPerActiveSub, ccy, fx, { decimals: 2 })}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  成熟混合投入产出 {rs.steadyState.matureBlendedReturnMultiple.toFixed(2)}x
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
              {rs.steadyState.explanation}
            </p>
            <div
              className={`rounded-lg px-3 py-2 text-xs border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                rs.steadyState.sustainedCalendarL3Feasible
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <div className="flex items-start gap-2">
                {rs.steadyState.sustainedCalendarL3Feasible ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <span>
                  <strong>逐自然月持续 L3 复验：</strong>
                  {rs.steadyState.calendarL3Note}
                  {rs.steadyState.sustainedCalendarL3SafeDisplayBudget && ccy === 'CNY' && (
                    <span className="ml-1 font-semibold">
                      [{rs.steadyState.sustainedCalendarL3SafeDisplayBudget.executable &&
                      rs.steadyState.sustainedCalendarL3SafeDisplayBudget.amount !== null
                        ? `复验 CNY 执行额 ¥${rs.steadyState.sustainedCalendarL3SafeDisplayBudget.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/月`
                        : rs.steadyState.sustainedCalendarL3SafeDisplayBudget.note}]
                    </span>
                  )}
                </span>
              </div>
              {(rs.steadyState.sustainedCalendarL3SafeCentBudget ?? rs.steadyState.minMonthlyAdSpendSafeCent) !== null && (
                <button
                  type="button"
                  onClick={() => {
                    const targetDisp =
                      rs.steadyState.sustainedCalendarL3SafeDisplayBudget ??
                      rs.steadyState.minMonthlyAdSpendSafeDisplayBudget;
                    const targetUsd =
                      targetDisp?.executedUsdAmount ??
                      rs.steadyState.sustainedCalendarL3SafeCentBudget ??
                      rs.steadyState.minMonthlyAdSpendSafeCent ??
                      0;
                    const next = cloneInputs(inputs);
                    next.acquisition.monthlySpendSchedule = Array(24).fill(targetUsd);
                    next.acquisition.fixedRefSpend = rs.steadyState.referenceBaselineSpend;
                    onChangeInputs(next);
                  }}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-indigo-700 hover:bg-indigo-50 transition-colors"
                >
                  <Zap className="w-3 h-3" />
                  按推荐预算回填 (冻结基准 ${rs.steadyState.referenceBaselineSpend.toLocaleString('en-US', { maximumFractionDigits: 0 })})
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              <div
                className={`rounded-lg border px-3 py-2 flex items-start gap-2 ${
                  rs.steadyState.avgBudgetExecution.currentYearExecutable
                    ? 'bg-emerald-50/50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {rs.steadyState.avgBudgetExecution.currentYearExecutable ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <span>
                  <strong>平均预算首年核验：</strong>
                  {rs.steadyState.avgBudgetExecution.note}
                </span>
              </div>
              {rs.steadyState.calendarL3BudgetExecution.budgetUsd !== null && (
                <div
                  className={`rounded-lg border px-3 py-2 flex items-start gap-2 ${
                    rs.steadyState.calendarL3BudgetExecution.currentYearExecutable
                      ? 'bg-emerald-50/50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  {rs.steadyState.calendarL3BudgetExecution.currentYearExecutable ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <span>
                    <strong>逐月 L3 预算首年核验：</strong>
                    {rs.steadyState.calendarL3BudgetExecution.note}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </SectionCard>
    </div>
  );
};
