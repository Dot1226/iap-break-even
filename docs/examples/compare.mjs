// Bundle with the command in README.md, then run from the project root.
// node dist/compare.cjs [path/to/scenario.json] [cpi1 cpi2 ...]
import { readFileSync } from 'node:fs';
import { runModel, validateAndSanitizeInputs } from '../../src/engine/index.ts';

function compare() {
  const [file = 'docs/examples/ai-subscription.json', ...args] = process.argv.slice(2);
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof raw?.acquisition?.baseCpi !== 'number') {
    throw new Error('Expected a saved scenario with acquisition.baseCpi.');
  }
  const parsed = validateAndSanitizeInputs(raw);
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
  const baseline = parsed.inputs;
  const base = baseline.acquisition.baseCpi;
  const bids = args.length ? args.map(Number) : [base, Number((base * 0.9).toPrecision(14)), Number((base * 1.1).toPrecision(14))];

  return bids.map(cpi => {
    if (!(Number.isFinite(cpi) && cpi > 0)) throw new Error('CPI must be a positive number.');
    const input = structuredClone(baseline);
    input.acquisition.baseCpi = cpi;
    const check = validateAndSanitizeInputs(input);
    if (!check.ok) throw new Error(check.errors.join('\n'));
    const { ladder, totals } = runModel(check.inputs);
    const recovery = ladder.l4CumulativeAndCashflow;
    return {
      cpiUSD: check.inputs.acquisition.baseCpi,
      windowDays: check.inputs.targets.evaluationWindowDays,
      unitROI: ladder.l1UnitEconomics.roiAtTarget,
      afterServiceUSD: totals.postFulfillmentCumulativeProfit,
      peakFundingUSD: totals.fullObligationPeakCashBurn,
      paybackMonth: recovery.passed ? recovery.l4CompletePaybackMonth : null,
    };
  });
}

try {
  console.log(JSON.stringify(compare(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
