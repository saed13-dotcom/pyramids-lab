import React, { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Download,
  Search,
  ChevronDown,
  ChevronUp,
  Cpu,
  Wifi,
  Layers,
  Box,
  Clock,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { downloadCSVFile } from '../../utils/csvExport';
import { notifyTelegramEvent } from '../../lib/telegramNotifier';
import {
  DVT_TEST_CATALOG,
  PILOT_BATCH_60_UNITS,
  computeDvtSummary,
  computePilotUnitVerdict,
  type DvtTestItem,
  type DvtTestResultEntry,
  type PilotUnitRecord,
  type QcStatus,
  type QcSuiteId,
  type QcUnitGateStatus,
} from '../../constants/dvtTestCatalog';

type QcSubTab = QcSuiteId | 'pilot60';
type StatusFilter = 'ALL' | 'P0' | QcStatus;
type SkuFilter = 'ALL' | 'SPX Smart Switch' | 'SPX Home' | 'SPX Core';

const DVT_DOC_COLLECTION = 'gtm_budgets';
const DVT_GATES_DOC_ID = 'spx_dvt_test_gates_v1';
const PILOT_BATCH_DOC_ID = 'spx_pilot_batch_60_v1';

const STATUS_BADGE_CLASSES: Record<QcStatus, string> = {
  Pending: 'bg-slate-100 text-slate-600 border-slate-200',
  PASS: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  FAIL: 'bg-rose-50 text-rose-700 border-rose-200',
  BLOCKED: 'bg-amber-50 text-amber-800 border-amber-200',
};

const UNIT_GATE_CLASSES: Record<QcUnitGateStatus, string> = {
  Pending: 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200/70',
  PASS: 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100',
  FAIL: 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100',
};

const UNIT_GATE_FIELDS: Array<{ key: 'pcbPower' | 'rtcTouch' | 'relaysInputs' | 'networkClaim' | 'burnIn'; label: string }> = [
  { key: 'pcbPower', label: 'PCB / Power' },
  { key: 'rtcTouch', label: 'RTC / Touch' },
  { key: 'relaysInputs', label: 'Relays / In' },
  { key: 'networkClaim', label: 'Net / Claim' },
  { key: 'burnIn', label: '24h Burn-In' },
];

const nextGateStatus = (curr: QcUnitGateStatus): QcUnitGateStatus => {
  if (curr === 'Pending') return 'PASS';
  if (curr === 'PASS') return 'FAIL';
  return 'Pending';
};

export default function DvtPilotQcTab() {
  const { profile } = useAuth();
  const [subTab, setSubTab] = useState<QcSubTab>('switch_hw');
  const [results, setResults] = useState<Record<string, DvtTestResultEntry>>({});
  const [pilotUnits, setPilotUnits] = useState<Record<string, PilotUnitRecord>>({});
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTestId, setExpandedTestId] = useState<string | null>(null);
  const [skuFilter, setSkuFilter] = useState<SkuFilter>('ALL');

  // Local draft inputs so typing stays instant
  const [measuredDrafts, setMeasuredDrafts] = useState<Record<string, string>>({});
  const [factoryIdDrafts, setFactoryIdDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const unsubDvt = onSnapshot(
      doc(db, DVT_DOC_COLLECTION, DVT_GATES_DOC_ID),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { results?: Record<string, DvtTestResultEntry> };
          setResults(data?.results || {});
        } else {
          setResults({});
        }
        setLoading(false);
      },
      (err) => {
        console.warn('DVT QC listener error:', err);
        setLoading(false);
      }
    );

    const unsubPilot = onSnapshot(
      doc(db, DVT_DOC_COLLECTION, PILOT_BATCH_DOC_ID),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { units?: Record<string, PilotUnitRecord> };
          setPilotUnits(data?.units || {});
        } else {
          setPilotUnits({});
        }
      },
      (err) => {
        console.warn('Pilot batch QC listener error:', err);
      }
    );

    return () => {
      unsubDvt();
      unsubPilot();
    };
  }, []);

  const summary = useMemo(() => computeDvtSummary(results), [results]);

  const batchSummary = useMemo(() => {
    let passed = 0;
    let failed = 0;
    for (const def of PILOT_BATCH_60_UNITS) {
      const v = computePilotUnitVerdict(pilotUnits[def.unitCode], def.sku);
      if (v === 'PASS') passed += 1;
      else if (v === 'FAIL') failed += 1;
    }
    return {
      total: PILOT_BATCH_60_UNITS.length,
      passed,
      failed,
      pending: PILOT_BATCH_60_UNITS.length - passed - failed,
    };
  }, [pilotUnits]);

  const updateTestEntry = async (
    testId: string,
    patch: Partial<DvtTestResultEntry>
  ) => {
    const prev = results[testId] || { status: 'Pending' as QcStatus };
    const merged: DvtTestResultEntry = {
      status: patch.status ?? prev.status ?? 'Pending',
      measuredValue: patch.measuredValue !== undefined ? patch.measuredValue : (prev.measuredValue || ''),
      notes: patch.notes !== undefined ? patch.notes : (prev.notes || ''),
      updatedBy: profile?.name || profile?.email || 'Engineer',
      updatedAt: new Date().toISOString(),
    };

    setSavingKey(testId);
    setResults((cur) => ({ ...cur, [testId]: merged }));
    try {
      await setDoc(
        doc(db, DVT_DOC_COLLECTION, DVT_GATES_DOC_ID),
        {
          results: { [testId]: merged },
          updatedAt: merged.updatedAt,
        },
        { merge: true }
      );
      if (patch.status && patch.status !== prev.status) {
        const testMeta = DVT_TEST_CATALOG.find((t) => t.id === testId);
        notifyTelegramEvent({
          category: 'qc',
          action: 'DVT Gate Updated',
          title: `${testMeta?.id || testId} — ${testMeta?.name || 'DVT Test'}`,
          actor: merged.updatedBy,
          details: `Status: ${prev.status} → ${merged.status}${merged.measuredValue ? ` | Measured: ${merged.measuredValue}` : ''}`,
          priority: merged.status === 'FAIL' || merged.status === 'BLOCKED' ? 'p0' : 'normal',
          path: '/products?tab=qc',
        });
      }
    } catch (err: any) {
      console.error('Failed to save DVT test result:', err);
      toast.error('Failed to save test update. Check connection.');
    } finally {
      setSavingKey(null);
    }
  };

  const updatePilotUnit = async (
    unitCode: string,
    patch: Partial<PilotUnitRecord>
  ) => {
    const prev = pilotUnits[unitCode] || {};
    const merged: PilotUnitRecord = {
      ...prev,
      ...patch,
      updatedBy: profile?.name || profile?.email || 'Engineer',
      updatedAt: new Date().toISOString(),
    };

    setSavingKey(unitCode);
    setPilotUnits((cur) => ({ ...cur, [unitCode]: merged }));
    try {
      await setDoc(
        doc(db, DVT_DOC_COLLECTION, PILOT_BATCH_DOC_ID),
        {
          units: { [unitCode]: merged },
          updatedAt: merged.updatedAt,
        },
        { merge: true }
      );
      const verdict = computePilotUnitVerdict(merged);
      notifyTelegramEvent({
        category: 'qc',
        action: 'Pilot 60-Unit QC Updated',
        title: `Unit ${unitCode} → ${verdict}`,
        actor: merged.updatedBy,
        details: merged.notes ? merged.notes.slice(0, 200) : `Verdict: ${verdict}`,
        priority: verdict === 'FAIL' ? 'high' : 'normal',
        path: '/products?tab=qc',
      });
    } catch (err: any) {
      console.error('Failed to save pilot unit QC:', err);
      toast.error('Failed to save unit QC update.');
    } finally {
      setSavingKey(null);
    }
  };

  const filteredTests = useMemo<DvtTestItem[]>(() => {
    if (subTab === 'pilot60') return [];
    const q = searchQuery.trim().toLowerCase();
    return DVT_TEST_CATALOG.filter((t) => {
      if (t.suite !== subTab) return false;
      const entryStatus: QcStatus = results[t.id]?.status || 'Pending';
      if (statusFilter === 'P0' && t.priority !== 'P0') return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'P0' && entryStatus !== statusFilter) return false;
      if (q) {
        const hay = `${t.id} ${t.subsystem} ${t.name} ${t.defaultOwner} ${t.passCriteria}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [subTab, results, statusFilter, searchQuery]);

  const filteredUnits = useMemo(() => {
    if (skuFilter === 'ALL') return PILOT_BATCH_60_UNITS;
    return PILOT_BATCH_60_UNITS.filter((u) => u.sku === skuFilter);
  }, [skuFilter]);

  const handleExportCsv = () => {
    const headers = [
      'Test ID',
      'Suite',
      'Priority',
      'Subsystem',
      'Test Name',
      'Default Owner',
      'Status',
      'Measured Value',
      'Pass Criteria',
      'Updated By',
      'Updated At',
    ];
    const rows = DVT_TEST_CATALOG.map((t) => {
      const entry = results[t.id];
      return [
        t.id,
        t.suite,
        t.priority,
        t.subsystem,
        t.name,
        t.defaultOwner,
        entry?.status || 'Pending',
        entry?.measuredValue || '',
        t.passCriteria,
        entry?.updatedBy || '',
        entry?.updatedAt || '',
      ];
    });
    downloadCSVFile(`spx_dvt_qc_results_${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
    toast.success('Exported 35 DVT QC tests to CSV');
  };

  const switchP0Passed = summary.bySuite.switch_hw.p0Passed + summary.bySuite.switch_fw.p0Passed;
  const switchP0Total = summary.bySuite.switch_hw.p0Total + summary.bySuite.switch_fw.p0Total;

  return (
    <div className="space-y-6">
      {/* Executive Release Gate Banner */}
      <section className="bg-[#0B1220] text-white rounded-2xl border border-slate-800 p-5 sm:p-6 shadow-md">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#2098D0]/15 border border-[#2098D0]/40 text-[#5CC2F2] text-[10px] font-bold uppercase tracking-wider">
                <ShieldCheck className="w-3.5 h-3.5" />
                SPX Pilot Release Gate
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border ${
                  summary.p0Open === 0
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                }`}
              >
                {summary.p0Open === 0 ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                {summary.p0Open === 0
                  ? 'PILOT GO — READY'
                  : `HOLD — ${summary.p0Open} P0 GATES OPEN`}
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
              Live DVT Verification &amp; 60-Unit Pilot QC
            </h2>
            <p className="text-xs text-slate-400">
              Synced in real time with Firestore. All P0 gates must PASS before releasing the Feb / April 2027 pilot batch.
            </p>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-[#2098D0] hover:bg-[#1a82b3] text-white transition-colors cursor-pointer shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Export QC CSV</span>
          </button>
        </div>

        {/* 4 Metric Tiles */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 pt-5">
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold">
              <span>Overall DVT Gates</span>
              <span className="text-[#38BDF8] font-bold">{summary.passRate}%</span>
            </div>
            <div className="text-2xl font-extrabold text-white leading-none">
              {summary.passed} <span className="text-sm text-slate-500 font-semibold">/ {summary.total}</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-[#2098D0] rounded-full transition-all duration-300"
                style={{ width: `${summary.passRate}%` }}
              />
            </div>
          </div>

          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold">
              <span>Smart Switch P0</span>
              <Cpu className="w-3.5 h-3.5 text-rose-400" />
            </div>
            <div className="text-2xl font-extrabold text-white leading-none">
              {switchP0Passed} <span className="text-sm text-slate-500 font-semibold">/ {switchP0Total}</span>
            </div>
            <p className="text-[10px] text-slate-400 font-medium">
              HW: {summary.bySuite.switch_hw.p0Passed}/{summary.bySuite.switch_hw.p0Total} • FW: {summary.bySuite.switch_fw.p0Passed}/{summary.bySuite.switch_fw.p0Total}
            </p>
          </div>

          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold">
              <span>Home &amp; Core P0</span>
              <Layers className="w-3.5 h-3.5 text-[#38BDF8]" />
            </div>
            <div className="text-2xl font-extrabold text-white leading-none">
              {summary.bySuite.home_core.p0Passed}{' '}
              <span className="text-sm text-slate-500 font-semibold">/ {summary.bySuite.home_core.p0Total}</span>
            </div>
            <p className="text-[10px] text-slate-400 font-medium">
              RTC • Ethernet • Modbus • Interlock
            </p>
          </div>

          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-semibold">
              <span>60-Unit Batch Yield</span>
              <Box className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="text-2xl font-extrabold text-white leading-none">
              {batchSummary.passed}{' '}
              <span className="text-sm text-slate-500 font-semibold">/ {batchSummary.total}</span>
            </div>
            <p className="text-[10px] text-slate-400 font-medium">
              {batchSummary.failed > 0 ? `${batchSummary.failed} failed • ` : ''}
              {batchSummary.pending} pending QC
            </p>
          </div>
        </div>
      </section>

      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200/80 w-fit max-w-full overflow-x-auto">
        {[
          { id: 'switch_hw' as QcSubTab, label: `Smart Switch HW (${summary.bySuite.switch_hw.passed}/10)`, icon: Cpu },
          { id: 'switch_fw' as QcSubTab, label: `Smart Switch FW & OTA (${summary.bySuite.switch_fw.passed}/9)`, icon: Wifi },
          { id: 'home_core' as QcSubTab, label: `Home & Core DVT (${summary.bySuite.home_core.passed}/16)`, icon: Layers },
          { id: 'pilot60' as QcSubTab, label: `60-Unit Pilot Batch QC (${batchSummary.passed}/60)`, icon: Box },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                active
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#2098D0]' : 'text-slate-400'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="py-16 text-center text-xs font-semibold text-slate-400">
          Loading live QC gates...
        </div>
      ) : subTab !== 'pilot60' ? (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'P0', 'Pending', 'PASS', 'FAIL', 'BLOCKED'] as StatusFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStatusFilter(f)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                    statusFilter === f
                      ? 'bg-[#0B1220] text-white border-[#0B1220]'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {f === 'ALL' ? 'All Tests' : f === 'P0' ? 'P0 Only' : f}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, subsystem, owner..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-[#2098D0]"
              />
            </div>
          </div>

          {/* Test Cards List */}
          {filteredTests.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-200 p-10 text-center text-xs font-semibold text-slate-500">
              No QC gates match the current filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredTests.map((test) => {
                const entry = results[test.id];
                const status: QcStatus = entry?.status || 'Pending';
                const expanded = expandedTestId === test.id;
                const draftVal = measuredDrafts[test.id] ?? entry?.measuredValue ?? '';

                return (
                  <div
                    key={test.id}
                    className={`bg-white rounded-2xl border transition-all p-4 shadow-2xs ${
                      status === 'FAIL'
                        ? 'border-rose-300'
                        : status === 'BLOCKED'
                          ? 'border-amber-300'
                          : status === 'PASS'
                            ? 'border-emerald-200'
                            : 'border-slate-200/80'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-slate-900 text-white">
                            {test.id}
                          </span>
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                              test.priority === 'P0'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            {test.priority}
                          </span>
                          <span className="text-[11px] font-semibold text-[#2098D0]">
                            {test.subsystem}
                          </span>
                          <span className="text-[11px] text-slate-400 font-medium">
                            Owner: {test.defaultOwner}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900">{test.name}</h3>
                        {test.notesHint && (
                          <p className="text-[11px] text-amber-700 font-medium">{test.notesHint}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <input
                          type="text"
                          value={draftVal}
                          onChange={(e) =>
                            setMeasuredDrafts((prev) => ({ ...prev, [test.id]: e.target.value }))
                          }
                          onBlur={() => {
                            if (draftVal !== (entry?.measuredValue || '')) {
                              void updateTestEntry(test.id, { measuredValue: draftVal });
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              (e.target as HTMLInputElement).blur();
                            }
                          }}
                          placeholder="Measured value..."
                          className="w-40 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                        />

                        <select
                          aria-label={`Status for ${test.id}`}
                          value={status}
                          disabled={savingKey === test.id}
                          onChange={(e) =>
                            void updateTestEntry(test.id, { status: e.target.value as QcStatus })
                          }
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer focus:outline-none ${STATUS_BADGE_CLASSES[status]}`}
                        >
                          <option value="Pending">Pending</option>
                          <option value="PASS">PASS</option>
                          <option value="FAIL">FAIL</option>
                          <option value="BLOCKED">BLOCKED</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => setExpandedTestId(expanded ? null : test.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 cursor-pointer"
                        >
                          <span>{expanded ? 'Hide' : 'Steps'}</span>
                          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                        <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                            Procedure
                          </p>
                          <p className="text-slate-700 whitespace-pre-line leading-relaxed">{test.procedure}</p>
                        </div>
                        <div className="bg-emerald-50/50 rounded-xl p-3 border border-emerald-100">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 mb-1">
                            Pass Criteria
                          </p>
                          <p className="text-slate-800 leading-relaxed">{test.passCriteria}</p>
                        </div>
                        <div className="bg-slate-50 rounded-xl p-3 border border-slate-100 space-y-2">
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                              Tools Required
                            </p>
                            <p className="text-slate-700 font-medium">{test.tools}</p>
                          </div>
                          {entry?.updatedAt && (
                            <div className="pt-2 border-t border-slate-200/70 flex items-center gap-1.5 text-[10px] text-slate-400">
                              <Clock className="w-3 h-3" />
                              <span>
                                Last updated by {entry.updatedBy || 'Team'} •{' '}
                                {new Date(entry.updatedAt).toLocaleString()}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* 60-Unit Pilot Batch QC View */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'SPX Smart Switch', 'SPX Home', 'SPX Core'] as SkuFilter[]).map((sku) => (
                <button
                  key={sku}
                  type="button"
                  onClick={() => setSkuFilter(sku)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                    skuFilter === sku
                      ? 'bg-[#0B1220] text-white border-[#0B1220]'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {sku === 'ALL' ? 'All Units (60)' : `${sku} (20)`}
                </button>
              ))}
            </div>
            <p className="text-[11px] font-semibold text-slate-500">
              Click any gate pill to cycle: Pending → PASS → FAIL
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-3">Unit #</th>
                  <th className="py-3 px-3">SKU / Variant</th>
                  <th className="py-3 px-3">Factory ID</th>
                  <th className="py-3 px-3 text-center">Uplink</th>
                  {UNIT_GATE_FIELDS.map((g) => (
                    <th key={g.key} className="py-3 px-2 text-center">{g.label}</th>
                  ))}
                  <th className="py-3 px-3 text-center">Final Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredUnits.map((def) => {
                  const rec = pilotUnits[def.unitCode] || {};
                  const verdict = computePilotUnitVerdict(rec, def.sku);
                  const uplink =
                    def.sku === 'SPX Core'
                      ? 'Wi-Fi + RS-485'
                      : def.sku === 'SPX Smart Switch'
                        ? 'Wi-Fi'
                        : rec.uplink || def.defaultUplink;
                  const fIdDraft = factoryIdDrafts[def.unitCode] ?? rec.factoryId ?? '';

                  return (
                    <tr key={def.unitCode} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-3 font-mono font-extrabold text-slate-900">
                        {def.unitCode}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="font-bold text-slate-800">{def.sku}</span>
                        <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                          {def.variant}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          value={fIdDraft}
                          onChange={(e) =>
                            setFactoryIdDrafts((prev) => ({
                              ...prev,
                              [def.unitCode]: e.target.value,
                            }))
                          }
                          onBlur={() => {
                            if (fIdDraft !== (rec.factoryId || '')) {
                              void updatePilotUnit(def.unitCode, { factoryId: fIdDraft.trim() });
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          }}
                          placeholder="deviceXXX"
                          className="w-28 px-2 py-1 text-[11px] font-mono rounded-md border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {def.sku === 'SPX Home' ? (
                          <button
                            type="button"
                            onClick={() =>
                              void updatePilotUnit(def.unitCode, {
                                uplink: uplink === 'Wi-Fi' ? 'Ethernet' : 'Wi-Fi',
                              })
                            }
                            className="px-2 py-1 rounded-md text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100 cursor-pointer"
                          >
                            {uplink}
                          </button>
                        ) : (
                          <span className="inline-block px-2 py-1 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                            {uplink}
                          </span>
                        )}
                      </td>
                      {UNIT_GATE_FIELDS.map((g) => {
                        if (def.sku === 'SPX Core' && g.key === 'rtcTouch') {
                          return (
                            <td key={g.key} className="py-2.5 px-1.5 text-center">
                              <span className="inline-block w-[74px] py-1 rounded-md text-[9px] font-bold bg-slate-50 text-slate-400 border border-slate-200 whitespace-nowrap">
                                N/A (No RTC)
                              </span>
                            </td>
                          );
                        }
                        const val: QcUnitGateStatus = rec[g.key] || 'Pending';
                        return (
                          <td key={g.key} className="py-2.5 px-1.5 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                void updatePilotUnit(def.unitCode, {
                                  [g.key]: nextGateStatus(val),
                                })
                              }
                              className={`w-[74px] py-1 rounded-md text-[10px] font-extrabold border transition-colors cursor-pointer ${UNIT_GATE_CLASSES[val]}`}
                            >
                              {val}
                            </button>
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-extrabold border ${STATUS_BADGE_CLASSES[verdict]}`}
                        >
                          {verdict}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
