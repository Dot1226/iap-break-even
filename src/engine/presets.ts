import { ModelInputs, SkuConfig, SkuId, TokenEconomyConfig, TokenPackTier } from './types';

export const CANONICAL_DAYS_PER_MONTH = 365 / 12; // 30.4166666667
export const MAX_MONTHLY_AD_SPEND = 1_000_000_000;

/**
 * Shared canonical spend schedule reader used across cohortModel, presets, solver, UI & Excel! (Fixes R6-P0-07 / T50!)
 * For short arrays (length 1..23), carries forward the final configured month's budget consistently everywhere.
 */
export function getMonthlySpendAt(schedule: number[], monthIndex: number): number {
  if (!Array.isArray(schedule) || schedule.length === 0) return 0;
  return schedule[monthIndex] ?? schedule[schedule.length - 1] ?? 0;
}

export function buildSpendSchedule(
  m1DailySpend: number,
  peakDailySpend: number,
  rampMonths: number,
  months = 24
): number[] {
  const clampedRamp = Math.max(1, Math.min(months, Math.round(rampMonths)));
  const schedule: number[] = [];
  for (let m = 0; m < months; m++) {
    const progress = clampedRamp <= 1 ? 1 : Math.min(1, m / (clampedRamp - 1));
    const daily = m1DailySpend + (peakDailySpend - m1DailySpend) * progress;
    schedule.push(Math.round(daily * CANONICAL_DAYS_PER_MONTH));
  }
  return schedule;
}

function makeDefaultTokenEconomy(overrides?: Partial<TokenEconomyConfig>): TokenEconomyConfig {
  return {
    enabled: false,
    costInputMode: 'split',
    blendedCostPer1MTokens: 2.4,
    inputCostPer1MTokens: 1.25,
    outputCostPer1MTokens: 6.0,
    outputTokenShare: 0.25,
    cacheHitRate: 0.30,
    cacheDiscount: 0.75,
    freeInstallGrantTokensK: 60,
    freeInstallUtilization: 0.65,
    trialExtraTokensK: 150,
    subMonthlyTokensM: 1.5,
    packsEnabled: true,
    packs: [
      { id: 'pack_s', name: '轻量 Token 包', enabled: true, mixPercent: 50, price: 4.99, tokensM: 1.0 },
      { id: 'pack_m', name: '标准 Token 包', enabled: true, mixPercent: 35, price: 14.99, tokensM: 3.5 },
      { id: 'pack_l', name: '专业大额包', enabled: true, mixPercent: 15, price: 39.99, tokensM: 11.0 },
    ],
    packUtilizationRate: 0.80,
    packRefundRate: 0.025,
    packRecognitionDays: 30,
    packsPerTransaction: 1.0,
    paygAdExposureRatio: 0.0,
    paygAdFreeTiming: 'full_lifecycle',
    subTopUpMonthlyBuyRate: 0.20,
    subTopUpPacksPerBuyer: 1.3,
    paygBuyerCvr: 0.035,
    paygInitialPacks: 1.0,
    paygMonthlyRepeatRate: 0.42,
    paygRepeatDecay: 0.75,
    paygRepeatPacksPerMonth: 1.2,
    ...overrides,
  };
}

function makeDefaultSkus(overrides?: Partial<Record<SkuId, Partial<SkuConfig>>>): Record<SkuId, SkuConfig> {
  const base: Record<SkuId, SkuConfig> = {
    weekly: {
      id: 'weekly',
      name: '周订阅',
      enabled: true,
      mixPercent: 80,
      price: 6.99,
      introPrice: 6.99,
      periodDays: 7,
      renewalModel: 'cliff_decay',
      r1: 0.60,
      decayRate: 0.90,
      anchors: [
        { cycle: 1, retention: 0.60 },
        { cycle: 4, retention: 0.44 },
        { cycle: 12, retention: 0.25 },
        { cycle: 26, retention: 0.14 },
      ],
      initialRefundOverride: null,
    },
    monthly: {
      id: 'monthly',
      name: '月订阅',
      enabled: false,
      mixPercent: 0,
      price: 12.99,
      introPrice: 12.99,
      periodDays: CANONICAL_DAYS_PER_MONTH,
      renewalModel: 'cliff_decay',
      r1: 0.56,
      decayRate: 0.84,
      anchors: [
        { cycle: 1, retention: 0.56 },
        { cycle: 3, retention: 0.40 },
        { cycle: 6, retention: 0.27 },
        { cycle: 12, retention: 0.16 },
      ],
      initialRefundOverride: null,
    },
    quarterly: {
      id: 'quarterly',
      name: '季订阅',
      enabled: false,
      mixPercent: 0,
      price: 24.99,
      introPrice: 24.99,
      periodDays: 3 * CANONICAL_DAYS_PER_MONTH,
      renewalModel: 'cliff_decay',
      r1: 0.45,
      decayRate: 0.78,
      anchors: [
        { cycle: 1, retention: 0.45 },
        { cycle: 2, retention: 0.34 },
        { cycle: 4, retention: 0.22 },
      ],
      initialRefundOverride: null,
    },
    annual: {
      id: 'annual',
      name: '年订阅',
      enabled: true,
      mixPercent: 20,
      price: 39.99,
      introPrice: 39.99,
      periodDays: 365,
      renewalModel: 'cliff_decay',
      r1: 0.25,
      decayRate: 0.80,
      anchors: [
        { cycle: 1, retention: 0.25 },
        { cycle: 2, retention: 0.20 },
      ],
      initialRefundOverride: null,
    },
    lifetime: {
      id: 'lifetime',
      name: '终身买断',
      enabled: false,
      mixPercent: 0,
      price: 89.99,
      introPrice: 89.99,
      periodDays: 0,
      renewalModel: 'cliff_decay',
      r1: 0,
      decayRate: 0,
      anchors: [],
      initialRefundOverride: null,
    },
  };

  if (overrides) {
    for (const key of Object.keys(overrides) as SkuId[]) {
      base[key] = { ...base[key], ...overrides[key] };
    }
  }
  return base;
}

export interface PresetDefinition {
  id: string;
  name: string;
  tag: string;
  description: string;
  inputs: ModelInputs;
}

export const PRESETS: PresetDefinition[] = [
  {
    id: 'standard_sub',
    name: '通用工具 / 健身订阅',
    tag: '参考表1基准',
    description: '周包 + 年包双档位、常规买量爬坡、App Store 标准抽成与研发人力，适合工具、健康、泛生活类 IAP 应用。',
    inputs: {
      projectName: '通用订阅 App 测算（基准模板）',
      presetId: 'standard_sub',
      horizonMonths: 24,
      displayCurrency: 'USD',
      fxRate: 7.17,
      acquisition: {
        baseCpi: 3.5,
        scaleCpiElasticity: 0.05,
        organicShareStart: 0.10,
        organicShareEnd: 0.35,
        organicRampMonths: 9,
        organicQualityMultiplier: 1.0,
        monthlySpendSchedule: buildSpendSchedule(1000, 10000, 4, 24),
        spendRampPreset: {
          m1DailySpend: 1000,
          peakDailySpend: 10000,
          rampMonths: 4,
        },
      },
      funnel: {
        mode: 'direct',
        directPaidCvr: 0.0778,
        directModeTrialStartRate: 0.1945,
        paywallViewRate: 0.78,
        trialStartRate: 0.22,
        trialToPaidRate: 0.40,
        directBuyRate: 0.012,
        trialDays: 3,
        scaleCvrDilution: 0.02,
      },
      skus: makeDefaultSkus({
        weekly: { enabled: true, mixPercent: 75, price: 6.99, introPrice: 6.99, r1: 0.62, decayRate: 0.90 },
        monthly: { enabled: true, mixPercent: 5, price: 14.99, introPrice: 14.99, r1: 0.58, decayRate: 0.85 },
        annual: { enabled: true, mixPercent: 20, price: 39.99, introPrice: 39.99, r1: 0.25, decayRate: 0.80 },
      }),
      tokenEconomy: makeDefaultTokenEconomy({ enabled: false }),
      secondary: {
        consumableMonthlyArppu: 0,
        consumableAvgOrderValue: 4.99,
        freeUserIaaMonthlyArpu: 0,
        freeUserAvgActiveMonths: 1.5,
      },
      economics: {
        taxMode: 'tax_inclusive',
        taxRate: 0.05,
        initialRefundRate: 0.035,
        renewalRefundRate: 0.055,
        annualRefundUplift: 0.03,
        retentionDefinition: 'conditional_net',
        refundRevokesSubscriptionRate: 1.0,
        refundServiceUsageRatio: 0.35,
        lifetimeActiveMonths: 24,
        matureLtvHorizonMonths: 36,
        commissionMode: 'apple_standard',
        customCommissionRate: 0.30,
        web2appFixedFee: 0.30,
        enableYear2FeeDrop: true,
        enableSmallBizCap: true,
        appleCnPreferentialEligible: true,
        priorYearQualifiedSmallBiz: true,
        priorCalendarYearProceeds: 0,
        launchMonthOfYear: 1,
        freeUserCogsPerInstall: 0.04,
        paidSubMonthlyCogs: 0.35,
        monthlyKolBudget: 5000,
        launchKolBudget: 15000,
        creativeAgencyPercent: 0.05,
        monthlyPayroll: 85000,
        monthlyFixedInfra: 4500,
        preLaunchSunkCost: 180000,
        storePayoutLagDays: 35,
        iaaPayoutLagDays: 45,
        adPaymentLagDays: 0,
      },
      targets: {
        evaluationWindowDays: 180,
        targetNetRoi: 1.20,
        targetPaybackDays: 90,
      },
    },
  },
  {
    id: 'ai_token_iap',
    name: 'AI 订阅 + Token 充值包',
    tag: '含算力消耗与按量买包',
    description: '完整开启单用户 Token API 消耗成本（免费/试用/订阅内含）与多档位 IAP Token 充值包（订阅增购 + 非订阅按量直购复购）。',
    inputs: {
      projectName: 'AI 应用（订阅 + Token 包）商业测算',
      presetId: 'ai_token_iap',
      horizonMonths: 24,
      displayCurrency: 'USD',
      fxRate: 7.17,
      acquisition: {
        baseCpi: 3.6,
        scaleCpiElasticity: 0.06,
        organicShareStart: 0.15,
        organicShareEnd: 0.32,
        organicRampMonths: 8,
        organicQualityMultiplier: 1.1,
        monthlySpendSchedule: buildSpendSchedule(1500, 9000, 6, 24),
        spendRampPreset: {
          m1DailySpend: 1500,
          peakDailySpend: 9000,
          rampMonths: 6,
        },
      },
      funnel: {
        mode: 'funnel',
        directPaidCvr: 0.085,
        directModeTrialStartRate: 0.20,
        paywallViewRate: 0.85,
        trialStartRate: 0.24,
        trialToPaidRate: 0.40,
        directBuyRate: 0.018,
        trialDays: 3,
        scaleCvrDilution: 0.03,
      },
      skus: makeDefaultSkus({
        weekly: { enabled: true, mixPercent: 40, price: 9.99, introPrice: 4.99, r1: 0.58, decayRate: 0.88 },
        monthly: { enabled: true, mixPercent: 40, price: 19.99, introPrice: 19.99, r1: 0.58, decayRate: 0.85 },
        annual: { enabled: true, mixPercent: 20, price: 79.99, introPrice: 69.99, r1: 0.32, decayRate: 0.82 },
      }),
      tokenEconomy: makeDefaultTokenEconomy({
        enabled: true,
        costInputMode: 'split',
        inputCostPer1MTokens: 1.25,
        outputCostPer1MTokens: 6.0,
        outputTokenShare: 0.25,
        cacheHitRate: 0.35,
        cacheDiscount: 0.75,
        freeInstallGrantTokensK: 80,
        freeInstallUtilization: 0.65,
        trialExtraTokensK: 180,
        subMonthlyTokensM: 1.6,
        packsEnabled: true,
        packs: [
          { id: 'pack_s', name: '轻量 Token 包', enabled: true, mixPercent: 45, price: 4.99, tokensM: 1.0 },
          { id: 'pack_m', name: '标准 Token 包', enabled: true, mixPercent: 40, price: 14.99, tokensM: 3.5 },
          { id: 'pack_l', name: '专业大额包', enabled: true, mixPercent: 15, price: 39.99, tokensM: 10.0 },
        ],
        packUtilizationRate: 0.80,
        packRefundRate: 0.025,
        packRecognitionDays: 30,
        packsPerTransaction: 1.0,
        paygAdExposureRatio: 0.0,
        subTopUpMonthlyBuyRate: 0.24,
        subTopUpPacksPerBuyer: 1.35,
        paygBuyerCvr: 0.04,
        paygInitialPacks: 1.0,
        paygMonthlyRepeatRate: 0.45,
        paygRepeatDecay: 0.76,
        paygRepeatPacksPerMonth: 1.25,
      }),
      secondary: {
        consumableMonthlyArppu: 0,
        consumableAvgOrderValue: 9.99,
        freeUserIaaMonthlyArpu: 0,
        freeUserAvgActiveMonths: 1.0,
      },
      economics: {
        taxMode: 'tax_inclusive',
        taxRate: 0.06,
        initialRefundRate: 0.04,
        renewalRefundRate: 0.06,
        annualRefundUplift: 0.035,
        retentionDefinition: 'conditional_net',
        refundRevokesSubscriptionRate: 1.0,
        refundServiceUsageRatio: 0.45,
        lifetimeActiveMonths: 24,
        matureLtvHorizonMonths: 36,
        commissionMode: 'apple_standard',
        customCommissionRate: 0.30,
        web2appFixedFee: 0.30,
        enableYear2FeeDrop: true,
        enableSmallBizCap: true,
        appleCnPreferentialEligible: true,
        priorYearQualifiedSmallBiz: true,
        priorCalendarYearProceeds: 0,
        launchMonthOfYear: 1,
        freeUserCogsPerInstall: 0.03,
        paidSubMonthlyCogs: 0.35,
        monthlyKolBudget: 8000,
        launchKolBudget: 20000,
        creativeAgencyPercent: 0.06,
        monthlyPayroll: 95000,
        monthlyFixedInfra: 8000,
        preLaunchSunkCost: 220000,
        storePayoutLagDays: 35,
        iaaPayoutLagDays: 45,
        adPaymentLagDays: 0,
      },
      targets: {
        evaluationWindowDays: 180,
        targetNetRoi: 1.25,
        targetPaybackDays: 90,
      },
    },
  },
  {
    id: 'annual_trial_heavy',
    name: '7天试用 + 年包主导 App',
    tag: 'D7 现金回笼',
    description: '通过 7 天免费试用强推年包，中小开发者 15% 阶梯抽成，首周快速收回大部分 CAC。',
    inputs: {
      projectName: '年包主导订阅 App 商业测算',
      presetId: 'annual_trial_heavy',
      horizonMonths: 24,
      displayCurrency: 'USD',
      fxRate: 7.17,
      acquisition: {
        baseCpi: 3.0,
        scaleCpiElasticity: 0.06,
        organicShareStart: 0.12,
        organicShareEnd: 0.35,
        organicRampMonths: 10,
        organicQualityMultiplier: 1.15,
        monthlySpendSchedule: buildSpendSchedule(1200, 9000, 5, 24),
        spendRampPreset: {
          m1DailySpend: 1200,
          peakDailySpend: 9000,
          rampMonths: 5,
        },
      },
      funnel: {
        mode: 'funnel',
        directPaidCvr: 0.072,
        directModeTrialStartRate: 0.22,
        paywallViewRate: 0.80,
        trialStartRate: 0.28,
        trialToPaidRate: 0.34,
        directBuyRate: 0.008,
        trialDays: 7,
        scaleCvrDilution: 0.03,
      },
      skus: makeDefaultSkus({
        weekly: { enabled: false, mixPercent: 0, price: 5.99, introPrice: 5.99, r1: 0.55, decayRate: 0.88 },
        monthly: { enabled: true, mixPercent: 25, price: 11.99, introPrice: 11.99, r1: 0.58, decayRate: 0.86 },
        annual: { enabled: true, mixPercent: 70, price: 59.99, introPrice: 49.99, r1: 0.34, decayRate: 0.82 },
        lifetime: { enabled: true, mixPercent: 5, price: 119.99, introPrice: 119.99, r1: 0, decayRate: 0 },
      }),
      tokenEconomy: makeDefaultTokenEconomy({ enabled: false }),
      secondary: {
        consumableMonthlyArppu: 0,
        consumableAvgOrderValue: 4.99,
        freeUserIaaMonthlyArpu: 0.08,
        freeUserAvgActiveMonths: 2.0,
      },
      economics: {
        taxMode: 'tax_inclusive',
        taxRate: 0.05,
        initialRefundRate: 0.045,
        renewalRefundRate: 0.075,
        annualRefundUplift: 0.035,
        retentionDefinition: 'conditional_net',
        refundRevokesSubscriptionRate: 1.0,
        refundServiceUsageRatio: 0.35,
        lifetimeActiveMonths: 24,
        matureLtvHorizonMonths: 36,
        commissionMode: 'apple_small_biz',
        customCommissionRate: 0.15,
        web2appFixedFee: 0.30,
        enableYear2FeeDrop: true,
        enableSmallBizCap: true,
        appleCnPreferentialEligible: true,
        priorYearQualifiedSmallBiz: true,
        priorCalendarYearProceeds: 0,
        launchMonthOfYear: 1,
        freeUserCogsPerInstall: 0.03,
        paidSubMonthlyCogs: 0.25,
        monthlyKolBudget: 4000,
        launchKolBudget: 10000,
        creativeAgencyPercent: 0.05,
        monthlyPayroll: 55000,
        monthlyFixedInfra: 3500,
        preLaunchSunkCost: 120000,
        storePayoutLagDays: 35,
        iaaPayoutLagDays: 45,
        adPaymentLagDays: 15,
      },
      targets: {
        evaluationWindowDays: 90,
        targetNetRoi: 1.15,
        targetPaybackDays: 60,
      },
    },
  },
  {
    id: 'web2app_stripe',
    name: 'Web2App 独立站订阅',
    tag: '低抽成 + 快回款',
    description: 'Stripe 网页支付低抽成 (~4.8% + $0.30/笔) 且 T+7 快回款，真实核算退款不退手续费与单笔固定通道费。',
    inputs: {
      projectName: 'Web2App (Stripe) 商业测算',
      presetId: 'web2app_stripe',
      horizonMonths: 24,
      displayCurrency: 'USD',
      fxRate: 7.17,
      acquisition: {
        baseCpi: 4.2,
        scaleCpiElasticity: 0.06,
        organicShareStart: 0.05,
        organicShareEnd: 0.15,
        organicRampMonths: 12,
        organicQualityMultiplier: 0.9,
        monthlySpendSchedule: buildSpendSchedule(2000, 12000, 5, 24),
        spendRampPreset: {
          m1DailySpend: 2000,
          peakDailySpend: 12000,
          rampMonths: 5,
        },
      },
      funnel: {
        mode: 'direct',
        directPaidCvr: 0.095,
        directModeTrialStartRate: 0.095,
        paywallViewRate: 0.92,
        trialStartRate: 0.20,
        trialToPaidRate: 0.45,
        directBuyRate: 0.015,
        trialDays: 0,
        scaleCvrDilution: 0.03,
      },
      skus: makeDefaultSkus({
        weekly: { enabled: true, mixPercent: 40, price: 9.99, introPrice: 6.99, r1: 0.58, decayRate: 0.87 },
        monthly: { enabled: true, mixPercent: 45, price: 29.99, introPrice: 14.99, r1: 0.54, decayRate: 0.82 },
        quarterly: { enabled: true, mixPercent: 15, price: 49.99, introPrice: 39.99, r1: 0.42, decayRate: 0.78 },
        annual: { enabled: false, mixPercent: 0, price: 79.99, introPrice: 79.99, r1: 0.28, decayRate: 0.80 },
      }),
      tokenEconomy: makeDefaultTokenEconomy({ enabled: false }),
      secondary: {
        consumableMonthlyArppu: 1.5,
        consumableAvgOrderValue: 4.99,
        freeUserIaaMonthlyArpu: 0,
        freeUserAvgActiveMonths: 1.0,
      },
      economics: {
        taxMode: 'tax_inclusive',
        taxRate: 0.05,
        initialRefundRate: 0.06,
        renewalRefundRate: 0.085,
        annualRefundUplift: 0.03,
        retentionDefinition: 'conditional_net',
        refundRevokesSubscriptionRate: 1.0,
        refundServiceUsageRatio: 0.35,
        lifetimeActiveMonths: 24,
        matureLtvHorizonMonths: 36,
        commissionMode: 'web2app',
        customCommissionRate: 0.048,
        web2appFixedFee: 0.30,
        enableYear2FeeDrop: false,
        enableSmallBizCap: false,
        appleCnPreferentialEligible: false,
        priorYearQualifiedSmallBiz: true,
        priorCalendarYearProceeds: 0,
        launchMonthOfYear: 1,
        freeUserCogsPerInstall: 0.05,
        paidSubMonthlyCogs: 0.45,
        monthlyKolBudget: 3000,
        launchKolBudget: 10000,
        creativeAgencyPercent: 0.07,
        monthlyPayroll: 70000,
        monthlyFixedInfra: 5000,
        preLaunchSunkCost: 140000,
        storePayoutLagDays: 7,
        iaaPayoutLagDays: 30,
        adPaymentLagDays: 15,
      },
      targets: {
        evaluationWindowDays: 90,
        targetNetRoi: 1.25,
        targetPaybackDays: 60,
      },
    },
  },
];

export function cloneInputs(inputs: ModelInputs): ModelInputs {
  return JSON.parse(JSON.stringify(inputs)) as ModelInputs;
}

/**
 * Neutral zero-activity shell returned on fatal malformed JSON root (NEVER fabricates $6.75M default business! Fixes R3-P0-08 / T14!).
 */
export function createZeroNeutralInputs(): ModelInputs {
  const base = cloneInputs(PRESETS[0].inputs);
  base.projectName = '无效配置（已清零保护）';
  base.acquisition.monthlySpendSchedule = new Array(24).fill(0);
  base.acquisition.spendRampPreset = { m1DailySpend: 0, peakDailySpend: 0, rampMonths: 1 };
  base.acquisition.organicShareStart = 0;
  base.acquisition.organicShareEnd = 0;
  for (const id of Object.keys(base.skus) as SkuId[]) {
    base.skus[id].enabled = false;
    base.skus[id].mixPercent = 0;
  }
  base.tokenEconomy.enabled = false;
  base.tokenEconomy.packsEnabled = false;
  base.tokenEconomy.packs = [];
  base.secondary.consumableMonthlyArppu = 0;
  base.secondary.freeUserIaaMonthlyArpu = 0;
  base.economics.monthlyKolBudget = 0;
  base.economics.launchKolBudget = 0;
  base.economics.monthlyPayroll = 0;
  base.economics.monthlyFixedInfra = 0;
  base.economics.preLaunchSunkCost = 0;
  return base;
}

export interface SanitizeValidationResult {
  ok: boolean;
  errors: string[];
  inputs: ModelInputs;
}

/**
 * Strict Financial JSON Schema Validator & Sanitizer (fixes R4-P0-08 / T26, R4-P0-02 / T18, R4-P1-05 / T30!):
 * - Rejects empty `{}` or array/non-object root inputs (NEVER revives $6.75M default budget!)
 * - Strictly type-checks & range-checks EVERY financial field (e.g. `tokensM: "12"`, `monthlySpend > 1e9`, `packs: null`)
 * - Preserves exact fractional `periodDays` (365/12, 365/4) while enforcing >= 1 day for non-Lifetime SKUs!
 * - Whenever ANY validation error occurs (`ok === false`), ALWAYS returns `createZeroNeutralInputs()`
 *   so malformed inputs can NEVER silently fabricate positive revenue or flip loss to profit!
 */
export function validateAndSanitizeInputs(partial: unknown): SanitizeValidationResult {
  const errors: string[] = [];
  if (!partial || typeof partial !== 'object' || Array.isArray(partial)) {
    return {
      ok: false,
      errors: ['根配置必须是 JSON 对象（不支持数组、null 或标量）'],
      inputs: createZeroNeutralInputs(),
    };
  }

  const raw = partial as Record<string, unknown>;
  const requiredSections = ['acquisition', 'funnel', 'skus', 'economics', 'tokenEconomy', 'secondary', 'targets'] as const;
  for (const sec of requiredSections) {
    if (!(sec in raw) || raw[sec] === null || typeof raw[sec] !== 'object' || Array.isArray(raw[sec])) {
      errors.push(`缺少或非法核心配置段: ${sec}`);
    }
  }

  const checkNum = (
    obj: Record<string, unknown>,
    key: string,
    path: string,
    fallback: number,
    min: number,
    max: number,
    required = false,
    integerOnly = false
  ): number => {
    if (!(key in obj) || obj[key] === undefined) {
      if (required) errors.push(`${path} 为必填财务字段，不可缺失`);
      return fallback;
    }
    const v = obj[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${path} 必须是有限数字`);
      return fallback;
    }
    if (integerOnly && !Number.isInteger(v)) {
      errors.push(`${path} (${v}) 必须是精确整数`);
      return Math.max(min, Math.min(max, Math.round(v)));
    }
    if (v < min || v > max) {
      errors.push(`${path} (${v}) 超出允许范围 [${min}, ${max}]`);
      return Math.max(min, Math.min(max, v));
    }
    return v;
  };

  const checkBool = (
    obj: Record<string, unknown>,
    key: string,
    path: string,
    fallback: boolean,
    required = false
  ): boolean => {
    if (!(key in obj) || obj[key] === undefined) {
      if (required) errors.push(`${path} 为必填布尔字段，不可缺失`);
      return fallback;
    }
    const v = obj[key];
    if (typeof v !== 'boolean') {
      errors.push(`${path} 必须是布尔值`);
      return fallback;
    }
    return v;
  };

  const fallback = cloneInputs(PRESETS[0].inputs);
  const rawAcq = (raw.acquisition && typeof raw.acquisition === 'object' && !Array.isArray(raw.acquisition) ? raw.acquisition : {}) as Record<string, unknown>;
  const rawFun = (raw.funnel && typeof raw.funnel === 'object' && !Array.isArray(raw.funnel) ? raw.funnel : {}) as Record<string, unknown>;
  const rawSec = (raw.secondary && typeof raw.secondary === 'object' && !Array.isArray(raw.secondary) ? raw.secondary : {}) as Record<string, unknown>;
  const rawEcon = (raw.economics && typeof raw.economics === 'object' && !Array.isArray(raw.economics) ? raw.economics : {}) as Record<string, unknown>;
  const rawTok = (raw.tokenEconomy && typeof raw.tokenEconomy === 'object' && !Array.isArray(raw.tokenEconomy) ? raw.tokenEconomy : {}) as Record<string, unknown>;
  const rawTgt = (raw.targets && typeof raw.targets === 'object' && !Array.isArray(raw.targets) ? raw.targets : {}) as Record<string, unknown>;

  if (!('horizonMonths' in raw) || (raw.horizonMonths !== 12 && raw.horizonMonths !== 18 && raw.horizonMonths !== 24)) {
    errors.push('horizonMonths 为必填字段且必须为 12、18 或 24');
  }
  if ('displayCurrency' in raw && raw.displayCurrency !== 'USD' && raw.displayCurrency !== 'CNY') {
    errors.push('displayCurrency 必须为 USD 或 CNY');
  }

  let monthlySpendSchedule: number[];
  if ('monthlySpendSchedule' in rawAcq) {
    if (Array.isArray(rawAcq.monthlySpendSchedule)) {
      const rawArr = rawAcq.monthlySpendSchedule as unknown[];
      if (rawArr.length === 0 || rawArr.length > 24) {
        errors.push(`acquisition.monthlySpendSchedule 长度必须在 [1, 24] 之间，当前为 ${rawArr.length}`);
        monthlySpendSchedule = new Array(24).fill(0);
      } else {
        const validatedPrefix: number[] = [];
        for (let i = 0; i < rawArr.length; i++) {
          const v = rawArr[i];
          if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_MONTHLY_AD_SPEND) {
            errors.push(`acquisition.monthlySpendSchedule[${i}] 数值非法或超出上限 [0, 1e9]`);
            validatedPrefix.push(0);
          } else {
            validatedPrefix.push(v);
          }
        }
        // Carry forward the final configured month identically to getMonthlySpendAt / cohortModel! (Fixes R6-P0-07 / T50!)
        const carryForward = validatedPrefix[validatedPrefix.length - 1] ?? 0;
        monthlySpendSchedule = Array.from({ length: 24 }, (_, i) =>
          i < validatedPrefix.length ? validatedPrefix[i] : carryForward
        );
      }
    } else {
      errors.push('acquisition.monthlySpendSchedule 必须是数字数组');
      monthlySpendSchedule = new Array(24).fill(0);
    }
  } else {
    errors.push('acquisition.monthlySpendSchedule 缺失');
    monthlySpendSchedule = new Array(24).fill(0);
  }

  const rawRamp = (rawAcq.spendRampPreset && typeof rawAcq.spendRampPreset === 'object' && !Array.isArray(rawAcq.spendRampPreset) ? rawAcq.spendRampPreset : {}) as Record<string, unknown>;
  let fixedRefSpendVal: number | undefined = undefined;
  if ('fixedRefSpend' in rawAcq && rawAcq.fixedRefSpend !== undefined && rawAcq.fixedRefSpend !== null) {
    fixedRefSpendVal = checkNum(rawAcq, 'fixedRefSpend', 'acquisition.fixedRefSpend', 1000, 1000, MAX_MONTHLY_AD_SPEND);
  }
  const mergedAcq = {
    baseCpi: checkNum(rawAcq, 'baseCpi', 'acquisition.baseCpi', fallback.acquisition.baseCpi, 0.01, 10000, true),
    scaleCpiElasticity: checkNum(rawAcq, 'scaleCpiElasticity', 'acquisition.scaleCpiElasticity', fallback.acquisition.scaleCpiElasticity, 0, 5, true),
    organicShareStart: checkNum(rawAcq, 'organicShareStart', 'acquisition.organicShareStart', fallback.acquisition.organicShareStart, 0, 0.85, true),
    organicShareEnd: checkNum(rawAcq, 'organicShareEnd', 'acquisition.organicShareEnd', fallback.acquisition.organicShareEnd, 0, 0.85, true),
    organicRampMonths: checkNum(rawAcq, 'organicRampMonths', 'acquisition.organicRampMonths', fallback.acquisition.organicRampMonths, 1, 24, true, true),
    organicQualityMultiplier: checkNum(rawAcq, 'organicQualityMultiplier', 'acquisition.organicQualityMultiplier', fallback.acquisition.organicQualityMultiplier, 0, 10, true),
    monthlySpendSchedule,
    ...(fixedRefSpendVal !== undefined ? { fixedRefSpend: fixedRefSpendVal } : {}),
    spendRampPreset: {
      m1DailySpend: checkNum(rawRamp, 'm1DailySpend', 'acquisition.spendRampPreset.m1DailySpend', fallback.acquisition.spendRampPreset.m1DailySpend, 0, 1e8),
      peakDailySpend: checkNum(rawRamp, 'peakDailySpend', 'acquisition.spendRampPreset.peakDailySpend', fallback.acquisition.spendRampPreset.peakDailySpend, 0, 1e8),
      rampMonths: checkNum(rawRamp, 'rampMonths', 'acquisition.spendRampPreset.rampMonths', fallback.acquisition.spendRampPreset.rampMonths, 1, 24, false, true),
    },
  };

  if (!('mode' in rawFun) || (rawFun.mode !== 'direct' && rawFun.mode !== 'funnel')) {
    errors.push('funnel.mode 为必填字段且必须为 direct 或 funnel');
  }
  const funMode: 'direct' | 'funnel' = rawFun.mode === 'funnel' ? 'funnel' : 'direct';
  const funTrialDays = checkNum(rawFun, 'trialDays', 'funnel.trialDays', fallback.funnel.trialDays, 0, 90, true, true);
  const mergedFunnel = {
    mode: funMode,
    directPaidCvr: checkNum(rawFun, 'directPaidCvr', 'funnel.directPaidCvr', fallback.funnel.directPaidCvr, 0, 1, funMode === 'direct'),
    directModeTrialStartRate: checkNum(
      rawFun,
      'directModeTrialStartRate',
      'funnel.directModeTrialStartRate',
      fallback.funnel.directModeTrialStartRate,
      0,
      1,
      funMode === 'direct' && funTrialDays > 0
    ),
    paywallViewRate: checkNum(rawFun, 'paywallViewRate', 'funnel.paywallViewRate', fallback.funnel.paywallViewRate, 0, 1, funMode === 'funnel'),
    trialStartRate: checkNum(rawFun, 'trialStartRate', 'funnel.trialStartRate', fallback.funnel.trialStartRate, 0, 1, funMode === 'funnel'),
    trialToPaidRate: checkNum(rawFun, 'trialToPaidRate', 'funnel.trialToPaidRate', fallback.funnel.trialToPaidRate, 0, 1, funMode === 'funnel'),
    directBuyRate: checkNum(rawFun, 'directBuyRate', 'funnel.directBuyRate', fallback.funnel.directBuyRate, 0, 1, funMode === 'funnel'),
    trialDays: funTrialDays,
    scaleCvrDilution: checkNum(rawFun, 'scaleCvrDilution', 'funnel.scaleCvrDilution', fallback.funnel.scaleCvrDilution, 0, 0.95, true),
  };

  const mergedSkus = { ...fallback.skus };
  if (raw.skus && typeof raw.skus === 'object' && !Array.isArray(raw.skus)) {
    const rawSkus = raw.skus as Record<string, unknown>;
    for (const id of Object.keys(mergedSkus) as SkuId[]) {
      const s = rawSkus[id];
      if (s === undefined) {
        errors.push(`skus.${id} 配置段缺失`);
        continue;
      }
      if (!s || typeof s !== 'object' || Array.isArray(s)) {
        errors.push(`skus.${id} 必须是对象`);
        continue;
      }
      const rs = s as Record<string, unknown>;
      const fb = mergedSkus[id];
      if (!('enabled' in rs) || typeof rs.enabled !== 'boolean') {
        errors.push(`skus.${id}.enabled 为必填布尔字段`);
      }
      const skuEnabled = checkBool(rs, 'enabled', `skus.${id}.enabled`, false);
      if (skuEnabled && id !== 'lifetime' && (!('renewalModel' in rs) || (rs.renewalModel !== 'cliff_decay' && rs.renewalModel !== 'power_law'))) {
        errors.push(`skus.${id}.renewalModel 在启用周期订阅时为必填项且必须为 cliff_decay 或 power_law`);
      } else if ('renewalModel' in rs && rs.renewalModel !== 'cliff_decay' && rs.renewalModel !== 'power_law') {
        errors.push(`skus.${id}.renewalModel 非法`);
      }
      const renewalModel: 'cliff_decay' | 'power_law' =
        rs.renewalModel === 'power_law' ? 'power_law' : 'cliff_decay';

      let cleanAnchors = fb.anchors;
      if ('anchors' in rs) {
        if (!Array.isArray(rs.anchors)) {
          errors.push(`skus.${id}.anchors 必须是数组`);
          cleanAnchors = [];
        } else {
          cleanAnchors = [];
          rs.anchors.forEach((a, idx) => {
            if (!a || typeof a !== 'object' || Array.isArray(a)) {
              errors.push(`skus.${id}.anchors[${idx}] 非法`);
              return;
            }
            const ra = a as Record<string, unknown>;
            cleanAnchors.push({
              cycle: checkNum(ra, 'cycle', `skus.${id}.anchors[${idx}].cycle`, 1, 1, 10000, true, true),
              retention: checkNum(ra, 'retention', `skus.${id}.anchors[${idx}].retention`, 0.5, 0.0001, 1, true),
            });
          });
        }
      } else if (skuEnabled && id !== 'lifetime' && renewalModel === 'power_law') {
        errors.push(`skus.${id}.anchors 为必填数组`);
        cleanAnchors = [];
      }

      // Preserve EXACT fractional periodDays (e.g. 365/12, 365/4, 30.375) while enforcing >= 1 for non-Lifetime! (Fixes T18 & T48!)
      const rawPeriod = checkNum(
        rs,
        'periodDays',
        `skus.${id}.periodDays`,
        fb.periodDays,
        id === 'lifetime' ? 0 : 1,
        3650,
        skuEnabled && id !== 'lifetime'
      );
      let safePowerLawOverride: number | undefined = undefined;
      if ('powerLawAOverride' in rs && rs.powerLawAOverride !== undefined) {
        if (rs.powerLawAOverride === null) {
          errors.push(`skus.${id}.powerLawAOverride 不能为 null（请省略或提供 [0,1] 数值）`);
        } else {
          safePowerLawOverride = checkNum(rs, 'powerLawAOverride', `skus.${id}.powerLawAOverride`, 0.5, 0, 1);
        }
      }
      let initRefOverride: number | null = null;
      if (skuEnabled && (!('initialRefundOverride' in rs) || rs.initialRefundOverride === undefined)) {
        errors.push(`skus.${id}.initialRefundOverride 在启用 SKU 时必须显式存在（可为 null 或 [0, 1] 数值）`);
      } else if ('initialRefundOverride' in rs && rs.initialRefundOverride !== null && rs.initialRefundOverride !== undefined) {
        initRefOverride = checkNum(rs, 'initialRefundOverride', `skus.${id}.initialRefundOverride`, 0, 0, 1);
      }
      const needCliffParams =
        skuEnabled && id !== 'lifetime' && (renewalModel === 'cliff_decay' || cleanAnchors.length === 0);
      mergedSkus[id] = {
        id,
        name: typeof rs.name === 'string' && rs.name.trim() ? rs.name : fb.name,
        enabled: skuEnabled,
        mixPercent: checkNum(rs, 'mixPercent', `skus.${id}.mixPercent`, 0, 0, 100, skuEnabled),
        price: checkNum(rs, 'price', `skus.${id}.price`, 0, 0, 1e6, skuEnabled),
        introPrice: checkNum(rs, 'introPrice', `skus.${id}.introPrice`, 0, 0, 1e6, skuEnabled),
        periodDays: id === 'lifetime' ? 0 : Math.max(1, rawPeriod),
        renewalModel,
        r1: checkNum(rs, 'r1', `skus.${id}.r1`, 0, 0, 1, needCliffParams),
        decayRate: checkNum(rs, 'decayRate', `skus.${id}.decayRate`, 0, 0, 0.995, needCliffParams),
        anchors: cleanAnchors,
        ...(safePowerLawOverride !== undefined ? { powerLawAOverride: safePowerLawOverride } : {}),
        initialRefundOverride: initRefOverride,
      };
    }
  }

  const fbTok = fallback.tokenEconomy;
  const tokEnabled = checkBool(rawTok, 'enabled', 'tokenEconomy.enabled', false, true);
  const packsEnabled = checkBool(rawTok, 'packsEnabled', 'tokenEconomy.packsEnabled', false, tokEnabled);

  let cleanPacks: TokenPackTier[] = [];
  if ('packs' in rawTok && rawTok.packs !== undefined) {
    if (Array.isArray(rawTok.packs)) {
      rawTok.packs.forEach((p, idx) => {
        if (!p || typeof p !== 'object' || Array.isArray(p)) {
          errors.push(`tokenEconomy.packs[${idx}] 非法`);
          return;
        }
        const rp = p as Record<string, unknown>;
        const packEnabled = checkBool(rp, 'enabled', `tokenEconomy.packs[${idx}].enabled`, false, tokEnabled && packsEnabled);
        // Critical financial fields (`price`, `tokensM`, `mixPercent`) MUST be explicitly present on enabled packs! (Fixes R5-P0-07 / T37!)
        cleanPacks.push({
          id: typeof rp.id === 'string' && rp.id ? rp.id : `pack_${idx + 1}`,
          name: typeof rp.name === 'string' && rp.name ? rp.name : `Token 包 ${idx + 1}`,
          enabled: packEnabled,
          mixPercent: checkNum(rp, 'mixPercent', `tokenEconomy.packs[${idx}].mixPercent`, 0, 0, 100, packEnabled),
          price: checkNum(rp, 'price', `tokenEconomy.packs[${idx}].price`, 0, 0, 1e6, packEnabled),
          tokensM: checkNum(rp, 'tokensM', `tokenEconomy.packs[${idx}].tokensM`, 0, 0, 1e6, packEnabled),
        });
      });
    } else {
      errors.push('tokenEconomy.packs 必须是数组');
    }
  } else if (tokEnabled && packsEnabled) {
    // NEVER revive default profitable packs when `packs` container is deleted! (Fixes R6-P0-05 / T48!)
    errors.push('tokenEconomy.packs 为必填配置，启用 Token 充值包时不可缺失');
    cleanPacks = [];
  } else {
    cleanPacks = [];
  }

  // Require ALL critical cost, pricing, refund & volume fields on enabled Token module! (Fixes R7-P0-03 / T63 & G23!)
  if (tokEnabled && (!('costInputMode' in rawTok) || (rawTok.costInputMode !== 'blended' && rawTok.costInputMode !== 'split'))) {
    errors.push('tokenEconomy.costInputMode 在启用 Token 模块时为必填项且必须为 blended 或 split');
  } else if ('costInputMode' in rawTok && rawTok.costInputMode !== 'blended' && rawTok.costInputMode !== 'split') {
    errors.push('tokenEconomy.costInputMode 必须为 blended 或 split');
  }
  const tokCostMode: 'blended' | 'split' = rawTok.costInputMode === 'blended' ? 'blended' : 'split';
  const reqPacks = tokEnabled && packsEnabled;
  const parsedPaygAdExp = checkNum(rawTok, 'paygAdExposureRatio', 'tokenEconomy.paygAdExposureRatio', fbTok.paygAdExposureRatio, 0, 1, reqPacks);
  const parsedPaygCvr = checkNum(rawTok, 'paygBuyerCvr', 'tokenEconomy.paygBuyerCvr', fbTok.paygBuyerCvr, 0, 1, reqPacks);
  const parsedPaygInit = checkNum(rawTok, 'paygInitialPacks', 'tokenEconomy.paygInitialPacks', fbTok.paygInitialPacks, 0, 1000, reqPacks);
  const parsedPaygRepRate = checkNum(rawTok, 'paygMonthlyRepeatRate', 'tokenEconomy.paygMonthlyRepeatRate', fbTok.paygMonthlyRepeatRate, 0, 1, reqPacks);
  const parsedPaygRepPacks = checkNum(rawTok, 'paygRepeatPacksPerMonth', 'tokenEconomy.paygRepeatPacksPerMonth', fbTok.paygRepeatPacksPerMonth, 0, 1000, reqPacks);
  const delayedPaygAffectsIaa =
    reqPacks &&
    parsedPaygCvr > 0 &&
    parsedPaygInit < 1 &&
    parsedPaygRepRate > 0 &&
    parsedPaygRepPacks > 0 &&
    parsedPaygAdExp < 1 &&
    typeof rawSec.freeUserIaaMonthlyArpu === 'number' &&
    rawSec.freeUserIaaMonthlyArpu > 0;
  let paygAdFreeTiming: 'full_lifecycle' | 'post_first_purchase' | undefined = undefined;
  if ('paygAdFreeTiming' in rawTok && rawTok.paygAdFreeTiming !== undefined) {
    if (rawTok.paygAdFreeTiming === 'full_lifecycle' || rawTok.paygAdFreeTiming === 'post_first_purchase') {
      paygAdFreeTiming = rawTok.paygAdFreeTiming;
    } else {
      errors.push('tokenEconomy.paygAdFreeTiming 必须为 full_lifecycle 或 post_first_purchase');
    }
  } else if (delayedPaygAffectsIaa) {
    errors.push('tokenEconomy.paygAdFreeTiming 在延迟 PAYG 首购且启用免费 IAA 时为必填字段');
  }
  const mergedToken: TokenEconomyConfig = {
    enabled: tokEnabled,
    costInputMode: tokCostMode,
    blendedCostPer1MTokens: checkNum(
      rawTok,
      'blendedCostPer1MTokens',
      'tokenEconomy.blendedCostPer1MTokens',
      fbTok.blendedCostPer1MTokens,
      0,
      1e5,
      tokEnabled && tokCostMode === 'blended'
    ),
    inputCostPer1MTokens: checkNum(
      rawTok,
      'inputCostPer1MTokens',
      'tokenEconomy.inputCostPer1MTokens',
      fbTok.inputCostPer1MTokens,
      0,
      1e5,
      tokEnabled && tokCostMode === 'split'
    ),
    outputCostPer1MTokens: checkNum(
      rawTok,
      'outputCostPer1MTokens',
      'tokenEconomy.outputCostPer1MTokens',
      fbTok.outputCostPer1MTokens,
      0,
      1e5,
      tokEnabled && tokCostMode === 'split'
    ),
    outputTokenShare: checkNum(rawTok, 'outputTokenShare', 'tokenEconomy.outputTokenShare', fbTok.outputTokenShare, 0, 1, tokEnabled && tokCostMode === 'split'),
    cacheHitRate: checkNum(rawTok, 'cacheHitRate', 'tokenEconomy.cacheHitRate', fbTok.cacheHitRate, 0, 1, tokEnabled && tokCostMode === 'split'),
    cacheDiscount: checkNum(rawTok, 'cacheDiscount', 'tokenEconomy.cacheDiscount', fbTok.cacheDiscount, 0, 1, tokEnabled && tokCostMode === 'split'),
    freeInstallGrantTokensK: checkNum(rawTok, 'freeInstallGrantTokensK', 'tokenEconomy.freeInstallGrantTokensK', fbTok.freeInstallGrantTokensK, 0, 1e7, tokEnabled),
    freeInstallUtilization: checkNum(rawTok, 'freeInstallUtilization', 'tokenEconomy.freeInstallUtilization', fbTok.freeInstallUtilization, 0, 1, tokEnabled),
    trialExtraTokensK: checkNum(rawTok, 'trialExtraTokensK', 'tokenEconomy.trialExtraTokensK', fbTok.trialExtraTokensK, 0, 1e7, tokEnabled),
    subMonthlyTokensM: checkNum(rawTok, 'subMonthlyTokensM', 'tokenEconomy.subMonthlyTokensM', fbTok.subMonthlyTokensM, 0, 1e6, tokEnabled),
    packsEnabled,
    packs: cleanPacks,
    packUtilizationRate: checkNum(rawTok, 'packUtilizationRate', 'tokenEconomy.packUtilizationRate', fbTok.packUtilizationRate, 0, 1, reqPacks),
    packRefundRate: checkNum(rawTok, 'packRefundRate', 'tokenEconomy.packRefundRate', fbTok.packRefundRate, 0, 1, reqPacks),
    packRecognitionDays: checkNum(rawTok, 'packRecognitionDays', 'tokenEconomy.packRecognitionDays', fbTok.packRecognitionDays, 1, 365, reqPacks, true),
    packsPerTransaction: checkNum(rawTok, 'packsPerTransaction', 'tokenEconomy.packsPerTransaction', fbTok.packsPerTransaction, 1, 1000, reqPacks),
    paygAdExposureRatio: parsedPaygAdExp,
    ...(paygAdFreeTiming !== undefined ? { paygAdFreeTiming } : {}),
    subTopUpMonthlyBuyRate: checkNum(rawTok, 'subTopUpMonthlyBuyRate', 'tokenEconomy.subTopUpMonthlyBuyRate', fbTok.subTopUpMonthlyBuyRate, 0, 1, reqPacks),
    subTopUpPacksPerBuyer: checkNum(rawTok, 'subTopUpPacksPerBuyer', 'tokenEconomy.subTopUpPacksPerBuyer', fbTok.subTopUpPacksPerBuyer, 0, 1000, reqPacks),
    paygBuyerCvr: parsedPaygCvr,
    paygInitialPacks: parsedPaygInit,
    paygMonthlyRepeatRate: parsedPaygRepRate,
    paygRepeatDecay: checkNum(rawTok, 'paygRepeatDecay', 'tokenEconomy.paygRepeatDecay', fbTok.paygRepeatDecay, 0, 0.98, reqPacks),
    paygRepeatPacksPerMonth: parsedPaygRepPacks,
  };

  const validCommModes = ['apple_standard', 'apple_small_biz', 'apple_cn', 'google_play', 'web2app', 'custom'] as const;
  let commMode: ModelInputs['economics']['commissionMode'] = fallback.economics.commissionMode;
  if ('commissionMode' in rawEcon && rawEcon.commissionMode !== undefined) {
    if (rawEcon.commissionMode === 'store_standard') commMode = 'apple_standard';
    else if (rawEcon.commissionMode === 'store_small_biz') commMode = 'apple_small_biz';
    else if (typeof rawEcon.commissionMode === 'string' && (validCommModes as readonly string[]).includes(rawEcon.commissionMode)) {
      commMode = rawEcon.commissionMode as ModelInputs['economics']['commissionMode'];
    } else {
      errors.push('economics.commissionMode 非法');
    }
  } else {
    errors.push('economics.commissionMode 为必填财务字段');
  }

  const validTaxModes = ['tax_inclusive', 'tax_exclusive', 'effective_deduction'] as const;
  let taxMode: ModelInputs['economics']['taxMode'] = fallback.economics.taxMode;
  if ('taxMode' in rawEcon && rawEcon.taxMode !== undefined) {
    if (typeof rawEcon.taxMode === 'string' && (validTaxModes as readonly string[]).includes(rawEcon.taxMode)) {
      taxMode = rawEcon.taxMode as ModelInputs['economics']['taxMode'];
    } else {
      errors.push('economics.taxMode 非法');
    }
  } else {
    errors.push('economics.taxMode 为必填财务字段');
  }

  if (!('retentionDefinition' in rawEcon) || (rawEcon.retentionDefinition !== 'conditional_net' && rawEcon.retentionDefinition !== 'observed_gross')) {
    errors.push('economics.retentionDefinition 为必填字段且必须为 conditional_net 或 observed_gross');
  }

  const fbE = fallback.economics;
  const isTierCapMode =
    commMode === 'apple_small_biz' || commMode === 'apple_cn' || commMode === 'google_play';
  const usesYear2FeeDrop = commMode !== 'web2app';
  const enableSmallBizCap = checkBool(
    rawEcon,
    'enableSmallBizCap',
    'economics.enableSmallBizCap',
    fbE.enableSmallBizCap,
    isTierCapMode
  );
  const needCapState = isTierCapMode && enableSmallBizCap;
  const mergedEcon: ModelInputs['economics'] = {
    taxMode,
    taxRate: checkNum(rawEcon, 'taxRate', 'economics.taxRate', fbE.taxRate, 0, 1, true),
    initialRefundRate: checkNum(rawEcon, 'initialRefundRate', 'economics.initialRefundRate', fbE.initialRefundRate, 0, 1, true),
    renewalRefundRate: checkNum(rawEcon, 'renewalRefundRate', 'economics.renewalRefundRate', fbE.renewalRefundRate, 0, 1, true),
    annualRefundUplift: checkNum(rawEcon, 'annualRefundUplift', 'economics.annualRefundUplift', fbE.annualRefundUplift, 0, 1, true),
    retentionDefinition: rawEcon.retentionDefinition === 'observed_gross' ? 'observed_gross' : 'conditional_net',
    refundRevokesSubscriptionRate: checkNum(rawEcon, 'refundRevokesSubscriptionRate', 'economics.refundRevokesSubscriptionRate', fbE.refundRevokesSubscriptionRate, 0, 1, true),
    refundServiceUsageRatio: checkNum(rawEcon, 'refundServiceUsageRatio', 'economics.refundServiceUsageRatio', fbE.refundServiceUsageRatio, 0, 1, true),
    // Preserve exact fractional lifetimeActiveMonths (e.g. 3.49) without silent rounding! (Fixes R5-P0-09 / T39!)
    lifetimeActiveMonths: checkNum(rawEcon, 'lifetimeActiveMonths', 'economics.lifetimeActiveMonths', fbE.lifetimeActiveMonths, 1, 240, mergedSkus.lifetime.enabled),
    matureLtvHorizonMonths: checkNum(rawEcon, 'matureLtvHorizonMonths', 'economics.matureLtvHorizonMonths', fbE.matureLtvHorizonMonths, 12, 240, false, true),
    commissionMode: commMode,
    customCommissionRate: checkNum(rawEcon, 'customCommissionRate', 'economics.customCommissionRate', fbE.customCommissionRate, 0, 1, commMode === 'custom' || commMode === 'web2app'),
    web2appFixedFee: checkNum(rawEcon, 'web2appFixedFee', 'economics.web2appFixedFee', fbE.web2appFixedFee, 0, 100, commMode === 'web2app'),
    enableYear2FeeDrop: checkBool(rawEcon, 'enableYear2FeeDrop', 'economics.enableYear2FeeDrop', fbE.enableYear2FeeDrop, usesYear2FeeDrop),
    enableSmallBizCap,
    appleCnPreferentialEligible: checkBool(rawEcon, 'appleCnPreferentialEligible', 'economics.appleCnPreferentialEligible', fbE.appleCnPreferentialEligible, commMode === 'apple_cn'),
    priorYearQualifiedSmallBiz: checkBool(rawEcon, 'priorYearQualifiedSmallBiz', 'economics.priorYearQualifiedSmallBiz', fbE.priorYearQualifiedSmallBiz, needCapState),
    priorCalendarYearProceeds: checkNum(rawEcon, 'priorCalendarYearProceeds', 'economics.priorCalendarYearProceeds', fbE.priorCalendarYearProceeds, 0, 1e9, needCapState),
    launchMonthOfYear: checkNum(rawEcon, 'launchMonthOfYear', 'economics.launchMonthOfYear', fbE.launchMonthOfYear, 1, 12, needCapState, true),
    freeUserCogsPerInstall: checkNum(rawEcon, 'freeUserCogsPerInstall', 'economics.freeUserCogsPerInstall', fbE.freeUserCogsPerInstall, 0, 1e5, true),
    paidSubMonthlyCogs: checkNum(rawEcon, 'paidSubMonthlyCogs', 'economics.paidSubMonthlyCogs', fbE.paidSubMonthlyCogs, 0, 1e5, true),
    monthlyKolBudget: checkNum(rawEcon, 'monthlyKolBudget', 'economics.monthlyKolBudget', fbE.monthlyKolBudget, 0, 1e8, true),
    launchKolBudget: checkNum(rawEcon, 'launchKolBudget', 'economics.launchKolBudget', fbE.launchKolBudget, 0, 1e8, true),
    creativeAgencyPercent: checkNum(rawEcon, 'creativeAgencyPercent', 'economics.creativeAgencyPercent', fbE.creativeAgencyPercent, 0, 1, true),
    monthlyPayroll: checkNum(rawEcon, 'monthlyPayroll', 'economics.monthlyPayroll', fbE.monthlyPayroll, 0, 1e8, true),
    monthlyFixedInfra: checkNum(rawEcon, 'monthlyFixedInfra', 'economics.monthlyFixedInfra', fbE.monthlyFixedInfra, 0, 1e8, true),
    preLaunchSunkCost: checkNum(rawEcon, 'preLaunchSunkCost', 'economics.preLaunchSunkCost', fbE.preLaunchSunkCost, 0, 1e9, true),
    storePayoutLagDays: checkNum(rawEcon, 'storePayoutLagDays', 'economics.storePayoutLagDays', fbE.storePayoutLagDays, 0, 180, true, true),
    iaaPayoutLagDays: checkNum(rawEcon, 'iaaPayoutLagDays', 'economics.iaaPayoutLagDays', fbE.iaaPayoutLagDays, 0, 180, true, true),
    adPaymentLagDays: checkNum(rawEcon, 'adPaymentLagDays', 'economics.adPaymentLagDays', fbE.adPaymentLagDays, 0, 180, true, true),
  };

  const mergedSecondary = {
    consumableMonthlyArppu: checkNum(rawSec, 'consumableMonthlyArppu', 'secondary.consumableMonthlyArppu', fallback.secondary.consumableMonthlyArppu, 0, 1e5, true),
    consumableAvgOrderValue: checkNum(rawSec, 'consumableAvgOrderValue', 'secondary.consumableAvgOrderValue', fallback.secondary.consumableAvgOrderValue, 0.5, 1e5, true),
    freeUserIaaMonthlyArpu: checkNum(rawSec, 'freeUserIaaMonthlyArpu', 'secondary.freeUserIaaMonthlyArpu', fallback.secondary.freeUserIaaMonthlyArpu, 0, 1e4, true),
    freeUserAvgActiveMonths: checkNum(rawSec, 'freeUserAvgActiveMonths', 'secondary.freeUserAvgActiveMonths', fallback.secondary.freeUserAvgActiveMonths, 0, 120, true),
  };

  const mergedTargets = {
    evaluationWindowDays: checkNum(rawTgt, 'evaluationWindowDays', 'targets.evaluationWindowDays', fallback.targets.evaluationWindowDays, 0, 730, true, true),
    targetNetRoi: checkNum(rawTgt, 'targetNetRoi', 'targets.targetNetRoi', fallback.targets.targetNetRoi, 0.05, 20, true),
    targetPaybackDays: checkNum(rawTgt, 'targetPaybackDays', 'targets.targetPaybackDays', fallback.targets.targetPaybackDays, 1, 730, true, true),
  };

  const fxRate = checkNum(raw, 'fxRate', 'fxRate', 7.17, 0.1, 1000);

  // CRITICAL SAFETY RULE (fixes R4-P0-08 / T26!): Any validation error returns ZERO-activity neutral shell!
  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      inputs: createZeroNeutralInputs(),
    };
  }

  const sanitized: ModelInputs = {
    projectName: typeof raw.projectName === 'string' ? raw.projectName : fallback.projectName,
    presetId: typeof raw.presetId === 'string' ? raw.presetId : fallback.presetId,
    horizonMonths: raw.horizonMonths === 12 || raw.horizonMonths === 18 || raw.horizonMonths === 24 ? raw.horizonMonths : 24,
    displayCurrency: raw.displayCurrency === 'CNY' ? 'CNY' : 'USD',
    fxRate,
    acquisition: mergedAcq,
    funnel: mergedFunnel,
    skus: mergedSkus,
    tokenEconomy: mergedToken,
    secondary: mergedSecondary,
    economics: mergedEcon,
    targets: mergedTargets,
  };

  return {
    ok: true,
    errors: [],
    inputs: sanitized,
  };
}

export function sanitizeInputs(partial: unknown): ModelInputs {
  return validateAndSanitizeInputs(partial).inputs;
}
