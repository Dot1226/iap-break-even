/** @jsxImportSource ../locale */
import React, { useState } from 'react';
import { HelpCircle } from 'lucide-react';

interface SliderInputProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (val: number) => void;
  unit?: string;
  prefix?: string;
  displayMultiplier?: number; // e.g., 100 for percentages (value stored as 0..1)
  decimals?: number;
  inputStep?: number | 'any'; // Optional finer step for direct numeric input (fixes R11-P1-05 / T140!)
  tooltip?: string;
  disabled?: boolean;
  compact?: boolean;
  hardMax?: number; // Explicit hard cap for direct numeric input (fixes P2-03!)
}

export const SliderInput: React.FC<SliderInputProps> = ({
  label,
  value,
  min,
  max,
  step,
  onChange,
  unit,
  prefix,
  displayMultiplier = 1,
  decimals = 2,
  inputStep,
  tooltip,
  disabled = false,
  compact = false,
  hardMax,
}) => {
  const [drag, setDrag] = useState<number | null>(null);
  const [showTip, setShowTip] = useState(false);

  // Auto-expand display decimals whenever a valid high-precision value (e.g. CPI 0.0199 or Token 0.0050 / 1.58e-8) would be truncated! (Fixes R11-P1-05 / T140!)
  const rawDisplay = drag ?? value * displayMultiplier;
  let effDecimals = decimals;
  if (rawDisplay !== 0 && Number.isFinite(rawDisplay)) {
    while (
      effDecimals < 10 &&
      Math.abs(rawDisplay - Number(rawDisplay.toFixed(effDecimals))) > 1e-12 * Math.max(1, Math.abs(rawDisplay))
    ) {
      effDecimals += 1;
    }
  }
  const displayedVal = Number(rawDisplay.toFixed(effDecimals));
  const displayedMin = min * displayMultiplier;
  const displayedMax = max * displayMultiplier;
  const displayedStep = step * displayMultiplier;
  const displayedInputStep =
    inputStep === 'any' ? 'any' : inputStep !== undefined ? inputStep * displayMultiplier : displayedStep;

  // Prevent invalid probabilities >100% while allowing reasonable currency overrides
  const effectiveHardMax =
    hardMax !== undefined
      ? hardMax
      : displayMultiplier === 100 && max <= 1
      ? Math.min(1, max)
      : max * 3;
  const displayedHardMax = effectiveHardMax * displayMultiplier;

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = parseFloat(e.target.value);
    if (Number.isNaN(raw)) return;
    const next = raw / displayMultiplier;
    onChange(Math.max(min, Math.min(effectiveHardMax, next)));
  };

  return (
    <div className={`${compact ? 'py-1.5' : 'py-2'} ${disabled ? 'opacity-50 pointer-events-none' : ''}`}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="flex items-center gap-1 min-w-0 relative">
          <label className="text-xs font-medium text-slate-700 truncate">{label}</label>
          {tooltip && (
            <button
              type="button"
              className="text-slate-400 hover:text-indigo-600 transition-colors shrink-0"
              onFocus={() => setShowTip(true)} onBlur={() => setShowTip(false)}
              onMouseEnter={() => setShowTip(true)}
              onMouseLeave={() => setShowTip(false)}
              onClick={() => setShowTip(true)} onKeyDown={e => { if(e.key==="Escape") setShowTip(false); }}
              aria-label={tooltip}
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          )}
          {tooltip && showTip && (
            <div className="absolute left-0 top-5 z-50 w-56 rounded-lg bg-slate-900 px-2.5 py-2 text-[11px] leading-relaxed text-slate-100 shadow-xl pointer-events-none">
              {tooltip}
            </div>
          )}
        </div>
        <div className="flex items-center bg-white border border-slate-200 rounded-md px-1.5 py-0.5 focus-within:border-indigo-500 focus-within:ring-1 focus-within:ring-indigo-500/30 shrink-0">
          {prefix && <span className="text-[11px] text-slate-400 mr-0.5 select-none">{prefix}</span>}
          <input
            type="number" aria-label={label} disabled={disabled}
            value={displayedVal}
            step={displayedInputStep}
            min={displayedMin}
            max={displayedHardMax}
            onChange={handleNumberChange}
            className="w-16 text-right text-xs font-semibold text-slate-800 tabular-nums outline-none bg-transparent"
          />
          {unit && <span className="text-[11px] text-slate-400 ml-0.5 select-none">{unit}</span>}
        </div>
      </div>
      <input
        type="range" aria-label={label + ' 滑块'} disabled={disabled}
        style={{'--progress': ((Math.min(max, Math.max(min, rawDisplay/displayMultiplier))-min)/(max-min || 1))*100+'%'} as React.CSSProperties}
        min={displayedMin}
        max={displayedMax}
        step={displayedStep}
        value={Math.min(displayedMax, Math.max(displayedMin, displayedVal))}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(e.currentTarget.valueAsNumber); }}
        onLostPointerCapture={e => {
          if (drag !== null && drag !== value * displayMultiplier) onChange(e.currentTarget.valueAsNumber / displayMultiplier);
          setDrag(null);
        }}
        onChange={e => {
          if (drag !== null) setDrag(e.target.valueAsNumber);
          else onChange(e.target.valueAsNumber / displayMultiplier);
        }}
        className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer"
      />
    </div>
  );
};

interface SectionCardProps {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const SectionCard: React.FC<SectionCardProps> = ({
  title,
  subtitle,
  rightSlot,
  children,
  className = '',
}) => (
  <div className={`section-card bg-white rounded-xl border border-slate-200/80 shadow-xs ${className}`}>
    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
      <div>
        <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
        {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
      </div>
      {rightSlot && <div className="max-w-full overflow-x-auto">{rightSlot}</div>}
    </div>
    <div className="p-4">{children}</div>
  </div>
);
