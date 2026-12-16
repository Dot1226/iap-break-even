import ai from '../docs/examples/ai-subscription.json';
import { buildSpendSchedule, cloneInputs, ModelInputs, PRESETS, validateAndSanitizeInputs } from './engine';

interface Case {
  id: string;
  name: string;
  question: string;
  variable: string;
  choices: number[];
  unit: 'usd' | 'percent' | 'days' | 'millions';
  base: string;
  apply: (inputs: ModelInputs, value: number) => void;
}

// Each comparison starts from a fresh preset. URL parameters only select known values.
export const cases: Case[] = [
  { id: 'cpi', name: 'AI 订阅 · 买量回本', question: '账面已经赚钱，还够支付老用户未来的推理成本吗？',
    variable: '基准 CPI', choices: [2.45, 2, 1.5, 1.1], unit: 'usd', base: 'example',
    apply: (x,v) => { x.acquisition.baseCpi = v; } },
  { id: 'usage', name: 'AI 订阅 · 人均用量', question: '订阅收入不变，每人多用 80 万 Token 会怎样？',
    variable: '订阅月均用量', choices: [1.6, 2.4, 3.2], unit: 'millions', base: 'example',
    apply: (x,v) => { x.tokenEconomy.subMonthlyTokensM = v; } },
  { id: 'packs', name: 'Token 包 · 核销率', question: '充值包卖得一样多，用户全部用完后每包还赚多少？',
    variable: '充值包核销率', choices: [80, 60, 100], unit: 'percent', base: 'example',
    apply: (x,v) => { x.tokenEconomy.packUtilizationRate = v / 100; } },
  { id: 'trial', name: '年付 · 试用转化', question: '7 天试用结束后，多留住多少用户才能回本？',
    variable: '试用转付费率', choices: [34, 44, 50], unit: 'percent', base: 'annual_trial_heavy',
    apply: (x,v) => { x.funnel.trialToPaidRate = v / 100; } },
  { id: 'refund', name: '年付 · 退款压力', question: '付费人数相同，首扣退款增加会吃掉多少利润？',
    variable: '基础首扣退款率', choices: [4.5, 10, 15], unit: 'percent', base: 'annual_trial_heavy',
    apply: (x,v) => { x.economics.initialRefundRate = v / 100; } },
  { id: 'cash', name: '现金流 · 渠道账期', question: '利润不变，回款慢一个月需要多备多少钱？',
    variable: '渠道回款账期', choices: [35, 7, 60], unit: 'days', base: 'annual_trial_heavy',
    apply: (x,v) => { x.economics.storePayoutLagDays = v; } },
  { id: 'renewal', name: '健身工具 · 首次续订', question: '周订阅占 75%，改善首续能提前几个月回本？',
    variable: '周订阅首续率', choices: [62, 72, 82], unit: 'percent', base: 'standard_sub',
    apply: (x,v) => { x.acquisition.baseCpi = 1.25; x.skus.weekly.r1 = v / 100; } },
  { id: 'scale', name: '增长 · 买量放大', question: '日预算翻倍，新增付费和资金需求也会翻倍吗？',
    variable: '峰值日预算', choices: [3000, 6000, 9000, 12000], unit: 'usd', base: 'annual_trial_heavy',
    apply: (x,v) => {
      x.acquisition.baseCpi = 2;
      const ramp = x.acquisition.spendRampPreset;
      ramp.peakDailySpend = v;
      x.acquisition.monthlySpendSchedule = buildSpendSchedule(ramp.m1DailySpend, v, ramp.rampMonths, 24);
    } },
  { id: 'web', name: 'Web2App · 支付成本', question: '每笔多收 30 美分，两年累计差多少？',
    variable: '每笔固定费', choices: [0.30, 0, 0.60], unit: 'usd', base: 'web2app_stripe',
    apply: (x,v) => { x.economics.web2appFixedFee = v; } },
];

export function loadCase(query: string) {
  const params = new URLSearchParams(query);
  const item = cases.find(c => c.id === params.get('case'));
  if (!item) return null;
  const value = item.choices.find(n => String(n) === params.get('v')) ?? item.choices[0];
  const source = item.base === 'example' ? ai : PRESETS.find(p => p.id === item.base)?.inputs;
  const validated = validateAndSanitizeInputs(structuredClone(source));
  if (!validated.ok) throw Error(validated.errors.join(', '));
  const inputs = cloneInputs(validated.inputs);
  item.apply(inputs, value);
  return { item, value, inputs };
}
