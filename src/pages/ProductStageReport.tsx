import React, { useState, useEffect, useMemo } from 'react';
import { 
  ClipboardList, 
  Search, 
  Filter, 
  Download, 
  RefreshCw, 
  ChevronRight, 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  Target, 
  BarChart3, 
  Layers, 
  Cpu, 
  Printer, 
  Sparkles, 
  Brain, 
  Loader2, 
  ShieldCheck, 
  ChevronDown, 
  ChevronUp, 
  Send, 
  Clock, 
  CheckSquare, 
  Users, 
  Package, 
  Plus, 
  X, 
  Zap, 
  AlertTriangle, 
  Activity, 
  FileText, 
  Radio, 
  Wrench,
  Gauge,
  ArrowRight
} from 'lucide-react';
import { 
  ResponsiveContainer, 
  AreaChart, 
  Area, 
  LineChart, 
  Line, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  Legend, 
  ReferenceLine 
} from 'recharts';
import { motion, AnimatePresence } from 'motion/react';
import toast from 'react-hot-toast';
import { getGeminiClient } from '../lib/gemini';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import StatusBadge from '../components/ui/StatusBadge';
import { TaskItem, DailyReportItem } from '../types';
import { db, logActivity } from '../firebase';
import { collection, addDoc, getDocs, query, orderBy, onSnapshot, doc, updateDoc, limit } from 'firebase/firestore';

export type { TaskItem, DailyReportItem };

// ---------------------------------------------------------------------
// Interfaces
// ---------------------------------------------------------------------
export interface FirestoreProduct {
  id: string;
  name: string;
  description?: string;
  status?: string;
  sku?: string;
  imageUrl?: string;
}

export interface FirestorePhase {
  id: string;
  productId: string;
  name: string;
  order: number;
  status?: string;
}



export interface CalculatedProductStage {
  product: FirestoreProduct;
  phases: FirestorePhase[];
  tasks: TaskItem[];
  currentGate: 'EVT' | 'DVT' | 'PVT' | 'Mass Production' | 'EVT Kickoff';
  evtTasks: TaskItem[];
  dvtTasks: TaskItem[];
  pvtTasks: TaskItem[];
  evtDoneCount: number;
  dvtDoneCount: number;
  pvtDoneCount: number;
  evtProgress: number;
  dvtProgress: number;
  pvtProgress: number;
  overallProgress: number;
  nextAction: string;
  blockersCount: number;
  fwStage: 'Alpha' | 'Beta' | 'RC' | 'Production';
  cloudStage: 'Development' | 'Staging' | 'Production';
}

export default function ProductStageReport({ embedded = false }: { embedded?: boolean }) {
  const { profile, user } = useAuth();

  // ---------------------------------------------------------------------
  // Firestore Live Subscription Data States (shared via AppDataContext)
  // ---------------------------------------------------------------------
  const {
    products: rawProducts,
    phases: rawPhases,
    tasks: rawTasks,
    dailyReports: rawReports,
    users: dbUsers,
    loading: appLoading,
  } = useAppData();
  const dbProducts = rawProducts as FirestoreProduct[];
  const dbPhases = rawPhases as FirestorePhase[];
  const dbTasks = rawTasks as TaskItem[];
  const dbReports = rawReports as DailyReportItem[];
  const loading = appLoading.products || appLoading.phases || appLoading.tasks || appLoading.users;

  // Active Main Tab
  const [activeTab, setActiveTab] = useState<'matrix' | 'checklists' | 'burndown' | 'signoffs' | 'ai_audit'>('matrix');

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<'ALL' | 'EVT' | 'DVT' | 'PVT' | 'Mass Production'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Completed' | 'In Progress' | 'To Do'>('ALL');
  const [selectedProductFilter, setSelectedProductFilter] = useState<string>('ALL');

  // Drawer / Detail View Modal State
  const [selectedProductDetail, setSelectedProductDetail] = useState<CalculatedProductStage | null>(null);

  // Sign-Off Form State
  const [signOffProductId, setSignOffProductId] = useState<string>('');
  const [signOffStage, setSignOffStage] = useState<'EVT' | 'DVT' | 'PVT'>('EVT');
  const [signOffStatus, setSignOffStatus] = useState<'Passed' | 'Conditional Pass' | 'Blocked'>('Passed');
  const [signOffNotes, setSignOffNotes] = useState<string>('');
  const [submittingSignOff, setSubmittingSignOff] = useState<boolean>(false);
  const [phaseSignOffLogs, setPhaseSignOffLogs] = useState<any[]>([]);

  // AI Audit State
  const [aiReport, setAiReport] = useState<string | null>(() => localStorage.getItem('product_gate_ai_audit'));
  const [generatingAi, setGeneratingAi] = useState<boolean>(false);

  // ---------------------------------------------------------------------
  // 1. Subscribe to Page-Specific Sign-Off Logs
  // ---------------------------------------------------------------------
  useEffect(() => {
    const unsubSignOffs = onSnapshot(
      query(collection(db, 'productPhaseReports'), orderBy('submittedAt', 'desc'), limit(200)),
      (snapshot) => {
        const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        setPhaseSignOffLogs(list);
      },
      (err) => console.warn('productPhaseReports listener paused:', (err as any)?.code || err.message)
    );

    return () => {
      unsubSignOffs();
    };
  }, []);

  // ---------------------------------------------------------------------
  // 2. Dynamic Product Stage & Gate Calculation Engine
  // ---------------------------------------------------------------------
  // ONLY products present in Firestore (or referenced in Firestore tasks) are evaluated!
  const calculatedProducts: CalculatedProductStage[] = useMemo(() => {
    // Map products from dbProducts
    const productMap = new Map<string, FirestoreProduct>();
    
    dbProducts.forEach(p => {
      if (p.name) productMap.set(p.id, p);
    });

    // Also include any product referenced in tasks that might not have a formal product document
    dbTasks.forEach(t => {
      if (t.productId && !productMap.has(t.productId) && t.product) {
        productMap.set(t.productId, { id: t.productId, name: t.product });
      }
    });

    const results: CalculatedProductStage[] = [];

    productMap.forEach((prod, prodId) => {
      // Find phases for this product
      const phases = dbPhases.filter(ph => ph.productId === prodId);
      
      // Find tasks for this product
      const tasks = dbTasks.filter(t => {
        if (t.productId === prodId) return true;
        if (t.product && t.product.toLowerCase() === prod.name.toLowerCase()) return true;
        if (phases.some(ph => ph.id === t.phaseId)) return true;
        return false;
      });

      // Classify tasks into EVT, DVT, PVT
      const evtTasks: TaskItem[] = [];
      const dvtTasks: TaskItem[] = [];
      const pvtTasks: TaskItem[] = [];

      tasks.forEach(t => {
        const ph = phases.find(p => p.id === t.phaseId);
        const order = ph ? ph.order : 0;
        const phName = ph ? ph.name.toLowerCase() : '';
        const title = String(t.title || '').toLowerCase();

        if (t.stage === 'EVT' || order === 1 || order === 2 || phName.includes('hardware') || phName.includes('circuit') || phName.includes('power') || title.includes('evt')) {
          evtTasks.push(t);
        } else if (t.stage === 'DVT' || order === 3 || order === 4 || phName.includes('connectivity') || phName.includes('firmware') || phName.includes('modbus') || title.includes('dvt')) {
          dvtTasks.push(t);
        } else if (t.stage === 'PVT' || order === 5 || order === 6 || phName.includes('enclosure') || phName.includes('thermal') || phName.includes('qa') || phName.includes('batch') || title.includes('pvt')) {
          pvtTasks.push(t);
        } else {
          // Default distribution based on phase order or index
          if (order <= 2) evtTasks.push(t);
          else if (order <= 4) dvtTasks.push(t);
          else pvtTasks.push(t);
        }
      });

      const evtDoneCount = evtTasks.filter(t => t.status === 'Completed').length;
      const dvtDoneCount = dvtTasks.filter(t => t.status === 'Completed').length;
      const pvtDoneCount = pvtTasks.filter(t => t.status === 'Completed').length;

      const evtProgress = evtTasks.length > 0 ? Math.round((evtDoneCount / evtTasks.length) * 100) : 100;
      const dvtProgress = dvtTasks.length > 0 ? Math.round((dvtDoneCount / dvtTasks.length) * 100) : 0;
      const pvtProgress = pvtTasks.length > 0 ? Math.round((pvtDoneCount / pvtTasks.length) * 100) : 0;

      const totalTasksCount = tasks.length;
      const totalDoneCount = tasks.filter(t => t.status === 'Completed').length;
      const overallProgress = totalTasksCount > 0 ? Math.round((totalDoneCount / totalTasksCount) * 100) : 0;

      // Determine Current Stage Gate
      let currentGate: 'EVT' | 'DVT' | 'PVT' | 'Mass Production' | 'EVT Kickoff' = 'EVT';
      if (totalTasksCount === 0) {
        currentGate = 'EVT Kickoff';
      } else if (evtProgress < 100) {
        currentGate = 'EVT';
      } else if (dvtProgress < 100) {
        currentGate = 'DVT';
      } else if (pvtProgress < 100) {
        currentGate = 'PVT';
      } else {
        currentGate = 'Mass Production';
      }

      // Next required action
      let nextAction = 'Awaiting initial EVT review';
      const openTask = tasks.find(t => t.status !== 'Completed');
      if (openTask) {
        nextAction = openTask.title;
      } else if (totalTasksCount > 0 && totalDoneCount === totalTasksCount) {
        nextAction = 'Ready for Mass Production Gate Sign-Off';
      }

      // Blockers
      const blockersCount = tasks.filter(t => t.priority === 'High' && t.status !== 'Completed').length;

      // Maturity stages
      const fwStage = dvtProgress >= 100 ? 'Production' : (dvtProgress >= 60 ? 'RC' : (dvtProgress >= 30 ? 'Beta' : 'Alpha'));
      const cloudStage = dvtProgress >= 80 ? 'Production' : (dvtProgress >= 40 ? 'Staging' : 'Development');

      results.push({
        product: prod,
        phases,
        tasks,
        currentGate,
        evtTasks,
        dvtTasks,
        pvtTasks,
        evtDoneCount,
        dvtDoneCount,
        pvtDoneCount,
        evtProgress,
        dvtProgress,
        pvtProgress,
        overallProgress,
        nextAction,
        blockersCount,
        fwStage,
        cloudStage
      });
    });

    return results;
  }, [dbProducts, dbPhases, dbTasks]);

  // Set default sign-off product ID if available
  useEffect(() => {
    if (calculatedProducts.length > 0 && !signOffProductId) {
      setSignOffProductId(calculatedProducts[0].product.id);
    }
  }, [calculatedProducts, signOffProductId]);

  // Filtered products list
  const filteredProducts = useMemo(() => {
    return calculatedProducts.filter(item => {
      const matchSearch = item.product.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          (item.product.description && item.product.description.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchStage = stageFilter === 'ALL' || item.currentGate === stageFilter;
      const matchProd = selectedProductFilter === 'ALL' || item.product.id === selectedProductFilter;
      return matchSearch && matchStage && matchProd;
    });
  }, [calculatedProducts, searchQuery, stageFilter, selectedProductFilter]);

  // Combined Checklists across all Firestore tasks
  const allQualityCheckpoints = useMemo(() => {
    const list: Array<{
      id: string;
      productId: string;
      productName: string;
      taskTitle: string;
      expectedOutput: string;
      stage: 'EVT' | 'DVT' | 'PVT';
      status: 'Completed' | 'In Progress' | 'To Do';
      assigneeName: string;
      priority: string;
      taskId: string;
    }> = [];

    calculatedProducts.forEach(prodItem => {
      prodItem.tasks.forEach(task => {
        let gateStage: 'EVT' | 'DVT' | 'PVT' = 'EVT';
        if (prodItem.evtTasks.some(t => t.id === task.id)) gateStage = 'EVT';
        else if (prodItem.dvtTasks.some(t => t.id === task.id)) gateStage = 'DVT';
        else if (prodItem.pvtTasks.some(t => t.id === task.id)) gateStage = 'PVT';

        list.push({
          id: task.id,
          productId: prodItem.product.id,
          productName: prodItem.product.name,
          taskTitle: task.title,
          expectedOutput: task.expectedOutput || task.description || 'Verification requirement',
          stage: gateStage,
          status: task.status === 'In Review' ? 'In Progress' : (task.status as any),
          assigneeName: task.assigneeName || task.assignedToName || 'Unassigned',
          priority: task.priority || 'Medium',
          taskId: task.id
        });
      });
    });

    return list.filter(item => {
      const matchProd = selectedProductFilter === 'ALL' || item.productId === selectedProductFilter;
      const matchStage = stageFilter === 'ALL' || item.stage === stageFilter;
      const matchStatus = statusFilter === 'ALL' || item.status === statusFilter;
      const matchSearch = item.taskTitle.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          item.productName.toLowerCase().includes(searchQuery.toLowerCase());
      return matchProd && matchStage && matchStatus && matchSearch;
    });
  }, [calculatedProducts, selectedProductFilter, stageFilter, statusFilter, searchQuery]);

  // Overall metrics summary
  const totalProductsCount = calculatedProducts.length;
  const totalTasksCount = dbTasks.length;
  const completedTasksCount = dbTasks.filter(t => t.status === 'Completed').length;
  const overallPortfolioProgress = totalTasksCount > 0 ? Math.round((completedTasksCount / totalTasksCount) * 100) : 0;
  const totalHighBlockers = dbTasks.filter(t => t.priority === 'High' && t.status !== 'Completed').length;

  // ---------------------------------------------------------------------
  // 3. Update Task Status Directly from Checkpoints
  // ---------------------------------------------------------------------
  const handleToggleTaskStatus = async (taskId: string, currentStatus: string) => {
    try {
      const nextStatus = currentStatus === 'Completed' ? 'In Progress' : 'Completed';
      const taskRef = doc(db, 'tasks', taskId);
      await updateDoc(taskRef, { status: nextStatus });

      await logActivity(
        'task_updated',
        `updated task status to ${nextStatus}`,
        taskId,
        'Stage Gate Verification'
      );

      toast.success(`Updated gate requirement status to ${nextStatus}`, { icon: '✅' });
    } catch (err: any) {
      console.error('Error updating task:', err);
      toast.error('Failed to update task: ' + err.message);
    }
  };

  // ---------------------------------------------------------------------
  // 4. Submit Phase Gate Sign-Off
  // ---------------------------------------------------------------------
  const handleFormSignOff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signOffProductId || !signOffNotes.trim()) {
      toast.error('Please select a product and write sign-off audit notes.');
      return;
    }

    setSubmittingSignOff(true);
    try {
      const targetProd = calculatedProducts.find(p => p.product.id === signOffProductId);
      const prodName = targetProd ? targetProd.product.name : 'Hardware Product';

      const reportData = {
        productId: signOffProductId,
        productName: prodName,
        stage: signOffStage,
        status: signOffStatus,
        notes: signOffNotes,
        submittedBy: profile?.name || user?.displayName || 'Quality Gate Auditor',
        submittedAt: new Date().toISOString(),
        overallProgressAtSignOff: targetProd ? targetProd.overallProgress : 0
      };

      await addDoc(collection(db, 'productPhaseReports'), reportData);

      await logActivity(
        'gate_signoff',
        `submitted ${signOffStage} gate ${signOffStatus} sign-off report for ${prodName}`,
        signOffProductId,
        prodName
      );

      toast.success(`Successfully recorded ${signOffStage} Stage Gate sign-off!`, { icon: '🏅' });
      setSignOffNotes('');
    } catch (err: any) {
      console.error('Error submitting sign-off:', err);
      toast.error('Failed to submit sign-off: ' + err.message);
    } finally {
      setSubmittingSignOff(false);
    }
  };

  // ---------------------------------------------------------------------
  // 5. Generate AI Stage Gate Compliance Audit with Gemini
  // ---------------------------------------------------------------------
  const handleGenerateAiAudit = async () => {
    setGeneratingAi(true);
    try {
      const auditPayload = {
        totalActiveProducts: calculatedProducts.length,
        portfolioProgress: overallPortfolioProgress + '%',
        highPriorityBlockers: totalHighBlockers,
        productsList: calculatedProducts.map(p => ({
          name: p.product.name,
          currentGate: p.currentGate,
          evtProgress: p.evtProgress + '%',
          dvtProgress: p.dvtProgress + '%',
          pvtProgress: p.pvtProgress + '%',
          totalTasks: p.tasks.length,
          completedTasks: p.tasks.filter(t => t.status === 'Completed').length,
          openTasks: p.tasks.filter(t => t.status !== 'Completed').length,
          fwStage: p.fwStage,
          cloudStage: p.cloudStage,
          nextAction: p.nextAction
        })),
        recentSignOffs: phaseSignOffLogs.slice(0, 5),
        recentEngineerBlockers: dbReports
          .filter(r => r.blockers && r.blockers.trim().length > 0)
          .slice(0, 5)
          .map(r => ({ author: r.authorName, date: r.date, blockers: r.blockers }))
      };

      const prompt = `You are an elite Chief Technology Officer (CTO) and Lead Quality Control Auditor for advanced smart home hardware, RS485 Modbus relay controllers, mmWave human presence sensors, and multi-parameter air quality monitors.

Analyze the following REAL LIVE FIRESTORE DATA regarding products, stage gates (EVT, DVT, PVT), tasks, and engineering sign-offs:

${JSON.stringify(auditPayload, null, 2)}

Provide an executive, highly technical Stage Gate Quality Audit in clear Markdown format. Include:
1. **Executive Gate Summary**: High-level status of portfolio readiness across EVT, DVT, and PVT gates.
2. **Product-by-Product Gate Readiness**: Evaluate each product's current stage, RS485/Wi-Fi/Sensor risks, firmware maturity, and critical missing criteria.
3. **CTO Action Roadmap**: Top 3-5 immediate engineering priorities required to unblock failed or pending stage gates.

Write professionally in English with crisp headings, bullet points, and tables.`;

      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt
      });

      const text = response?.text || 'Failed to generate AI Audit Report.';
      setAiReport(text);
      localStorage.setItem('product_gate_ai_audit', text);
      toast.success('Gemini AI Quality Gate Audit completed successfully!', { icon: '🧠' });
    } catch (err: any) {
      console.error('Error generating AI audit:', err);
      toast.error('AI Generation Error: ' + err.message);
    } finally {
      setGeneratingAi(false);
    }
  };

  // ---------------------------------------------------------------------
  // Recharts Burn-Down Trajectory Computation
  // ---------------------------------------------------------------------
  const chartTrajectory = useMemo(() => {
    const total = totalTasksCount || 1;
    const completed = completedTasksCount;

    return [
      { milestone: 'EVT Start', ideal: total, actual: total, phase: 'EVT' },
      { milestone: 'EVT Gate', ideal: Math.round(total * 0.7), actual: Math.max(0, total - Math.round(completed * 0.4)), phase: 'EVT' },
      { milestone: 'DVT Start', ideal: Math.round(total * 0.7), actual: Math.max(0, total - Math.round(completed * 0.4)), phase: 'DVT' },
      { milestone: 'DVT Gate', ideal: Math.round(total * 0.3), actual: Math.max(0, total - Math.round(completed * 0.8)), phase: 'DVT' },
      { milestone: 'PVT Start', ideal: Math.round(total * 0.3), actual: Math.max(0, total - Math.round(completed * 0.8)), phase: 'PVT' },
      { milestone: 'PVT Gate', ideal: Math.round(total * 0.1), actual: Math.max(0, total - completed), phase: 'PVT' },
      { milestone: 'Mass Production', ideal: 0, actual: Math.max(0, total - completed), phase: 'Production' }
    ];
  }, [totalTasksCount, completedTasksCount]);

  if (loading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-8">
        <Loader2 className="w-10 h-10 text-emerald-600 animate-spin mb-4" />
        <p className="text-slate-600 font-semibold text-sm">Loading Live Product Stage Gates & Tasks from Firestore...</p>
      </div>
    );
  }

  return (
    <div className={embedded ? "space-y-8" : "max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8"}>
      {/* --------------------------------------------------------------------- */}
      {/* Header & Metrics Banner */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div>
            <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs tracking-wider uppercase mb-2">
              <ShieldCheck className="w-4 h-4" />
              Quality Assurance & Product Governance
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              Product Stage Gates & Quality Report
            </h1>
            <p className="text-slate-300 text-sm mt-1 max-w-2xl leading-relaxed">
              Real-time hardware verification tracking across EVT, DVT, and PVT gates directly synchronized with active Firestore products and tasks.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={handleGenerateAiAudit}
              disabled={generatingAi}
              className="inline-flex items-center px-4 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold text-xs rounded-xl shadow-lg hover:brightness-110 transition-all disabled:opacity-50"
            >
              {generatingAi ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Brain className="w-4 h-4 mr-2" />}
              {generatingAi ? 'Auditing with Gemini...' : 'Run AI Quality Audit'}
            </button>

            <button
              onClick={() => window.print()}
              className="inline-flex items-center px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white font-semibold text-xs rounded-xl transition-all border border-white/10"
            >
              <Printer className="w-4 h-4 mr-2" />
              Export Sign-Off
            </button>
          </div>
        </div>

        {/* Top Summary Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-8 pt-6 border-t border-slate-700/60">
          <div className="bg-white/5 rounded-2xl p-4 border border-white/10">
            <div className="text-xs font-semibold text-slate-300">Active Products in Catalog</div>
            <div className="text-2xl font-black text-white mt-1">{totalProductsCount}</div>
            <div className="text-[11px] text-emerald-400 mt-1 font-medium">Verified in Firestore</div>
          </div>

          <div className="bg-white/5 rounded-2xl p-4 border border-white/10">
            <div className="text-xs font-semibold text-slate-300">Total Gate Tasks</div>
            <div className="text-2xl font-black text-white mt-1">{totalTasksCount}</div>
            <div className="text-[11px] text-slate-400 mt-1">{completedTasksCount} Completed ({overallPortfolioProgress}%)</div>
          </div>

          <div className="bg-white/5 rounded-2xl p-4 border border-white/10">
            <div className="text-xs font-semibold text-slate-300">Portfolio Gate Completion</div>
            <div className="text-2xl font-black text-emerald-400 mt-1">{overallPortfolioProgress}%</div>
            <div className="w-full bg-slate-700 h-1.5 rounded-full mt-2 overflow-hidden">
              <div className="bg-emerald-400 h-full rounded-full" style={{ width: `${overallPortfolioProgress}%` }} />
            </div>
          </div>

          <div className="bg-white/5 rounded-2xl p-4 border border-white/10">
            <div className="text-xs font-semibold text-slate-300">High Priority Gate Blockers</div>
            <div className="text-2xl font-black text-rose-400 mt-1">{totalHighBlockers}</div>
            <div className="text-[11px] text-rose-300 mt-1">{totalHighBlockers === 0 ? 'Zero active blockers' : 'Requires engineering focus'}</div>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* Navigation Tabs */}
      {/* --------------------------------------------------------------------- */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-2 overflow-x-auto pb-2 sm:pb-0 scrollbar-none">
          <button
            onClick={() => setActiveTab('matrix')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all shrink-0 ${
              activeTab === 'matrix'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Layers className="w-4 h-4" />
            Stage Gates Matrix ({calculatedProducts.length})
          </button>

          <button
            onClick={() => setActiveTab('checklists')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all shrink-0 ${
              activeTab === 'checklists'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <CheckSquare className="w-4 h-4" />
            Quality Gate Checkpoints ({allQualityCheckpoints.length})
          </button>

          <button
            onClick={() => setActiveTab('burndown')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all shrink-0 ${
              activeTab === 'burndown'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            Gate Burn-Down Trajectory
          </button>

          <button
            onClick={() => setActiveTab('signoffs')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all shrink-0 ${
              activeTab === 'signoffs'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            Phase Sign-Offs ({phaseSignOffLogs.length})
          </button>

          <button
            onClick={() => setActiveTab('ai_audit')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all shrink-0 ${
              activeTab === 'ai_audit'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Brain className="w-4 h-4" />
            Gemini AI Quality Audit
          </button>
        </div>

        {/* Global Controls & Filters */}
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search product or task..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-emerald-500 focus:outline-none w-44 sm:w-56"
            />
          </div>

          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as any)}
            className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 focus:ring-2 focus:ring-emerald-500 focus:outline-none"
          >
            <option value="ALL">All Stages</option>
            <option value="EVT">EVT Gate</option>
            <option value="DVT">DVT Gate</option>
            <option value="PVT">PVT Gate</option>
            <option value="Mass Production">Mass Production</option>
          </select>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* TAB 1: Stage Gates Matrix (Redesigned) */}
      {/* --------------------------------------------------------------------- */}
      {activeTab === 'matrix' && (
        <div className="space-y-6">
          {filteredProducts.length === 0 ? (
            <div className="bg-white rounded-3xl p-12 text-center border border-slate-200 shadow-sm">
              <Package className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="text-lg font-bold text-slate-900">No Products Found in Firestore</h3>
              <p className="text-slate-500 text-sm max-w-md mx-auto mt-1">
                There are currently no products matching your filters in the Firestore database. Create or seed new products in the Products page.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredProducts.map((item) => (
                <motion.div
                  key={item.product.id}
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
                >
                  <div>
                    {/* Header: Product Name & Active Gate Badge */}
                    <div className="flex items-start justify-between gap-3 mb-4">
                      <div>
                        <span className="inline-block px-2.5 py-1 bg-slate-100 text-slate-600 text-[10px] font-extrabold uppercase rounded-lg tracking-wider mb-1">
                          Hardware Product
                        </span>
                        <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                          {item.product.name}
                        </h3>
                      </div>

                      {/* Dynamic Stage Gate Badge */}
                      <div className={`px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 shrink-0 border ${
                        item.currentGate === 'EVT'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : item.currentGate === 'DVT'
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          : item.currentGate === 'PVT'
                          ? 'bg-purple-50 text-purple-800 border-purple-200'
                          : item.currentGate === 'Mass Production'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}>
                        <Gauge className="w-3.5 h-3.5" />
                        {item.currentGate === 'Mass Production' ? 'Production Ready' : `${item.currentGate} Gate`}
                      </div>
                    </div>

                    <p className="text-slate-500 text-xs line-clamp-2 mb-4 leading-relaxed">
                      {item.product.description || 'Smart IoT hardware device undergoing EVT/DVT/PVT qualification.'}
                    </p>

                    {/* Progress Breakdown across EVT, DVT, PVT */}
                    <div className="space-y-3 my-4 bg-slate-50/80 rounded-2xl p-4 border border-slate-100">
                      <div>
                        <div className="flex justify-between text-xs font-semibold mb-1">
                          <span className="text-amber-800">EVT Stage (Engineering)</span>
                          <span className="text-slate-700">{item.evtProgress}% ({item.evtDoneCount}/{item.evtTasks.length})</span>
                        </div>
                        <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                          <div className="bg-amber-500 h-full rounded-full transition-all duration-500" style={{ width: `${item.evtProgress}%` }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-semibold mb-1">
                          <span className="text-indigo-800">DVT Stage (Design & Firmware)</span>
                          <span className="text-slate-700">{item.dvtProgress}% ({item.dvtDoneCount}/{item.dvtTasks.length})</span>
                        </div>
                        <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                          <div className="bg-indigo-500 h-full rounded-full transition-all duration-500" style={{ width: `${item.dvtProgress}%` }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs font-semibold mb-1">
                          <span className="text-purple-800">PVT Stage (Production & QA)</span>
                          <span className="text-slate-700">{item.pvtProgress}% ({item.pvtDoneCount}/{item.pvtTasks.length})</span>
                        </div>
                        <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                          <div className="bg-purple-500 h-full rounded-full transition-all duration-500" style={{ width: `${item.pvtProgress}%` }} />
                        </div>
                      </div>
                    </div>

                    {/* Next Action & Blockers */}
                    <div className="space-y-2 text-xs text-slate-600 mb-4">
                      <div className="flex items-center gap-2">
                        <Activity className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="truncate font-medium"><strong>Next Requirement:</strong> {item.nextAction}</span>
                      </div>

                      <div className="flex items-center gap-2">
                        <Radio className="w-4 h-4 text-indigo-600 shrink-0" />
                        <span><strong>Maturity:</strong> FW: {item.fwStage} | Cloud: {item.cloudStage}</span>
                      </div>
                    </div>
                  </div>

                  {/* Footer Action */}
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-400">
                      {item.tasks.length} Firestore Tasks Linked
                    </span>

                    <button
                      onClick={() => setSelectedProductDetail(item)}
                      className="inline-flex items-center text-xs font-bold text-emerald-600 hover:text-emerald-700 transition-colors"
                    >
                      Inspect Gate Checklist
                      <ChevronRight className="w-4 h-4 ml-0.5" />
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* TAB 2: Quality Gate Checkpoints (Linked to Firestore Tasks) */}
      {/* --------------------------------------------------------------------- */}
      {activeTab === 'checklists' && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Quality Gate Checkpoints & Criteria</h2>
              <p className="text-slate-500 text-xs mt-0.5">
                Individual verification criteria derived dynamically from active Firestore hardware development tasks.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700"
              >
                <option value="ALL">All Statuses</option>
                <option value="Completed">Completed (Passed)</option>
                <option value="In Progress">In Progress (WIP)</option>
                <option value="To Do">Pending (To Do)</option>
              </select>
            </div>
          </div>

          {allQualityCheckpoints.length === 0 ? (
            <div className="text-center py-12 text-slate-500 text-sm">
              No quality gate checkpoints found matching your active filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {allQualityCheckpoints.map((cp) => (
                <div key={cp.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/50 px-3 rounded-2xl transition-all">
                  <div className="flex items-start gap-3">
                    <button
                      onClick={() => handleToggleTaskStatus(cp.taskId, cp.status)}
                      className={`mt-0.5 w-5 h-5 rounded-lg border flex items-center justify-center transition-all ${
                        cp.status === 'Completed'
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'border-slate-300 hover:border-emerald-500'
                      }`}
                    >
                      {cp.status === 'Completed' && <CheckSquare className="w-3.5 h-3.5" />}
                    </button>

                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 text-sm">{cp.taskTitle}</span>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                          cp.stage === 'EVT' ? 'bg-amber-100 text-amber-800' : cp.stage === 'DVT' ? 'bg-indigo-100 text-indigo-800' : 'bg-purple-100 text-purple-800'
                        }`}>
                          {cp.stage} Gate
                        </span>
                      </div>
                      <p className="text-slate-500 text-xs mt-0.5">{cp.expectedOutput}</p>
                      <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-3">
                        <span>Product: <strong className="text-slate-700">{cp.productName}</strong></span>
                        <span>Assignee: <strong className="text-slate-700">{cp.assigneeName}</strong></span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className={`px-3 py-1 rounded-xl text-xs font-extrabold ${
                      cp.status === 'Completed'
                        ? 'bg-emerald-100 text-emerald-800'
                        : cp.status === 'In Progress'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}>
                      {cp.status === 'Completed' ? 'Passed' : cp.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* TAB 3: Burn-Down Chart Trajectory */}
      {/* --------------------------------------------------------------------- */}
      {activeTab === 'burndown' && (
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Stage Gate Burn-Down Trajectory</h2>
            <p className="text-slate-500 text-xs mt-1">
              Visualizes ideal scope remaining versus actual Firestore tasks completed across EVT, DVT, PVT, and Mass Production gates.
            </p>
          </div>

          <div className="h-80 w-full pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartTrajectory} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="actualGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.4}/>
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="milestone" stroke="#64748b" fontSize={11} tickLine={false} />
                <YAxis stroke="#64748b" fontSize={11} tickLine={false} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderRadius: '16px', color: '#fff', border: 'none' }}
                />
                <Legend />
                <Line type="monotone" dataKey="ideal" name="Ideal Burn-Down" stroke="#94a3b8" strokeDasharray="5 5" strokeWidth={2} />
                <Area type="monotone" dataKey="actual" name="Actual Remaining Tasks" stroke="#10b981" fillOpacity={1} fill="url(#actualGradient)" strokeWidth={3} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* TAB 4: Phase Gate Sign-Off Reports */}
      {/* --------------------------------------------------------------------- */}
      {activeTab === 'signoffs' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Sign-Off Submission Form */}
          <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              Submit Stage Gate Sign-Off
            </h2>

            <form onSubmit={handleFormSignOff} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Product</label>
                <select
                  value={signOffProductId}
                  onChange={(e) => setSignOffProductId(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                >
                  {calculatedProducts.map(p => (
                    <option key={p.product.id} value={p.product.id}>{p.product.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Gate Stage</label>
                  <select
                    value={signOffStage}
                    onChange={(e) => setSignOffStage(e.target.value as any)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  >
                    <option value="EVT">EVT Gate</option>
                    <option value="DVT">DVT Gate</option>
                    <option value="PVT">PVT Gate</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Gate Decision</label>
                  <select
                    value={signOffStatus}
                    onChange={(e) => setSignOffStatus(e.target.value as any)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  >
                    <option value="Passed">Passed Gate</option>
                    <option value="Conditional Pass">Conditional Pass</option>
                    <option value="Blocked">Blocked / Rejected</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Quality Audit Summary & Notes</label>
                <textarea
                  rows={4}
                  value={signOffNotes}
                  onChange={(e) => setSignOffNotes(e.target.value)}
                  placeholder="State thermal calibration results, firmware build number, RS485 communication integrity, or conditions for pass..."
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submittingSignOff}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-2"
              >
                {submittingSignOff ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Record Official Sign-Off
              </button>
            </form>
          </div>

          {/* Historical Sign-Off Logs Feed */}
          <div className="lg:col-span-2 bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
            <h2 className="text-base font-bold text-slate-900">Audit Sign-Off Records Log</h2>

            {phaseSignOffLogs.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                No formal stage gate sign-off records logged yet.
              </div>
            ) : (
              <div className="space-y-4 max-h-[500px] overflow-y-auto pr-2">
                {phaseSignOffLogs.map(log => (
                  <div key={log.id} className="p-4 bg-slate-50 rounded-2xl border border-slate-100 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 text-sm">{log.productName}</span>
                      <span className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase ${
                        log.status === 'Passed' ? 'bg-emerald-100 text-emerald-800' : log.status === 'Conditional Pass' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800'
                      }`}>
                        {log.stage} Gate - {log.status}
                      </span>
                    </div>
                    <p className="text-slate-600 text-xs leading-relaxed">{log.notes}</p>
                    <div className="text-[11px] text-slate-400 flex items-center justify-between pt-2 border-t border-slate-200/60">
                      <span>Auditor: <strong className="text-slate-700">{log.submittedBy}</strong></span>
                      <span>{log.submittedAt ? new Date(log.submittedAt).toLocaleDateString() : 'Recent'}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* TAB 5: Gemini AI Stage Gate Audit */}
      {/* --------------------------------------------------------------------- */}
      {activeTab === 'ai_audit' && (
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Brain className="w-5 h-5 text-indigo-600" />
                Gemini AI Quality & Compliance Assessment
              </h2>
              <p className="text-slate-500 text-xs mt-0.5">
                Automated CTO/PM audit synthesized directly from live Firestore products, tasks, and engineer reports.
              </p>
            </div>

            <button
              onClick={handleGenerateAiAudit}
              disabled={generatingAi}
              className="inline-flex items-center px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-md transition-all disabled:opacity-50"
            >
              {generatingAi ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
              {generatingAi ? 'Generating Report...' : 'Re-run Gemini Audit'}
            </button>
          </div>

          {aiReport ? (
            <div className="prose prose-slate max-w-none text-xs sm:text-sm leading-relaxed p-6 bg-slate-50/70 rounded-2xl border border-slate-100">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{aiReport}</ReactMarkdown>
            </div>
          ) : (
            <div className="text-center py-12 text-slate-500 text-sm">
              No AI Audit generated yet. Click "Run AI Quality Audit" above to analyze active Firestore products and tasks.
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* Product Detail Drawer / Inspection Modal */}
      {/* --------------------------------------------------------------------- */}
      <AnimatePresence>
        {selectedProductDetail && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-3xl w-full p-6 sm:p-8 space-y-6 shadow-2xl relative max-h-[90vh] overflow-y-auto"
            >
              <button
                onClick={() => setSelectedProductDetail(null)}
                className="absolute top-6 right-6 text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="border-b border-slate-100 pb-4">
                <span className="text-[10px] font-extrabold uppercase px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-md">
                  Active Gate: {selectedProductDetail.currentGate}
                </span>
                <h2 className="text-xl font-bold text-slate-900 mt-2">{selectedProductDetail.product.name}</h2>
                <p className="text-slate-500 text-xs mt-1">{selectedProductDetail.product.description}</p>
              </div>

              {/* Tasks Breakdown list */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-slate-900">Firestore Tasks & Stage Checkpoints ({selectedProductDetail.tasks.length})</h3>

                {selectedProductDetail.tasks.length === 0 ? (
                  <p className="text-xs text-slate-400">No tasks currently attached to this product in Firestore.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-2">
                    {selectedProductDetail.tasks.map(t => (
                      <div key={t.id} className="p-3 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-bold text-slate-900">{t.title}</div>
                          <div className="text-slate-500 text-[11px] mt-0.5">{t.expectedOutput || t.description}</div>
                        </div>

                        <StatusBadge status={t.status} variant="soft" />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-100 flex justify-end">
                <button
                  onClick={() => setSelectedProductDetail(null)}
                  className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all"
                >
                  Close Inspection
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
