import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { compareInvestment } from '../invest/model.mjs';
import { project } from '../payback/model.mjs';
import { runModel, validateAndSanitizeInputs } from '../../src/engine/index.ts';
import sample from '../../docs/examples/ai-subscription.json';
import { version } from '../../package.json';

const fields = [
  'installs',
  'cpi',
  'conversionPct',
  'price',
  'churnPct',
  'feePct',
  'service',
  'overhead',
  'upfront',
  'lagMonths',
];
const properties = Object.fromEntries(
  fields.map((name, i) => [
    name,
    {
      type: [0, 9].includes(i) ? 'integer' : 'number',
      minimum: 0,
      maximum: [2, 4, 5].includes(i) ? 100 : i === 9 ? 24 : 1e7,
    },
  ]),
);
function quick(values) {
  if (values.length !== fields.length) throw Error('Expected ' + fields.join(', '));
  values.forEach((v, i) => {
    const f = properties[fields[i]];
    if (!Number.isFinite(v) || v < 0 || v > f.maximum || (f.type === 'integer' && !Number.isInteger(v)))
      throw Error('Invalid ' + fields[i]);
  });
  const {
    rows,
    funding,
    milestones: [monthlyMonth, profitMonth, cashMonth],
  } = project(values);
  return {
    months: 24,
    monthlyMonth,
    profitMonth,
    cashMonth,
    peakFundingUSD: funding,
    endingCashUSD: rows.at(-1).cash,
    rows,
  };
}
function full(raw) {
  const parsed = validateAndSanitizeInputs(raw);
  if (!parsed.ok) throw Error(parsed.errors.join(' / '));
  const { monthly, ladder, totals: t } = runModel(parsed.inputs);
  const l = ladder.l4CumulativeAndCashflow;
  return {
    months: monthly.length,
    monthlyMonth: ladder.l3MonthlyOperatingProfit.sustainedMonth,
    profitMonth: l.sustainedProfitPaybackMonth,
    cashMonth: l.sustainedCashPaybackMonth,
    fullPaybackMonth: l.passed ? l.l4CompletePaybackMonth : null,
    peakFundingUSD: t.fullObligationPeakCashBurn,
    endingCashUSD: t.endingCashBalance,
    afterServiceUSD: t.postFulfillmentCumulativeProfit,
    tokenCostUSD: t.totalTokenApiCogs,
    packNetUSD: t.totalTokenPackNetRevenue,
    rows: monthly.map((m) => ({
      month: m.month,
      profit: m.operatingNetProfit,
      cash: m.cumulativeCashBalance,
      api: m.tokenApiCogs,
    })),
  };
}
const investmentFields = Object.fromEntries(
  ['months', 'upgrade', 'baseReceipts', 'baseCosts', 'newReceipts', 'newCosts', 'delay'].map((k) => {
    const time = k === 'months' || k === 'delay';
    return [
      k,
      { type: time ? 'integer' : 'number', minimum: k === 'months' ? 1 : 0, maximum: time ? 60 : 1e9 },
    ];
  }),
);
const tools = [
  {
    name: 'iap_payback',
    description:
      '24 monthly periods, USD, whole percentage points (6 means 6%). Service per payer per month. No taxes, refunds or trials.',
    inputSchema: { type: 'object', properties, required: fields, additionalProperties: false },
  },
  {
    name: 'iap_scenario',
    description:
      'Run an exported IAP Break-Even scenario with service obligations, daily cash, token packs and cohort renewals. Monetary outputs in USD.',
    inputSchema: {
      type: 'object',
      properties: { scenario: { type: 'object' } },
      required: ['scenario'],
      additionalProperties: false,
    },
  },
  {
    name: 'iap_invest',
    description:
      'Compare a one-time upgrade with maintaining an app. Enter USD net receipts and costs per month. Delay is the number of months before receipts change. New costs apply immediately.',
    inputSchema: {
      type: 'object',
      properties: investmentFields,
      required: Object.keys(investmentFields),
      additionalProperties: false,
    },
  },
];
function reply(m) {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string')
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
  if (!Object.hasOwn(m, 'id')) return;
  const { id, method, params: p } = m;
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  let result;
  if (method === 'initialize') {
    const supported = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
    result = {
      protocolVersion: supported.includes(p?.protocolVersion) ? p.protocolVersion : supported[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'iap-break-even', version },
    };
  } else if (method === 'ping') result = {};
  else if (method === 'tools/list') result = { tools };
  else if (method === 'tools/call') {
    const tool = tools.find((t) => t.name === p?.name);
    if (!tool) return fail(-32602, 'Unknown tool');
    const args = p.arguments;
    if (
      !args ||
      typeof args !== 'object' ||
      Object.keys(args).some((k) => !Object.hasOwn(tool.inputSchema.properties, k))
    )
      return fail(-32602, 'Invalid arguments');
    try {
      const report =
        tool === tools[0]
          ? quick(fields.map((k) => args[k]))
          : tool.name === 'iap_invest'
            ? compareInvestment(args)
            : full(args.scenario);
      result = { content: [{ type: 'text', text: JSON.stringify(report) }] };
    } catch (e) {
      result = { isError: true, content: [{ type: 'text', text: e.message }] };
    }
  } else return fail(-32601, 'Method not found');
  return { jsonrpc: '2.0', id, result };
}
const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'invest' && args.length === 1) {
    console.log(JSON.stringify(compareInvestment(JSON.parse(readFileSync(args[0], 'utf8')))));
  } else if (command === '--version') console.log(version);
  else if (command === '--help' || !command)
    console.log(
      'iap-break-even quick ' + fields.join(' ') + ' | full FILE.json | invest FILE.json | example | mcp',
    );
  else if (command === 'mcp') {
    for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
      let response;
      try {
        response = reply(JSON.parse(line));
      } catch {
        response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
      }
      if (response) console.log(JSON.stringify(response));
    }
  } else if (command === 'quick')
    console.log(JSON.stringify(quick(args.map((s) => (s.trim() ? Number(s) : NaN)))));
  else if (command === 'example') console.log(JSON.stringify(sample, null, 2));
  else if (command === 'full' && args.length === 1)
    console.log(JSON.stringify(full(JSON.parse(readFileSync(args[0], 'utf8')))));
  else
    throw Error(
      'Usage: node iap.mjs quick ' +
        fields.join(' ') +
        ' | full FILE.json | invest FILE.json | example | mcp',
    );
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
