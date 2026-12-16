import { ModelInputs, ModelOutput } from './types';
import { computeUnitEconomics } from './economics';
import { runCohortAndFinancials, SimulationPackUsageFlags } from './cohortModel';
import { computeReverseGoalSeek } from './solver';
import { evaluateWeightedTokenPack, getEffectivePacksPerTxForEvent } from './tokenEconomy';

export * from './types';
export * from './presets';
export * from './retention';
export * from './tokenEconomy';
export * from './economics';
export * from './cohortModel';
export * from './solver';

export function runModel(inputs: ModelInputs): ModelOutput {
  const unitEconomics = computeUnitEconomics(inputs);
  let packUsage: SimulationPackUsageFlags | null = null;
  const financials = runCohortAndFinancials(inputs, unitEconomics, {
    onPackUsage: (u) => {
      packUsage = u;
    },
  });

  // Reconcile REALIZED commission tier & Token pack/subscription economics from actual transaction exposure!
  // (Fixes R9-P1-05, R11-P1-03 / T138, R11-P1-04 / T139, R12-P1-03 / T157 & R13-P1-04 / T179!)
  const te = inputs.tokenEconomy;
  const ts = unitEconomics.tokenSummary;
  const simUsage = packUsage as SimulationPackUsageFlags | null;
  const anyStdOrder = simUsage?.anyStandardTierOrderOccurred ?? financials.monthly.some((m) => m.smallBizCapTriggered);
  const anyPrefOrder = simUsage?.anyPreferentialOrderOccurred ?? false;
  const realizedCapForPacks = anyStdOrder
    ? true
    : anyPrefOrder
    ? false
    : unitEconomics.effectiveCapActiveAtLaunch;

  if (te.enabled && te.packsEnabled && simUsage !== null) {
    const dynamicCaps: number[] = [];
    if (simUsage.subTopUpOccurred) {
      dynamicCaps.push(getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.subTopUpPacksPerBuyer)));
    }
    if (simUsage.paygD0Occurred) {
      dynamicCaps.push(getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygInitialPacks)));
    }
    if (simUsage.paygRepeatOccurred) {
      dynamicCaps.push(getEffectivePacksPerTxForEvent(te.packsPerTransaction, Math.max(1, te.paygRepeatPacksPerMonth)));
    }
    if (dynamicCaps.length > 0 || realizedCapForPacks !== unitEconomics.effectiveCapActiveAtLaunch) {
      const evalCaps = dynamicCaps.length > 0 ? dynamicCaps : [Math.max(1, te.packsPerTransaction || 1)];
      const tightestCap = Math.min(...evalCaps);
      const dynStats = evaluateWeightedTokenPack(te, inputs.economics, realizedCapForPacks, tightestCap);
      const dynStatsStd = evaluateWeightedTokenPack(te, inputs.economics, true, tightestCap);
      const anyDynLoss = evalCaps.some((cap) =>
        evaluateWeightedTokenPack(te, inputs.economics, realizedCapForPacks, cap).breakdowns.some(
          (b) => b.contributionProfit < -1e-9
        )
      );
      const anyDynStdLoss = evalCaps.some((cap) =>
        evaluateWeightedTokenPack(te, inputs.economics, true, cap).breakdowns.some(
          (b) => b.contributionProfit < -1e-9
        )
      );
      const rawRate = dynStats.netRevenue > 0 ? dynStats.contributionProfit / dynStats.netRevenue : -1;
      ts.weightedPackPrice = dynStats.price;
      ts.weightedPackTokensM = dynStats.tokensM;
      ts.weightedPackGrossPaid = dynStats.grossPaid;
      ts.weightedPackNetRevenue = dynStats.netRevenue;
      ts.weightedPackTokenCost = dynStats.tokenApiCost;
      ts.weightedPackContribution = dynStats.contributionProfit;
      ts.weightedPackMarginRate = Number.isFinite(rawRate) ? rawRate : dynStats.contributionProfit >= 0 ? 0 : -1e9;
      ts.packBreakdowns = dynStats.breakdowns;
      ts.packBreakdownsStandardTier = dynStatsStd.breakdowns;
      ts.hasLossMakingPack = anyDynLoss;
      ts.hasStandardTierLossMakingPack = anyDynStdLoss;
    }
  }

  if (anyStdOrder) {
    ts.standardTierCapTriggeredInHorizon = true;
    ts.effectiveAppliedTier = anyPrefOrder ? 'mixed_cap_crossed' : 'standard';
    ts.maxSafeSubMonthlyTokensEffectiveM = ts.maxSafeSubMonthlyTokensPureStdM;
    ts.effectiveSafetyStatus = ts.pureSafetyStatusStd;
    if (ts.enabled && ts.hasStandardTierLossMakingPack) {
      ts.hasLossMakingPack = true;
    }
  } else if (anyPrefOrder) {
    // 100% of actual orders received preferential tier (e.g. Dec launch $1M YTD with $0 Dec spend -> Jan reset! Fixes R12-P1-03 / T157 & R13-P1-04 / T179!)
    ts.standardTierCapTriggeredInHorizon = false;
    ts.effectiveAppliedTier = 'preferential';
    if (ts.maxSafeSubMonthlyTokensPurePrefM !== undefined) {
      ts.maxSafeSubMonthlyTokensEffectiveM = ts.maxSafeSubMonthlyTokensPurePrefM;
      ts.maxSafeSubMonthlyTokensPureM = ts.maxSafeSubMonthlyTokensPurePrefM;
      ts.maxSafeSubMonthlyTokensM = ts.maxSafeSubMonthlyTokensPurePrefM;
    }
    if (ts.maxSafeSubMonthlyTokensBlendedPrefM !== undefined) {
      ts.maxSafeSubMonthlyTokensBlendedM = ts.maxSafeSubMonthlyTokensBlendedPrefM;
    }
    if (ts.pureSafetyStatusPref !== undefined) {
      ts.effectiveSafetyStatus = ts.pureSafetyStatusPref;
      ts.pureSafetyStatus = ts.pureSafetyStatusPref;
      ts.safetyStatus = ts.pureSafetyStatusPref;
    }
    if (ts.blendedSafetyStatusPref !== undefined) {
      ts.blendedSafetyStatus = ts.blendedSafetyStatusPref;
    }
  } else {
    ts.standardTierCapTriggeredInHorizon = false;
  }
  const reverseSeek = computeReverseGoalSeek(inputs, unitEconomics);

  return {
    ...financials,
    reverseSeek,
  };
}
