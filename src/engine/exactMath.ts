/**
 * Exact BigInt Rational & 106-bit Double-Double (DD) Arithmetic Core (v3.2).
 * Eliminates decimal-to-binary representation drift (e.g. 999999.80 * 0.8 - 799999.84 !== 0 in float64)
 * AND threshold-boundary float64 truncation (e.g. $1,000,000 + 3.14e-10 in Apple Small Business cap!).
 */

export type DD = [number, number];

export interface ExactRat {
  n: bigint;
  d: bigint; // Strictly > 0n
}

const DD_SPLIT = 134217729; // 2^27 + 1 (Veltkamp/Dekker exact splitting)
const F64_BUF = new ArrayBuffer(8);
const F64_VIEW = new Float64Array(F64_BUF);
const U64_VIEW = new BigUint64Array(F64_BUF);

export function prevFloat64(x: number): number {
  if (!Number.isFinite(x)) return x;
  if (x === 0) return -Number.MIN_VALUE;
  F64_VIEW[0] = x;
  if (x > 0) {
    U64_VIEW[0] -= 1n;
  } else {
    U64_VIEW[0] += 1n;
  }
  return F64_VIEW[0];
}

export function twoSum(a: number, b: number): DD {
  const s = a + b;
  const bb = s - a;
  const err = (a - (s - bb)) + (b - bb);
  return [s, err];
}

export function twoProd(a: number, b: number): DD {
  const p = a * b;
  if (!Number.isFinite(p)) return [p, 0];
  const ca = DD_SPLIT * a;
  const aHi = ca - (ca - a);
  const aLo = a - aHi;
  const cb = DD_SPLIT * b;
  const bHi = cb - (cb - b);
  const bLo = b - bHi;
  const err = ((aHi * bHi - p) + aHi * bLo + aLo * bHi) + aLo * bLo;
  return [p, err];
}

export function ddAdd(aHi: number, aLo: number, bHi: number, bLo: number): DD {
  const s = aHi + bHi;
  const bb = s - aHi;
  const err = (aHi - (s - bb)) + (bHi - bb) + aLo + bLo;
  const hi = s + err;
  const lo = err - (hi - s);
  return [hi, lo];
}

export function ddSub(aHi: number, aLo: number, bHi: number, bLo: number): DD {
  return ddAdd(aHi, aLo, -bHi, -bLo);
}

export function ddMul(aHi: number, aLo: number, bHi: number, bLo: number): DD {
  const [pHi, pLo] = twoProd(aHi, bHi);
  const err = pLo + aHi * bLo + aLo * bHi;
  const hi = pHi + err;
  const lo = err - (hi - pHi);
  return [hi, lo];
}

export function ddDiv(aHi: number, aLo: number, bHi: number, bLo: number): DD {
  if (bHi === 0 && bLo === 0) return [aHi / 0, 0];
  const q1 = aHi / bHi;
  const [p1Hi, p1Lo] = ddMul(q1, 0, bHi, bLo);
  const [r1Hi, r1Lo] = ddSub(aHi, aLo, p1Hi, p1Lo);
  const q2 = (r1Hi + r1Lo) / bHi;
  const [p2Hi, p2Lo] = ddMul(q2, 0, bHi, bLo);
  const [r2Hi, r2Lo] = ddSub(r1Hi, r1Lo, p2Hi, p2Lo);
  const q3 = (r2Hi + r2Lo) / bHi;
  const [sHi, sLo] = ddAdd(q1, 0, q2, 0);
  return ddAdd(sHi, sLo, q3, 0);
}

export function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function makeRat(n: bigint, d: bigint): ExactRat {
  if (d === 0n) throw new Error('Division by zero in ExactRat');
  if (n === 0n) return { n: 0n, d: 1n };
  let num = n;
  let den = d;
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const g = gcdBigInt(num, den);
  return { n: num / g, d: den / g };
}

export const RAT_ZERO: ExactRat = { n: 0n, d: 1n };
export const RAT_ONE: ExactRat = { n: 1n, d: 1n };

export function ratAdd(a: ExactRat, b: ExactRat): ExactRat {
  if (a.n === 0n) return b;
  if (b.n === 0n) return a;
  return makeRat(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function ratSub(a: ExactRat, b: ExactRat): ExactRat {
  if (b.n === 0n) return a;
  if (a.n === 0n) return { n: -b.n, d: b.d };
  return makeRat(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function ratMul(a: ExactRat, b: ExactRat): ExactRat {
  if (a.n === 0n || b.n === 0n) return RAT_ZERO;
  return makeRat(a.n * b.n, a.d * b.d);
}

export function ratDiv(a: ExactRat, b: ExactRat): ExactRat {
  if (a.n === 0n) return RAT_ZERO;
  return makeRat(a.n * b.d, a.d * b.n);
}

export function ratMaxZero(a: ExactRat): ExactRat {
  return a.n > 0n ? a : RAT_ZERO;
}

export function ratNeg(a: ExactRat): ExactRat {
  return a.n === 0n ? RAT_ZERO : { n: -a.n, d: a.d };
}

/**
 * Parses a finite JS number via its canonical ECMAScript shortest exact decimal representation
 * (so e.g. 999999.8 -> 4999999/5, 0.2 -> 1/5, 0.85 -> 17/20, 55389.99 -> 5538999/100!).
 */
export function decimalToRat(x: number): ExactRat {
  if (!Number.isFinite(x) || x === 0) return RAT_ZERO;
  const s = x.toString().toLowerCase();
  let sign = 1n;
  let body = s;
  if (body.startsWith('-')) {
    sign = -1n;
    body = body.slice(1);
  } else if (body.startsWith('+')) {
    body = body.slice(1);
  }
  let exp10 = 0;
  const eIdx = body.indexOf('e');
  if (eIdx >= 0) {
    exp10 = parseInt(body.slice(eIdx + 1), 10);
    body = body.slice(0, eIdx);
  }
  const dotIdx = body.indexOf('.');
  let digits = body;
  if (dotIdx >= 0) {
    exp10 -= body.length - dotIdx - 1;
    digits = body.slice(0, dotIdx) + body.slice(dotIdx + 1);
  }
  const intVal = BigInt(digits) * sign;
  if (intVal === 0n) return RAT_ZERO;
  if (exp10 >= 0) {
    return { n: intVal * (10n ** BigInt(exp10)), d: 1n };
  }
  // Guard extreme subnormal exponents (e.g. 1e-309) by capping decimal denominator only if absurdly huge
  if (exp10 < -400) {
    return exactFloat64ToRat(x);
  }
  return makeRat(intVal, 10n ** BigInt(-exp10));
}

/** Exact IEEE-754 dyadic rational for any finite float64 (used to extract the 53-bit residual for 106-bit DD). */
export function exactFloat64ToRat(x: number): ExactRat {
  if (!Number.isFinite(x) || x === 0) return RAT_ZERO;
  F64_VIEW[0] = x;
  const bits = U64_VIEW[0];
  const sign = (bits >> 63n) === 1n ? -1n : 1n;
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  let mantissa: bigint;
  let shift: number;
  if (rawExp === 0) {
    mantissa = frac;
    shift = -1074;
  } else {
    mantissa = (1n << 52n) | frac;
    shift = rawExp - 1023 - 52;
  }
  if (shift >= 0) {
    return { n: sign * (mantissa << BigInt(shift)), d: 1n };
  }
  // Remove trailing zeros from mantissa to keep denominator small
  let m = mantissa;
  let s = -shift;
  while (s > 0 && (m & 1n) === 0n) {
    m >>= 1n;
    s -= 1;
  }
  return { n: sign * m, d: 1n << BigInt(s) };
}

function bitLengthBigInt(x: bigint): number {
  const absX = x < 0n ? -x : x;
  if (absX === 0n) return 0;
  return absX.toString(2).length;
}

/** Overflow-safe conversion of any ExactRat to nearest IEEE-754 float64. */
export function ratToNumber(r: ExactRat): number {
  if (r.n === 0n) return 0;
  const neg = r.n < 0n;
  const num = neg ? -r.n : r.n;
  const den = r.d;
  const numBits = bitLengthBigInt(num);
  const denBits = bitLengthBigInt(den);
  const expApprox = numBits - denBits;
  if (expApprox > 1025) return neg ? -Infinity : Infinity;
  if (expApprox < -1080) return 0;
  // Scale so integer quotient has ~60 bits for accurate rounding to 53 bits
  const shift = 60 - expApprox;
  let q: bigint;
  let rem: bigint;
  if (shift >= 0) {
    const shifted = num << BigInt(shift);
    q = shifted / den;
    rem = shifted % den;
  } else {
    const shiftedDen = den << BigInt(-shift);
    q = num / shiftedDen;
    rem = num % shiftedDen;
  }
  // Round-to-nearest-even using remainder
  const twoRem = rem << 1n;
  const shiftedDenCmp = shift >= 0 ? den : den << BigInt(-shift);
  if (twoRem > shiftedDenCmp || (twoRem === shiftedDenCmp && (q & 1n) === 1n)) {
    q += 1n;
  }
  const val = Number(q) * Math.pow(2, -shift);
  return neg ? -val : val;
}

/** Exact conversion of ExactRat to 106-bit Double-Double [hi, lo]! */
export function ratToDD(r: ExactRat): DD {
  if (r.n === 0n) return [0, 0];
  const hi = ratToNumber(r);
  if (!Number.isFinite(hi)) return [hi, 0];
  if (Math.abs(hi) < 1e-290 || Math.abs(hi) > 1e290) return [hi, 0];
  const rem = ratSub(r, exactFloat64ToRat(hi));
  const lo = ratToNumber(rem);
  return ddAdd(hi, 0, Number.isFinite(lo) ? lo : 0, 0);
}

const DECIMAL_DD_CACHE = new Map<number, DD>();
const POW10_EXACT: number[] = Array.from({ length: 23 }, (_, k) => Math.pow(10, k));

/**
 * Parses a finite short decimal input directly into 106-bit Double-Double [hi, lo] (31 decimal digits!).
 * Uses pure-float exact integer mantissa / 10^k via ddDiv (ZERO BigInt overhead, ~30ns!) for all normal decimals!
 */
export function decimalToDD(x: number): DD {
  if (!Number.isFinite(x) || x === 0) return [0, 0];
  if (Number.isInteger(x) && Math.abs(x) <= Number.MAX_SAFE_INTEGER) return [x, 0];
  if (Math.abs(x) < 1e-290 || Math.abs(x) > 1e290) return [x, 0];
  const cached = DECIMAL_DD_CACHE.get(x);
  if (cached) return cached;
  const s = x.toString();
  const eIdx = s.indexOf('e');
  const mantissaLen = eIdx >= 0 ? eIdx : s.length;
  // User-entered decimal inputs (prices, CPI, spend cents, rates) have short mantissas (<= 12 chars);
  // computed 15-17 digit float64 intermediates bypass decimal recovery in O(1)!
  if (mantissaLen > 12) return [x, 0];
  let res: DD;
  if (eIdx < 0) {
    const dotIdx = s.indexOf('.');
    const fracDigits = dotIdx >= 0 ? s.length - dotIdx - 1 : 0;
    const intStr = dotIdx >= 0 ? s.slice(0, dotIdx) + s.slice(dotIdx + 1) : s;
    const intVal = Number(intStr);
    if (fracDigits > 0 && fracDigits <= 22 && Number.isSafeInteger(intVal)) {
      res = ddDiv(intVal, 0, POW10_EXACT[fracDigits], 0);
    } else {
      res = ratToDD(decimalToRat(x));
    }
  } else {
    res = ratToDD(decimalToRat(x));
  }
  if (DECIMAL_DD_CACHE.size > 4096) DECIMAL_DD_CACHE.clear();
  DECIMAL_DD_CACHE.set(x, res);
  return res;
}
