/** @jsxImportSource ./locale */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cloneInputs, ModelInputs, PRESETS, runModel, validateAndSanitizeInputs } from './engine';
import { cases, loadCase } from './cases';
import { CaseStrip } from './components/CaseStrip';
import { ParameterSidebar } from './components/ParameterSidebar';
import { BreakevenBanner } from './components/BreakevenBanner';
import { OverviewTab } from './components/views/OverviewTab';
import { UnitEconomicsTab } from './components/views/UnitEconomicsTab';
import { ReverseSeekTab } from './components/views/ReverseSeekTab';
import { SensitivityTab } from './components/views/SensitivityTab';
import { FinancialTablesTab } from './components/views/FinancialTablesTab';
import { Reports, readShared } from './report';
import { language, ui } from './locale/text';
import { exportModelToExcel } from './utils/excelExport';
import {
  Activity,
  BarChart3,
  Compass,
  Download,
  FileSpreadsheet,
  Flame,
  SlidersHorizontal, X, CalendarDays, PencilLine,
  RotateCcw,
  Table2,
  Upload,
} from 'lucide-react';

const STORAGE_KEY = 'iap_commercial_model_inputs_v2';

type MainViewTab = 'overview' | 'ue' | 'reverse' | 'sensitivity' | 'tables';

function loadInitialInputs(): ModelInputs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const res = validateAndSanitizeInputs(JSON.parse(raw));
      if (res.ok) return res.inputs;
    }
  } catch {
    // Ignore storage errors
  }
  return cloneInputs(PRESETS[0].inputs);
}

export function App() {
  const [lang, setLang] = useState(language);
  const en = lang === 'en';
  function switchLanguage() {
    const next = en ? 'zh' : 'en';
    const url = new URL(location.href);
    url.searchParams.set('lang', next);
    try { history.replaceState(null,'',url); } catch { /* local file */ }
    try { localStorage.setItem('iap-language',next); } catch { /* private mode */ }
    document.documentElement.lang = next === 'en' ? 'en' : 'zh-CN';
    setLang(next);
  }
  useEffect(() => {
    if (en) document.title='IAP Break-Even · App monetization and cash payback';
    else document.title='IAP 商业模型与 App 商业化测算工具 | IAP Break-Even';
  }, [en]);
  const [shared] = useState(() => readShared(location.hash));
  const [example] = useState(() => loadCase(location.search));
  const [inputs, setInputs] = useState<ModelInputs>(() => shared ?? example?.inputs ?? loadInitialInputs());
  const [activeView, setActiveView] = useState<MainViewTab>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [compact, setCompact] = useState(() => window.innerWidth < 1024);
  const drawer = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1023px)');
    const resize = () => setCompact(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (example || location.hash.startsWith('#plan=')) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(inputs));
    } catch {
      // Ignore quota issues
    }
  }, [inputs, example]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  const output = useMemo(() => runModel(inputs), [inputs]);

  const handleSelectPreset = (presetId: string) => {
    if (presetId.startsWith('case:')) {
      location.assign('?lang='+lang+'&case=' + presetId.slice(5));
      return;
    }
    const found = PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    const next = cloneInputs(found.inputs);
    next.displayCurrency = inputs.displayCurrency;
    next.fxRate = inputs.fxRate;
    if (!window.confirm(ui('切换模板将覆盖当前方案。继续切换？'))) return;
    setInputs(next);
    showToast(`已切换模板：${found.name}`);
  };

  const handleReset = () => {
    if (!window.confirm(ui('恢复当前模板的默认值？这会覆盖当前参数。'))) return;
    const found = PRESETS.find((p) => p.id === inputs.presetId) ?? PRESETS[0];
    setInputs(cloneInputs(found.inputs));
    showToast('已重置为当前模板初始参数');
  };

  const handleExportExcel = () => {
    try {
      exportModelToExcel(inputs, output);
      showToast('已生成 Excel 工作簿，共 7 张表');
    } catch { showToast('Excel 导出失败，请先保存 JSON 方案并重试'); }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(inputs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(inputs.projectName || 'iap_model').replace(/[\\/:*?"<>|]/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已保存当前参数方案 (.json)');
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const res = validateAndSanitizeInputs(parsed);
        if (!res.ok) {
          showToast(`JSON 校验未通过，已拒绝载入：${res.errors[0] || '参数格式非法'}`);
          return;
        }
        setInputs(res.inputs);
        showToast(`已安全载入方案：${res.inputs.projectName || file.name}`);
      } catch {
        showToast('解析 JSON 文件失败');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const navTabs: Array<{ id: MainViewTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: '经营总览', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'ue', label: '单客与 Token', icon: <Activity className="w-4 h-4" /> },
    { id: 'reverse', label: '目标倒推', icon: <Compass className="w-4 h-4" /> },
    { id: 'sensitivity', label: '敏感性分析', icon: <Flame className="w-4 h-4" /> },
    { id: 'tables', label: '财务明细', icon: <Table2 className="w-4 h-4" /> },
  ];

  const panel = <ParameterSidebar inputs={inputs} onChange={setInputs}
    tokenSummary={output.unitEconomics.tokenSummary} />;
  const selected = PRESETS.find(p => p.id === inputs.presetId);
  return (
    <div className="studio">
      <header className="appbar">
        <div className="brand">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><rect width="36" height="36" rx="9" fill="#122f3d"/><path d="M4 18H32" stroke="#bad1db" strokeDasharray="2 2" opacity=".65"/><path d="M5 21C11 30 17 26 21 18S27 10 31 7" fill="none" stroke="#74e1ce" strokeWidth="2.7" strokeLinecap="round"/><circle cx="21" cy="18" r="3.6" fill="#f3d8a0" stroke="#0c1928"/></svg>
          IAP Break-Even
        </div>
        <label className="project">
          <input value={inputs.projectName} aria-label="项目名称" placeholder="未命名方案"
            onChange={e => setInputs({...inputs, projectName:e.target.value})} />
          <PencilLine size={15}/>
        </label>
        <div className="actions">
          <a className="lab-link" href={'https://dot1226.github.io/iap-break-even/cpi/' + (en ? '' : 'zh/')} target="_blank" rel="noopener">{en ? 'CPI calculator ↗' : '获客快算 ↗'}</a>
          <button className="language" onClick={switchLanguage}>{en ? "中文" : "EN"}</button>
          <div className="segment" role="group" aria-label="显示币种">
            {(['USD','CNY'] as const).map(c => <button key={c} aria-pressed={inputs.displayCurrency===c}
              onClick={() => setInputs({...inputs, displayCurrency:c})}>{c}</button>)}
          </div>
          <button onClick={handleExportJson} title="保存方案 (.json)" aria-label="保存方案"><Download/><span>保存方案</span></button>
          <button onClick={() => fileInputRef.current?.click()} title="导入方案 (.json)" aria-label="导入方案"><Upload/><span>导入</span></button>
          <input ref={fileInputRef} type="file" accept="application/json" hidden onChange={handleImportJson}/>
          <button onClick={handleReset} title="重置为模板默认值" aria-label="重置为模板默认值"><RotateCcw/></button>
          <button onClick={handleExportExcel} className="primary" aria-label="导出 Excel"><FileSpreadsheet/><span>导出 Excel</span></button>
        </div>
      </header>
      <div className="workspace">
        {compact ? <dialog ref={drawer} aria-label="测算参数" className="drawer">
          <div className="drawerhead">测算参数<button onClick={() => drawer.current?.close()} aria-label="关闭参数面板">查看结果 <X size={18}/></button></div>
          {panel}
        </dialog> : <div hidden={!sidebarOpen}>{panel}</div>}
        <main>
          <div className="toolbar">
            <button className="toggle" aria-pressed={!compact && sidebarOpen}
              onClick={() => compact ? drawer.current?.showModal() : setSidebarOpen(!sidebarOpen)}>
              <SlidersHorizontal size={17}/>测算参数
            </button>
            {!example && <select className="template" aria-label="选择业务模板" title={selected?.description}
              value={inputs.presetId} onChange={e => handleSelectPreset(e.target.value)}>
              {!selected && <option value={inputs.presetId}>自定义方案</option>}
              {PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              <optgroup label="经营案例 · 不覆盖我的方案">
                {cases.map(c => <option key={c.id} value={'case:'+c.id}>{c.name}</option>)}
              </optgroup>
            </select>}
            <a className="mobile-cpi" href={'https://dot1226.github.io/iap-break-even/cpi/' + (en ? '' : 'zh/')} target="_blank" rel="noopener">{en ? 'CPI tool ↗' : '获客快算 ↗'}</a>
            {!example && <a className="case-entry" href={`?lang=${lang}&case=cpi`}>看案例</a>}
            {example && <span className="text-sm">经营案例</span>}
            <label className="period">
              <CalendarDays size={16}/><select aria-label="财务预测周期" value={inputs.horizonMonths}
                onChange={e => setInputs({...inputs,horizonMonths:Number(e.target.value) as ModelInputs['horizonMonths']})}>
                {[12,18,24].map(m => <option key={m} value={m}>{m} 个月</option>)}
              </select>
            </label>
          </div>
          {example && <CaseStrip example={example} inputs={inputs} output={output}/>}
          <nav className="views" aria-label="分析视图">
            {navTabs.map(tab => <button key={tab.id} aria-current={activeView===tab.id ? 'page' : undefined}
              onClick={() => setActiveView(tab.id)}>{tab.icon}{tab.label}</button>)}
          </nav>
          <div className="report">
            {location.hash.startsWith('#plan=') && <p className="mb-3">{shared ? (en?'Shared template · autosave off':'分享模板 · 不自动保存') : (en?'Invalid link · autosave off':'无效链接 · 不自动保存')} · <a href={location.pathname+location.search}>{en?'Exit':'退出'}</a></p>}
            <Reports x={inputs} y={output} en={en}/>
            <BreakevenBanner inputs={inputs} output={output} />
            {activeView === 'overview' && <OverviewTab inputs={inputs} output={output} />}
            {activeView === 'ue' && <UnitEconomicsTab inputs={inputs} output={output} onChangeInputs={setInputs} />}
            {activeView === 'reverse' && (
              <ReverseSeekTab inputs={inputs} output={output} onChangeInputs={setInputs} />
            )}
            {activeView === 'sensitivity' && <SensitivityTab inputs={inputs} />}
            {activeView === 'tables' && <FinancialTablesTab inputs={inputs} output={output} />}
          </div>
        </main>
      </div>

      {toastMsg && (
        <div role="status" className="fixed bottom-5 right-5 left-auto max-w-[90vw] z-50 bg-slate-900 text-white text-xs font-medium px-4 py-2.5 rounded-xl shadow-lg border border-slate-700">
          {toastMsg}
        </div>
      )}
    </div>
  );
}

export default App;
