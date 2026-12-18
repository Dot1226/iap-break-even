/** @jsxImportSource ../../locale */
import React, { useMemo } from 'react';
import {
  computeScenarios,
  computeSensitivityMatrices,
  ModelInputs,
  SensitivityMatrix,
} from '../../engine';
import { formatDays, formatMoney, formatPercent } from '../../utils/format';
import { SectionCard } from '../ControlField';

interface SensitivityTabProps {
  inputs: ModelInputs;
}

function getRoiCellColor(roi: number, targetRoi: number): string {
  const effectiveGreenTarget = Math.max(1.0, targetRoi);
  if (roi >= effectiveGreenTarget) return 'bg-emerald-500 text-white font-bold';
  if (roi >= 1.0) return 'bg-emerald-100 text-emerald-900 font-semibold';
  if (roi >= 0.85) return 'bg-amber-100 text-amber-900 font-medium';
  return 'bg-rose-100 text-rose-900 font-medium';
}

function getProfitCellColor(profit: number): string {
  if (profit >= 500000) return 'bg-emerald-600 text-white font-bold';
  if (profit >= 0) return 'bg-emerald-100 text-emerald-900 font-semibold';
  if (profit >= -250000) return 'bg-amber-100 text-amber-900 font-medium';
  return 'bg-rose-100 text-rose-900 font-medium';
}

export const SensitivityTab: React.FC<SensitivityTabProps> = ({ inputs }) => {
  const ccy = inputs.displayCurrency;
  const fx = inputs.fxRate;

  const scenarios = useMemo(() => computeScenarios(inputs), [inputs]);
  const matrices = useMemo(() => computeSensitivityMatrices(inputs), [inputs]);

  const renderRoiHeatmap = (
    matrix: SensitivityMatrix,
    formatRow: (v: number) => string,
    formatCol: (v: number) => string
  ) => (
    <SectionCard
      title={matrix.title}
      subtitle={
        matrix.available
          ? `行：${matrix.rowLabel} · 列：${matrix.colLabel}（深绿 ≥ max(100%, 目标 ${formatPercent(inputs.targets.targetNetRoi, 0)})，浅绿 ≥ 100% 打平，黄 85%–100%，红 < 85%；紫框为当前基准参数格）`
          : matrix.unavailableReason
      }
    >
      {!matrix.available ? (
        <div className="py-6 text-center text-xs text-slate-400">{matrix.unavailableReason}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-center tabular-nums border-separate border-spacing-1">
            <thead>
              <tr>
                <th className="p-2 text-left text-[11px] font-semibold text-slate-500 bg-slate-50 rounded-md min-w-[104px]">
                  {matrix.rowLabel} \ {matrix.colLabel}
                </th>
                {matrix.colValues.map((cVal, cIdx) => (
                  <th
                    key={cIdx}
                    className={`p-2 text-[11px] font-semibold rounded-md ${
                      cIdx === matrix.baseColIdx
                        ? 'bg-indigo-100 text-indigo-900'
                        : 'bg-slate-50 text-slate-600'
                    }`}
                  >
                    {formatCol(cVal)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.cells.map((row, rIdx) => (
                <tr key={rIdx}>
                  <th
                    className={`p-2 text-left text-[11px] font-semibold rounded-md ${
                      rIdx === matrix.baseRowIdx
                        ? 'bg-indigo-100 text-indigo-900'
                        : 'bg-slate-50 text-slate-700'
                    }`}
                  >
                    {formatRow(matrix.rowValues[rIdx])}
                  </th>
                  {row.map((cell, cIdx) => {
                    const isBase = rIdx === matrix.baseRowIdx && cIdx === matrix.baseColIdx;
                    if (cell.infeasible) {
                      const isCpiFloor = cell.infeasibleReason === 'cpi_below_min';
                      const isCpiCap = cell.infeasibleReason === 'cpi_above_max';
                      return (
                        <td
                          key={cIdx}
                          className="p-2 rounded-md bg-slate-100 text-slate-400 font-medium border border-dashed border-slate-300"
                          title={
                            isCpiFloor
                              ? 'CPI 低于系统物理下限 $0.01，不可达'
                              : isCpiCap
                              ? 'CPI 超出系统合法上限 $10,000，不可达'
                              : `参数超出付费墙物理可达边界（CVR 有效上限: ${((cell.effectiveColValue ?? cell.colValue) * 100).toFixed(1)}%）`
                          }
                        >
                          <div className="text-[10px]">不可达</div>
                          <div className="text-[9px] opacity-80">
                            {isCpiFloor
                              ? 'CPI<$0.01'
                              : isCpiCap
                              ? 'CPI>$10k'
                              : `CVR≤${((cell.effectiveColValue ?? cell.colValue) * 100).toFixed(1)}%`}
                          </div>
                        </td>
                      );
                    }
                    return (
                      <td
                        key={cIdx}
                        className={`p-2 rounded-md ${getRoiCellColor(
                          cell.value,
                          inputs.targets.targetNetRoi
                        )} ${isBase ? 'ring-2 ring-indigo-600 ring-offset-1' : ''}`}
                        title={
                          cell.secondaryValue !== undefined
                            ? `净贡献 ROI: ${formatPercent(cell.value)} | 纯买量持续回本: D${cell.secondaryValue}`
                            : `净贡献 ROI: ${formatPercent(cell.value)}`
                        }
                      >
                        <div>{formatPercent(cell.value, 0)}</div>
                        {cell.secondaryValue !== undefined && (
                          <div className="text-[9px] opacity-80 font-normal">D{cell.secondaryValue}</div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );

  return (
    <div className="space-y-4">
      {/* Three Scenarios Comparison */}
      <SectionCard
        title="悲观 / 基准 / 乐观 三情景压力测试"
        subtitle="全口径同步压力（买量 CPI、转化率、统一续订留存、综合退款率与 AI Token 算力单价）"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {scenarios.map((sc) => {
            const borderTone =
              sc.id === 'base'
                ? 'border-indigo-300 bg-indigo-50/30'
                : sc.id === 'optimistic'
                ? 'border-emerald-200 bg-emerald-50/20'
                : 'border-rose-200 bg-rose-50/20';
            return (
              <div key={sc.id} className={`rounded-xl border p-3.5 ${borderTone}`}>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">{sc.name}</span>
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${
                      sc.netRoiAtTarget >= 1
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    D{inputs.targets.evaluationWindowDays} ROI {formatPercent(sc.netRoiAtTarget, 0)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">{sc.description}</p>
                <div className="grid grid-cols-2 gap-2 mt-3 pt-2.5 border-t border-slate-200/70 text-xs tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-400">纯买量回本 / L3 验收</div>
                    <div className="font-semibold text-slate-800">
                      {formatDays(sc.paidPaybackDay)} / {sc.l3Passed && sc.l3Month ? `M${sc.l3Month}` : '未达标'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">L4 完整验收 / 全履约净利</div>
                    <div
                      className={`font-semibold ${
                        sc.postFulfillmentCumulativeProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {sc.l4Passed ? (sc.l4Month ? `M${sc.l4Month}` : '期外结清回本') : '未达标'} (
                      {formatMoney(sc.postFulfillmentCumulativeProfit, ccy, fx, { compact: true, signed: true })})
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">完整履约资金峰值</div>
                    <div className="font-bold text-indigo-900">
                      {formatMoney(sc.fullObligationPeakCashBurn, ccy, fx, { compact: true })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">
                      {inputs.tokenEconomy.enabled ? '周期 Token API 总账单' : `${inputs.horizonMonths}月累计净收入`}
                    </div>
                    <div className="font-semibold text-purple-800">
                      {inputs.tokenEconomy.enabled
                        ? formatMoney(sc.horizonTotalTokenCogs, ccy, fx, { compact: true })
                        : formatMoney(sc.horizonTotalNetRevenue, ccy, fx, { compact: true })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>

      {/* Matrix 1: CPI x CVR */}
      {renderRoiHeatmap(
        matrices.cpiVsCvr,
        (v) => formatMoney(v, ccy, fx, { decimals: v < 0.1 ? 4 : 2 }),
        (v) => formatPercent(v, 2)
      )}

      {/* Matrix 2: Renewal x Refund */}
      {renderRoiHeatmap(
        matrices.renewalVsRefund,
        (v) => formatPercent(v, 0),
        (v) => formatPercent(v, 1)
      )}

      {/* Matrix 4 (NEW): AI Token Usage x Token API Price Stress (shown when Token Economy is enabled) */}
      {inputs.tokenEconomy.enabled &&
        renderRoiHeatmap(
          matrices.tokenUsageStress,
          (v) => `${v.toFixed(2)} M/月`,
          (v) => `单价 ×${v.toFixed(2)}`
        )}

      {/* Matrix 3: Scale x CPI Stress (Locked original refSpend!) */}
      <SectionCard
        title={matrices.scaleStress.title}
        subtitle="严格锁定原始 M1 预算作为放量弹性基准，放大预算会真实触发 CPI 溢价与转化稀释（下方小字为日级最大垫资峰值）"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-center tabular-nums border-separate border-spacing-1">
            <thead>
              <tr>
                <th className="p-2 text-left text-[11px] font-semibold text-slate-500 bg-slate-50 rounded-md min-w-[110px]">
                  预算规模 \ CPI 压力
                </th>
                {matrices.scaleStress.colValues.map((cVal, cIdx) => (
                  <th
                    key={cIdx}
                    className={`p-2 text-[11px] font-semibold rounded-md ${
                      cIdx === matrices.scaleStress.baseColIdx
                        ? 'bg-indigo-100 text-indigo-900'
                        : 'bg-slate-50 text-slate-600'
                    }`}
                  >
                    CPI ×{cVal.toFixed(2)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrices.scaleStress.cells.map((row, rIdx) => (
                <tr key={rIdx}>
                  <th
                    className={`p-2 text-left text-[11px] font-semibold rounded-md ${
                      rIdx === matrices.scaleStress.baseRowIdx
                        ? 'bg-indigo-100 text-indigo-900'
                        : 'bg-slate-50 text-slate-700'
                    }`}
                  >
                    预算 ×{matrices.scaleStress.rowValues[rIdx].toFixed(2)}
                  </th>
                  {row.map((cell, cIdx) => {
                    const isBase =
                      rIdx === matrices.scaleStress.baseRowIdx &&
                      cIdx === matrices.scaleStress.baseColIdx;
                    return (
                      <td
                        key={cIdx}
                        className={`p-2 rounded-md ${getProfitCellColor(cell.value)} ${
                          isBase ? 'ring-2 ring-indigo-600 ring-offset-1' : ''
                        }`}
                      >
                        <div>{formatMoney(cell.value, ccy, fx, { compact: true, signed: true })}</div>
                        {cell.secondaryValue !== undefined && (
                          <div className="text-[10px] opacity-80 font-normal">
                            垫资 {formatMoney(cell.secondaryValue, ccy, fx, { compact: true })}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
};
