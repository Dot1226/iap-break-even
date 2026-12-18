/** @jsxImportSource ../locale */
import React from 'react';
import {
  floorSafeCpiCap,
  floorSafeTokenLimit,
  formatSafeBoundHeadline,
  ModelInputs,
  ModelOutput,
} from '../engine';
import { formatMoney, formatPercent } from '../utils/format';
import { AlertTriangle, CheckCircle2, Wallet, XCircle } from 'lucide-react';

interface BreakevenBannerProps {
  inputs: ModelInputs;
  output: ModelOutput;
}

export const BreakevenBanner: React.FC<BreakevenBannerProps> = ({ inputs, output }) => {
  const { ladder, totals, reverseSeek, unitEconomics } = output;
  const ccy = inputs.displayCurrency;
  const fx = inputs.fxRate;

  const stages = [
    {
      code: 'L1',
      title: '单客回报',
      passed: ladder.l1UnitEconomics.passed,
      headline: ladder.l1UnitEconomics.valueText,
      sublabel: ladder.l1UnitEconomics.paybackRelapsed
        ? '回本后再次跌破 100%'
        : ladder.l1UnitEconomics.metricLabel,
      detail: ladder.l1UnitEconomics.detail,
    },
    {
      code: 'L2',
      title: '投放毛利',
      passed: ladder.l2ContributionMargin.passed,
      headline:
        ladder.l2ContributionMargin.sustainedMonth !== null
          ? `M${ladder.l2ContributionMargin.sustainedMonth} 持续打正`
          : ladder.l2ContributionMargin.firstMonth !== null
          ? '期末回落亏损'
          : '未打正',
      sublabel: `峰值月毛利 ${formatMoney(ladder.l2ContributionMargin.peakMonthlyValue, ccy, fx, { compact: true })}`,
      detail: ladder.l2ContributionMargin.detail,
    },
    {
      code: 'L3',
      title: '单月经营',
      passed: ladder.l3MonthlyOperatingProfit.passed,
      headline:
        ladder.l3MonthlyOperatingProfit.passed && ladder.l3MonthlyOperatingProfit.sustainedMonth !== null
          ? `M${ladder.l3MonthlyOperatingProfit.sustainedMonth} 盈利`
          : '未持续盈利',
      sublabel: `权责期末 ${formatMoney(ladder.l3MonthlyOperatingProfit.lastMonthRecognizedValue, ccy, fx, { compact: true, signed: true })}`,
      detail: ladder.l3MonthlyOperatingProfit.detail,
    },
    {
      code: 'L4',
      title: '累计回本',
      passed: ladder.l4CumulativeAndCashflow.passed,
      headline: ladder.l4CumulativeAndCashflow.passed
        ? ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth !== null
          ? `M${ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth} 回本`
          : '期外结清回本'
        : '尚未回本',
      sublabel: `期末累计 ${formatMoney(totals.endingCumulativeProfit, ccy, fx, { compact: true, signed: true })}`,
      detail: ladder.l4CumulativeAndCashflow.detail,
    },
  ];

  // Smart diagnostic verdict prioritizing Token inversion, L1 red light, L3 scale, or L4 cashflow
  let verdictTone: 'emerald' | 'amber' | 'rose' = 'emerald';
  let verdictText = '';

  const te = unitEconomics.tokenSummary;
  const effTokenLimitM = te.maxSafeSubMonthlyTokensEffectiveM ?? te.maxSafeSubMonthlyTokensPureM;
  const effTokenStatus = te.effectiveSafetyStatus ?? te.pureSafetyStatus;
  const isStdTierEffective =
    te.standardTierCapTriggeredInHorizon ||
    te.effectiveAppliedTier === 'standard' ||
    te.effectiveAppliedTier === 'mixed_cap_crossed';
  const effTokenLabel = isStdTierEffective ? '生效标准档($1M+)纯订阅安全线' : '纯订阅安全线';
  const tokenOverburn =
    te.enabled &&
    (effTokenStatus === 'already_negative' ||
      (effTokenLimitM !== null && inputs.tokenEconomy.subMonthlyTokensM > effTokenLimitM));
  const safeEffTok = effTokenLimitM !== null ? floorSafeTokenLimit(effTokenLimitM) : null;

  if (!ladder.hasBusinessActivity) {
    verdictTone = 'amber';
    verdictText = '当前尚无经营活动（广告预算与新增安装为 0），请在「获客」面板配置买量预算启动商业测算。';
  } else if (te.enabled && te.hasLossMakingPack) {
    verdictTone = 'rose';
    verdictText = `Token 包定价倒挂预警：存在扣除抽成与 API 成本后毛利为负的 Token 充值包（卖一包亏一包），请前往「Token」面板上调包售价或下调包内 Token 额度。`;
  } else if (!ladder.l1UnitEconomics.passed) {
    verdictTone = 'rose';
    const maxCpiText =
      reverseSeek.maxAllowableCpiPaid !== null
        ? (() => {
            const mult = ccy === 'CNY' ? fx : 1;
            const safe = floorSafeCpiCap(reverseSeek.maxAllowableCpiPaid * mult, 4);
            return `${ccy === 'CNY' ? '¥' : '$'}${safe.value.toFixed(safe.decimals)}`;
          })()
        : '—';
    const minCvrText = formatSafeBoundHeadline(
      unitEconomics.hasEnabledSubSku ? reverseSeek.cvrBound : reverseSeek.paygCvrBound,
      'percent',
      2
    );
    const cpiNote = reverseSeek.maxAllowableCpiPaid === null || reverseSeek.maxAllowableCpiPaid < 0.01
      ? '当前参数下，单靠降低 CPI 无法达标' : `CPI 上限为 ${maxCpiText}`;
    const buyerLabel = unitEconomics.hasEnabledSubSku ? '订阅转化率' : '按量购买率';
    const tokenNote = tokenOverburn && safeEffTok
      ? ` 订阅月均消耗 ${inputs.tokenEconomy.subMonthlyTokensM}M，超出${effTokenLabel} ${safeEffTok.value.toFixed(safeEffTok.decimals)}M。` : '';
    verdictText = `D${inputs.targets.evaluationWindowDays} 纯买量净贡献 ROI 为 ${formatPercent(unitEconomics.targetWindowMetrics.netContributionRoi)}。${tokenNote} 按目标 ${formatPercent(inputs.targets.targetNetRoi, 2)} 分别倒推，${cpiNote}，${buyerLabel}${minCvrText}。`;
  } else if (tokenOverburn) {
    verdictTone = 'rose';
    verdictText = `Token 算力超限预警：当前订阅月均消耗 ${inputs.tokenEconomy.subMonthlyTokensM}M Tokens 已超出${effTokenLabel} ${safeEffTok ? `${safeEffTok.value.toFixed(safeEffTok.decimals)}M` : '0.00M'}${te.standardTierCapTriggeredInHorizon ? '（模拟期内已突破年 $1M 跨入标准抽成档，全履约口径将出现订阅倒挂亏损）' : ''}，请立即下调单客 Token 配额或上调订阅价格。`;
  } else if (!ladder.l3MonthlyOperatingProfit.passed) {
    verdictTone = 'amber';
    // NEVER use compact formatting (e.g. ¥7.6万) on actionable budget recommendations! (Fixes R13-P0-04 / T169!)
    const recDisp =
      reverseSeek.steadyState.sustainedCalendarL3SafeDisplayBudget ??
      reverseSeek.steadyState.minMonthlyAdSpendSafeDisplayBudget;
    const recUsd =
      reverseSeek.steadyState.sustainedCalendarL3SafeCentBudget ??
      reverseSeek.steadyState.minMonthlyAdSpendSafeCent ??
      reverseSeek.steadyState.minMonthlyAdSpend;
    const needSpend =
      recDisp !== null
        ? ccy === 'CNY'
          ? recDisp.executable && recDisp.amount !== null
            ? `¥${recDisp.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/月`
            : `$${recDisp.usdAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/月 (原币执行)`
          : `$${recDisp.usdAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/月`
        : recUsd !== null
        ? `${ccy === 'CNY' ? '¥' : '$'}${(ccy === 'CNY' ? recUsd * fx : recUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/月`
        : reverseSeek.steadyState.scaleBlockedByElasticity
        ? '受放量溢价阻塞'
        : '完整周期回报 ≤ 1 无法靠放量覆盖';
    verdictText = `单客 L1 已达标，但当前规模尚未实现持续月度经营盈利（L3）。完整成熟周期精算下所需稳态月广告费为 ${needSpend}（固定月开支 ${formatMoney(reverseSeek.steadyState.monthlyFixedBurden, ccy, fx, { compact: true })}）。`;
  } else if (!ladder.l4CumulativeAndCashflow.passed) {
    verdictTone = 'amber';
    verdictText = `单月已转正（M${ladder.l3MonthlyOperatingProfit.sustainedMonth}），但${inputs.horizonMonths} 个月内尚未满足全部回本条件（期末累计 ${formatMoney(totals.endingCumulativeProfit, ccy, fx, { compact: true, signed: true })}，结清应收尾款后现金 ${formatMoney(totals.postHorizonSettledCash, ccy, fx, { compact: true, signed: true })}）。`;
  } else if (!ladder.l2ContributionMargin.passed) {
    verdictTone = 'amber';
    verdictText = ladder.l2ContributionMargin.detail;
  } else {
    verdictTone = 'emerald';
    verdictText = `四项回本条件均已达到。纯买量 D${unitEconomics.paidPaybackDay ?? '?'} 持续回本，M${ladder.l3MonthlyOperatingProfit.sustainedMonth} 起单月持续盈利，${ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth !== null ? `M${ladder.l4CumulativeAndCashflow.l4CompletePaybackMonth} 利润与现金双回本` : '期外结清双回本'}；上线后新增最大垫资需求 ${formatMoney(ladder.l4CumulativeAndCashflow.newFundingNeededPostLaunch, ccy, fx, { compact: true })}（完整履约资金峰值 ${formatMoney(totals.fullObligationPeakCashBurn, ccy, fx, { compact: true })}，谷值 D${totals.fullObligationPeakCashBurnDay}）。`;
  }

  const l1 = ladder.l1UnitEconomics;
  const roiMet = l1.roiAtTarget >= inputs.targets.targetNetRoi;
  if (verdictTone === 'emerald' && (!roiMet || !l1.meetsPaybackTarget)) {
    verdictTone = 'amber';
    verdictText = '四项打平条件已满足，仍有自定目标未达到。' +
      (!roiMet ? ` 目标净贡献 ROI 为 ${formatPercent(inputs.targets.targetNetRoi, 2)}。` : '') +
      (!l1.meetsPaybackTarget ? ` 目标回本期为 ${inputs.targets.targetPaybackDays} 天。` : '');
  }
  return (
    <section className="diagnosis" aria-label="回本诊断">
      <div className="stages">
        {stages.map(st => (
          <div key={st.code} title={st.detail}>
            <span>{st.passed ? <CheckCircle2 size={16} className="pass" aria-label="达标"/> :
              <XCircle size={16} className="fail" aria-label="未达标"/>}{st.code} · {st.title}</span>
            <strong>{st.headline}</strong>
            <small>{st.sublabel}</small>
          </div>
        ))}
        <div title={`含沉没成本，上线后新增资金缺口 ${formatMoney(ladder.l4CumulativeAndCashflow.newFundingNeededPostLaunch, ccy, fx)}`}>
          <span><Wallet size={16}/>垫资峰值</span>
          <strong>{formatMoney(totals.peakCashBurn, ccy, fx, { compact: true })}</strong>
          <small>第 {totals.peakCashBurnDay} 天 · 账期 {inputs.economics.storePayoutLagDays} 天</small>
        </div>
      </div>
      <details className="criteria">
        <summary>查看回本依据与目标进度</summary>
        {stages.map(st => <p key={st.code}><b>{st.code} · {st.title}</b>　{st.detail}</p>)}
        <p>完整履约资金峰值 {formatMoney(totals.fullObligationPeakCashBurn,ccy,fx)}，扣除前期投入后还需准备 {formatMoney(ladder.l4CumulativeAndCashflow.newFundingNeededPostLaunch,ccy,fx)}。履约后累计净利 {formatMoney(totals.postFulfillmentCumulativeProfit,ccy,fx)}。</p>
        {ladder.hasBusinessActivity && <p>单客打平以 100% 为基准。自定 ROI 目标 {formatPercent(inputs.targets.targetNetRoi,2)}（{roiMet ? '已达标' : '未达标'}），回本目标 {inputs.targets.targetPaybackDays} 天（{l1.meetsPaybackTarget ? '已达标' : '未达标'}）。</p>}
      </details>
      <div className={'verdict ' + verdictTone}>
        {verdictTone === 'emerald' ? <CheckCircle2 size={18}/> : <AlertTriangle size={18}/>}
        <p>{verdictText}</p>
      </div>
    </section>
  );
};
