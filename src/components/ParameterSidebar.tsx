/** @jsxImportSource ../locale */
import React, { useState } from 'react';
import {
  buildSpendSchedule,
  CommissionMode,
  computeActiveSummaryPacksPerTx,
  computeEffectiveTokenCostPer1M,
  evaluateWeightedTokenPack,
  fitPowerLaw,
  getEffectivePaidCvr,
  getMonthlySpendAt,
  isInitialCapTriggered,
  ModelInputs,
  RenewalAnchor,
  SKU_ORDER,
  SkuConfig,
  SkuId,
  TaxMode,
  TokenPackTier,
  TokenUnitEconomicsSummary,
} from '../engine';
import { SliderInput } from './ControlField';
import { formatMoney, formatPercent } from '../utils/format';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Coins,
  Cpu,
  Filter,
  Layers,
  Target,
  TrendingUp,
  Wand2,
} from 'lucide-react';

interface ParameterSidebarProps {
  inputs: ModelInputs;
  onChange: (next: ModelInputs) => void;
  tokenSummary?: TokenUnitEconomicsSummary;
}

type SidebarTab = 'acq' | 'funnel' | 'sku' | 'token' | 'econ' | 'target';

export const ParameterSidebar: React.FC<ParameterSidebarProps> = ({ inputs, onChange, tokenSummary }) => {
  const [activeTab, setActiveTab] = useState<SidebarTab>('acq');
  const [showMonthlySchedule, setShowMonthlySchedule] = useState(false);
  const [expandedSku, setExpandedSku] = useState<SkuId>('weekly');

  const updateAcquisition = (patch: Partial<ModelInputs['acquisition']>) => {
    onChange({ ...inputs, acquisition: { ...inputs.acquisition, ...patch } });
  };

  const updateSpendRamp = (patch: Partial<ModelInputs['acquisition']['spendRampPreset']>) => {
    const nextPreset = { ...inputs.acquisition.spendRampPreset, ...patch };
    const nextSchedule = buildSpendSchedule(
      nextPreset.m1DailySpend,
      nextPreset.peakDailySpend,
      nextPreset.rampMonths,
      24
    );
    updateAcquisition({ spendRampPreset: nextPreset, monthlySpendSchedule: nextSchedule });
  };

  const updateFunnel = (patch: Partial<ModelInputs['funnel']>) => {
    onChange({ ...inputs, funnel: { ...inputs.funnel, ...patch } });
  };

  const updateSku = (id: SkuId, patch: Partial<SkuConfig>) => {
    onChange({
      ...inputs,
      skus: {
        ...inputs.skus,
        [id]: { ...inputs.skus[id], ...patch },
      },
    });
  };

  const updateTokenEconomy = (patch: Partial<ModelInputs['tokenEconomy']>) => {
    onChange({ ...inputs, tokenEconomy: { ...inputs.tokenEconomy, ...patch } });
  };

  const updateTokenPack = (index: number, patch: Partial<TokenPackTier>) => {
    const nextPacks = inputs.tokenEconomy.packs.map((p, i) => (i === index ? { ...p, ...patch } : p));
    updateTokenEconomy({ packs: nextPacks });
  };

  const updateEconomics = (patch: Partial<ModelInputs['economics']>) => {
    onChange({ ...inputs, economics: { ...inputs.economics, ...patch } });
  };

  const updateSecondary = (patch: Partial<ModelInputs['secondary']>) => {
    onChange({ ...inputs, secondary: { ...inputs.secondary, ...patch } });
  };

  const updateTargets = (patch: Partial<ModelInputs['targets']>) => {
    onChange({ ...inputs, targets: { ...inputs.targets, ...patch } });
  };

  const enabledMixSum = SKU_ORDER.reduce(
    (sum, id) => sum + (inputs.skus[id].enabled ? inputs.skus[id].mixPercent : 0),
    0
  );

  const normalizeSkuMix = () => {
    if (enabledMixSum <= 0) return;
    const nextSkus = { ...inputs.skus };
    let running = 0;
    const enabledIds = SKU_ORDER.filter((id) => inputs.skus[id].enabled);
    enabledIds.forEach((id, idx) => {
      if (idx === enabledIds.length - 1) {
        nextSkus[id] = { ...nextSkus[id], mixPercent: Math.max(0, Number((100 - running).toFixed(1))) };
      } else {
        const val = Number(((inputs.skus[id].mixPercent / enabledMixSum) * 100).toFixed(1));
        running += val;
        nextSkus[id] = { ...nextSkus[id], mixPercent: val };
      }
    });
    onChange({ ...inputs, skus: nextSkus });
  };

  const effectiveCvr = getEffectivePaidCvr(inputs.funnel, inputs.skus);
  const effTokenCost = computeEffectiveTokenCostPer1M(inputs.tokenEconomy);
  const initialCapTriggered = isInitialCapTriggered(inputs.economics);
  const hasRealSubDemand = effectiveCvr > 0;
  const hasRealPaygDemand = 1 - effectiveCvr > 0 && inputs.tokenEconomy.paygBuyerCvr > 0;
  const { summaryPacksPerTx } = computeActiveSummaryPacksPerTx(
    inputs.tokenEconomy,
    hasRealSubDemand,
    hasRealPaygDemand
  );
  const fallbackPackStats = evaluateWeightedTokenPack(
    inputs.tokenEconomy,
    inputs.economics,
    initialCapTriggered,
    summaryPacksPerTx
  );
  const displayPackBreakdowns = tokenSummary ? tokenSummary.packBreakdowns : fallbackPackStats.breakdowns;
  const displayHasLossMakingPack = tokenSummary
    ? tokenSummary.hasLossMakingPack
    : fallbackPackStats.breakdowns.some((b) => b.contributionProfit < -1e-9);
  const packMixSum = inputs.tokenEconomy.packs.reduce(
    (s, p) => s + (p.enabled ? p.mixPercent : 0),
    0
  );

  const tabs: Array<{ id: SidebarTab; label: string; icon: React.ReactNode; badge?: boolean }> = [
    { id: 'acq', label: '获客', icon: <TrendingUp className="w-3.5 h-3.5" /> },
    { id: 'funnel', label: '漏斗', icon: <Filter className="w-3.5 h-3.5" /> },
    { id: 'sku', label: 'SKU', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'token', label: 'Token', icon: <Cpu className="w-3.5 h-3.5" />, badge: inputs.tokenEconomy.enabled },
    { id: 'econ', label: '成本', icon: <Coins className="w-3.5 h-3.5" /> },
    { id: 'target', label: '目标', icon: <Target className="w-3.5 h-3.5" /> },
  ];

  const updateAnchor = (skuId: SkuId, index: number, patch: Partial<RenewalAnchor>) => {
    const sku = inputs.skus[skuId];
    const nextAnchors = sku.anchors.map((a, i) => (i === index ? { ...a, ...patch } : a));
    updateSku(skuId, { anchors: nextAnchors });
  };

  return (
    <aside className="w-full lg:w-[388px] xl:w-[408px] shrink-0 bg-white border-r border-slate-200/90 flex flex-col lg:h-[calc(100vh-57px)] lg:sticky lg:top-[57px]">
      {/* 6-Tab switcher */}
      <div className="grid grid-cols-6 border-b border-slate-200 bg-slate-50/80 p-1 gap-0.5 shrink-0">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveTab(tab.id)}
              className={`relative flex flex-col items-center justify-center py-1.5 px-0.5 rounded-lg text-[10px] font-medium transition-all ${
                active
                  ? 'bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200/80'
                  : 'text-slate-500 hover:text-slate-800 hover:bg-white/60'
              }`}
            >
              {tab.badge && (
                <span className="absolute top-1 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500" />
              )}
              {tab.icon}
              <span className="mt-0.5">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable parameter content */}
      <div key={activeTab} className="fields flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {activeTab === 'acq' && (
          <>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                买量成本与放量弹性 (参数以 USD 录入)
              </div>
              <SliderInput
                label="基准买量 CPI (USD)"
                value={inputs.acquisition.baseCpi}
                min={0.01}
                max={20}
                hardMax={10000}
                step={0.01}
                inputStep={0.0001}
                prefix="$"
                decimals={2}
                tooltip="首月基准规模下的付费买量单安装成本 (USD，合法区间 $0.01–$10,000)。"
                onChange={(v) => updateAcquisition({ baseCpi: v })}
              />
              <SliderInput
                label="放量 CPI 溢价 (每翻倍预算)"
                value={inputs.acquisition.scaleCpiElasticity}
                min={0}
                max={0.35}
                hardMax={1.0}
                step={0.01}
                displayMultiplier={100}
                decimals={0}
                unit="%"
                tooltip="预算相对 M1 基准每翻一倍，买量 CPI 自动上涨的比例（设为 0% 则 CPI 恒定）。"
                onChange={(v) => updateAcquisition({ scaleCpiElasticity: v })}
              />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                买量预算爬坡 (USD)
              </div>
              <SliderInput
                label="首月日消耗 (M1)"
                value={inputs.acquisition.spendRampPreset.m1DailySpend}
                min={0}
                max={15000}
                hardMax={200000}
                step={100}
                prefix="$"
                decimals={0}
                unit="/天"
                onChange={(v) => updateSpendRamp({ m1DailySpend: v })}
              />
              <SliderInput
                label="稳态峰值日消耗"
                value={inputs.acquisition.spendRampPreset.peakDailySpend}
                min={0}
                max={50000}
                hardMax={500000}
                step={200}
                prefix="$"
                decimals={0}
                unit="/天"
                onChange={(v) => updateSpendRamp({ peakDailySpend: v })}
              />
              <SliderInput
                label="预算爬坡月数"
                value={inputs.acquisition.spendRampPreset.rampMonths}
                min={1}
                max={18}
                hardMax={24}
                step={1}
                decimals={0}
                unit="个月"
                onChange={(v) => updateSpendRamp({ rampMonths: Math.round(v) })}
              />

              <button
                type="button"
                onClick={() => setShowMonthlySchedule((s) => !s)}
                className="w-full mt-2 flex items-center justify-between px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50/70 hover:bg-indigo-50 rounded-lg transition-colors"
              >
                <span>自定义逐月买量预算 (M1–M{inputs.horizonMonths})</span>
                {showMonthlySchedule ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {inputs.acquisition.fixedRefSpend !== undefined && inputs.acquisition.fixedRefSpend !== null && (
                <div className="mt-2 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-900 flex items-center justify-between gap-2">
                  <span>
                    已冻结放量弹性基准：<strong>${inputs.acquisition.fixedRefSpend.toLocaleString('en-US', { maximumFractionDigits: 2 })}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => updateAcquisition({ fixedRefSpend: undefined })}
                    className="text-[10px] font-semibold text-amber-800 underline hover:text-amber-950 shrink-0"
                  >
                    解除冻结
                  </button>
                </div>
              )}

              {showMonthlySchedule && (
                <div className="mt-2 grid grid-cols-3 gap-1.5 bg-slate-50 p-2 rounded-lg border border-slate-200/70">
                  {Array.from({ length: inputs.horizonMonths }, (_, i) => {
                    const rawMonthSpend = getMonthlySpendAt(inputs.acquisition.monthlySpendSchedule, i);
                    const roundedCent = Math.round(rawMonthSpend * 100) / 100;
                    // Preserve full executable precision (e.g. ¥7.27 ÷ 7.17 = 1.0139470013947001) without truncating to unsafe 2-decimal $1.01! (Fixes R13-P0-04 / T169!)
                    const exactInputValue =
                      Math.abs(rawMonthSpend - roundedCent) <= 1e-12 ? roundedCent : rawMonthSpend;
                    return (
                    <div key={i} className="flex flex-col">
                      <span className="text-[10px] text-slate-500">M{i + 1}</span>
                      <input
                        type="number"
                        step="any"
                        min={0}
                        max={1000000000}
                        value={exactInputValue}
                        onChange={(e) => {
                          const raw = parseFloat(e.target.value);
                          if (Number.isNaN(raw)) return;
                          const val = Math.max(0, Math.min(1000000000, raw));
                          const next = Array.from({ length: 24 }, (_, idx) =>
                            getMonthlySpendAt(inputs.acquisition.monthlySpendSchedule, idx)
                          );
                          next[i] = val;
                          updateAcquisition({ monthlySpendSchedule: next });
                        }}
                        className="w-full bg-white border border-slate-200 rounded px-1.5 py-1 text-[11px] font-medium tabular-nums outline-none focus:border-indigo-500"
                      />
                    </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                自然量 (Organic) 爬坡与质量
              </div>
              <SliderInput
                label="首月自然量占比"
                value={inputs.acquisition.organicShareStart}
                min={0}
                max={0.85}
                hardMax={0.85}
                step={0.01}
                displayMultiplier={100}
                decimals={0}
                unit="%"
                tooltip="M1 自然新增占总安装的比例（合法上限 85%）。"
                onChange={(v) => updateAcquisition({ organicShareStart: v })}
              />
              <SliderInput
                label="稳态自然量占比"
                value={inputs.acquisition.organicShareEnd}
                min={0}
                max={0.85}
                hardMax={0.85}
                step={0.01}
                displayMultiplier={100}
                decimals={0}
                unit="%"
                tooltip="品牌沉淀和 ASO 起量后的稳态自然量占比（上限 85%）。"
                onChange={(v) => updateAcquisition({ organicShareEnd: v })}
              />
              <SliderInput
                label="自然量爬坡月数"
                value={inputs.acquisition.organicRampMonths}
                min={1}
                max={24}
                hardMax={24}
                step={1}
                decimals={0}
                unit="个月"
                onChange={(v) => updateAcquisition({ organicRampMonths: Math.round(v) })}
              />
              <SliderInput
                label="自然量转化质量倍数"
                value={inputs.acquisition.organicQualityMultiplier}
                min={0.3}
                max={2.0}
                hardMax={3.0}
                step={0.05}
                decimals={2}
                unit="x"
                tooltip="自然量用户付费转化率相对买量用户的倍数。"
                onChange={(v) => updateAcquisition({ organicQualityMultiplier: v })}
              />
            </div>
          </>
        )}

        {activeTab === 'funnel' && (
          <>
            <div className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-3 flex items-center justify-between">
              <div>
                <div className="text-[11px] text-indigo-700 font-medium">综合订阅付费转化率</div>
                <div className="text-xl font-bold text-indigo-900 tabular-nums mt-0.5">
                  {formatPercent(effectiveCvr, 2)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-500">等效订阅 CPA</div>
                <div className="text-sm font-bold text-slate-800 tabular-nums">
                  {effectiveCvr > 0
                    ? formatMoney(inputs.acquisition.baseCpi / effectiveCvr, inputs.displayCurrency, inputs.fxRate, { decimals: 2 })
                    : '无订阅转化'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => updateFunnel({ mode: 'direct' })}
                className={`py-1.5 text-xs font-medium rounded-md transition-all ${
                  inputs.funnel.mode === 'direct'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                直接锚定付费率
              </button>
              <button
                type="button"
                onClick={() => updateFunnel({ mode: 'funnel' })}
                className={`py-1.5 text-xs font-medium rounded-md transition-all ${
                  inputs.funnel.mode === 'funnel'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                全漏斗拆分 (直购/试用分离)
              </button>
            </div>

            {inputs.funnel.mode === 'direct' ? (
              <>
                <SliderInput
                  label="安装→首单订阅付费率 (CVR)"
                  value={inputs.funnel.directPaidCvr}
                  min={0}
                  max={0.35}
                  hardMax={1.0}
                  step={0.001}
                  displayMultiplier={100}
                  decimals={2}
                  unit="%"
                  tooltip="新增安装中完成首次订阅扣款的比例。"
                  onChange={(v) => updateFunnel({ directPaidCvr: v })}
                />
                {inputs.funnel.trialDays > 0 && (
                  <SliderInput
                    compact
                    label="直填模式：免费试用开启率"
                    value={inputs.funnel.directModeTrialStartRate}
                    min={0}
                    max={0.6}
                    hardMax={1.0}
                    step={0.005}
                    displayMultiplier={100}
                    decimals={1}
                    unit="%"
                    tooltip="明确指定开启免费试用的安装占比（不低于付费率），用于精准核算试用期额外 Token 成本。"
                    onChange={(v) => updateFunnel({ directModeTrialStartRate: v })}
                  />
                )}
              </>
            ) : (
              <div className="space-y-1">
                <SliderInput
                  label="付费墙曝光率 (Install → Paywall)"
                  value={inputs.funnel.paywallViewRate}
                  min={0}
                  max={1.0}
                  hardMax={1.0}
                  step={0.01}
                  displayMultiplier={100}
                  decimals={0}
                  unit="%"
                  onChange={(v) => updateFunnel({ paywallViewRate: v })}
                />
                <SliderInput
                  label="免费试用开启率 (Paywall → Trial)"
                  value={inputs.funnel.trialStartRate}
                  min={0}
                  max={0.6}
                  hardMax={1.0}
                  step={0.005}
                  displayMultiplier={100}
                  decimals={1}
                  unit="%"
                  tooltip="试用用户将消耗试用期免费 Token 额度，并在第 N 天扣款。"
                  onChange={(v) => updateFunnel({ trialStartRate: v })}
                />
                <SliderInput
                  label="试用转付费率 (Trial → Paid)"
                  value={inputs.funnel.trialToPaidRate}
                  min={0}
                  max={0.9}
                  hardMax={1.0}
                  step={0.01}
                  displayMultiplier={100}
                  decimals={1}
                  unit="%"
                  onChange={(v) => updateFunnel({ trialToPaidRate: v })}
                />
                <SliderInput
                  label="跳过试用直购率 (D0 立即扣款)"
                  value={inputs.funnel.directBuyRate}
                  min={0}
                  max={0.25}
                  hardMax={1.0}
                  step={0.002}
                  displayMultiplier={100}
                  decimals={1}
                  unit="%"
                  tooltip="直购用户独立走 D0 当天扣款队列，不受免费试用天数延迟。"
                  onChange={(v) => updateFunnel({ directBuyRate: v })}
                />
              </div>
            )}

            <div className="border-t border-slate-100 pt-3">
              <div className="text-xs font-medium text-slate-700 mb-1.5">免费试用期 (试用用户首笔扣款延迟)</div>
              <div className="grid grid-cols-4 gap-1.5">
                {[0, 3, 7, 14].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => updateFunnel({ trialDays: d })}
                    className={`py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                      inputs.funnel.trialDays === d
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    {d === 0 ? '无试用' : `${d} 天`}
                  </button>
                ))}
              </div>
              <div className="mt-2">
                <SliderInput
                  label="放量转化率衰减 (每翻倍预算)"
                  value={inputs.funnel.scaleCvrDilution}
                  min={0}
                  max={0.25}
                  hardMax={0.5}
                  step={0.01}
                  displayMultiplier={100}
                  decimals={0}
                  unit="%"
                  onChange={(v) => updateFunnel({ scaleCvrDilution: v })}
                />
              </div>
            </div>
          </>
        )}

        {activeTab === 'sku' && (
          <>
            <div className="flex items-center justify-between bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
              <div>
                <span className="text-xs font-medium text-slate-600">已启用 SKU 占比合计：</span>
                <span
                  className={`text-xs font-bold tabular-nums ${
                    enabledMixSum === 0
                      ? 'text-slate-500'
                      : Math.abs(enabledMixSum - 100) < 0.5
                      ? 'text-emerald-600'
                      : 'text-amber-600'
                  }`}
                >
                  {enabledMixSum.toFixed(1)}%
                </span>
              </div>
              {enabledMixSum > 0 && Math.abs(enabledMixSum - 100) >= 0.5 && (
                <button
                  type="button"
                  onClick={normalizeSkuMix}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-indigo-600 text-white rounded-md hover:bg-indigo-700"
                >
                  <Wand2 className="w-3 h-3" />
                  归一化至100%
                </button>
              )}
            </div>
            {enabledMixSum === 0 && (
              <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-2.5 py-2">
                当前未启用任何订阅 SKU：模型将严格按 0 订阅收入运行（适合纯按量购买 Token 包或纯 IAA 业务）。
              </div>
            )}

            <div className="space-y-2">
              {SKU_ORDER.map((id) => {
                const sku = inputs.skus[id];
                const isOpen = expandedSku === id;
                const isRecurring = id !== 'lifetime';
                const fit = sku.renewalModel === 'power_law' ? fitPowerLaw(sku.anchors) : null;

                return (
                  <div
                    key={id}
                    className={`rounded-xl border transition-all ${
                      sku.enabled
                        ? 'border-slate-200 bg-white shadow-2xs'
                        : 'border-slate-100 bg-slate-50/60 opacity-75'
                    }`}
                  >
                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={sku.enabled}
                          onChange={(e) => updateSku(id, { enabled: e.target.checked })}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <button
                          type="button"
                          onClick={() => setExpandedSku(id)}
                          className="text-left min-w-0"
                        >
                          <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                            {sku.name}
                            {sku.enabled && (
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 tabular-nums">
                                ${sku.price} · {sku.mixPercent}%
                              </span>
                            )}
                          </div>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setExpandedSku(isOpen ? (id === 'weekly' ? 'annual' : 'weekly') : id)}
                        className="p-1 text-slate-400 hover:text-slate-700"
                      >
                        {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>

                    {isOpen && sku.enabled && (
                      <div className="px-3 pb-3 pt-1 border-t border-slate-100 space-y-1">
                        <SliderInput
                          compact
                          label="SKU 购买占比"
                          value={sku.mixPercent}
                          min={0}
                          max={100}
                          hardMax={100}
                          step={1}
                          decimals={0}
                          unit="%"
                          onChange={(v) => updateSku(id, { mixPercent: v })}
                        />
                        <SliderInput
                          compact
                          label="正常续订价格 (USD)"
                          value={sku.price}
                          min={0.99}
                          max={id === 'annual' || id === 'lifetime' ? 299.99 : 69.99}
                          hardMax={999.99}
                          step={0.5}
                          prefix="$"
                          decimals={2}
                          onChange={(v) =>
                            updateSku(id, {
                              price: v,
                              introPrice: sku.introPrice === sku.price ? v : sku.introPrice,
                            })
                          }
                        />
                        <SliderInput
                          compact
                          label="首期优惠价 Intro Offer (USD)"
                          value={sku.introPrice}
                          min={0.49}
                          max={id === 'annual' || id === 'lifetime' ? 299.99 : 69.99}
                          hardMax={999.99}
                          step={0.5}
                          prefix="$"
                          decimals={2}
                          onChange={(v) => updateSku(id, { introPrice: v })}
                        />

                        {isRecurring ? (
                          <div className="pt-2 border-t border-slate-100 mt-1">
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-[11px] font-medium text-slate-600">续订留存曲线模型</span>
                              <div className="flex bg-slate-100 rounded-md p-0.5 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => updateSku(id, { renewalModel: 'cliff_decay' })}
                                  className={`px-2 py-0.5 rounded font-medium ${
                                    sku.renewalModel === 'cliff_decay'
                                      ? 'bg-white text-indigo-700 shadow-2xs'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  首续+衰减
                                </button>
                                <button
                                  type="button"
                                  onClick={() => updateSku(id, { renewalModel: 'power_law' })}
                                  className={`px-2 py-0.5 rounded font-medium ${
                                    sku.renewalModel === 'power_law'
                                      ? 'bg-white text-indigo-700 shadow-2xs'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  幂函数拟合
                                </button>
                              </div>
                            </div>

                            {sku.renewalModel === 'cliff_decay' ? (
                              <>
                                <SliderInput
                                  compact
                                  label="首期续订率 S(1)"
                                  value={sku.r1}
                                  min={0}
                                  max={0.98}
                                  hardMax={1.0}
                                  step={0.01}
                                  displayMultiplier={100}
                                  decimals={0}
                                  unit="%"
                                  onChange={(v) => updateSku(id, { r1: v })}
                                />
                                <SliderInput
                                  compact
                                  label="后续每期留存系数"
                                  value={sku.decayRate}
                                  min={0}
                                  max={0.98}
                                  hardMax={0.995}
                                  step={0.01}
                                  displayMultiplier={100}
                                  decimals={0}
                                  unit="%"
                                  onChange={(v) => updateSku(id, { decayRate: v })}
                                />
                              </>
                            ) : (
                              <div className="bg-slate-50 rounded-lg p-2 space-y-1.5">
                                <div className="flex items-center justify-between text-[10px] text-slate-500">
                                  <span>
                                    拟合: S(k) = {fit?.a.toFixed(3)} · k^({fit?.b.toFixed(3)})
                                  </span>
                                  <span className="font-semibold text-indigo-600">
                                    R² = {fit?.rSquared !== null && fit ? fit.rSquared.toFixed(3) : 'N/A'}
                                  </span>
                                </div>
                                <div className="grid grid-cols-2 gap-1.5">
                                  {sku.anchors.map((a, idx) => (
                                    <div key={idx} className="flex items-center gap-1 bg-white px-2 py-1 rounded border border-slate-200">
                                      <span className="text-[10px] text-slate-400">第</span>
                                      <input
                                        type="number"
                                        min={1}
                                        max={10000}
                                        value={a.cycle}
                                        onChange={(e) =>
                                          updateAnchor(id, idx, {
                                            cycle: Math.min(10000, Math.max(1, parseInt(e.target.value, 10) || 1)),
                                          })
                                        }
                                        className="w-10 text-center text-[11px] font-semibold outline-none tabular-nums"
                                      />
                                      <span className="text-[10px] text-slate-400">期:</span>
                                      <input
                                        type="number"
                                        min={1}
                                        max={99}
                                        value={Math.round(a.retention * 100)}
                                        onChange={(e) =>
                                          updateAnchor(id, idx, {
                                            retention: Math.max(0.01, Math.min(0.99, (parseFloat(e.target.value) || 1) / 100)),
                                          })
                                        }
                                        className="w-10 text-right text-[11px] font-semibold text-indigo-700 outline-none tabular-nums"
                                      />
                                      <span className="text-[10px] text-slate-400">%</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <SliderInput
                            compact
                            label="终身用户有效服务月数"
                            value={inputs.economics.lifetimeActiveMonths}
                            min={3}
                            max={60}
                            hardMax={120}
                            step={1}
                            decimals={0}
                            unit="月"
                            tooltip="买断用户实际活跃并产生服务器/Token 成本的生命周期月数（不再硬编码 12 个月）。"
                            onChange={(v) => updateEconomics({ lifetimeActiveMonths: Math.round(v) })}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                其他附加变现 (非 Token 消耗品 / 混合 IAA)
              </div>
              <SliderInput
                compact
                label="非 Token 消耗品月均 ARPPU (USD)"
                value={inputs.secondary.consumableMonthlyArppu}
                min={0}
                max={25}
                hardMax={200}
                step={0.5}
                prefix="$"
                decimals={2}
                tooltip="如需建 AI Token 充值包，请直接在顶部切换到「Token」标签页配置完整算力与购包体系。"
                onChange={(v) => updateSecondary({ consumableMonthlyArppu: v })}
              />
              {inputs.secondary.consumableMonthlyArppu > 0 && (
                <SliderInput
                  compact
                  label="消耗品平均客单价 (计算单笔通道费)"
                  value={inputs.secondary.consumableAvgOrderValue}
                  min={0.99}
                  max={50}
                  hardMax={200}
                  step={0.5}
                  prefix="$"
                  decimals={2}
                  onChange={(v) => updateSecondary({ consumableAvgOrderValue: v })}
                />
              )}
              <SliderInput
                compact
                label="免费活跃用户月均 IAA 广告收入"
                value={inputs.secondary.freeUserIaaMonthlyArpu}
                min={0}
                max={2}
                hardMax={20}
                step={0.02}
                prefix="$"
                decimals={2}
                onChange={(v) => updateSecondary({ freeUserIaaMonthlyArpu: v })}
              />
              {inputs.secondary.freeUserIaaMonthlyArpu > 0 && (
                <SliderInput
                  compact
                  label="免费用户 IAA 平均活跃月数"
                  value={inputs.secondary.freeUserAvgActiveMonths}
                  min={0.25}
                  max={12}
                  hardMax={36}
                  step={0.25}
                  decimals={2}
                  unit="月"
                  onChange={(v) => updateSecondary({ freeUserAvgActiveMonths: v })}
                />
              )}
            </div>
          </>
        )}

        {activeTab === 'token' && (
          <>
            {/* Master Toggle */}
            <div className="bg-gradient-to-r from-indigo-50 to-slate-50 border border-indigo-200/80 rounded-xl p-3">
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <div>
                  <div className="text-xs font-bold text-indigo-950">启用 Token 算力成本与充值包 IAP</div>
                  <div className="text-[11px] text-indigo-700/80 mt-0.5">
                    核算单用户 Token API 账单、订阅增购包与按量付费 (PAYG)
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={inputs.tokenEconomy.enabled}
                  onChange={(e) => updateTokenEconomy({ enabled: e.target.checked })}
                  className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                />
              </label>

              {inputs.tokenEconomy.enabled && (
                <div className="mt-2.5 pt-2.5 border-t border-indigo-200/60 grid grid-cols-2 gap-2 text-xs tabular-nums">
                  <div>
                    <div className="text-[10px] text-indigo-700">综合每百万 Token 成本</div>
                    <div className="text-sm font-bold text-indigo-950">${effTokenCost.toFixed(3)} / 1M</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-indigo-700">订阅月均 Token 成本</div>
                    <div className="text-sm font-bold text-rose-700">
                      ${(inputs.tokenEconomy.subMonthlyTokensM * effTokenCost).toFixed(2)} / 月
                    </div>
                  </div>
                </div>
              )}
            </div>

            {inputs.tokenEconomy.enabled && (
              <>
                {/* 1. Unit API Cost */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      1. 底层 API / Token 单位成本
                    </span>
                    <div className="flex bg-slate-100 p-0.5 rounded-md text-[10px]">
                      <button
                        type="button"
                        onClick={() => updateTokenEconomy({ costInputMode: 'split' })}
                        className={`px-2 py-0.5 rounded font-medium ${
                          inputs.tokenEconomy.costInputMode === 'split'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-500'
                        }`}
                      >
                        输入/输出拆分
                      </button>
                      <button
                        type="button"
                        onClick={() => updateTokenEconomy({ costInputMode: 'blended' })}
                        className={`px-2 py-0.5 rounded font-medium ${
                          inputs.tokenEconomy.costInputMode === 'blended'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-500'
                        }`}
                      >
                        混合单价
                      </button>
                    </div>
                  </div>

                  {inputs.tokenEconomy.costInputMode === 'blended' ? (
                    <SliderInput
                      compact
                      label="综合每 1M Tokens API 成本"
                      value={inputs.tokenEconomy.blendedCostPer1MTokens}
                      min={0.05}
                      max={20}
                      hardMax={200}
                      step={0.05}
                      prefix="$"
                      decimals={2}
                      unit="/1M"
                      onChange={(v) => updateTokenEconomy({ blendedCostPer1MTokens: v })}
                    />
                  ) : (
                    <>
                      <SliderInput
                        compact
                        label="Input Token 单价 ($/1M)"
                        value={inputs.tokenEconomy.inputCostPer1MTokens}
                        min={0.05}
                        max={15}
                        hardMax={100}
                        step={0.05}
                        prefix="$"
                        decimals={2}
                        onChange={(v) => updateTokenEconomy({ inputCostPer1MTokens: v })}
                      />
                      <SliderInput
                        compact
                        label="Output Token 单价 ($/1M)"
                        value={inputs.tokenEconomy.outputCostPer1MTokens}
                        min={0.1}
                        max={40}
                        hardMax={300}
                        step={0.1}
                        prefix="$"
                        decimals={2}
                        onChange={(v) => updateTokenEconomy({ outputCostPer1MTokens: v })}
                      />
                      <SliderInput
                        compact
                        label="Output Token 占总消耗比例"
                        value={inputs.tokenEconomy.outputTokenShare}
                        min={0.05}
                        max={0.8}
                        hardMax={1.0}
                        step={0.01}
                        displayMultiplier={100}
                        decimals={0}
                        unit="%"
                        onChange={(v) => updateTokenEconomy({ outputTokenShare: v })}
                      />
                      <SliderInput
                        compact
                        label="Prompt Cache 命中率"
                        value={inputs.tokenEconomy.cacheHitRate}
                        min={0}
                        max={0.9}
                        hardMax={1.0}
                        step={0.05}
                        displayMultiplier={100}
                        decimals={0}
                        unit="%"
                        tooltip="命中缓存的 Input Token 享受 75% 折扣（大幅压低长上下文 AI 成本）。"
                        onChange={(v) => updateTokenEconomy({ cacheHitRate: v })}
                      />
                    </>
                  )}
                </div>

                {/* 2. Per-User Token Consumption */}
                <div className="border-t border-slate-100 pt-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    2. 单用户 Token 预计消耗 (COGS)
                  </div>
                  <SliderInput
                    compact
                    label="免费安装赠送额度 (K Tokens)"
                    value={inputs.tokenEconomy.freeInstallGrantTokensK}
                    min={0}
                    max={500}
                    hardMax={10000}
                    step={10}
                    decimals={0}
                    unit="K"
                    onChange={(v) => updateTokenEconomy({ freeInstallGrantTokensK: v })}
                  />
                  <SliderInput
                    compact
                    label="免费额度实际消耗率"
                    value={inputs.tokenEconomy.freeInstallUtilization}
                    min={0}
                    max={1}
                    hardMax={1}
                    step={0.05}
                    displayMultiplier={100}
                    decimals={0}
                    unit="%"
                    onChange={(v) => updateTokenEconomy({ freeInstallUtilization: v })}
                  />
                  <SliderInput
                    compact
                    label="免费试用用户额外消耗 (K Tokens)"
                    value={inputs.tokenEconomy.trialExtraTokensK}
                    min={0}
                    max={1000}
                    hardMax={20000}
                    step={10}
                    decimals={0}
                    unit="K"
                    tooltip="仅开启试用的用户产生，专门测算「白嫖试用薅算力」的隐性亏损。"
                    onChange={(v) => updateTokenEconomy({ trialExtraTokensK: v })}
                  />
                  <SliderInput
                    compact
                    label="活跃订阅用户月均消耗 (M Tokens)"
                    value={inputs.tokenEconomy.subMonthlyTokensM}
                    min={0}
                    max={15}
                    hardMax={200}
                    step={0.1}
                    inputStep="any"
                    decimals={2}
                    unit="M/月"
                    tooltip="每个在册活跃付费订阅会员每月实际用掉的套餐内 Token 数量（支持极小安全精度输入）。"
                    onChange={(v) => updateTokenEconomy({ subMonthlyTokensM: v })}
                  />
                </div>

                {/* 3. Token IAP Top-Up Packs */}
                <div className="border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      3. IAP Token 充值包体系 (多档位)
                    </span>
                    <label className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inputs.tokenEconomy.packsEnabled}
                        onChange={(e) => updateTokenEconomy({ packsEnabled: e.target.checked })}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span>开启购包</span>
                    </label>
                  </div>

                  {inputs.tokenEconomy.packsEnabled && (
                    <div className="space-y-2.5">
                      {displayHasLossMakingPack && (
                        <div className="rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-2 text-[11px] text-rose-800 flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
                          <span>警告：部分 Token 充值包在实际成交路径或跨档标准费率下扣抽成与 API 成本后毛利为负（卖一包亏一包），请提价或下调包内 Token 量！</span>
                        </div>
                      )}

                      {inputs.tokenEconomy.packs.map((pack, idx) => {
                        const bd = displayPackBreakdowns.find((b) => b.id === pack.id);
                        return (
                          <div key={pack.id} className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/50 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={pack.enabled}
                                  onChange={(e) => updateTokenPack(idx, { enabled: e.target.checked })}
                                  className="rounded text-indigo-600"
                                />
                                <span>{pack.name}</span>
                              </label>
                              {bd && (
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums ${
                                    bd.contributionProfit >= 0
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  毛利 ${bd.contributionProfit.toFixed(2)} ({formatPercent(bd.contributionMarginRate, 0)})
                                </span>
                              )}
                            </div>

                            {pack.enabled && (
                              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                                <div>
                                  <span className="text-[10px] text-slate-500">售价 ($)</span>
                                  <input
                                    type="number"
                                    min={0.99}
                                    step={0.5}
                                    value={pack.price}
                                    onChange={(e) => updateTokenPack(idx, { price: Math.max(0.5, parseFloat(e.target.value) || 0.99) })}
                                    className="w-full bg-white border border-slate-200 rounded px-1.5 py-1 font-semibold tabular-nums"
                                  />
                                </div>
                                <div>
                                  <span className="text-[10px] text-slate-500">含 Token (M)</span>
                                  <input
                                    type="number"
                                    min={0.1}
                                    step={0.5}
                                    value={pack.tokensM}
                                    onChange={(e) => updateTokenPack(idx, { tokensM: Math.max(0.05, parseFloat(e.target.value) || 0.5) })}
                                    className="w-full bg-white border border-slate-200 rounded px-1.5 py-1 font-semibold tabular-nums"
                                  />
                                </div>
                                <div>
                                  <span className="text-[10px] text-slate-500">占比 (%)</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step={5}
                                    value={pack.mixPercent}
                                    onChange={(e) => updateTokenPack(idx, { mixPercent: Math.max(0, Math.min(100, parseFloat(e.target.value) || 0)) })}
                                    className="w-full bg-white border border-slate-200 rounded px-1.5 py-1 font-semibold tabular-nums"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      <div className="text-[10px] text-slate-400 text-right tabular-nums">
                        充值包占比合计：{packMixSum.toFixed(0)}%（引擎自动归一化）
                      </div>

                      <SliderInput
                        compact
                        label="充值包实际核销率 (1-沉没利润)"
                        value={inputs.tokenEconomy.packUtilizationRate}
                        min={0.1}
                        max={1}
                        hardMax={1}
                        step={0.02}
                        displayMultiplier={100}
                        decimals={0}
                        unit="%"
                        tooltip="用户购买的 Token 实际用掉的比例（例如 80% 表示 20% 过期/沉淀为纯毛利 Breakage）。"
                        onChange={(v) => updateTokenEconomy({ packUtilizationRate: v })}
                      />
                      <SliderInput
                        compact
                        label="Token 充值包退款率"
                        value={inputs.tokenEconomy.packRefundRate}
                        min={0}
                        max={0.25}
                        hardMax={1}
                        step={0.005}
                        displayMultiplier={100}
                        decimals={1}
                        unit="%"
                        onChange={(v) => updateTokenEconomy({ packRefundRate: v })}
                      />
                      <SliderInput
                        compact
                        label="充值包预计消耗/履约天数"
                        value={inputs.tokenEconomy.packRecognitionDays}
                        min={1}
                        max={180}
                        hardMax={365}
                        step={5}
                        decimals={0}
                        unit="天"
                        tooltip="用于权责履约口径下同步摊销充值包净收入与 API 兑付成本。"
                        onChange={(v) => updateTokenEconomy({ packRecognitionDays: Math.round(v) })}
                      />
                      <SliderInput
                        compact
                        label="单笔结账包含包数 (合并支付)"
                        value={inputs.tokenEconomy.packsPerTransaction}
                        min={1}
                        max={10}
                        hardMax={50}
                        step={0.5}
                        decimals={1}
                        unit="包/笔"
                        tooltip="1.0 表示每包单独支付（Apple IAP 标准）；Web2App 支持一次买多包分摊 $0.30 固定手续费。"
                        onChange={(v) => updateTokenEconomy({ packsPerTransaction: v })}
                      />
                      <SliderInput
                        compact
                        label="PAYG 买家广告曝光保留率"
                        value={inputs.tokenEconomy.paygAdExposureRatio}
                        min={0}
                        max={1}
                        hardMax={1}
                        step={0.1}
                        displayMultiplier={100}
                        decimals={0}
                        unit="%"
                        tooltip="0% 表示 PAYG 买家免展示广告；100% 表示仍展示免费 IAA 广告。可在下方切换免广告生效时点。"
                        onChange={(v) => updateTokenEconomy({ paygAdExposureRatio: v })}
                      />
                      <div className="flex items-center justify-between gap-2 text-[11px] bg-slate-50 rounded-md px-2 py-1.5 border border-slate-200/70">
                        <span className="text-slate-600 font-medium">免广告生效时点</span>
                        <div className="flex rounded border border-slate-200 bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() => updateTokenEconomy({ paygAdFreeTiming: 'full_lifecycle' })}
                            className={`px-2 py-0.5 text-[10px] font-medium ${
                              (inputs.tokenEconomy.paygAdFreeTiming ?? 'full_lifecycle') === 'full_lifecycle'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            全周期
                          </button>
                          <button
                            type="button"
                            onClick={() => updateTokenEconomy({ paygAdFreeTiming: 'post_first_purchase' })}
                            className={`px-2 py-0.5 text-[10px] font-medium ${
                              inputs.tokenEconomy.paygAdFreeTiming === 'post_first_purchase'
                                ? 'bg-indigo-600 text-white'
                                : 'text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            首购后生效
                          </button>
                        </div>
                      </div>

                      <div className="border-t border-slate-100 pt-2">
                        <div className="text-[11px] font-semibold text-indigo-800 mb-1">路径 A：订阅会员月度增购</div>
                        <SliderInput
                          compact
                          label="订阅会员月均增购渗透率"
                          value={inputs.tokenEconomy.subTopUpMonthlyBuyRate}
                          min={0}
                          max={0.8}
                          hardMax={1}
                          step={0.01}
                          displayMultiplier={100}
                          decimals={0}
                          unit="%"
                          onChange={(v) => updateTokenEconomy({ subTopUpMonthlyBuyRate: v })}
                        />
                        <SliderInput
                          compact
                          label="增购会员月均购买包数"
                          value={inputs.tokenEconomy.subTopUpPacksPerBuyer}
                          min={0.5}
                          max={6}
                          hardMax={20}
                          step={0.1}
                          decimals={1}
                          unit="包/月"
                          onChange={(v) => updateTokenEconomy({ subTopUpPacksPerBuyer: v })}
                        />
                      </div>

                      <div className="border-t border-slate-100 pt-2">
                        <div className="text-[11px] font-semibold text-emerald-800 mb-1">路径 B：非订阅用户按量直购 (PAYG)</div>
                        <SliderInput
                          compact
                          label="非订阅用户按量买包转化率"
                          value={inputs.tokenEconomy.paygBuyerCvr}
                          min={0}
                          max={0.3}
                          hardMax={1}
                          step={0.005}
                          displayMultiplier={100}
                          decimals={1}
                          unit="%"
                          tooltip="不买订阅、直接按量购买 Token 包的非订阅用户占比（支持纯按量 App 测算）。"
                          onChange={(v) => updateTokenEconomy({ paygBuyerCvr: v })}
                        />
                        <SliderInput
                          compact
                          label="PAYG 首购平均包数 (D0)"
                          value={inputs.tokenEconomy.paygInitialPacks}
                          min={0.5}
                          max={5}
                          hardMax={20}
                          step={0.1}
                          decimals={1}
                          unit="包"
                          onChange={(v) => updateTokenEconomy({ paygInitialPacks: v })}
                        />
                        <SliderInput
                          compact
                          label="PAYG 次月复购留存率"
                          value={inputs.tokenEconomy.paygMonthlyRepeatRate}
                          min={0}
                          max={0.9}
                          hardMax={1}
                          step={0.02}
                          displayMultiplier={100}
                          decimals={0}
                          unit="%"
                          onChange={(v) => updateTokenEconomy({ paygMonthlyRepeatRate: v })}
                        />
                        <SliderInput
                          compact
                          label="PAYG 后续月复购衰减"
                          value={inputs.tokenEconomy.paygRepeatDecay}
                          min={0.1}
                          max={0.95}
                          hardMax={0.98}
                          step={0.02}
                          displayMultiplier={100}
                          decimals={0}
                          unit="%"
                          onChange={(v) => updateTokenEconomy({ paygRepeatDecay: v })}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {activeTab === 'econ' && (
          <>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                平台与支付费率（按结算单调整）
              </div>
              <div className="grid grid-cols-2 gap-1.5 mb-2">
                {(
                  [
                    { id: 'apple_standard', label: 'Apple 标准 30%' },
                    { id: 'apple_small_biz', label: 'Apple 中小 15%' },
                    { id: 'apple_cn', label: 'Apple 中国 25%/12%' },
                    { id: 'google_play', label: 'Google Play 15%' },
                    { id: 'web2app', label: 'Web2App (Stripe)' },
                    { id: 'custom', label: '自定义费率' },
                  ] as Array<{ id: CommissionMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => updateEconomics({ commissionMode: m.id })}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-all ${
                      inputs.economics.commissionMode === m.id
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {(inputs.economics.commissionMode === 'apple_standard' ||
                inputs.economics.commissionMode === 'apple_small_biz' ||
                inputs.economics.commissionMode === 'apple_cn' ||
                inputs.economics.commissionMode === 'custom') && (
                <label className="flex items-center gap-2 text-xs text-slate-600 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={inputs.economics.enableYear2FeeDrop}
                    onChange={(e) => updateEconomics({ enableYear2FeeDrop: e.target.checked })}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>连续订阅满 1 年后第 2 年抽成自动降档 (15%/12%)</span>
                </label>
              )}

              {(inputs.economics.commissionMode === 'apple_small_biz' ||
                inputs.economics.commissionMode === 'apple_cn' ||
                inputs.economics.commissionMode === 'google_play') && (
                <>
                  <label className="flex items-center gap-2 text-xs text-slate-600 py-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inputs.economics.enableSmallBizCap}
                      onChange={(e) => updateEconomics({ enableSmallBizCap: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>
                      {inputs.economics.commissionMode === 'google_play'
                        ? '非订阅内购/Token包超自然年 $1M 后跳 30%（订阅恒定 15%）'
                        : '自然年净收入超 $1M 触发当日边际跳回标准费率'}
                    </span>
                  </label>
                  {inputs.economics.commissionMode === 'apple_cn' && (
                    <label className="flex items-center gap-2 text-xs text-slate-600 py-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inputs.economics.appleCnPreferentialEligible}
                        onChange={(e) => updateEconomics({ appleCnPreferentialEligible: e.target.checked })}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span>符合中国区 12% 优惠资格（小型企业 / Mini Apps）</span>
                    </label>
                  )}
                  {(inputs.economics.commissionMode === 'apple_small_biz' ||
                    inputs.economics.commissionMode === 'apple_cn') && (
                    <label className="flex items-center gap-2 text-xs text-slate-600 py-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inputs.economics.priorYearQualifiedSmallBiz}
                        onChange={(e) => updateEconomics({ priorYearQualifiedSmallBiz: e.target.checked })}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span>上一自然年关联账号净收入 ≤ $1M（享有本年优惠资格）</span>
                    </label>
                  )}
                  {inputs.economics.enableSmallBizCap && (
                    <SliderInput
                      compact
                      label="本自然年上线前已累计净收入"
                      value={inputs.economics.priorCalendarYearProceeds}
                      min={0}
                      max={1000000}
                      hardMax={5000000}
                      step={50000}
                      prefix="$"
                      decimals={0}
                      tooltip="同一开发者账号组在本自然年 M1 前已累计的 Proceeds（严格超过 $1,000,000 后切换标准费率）。"
                      onChange={(v) => updateEconomics({ priorCalendarYearProceeds: v })}
                    />
                  )}
                </>
              )}

              {(inputs.economics.commissionMode === 'web2app' ||
                inputs.economics.commissionMode === 'custom') && (
                <>
                  <SliderInput
                    compact
                    label={
                      inputs.economics.commissionMode === 'web2app'
                        ? '支付通道费率 (退款不退且允许负净收入)'
                        : '自定义平台抽成率'
                    }
                    value={inputs.economics.customCommissionRate}
                    min={0}
                    max={0.4}
                    hardMax={0.6}
                    step={0.005}
                    displayMultiplier={100}
                    decimals={1}
                    unit="%"
                    onChange={(v) => updateEconomics({ customCommissionRate: v })}
                  />
                  {inputs.economics.commissionMode === 'web2app' && (
                    <SliderInput
                      compact
                      label="单笔固定手续费 (按实际交易笔数扣)"
                      value={inputs.economics.web2appFixedFee}
                      min={0}
                      max={1.5}
                      hardMax={5}
                      step={0.05}
                      prefix="$"
                      decimals={2}
                      onChange={(v) => updateEconomics({ web2appFixedFee: v })}
                    />
                  )}
                </>
              )}
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                税费口径与退款状态约束
              </div>
              <div className="grid grid-cols-3 gap-1 mb-2">
                {(
                  [
                    { id: 'tax_inclusive', label: '价内税 (VAT)' },
                    { id: 'tax_exclusive', label: '价外加税' },
                    { id: 'effective_deduction', label: '综合扣减率' },
                  ] as Array<{ id: TaxMode; label: string }>
                ).map((tm) => (
                  <button
                    key={tm.id}
                    type="button"
                    onClick={() => updateEconomics({ taxMode: tm.id })}
                    className={`py-1 px-1.5 rounded-md text-[10px] font-medium border ${
                      inputs.economics.taxMode === tm.id
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {tm.label}
                  </button>
                ))}
              </div>

              <SliderInput
                compact
                label="税率 (Tax / VAT)"
                value={inputs.economics.taxRate}
                min={0}
                max={0.25}
                hardMax={0.5}
                step={0.005}
                displayMultiplier={100}
                decimals={1}
                unit="%"
                tooltip="价内税模式严格按 P(1-r)·t/(1+t) 扣除 VAT，确保不低估净收入。"
                onChange={(v) => updateEconomics({ taxRate: v })}
              />
              <SliderInput
                compact
                label="首单退款率"
                value={inputs.economics.initialRefundRate}
                min={0}
                max={0.30}
                hardMax={1.0}
                step={0.005}
                displayMultiplier={100}
                decimals={1}
                unit="%"
                onChange={(v) => updateEconomics({ initialRefundRate: v })}
              />
              <SliderInput
                compact
                label="续订退款率"
                value={inputs.economics.renewalRefundRate}
                min={0}
                max={0.30}
                hardMax={1.0}
                step={0.005}
                displayMultiplier={100}
                decimals={1}
                unit="%"
                onChange={(v) => updateEconomics({ renewalRefundRate: v })}
              />
              <SliderInput
                compact
                label="年包退款额外上浮"
                value={inputs.economics.annualRefundUplift}
                min={0}
                max={0.15}
                hardMax={0.5}
                step={0.005}
                displayMultiplier={100}
                decimals={1}
                unit="%"
                onChange={(v) => updateEconomics({ annualRefundUplift: v })}
              />
              <SliderInput
                compact
                label="退款导致撤销续订概率 (q)"
                value={inputs.economics.refundRevokesSubscriptionRate}
                min={0}
                max={1.0}
                hardMax={1.0}
                step={0.05}
                displayMultiplier={100}
                decimals={0}
                unit="%"
                tooltip="100% 表示退款用户自动丧失后续续订资格，杜绝退款用户复活虚增收入。"
                onChange={(v) => updateEconomics({ refundRevokesSubscriptionRate: v })}
              />
              <SliderInput
                compact
                label="退款前已消耗服务/算力比例"
                value={inputs.economics.refundServiceUsageRatio}
                min={0}
                max={1.0}
                hardMax={1.0}
                step={0.05}
                displayMultiplier={100}
                decimals={0}
                unit="%"
                tooltip="退款用户在发起退款前已经消耗的当期服务/AI Token 成本比例。"
                onChange={(v) => updateEconomics({ refundServiceUsageRatio: v })}
              />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                非 Token 变动 COGS (服务器/带宽/短信)
              </div>
              <SliderInput
                compact
                label="单安装基础变动成本"
                value={inputs.economics.freeUserCogsPerInstall}
                min={0}
                max={2}
                hardMax={20}
                step={0.01}
                prefix="$"
                decimals={2}
                onChange={(v) => updateEconomics({ freeUserCogsPerInstall: v })}
              />
              <SliderInput
                compact
                label="活跃订阅月基础变动成本"
                value={inputs.economics.paidSubMonthlyCogs}
                min={0}
                max={15}
                hardMax={200}
                step={0.05}
                prefix="$"
                decimals={2}
                unit="/月"
                onChange={(v) => updateEconomics({ paidSubMonthlyCogs: v })}
              />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                非买量营销与固定 OPEX (USD)
              </div>
              <SliderInput
                compact
                label="月度研发/运营团队人力"
                value={inputs.economics.monthlyPayroll}
                min={0}
                max={300000}
                hardMax={5000000}
                step={2500}
                prefix="$"
                decimals={0}
                unit="/月"
                onChange={(v) => updateEconomics({ monthlyPayroll: v })}
              />
              <SliderInput
                compact
                label="月度固定云/SaaS/顾问费"
                value={inputs.economics.monthlyFixedInfra}
                min={0}
                max={50000}
                hardMax={1000000}
                step={500}
                prefix="$"
                decimals={0}
                unit="/月"
                onChange={(v) => updateEconomics({ monthlyFixedInfra: v })}
              />
              <SliderInput
                compact
                label="上线前沉没研发成本 (计入 L4)"
                value={inputs.economics.preLaunchSunkCost}
                min={0}
                max={1000000}
                hardMax={20000000}
                step={10000}
                prefix="$"
                decimals={0}
                onChange={(v) => updateEconomics({ preLaunchSunkCost: v })}
              />
              <SliderInput
                compact
                label="素材制作 + 代理费 (占广告费)"
                value={inputs.economics.creativeAgencyPercent}
                min={0}
                max={0.25}
                hardMax={0.6}
                step={0.01}
                displayMultiplier={100}
                decimals={0}
                unit="%"
                onChange={(v) => updateEconomics({ creativeAgencyPercent: v })}
              />
              <SliderInput
                compact
                label="月度常态 KOL / PR 预算"
                value={inputs.economics.monthlyKolBudget}
                min={0}
                max={50000}
                hardMax={1000000}
                step={1000}
                prefix="$"
                decimals={0}
                onChange={(v) => updateEconomics({ monthlyKolBudget: v })}
              />
              <SliderInput
                compact
                label="首月冷启动 KOL 额外加投"
                value={inputs.economics.launchKolBudget}
                min={0}
                max={100000}
                hardMax={2000000}
                step={1000}
                prefix="$"
                decimals={0}
                onChange={(v) => updateEconomics({ launchKolBudget: v })}
              />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                日级现金流结算账期 (精准捕捉月内垫资谷值)
              </div>
              <SliderInput
                compact
                label="应用商店/支付回款账期"
                value={inputs.economics.storePayoutLagDays}
                min={0}
                max={60}
                hardMax={120}
                step={5}
                decimals={0}
                unit="天"
                onChange={(v) => updateEconomics({ storePayoutLagDays: Math.round(v) })}
              />
              <SliderInput
                compact
                label="广告平台付款账期"
                value={inputs.economics.adPaymentLagDays}
                min={0}
                max={45}
                hardMax={90}
                step={5}
                decimals={0}
                unit="天"
                onChange={(v) => updateEconomics({ adPaymentLagDays: Math.round(v) })}
              />
              {inputs.secondary.freeUserIaaMonthlyArpu > 0 && (
                <SliderInput
                  compact
                  label="IAA 广告联盟回款账期"
                  value={inputs.economics.iaaPayoutLagDays}
                  min={0}
                  max={60}
                  hardMax={120}
                  step={5}
                  decimals={0}
                  unit="天"
                  onChange={(v) => updateEconomics({ iaaPayoutLagDays: Math.round(v) })}
                />
              )}
            </div>
          </>
        )}

        {activeTab === 'target' && (
          <>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                核心评估与反向倒推锚点
              </div>
              <div className="text-xs font-medium text-slate-700 mb-1.5">ROI 评估窗口 (T)</div>
              <div className="grid grid-cols-5 gap-1 mb-3">
                {[30, 60, 90, 180, 365].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => updateTargets({ evaluationWindowDays: d })}
                    className={`py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                      inputs.targets.evaluationWindowDays === d
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    D{d}
                  </button>
                ))}
              </div>

              <SliderInput
                label={`目标 D${inputs.targets.evaluationWindowDays} 净贡献 ROI`}
                value={inputs.targets.targetNetRoi}
                min={0.8}
                max={2.5}
                hardMax={5.0}
                step={0.05}
                displayMultiplier={100}
                decimals={0}
                unit="%"
                onChange={(v) => updateTargets({ targetNetRoi: v })}
              />
              <SliderInput
                label="目标买量回本周期 (Payback)"
                value={inputs.targets.targetPaybackDays}
                min={7}
                max={365}
                hardMax={730}
                step={5}
                decimals={0}
                unit="天"
                tooltip="用于诊断 L1 回本速度是否达到团队现金流纪律要求。"
                onChange={(v) => updateTargets({ targetPaybackDays: Math.round(v) })}
              />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-xs font-medium text-slate-700 mb-1.5">财务预测周期</div>
              <div className="grid grid-cols-3 gap-1.5 mb-3">
                {([12, 18, 24] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChange({ ...inputs, horizonMonths: m })}
                    className={`py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                      inputs.horizonMonths === m
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                    }`}
                  >
                    {m} 个月
                  </button>
                ))}
              </div>

              <SliderInput
                label="成熟稳态 LTV 精算截断月数"
                value={inputs.economics.matureLtvHorizonMonths}
                min={12}
                max={60}
                hardMax={120}
                step={6}
                decimals={0}
                unit="月"
                tooltip="用于反向倒推稳态规模时计算完整计费周期的成熟 LTV（确保幂函数尾部收敛且成本完全匹配）。"
                onChange={(v) => updateEconomics({ matureLtvHorizonMonths: Math.round(v) })}
              />

              <SliderInput
                label="美元兑人民币参考汇率 (CNY/USD)"
                value={inputs.fxRate}
                min={6.0}
                max={8.5}
                hardMax={15}
                step={0.01}
                decimals={2}
                onChange={(v) => onChange({ ...inputs, fxRate: v })}
              />
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
