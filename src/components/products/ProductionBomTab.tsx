import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, setDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Edit2,
  Factory,
  Package,
  Plus,
  Save,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import ModalShell from '../ui/ModalShell';

type PcbStage =
  | 'Design'
  | 'In PCB Fab'
  | 'Soldering / Assembly'
  | 'DVT Testing'
  | 'Ready for Pilot'
  | 'Blocked / Debug';

interface PcbBatchRun {
  id: string;
  boardName: string;
  productSku: string;
  revision: string;
  supplier: string;
  sentDate: string;
  etaDate: string;
  targetQty: number;
  assembledQty: number;
  owner: string;
  stage: PcbStage;
  notes: string;
}

interface SkuDef {
  id: string;
  label: string;
  shortLabel: string;
  sku: string;
  msrpEgp: number;
  defaultBatch: number;
  phaseNote?: string;
}

interface BomLine {
  id: string;
  source: 'inventory' | 'custom';
  inventoryId?: string;
  name: string;
  spec: string;
  qtyPerUnit: number;
  unitCostEgp: number;
  customStock?: number;
  drawer?: string;
}

interface ModelBomStore {
  bySku: Record<
    string,
    {
      targetBatchQty: number;
      lines: BomLine[];
    }
  >;
}

const PCB_STAGES: PcbStage[] = [
  'Design',
  'In PCB Fab',
  'Soldering / Assembly',
  'DVT Testing',
  'Ready for Pilot',
  'Blocked / Debug',
];

const STAGE_STYLES: Record<PcbStage, string> = {
  Design: 'bg-slate-100 text-slate-700 border-slate-200',
  'In PCB Fab': 'bg-sky-50 text-sky-700 border-sky-200',
  'Soldering / Assembly': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  'DVT Testing': 'bg-amber-50 text-amber-800 border-amber-200',
  'Ready for Pilot': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Blocked / Debug': 'bg-rose-50 text-rose-700 border-rose-200',
};

const DEFAULT_PCB_PIPELINE: PcbBatchRun[] = [
  {
    id: 'pcb_sw_2g3g',
    boardName: 'SPX Smart Switch (2G / 3G)',
    productSku: 'SPX-SW-2G-W / 3G-W',
    revision: 'EVT Rev 1.2',
    supplier: 'Local SMT / Lab Rework',
    sentDate: '2026-12-15',
    etaDate: '2026-12-30',
    targetQty: 20,
    assembledQty: 2,
    owner: 'Kareem Sawyy',
    stage: 'Blocked / Debug',
    notes: '140Ω leakage / TS04 >5V spike / ESP32 reset under urgent P0 root-cause debug.',
  },
  {
    id: 'pcb_hm_h16',
    boardName: 'SPX Home H16 (8R/8DI · Eth+RTC)',
    productSku: 'SPX-HM-H16-EW',
    revision: 'DVT Rev 2.1 Eagle',
    supplier: 'PCB Fab (Ethernet Rev)',
    sentDate: '2026-12-27',
    etaDate: '2027-01-10',
    targetQty: 10,
    assembledQty: 1,
    owner: 'Kareem Sawyy',
    stage: 'In PCB Fab',
    notes: 'Ethernet tracks reviewed by Eng. Omar & sent to fab; verify DS1307 VBAT (4.1V alert).',
  },
  {
    id: 'pcb_hm_h32',
    boardName: 'SPX Home H32 (16R/16DI · Eth+RTC+Analog)',
    productSku: 'SPX-HM-H32-EWA',
    revision: 'DVT Rev 2.0',
    supplier: 'Assiut Lab Assembly',
    sentDate: '2026-12-27',
    etaDate: '2027-01-12',
    targetQty: 10,
    assembledQty: 1,
    owner: 'Omar Mohamed & Kareem',
    stage: 'Soldering / Assembly',
    notes: '16-relay board soldering in progress; confirm 12-bit analog input calibration.',
  },
  {
    id: 'pcb_cr_c16',
    boardName: 'SPX Core C16 (8R/8DI · Wi-Fi+RS485)',
    productSku: 'SPX-CR-C16-W',
    revision: 'DVT Rev 2.0',
    supplier: 'Assiut Lab Assembly',
    sentDate: '2026-12-20',
    etaDate: '2027-01-18',
    targetQty: 10,
    assembledQty: 2,
    owner: 'Kareem / Amr',
    stage: 'Ready for Pilot',
    notes: 'Wi-Fi + RS-485 only (no Eth/RTC) — unblocked from RTC/Ethernet DVT gates.',
  },
  {
    id: 'pcb_cr_c32',
    boardName: 'SPX Core C32 (16R/16DI · Wi-Fi+RS485)',
    productSku: 'SPX-CR-C32-W',
    revision: 'DVT Rev 2.0',
    supplier: 'Assiut Lab Assembly',
    sentDate: '2026-12-20',
    etaDate: '2027-01-20',
    targetQty: 10,
    assembledQty: 0,
    owner: 'Kareem / Amr',
    stage: 'Ready for Pilot',
    notes: 'Wi-Fi + RS-485 only (no Eth/RTC) — ready for 4-gate pilot assembly.',
  },
  {
    id: 'pcb_ir_01',
    boardName: 'SPX IR Controller',
    productSku: 'SPX-IR-01',
    revision: 'Proto Rev 1.0 Gerber',
    supplier: 'China Fab (Eng. Ibrahim)',
    sentDate: '2026-12-26',
    etaDate: '2027-01-15',
    targetQty: 5,
    assembledQty: 0,
    owner: 'Omar Mohamed',
    stage: 'In PCB Fab',
    notes: 'Gerber approved & sent Dec 26; BOM completed Dec 27. Phase 2 product.',
  },
];

const SPX_SKUS: SkuDef[] = [
  { id: 'SW-2G', label: 'Smart Switch 2-Gang', shortLabel: 'SW 2G', sku: 'SPX-SW-2G-W', msrpEgp: 1800, defaultBatch: 10 },
  { id: 'SW-3G', label: 'Smart Switch 3-Gang', shortLabel: 'SW 3G', sku: 'SPX-SW-3G-W', msrpEgp: 2000, defaultBatch: 10 },
  { id: 'CR-C16', label: 'SPX Core C16 (8R/8DI)', shortLabel: 'Core C16', sku: 'SPX-CR-C16-W', msrpEgp: 8000, defaultBatch: 10 },
  { id: 'CR-C32', label: 'SPX Core C32 (16R/16DI)', shortLabel: 'Core C32', sku: 'SPX-CR-C32-W', msrpEgp: 10000, defaultBatch: 10 },
  { id: 'HM-H16', label: 'SPX Home H16 (8R/8DI · Eth+RTC)', shortLabel: 'Home H16', sku: 'SPX-HM-H16-EW', msrpEgp: 13000, defaultBatch: 10 },
  { id: 'HM-H32', label: 'SPX Home H32 (16R/16DI · Eth+RTC+Analog)', shortLabel: 'Home H32', sku: 'SPX-HM-H32-EWA', msrpEgp: 15000, defaultBatch: 10 },
  { id: 'IR-01', label: 'SPX IR Controller', shortLabel: 'SPX IR', sku: 'SPX-IR-01', msrpEgp: 0, defaultBatch: 5, phaseNote: 'Phase 2' },
];

const EMPTY_BATCH: PcbBatchRun = {
  id: '',
  boardName: '',
  productSku: '',
  revision: '',
  supplier: '',
  sentDate: '',
  etaDate: '',
  targetQty: 10,
  assembledQty: 0,
  owner: '',
  stage: 'Design',
  notes: '',
};

function getInvQty(item: any): number {
  const n = Number(item?.qty ?? item?.quantity ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function getInvCost(item: any): number {
  const n = Number(item?.unitCost ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function formatInvLabel(item: any): string {
  const parts = [item?.name, item?.value, item?.footprint].filter(Boolean);
  const base = parts.join(' ').trim() || item?.sku || item?.id || 'Component';
  const loc = item?.drawer ? ` [${item.drawer}]` : '';
  return `${base}${loc} (Qty: ${getInvQty(item)})`;
}

export default function ProductionBomTab() {
  const { isAdmin, isHardware, profile } = useAuth();
  const canEdit = isAdmin || isHardware;

  // Section 1 state — PCB pipeline
  const [batches, setBatches] = useState<PcbBatchRun[]>(DEFAULT_PCB_PIPELINE);
  const [pipelineExists, setPipelineExists] = useState<boolean>(true);
  const [savingPipeline, setSavingPipeline] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<PcbBatchRun>(EMPTY_BATCH);

  // Section 2 state — BOM readiness & inventory
  const [inventory, setInventory] = useState<any[]>([]);
  const [bomStore, setBomStore] = useState<ModelBomStore>({ bySku: {} });
  const [selectedSkuId, setSelectedSkuId] = useState<string>('SW-2G');
  const [savingBom, setSavingBom] = useState(false);

  // Add BOM line form
  const [lineSource, setLineSource] = useState<'inventory' | 'custom'>('inventory');
  const [invSearch, setInvSearch] = useState('');
  const [selectedInvId, setSelectedInvId] = useState('');
  const [customName, setCustomName] = useState('');
  const [customSpec, setCustomSpec] = useState('');
  const [customStock, setCustomStock] = useState('0');
  const [lineQtyPerUnit, setLineQtyPerUnit] = useState('1');
  const [lineUnitCost, setLineUnitCost] = useState('0');

  useEffect(() => {
    const unsubPipeline = onSnapshot(
      doc(db, 'boms', 'spx_pcb_pipeline_v1'),
      (snap) => {
        if (snap.exists() && Array.isArray(snap.data()?.runs)) {
          setBatches(snap.data().runs as PcbBatchRun[]);
          setPipelineExists(true);
        } else {
          setBatches(DEFAULT_PCB_PIPELINE);
          setPipelineExists(false);
        }
      },
      (err) => console.warn('PCB pipeline listener paused:', (err as any)?.code || err.message)
    );

    const unsubBom = onSnapshot(
      doc(db, 'boms', 'spx_model_boms_v1'),
      (snap) => {
        if (snap.exists() && snap.data()?.bySku) {
          setBomStore({ bySku: snap.data().bySku });
        } else {
          setBomStore({ bySku: {} });
        }
      },
      (err) => console.warn('Model BOM listener paused:', (err as any)?.code || err.message)
    );

    const unsubInv = onSnapshot(
      collection(db, 'inventory'),
      (snap) => {
        setInventory(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn('Inventory listener paused:', (err as any)?.code || err.message)
    );

    return () => {
      unsubPipeline();
      unsubBom();
      unsubInv();
    };
  }, []);

  const persistPipeline = async (nextRuns: PcbBatchRun[]) => {
    setSavingPipeline(true);
    try {
      await setDoc(
        doc(db, 'boms', 'spx_pcb_pipeline_v1'),
        {
          runs: nextRuns,
          updatedAt: new Date().toISOString(),
          updatedBy: profile?.email || profile?.name || 'team',
        },
        { merge: true }
      );
      setPipelineExists(true);
    } catch (err: any) {
      toast.error(`Failed to save PCB pipeline: ${err?.message || 'Error'}`);
    } finally {
      setSavingPipeline(false);
    }
  };

  const handleQuickStageChange = async (batchId: string, stage: PcbStage) => {
    if (!canEdit) return;
    const next = batches.map((b) => (b.id === batchId ? { ...b, stage } : b));
    setBatches(next);
    await persistPipeline(next);
    toast.success(`Stage updated to "${stage}"`);
  };

  const handleSaveBatchModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBatch.boardName.trim()) return;
    const normalized: PcbBatchRun = {
      ...editingBatch,
      id: editingBatch.id || `pcb_${Date.now()}`,
      targetQty: Math.max(0, Number(editingBatch.targetQty) || 0),
      assembledQty: Math.max(0, Number(editingBatch.assembledQty) || 0),
    };
    const exists = batches.some((b) => b.id === normalized.id);
    const next = exists
      ? batches.map((b) => (b.id === normalized.id ? normalized : b))
      : [...batches, normalized];
    setBatches(next);
    setBatchModalOpen(false);
    await persistPipeline(next);
    toast.success(exists ? 'Board batch updated' : 'Board batch added');
  };

  const handleDeleteBatch = async (batchId: string) => {
    if (!canEdit) return;
    if (!confirm('Remove this board batch from the pipeline?')) return;
    const next = batches.filter((b) => b.id !== batchId);
    setBatches(next);
    await persistPipeline(next);
    toast.success('Board batch removed');
  };

  // Pipeline KPIs
  const pipelineKpis = useMemo(() => {
    const targetSum = batches.reduce((acc, b) => acc + (Number(b.targetQty) || 0), 0);
    const assembledSum = batches.reduce((acc, b) => acc + (Number(b.assembledQty) || 0), 0);
    const inFab = batches.filter((b) => b.stage === 'In PCB Fab').length;
    const inAssemblyOrDvt = batches.filter(
      (b) => b.stage === 'Soldering / Assembly' || b.stage === 'DVT Testing'
    ).length;
    const blocked = batches.filter((b) => b.stage === 'Blocked / Debug').length;
    return { targetSum, assembledSum, inFab, inAssemblyOrDvt, blocked };
  }, [batches]);

  // BOM calculations
  const activeSku = SPX_SKUS.find((s) => s.id === selectedSkuId) || SPX_SKUS[0];
  const skuEntry = bomStore.bySku[selectedSkuId] || {
    targetBatchQty: activeSku.defaultBatch,
    lines: [],
  };
  const targetBatchQty = Number(skuEntry.targetBatchQty) || activeSku.defaultBatch;
  const bomLines = skuEntry.lines || [];

  const inventoryMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const item of inventory) m.set(item.id, item);
    return m;
  }, [inventory]);

  const enrichedLines = useMemo(() => {
    return bomLines.map((line) => {
      const invItem = line.source === 'inventory' && line.inventoryId ? inventoryMap.get(line.inventoryId) : null;
      const stockQty = invItem ? getInvQty(invItem) : Number(line.customStock || 0);
      const effectiveCost =
        Number(line.unitCostEgp) > 0
          ? Number(line.unitCostEgp)
          : invItem
            ? getInvCost(invItem)
            : 0;
      const qtyPerUnit = Math.max(1, Number(line.qtyPerUnit) || 1);
      const neededForBatch = targetBatchQty * qtyPerUnit;
      const shortage = Math.max(0, neededForBatch - stockQty);
      const maxUnitsFromLine = Math.floor(stockQty / qtyPerUnit);
      return {
        ...line,
        stockQty,
        effectiveCost,
        qtyPerUnit,
        neededForBatch,
        shortage,
        maxUnitsFromLine,
        drawer: invItem?.drawer || line.drawer || '',
      };
    });
  }, [bomLines, inventoryMap, targetBatchQty]);

  const bomKpis = useMemo(() => {
    const maxBuildable =
      enrichedLines.length === 0
        ? null
        : Math.min(...enrichedLines.map((l) => l.maxUnitsFromLine));
    const shortageItems = enrichedLines.filter((l) => l.shortage > 0).length;
    const unitBomCost = enrichedLines.reduce((acc, l) => acc + l.effectiveCost * l.qtyPerUnit, 0);
    const msrp = activeSku.msrpEgp;
    const calcMargin = (netPrice: number) =>
      netPrice > 0 && unitBomCost > 0 ? Math.round(((netPrice - unitBomCost) / netPrice) * 100) : null;
    return {
      maxBuildable,
      shortageItems,
      unitBomCost,
      marginMsrp: calcMargin(msrp),
      margin25: calcMargin(msrp * 0.75),
      margin35: calcMargin(msrp * 0.65),
    };
  }, [enrichedLines, activeSku.msrpEgp]);

  const persistBomStore = async (nextStore: ModelBomStore) => {
    setSavingBom(true);
    try {
      await setDoc(
        doc(db, 'boms', 'spx_model_boms_v1'),
        {
          bySku: nextStore.bySku,
          updatedAt: new Date().toISOString(),
          updatedBy: profile?.email || profile?.name || 'team',
        },
        { merge: true }
      );
    } catch (err: any) {
      toast.error(`Failed to save BOM: ${err?.message || 'Error'}`);
    } finally {
      setSavingBom(false);
    }
  };

  const updateActiveSkuEntry = async (nextEntry: { targetBatchQty: number; lines: BomLine[] }) => {
    const nextStore: ModelBomStore = {
      bySku: {
        ...bomStore.bySku,
        [selectedSkuId]: nextEntry,
      },
    };
    setBomStore(nextStore);
    await persistBomStore(nextStore);
  };

  const filteredInventoryOptions = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    const list = q
      ? inventory.filter((item) =>
          [item?.name, item?.value, item?.type, item?.footprint, item?.drawer, item?.mpn]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : inventory;
    return list.slice(0, 60);
  }, [inventory, invSearch]);

  const handleAddBomLine = async (e: React.FormEvent) => {
    e.preventDefault();
    const qtyPerUnit = Math.max(1, Number(lineQtyPerUnit) || 1);
    const unitCostEgp = Math.max(0, Number(lineUnitCost) || 0);

    let newLine: BomLine | null = null;
    if (lineSource === 'inventory') {
      const invItem = inventoryMap.get(selectedInvId);
      if (!invItem) {
        toast.error('Please choose a component from lab inventory.');
        return;
      }
      newLine = {
        id: `bom_${Date.now()}`,
        source: 'inventory',
        inventoryId: invItem.id,
        name: [invItem.name, invItem.value].filter(Boolean).join(' ').trim() || invItem.id,
        spec: [invItem.type, invItem.footprint].filter(Boolean).join(' · '),
        qtyPerUnit,
        unitCostEgp: unitCostEgp > 0 ? unitCostEgp : getInvCost(invItem),
        drawer: invItem.drawer || '',
      };
    } else {
      if (!customName.trim()) {
        toast.error('Enter the custom part name (e.g. Bare PCB, Enclosure).');
        return;
      }
      newLine = {
        id: `bom_${Date.now()}`,
        source: 'custom',
        name: customName.trim(),
        spec: customSpec.trim() || 'External / Mechanical',
        qtyPerUnit,
        unitCostEgp,
        customStock: Math.max(0, Number(customStock) || 0),
      };
    }

    await updateActiveSkuEntry({
      targetBatchQty,
      lines: [...bomLines, newLine],
    });
    setCustomName('');
    setCustomSpec('');
    setCustomStock('0');
    setLineQtyPerUnit('1');
    setLineUnitCost('0');
    setSelectedInvId('');
    toast.success('Component added to BOM');
  };

  const handleInlineLineUpdate = async (
    lineId: string,
    patch: Partial<Pick<BomLine, 'qtyPerUnit' | 'unitCostEgp' | 'customStock'>>
  ) => {
    const nextLines = bomLines.map((l) => (l.id === lineId ? { ...l, ...patch } : l));
    await updateActiveSkuEntry({ targetBatchQty, lines: nextLines });
  };

  const handleDeleteBomLine = async (lineId: string) => {
    const nextLines = bomLines.filter((l) => l.id !== lineId);
    await updateActiveSkuEntry({ targetBatchQty, lines: nextLines });
    toast.success('BOM line removed');
  };

  return (
    <div className="space-y-6">
      {/* SECTION 1: PCB & Production Batch Pipeline */}
      <section className="space-y-4">
        <div className="bg-[#0B1220] text-white rounded-2xl border border-slate-800 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#2098D0]/20 text-[#5CC2F2] border border-[#2098D0]/40">
              <Factory className="w-3 h-3" />
              PCB &amp; Production Tracker
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold tracking-tight">
              SPX Board Fabrication &amp; Pilot Batch Pipeline
            </h2>
            <p className="text-xs text-slate-400">
              Track every active PCB revision from Gerber submission to Soldering, DVT QC, and Pilot readiness.
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              {!pipelineExists && (
                <button
                  onClick={() => void persistPipeline(batches)}
                  disabled={savingPipeline}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Baseline
                </button>
              )}
              <button
                onClick={() => {
                  setEditingBatch(EMPTY_BATCH);
                  setBatchModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#2098D0] hover:bg-[#1982B3] text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Board Batch
              </button>
            </div>
          )}
        </div>

        {/* 4 Pipeline KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span>Assembled / Target</span>
              <Package className="w-4 h-4 text-[#2098D0]" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-slate-900">
              {pipelineKpis.assembledSum}
              <span className="text-sm font-semibold text-slate-400"> / {pipelineKpis.targetSum}</span>
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span>In PCB Fab</span>
              <Factory className="w-4 h-4 text-sky-500" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-sky-700">{pipelineKpis.inFab}</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span>Soldering / DVT</span>
              <Wrench className="w-4 h-4 text-indigo-500" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-indigo-700">{pipelineKpis.inAssemblyOrDvt}</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span>Blocked Boards</span>
              <AlertTriangle className="w-4 h-4 text-rose-500" />
            </div>
            <p className={`mt-2 text-2xl font-extrabold ${pipelineKpis.blocked > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
              {pipelineKpis.blocked}
            </p>
          </div>
        </div>

        {/* Pipeline Table */}
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Board &amp; SKU</th>
                  <th className="py-3 px-3">Revision</th>
                  <th className="py-3 px-3 hidden md:table-cell">Fab / Supplier</th>
                  <th className="py-3 px-3 hidden lg:table-cell">Sent → ETA</th>
                  <th className="py-3 px-3">Qty</th>
                  <th className="py-3 px-3 hidden sm:table-cell">Owner</th>
                  <th className="py-3 px-3">Stage</th>
                  {canEdit && <th className="py-3 px-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/80 transition-colors align-top">
                    <td className="py-3 px-4">
                      <p className="font-bold text-slate-900">{b.boardName}</p>
                      <p className="text-[10px] font-mono text-slate-500">{b.productSku}</p>
                      {b.notes && <p className="text-[11px] text-slate-500 mt-1 max-w-xs">{b.notes}</p>}
                    </td>
                    <td className="py-3 px-3 font-mono font-semibold text-slate-700 whitespace-nowrap">
                      {b.revision || '—'}
                    </td>
                    <td className="py-3 px-3 text-slate-600 hidden md:table-cell">{b.supplier || '—'}</td>
                    <td className="py-3 px-3 text-slate-600 hidden lg:table-cell whitespace-nowrap">
                      {b.sentDate || '—'} → <strong>{b.etaDate || '—'}</strong>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="font-extrabold text-slate-900">{b.assembledQty}</span>
                      <span className="text-slate-400"> / {b.targetQty}</span>
                    </td>
                    <td className="py-3 px-3 text-slate-700 hidden sm:table-cell">{b.owner || '—'}</td>
                    <td className="py-3 px-3">
                      {canEdit ? (
                        <select
                          value={b.stage}
                          onChange={(e) => void handleQuickStageChange(b.id, e.target.value as PcbStage)}
                          className={`text-[11px] font-bold rounded-lg border px-2 py-1 cursor-pointer ${STAGE_STYLES[b.stage]}`}
                        >
                          {PCB_STAGES.map((st) => (
                            <option key={st} value={st} className="bg-white text-slate-900">
                              {st}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={`inline-block px-2 py-0.5 rounded-lg border text-[11px] font-bold ${STAGE_STYLES[b.stage]}`}>
                          {b.stage}
                        </span>
                      )}
                    </td>
                    {canEdit && (
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <button
                          onClick={() => {
                            setEditingBatch(b);
                            setBatchModalOpen(true);
                          }}
                          className="p-1.5 text-slate-500 hover:text-[#2098D0] hover:bg-slate-100 rounded-lg cursor-pointer"
                          title="Edit batch"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => void handleDeleteBatch(b.id)}
                          className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                          title="Delete batch"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* SECTION 2: BOM Readiness, Shortages & Unit COGS */}
      <section className="space-y-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Cpu className="w-4 h-4 text-[#2098D0]" />
                BOM Readiness, Shortages &amp; Unit COGS
              </h3>
              <p className="text-xs text-slate-500">
                Link live Lab Inventory components (plus external PCB/enclosure costs) to compute buildable quantity and distributor margins.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-slate-600">Target Batch Qty:</span>
              <input
                type="number"
                min={1}
                disabled={!canEdit}
                value={targetBatchQty}
                onChange={(e) => {
                  const val = Math.max(1, Number(e.target.value) || 1);
                  void updateActiveSkuEntry({ targetBatchQty: val, lines: bomLines });
                }}
                className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 font-bold text-center"
              />
            </div>
          </div>

          {/* Model selector pills */}
          <div className="flex flex-wrap gap-1.5">
            {SPX_SKUS.map((sku) => {
              const active = sku.id === selectedSkuId;
              const lineCount = bomStore.bySku[sku.id]?.lines?.length || 0;
              return (
                <button
                  key={sku.id}
                  onClick={() => setSelectedSkuId(sku.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                    active
                      ? 'bg-[#0B1220] text-white border-[#0B1220]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {sku.shortLabel}
                  {lineCount > 0 && (
                    <span className={`ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] ${active ? 'bg-white/20' : 'bg-slate-200 text-slate-700'}`}>
                      {lineCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* SKU KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
              <p className="text-[11px] font-bold text-slate-500">Max Buildable Now</p>
              <p className="text-xl font-extrabold text-slate-900 mt-1">
                {bomKpis.maxBuildable === null ? '—' : `${bomKpis.maxBuildable} units`}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
              <p className="text-[11px] font-bold text-slate-500">Shortage Items (Batch {targetBatchQty})</p>
              <p className={`text-xl font-extrabold mt-1 ${bomKpis.shortageItems > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                {bomLines.length === 0 ? '—' : bomKpis.shortageItems}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
              <p className="text-[11px] font-bold text-slate-500">Unit BOM Cost (COGS)</p>
              <p className="text-xl font-extrabold text-slate-900 mt-1">
                {bomKpis.unitBomCost > 0 ? `${bomKpis.unitBomCost.toLocaleString()} EGP` : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
              <p className="text-[11px] font-bold text-slate-500">
                Gross Margin {activeSku.msrpEgp > 0 ? `(MSRP ${activeSku.msrpEgp.toLocaleString()})` : '(TBD)'}
              </p>
              <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] font-bold">
                <span className="text-slate-800">MSRP: {bomKpis.marginMsrp !== null ? `${bomKpis.marginMsrp}%` : '—'}</span>
                <span className="text-emerald-700">-25%: {bomKpis.margin25 !== null ? `${bomKpis.margin25}%` : '—'}</span>
                <span className="text-amber-700">-35%: {bomKpis.margin35 !== null ? `${bomKpis.margin35}%` : '—'}</span>
              </div>
            </div>
          </div>

          {/* Add BOM component form */}
          {canEdit && (
            <form onSubmit={handleAddBomLine} className="rounded-xl bg-slate-50/90 border border-slate-200 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Add Part to {activeSku.label}</span>
                <div className="inline-flex p-0.5 bg-slate-200 rounded-lg text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setLineSource('inventory')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${lineSource === 'inventory' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'}`}
                  >
                    From Lab Inventory
                  </button>
                  <button
                    type="button"
                    onClick={() => setLineSource('custom')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${lineSource === 'custom' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'}`}
                  >
                    External / PCB / Glass
                  </button>
                </div>
              </div>

              {lineSource === 'inventory' ? (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                  <div className="md:col-span-3 relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      placeholder="Filter inventory..."
                      value={invSearch}
                      onChange={(e) => setInvSearch(e.target.value)}
                      className="w-full pl-8 pr-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                  <select
                    value={selectedInvId}
                    onChange={(e) => {
                      setSelectedInvId(e.target.value);
                      const it = inventoryMap.get(e.target.value);
                      if (it) setLineUnitCost(String(getInvCost(it)));
                    }}
                    className="md:col-span-5 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">Select component ({filteredInventoryOptions.length})...</option>
                    {filteredInventoryOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {formatInvLabel(item)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    placeholder="Qty/unit"
                    value={lineQtyPerUnit}
                    onChange={(e) => setLineQtyPerUnit(e.target.value)}
                    className="md:col-span-1 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                    title="Qty per unit"
                  />
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Cost EGP"
                    value={lineUnitCost}
                    onChange={(e) => setLineUnitCost(e.target.value)}
                    className="md:col-span-2 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                    title="Unit cost (EGP)"
                  />
                  <button
                    type="submit"
                    disabled={savingBom}
                    className="md:col-span-1 px-3 py-2 text-xs font-bold rounded-lg bg-[#2098D0] hover:bg-[#1982B3] text-white cursor-pointer disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
                  <input
                    type="text"
                    placeholder="Part name (e.g. Bare PCB, Glass)"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    className="md:col-span-4 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                  <input
                    type="text"
                    placeholder="Spec / Supplier"
                    value={customSpec}
                    onChange={(e) => setCustomSpec(e.target.value)}
                    className="md:col-span-2 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="In Stock"
                    value={customStock}
                    onChange={(e) => setCustomStock(e.target.value)}
                    className="md:col-span-2 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                    title="Current stock qty"
                  />
                  <input
                    type="number"
                    min={1}
                    placeholder="Qty/unit"
                    value={lineQtyPerUnit}
                    onChange={(e) => setLineQtyPerUnit(e.target.value)}
                    className="md:col-span-1 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                    title="Qty per unit"
                  />
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Cost EGP"
                    value={lineUnitCost}
                    onChange={(e) => setLineUnitCost(e.target.value)}
                    className="md:col-span-2 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                    title="Unit cost (EGP)"
                  />
                  <button
                    type="submit"
                    disabled={savingBom}
                    className="md:col-span-1 px-3 py-2 text-xs font-bold rounded-lg bg-[#2098D0] hover:bg-[#1982B3] text-white cursor-pointer disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              )}
            </form>
          )}

          {/* BOM Table */}
          {enrichedLines.length === 0 ? (
            <div className="text-center py-10 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
              No BOM components linked for <strong>{activeSku.label}</strong> yet. Add components from Lab Inventory or external suppliers above to calculate shortages &amp; unit COGS.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3">Component</th>
                    <th className="py-2.5 px-3">Stock</th>
                    <th className="py-2.5 px-3">Qty/Unit</th>
                    <th className="py-2.5 px-3">Need ({targetBatchQty})</th>
                    <th className="py-2.5 px-3">Shortage</th>
                    <th className="py-2.5 px-3">Unit Cost (EGP)</th>
                    <th className="py-2.5 px-3">Line Total</th>
                    {canEdit && <th className="py-2.5 px-3 text-right">Del</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {enrichedLines.map((line) => (
                    <tr key={line.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3">
                        <p className="font-bold text-slate-800">{line.name}</p>
                        <p className="text-[10px] text-slate-500">
                          {line.source === 'inventory' ? `Lab Stock${line.drawer ? ` · ${line.drawer}` : ''}` : line.spec}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-700">
                        {line.source === 'custom' && canEdit ? (
                          <input
                            type="number"
                            min={0}
                            defaultValue={line.stockQty}
                            onBlur={(e) =>
                              void handleInlineLineUpdate(line.id, {
                                customStock: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-16 px-1.5 py-0.5 border border-slate-300 rounded text-xs"
                          />
                        ) : (
                          line.stockQty
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {canEdit ? (
                          <input
                            type="number"
                            min={1}
                            defaultValue={line.qtyPerUnit}
                            onBlur={(e) =>
                              void handleInlineLineUpdate(line.id, {
                                qtyPerUnit: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="w-14 px-1.5 py-0.5 border border-slate-300 rounded text-xs"
                          />
                        ) : (
                          line.qtyPerUnit
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{line.neededForBatch}</td>
                      <td className="py-2.5 px-3">
                        {line.shortage > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                            -{line.shortage}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" /> OK
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {canEdit ? (
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            defaultValue={line.effectiveCost}
                            onBlur={(e) =>
                              void handleInlineLineUpdate(line.id, {
                                unitCostEgp: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-20 px-1.5 py-0.5 border border-slate-300 rounded text-xs"
                          />
                        ) : (
                          line.effectiveCost.toLocaleString()
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">
                        {(line.effectiveCost * line.qtyPerUnit).toLocaleString()} EGP
                      </td>
                      {canEdit && (
                        <td className="py-2.5 px-3 text-right">
                          <button
                            onClick={() => void handleDeleteBomLine(line.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                            title="Remove line"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Edit / Add PCB Batch Modal */}
      <ModalShell isOpen={batchModalOpen} onClose={() => setBatchModalOpen(false)}>
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-extrabold text-slate-900">
              {editingBatch.id ? 'Edit Board Batch' : 'Add PCB / Production Batch'}
            </h3>
            <button onClick={() => setBatchModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
          <form onSubmit={handleSaveBatchModal} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Board Name</label>
                <input
                  required
                  value={editingBatch.boardName}
                  onChange={(e) => setEditingBatch({ ...editingBatch, boardName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">SKU</label>
                <input
                  value={editingBatch.productSku}
                  onChange={(e) => setEditingBatch({ ...editingBatch, productSku: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">PCB / Gerber Rev</label>
                <input
                  value={editingBatch.revision}
                  onChange={(e) => setEditingBatch({ ...editingBatch, revision: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Supplier / Fab</label>
                <input
                  value={editingBatch.supplier}
                  onChange={(e) => setEditingBatch({ ...editingBatch, supplier: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Sent Date</label>
                <input
                  type="date"
                  value={editingBatch.sentDate}
                  onChange={(e) => setEditingBatch({ ...editingBatch, sentDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">ETA Date</label>
                <input
                  type="date"
                  value={editingBatch.etaDate}
                  onChange={(e) => setEditingBatch({ ...editingBatch, etaDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Target Qty</label>
                <input
                  type="number"
                  min={0}
                  value={editingBatch.targetQty}
                  onChange={(e) => setEditingBatch({ ...editingBatch, targetQty: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Assembled Qty</label>
                <input
                  type="number"
                  min={0}
                  value={editingBatch.assembledQty}
                  onChange={(e) => setEditingBatch({ ...editingBatch, assembledQty: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Owner</label>
                <input
                  value={editingBatch.owner}
                  onChange={(e) => setEditingBatch({ ...editingBatch, owner: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Stage</label>
                <select
                  value={editingBatch.stage}
                  onChange={(e) => setEditingBatch({ ...editingBatch, stage: e.target.value as PcbStage })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  {PCB_STAGES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Notes</label>
              <textarea
                rows={3}
                value={editingBatch.notes}
                onChange={(e) => setEditingBatch({ ...editingBatch, notes: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="px-4 py-2 font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPipeline}
                className="px-5 py-2 font-bold text-white bg-[#2098D0] hover:bg-[#1982B3] rounded-xl cursor-pointer disabled:opacity-50"
              >
                Save Batch
              </button>
            </div>
          </form>
        </div>
      </ModalShell>
    </div>
  );
}
