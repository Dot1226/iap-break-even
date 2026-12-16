import { DisplayCurrency } from '../engine';

export function convertCurrency(usd: number, currency: DisplayCurrency, fxRate: number): number {
  return currency === 'CNY' ? usd * fxRate : usd;
}

export function getCurrencySymbol(currency: DisplayCurrency): string {
  return currency === 'CNY' ? '¥' : '$';
}

export function formatMoney(
  usd: number,
  currency: DisplayCurrency,
  fxRate: number,
  options?: { compact?: boolean; decimals?: number; signed?: boolean }
): string {
  if (!Number.isFinite(usd)) return '—';
  const val = convertCurrency(usd, currency, fxRate);
  const sym = getCurrencySymbol(currency);
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : options?.signed && val > 0 ? '+' : '';

  if (options?.compact) {
    if (currency === 'CNY') {
      if (abs >= 1e8) return `${sign}${sym}${(abs / 1e8).toFixed(2)}亿`;
      if (abs >= 1e4) return `${sign}${sym}${(abs / 1e4).toFixed(1)}万`;
      return `${sign}${sym}${abs.toFixed(0)}`;
    }
    if (abs >= 1e6) return `${sign}${sym}${(abs / 1e6).toFixed(2)}M`;
    if (abs >= 1e3) return `${sign}${sym}${(abs / 1e3).toFixed(1)}K`;
    return `${sign}${sym}${abs.toFixed(options?.decimals ?? 0)}`;
  }

  const decimals = options?.decimals ?? (abs < 100 ? 2 : 0);
  return `${sign}${sym}${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatPercent(ratio: number, decimals = 1, signed = false): string {
  if (!Number.isFinite(ratio)) return '—';
  const pct = ratio * 100;
  const sign = signed && pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(decimals)}%`;
}

export function formatNumber(val: number, decimals = 0): string {
  if (!Number.isFinite(val)) return '—';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatDays(days: number | null): string {
  if (days === null || !Number.isFinite(days)) return '未回本 (>730d)';
  return `D${Math.round(days)}`;
}
