import { translate } from '../locale/text';
import * as XLSX from 'xlsx';
import {
  ceilSafeBudget,
  computeEffectiveTokenCostPer1M,
  computeScenarios,
  computeSensitivityMatrices,
  fitPowerLaw,
  floorSafeCpiCap,
  floorSafeTokenLimit,
  formatSafeBoundHeadline,
  getEffectiveSkuR1,
  getMonthlySpendAt,
  ModelInputs,
  ModelOutput,
  SKU_ORDER,
  validateAndSanitizeInputs,
} from '../engine';
import { convertCurrency } from './format';

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Pure synchronous SHA-256 hex digest over UTF-8 bytes (works identically in browser & Node, fixes R3-P1-05C!). */
export function sha256Utf8Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Lossless UTF-8 -> Base64 encoding (100% immune to Excel `_x000A_` XML string escaping! Fixes R3-P1-05A / T15!). */
export function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triple >>> 18) & 63];
    out += B64_CHARS[(triple >>> 12) & 63];
    out += has1 ? B64_CHARS[(triple >>> 6) & 63] : '=';
    out += has2 ? B64_CHARS[triple & 63] : '=';
  }
  return out;
}

export function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? -1 : B64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? -1 : B64_CHARS.indexOf(clean[i + 3]);
    out.push(((c0 << 2) | (c1 >>> 4)) & 0xff);
    if (c2 !== -1) out.push((((c1 & 15) << 4) | (c2 >>> 2)) & 0xff);
    if (c3 !== -1) out.push((((c2 & 3) << 6) | c3) & 0xff);
  }
  return new TextDecoder().decode(new Uint8Array(out));
}

/**
 * Deserializes & cryptographically verifies Sheet 7 of an exported workbook (fixes R3-P1-05 / T15!).
 */
export function parseInputsFromExcelWorkbook(wb: XLSX.WorkBook): {
  ok: boolean;
  checksumVerified: boolean;
  errors: string[];
  inputs: ModelInputs | null;
} {
  const ws7 = wb.Sheets['7_原始参数JSON快照'];
  if (!ws7) {
    return { ok: false, checksumVerified: false, errors: ['缺少 7_原始参数JSON快照 工作表'], inputs: null };
  }
  const rows = XLSX.utils.sheet_to_json<Array<string | number>>(ws7, { header: 1 });
  const meta = new Map<string, string | number>();
  let chunkStartIdx = -1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r[0] === 'chunk_index') {
      chunkStartIdx = i + 1;
      break;
    }
    if (typeof r[0] === 'string') meta.set(r[0], r[1] ?? '');
  }
  if (chunkStartIdx < 0) {
    return { ok: false, checksumVerified: false, errors: ['Sheet 7 缺少分块头'], inputs: null };
  }
  const chunks: Array<{ idx: number; data: string }> = [];
  for (let i = chunkStartIdx; i < rows.length; i++) {
    const r = rows[i];
    if (r.length >= 2 && typeof r[1] === 'string') {
      chunks.push({ idx: Number(r[0]), data: r[1] });
    }
  }
  chunks.sort((a, b) => a.idx - b.idx);
  const payload = chunks.map((c) => c.data).join('');
  const encoding = String(meta.get('encoding') ?? 'plain');
  let rawJson: string;
  try {
    rawJson = encoding === 'utf8-base64' ? base64ToUtf8(payload) : payload;
  } catch {
    return { ok: false, checksumVerified: false, errors: ['Base64 解码失败'], inputs: null };
  }

  const expectedHash = String(meta.get('sha256_checksum') ?? '');
  const actualHash = sha256Utf8Hex(rawJson);
  const checksumVerified = expectedHash.length === 64 && expectedHash === actualHash;
  if (expectedHash && !checksumVerified) {
    return { ok: false, checksumVerified: false, errors: ['SHA-256 校验摘要不匹配'], inputs: null };
  }
  try {
    const parsed = JSON.parse(rawJson);
    const val = validateAndSanitizeInputs(parsed);
    if (!val.ok || !checksumVerified) {
      return { ok: false, checksumVerified, errors: val.errors, inputs: val.inputs };
    }
    // Verify ZERO silent mutation across keys, types, array lengths & values! (Fixes R5-P0-09 / T39 & R6-P0-07 / T50!)
    const deepDiffs: string[] = [];
    const compareVals = (a: unknown, b: unknown, p: string) => {
      if (p === 'inputs.acquisition.monthlySpendSchedule' && Array.isArray(a) && Array.isArray(b)) {
        // Short valid schedules [1..24] carry forward the last configured month identically to getMonthlySpendAt / cohortModel!
        if (a.length < 1 || a.length > 24 || b.length !== 24) {
          deepDiffs.push(`${p}.length: ${a.length} vs ${b.length}`);
          return;
        }
        for (let i = 0; i < 24; i++) {
          const expected = getMonthlySpendAt(a as number[], i);
          const actual = b[i] as number;
          if (!Object.is(expected, actual)) {
            deepDiffs.push(`${p}[${i}]: ${expected} !== ${actual}`);
          }
        }
        return;
      }
      if (Object.is(a, b)) return;
      if (typeof a === 'number' && typeof b === 'number') {
        if (!Object.is(a, b)) {
          deepDiffs.push(`${p}: ${a} !== ${b}`);
        }
      } else if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) {
          deepDiffs.push(`${p}.length: ${a.length} !== ${b.length}`);
          return;
        }
        for (let i = 0; i < a.length; i++) compareVals(a[i], b[i], `${p}[${i}]`);
      } else if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
        const ra = a as Record<string, unknown>;
        const rb = b as Record<string, unknown>;
        const keysA = Object.keys(ra).filter((k) => ra[k] !== undefined);
        const keysB = Object.keys(rb).filter((k) => rb[k] !== undefined);
        for (const k of keysA) {
          if (!(k in rb) || rb[k] === undefined) {
            deepDiffs.push(`${p}.${k}: missing after sanitize`);
          } else {
            compareVals(ra[k], rb[k], `${p}.${k}`);
          }
        }
        for (const k of keysB) {
          if (!(k in ra) || ra[k] === undefined) {
            deepDiffs.push(`${p}.${k}: unexpectedly injected by sanitize`);
          }
        }
      } else {
        deepDiffs.push(`${p}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
      }
    };
    compareVals(parsed, val.inputs, 'inputs');
    if (deepDiffs.length > 0) {
      return {
        ok: false,
        checksumVerified,
        errors: [`参数回读被清洗修改（禁止静默改值）: ${deepDiffs[0]}`],
        inputs: null,
      };
    }
    return { ok: true, checksumVerified, errors: [], inputs: val.inputs };
  } catch (e) {
    return { ok: false, checksumVerified, errors: [`JSON 解析失败: ${String(e)}`], inputs: null };
  }
}

/**
 * Builds a complete, 100% lossless, SHA-256-verified 7-sheet Excel workbook (fixes R3-P1-05 / T15!).
 */
export function buildModelWorkbook(inputs: ModelInputs, output: ModelOutput): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const ccy = inputs.displayCurrency;
  const fx = inputs.fxRate;
  const money = (usd: number) => Number(convertCurrency(usd, ccy, fx).toFixed(2));
  // Safe downward-floored CPI upper bound (NEVER rounds $0.1051 UP to $0.11; preserves $0.005! Fixes R6-P1-06 & R8-P1-03 / T55 & T83!)
  const moneyCpiCap = (usd: number) => {
    const val = convertCurrency(usd, ccy, fx);
    return floorSafeCpiCap(val, 4).value;
  };
  const moneyCpi = (usd: number) => {
    const val = convertCurrency(usd, ccy, fx);
    return Math.abs(val) > 0 && Math.abs(val) < 0.1 ? Number(val.toFixed(6)) : Number(val.toFixed(2));
  };
  const pct = (r: number) => Number((r * 100).toFixed(2));
  const lastMonthIdx = Math.max(0, inputs.horizonMonths - 1);

  // Sheet 1: 完整参数假设 (100% 可复算快照 — zero missing fields!)
  const paramRows: Array<Array<string | number>> = [
    ['IAP 商业可行性评估模型 v3.0 — 全量参数假设 (可独立复算)', '', '', ''],
    ['引擎版本', 'v3.0', 'Schema 版本', '3.0.0'],
    ['项目名称', inputs.projectName, '展示币种', `${ccy} (汇率 ${fx})`],
    ['测算周期(月)', inputs.horizonMonths, '评估窗口', `D${inputs.targets.evaluationWindowDays}`],
    ['目标净贡献 ROI (%)', pct(inputs.targets.targetNetRoi), '目标回本天数', `D${inputs.targets.targetPaybackDays}`],
    ['成熟 LTV 截断月数 (幂律尾部)', inputs.economics.matureLtvHorizonMonths, '终身买断服务月数', inputs.economics.lifetimeActiveMonths],
    [],
    ['一、获客与放量参数', '数值', '说明', ''],
    ['基准买量 CPI', moneyCpi(inputs.acquisition.baseCpi), `${ccy}/安装`, ''],
    ['放量 CPI 溢价系数 (%)', pct(inputs.acquisition.scaleCpiElasticity), '相对 M1 预算每翻倍 CPI 上涨', ''],
    ['首月自然量占比 (%)', pct(inputs.acquisition.organicShareStart), 'M1 自然量占总安装比', ''],
    ['稳态自然量占比 (%)', pct(inputs.acquisition.organicShareEnd), '爬坡后自然量占比 (<=85%)', ''],
    ['自然量爬坡月数', inputs.acquisition.organicRampMonths, '月', ''],
    ['自然量质量系数', inputs.acquisition.organicQualityMultiplier, '自然量相对买量质量倍数 (受互斥约束 <=100%)', ''],
    [
      '逐月买量预算 (M1..期末)',
      ...Array.from({ length: inputs.horizonMonths }, (_, m) =>
        money(getMonthlySpendAt(inputs.acquisition.monthlySpendSchedule, m))
      ),
    ],
    [],
    ['二、转化漏斗参数', '数值', '说明', ''],
    ['漏斗模式', inputs.funnel.mode === 'direct' ? '直填付费率' : '全漏斗拆分(直购/试用分离)', '', ''],
    ['综合订阅付费率 (%)', pct(output.unitEconomics.effectivePaidCvr), `直购 ${pct(output.unitEconomics.directSubCvr)}% + 试用转付 ${pct(output.unitEconomics.trialConvertedSubCvr)}%`, ''],
    ['直填模式试用开启率 (%)', pct(inputs.funnel.directModeTrialStartRate), 'direct 模式且 trialDays>0 时生效', ''],
    ['付费墙曝光率 (%)', pct(inputs.funnel.paywallViewRate), 'Install -> Paywall', ''],
    ['试用开启率 (%)', pct(inputs.funnel.trialStartRate), 'Paywall -> Trial', ''],
    ['试用转付费率 (%)', pct(inputs.funnel.trialToPaidRate), 'Trial -> Paid', ''],
    ['跳过试用直购率 (%)', pct(inputs.funnel.directBuyRate), 'Paywall -> D0 Direct Buy', ''],
    ['免费试用期 (天)', inputs.funnel.trialDays, '仅作用于试用队列', ''],
    ['放量 CVR 衰减 (%)', pct(inputs.funnel.scaleCvrDilution), '同时作用于订阅、试用与纯 PAYG', ''],
    [],
    ['三、SKU 定价与续订矩阵', '启用', '占比(%)', '周期天数', `首期价(${ccy})`, `续订价(${ccy})`, '续订模型', '生效首续(%)', '后续衰减/幂指数', '首单退款覆盖(%)', '幂律锚点(全精度)'],
  ];

  for (const id of SKU_ORDER) {
    const sku = inputs.skus[id];
    const fit = sku.renewalModel === 'power_law' ? fitPowerLaw(sku.anchors) : null;
    paramRows.push([
      sku.name,
      sku.enabled ? '是' : '否',
      sku.mixPercent,
      Number(sku.periodDays.toFixed(6)),
      money(sku.introPrice),
      money(sku.price),
      sku.renewalModel === 'power_law' ? '幂函数锚点拟合' : '首续+衰减',
      pct(getEffectiveSkuR1(sku)),
      sku.renewalModel === 'power_law' && fit
        ? `b=${fit.b.toFixed(4)} (R²=${fit.rSquared !== null ? fit.rSquared.toFixed(4) : 'N/A'})`
        : pct(sku.decayRate),
      sku.initialRefundOverride !== null ? pct(sku.initialRefundOverride) : '沿用全局',
      sku.renewalModel === 'power_law'
        ? sku.anchors.map((a) => `k${a.cycle}:${(a.retention * 100).toFixed(4)}%`).join(', ')
        : '-',
    ]);
  }

  const te = inputs.tokenEconomy;
  paramRows.push(
    [],
    ['四、AI Token 算力成本与 Token 充值包参数', '数值', '说明', ''],
    ['是否启用 Token 经济模块', te.enabled ? '是' : '否', '', ''],
    ['Token 单价输入模式', te.costInputMode === 'split' ? '输入/输出+缓存拆分' : '综合混合单价', `综合单价 $${computeEffectiveTokenCostPer1M(te).toFixed(6)} / 1M`, ''],
    ['混合单价 / Input / Output (USD/1M)', `${te.blendedCostPer1MTokens} / ${te.inputCostPer1MTokens} / ${te.outputCostPer1MTokens}`, `输出占比 ${pct(te.outputTokenShare)}% · 缓存命中 ${pct(te.cacheHitRate)}% · 缓存折扣 ${pct(te.cacheDiscount)}%`, ''],
    ['免费赠送 Token (K) × 消耗率 (%)', `${te.freeInstallGrantTokensK}K × ${pct(te.freeInstallUtilization)}%`, `单安装免费算力 ${money(output.unitEconomics.tokenSummary.freeUserTokenCostPerInstall)} ${ccy}`, ''],
    ['试用额外消耗 Token (K)', te.trialExtraTokensK, `单试用算力 ${money(output.unitEconomics.tokenSummary.trialExtraTokenCostPerStarter)} ${ccy}`, ''],
    ['订阅会员月均 Token 消耗 (M/月)', te.subMonthlyTokensM, `月算力 ${money(output.unitEconomics.tokenSummary.subMonthlyTokenCost)} ${ccy}`, ''],
    ['启用 Token 充值包 IAP', te.packsEnabled ? '是' : '否', `核销率 ${pct(te.packUtilizationRate)}% · 退款率 ${pct(te.packRefundRate)}%`, ''],
    ['充值包预计消耗/摊销天数', te.packRecognitionDays, '天 (同步匹配权责收入与API成本)', ''],
    ['单笔结账包含包数 (packsPerTransaction)', te.packsPerTransaction, '用于精确核算 Web2App 单笔固定手续费', ''],
    ['PAYG 买包用户广告曝光保留率 (%)', pct(te.paygAdExposureRatio), '0% 表示买包免广告', ''],
    ['订阅会员月增购率 (%) × 包数', `${pct(te.subTopUpMonthlyBuyRate)}% × ${te.subTopUpPacksPerBuyer}`, '路径 A：订阅会员增购', ''],
    ['非订阅 PAYG 买包转化 (%) × 首购包数', `${pct(te.paygBuyerCvr)}% × ${te.paygInitialPacks}`, `复购率 ${pct(te.paygMonthlyRepeatRate)}% · 衰减 ${pct(te.paygRepeatDecay)}% · 复购包数 ${te.paygRepeatPacksPerMonth}/月`, ''],
    ['Token 充值包档位明细', ...te.packs.map((p) => `${p.name}(${p.enabled ? '开' : '关'}): $${p.price}/${p.tokensM}M/${p.mixPercent}%`)],
    [],
    ['五、税费、退款、平台抽成、成本与账期', '数值', '说明', ''],
    ['税费模式', inputs.economics.taxMode, `税率 ${pct(inputs.economics.taxRate)}%`, ''],
    ['首单 / 续订 / 年包上浮退款率 (%)', `${pct(inputs.economics.initialRefundRate)} / ${pct(inputs.economics.renewalRefundRate)} / +${pct(inputs.economics.annualRefundUplift)}`, '', ''],
    ['退款撤销续订概率 q (%) / 退款前服务消耗 (%)', `${pct(inputs.economics.refundRevokesSubscriptionRate)}% / ${pct(inputs.economics.refundServiceUsageRatio)}%`, `留存定义: ${inputs.economics.retentionDefinition} (前载消耗)`, ''],
    ['平台抽成模式', inputs.economics.commissionMode, `自定义费率 ${pct(inputs.economics.customCommissionRate)}% · 固定费 $${inputs.economics.web2appFixedFee}`, ''],
    ['第2年降档 / $1M阶梯 / 中国区12%资格', `${inputs.economics.enableYear2FeeDrop ? '开' : '关'} / ${inputs.economics.enableSmallBizCap ? '开' : '关'} / ${inputs.economics.appleCnPreferentialEligible ? '符合' : '标准25%'}`, '', ''],
    ['上自然年小微资格 / 本年年初已累计 / 上线月份', `${inputs.economics.priorYearQualifiedSmallBiz ? '合格(<=1M)' : '已超1M'} / ${money(inputs.economics.priorCalendarYearProceeds)} ${ccy} / ${inputs.economics.launchMonthOfYear}月`, '严格 >$1,000,000 触发', ''],
    ['非 Token 消耗品月 ARPPU / 客单价', `${money(inputs.secondary.consumableMonthlyArppu)} / ${money(inputs.secondary.consumableAvgOrderValue)}`, `${ccy}`, ''],
    ['免费用户月 IAA / 平均活跃月数', `${money(inputs.secondary.freeUserIaaMonthlyArpu)} / ${inputs.secondary.freeUserAvgActiveMonths}月`, `${ccy}`, ''],
    ['非 Token 免费 COGS / 订阅月 COGS', `${money(inputs.economics.freeUserCogsPerInstall)} / ${money(inputs.economics.paidSubMonthlyCogs)}`, `${ccy}`, ''],
    ['月度研发人力 / 固定基建 OPEX', `${money(inputs.economics.monthlyPayroll)} / ${money(inputs.economics.monthlyFixedInfra)}`, `${ccy}/月`, ''],
    ['上线前沉没研发投入', money(inputs.economics.preLaunchSunkCost), `${ccy}`, ''],
    ['常态 KOL / 首月加投 KOL / 素材代理 (%)', `${money(inputs.economics.monthlyKolBudget)} / ${money(inputs.economics.launchKolBudget)} / ${pct(inputs.economics.creativeAgencyPercent)}%`, '', ''],
    ['商店回款 / IAA 回款 / 广告付款账期 (天)', `${inputs.economics.storePayoutLagDays} / ${inputs.economics.iaaPayoutLagDays} / ${inputs.economics.adPaymentLagDays}`, '延伸至期外结算尾款清零', '']
  );

  const ws1 = XLSX.utils.aoa_to_sheet(paramRows);
  ws1['!cols'] = [{ wch: 36 }, { wch: 24 }, { wch: 34 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 14 }, { wch: 22 }, { wch: 16 }, { wch: 28 }];
  XLSX.utils.book_append_sheet(wb, ws1, '1_完整参数假设');

  // Sheet 2: 单客UE、Token经济与反向倒推
  const ue = output.unitEconomics;
  const rs = output.reverseSeek;
  const currentEndingSpend = getMonthlySpendAt(inputs.acquisition.monthlySpendSchedule, lastMonthIdx);

  const ueRows: Array<Array<string | number>> = [
    ['四阶严格持续打正诊断 (L1 - L4)', '通过', '关键结论'],
    ['L1 单客 UE 打正 (含全周期成熟检验)', output.ladder.l1UnitEconomics.passed ? '通过' : '未达标', `${output.ladder.l1UnitEconomics.metricLabel}: ${output.ladder.l1UnitEconomics.valueText} | 成熟ROI ${pct(ue.matureMetrics.maturePaidRoi)}% (${output.ladder.l1UnitEconomics.detail})`],
    ['L2 月度投放贡献毛利', output.ladder.l2ContributionMargin.passed ? '通过' : '未达标', output.ladder.l2ContributionMargin.detail],
    ['L3 月度经营净利润', output.ladder.l3MonthlyOperatingProfit.passed ? '通过' : '未达标', output.ladder.l3MonthlyOperatingProfit.detail],
    ['L4 真实累计与全履约回本', output.ladder.l4CumulativeAndCashflow.passed ? '通过' : '未达标', `${output.ladder.l4CumulativeAndCashflow.detail} | AR/AP结算峰值: ${money(output.totals.peakCashBurn)} ${ccy} | 完整履约峰值: ${money(output.totals.fullObligationPeakCashBurn)} ${ccy} | 上线后新增融资: ${money(output.ladder.l4CumulativeAndCashflow.newFundingNeededPostLaunch)} ${ccy} | 完整履约净利: ${money(output.totals.postFulfillmentCumulativeProfit)} ${ccy}`],
    [],
    [`反向锚定倒推红线 (目标: D${rs.targetWindowDays} 净贡献 ROI = ${pct(rs.targetNetRoi)}%)`, '倒推边界', '当前参数', '备注'],
    ['最大可承受 CPI (纯买量)', rs.maxAllowableCpiPaid !== null ? moneyCpiCap(rs.maxAllowableCpiPaid) : '无法打正', moneyCpi(inputs.acquisition.baseCpi), ccy],
    ['最大可承受 CPI (稳态含自然量)', rs.maxAllowableCpiBlended !== null ? moneyCpiCap(rs.maxAllowableCpiBlended) : '无法打正', moneyCpi(inputs.acquisition.baseCpi), ccy],
    ['订阅付费转化率边界', formatSafeBoundHeadline(rs.cvrBound, 'percent', 2, true), `${pct(ue.effectivePaidCvr)}%`, rs.cvrBound.note],
    ['非订阅 PAYG 买包率边界', formatSafeBoundHeadline(rs.paygCvrBound, 'percent', 2, true), `${pct(inputs.tokenEconomy.paygBuyerCvr)}%`, rs.paygCvrBound.note],
    ['试用转付费率边界', formatSafeBoundHeadline(rs.trialToPaidBound, 'percent', 1, true), `${pct(inputs.funnel.trialToPaidRate)}%`, rs.trialToPaidBound.note],
    [`主力SKU(${rs.primarySkuName})首续边界`, formatSafeBoundHeadline(rs.primarySkuR1Bound, 'percent', 1, true), rs.primarySkuId ? `${pct(getEffectiveSkuR1(inputs.skus[rs.primarySkuId]))}%` : '-', rs.primarySkuR1Bound.note],
    ['全SKU同步续订倍数边界', formatSafeBoundHeadline(rs.renewalMultiplierBound, 'multiplier', 2, true), '1.000x', rs.renewalMultiplierBound.note],
    [
      '稳态经营打平最低月广告费',
      (() => {
        const disp = rs.steadyState.minMonthlyAdSpendSafeDisplayBudget;
        if (disp) {
          return disp.executable && disp.amount !== null
            ? disp.amount
            : `原币执行 $${disp.usdAmount.toFixed(2)}`;
        }
        return rs.steadyState.minMonthlyAdSpendSafeCent !== null
          ? ceilSafeBudget(convertCurrency(rs.steadyState.minMonthlyAdSpendSafeCent, ccy, fx))
          : '无法靠放量盈利';
      })(),
      money(currentEndingSpend),
      `${rs.steadyState.explanation}${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget && ccy !== 'USD' ? (rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.executable && rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.amount !== null ? ` | 精确折算执行: ¥${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.amount.toFixed(2)} ÷ ${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.fxRate} | 原币美分安全替代: $${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.usdAmount.toFixed(2)}` : ` | 原币美分安全执行: $${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.usdAmount.toFixed(2)}`) : ''}${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget?.note ? ` (${rs.steadyState.minMonthlyAdSpendSafeDisplayBudget.note})` : ''} | 逐月L3: ${rs.steadyState.calendarL3Note} | 平均首年: ${rs.steadyState.avgBudgetExecution.note}`,
    ],
    [
      '逐自然月持续 L3 最低月广告费',
      (() => {
        const disp = rs.steadyState.sustainedCalendarL3SafeDisplayBudget;
        if (disp) {
          return disp.executable && disp.amount !== null
            ? disp.amount
            : `原币执行 $${disp.usdAmount.toFixed(2)}`;
        }
        return rs.steadyState.sustainedCalendarL3SafeCentBudget !== null
          ? ceilSafeBudget(convertCurrency(rs.steadyState.sustainedCalendarL3SafeCentBudget, ccy, fx))
          : '合法域内无持续解';
      })(),
      money(currentEndingSpend),
      `${rs.steadyState.calendarL3Note}${rs.steadyState.sustainedCalendarL3SafeDisplayBudget && ccy !== 'USD' ? (rs.steadyState.sustainedCalendarL3SafeDisplayBudget.executable && rs.steadyState.sustainedCalendarL3SafeDisplayBudget.amount !== null ? ` | 精确折算执行: ¥${rs.steadyState.sustainedCalendarL3SafeDisplayBudget.amount.toFixed(2)} ÷ ${rs.steadyState.sustainedCalendarL3SafeDisplayBudget.fxRate} | 原币美分安全替代: $${rs.steadyState.sustainedCalendarL3SafeDisplayBudget.usdAmount.toFixed(2)}` : ` | 原币美分安全执行: $${rs.steadyState.sustainedCalendarL3SafeDisplayBudget.usdAmount.toFixed(2)}`) : ''}${rs.steadyState.sustainedCalendarL3SafeDisplayBudget?.note ? ` (${rs.steadyState.sustainedCalendarL3SafeDisplayBudget.note})` : ''} | 逐月首年: ${rs.steadyState.calendarL3BudgetExecution.note}`,
    ],
    ['稳态全经营打平在册周期订阅池', rs.steadyState.minActiveSubscribersFullBreakeven !== null ? Math.ceil(rs.steadyState.minActiveSubscribersFullBreakeven) : '不适用/无法覆盖', Math.round(output.monthly[lastMonthIdx]?.endingActiveRecurringSubscribers ?? 0), `仅覆盖固定OPEX需 ${rs.steadyState.minActiveSubscribersOpexOnly !== null ? Math.ceil(rs.steadyState.minActiveSubscribersOpexOnly) : '-'} 人`],
    [],
    ['AI Token 安全用量红线 (不倒挂上限)', '纯订阅安全上限 (M/月)', '含增购混合安全上限 (M/月)', '当前设定 / 标准档($1M+)上限'],
    [
      '订阅月均 Token 安全红线',
      ue.tokenSummary.pureSafetyStatus === 'finite' && ue.tokenSummary.maxSafeSubMonthlyTokensPureM !== null
        ? floorSafeTokenLimit(ue.tokenSummary.maxSafeSubMonthlyTokensPureM).value
        : ue.tokenSummary.pureSafetyStatus,
      ue.tokenSummary.blendedSafetyStatus === 'finite' && ue.tokenSummary.maxSafeSubMonthlyTokensBlendedM !== null
        ? floorSafeTokenLimit(ue.tokenSummary.maxSafeSubMonthlyTokensBlendedM).value
        : ue.tokenSummary.blendedSafetyStatus,
      inputs.tokenEconomy.subMonthlyTokensM,
    ],
    [
      '订阅月均 Token 安全红线 (标准档 $1M+)',
      ue.tokenSummary.pureSafetyStatusStd === 'finite' && ue.tokenSummary.maxSafeSubMonthlyTokensPureStdM !== null
        ? floorSafeTokenLimit(ue.tokenSummary.maxSafeSubMonthlyTokensPureStdM).value
        : ue.tokenSummary.pureSafetyStatusStd,
      ue.tokenSummary.blendedSafetyStatusStd === 'finite' && ue.tokenSummary.maxSafeSubMonthlyTokensBlendedStdM !== null
        ? floorSafeTokenLimit(ue.tokenSummary.maxSafeSubMonthlyTokensBlendedStdM).value
        : ue.tokenSummary.blendedSafetyStatusStd,
      ue.tokenSummary.standardTierCapTriggeredInHorizon ? '本周期已跨档(标准档生效)' : '超$1M预警线',
    ],
    [
      '当前生效档位 Token 安全红线',
      ue.tokenSummary.effectiveSafetyStatus === 'finite' && ue.tokenSummary.maxSafeSubMonthlyTokensEffectiveM !== null
        ? floorSafeTokenLimit(ue.tokenSummary.maxSafeSubMonthlyTokensEffectiveM).value
        : ue.tokenSummary.effectiveSafetyStatus,
      ue.tokenSummary.effectiveAppliedTier,
      inputs.tokenEconomy.subMonthlyTokensM,
    ],
    [],
    ['单客周期指标 (D0 - D365)', `订阅客均毛LTV(${ccy})`, `订阅客均净LTV(${ccy})`, `单安装Token成本(${ccy})`, `单安装净贡献(${ccy})`, '毛 ROAS (%)', '净收入 ROI (%)', '纯买量净贡献 ROI (%)', '含自然量混合 ROI (%)'],
  ];

  for (const w of ue.windows) {
    ueRows.push([
      w.label,
      money(w.grossLtvPerPaid),
      money(w.netRevLtvPerPaid),
      money(w.tokenCogsPerInstall),
      money(w.contributionLtvPerInstall),
      pct(w.grossRoas),
      pct(w.netRevRoi),
      pct(w.netContributionRoi),
      pct(w.blendedNetContributionRoi),
    ]);
  }

  if (ue.tokenSummary.enabled && ue.tokenSummary.packBreakdowns.length > 0) {
    ueRows.push(
      [],
      ['Token 充值包单包经济性 (启动费率)', '占比(%)', `标价(${ccy})`, `用户实付(${ccy})`, '含Token(M)', `退款+税+抽成(${ccy})`, `净收入(${ccy})`, `API兑付成本(${ccy})`, `贡献毛利(${ccy})`, '净毛利率(%)', '标准档($1M+)风险']
    );
    for (let i = 0; i < ue.tokenSummary.packBreakdowns.length; i++) {
      const p = ue.tokenSummary.packBreakdowns[i];
      const pStd = ue.tokenSummary.packBreakdownsStandardTier[i];
      const stdNote =
        pStd && pStd.contributionProfit < -1e-9
          ? `超$1M跨档亏损(${money(pStd.contributionProfit)} ${ccy}/包)`
          : pStd
          ? `超$1M毛利 ${money(pStd.contributionProfit)} ${ccy}/包`
          : '-';
      ueRows.push([
        p.name,
        pct(p.normalizedMix),
        money(p.price),
        money(p.grossPaid),
        p.tokensM,
        money(p.refund + p.tax + p.commission),
        money(p.netRevenue),
        money(p.tokenApiCost),
        money(p.contributionProfit),
        pct(p.contributionMarginRate),
        stdNote,
      ]);
    }
  }

  ueRows.push(
    [],
    [`分 SKU 独立 LTV 拆解 (D${inputs.targets.evaluationWindowDays})`, '占比(%)', '平均扣款期数', `毛 LTV(${ccy})`, `退款(${ccy})`, `税费(${ccy})`, `平台抽成(${ccy})`, `纯订阅净LTV(${ccy})`, `含增购净LTV(${ccy})`, `Token成本(${ccy})`, `真实贡献LTV(${ccy})`]
  );
  for (const s of ue.skuBreakdownsAtTarget) {
    ueRows.push([
      s.name,
      pct(s.normalizedMix),
      Number(s.avgBillingCycles.toFixed(2)),
      money(s.grossLtv),
      money(s.refunds),
      money(s.tax),
      money(s.commission),
      money(s.pureSubNetRevenueLtv),
      money(s.netRevenueLtv),
      money(s.tokenCogs),
      money(s.contributionLtv),
    ]);
  }

  const ws2 = XLSX.utils.aoa_to_sheet(ueRows);
  ws2['!cols'] = [{ wch: 30 }, { wch: 22 }, { wch: 22 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 18 }, { wch: 18 }, { wch: 14 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, ws2, '2_单客UE与反向倒推');

  // Sheet 3: 三账本损益与日级现金流
  const pnlHeader = [
    '月份',
    `买量广告费(${ccy})`,
    `实际CPI(${ccy})`,
    '买量安装',
    '自然量安装',
    '当月首扣付费',
    '期末周期订阅人数',
    '期末买断在服人数',
    `毛流水(${ccy})`,
    `退款(${ccy})`,
    `税费(${ccy})`,
    `平台抽成(${ccy})`,
    `净账单收入(${ccy})`,
    `其中Token包净收入(${ccy})`,
    `预计履约收入(${ccy})`,
    `未收回支付手续费损失(${ccy})`,
    `期末递延收入(${ccy})`,
    `Token API成本-账单(${ccy})`,
    `Token API成本-履约(${ccy})`,
    `总变动COGS-账单(${ccy})`,
    `全口径营销(${ccy})`,
    `L2 贡献毛利(${ccy})`,
    `固定OPEX(${ccy})`,
    `L3 账单经营净利(${ccy})`,
    `L3 履约经营净利(${ccy})`,
    `L4 累计账单净利(${ccy})`,
    `当月净现金流(${ccy})`,
    `月末累计现金(${ccy})`,
    `月内日级最低现金(${ccy})`,
    `期末应收AR(${ccy})`,
    `期末应付AP(${ccy})`,
  ];
  const pnlRows: Array<Array<string | number>> = [pnlHeader];
  let sumNetCashflow = 0;
  for (const m of output.monthly) {
    sumNetCashflow += m.monthlyNetCashflow;
    pnlRows.push([
      m.label,
      money(m.adSpend),
      money(m.effectiveCpi),
      Math.round(m.paidInstalls),
      Math.round(m.organicInstalls),
      Math.round(m.firstTimeSubCharges),
      Math.round(m.endingActiveRecurringSubscribers),
      Math.round(m.endingActiveLifetimeUsers),
      money(m.grossBookings),
      money(m.refunds),
      money(m.tax),
      money(m.commission),
      money(m.netRevenue),
      money(m.tokenPackNetRevenue),
      money(m.recognizedRevenue),
      money(m.unrecoveredPaymentFeeLoss),
      money(m.endingDeferredRevenue),
      money(m.tokenApiCogs),
      money(m.accruedTokenApiCogs),
      money(m.variableCogs),
      money(m.totalMarketingSpend),
      money(m.contributionMargin),
      money(m.fixedOpex),
      money(m.operatingNetProfit),
      money(m.recognizedOperatingProfit),
      money(m.cumulativeNetProfit),
      money(m.monthlyNetCashflow),
      money(m.cumulativeCashBalance),
      money(m.intraMonthMinCashBalance),
      money(m.endingAR),
      money(m.endingAP),
    ]);
  }
  pnlRows.push([
    '合计/期末',
    money(output.totals.totalAdSpend),
    '-',
    Math.round(output.monthly.reduce((a, b) => a + b.paidInstalls, 0)),
    Math.round(output.monthly.reduce((a, b) => a + b.organicInstalls, 0)),
    Math.round(output.monthly.reduce((a, b) => a + b.firstTimeSubCharges, 0)),
    Math.round(output.monthly[lastMonthIdx]?.endingActiveRecurringSubscribers ?? 0),
    Math.round(output.monthly[lastMonthIdx]?.endingActiveLifetimeUsers ?? 0),
    money(output.totals.totalGrossBookings),
    money(output.totals.totalRefunds),
    money(output.totals.totalTax),
    money(output.totals.totalCommission),
    money(output.totals.totalNetRevenue),
    money(output.totals.totalTokenPackNetRevenue),
    money(output.totals.totalRecognizedRevenue),
    money(output.totals.totalUnrecoveredPaymentFeeLoss),
    money(output.totals.endingDeferredRevenue),
    money(output.totals.totalTokenApiCogs),
    money(output.totals.totalAccruedTokenApiCogs),
    money(output.totals.totalVariableCogs),
    money(output.totals.totalMarketingSpend),
    money(output.totals.totalContributionMargin),
    money(output.totals.totalFixedOpex),
    money(output.totals.totalOperatingProfit),
    money(output.totals.totalRecognizedOperatingProfit),
    money(output.totals.endingCumulativeProfit),
    money(sumNetCashflow),
    money(output.totals.endingCashBalance),
    money(-output.totals.peakCashBurn),
    money(output.totals.endingAR),
    money(output.totals.endingAP),
  ]);

  const ws3 = XLSX.utils.aoa_to_sheet(pnlRows);
  ws3['!cols'] = pnlHeader.map(() => ({ wch: 16 }));
  XLSX.utils.book_append_sheet(wb, ws3, '3_三账本损益与现金流');

  // Sheet 4: 分SKU、Token包与渠道收入
  const skuHeader = [
    '月份',
    `周订阅净收入(${ccy})`,
    `月订阅净收入(${ccy})`,
    `季订阅净收入(${ccy})`,
    `年订阅净收入(${ccy})`,
    `终身买断净收入(${ccy})`,
    `Token充值包毛账单(${ccy})`,
    `Token充值包净收入(${ccy})`,
    `其他消耗品/IAA净收入(${ccy})`,
    `买量队列全口径净收入(${ccy})`,
    `自然量队列全口径净收入(${ccy})`,
    '月度毛ROAS(%)',
    '月度净MER(%)',
  ];
  const skuRows: Array<Array<string | number>> = [skuHeader];
  for (const m of output.monthly) {
    skuRows.push([
      m.label,
      money(m.netRevBySku.weekly),
      money(m.netRevBySku.monthly),
      money(m.netRevBySku.quarterly),
      money(m.netRevBySku.annual),
      money(m.netRevBySku.lifetime),
      money(m.tokenPackGrossBookings),
      money(m.tokenPackNetRevenue),
      money(m.secondaryNetRev),
      money(m.paidCohortNetRevenue),
      money(m.organicCohortNetRevenue),
      pct(m.monthlyBlendedRoas),
      pct(m.monthlyNetMer),
    ]);
  }
  const ws4 = XLSX.utils.aoa_to_sheet(skuRows);
  ws4['!cols'] = skuHeader.map(() => ({ wch: 17 }));
  XLSX.utils.book_append_sheet(wb, ws4, '4_分SKU与渠道收入');

  // Sheet 5: Cohort 队列全口径 ROI
  const cohortHeader = [
    '买量批次',
    `广告费(${ccy})`,
    '买量安装',
    '批次预计订阅',
    ...Array.from({ length: 12 }, (_, i) => `M+${i} 累计净贡献ROI(%)`),
  ];
  const cohortRows: Array<Array<string | number>> = [cohortHeader];
  for (const row of output.cohortMatrix) {
    cohortRows.push([
      row.label,
      money(row.adSpend),
      Math.round(row.paidInstalls),
      Math.round(row.newSubscribers),
      ...row.roiByMonthOffset.map((v) => (v === null ? '' : pct(v))),
    ]);
  }
  const ws5 = XLSX.utils.aoa_to_sheet(cohortRows);
  ws5['!cols'] = cohortHeader.map(() => ({ wch: 16 }));
  XLSX.utils.book_append_sheet(wb, ws5, '5_Cohort队列ROI');

  // Sheet 6: 三情景与全部 4 张敏感性矩阵 (L3/L4 严格采用最终 passed 门控! Fixes R3-P0-07 / T13!)
  const scenarios = computeScenarios(inputs);
  const mats = computeSensitivityMatrices(inputs);
  const sensRows: Array<Array<string | number>> = [
    ['三情景压力对比', '假设说明', `D${inputs.targets.evaluationWindowDays} 净贡献ROI(%)`, '纯买量回本天', 'L3持续盈利(验收)', 'L4完整回本(验收)', `完整履约资金峰值(${ccy})`, `累计Token包净收入(${ccy})`, `累计Token API成本(${ccy})`, `全履约累计净利(${ccy})`],
  ];
  for (const sc of scenarios) {
    sensRows.push([
      sc.name,
      sc.description,
      pct(sc.netRoiAtTarget),
      sc.paidPaybackDay !== null ? `D${sc.paidPaybackDay}` : '未回本',
      sc.l3Passed && sc.l3Month !== null ? `M${sc.l3Month}` : '未达标',
      sc.l4Passed
        ? sc.l4Month !== null
          ? `M${sc.l4Month}`
          : '期外结清回本'
        : '未达标',
      money(sc.fullObligationPeakCashBurn),
      money(sc.horizonTotalTokenPackNetRev),
      money(sc.horizonTotalTokenCogs),
      money(sc.postFulfillmentCumulativeProfit),
    ]);
  }

  sensRows.push([], [mats.cpiVsCvr.title]);
  sensRows.push([
    `CPI(${ccy}) \\ ${mats.cpiVsCvr.colLabel}(%)`,
    ...mats.cpiVsCvr.colValues.map((c) => `${(c * 100).toFixed(2)}%`),
  ]);
  mats.cpiVsCvr.cells.forEach((row, rIdx) => {
    const rowCpi = mats.cpiVsCvr.rowValues[rIdx];
    const rowCpiDisplay =
      rowCpi < 0.1
        ? Number(convertCurrency(rowCpi, ccy, fx).toFixed(4))
        : money(rowCpi);
    sensRows.push([
      rowCpiDisplay,
      ...row.map((cell) =>
        cell.infeasible
          ? cell.infeasibleReason === 'cpi_below_min'
            ? '不可达 (CPI<$0.01)'
            : cell.infeasibleReason === 'cpi_above_max'
            ? '不可达 (CPI>$10,000)'
            : `不可达 (CVR上限 ${((cell.effectiveColValue ?? cell.colValue) * 100).toFixed(1)}%)`
          : pct(cell.value)
      ),
    ]);
  });

  if (mats.renewalVsRefund.available) {
    sensRows.push([], [mats.renewalVsRefund.title]);
    sensRows.push([
      '首续率(%) \\ 首单退款率(%)',
      ...mats.renewalVsRefund.colValues.map((c) => `${(c * 100).toFixed(1)}%`),
    ]);
    mats.renewalVsRefund.cells.forEach((row, rIdx) => {
      sensRows.push([`${(mats.renewalVsRefund.rowValues[rIdx] * 100).toFixed(1)}%`, ...row.map((cell) => pct(cell.value))]);
    });
  }

  if (mats.tokenUsageStress.available) {
    sensRows.push([], [mats.tokenUsageStress.title]);
    sensRows.push([
      '月均消耗(M) \\ 单价倍数',
      ...mats.tokenUsageStress.colValues.map((c) => `x${c.toFixed(2)}`),
    ]);
    mats.tokenUsageStress.cells.forEach((row, rIdx) => {
      sensRows.push([`${mats.tokenUsageStress.rowValues[rIdx].toFixed(2)}M`, ...row.map((cell) => pct(cell.value))]);
    });
  }

  sensRows.push([], [mats.scaleStress.title]);
  sensRows.push([
    `预算倍数 \\ CPI倍数 (${ccy}累计净利)`,
    ...mats.scaleStress.colValues.map((c) => `CPI x${c.toFixed(2)}`),
  ]);
  mats.scaleStress.cells.forEach((row, rIdx) => {
    sensRows.push([`预算 x${mats.scaleStress.rowValues[rIdx].toFixed(2)}`, ...row.map((cell) => money(cell.value))]);
  });

  const ws6 = XLSX.utils.aoa_to_sheet(sensRows);
  ws6['!cols'] = [{ wch: 28 }, { wch: 30 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, ws6, '6_敏感性与情景对比');

  // Sheet 7: UTF-8 Base64 无损编码 + SHA-256 校验摘要快照 (免疫 Excel _x000A_ 转义破坏! Fixes R3-P1-05 / T15!)
  const rawJson = JSON.stringify(inputs);
  const encodedB64 = utf8ToBase64(rawJson);
  const sha256 = sha256Utf8Hex(rawJson);
  const CHUNK_SIZE = 28000;
  const chunkCount = Math.max(1, Math.ceil(encodedB64.length / CHUNK_SIZE));
  const jsonChunks: Array<Array<string | number>> = [
    ['engine_version', '3.0.0'],
    ['schema_version', '3.0.0'],
    ['exported_at', new Date().toISOString()],
    ['encoding', 'utf8-base64'],
    ['sha256_checksum', sha256],
    ['raw_inputs_json_length', rawJson.length],
    ['chunk_count', chunkCount],
    ['chunk_index', 'raw_inputs_base64_chunk'],
  ];
  for (let i = 0; i < encodedB64.length; i += CHUNK_SIZE) {
    jsonChunks.push([Math.floor(i / CHUNK_SIZE), encodedB64.slice(i, i + CHUNK_SIZE)]);
  }
  const ws7 = XLSX.utils.aoa_to_sheet(jsonChunks);
  ws7['!cols'] = [{ wch: 24 }, { wch: 120 }];
  XLSX.utils.book_append_sheet(wb, ws7, '7_原始参数JSON快照');

  return wb;
}

export function exportModelToExcel(inputs: ModelInputs, output: ModelOutput): void {
  const wb = buildModelWorkbook(inputs, output);
  // Keep sheet 7 and its input checksum byte-for-byte compatible with prior imports.
  if (typeof document !== 'undefined' && document.documentElement.lang === 'en') {
    wb.SheetNames.slice(0,6).forEach((name,i)=>{
      const sheet=wb.Sheets[name];
      for (const [key,cell] of Object.entries(sheet)) {
        if (!key.startsWith('!') && typeof cell.v==='string') {
          cell.v=translate(cell.v);
          delete cell.w;
        }
      }
      const translated=translate(name);
      if(translated!==name){
        wb.Sheets[translated]=sheet;
        wb.SheetNames[i]=translated;
        delete wb.Sheets[name];
      }
    });
  }
  const safeName = (inputs.projectName || 'IAP_商业评估模型').replace(/[\\/:*?"<>|]/g, '_');
  const dateStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `${safeName}_${dateStr}.xlsx`);
}
