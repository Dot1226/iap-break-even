export type SkuId = 'weekly' | 'monthly' | 'quarterly' | 'annual' | 'lifetime';

export type TaxMode =
  | 'tax_inclusive'        // Consumer price includes VAT: Tax = P*(1-r)*t/(1+t)
  | 'tax_exclusive'        // Tax added on top of listed price: Consumer pays P*(1+t), ExTax = P*(1-r)
  | 'effective_deduction'; // Blended effective deduction on gross: Tax = P*(1-r)*t

export type CommissionMode =
  | 'apple_standard'      // Apple App Store standard 30% (15% Y2+ continuous sub)
  | 'apple_small_biz'     // Apple Small Business 15% (calendar year $1M proceeds cap -> 30%)
  | 'apple_cn'            // Apple China Mainland 25% standard / 12% Y2+ & eligible small-biz
  | 'google_play'         // Google Play: 15% auto-renew subs from Day 1; non-sub 15% up to $1M/yr then 30%
  | 'web2app'             // Stripe/Web2App: % + fixed fee per tx; fee NOT refunded on refund (allows negative net)
  | 'custom';             // Custom flat % (optional Y2 drop)

export type RenewalModelType = 'cliff_decay' | 'power_law';

export type RetentionDefinition =
  | 'conditional_net'     // Survival S(k) applies conditionally to non-revoked users: Eligible_k = Charge_k*(1 - r_k*q)
  | 'observed_gross';     // S(k) is historical observed billing rate; capped by Eligible_{k-1}

export type FunnelMode = 'direct' | 'funnel';

export type DisplayCurrency = 'USD' | 'CNY';

export type TokenCostInputMode = 'blended' | 'split';

export interface RenewalAnchor {
  cycle: number;     // Billing cycle k >= 1
  retention: number; // Survival S(k) in (0, 1]
}

export interface SkuConfig {
  id: SkuId;
  name: string;
  enabled: boolean;
  mixPercent: number;                   // 0-100 (normalized across enabled SKUs)
  price: number;                        // Regular recurring listed price (USD)
  introPrice: number;                   // First-cycle listed price (USD)
  periodDays: number;                   // 7, DAYS_PER_MONTH, 3*DAYS_PER_MONTH, 365, 0 (lifetime)
  renewalModel: RenewalModelType;
  r1: number;                           // First renewal retention S(1) in [0, 1]
  decayRate: number;                    // Subsequent period step retention in [0, 0.995]
  anchors: RenewalAnchor[];             // Used when renewalModel === 'power_law'
  powerLawAOverride?: number | null;    // Internal exact override for power-law R1 solver/matrix (fixes R2-P1-04!)
  initialRefundOverride: number | null; // Optional SKU-specific initial refund rate
}

export interface TokenPackTier {
  id: string;
  name: string;
  enabled: boolean;
  mixPercent: number;   // Share of total pack purchases (0-100)
  price: number;        // Pack listed price (USD)
  tokensM: number;      // Included Tokens in millions (e.g. 2.0 = 2M Tokens)
}

export interface TokenEconomyConfig {
  enabled: boolean;
  costInputMode: TokenCostInputMode;
  blendedCostPer1MTokens: number;   // USD per 1M tokens ('blended' mode)
  inputCostPer1MTokens: number;     // USD per 1M input tokens ('split' mode)
  outputCostPer1MTokens: number;    // USD per 1M output tokens ('split' mode)
  outputTokenShare: number;         // Share of output tokens in total tokens [0, 1]
  cacheHitRate: number;             // Prompt cache hit rate on input tokens [0, 1]
  cacheDiscount: number;            // Discount on cached input tokens [0, 1] (e.g. 0.75)

  // Per-user token consumption (COGS)
  freeInstallGrantTokensK: number;  // Free tokens granted per install (K)
  freeInstallUtilization: number;   // Fraction of free grant actually consumed [0, 1]
  trialExtraTokensK: number;        // Extra tokens consumed per trial starter (K)
  subMonthlyTokensM: number;        // Average monthly included tokens consumed per active subscriber (M)

  // Token Top-Up IAP Packs (Consumable Credits)
  packsEnabled: boolean;
  packs: TokenPackTier[];
  packUtilizationRate: number;      // Realized token burn rate [0, 1]; (1 - rate) = breakage margin
  packRefundRate: number;           // Refund rate on token pack purchases [0, 1]
  packRecognitionDays: number;      // Expected consumption/recognition window in days (e.g. 30)
  packsPerTransaction: number;      // Max packs bundled per single-buyer checkout order (>= 1, capped per event! Fixes T64!)
  paygAdExposureRatio: number;      // Fraction of IAA ads still shown to PAYG buyers [0, 1] (fixes R2-P1-07!)
  paygAdFreeTiming?: 'full_lifecycle' | 'post_first_purchase'; // Explicit ad-free timing for delayed PAYG buyers (fixes R7-P1-08 / T74!)

  // Path A: Active subscribers buying extra Token Packs
  subTopUpMonthlyBuyRate: number;   // Fraction of active subscribers buying packs each month [0, 1]
  subTopUpPacksPerBuyer: number;    // Avg packs purchased per top-up buyer per month

  // Path B: Non-subscribers buying Token Packs Pay-As-You-Go (PAYG)
  paygBuyerCvr: number;             // Fraction of non-sub installs who buy token packs [0, 1]
  paygInitialPacks: number;         // Avg packs bought on D0 first purchase
  paygMonthlyRepeatRate: number;    // Month-1 repeat purchase rate among PAYG buyers [0, 1]
  paygRepeatDecay: number;          // Subsequent monthly retention of PAYG repeaters [0, 0.98]
  paygRepeatPacksPerMonth: number;  // Avg packs per active PAYG repeater per month
}

export interface AcquisitionConfig {
  baseCpi: number;                  // Base Paid CPI (USD)
  scaleCpiElasticity: number;       // CPI uplift per doubling of spend above M1 refSpend
  organicShareStart: number;        // M1 organic share of total installs [0, 0.85]
  organicShareEnd: number;          // Steady-state organic share of total installs [0, 0.85]
  organicRampMonths: number;        // Months to ramp organic share (1-24)
  organicQualityMultiplier: number; // Organic CVR relative to Paid CVR
  monthlySpendSchedule: number[];   // Length 24, USD per month
  fixedRefSpend?: number | null;    // Optional frozen elasticity baseline spend (USD) preserved across budget backfill (Fixes R11-P0-03 / T129!)
  spendRampPreset: {
    m1DailySpend: number;
    peakDailySpend: number;
    rampMonths: number;
  };
}

export interface FunnelConfig {
  mode: FunnelMode;
  directPaidCvr: number;            // Used when mode === 'direct'
  directModeTrialStartRate: number; // Explicit install->trial rate when mode === 'direct' & trialDays > 0 (fixes R2-P1-01!)
  paywallViewRate: number;          // Install -> Paywall View ('funnel' mode)
  trialStartRate: number;           // Paywall View -> Trial Start ('funnel' mode)
  trialToPaidRate: number;          // Trial Start -> First Paid Charge ('funnel' mode)
  directBuyRate: number;            // Paywall View -> Direct Buy without Trial (D0, 'funnel' mode)
  trialDays: number;                // 0, 3, 7, 14 days
  scaleCvrDilution: number;         // CVR drop per doubling of spend above refSpend (applies to Subs & PAYG!)
}

export interface SecondaryMonetizationConfig {
  consumableMonthlyArppu: number;   // Optional non-token consumable gross spend per active paid sub / month
  consumableAvgOrderValue: number;  // Avg transaction price per consumable order
  freeUserIaaMonthlyArpu: number;   // Ad net revenue per active free user / month
  freeUserAvgActiveMonths: number;  // Avg active lifespan of free users for IAA
}

export interface EconomicsConfig {
  taxMode: TaxMode;
  taxRate: number;                  // Statutory VAT/Sales Tax rate (or effective rate)
  initialRefundRate: number;        // Initial charge refund rate
  renewalRefundRate: number;        // Renewal charge refund rate
  annualRefundUplift: number;       // Extra refund rate on Annual SKU
  retentionDefinition: RetentionDefinition;
  refundRevokesSubscriptionRate: number; // Conditional probability q that a refund revokes future renewals [0, 1]
  refundServiceUsageRatio: number;  // Fraction of cycle service/tokens consumed before refund (front-loaded! Fixes R2-P1-02!)
  lifetimeActiveMonths: number;     // Active COGS & top-up lifespan for Lifetime purchasers (months)
  matureLtvHorizonMonths: number;   // Actuarial horizon for non-geometric power-law tails (default 36m)

  commissionMode: CommissionMode;
  customCommissionRate: number;     // Used for 'web2app' or 'custom'
  web2appFixedFee: number;          // Fixed fee per checkout transaction in USD (e.g. 0.30)
  enableYear2FeeDrop: boolean;      // Drop standard fee after 365 days continuous sub
  enableSmallBizCap: boolean;       // Enable $1M calendar-year threshold switching
  appleCnPreferentialEligible: boolean; // Independent Apple CN 12% eligibility (fixes R2-P0-05!)
  priorYearQualifiedSmallBiz: boolean;  // Whether prior calendar year qualified (<= $1M proceeds; fixes R2-P0-05!)
  priorCalendarYearProceeds: number;    // Current calendar-year YTD proceeds already accrued before M1 launch (USD)
  launchMonthOfYear: number;            // 1..12 calendar month when M1 starts (default 1 = Jan; fixes R2-P0-05!)

  freeUserCogsPerInstall: number;   // Non-token one-time variable COGS per install (USD)
  paidSubMonthlyCogs: number;       // Non-token variable COGS per active paid sub / month (USD)
  monthlyKolBudget: number;         // Recurring monthly KOL / PR budget (USD)
  launchKolBudget: number;          // M1 extra launch KOL / PR spend (USD)
  creativeAgencyPercent: number;    // Creative + agency fee % of paid ad spend
  monthlyPayroll: number;           // Fixed monthly R&D/Ops payroll (USD)
  monthlyFixedInfra: number;        // Fixed monthly cloud/SaaS/advisor/office (USD)
  preLaunchSunkCost: number;        // Sunk R&D/setup cost prior to M1 (USD)
  storePayoutLagDays: number;       // Platform payout lag in days (0-60)
  iaaPayoutLagDays: number;         // Ad network IAA payout lag in days (0-60)
  adPaymentLagDays: number;         // Ad network payment terms in days (0-45)
}

export interface TargetConfig {
  evaluationWindowDays: number;     // Target ROI window T (30, 60, 90, 180, 365)
  targetNetRoi: number;             // Target Net Contribution ROI ratio (e.g. 1.2 = 120%)
  targetPaybackDays: number;        // Target payback horizon (days)
}

export interface ModelInputs {
  projectName: string;
  presetId: string;
  horizonMonths: 12 | 18 | 24;
  displayCurrency: DisplayCurrency;
  fxRate: number;
  acquisition: AcquisitionConfig;
  funnel: FunnelConfig;
  skus: Record<SkuId, SkuConfig>;
  tokenEconomy: TokenEconomyConfig;
  secondary: SecondaryMonetizationConfig;
  economics: EconomicsConfig;
  targets: TargetConfig;
}

export interface PowerLawFit {
  a: number;
  b: number;
  rSquared: number | null; // Unclamped honest R^2 (can be negative! Fixes R2-P1-03!)
}

export interface TokenPackEconomics {
  id: string;
  name: string;
  normalizedMix: number;
  price: number;
  tokensM: number;
  grossPaid: number;
  refund: number;
  tax: number;
  commission: number;
  netRevenue: number;
  tokenApiCost: number;
  contributionProfit: number;
  contributionMarginRate: number;
}

export type TokenSafetyStatus = 'not_applicable' | 'unlimited' | 'already_negative' | 'finite' | 'uncertain';

export interface TokenUnitEconomicsSummary {
  enabled: boolean;
  effectiveCostPer1MTokens: number;
  freeUserTokenCostPerInstall: number;
  trialExtraTokenCostPerStarter: number;
  subMonthlyTokenCost: number;
  subTotalMonthlyVariableCogs: number;
  // Two mathematically exact safety redlines (fixes R2-P0-01, R3-P1-01 & R11-P0-09 / T135!):
  maxSafeSubMonthlyTokensPureM: number | null;    // Pure subscription only (launch tier)
  maxSafeSubMonthlyTokensBlendedM: number | null; // Includes net contribution of top-up packs & consumables (launch tier)
  maxSafeSubMonthlyTokensM: number | null;        // Alias for pure redline (safest default!)
  pureSafetyStatus: TokenSafetyStatus;            // Independent status for pure subscription (launch tier)
  blendedSafetyStatus: TokenSafetyStatus;         // Independent status for blended subscription + top-ups (launch tier)
  safetyStatus: TokenSafetyStatus;                // Alias for pureSafetyStatus
  // Standard-tier ($1M+) & Preferential-tier Token safety redlines + effective realized-tier redline (Fixes R11-P1-04 / T139 & R12-P1-03 / T157!):
  maxSafeSubMonthlyTokensPurePrefM?: number | null;
  maxSafeSubMonthlyTokensBlendedPrefM?: number | null;
  pureSafetyStatusPref?: TokenSafetyStatus;
  blendedSafetyStatusPref?: TokenSafetyStatus;
  maxSafeSubMonthlyTokensPureStdM: number | null;
  maxSafeSubMonthlyTokensBlendedStdM: number | null;
  pureSafetyStatusStd: TokenSafetyStatus;
  blendedSafetyStatusStd: TokenSafetyStatus;
  maxSafeSubMonthlyTokensEffectiveM: number | null;
  effectiveSafetyStatus: TokenSafetyStatus;
  effectiveAppliedTier: 'preferential' | 'standard' | 'mixed_cap_crossed';
  safetyUncertainReason?: 'negative_divergent' | 'positive_divergent' | 'tail_precision_uncertain' | null;
  weightedPackPrice: number;
  weightedPackTokensM: number;
  weightedPackGrossPaid: number;
  weightedPackNetRevenue: number;
  weightedPackTokenCost: number;
  weightedPackContribution: number;
  weightedPackMarginRate: number;
  packBreakdowns: TokenPackEconomics[];
  packBreakdownsStandardTier: TokenPackEconomics[]; // Standard 30% tier check (fixes R2-P2-06!)
  hasLossMakingPack: boolean;
  hasStandardTierLossMakingPack: boolean;           // Explicit standard-tier ($1M+) pack loss risk (fixes R9-P1-05 / T103B!)
  standardTierCapTriggeredInHorizon: boolean;       // True when actual simulation crossed $1M cap (fixes R9-P1-05 / T103B!)
}

export interface SkuLtvBreakdown {
  skuId: SkuId;
  name: string;
  normalizedMix: number;
  grossLtv: number;
  refunds: number;
  tax: number;
  commission: number;
  pureSubNetRevenueLtv: number; // Strictly subscription revenue (excluding top-ups/consumables)
  netRevenueLtv: number;        // Total net revenue per subscriber (incl. top-ups & consumables)
  variableCogs: number;
  nonTokenCogs: number;
  subIncludedTokenCogs: number;
  tokenCogs: number;            // subIncludedTokenCogs + subTopUpTokenCogs
  subTopUpNetRev: number;
  subTopUpTokenCogs: number;
  otherConsumableNetRev: number;
  contributionLtv: number;
  avgBillingCycles: number;
  avgActiveMonths: number;      // Net non-refunded active months
  avgServiceMonths: number;     // Service/token consumption months (includes pre-refund usage!)
  effectiveTakeRate: number;
}

export interface WindowMetric {
  day: number;
  label: string;
  grossLtvPerPaid: number;
  netRevLtvPerPaid: number;
  contributionLtvPerPaid: number;
  grossLtvPerInstall: number;
  netRevLtvPerInstall: number;
  contributionLtvPerInstall: number;
  grossRoas: number;
  netRevRoi: number;
  netContributionRoi: number;
  blendedNetContributionRoi: number;
  tokenPackNetRevPerInstall: number;
  tokenCogsPerInstall: number;
}

export interface UnitEconomicsResult {
  hasEnabledSubSku: boolean;
  hasRecurringSubSku: boolean;
  effectiveCapActiveAtLaunch: boolean; // True when priorYearQualified===false or YTD > $1M at M1!
  directSubCvr: number;
  trialConvertedSubCvr: number;
  trialStartInstallRate: number;
  effectivePaidCvr: number;
  effectiveOrganicCvr: number;
  effectivePaygInstallCvr: number;     // (1 - effectivePaidCvr) * paygBuyerCvr
  totalPayingInstallCvr: number;       // effectivePaidCvr + effectivePaygInstallCvr (<= 1.0!)
  cpa: number | null;                  // Subscription CPA (null if no subs)
  paygCpa: number | null;              // PAYG Buyer CPA (fixes R2-P1-06!)
  firstChargeGrossArppu: number;
  firstChargeNetArppu: number;
  paygFirstOrderNetArppu: number;
  d0GrossRoas: number;
  d0NetRoi: number;
  targetWindowMetrics: WindowMetric;
  standardTierNetRoiAtTarget: number;
  windows: WindowMetric[];
  dailyRoiCurve: Array<{
    day: number;
    grossRoas: number;
    netRevRoi: number;
    netContributionRoi: number;
    blendedNetContributionRoi: number;
  }>;
  skuBreakdownsAtTarget: SkuLtvBreakdown[];
  tokenSummary: TokenUnitEconomicsSummary;
  waterfallAtTarget: {
    grossBookings: number;
    refunds: number;
    tax: number;
    commission: number;
    netRevenue: number;
    nonTokenCogs: number;
    tokenCogs: number;
    variableCogs: number;
    contributionProfit: number;
    effectiveTakeRate: number;
    basisLabel: string;
  };
  paidPaybackDay: number | null;      // Sustained paid payback day (proven across full horizon + post-50yr cycle trough stepper! Fixes R11-P1-08 / T143!)
  firstPaidPaybackDay: number | null;
  paybackRelapsed: boolean;
  paybackStatus: 'sustained' | 'relapsed' | 'beyond_window' | 'never';
  blendedPaybackDay: number | null;
  ltvToCac365: number;
  matureMetrics: {
    horizonMonths: number;
    exactAnalyticalTailUsed: boolean; // True ONLY when ALL enabled SKU/PAYG tails converged analytically!
    matureTailConverged: boolean;     // False if any divergent p<=1 power-law or rho>=1 tail exists
    tailPrecisionUncertain: boolean;  // True if irrational Abel or quadrature error bound could not prove dollar precision (Fixes R10-P1-01 / T119 & R12-P0-09 / T153!)
    tailErrorDollarBound?: number;    // Certified upper bound on numerical tail quadrature error in USD per install (Fixes R12-P0-09 / T153!)
    hasNegativeDivergentTail: boolean;// True if a divergent tail has strictly negative per-cycle contribution
    contributionLtvPerPaid: number;
    pureSubNetRevPerPaid: number;
    subServiceMonthsPerPaid: number;
    subTopUpContribPerPaid: number;
    otherConsumableNetRevPerPaid: number;
    contributionLtvPerInstallPaid: number;
    contributionLtvPerInstallOrganic: number;
    capEligibleProceedsPerInstallPaid: number;
    capEligibleProceedsPerInstallOrganic: number;
    avgActiveSubMonthsPerPaid: number;
    avgActiveRecurringSubMonthsPerPaid: number; // Strictly recurring subs (excluding Lifetime! Fixes R2-P1-09!)
    avgMonthlyContributionPerActiveSub: number;
    maturePaidRoi: number;
    matureBlendedRoi: number;
  };
}

export interface MonthlyRecord {
  month: number;
  label: string;
  adSpend: number;
  effectiveCpi: number;
  effectivePaidCvr: number;
  paidInstalls: number;
  organicInstalls: number;
  totalInstalls: number;
  organicShare: number;
  trialStarts: number;
  firstTimeSubCharges: number;
  cohortExpectedNewSubs: number;
  newPaidSubscribers: number;
  newOrganicSubscribers: number;
  totalNewSubscribers: number;
  activeSubMonths: number;
  endingActiveSubscribers: number;          // Total active service users (recurring + lifetime)
  endingActiveRecurringSubscribers: number; // Strictly recurring subscribers (fixes R2-P1-09!)
  endingActiveLifetimeUsers: number;        // Active lifetime users still within service window
  grossBookings: number;
  grossBySku: Record<SkuId, number>;
  netRevBySku: Record<SkuId, number>;
  tokenPackGrossBookings: number;
  tokenPackNetRevenue: number;
  secondaryNetRev: number;
  iaaNetRevenue: number;
  refunds: number;
  tax: number;
  commission: number;
  netRevenue: number;
  recognizedRevenue: number;                // Strictly non-negative positive fulfillment revenue locked to tx-day net bookings!
  unrecoveredPaymentFeeLoss: number;        // Immediate non-deferred payment fee losses on refunded orders (fixes R3-P0-02!)
  endingDeferredRevenue: number;
  paidCohortNetRevenue: number;
  organicCohortNetRevenue: number;
  tokenApiCogs: number;                     // Bookings/committed Token API cost
  accruedTokenApiCogs: number;              // Fulfillment-matched accrued Token API cost (fixes R2-P0-03!)
  freeAndTrialTokenCogs: number;
  subIncludedTokenCogs: number;
  tokenPackFulfillmentCogs: number;         // Upfront committed pack API cost
  accruedTokenPackCogs: number;             // Amortized pack API cost matching recognizedRevenue!
  nonTokenVariableCogs: number;
  variableCogs: number;                     // Bookings-basis variable COGS
  accruedVariableCogs: number;              // Fulfillment-matched variable COGS (fixes R2-P0-03!)
  grossMargin: number;
  recognizedGrossMargin: number;            // recognizedRevenue - accruedVariableCogs!
  kolAndCreativeSpend: number;
  totalMarketingSpend: number;
  contributionMargin: number;
  fixedOpex: number;
  operatingNetProfit: number;               // Bookings-basis L3 operating profit
  recognizedOperatingProfit: number;        // Fulfillment-matched L3 operating profit (fixes R2-P0-03!)
  cumulativeNetProfit: number;
  cumulativeRecognizedProfit: number;
  cashInflow: number;
  cashOutflow: number;
  monthlyNetCashflow: number;
  cumulativeCashBalance: number;
  intraMonthMinCashBalance: number;
  endingAR: number;
  endingAP: number;
  monthlyBlendedRoas: number;
  monthlyNetMer: number;
  smallBizCapTriggered: boolean;
}

export interface BreakevenLadder {
  hasBusinessActivity: boolean; // False on 0-spend/0-revenue empty model (fixes R2-P0-09!)
  l1UnitEconomics: {
    passed: boolean;
    metricLabel: string;
    valueText: string;
    detail: string;
    paybackDay: number | null;
    paybackRelapsed: boolean;
    roiAtTarget: number;
    maturePaidRoi: number;
    meetsPaybackTarget: boolean;
  };
  l2ContributionMargin: {
    passed: boolean;
    firstMonth: number | null;
    sustainedMonth: number | null;
    peakMonthlyValue: number;
    detail: string;
  };
  l3MonthlyOperatingProfit: {
    passed: boolean;
    firstMonth: number | null;
    sustainedMonth: number | null;
    recognizedFirstMonth: number | null;
    recognizedSustainedMonth: number | null;
    lastMonthValue: number;
    lastMonthRecognizedValue: number;
    detail: string;
  };
  l4CumulativeAndCashflow: {
    passed: boolean;
    firstProfitPaybackMonth: number | null;
    sustainedProfitPaybackMonth: number | null;
    firstCashPaybackMonth: number | null;
    sustainedCashPaybackMonth: number | null;
    l4CompletePaybackMonth: number | null;    // max(sustainedProfit, sustainedCash) when both in-horizon (fixes R4-P1-01 / T28!)
    horizonPeakCashBurn: number;              // Max deficit inside M1..M_horizon
    peakCashBurn: number;                     // Full AR/AP runoff max deficit
    peakCashBurnDay: number;
    peakCashBurnMonth: number;
    fullObligationPeakCashBurn: number;       // Day-by-day trajectory incl. post-horizon service COGS!
    fullObligationPeakCashBurnDay: number;
    fullObligationPeakCashBurnMonth: number;
    unfulfilledFutureCogs: number;       // Unavoidable post-horizon service/token COGS of sold orders
    newFundingNeededPostLaunch: number;  // max(0, peakCashBurn - preLaunchSunkCost)
    endingCumulativeProfit: number;
    endingRecognizedCumulativeProfit: number;
    postFulfillmentCumulativeProfit: number; // endingCumulativeProfit - unfulfilledFutureCogs
    endingCashBalance: number;
    endingAR: number;
    endingAP: number;
    postHorizonSettledCash: number;
    detail: string;
  };
}

export type SolverBoundStatus =
  | 'min_bound'
  | 'max_bound'
  | 'range'
  | 'multi_range'
  | 'zero_needed'
  | 'always_feasible'
  | 'infeasible';

export interface SolverBound {
  status: SolverBoundStatus;
  minVal: number | null;
  maxVal: number | null;
  intervals: Array<[number, number]>; // Complete disjoint feasible intervals! (Fixes R2-P0-07!)
  note: string;
}

export interface SafeDisplayBudget {
  currency: DisplayCurrency;
  fxRate: number;
  usdAmount: number;
  executedUsdAmount: number; // Exact USD equivalent of the published displayed amount (amount/fxRate when executable, else usdAmount! Fixes R12-P0-05 / T149!)
  amount: number | null; // Verified executable 2-decimal amount in displayCurrency (or null if 2-decimal conversion jumps over a cliff!)
  executable: boolean;
  note: string;
}

export interface BudgetExecutionReport {
  budgetUsd: number | null;
  currentYearExecutable: boolean;
  tierEligibilityCurrentYearOk: boolean;
  launchYearOperatingProfit: number | null;
  launchYearFirstMonthProfit: number | null;
  preferentialRestoreMonth: number | null;
  note: string;
}

export interface ReverseGoalSeekResult {
  targetWindowDays: number;
  targetNetRoi: number;
  maxAllowableCpiPaid: number | null;
  maxAllowableCpiBlended: number | null;
  cpiHeadroomPercent: number | null;
  cvrBound: SolverBound;
  minRequiredPaidCvr: number | null;
  paygCvrBound: SolverBound; // Independent PAYG buyer CVR solver (fixes R2-P0-07 & R2-P1-06!)
  trialToPaidBound: SolverBound;
  minRequiredTrialToPaid: number | null;
  cvrGapPercent: number | null;
  renewalMultiplierBound: SolverBound;
  minRenewalMultiplier: number | null;
  primarySkuId: SkuId | null;
  primarySkuName: string;
  primarySkuR1Bound: SolverBound;
  minPrimarySkuR1: number | null;
  renewalFeasible: boolean;
  steadyState: {
    matureBlendedReturnMultiple: number;
    effectiveCapApplied: boolean; // True if steady-state scale exceeds $1M/yr or prior year exceeded cap!
    canScaleToBreakeven: boolean;
    infeasibleReason:
      | 'positive_divergent_tail'
      | 'negative_divergent_tail'
      | 'tail_precision_uncertain'
      | 'negative_unit_return'
      | 'tier_cap_blocked'
      | 'elasticity_blocked'
      | 'exceeds_max_budget'
      | null;
    scaleBlockedByElasticity: boolean;
    scaleBlockedByTierCap: boolean;
    scaleBlockedByBudgetCap: boolean;
    theoreticalMinMonthlyAdSpend: number | null;
    monthlyFixedBurden: number;
    minMonthlyAdSpend: number | null;
    minMonthlyAdSpendSafeCent: number | null; // Verified executable cent-rounded minimum monthly ad spend (never jumps over tier cliff! Fixes R10-P0-01 / T108!)
    minMonthlyAdSpendSafeDisplayBudget: SafeDisplayBudget | null; // Verified display-currency safe cent budget (NEVER double-ceils over Apple cap! Fixes R11-P0-01 / T127!)
    minDailyAdSpend: number | null;
    minMonthlyPaidInstalls: number | null;
    minActiveSubscribersOpexOnly: number | null;
    minActiveSubscribersFullBreakeven: number | null;
    avgMonthlyContributionPerActiveSub: number;
    referenceBaselineSpend: number; // Elasticity refSpend locked during solving (Fixes R11-P0-03 / T129!)
    avgFeasibleIntervals: Array<[number, number]>; // Complete bounded intervals for average steady-state breakeven
    currentYearExecutable: boolean; // False if tier cap OR actual cold-start Year-1 operating profit is negative (fixes R5-P1-05, R6-P1-01, R9-P1-01, R11-P0-02!)
    tierEligibilityCurrentYearOk: boolean; // Strictly whether $1M tier qualification is available in Year 1
    launchYearOperatingProfit: number | null; // Actual cold-start Year-1 operating net profit at recommended constant spend
    launchYearFirstMonthProfit: number | null; // Actual M1 cold-start operating net profit
    currentYearNote: string;
    preferentialRestoreMonth: number | null; // Actual month when preferential tier restores
    avgBudgetExecution: BudgetExecutionReport; // Dedicated Year-1 & tier report for average steady-state budget (Fixes R11-P1-01 / T136!)
    calendarL3BudgetExecution: BudgetExecutionReport; // Dedicated Year-1 & tier report for sustained calendar L3 budget (Fixes R11-P1-01 / T136!)
    sustainedCalendarL3Feasible: boolean; // True ONLY if EVERY single calendar month in repeating steady year has operatingNetProfit >= 0
    sustainedCalendarL3MinMonthlyAdSpend: number | null; // Minimum constant monthly ad spend achieving sustained calendar-month L3
    sustainedCalendarL3MaxMonthlyAdSpend: number | null; // Rightmost feasible upper bound (or MAX_MONTHLY_AD_SPEND if unbounded above! Fixes R11-P0-03 / T129!)
    sustainedCalendarL3Intervals: Array<[number, number]>; // Complete bounded feasible intervals [lo, hi] for sustained calendar L3! (Fixes R11-P0-03 / T129!)
    sustainedCalendarL3SafeCentBudget: number | null; // Exact cent-ceiled safe minimum monthly ad spend
    sustainedCalendarL3SafeDisplayBudget: SafeDisplayBudget | null; // Verified display-currency safe cent budget (Fixes R11-P0-01 / T127!)
    worstCalendarMonthProfitAtAvgSpend: number | null; // Worst calendar month profit when running constant avg steady spend
    calendarL3Note: string;
    explanation: string;
  };
}

export interface SensitivityCell {
  rowValue: number;
  colValue: number;
  effectiveRowValue?: number;
  effectiveColValue?: number;
  infeasible?: boolean;
  infeasibleReason?: 'cpi_below_min' | 'cpi_above_max' | 'cvr_above_max';
  value: number;
  secondaryValue?: number;
}

export interface SensitivityMatrix {
  title: string;
  available: boolean;
  unavailableReason?: string;
  rowLabel: string;
  colLabel: string;
  rowValues: number[];
  colValues: number[];
  cells: SensitivityCell[][];
  baseRowIdx: number;
  baseColIdx: number;
}

export interface ScenarioSummary {
  id: 'conservative' | 'base' | 'optimistic';
  name: string;
  description: string;
  cpiMultiplier: number;
  cvrMultiplier: number;
  renewalMultiplier: number;
  refundMultiplier: number;
  tokenCostMultiplier: number;
  netRoiAtTarget: number;
  paidPaybackDay: number | null;
  l3Passed: boolean;
  l4Passed: boolean;
  l3Month: number | null;
  l4Month: number | null;
  peakCashBurn: number;
  fullObligationPeakCashBurn: number;
  horizonTotalNetRevenue: number;
  horizonTotalTokenPackNetRev: number;
  horizonTotalTokenCogs: number;
  horizonEndingCumProfit: number;
  postFulfillmentCumulativeProfit: number;
}

export interface CohortSummaryRow {
  cohortMonth: number;
  label: string;
  adSpend: number;
  paidInstalls: number;
  newSubscribers: number;
  cumulativeNetRevByMonthOffset: Array<number | null>;
  roiByMonthOffset: Array<number | null>;
}

export interface ModelOutput {
  unitEconomics: UnitEconomicsResult;
  monthly: MonthlyRecord[];
  totals: {
    totalAdSpend: number;
    totalMarketingSpend: number;
    totalInstalls: number;
    totalNewSubscribers: number;
    totalGrossBookings: number;
    totalRefunds: number;
    totalTax: number;
    totalCommission: number;
    totalNetRevenue: number;
    totalRecognizedRevenue: number;
    totalUnrecoveredPaymentFeeLoss: number;
    endingDeferredRevenue: number;
    totalTokenPackGrossBookings: number;
    totalTokenPackNetRevenue: number;
    totalTokenApiCogs: number;
    totalAccruedTokenApiCogs: number;
    totalNonTokenVariableCogs: number;
    totalVariableCogs: number;
    totalAccruedVariableCogs: number;
    totalContributionMargin: number;
    totalFixedOpex: number;
    totalOperatingProfit: number;
    totalRecognizedOperatingProfit: number;
    endingCumulativeProfit: number;
    endingRecognizedCumulativeProfit: number;
    unfulfilledFutureCogs: number;
    postFulfillmentCumulativeProfit: number;
    endingCashBalance: number;
    endingAR: number;
    endingAP: number;
    postHorizonSettledCash: number;
    horizonPeakCashBurn: number;
    peakCashBurn: number;
    peakCashBurnDay: number;
    peakCashBurnMonth: number;
    fullObligationPeakCashBurn: number;
    fullObligationPeakCashBurnDay: number;
    fullObligationPeakCashBurnMonth: number;
    overallBlendedRoas: number;
    overallNetMer: number;
    skuNetRevenueTotals: Record<SkuId, number>;
    paidNetRevenueTotal: number;
    organicNetRevenueTotal: number;
  };
  ladder: BreakevenLadder;
  reverseSeek: ReverseGoalSeekResult;
  cohortMatrix: CohortSummaryRow[];
}
