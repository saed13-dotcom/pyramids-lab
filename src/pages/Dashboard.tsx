import React, { useEffect, useState, useMemo, Suspense, lazy } from 'react';
import { collection, query, where, onSnapshot, addDoc, doc, updateDoc, deleteDoc, orderBy, limit } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import StatusBadge from '../components/ui/StatusBadge';
import UserAvatar from '../components/ui/UserAvatar';
import PriorityBadge from '../components/ui/PriorityBadge';
import { format, isBefore, startOfDay, subDays, isAfter, addDays, formatDistanceToNow } from 'date-fns';
import { 
  CheckCircle, Clock, FileText, AlertTriangle, Package, Users, ArrowRight, 
  TrendingUp, TrendingDown, Sparkles, Activity, CheckSquare, Calendar, 
  ChevronRight, Plus, Rocket, PieChart as PieChartIcon, BarChart2, 
  StickyNote, Target, X, Trash2, Star, MessageSquare, Folder, 
  ExternalLink, Upload, ShieldCheck 
} from 'lucide-react';
import { computeDvtSummary, type DvtTestResultEntry } from '../constants/dvtTestCatalog';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { 
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip, Legend, AreaChart, 
  Area, XAxis, YAxis, CartesianGrid, BarChart, Bar, ComposedChart, Line 
} from 'recharts';
import ResourceUtilization from '../components/ResourceUtilization';
import ActivityLog from '../components/ActivityLog';
import TeamAvailabilityFocus from '../components/TeamAvailabilityFocus';
import { getFileTypeConfig, formatFileSize } from '../lib/fileIcons';

const ProjectCalendar = lazy(() => import('../components/ProjectCalendar'));
const QuickNotesFAB = lazy(() => import('../components/QuickNotesFAB'));

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { duration: 0.12 }
  }
};

const item = {
  hidden: { opacity: 1 },
  show: { opacity: 1 }
};

const DashboardSkeleton = () => (
  <div className="space-y-8 pb-12 animate-pulse">
    <div className="flex flex-col sm:flex-row justify-between gap-4">
      <div className="h-12 bg-slate-200 rounded-xl w-64"></div>
      <div className="h-10 bg-slate-200 rounded-xl w-40"></div>
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
      {[...Array(4)].map((_, i) => <div key={i} className="h-36 bg-slate-200 rounded-3xl"></div>)}
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
      <div className="lg:col-span-2 h-[400px] bg-slate-200 rounded-[2.5rem]"></div>
      <div className="h-[400px] bg-slate-200 rounded-[2.5rem]"></div>
    </div>
  </div>
);

export default function Dashboard() {
  const { profile, isAdmin } = useAuth();
  const navigate = useNavigate();
  
  // Data states (shared collections via AppDataContext)
  const { tasks, products, phases, users, dailyReports: sharedDailyReports, loading: appLoading } = useAppData();
  const reports = sharedDailyReports;
  const [recentFiles, setRecentFiles] = useState<any[]>([]);
  const loading = appLoading.users || appLoading.tasks || appLoading.products || appLoading.phases;

  // UI States
  const [viewMode, setViewMode] = useState<'team' | 'personal'>('team');
  const [timeRange, setTimeRange] = useState<'7d' | '14d'>('7d');
  const [activeTab, setActiveTab] = useState<'overview' | 'availability' | 'calendar'>('overview');
  
  // Sticky Notes States
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [stickyNotes, setStickyNotes] = useState<any[]>([]);
  const [opsTab, setOpsTab] = useState<'activity' | 'blockers'>('activity');
  const [dvtResults, setDvtResults] = useState<Record<string, DvtTestResultEntry>>({});

  useEffect(() => {
    if (!profile?.uid || activeTab !== 'overview') return;

    const unsubDvt = onSnapshot(
      doc(db, 'gtm_budgets', 'spx_dvt_test_gates_v1'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { results?: Record<string, DvtTestResultEntry> };
          setDvtResults(data?.results || {});
        } else {
          setDvtResults({});
        }
      },
      (e) => console.warn('DVT summary listener paused:', (e as any)?.code || e.message)
    );

    return () => {
      unsubDvt();
    };
  }, [profile?.uid, activeTab]);

  const dvtSummary = useMemo(() => computeDvtSummary(dvtResults), [dvtResults]);

  const { todayReportsCount, activeBlockersCount } = useMemo(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const weekAgoStr = format(subDays(new Date(), 6), 'yyyy-MM-dd');
    const noneTokens = new Set(['none', 'n/a', 'na', '-', 'no', 'no blockers', 'لا يوجد', 'لايوجد']);
    let todayCount = 0;
    let blockersCount = 0;
    for (const r of reports || []) {
      if (r?.date === todayStr) todayCount += 1;
      if (r?.date >= weekAgoStr && typeof r?.blockers === 'string') {
        const norm = r.blockers.trim().toLowerCase();
        if (norm.length > 0 && !noneTokens.has(norm)) blockersCount += 1;
      }
    }
    return { todayReportsCount: todayCount, activeBlockersCount: blockersCount };
  }, [reports]);

  useEffect(() => {
    if (!profile?.uid || activeTab !== 'overview') return;

    // Fetch Last 5 Team Files only while Overview tab is active
    const filesQuery = query(collection(db, 'files'), orderBy('uploadedAt', 'desc'), limit(5));
    const unsubFiles = onSnapshot(filesQuery, (snapshot) => {
      setRecentFiles(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (e) => console.warn('Recent files listener paused:', (e as any)?.code || e.message));

    return () => {
      unsubFiles();
    };
  }, [profile?.uid, activeTab]);

  // Only subscribe to Sticky Notes when the user actually opens the notes drawer
  useEffect(() => {
    if (!profile?.uid || !isNotesOpen) return;

    const notesQuery = query(collection(db, 'stickyNotes'), where('uid', '==', profile.uid), limit(50));
    const unsubNotes = onSnapshot(notesQuery, (snapshot) => {
      setStickyNotes(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (e) => console.warn('Sticky notes listener paused:', (e as any)?.code || e.message));

    return () => {
      unsubNotes();
    };
  }, [profile?.uid, isNotesOpen]);

  // Derived Metrics & Scoping
  const isTeamView = viewMode === 'team';
  
  const relevantTasks = useMemo(() => {
    if (isTeamView) return tasks;
    return tasks.filter(t => t.assignedTo === profile?.uid);
  }, [tasks, isTeamView, profile?.uid]);

  const relevantReports = useMemo(() => {
    if (isTeamView) return reports;
    return reports.filter(r => r.uid === profile?.uid);
  }, [reports, isTeamView, profile?.uid]);

  const today = useMemo(() => startOfDay(new Date()), []);

  const metrics = useMemo(() => {
    let pending = 0; 
    let completed = 0; 
    let overdue = 0; 
    let inProgress = 0;
    let compLastPeriod = 0;
    
    const daysOffset = timeRange === '7d' ? 7 : 14;
    const periodStart = subDays(today, daysOffset);
    const prevPeriodStart = subDays(today, daysOffset * 2);

    relevantTasks.forEach(task => {
      if (task.status === 'Completed') completed++;
      else if (task.status === 'In Progress') inProgress++;
      else if (task.status === 'Pending') pending++;

      if ((task.status === 'Pending' || task.status === 'In Progress') && task.dueDate) {
        const due = new Date(`${String(task.dueDate).slice(0, 10)}T00:00:00`);
        if (!Number.isNaN(due.getTime()) && isBefore(due, today)) {
          overdue++;
        }
      }

      if (task.status === 'Completed' && task.completedAt) {
        const compDate = new Date(task.completedAt);
        if (!Number.isNaN(compDate.getTime()) && compDate >= prevPeriodStart && compDate < periodStart) {
          compLastPeriod++;
        }
      }
    });

    const currentPeriodCompleted = relevantTasks.filter(t => {
      if (t.status !== 'Completed' || !t.completedAt) return false;
      const d = new Date(t.completedAt);
      return !Number.isNaN(d.getTime()) && d >= periodStart;
    }).length;
    let completedDelta = 0;
    if (compLastPeriod > 0) {
      completedDelta = Math.round(((currentPeriodCompleted - compLastPeriod) / compLastPeriod) * 100);
    } else if (currentPeriodCompleted > 0) {
      completedDelta = 100;
    }

    const todayStr = format(today, 'yyyy-MM-dd');
    const activeProds = products.filter(p => p.status === 'Active' || !p.status).length;
    const reportsToday = relevantReports.filter(r => {
      const rDate = r.date ? String(r.date).slice(0, 10) : (r.createdAt ? String(r.createdAt).slice(0, 10) : '');
      return rDate === todayStr;
    }).length;

    return { 
      pending, completed, overdue, inProgress, activeProds, reportsToday, totalUsers: users.length,
      completedDelta
    };
  }, [relevantTasks, products, relevantReports, users, today, timeRange]);

  // Data for Charts
  const pieData = useMemo(() => [
    { name: 'Pending', value: metrics.pending },
    { name: 'In Progress', value: metrics.inProgress },
    { name: 'Completed', value: metrics.completed },
  ].filter(d => d.value > 0), [metrics]);

  const PIE_COLORS = ['#F59E0B', '#3B82F6', '#10B981'];

  // Activity over last X days
  const activityData = useMemo(() => {
    const data = [];
    const daysToShow = timeRange === '7d' ? 7 : 14;
    for (let i = daysToShow - 1; i >= 0; i--) {
      const d = subDays(today, i);
      const dateStr = format(d, 'MMM dd');
      
      const dateKey = format(d, 'yyyy-MM-dd');
      const dayTasks = relevantTasks.filter(t => {
        if (!t.completedAt) return false;
        const parsed = new Date(t.completedAt);
        if (Number.isNaN(parsed.getTime())) return false;
        const compDate = startOfDay(parsed);
        return compDate.getTime() === d.getTime();
      }).length;
      
      const dayReports = relevantReports.filter(r => {
        const rDate = r.date ? String(r.date).slice(0, 10) : (r.createdAt ? String(r.createdAt).slice(0, 10) : '');
        return rDate === dateKey;
      }).length;

      data.push({ name: dateStr, CompletedTasks: dayTasks, Reports: dayReports });
    }
    return data;
  }, [relevantTasks, relevantReports, today, timeRange]);

  // Top Stats config
  const topStats = isTeamView ? [
    { label: 'Active Products', value: metrics.activeProds, icon: Package, color: 'text-violet-600', bg: 'bg-violet-50', border: 'border-violet-100', delta: null },
    { label: 'Team Members', value: metrics.totalUsers, icon: Users, color: 'text-cyan-600', bg: 'bg-cyan-50', border: 'border-cyan-100', delta: null },
    { label: 'Total Completed', value: metrics.completed, icon: CheckCircle, color: 'text-emerald-600', bg: 'bg-emerald-50', border: 'border-emerald-100', delta: metrics.completedDelta },
    { label: 'Reports Today', value: metrics.reportsToday, icon: FileText, color: 'text-blue-600', bg: 'bg-blue-50', border: 'border-blue-100', delta: null },
  ] : [
    { label: 'Pending Tasks', value: metrics.pending + metrics.inProgress, icon: Clock, color: 'text-amber-600', bg: 'bg-amber-50', border: 'border-amber-100', delta: null },
    { label: 'Completed Tasks', value: metrics.completed, icon: CheckCircle, color: 'text-emerald-600', bg: 'bg-emerald-50', border: 'border-emerald-100', delta: metrics.completedDelta },
    { label: 'Overdue Tasks', value: metrics.overdue, icon: AlertTriangle, color: 'text-rose-600', bg: 'bg-rose-50', border: 'border-rose-100', delta: null },
    { label: 'Reports Today', value: metrics.reportsToday, icon: FileText, color: 'text-blue-600', bg: 'bg-blue-50', border: 'border-blue-100', delta: null },
  ];

  const recentTasks = useMemo(() => {
    return [...relevantTasks]
      .filter(t => t.status !== 'Completed')
      .sort((a, b) => {
        if (a.dueDate && b.dueDate) return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
        return 0;
      })
      .slice(0, 4);
  }, [relevantTasks]);

  // KPI Calculations
  const kpiData = useMemo(() => {
    const sourceReports = isTeamView ? reports : relevantReports;
    const currentMonthPrefix = format(today, 'yyyy-MM');
    const map = new Map();
    
    sourceReports.forEach(r => {
      if (r.date && r.date.startsWith(currentMonthPrefix) && r.managerScore) {
        const uObj = users.find(u => u.uid === r.uid || u.id === r.uid);
        const userName = uObj?.name || uObj?.email || (isTeamView ? 'Unknown' : (profile?.name || 'Unknown'));
        if (!map.has(userName)) map.set(userName, { name: userName, totalScore: 0, count: 0 });
        const userObj = map.get(userName);
        userObj.totalScore += r.managerScore;
        userObj.count++;
      }
    });
    
    return Array.from(map.values()).map(u => ({
      name: u.name,
      avgScore: Number((u.totalScore / u.count).toFixed(1)),
      reportsRated: u.count
    })).sort((a, b) => b.avgScore - a.avgScore).slice(0, 8);
  }, [reports, relevantReports, users, isTeamView, profile, today]);

  const resourceData = useMemo(() => {
    if (!isTeamView) return [];
    
    const map = new Map();
    users.forEach(u => {
      if (String(u.role || '').toLowerCase() === 'admin') return;
      const uUid = u.uid || u.id;
      map.set(uUid, { name: u.name || u.email || 'Unknown', scheduledHours: 0, capacityHours: 40 });
    });

    relevantTasks.forEach(t => {
      if (t.status === 'Completed' || !t.assignedTo) return;
      
      const user = users.find(u => u.uid === t.assignedTo || u.id === t.assignedTo);
      if (!map.has(t.assignedTo)) {
        map.set(t.assignedTo, { name: user?.name || user?.email || 'Unassigned', scheduledHours: 0, capacityHours: 40 });
      }

      const eh = Number(t.estimatedEffort) || 2;
      map.get(t.assignedTo).scheduledHours += eh;
    });

    return Array.from(map.values())
      .filter(u => u.scheduledHours > 0 || u.name !== 'Unassigned')
      .sort((a, b) => b.scheduledHours - a.scheduledHours)
      .slice(0, 8);
  }, [relevantTasks, users, isTeamView]);

  const taskTimelineStats = useMemo(() => {
    let overdue = 0, dueThisWeek = 0, dueLater = 0, noDate = 0;
    const nextWeek = addDays(today, 7);
    relevantTasks.forEach(t => {
      if (t.status === 'Completed') return;
      if (!t.dueDate) { noDate++; return; }
      const d = startOfDay(new Date(`${String(t.dueDate).slice(0, 10)}T00:00:00`));
      if (Number.isNaN(d.getTime())) { noDate++; return; }
      if (isBefore(d, today)) overdue++;
      else if (isBefore(d, nextWeek)) dueThisWeek++;
      else dueLater++;
    });
    return { overdue, dueThisWeek, dueLater, noDate };
  }, [relevantTasks, today]);

  const personalReportHistory = useMemo(() => {
    return [...relevantReports]
      .filter(r => r.date)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-7)
      .map(r => {
        let dateStr = '';
        try {
          dateStr = format(new Date(r.date + 'T00:00:00'), 'MMM dd');
        } catch {
          dateStr = r.date;
        }
        return {
          dateStr,
          hours: Number(r.hoursWorked) || 0,
          score: r.managerScore || 0,
        };
      });
  }, [relevantReports]);

  const reportsTrendData = useMemo(() => {
    const data = [];
    for (let i = 6; i >= 0; i--) {
      const d = subDays(today, i);
      const dateStr = format(d, 'MMM dd');
      const dateKey = format(d, 'yyyy-MM-dd');
      
      const daysReports = reports.filter(r => r.date === dateKey);
      
      let avgHours = 0;
      let avgConfidence = 0;
      if (daysReports.length > 0) {
        avgHours = Number((daysReports.reduce((acc, r) => acc + (Number(r.hoursWorked) || 0), 0) / daysReports.length).toFixed(1));
        avgConfidence = Number((daysReports.reduce((acc, r) => acc + (Number(r.confidenceScore) || 3), 0) / daysReports.length).toFixed(1));
      }
      
      data.push({
        name: dateStr,
        'Avg Hours': avgHours,
        'Confidence / 5': avgConfidence,
        'Report Count': daysReports.length
      });
    }
    return data;
  }, [reports, today]);

  const activeBlockersList = useMemo(() => {
    const sourceReports = isTeamView ? reports : relevantReports;
    return sourceReports
      .filter(r => r.blockers && !['none', 'no', 'n/a', 'na', 'nil', '-', 'none.', 'لا يوجد'].includes(r.blockers.toLowerCase().trim()))
      .map(r => {
        const u = users.find(user => user.uid === r.uid || user.id === r.uid);
        return {
          id: r.id,
          reporter: u?.name || u?.email || 'Unknown Teammate',
          email: u?.email || '',
          text: r.blockers,
          date: r.date,
          reviewStatus: r.reviewStatus || 'Pending',
          uid: r.uid
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 4);
  }, [reports, relevantReports, users, isTeamView]);

  const handleMitigateBlocker = async (reportId: string) => {
    try {
      const reportRef = doc(db, 'dailyReports', reportId);
      await updateDoc(reportRef, {
        blockers: 'None',
        blockerMitigatedAt: new Date().toISOString()
      });
    } catch (e) {
      console.error('Failed to mitigate blocker:', e);
    }
  };

  const targetReportInfo = useMemo(() => {
    if (!profile?.uid || relevantReports.length === 0) return null;
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    
    const sortedDesc = [...relevantReports].sort((a, b) => {
       const d1 = new Date(b.createdAt || b.date).getTime();
       const d2 = new Date(a.createdAt || a.date).getTime();
       return d1 - d2;
    });
    
    const pastReport = sortedDesc.find(r => r.date < todayStr);
    
    if (pastReport) {
       return { 
         report: pastReport, 
         title: "Today's Focus", 
         subtitle: `Saved from your last report (${pastReport.date})` 
       };
    }
    
    const todayReport = sortedDesc[0]; 
    if (todayReport && todayReport.date >= todayStr) {
       return { 
         report: todayReport, 
         title: "Tomorrow's Focus", 
         subtitle: `Saved from your report today (${todayReport.date})` 
       };
    }
    
    return null;
  }, [relevantReports, profile]);

  // Handlers for Sticky Notes
  const handleAddNote = async () => {
    const colors = ['yellow', 'pink', 'blue', 'green', 'purple'];
    const randomColor = colors[Math.floor(Math.random() * colors.length)];
    try {
      await addDoc(collection(db, 'stickyNotes'), {
        uid: profile?.uid,
        text: '',
        color: randomColor,
        createdAt: new Date().toISOString()
      });
    } catch (e) {
      console.error('Failed to create sticky note', e);
    }
  };

  const handleUpdateNoteText = async (id: string, text: string) => {
    try {
      await updateDoc(doc(db, 'stickyNotes', id), { text, updatedAt: new Date().toISOString() });
    } catch (e) {
      console.error('Failed to update note text', e);
    }
  };

  const handleUpdateNoteColor = async (id: string, color: string) => {
    try {
      await updateDoc(doc(db, 'stickyNotes', id), { color, updatedAt: new Date().toISOString() });
    } catch (e) {
      console.error('Failed to update note color', e);
    }
  };

  const handleDeleteNote = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'stickyNotes', id));
    } catch (e) {
      console.error('Failed to delete sticky note', e);
    }
  };

  const productsWithProgress = useMemo(() => {
    const phasesByProduct = new Map<string, any[]>();
    phases.forEach((p) => {
      if (!p.productId) return;
      const list = phasesByProduct.get(p.productId) || [];
      list.push(p);
      phasesByProduct.set(p.productId, list);
    });

    const taskStatsByPhase = new Map<string, { total: number; completed: number }>();
    tasks.forEach((t) => {
      if (!t.phaseId) return;
      const cur = taskStatsByPhase.get(t.phaseId) || { total: 0, completed: 0 };
      cur.total += 1;
      if (t.status === 'Completed') cur.completed += 1;
      taskStatsByPhase.set(t.phaseId, cur);
    });

    return products.map((product) => {
      const productPhases = phasesByProduct.get(product.id) || [];
      let totalTasks = 0;
      let completedTasks = 0;
      productPhases.forEach((p) => {
        const s = taskStatsByPhase.get(p.id);
        if (s) {
          totalTasks += s.total;
          completedTasks += s.completed;
        }
      });
      const progress = totalTasks > 0 ? (completedTasks / totalTasks) * 100 : 0;
      return { product, productPhases, totalTasks, completedTasks, progress };
    });
  }, [products, phases, tasks]);

  if (loading) { return <DashboardSkeleton />; }

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-8 pb-12 relative overflow-hidden">
      
      {/* Header & Quick Actions */}
      <header className="flex flex-col xl:flex-row xl:items-end justify-between gap-6 border-b border-slate-200/60 pb-6">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-3 mb-1.5">
             <motion.h1 variants={item} className="text-3.5xl sm:text-4xl font-extrabold text-slate-900 tracking-tight leading-none font-display truncate flex items-center">
               Dashboard
             </motion.h1>
             <div className="flex bg-slate-100 p-0.5 rounded-xl shadow-inner border border-slate-200/50 items-center ml-2">
                <button onClick={() => setViewMode('team')} className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${viewMode === 'team' ? 'bg-white shadow text-slate-950 border border-slate-200/60' : 'text-slate-400 hover:text-slate-600'}`}>Team View</button>
                <button onClick={() => setViewMode('personal')} className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${viewMode === 'personal' ? 'bg-white shadow text-slate-950 border border-slate-200/60' : 'text-slate-400 hover:text-slate-600'}`}>My View</button>
             </div>
             
             {/* Sticky Notes Toggle Button */}
             <button 
               onClick={() => setIsNotesOpen(true)} 
               className="ml-auto xl:ml-3 flex items-center gap-2 bg-amber-50/80 hover:bg-amber-100/90 border border-amber-200/60 text-amber-800 px-3 py-1.5 rounded-xl text-xs font-extrabold tracking-tight transition-all shadow-sm active:scale-95 group cursor-pointer"
             >
               <StickyNote className="w-3.5 h-3.5 text-amber-600 group-hover:scale-110 transition-transform" />
               <span className="hidden sm:inline">Sticky Notes</span>
             </button>
          </div>
          <motion.p variants={item} className="text-slate-500 font-medium text-xs sm:text-sm">
            Welcome back, <span className="text-slate-900 font-bold">{profile?.name}</span>. Real-time engineering and operations overview.
          </motion.p>
        </div>

        <motion.div variants={item} className="flex flex-wrap items-center gap-2.5">
          <button onClick={() => navigate('/tasks')} className="btn-outline h-11 px-4.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-sm">
             <Plus className="w-4 h-4 text-slate-500" /> New Task
          </button>
          <button onClick={() => navigate('/reports')} className="btn-primary h-11 px-4.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-sm shadow-primary/10">
             <Rocket className="w-4 h-4 text-white" /> Submit Report
          </button>
        </motion.div>
      </header>

      {/* Tab Switcher */}
      <div className="flex border-b border-slate-200/60 pb-px gap-6 -mt-2">
        <button 
          onClick={() => setActiveTab('overview')}
          className={`pb-3 text-sm font-bold relative transition-all cursor-pointer ${
            activeTab === 'overview' ? 'text-[#2098D0] font-black' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          Overview Dashboard
          {activeTab === 'overview' && (
            <motion.div layoutId="activeDashboardTab" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#2098D0] rounded-full" />
          )}
        </button>
        <button 
          onClick={() => setActiveTab('availability')}
          className={`pb-3 text-sm font-bold relative transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'availability' ? 'text-[#2098D0] font-black' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          <Users className="w-4 h-4 text-[#2098D0]" />
          <span>Team Availability</span>
          {activeTab === 'availability' && (
            <motion.div layoutId="activeDashboardTab" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#2098D0] rounded-full" />
          )}
        </button>
        <button 
          onClick={() => setActiveTab('calendar')}
          className={`pb-3 text-sm font-bold relative transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'calendar' ? 'text-[#2098D0] font-black' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          <Calendar className="w-4 h-4 text-[#2098D0]" />
          <span>Project Calendar</span>
          {activeTab === 'calendar' && (
            <motion.div layoutId="activeDashboardTab" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#2098D0] rounded-full" />
          )}
        </button>
      </div>

      {/* Main Content */}
      {activeTab === 'overview' ? (
        <>
          {/* SPX Engineering Readiness Banner */}
          <motion.section
            variants={item}
            className="bg-[#0B1220] text-white rounded-2xl p-5 border border-slate-800 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4"
          >
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#2098D0]/15 border border-[#2098D0]/40 text-[#5CC2F2] text-[10px] font-bold uppercase tracking-wider">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  SPX Pilot Readiness
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                    dvtSummary.p0Open === 0
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                  }`}
                >
                  {dvtSummary.p0Open === 0 ? 'PILOT GO' : `HOLD — ${dvtSummary.p0Open} P0 Open`}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex-1 max-w-xs h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#2098D0] rounded-full transition-all duration-300"
                    style={{ width: `${dvtSummary.passRate}%` }}
                  />
                </div>
                <span className="text-xs font-bold text-slate-200 whitespace-nowrap">
                  {dvtSummary.passed}/{dvtSummary.total} DVT Gates Passed ({dvtSummary.passRate}%)
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <div className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300">
                Today&apos;s Reports: <span className="text-white font-extrabold">{todayReportsCount}</span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-300">
                Recent Blockers:{' '}
                <span className={activeBlockersCount > 0 ? 'text-rose-400 font-extrabold' : 'text-emerald-400 font-extrabold'}>
                  {activeBlockersCount}
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigate('/products?tab=qc')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#2098D0] hover:bg-[#1b84b6] text-white transition-colors cursor-pointer"
              >
                <span>Open DVT &amp; Pilot QC</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.section>
          {/* Top Value Cards (With Deltas) */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {topStats.map((stat, idx) => (
              <motion.div 
                key={idx} 
                variants={item} 
                className="p-5 rounded-2xl flex flex-col justify-between bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all"
              >
                <div className="flex justify-between items-start w-full">
                  <div className={`p-2.5 ${stat.bg} ${stat.color} rounded-xl border ${stat.border}`}>
                    <stat.icon className="w-4.5 h-4.5" />
                  </div>
                  {stat.delta !== null && (
                     <div className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${stat.delta >= 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60' : 'bg-rose-50 text-rose-700 border border-rose-200/60'}`}>
                        {stat.delta >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                        <span>{Math.abs(stat.delta)}%</span>
                     </div>
                  )}
                </div>
                
                <div className="mt-4">
                  <p className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight leading-none">{stat.value}</p>
                  <p className="text-xs font-medium text-slate-500 mt-1.5">{stat.label}</p>
                </div>
              </motion.div>
            ))}
          </section>

          {/* Real-time Team Availability and Task Focus Summary */}
          {viewMode === 'team' && (
            <motion.div variants={item} className="mt-6">
              <TeamAvailabilityFocus users={users} tasks={tasks} />
            </motion.div>
          )}

          {/* Main Grid Data */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
            
            {/* Left Column (Charts & Progress) */}
            <div className="xl:col-span-2 space-y-6">
              
              {/* Activity Chart with Dynamic Filter */}
              <motion.section variants={item} className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                   <div>
                      <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                         <Activity className="w-4.5 h-4.5 text-blue-600" /> 
                         <span>Activity Trends</span>
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">Completed tasks and submitted reports over time.</p>
                   </div>
                   <div className="bg-slate-100 p-0.5 rounded-lg flex items-center border border-slate-200/60">
                     <button onClick={() => setTimeRange('7d')} className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${timeRange === '7d' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}>7 Days</button>
                     <button onClick={() => setTimeRange('14d')} className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${timeRange === '14d' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}>14 Days</button>
                   </div>
                </div>
                <div className="h-64 sm:h-72 w-full mt-4">
                   <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={activityData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                      <defs>
                        <linearGradient id="colorTasks" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10B981" stopOpacity={0.3}/>
                          <stop offset="95%" stopColor="#10B981" stopOpacity={0}/>
                        </linearGradient>
                        <linearGradient id="colorReports" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.3}/>
                          <stop offset="95%" stopColor="#3B82F6" stopOpacity={0}/>
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} dy={10} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} dx={-10} allowDecimals={false} />
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <Tooltip contentStyle={{ borderRadius: '0.75rem', border: '1px solid #e2e8f0', boxShadow: '0 8px 16px -4px rgb(0 0 0 / 0.08)' }} />
                      <Legend iconType="circle" wrapperStyle={{ paddingTop: '10px', fontSize: '11px', fontWeight: 'bold', color: '#64748b' }} />
                      <Area isAnimationActive={false} type="monotone" name="Completed Tasks" dataKey="CompletedTasks" stroke="#10B981" strokeWidth={2.5} fillOpacity={1} fill="url(#colorTasks)" />
                      <Area isAnimationActive={false} type="monotone" name="Submitted Reports" dataKey="Reports" stroke="#3B82F6" strokeWidth={2.5} fillOpacity={1} fill="url(#colorReports)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </motion.section>

              {/* Product Progress */}
              <motion.section variants={item} className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs">
                <div className="flex items-center justify-between mb-6">
                    <div>
                      <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                         <Package className="w-4.5 h-4.5 text-blue-600" />
                         <span>Active Products Progress</span>
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">Real-time tracking of active hardware products.</p>
                    </div>
                    <button
                      onClick={() => navigate('/products')}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <span>View All</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                </div>
                
                <div className="space-y-4 relative z-10">
                  {products.length === 0 ? (
                     <div className="text-center bg-slate-50 rounded-2xl p-8 border border-slate-100 border-dashed">
                        <p className="text-sm text-slate-500 font-medium">No active products found.</p>
                     </div>
                  ) : productsWithProgress.map(({ product, productPhases, totalTasks, completedTasks, progress }) => {
                    return (
                      <div key={product.id} className="p-4.5 bg-white rounded-2xl border border-slate-200/80 hover:border-indigo-300 hover:shadow-md transition-all duration-200 group overflow-hidden cursor-pointer" onClick={() => navigate('/products')}>
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-3.5">
                          <div className="flex items-center">
                            <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200/60 flex items-center justify-center mr-3.5 group-hover:bg-indigo-50 transition-colors duration-200 shrink-0">
                               <Package className="w-5 h-5 text-slate-600 group-hover:text-indigo-600 transition-colors" />
                            </div>
                            <div>
                               <span className="font-bold text-slate-900 block text-sm leading-snug group-hover:text-indigo-600 transition-colors">{product.name}</span>
                               <span className="text-xs font-semibold text-slate-400 mt-0.5 block">
                                  {completedTasks} / {totalTasks} Tasks Completed
                                </span>
                            </div>
                          </div>
                          
                          <div className="flex flex-wrap items-center gap-1.5 md:ml-auto">
                            {productPhases.map(ph => (
                              <StatusBadge
                                key={ph.id}
                                status={ph.status}
                                label={ph.name}
                                variant="soft"
                                className="text-[9px] leading-none"
                              />
                            ))}
                          </div>

                          <div className="flex flex-col items-end shrink-0 ml-auto md:ml-0 md:pl-2">
                             <span className="text-lg font-black text-slate-900 font-display">
                               {Math.round(progress)}%
                             </span>
                          </div>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div
                            style={{ width: `${progress}%` }}
                            className="bg-indigo-600 h-full rounded-full transition-[width] duration-300"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.section>

              {/* Unified Operations Switcher (Activity Feed & Team Blockers) */}
              <motion.section variants={item} className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col text-left">
                <div>
                  <div className="flex items-center justify-between gap-3 mb-4 border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-1.5">
                      <Activity className="w-4.5 h-4.5 text-indigo-500" />
                      <span className="text-xs font-black uppercase tracking-wider text-slate-800">Operations Feed</span>
                    </div>
                    
                    <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200/40">
                      <button 
                        onClick={() => setOpsTab('activity')} 
                        className={`px-2.5 py-1 rounded-md text-[10px] font-black transition-all cursor-pointer ${opsTab === 'activity' ? 'bg-white text-indigo-700 shadow-sm border border-slate-200/30' : 'text-slate-400 hover:text-slate-600'}`}
                      >
                        Activity
                      </button>
                      <button 
                        onClick={() => setOpsTab('blockers')} 
                        className={`px-2.5 py-1 rounded-md text-[10px] font-black transition-all cursor-pointer flex items-center gap-1 ${opsTab === 'blockers' ? 'bg-white text-indigo-700 shadow-sm border border-slate-200/30' : 'text-slate-400 hover:text-slate-600'}`}
                      >
                        Blockers
                        {activeBlockersList.length > 0 && (
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                        )}
                      </button>
                    </div>
                  </div>

                  {opsTab === 'activity' ? (
                    <div className="space-y-3">
                      <ActivityLog maxItems={4} />
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {activeBlockersList.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-8 text-center text-slate-400">
                          <CheckCircle className="w-8 h-8 text-emerald-500 mb-2" />
                          <p className="text-xs font-bold text-slate-500">All paths clear!</p>
                          <p className="text-[10px] text-slate-400 mt-1">No active team blockers logged.</p>
                        </div>
                      ) : (
                        <div className="space-y-3 max-h-[18rem] overflow-y-auto pr-1">
                          {activeBlockersList.map(blocker => (
                            <div key={blocker.id} className="p-3 bg-slate-50 border border-slate-200/60 rounded-xl space-y-2.5 transition-all hover:border-slate-300">
                              <div className="flex justify-between items-start gap-2">
                                <div className="flex items-center gap-1.5">
                                  <div className="w-6 h-6 rounded-full bg-indigo-50 border border-indigo-150 flex items-center justify-center text-[9px] uppercase font-black text-indigo-700">
                                    {blocker.reporter.substring(0, 2)}
                                  </div>
                                  <div>
                                    <p className="text-[11px] font-bold text-slate-800 leading-none">{blocker.reporter}</p>
                                    <p className="text-[9px] text-slate-400 font-bold mt-0.5">{format(new Date(blocker.date + 'T00:00:00'), 'MMM dd')}</p>
                                  </div>
                                </div>
                                <span className="text-[8px] uppercase font-black px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-100">
                                  Blocker
                                </span>
                              </div>
                              <p className="text-xs text-slate-600 font-semibold leading-relaxed italic bg-white p-2.5 rounded-lg border border-slate-100 shadow-2xs">
                                "{blocker.text}"
                              </p>
                              
                              {(isAdmin || blocker.uid === profile?.uid) && (
                                <button
                                  onClick={() => handleMitigateBlocker(blocker.id)}
                                  className="w-full py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/60 rounded-lg text-[9px] font-bold tracking-tight transition-all active:scale-95 flex items-center justify-center gap-1 cursor-pointer"
                                >
                                  <CheckCircle className="w-3 h-3" /> Mark Resolved
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </motion.section>
            </div>

            {/* Right Column (Control Room) */}
            <div className="space-y-6">
              
              {/* Teammate Presence & Chat Hub */}
              <motion.section variants={item} className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs text-left">
                <div className="flex items-center justify-between gap-4 mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100/60 shadow-2xs">
                      <Users className="w-4 h-4 text-indigo-600" />
                    </div>
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900 leading-none">Teammate Presence</h3>
                      <p className="text-[10px] text-slate-400 font-bold mt-1 uppercase tracking-wider">Operational Roster</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2.5 py-1 rounded-lg shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                    <span>{users.filter(u => u.lastSeen && new Date().getTime() - new Date(u.lastSeen).getTime() < 300000).length} Online</span>
                  </div>
                </div>

                <div className="space-y-2 max-h-[17.5rem] overflow-y-auto pr-1">
                  {users.map(user => {
                    const isOnline = user.lastSeen && new Date().getTime() - new Date(user.lastSeen).getTime() < 300000;
                    const selfUser = user.uid === profile?.uid;
                    
                    let relativeTime = 'Offline';
                    if (user.lastSeen) {
                      const d = new Date(user.lastSeen);
                      if (!isNaN(d.getTime())) {
                        relativeTime = formatDistanceToNow(d, { addSuffix: true });
                      }
                    }
                    
                    return (
                      <div 
                        key={user.uid || user.id} 
                        className="flex items-center justify-between bg-slate-50/70 hover:bg-slate-100/70 border border-slate-200/40 hover:border-slate-300 rounded-xl p-2.5 transition-all group"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="relative shrink-0">
                            <UserAvatar user={user} sizeClass="w-8 h-8" textClass="text-xs" />
                            <span className={`absolute -bottom-0.5 -right-0.5 block h-2.5 w-2.5 rounded-full ring-2 ring-white ${isOnline ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1">
                              <p className="text-xs font-bold text-slate-800 truncate leading-none">{user.name}</p>
                              {selfUser && (
                                <span className="text-[7px] font-black text-indigo-700 bg-indigo-50 px-1 py-0.2 rounded border border-indigo-100 uppercase shrink-0">You</span>
                              )}
                            </div>
                            <p className="text-[9px] text-slate-400 font-semibold mt-1">
                              {isOnline ? (
                                <span className="text-emerald-600 font-bold">Active now</span>
                              ) : (
                                <span className="text-slate-400 font-medium">{relativeTime}</span>
                              )}
                            </p>
                          </div>
                        </div>
                        {!selfUser && (
                          <button
                            onClick={() => {
                              localStorage.setItem('chat_preselect_uid', user.uid || user.id);
                              navigate('/chat');
                            }}
                            className="p-1.5 text-indigo-600 hover:text-indigo-800 bg-white hover:bg-indigo-50 border border-slate-200/80 hover:border-indigo-200 rounded-lg transition-all cursor-pointer active:scale-95 shadow-2xs opacity-80 group-hover:opacity-100"
                            title={`Chat with ${user.name}`}
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </motion.section>

              {/* Priority Tasks Card */}
              <motion.section variants={item} className="bg-slate-900 p-5 rounded-2xl border border-slate-800 shadow-lg text-white relative overflow-hidden text-left">
                <div className="absolute -top-10 -right-10 w-40 h-40 bg-indigo-500/20 blur-3xl rounded-full pointer-events-none"></div>
                <div className="absolute top-4 right-4 p-4 opacity-10 pointer-events-none">
                   <Sparkles className="w-24 h-24 text-indigo-400" />
                </div>
                
                <div className="relative z-10">
                   <div className="flex justify-between items-center mb-4">
                     <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                        <CheckSquare className="w-4.5 h-4.5 text-amber-400 animate-pulse" /> Action Priority Items
                     </h3>
                     <button onClick={() => navigate('/tasks')} className="p-1.5 bg-white/10 hover:bg-white/20 rounded-lg transition-colors text-white backdrop-blur-sm cursor-pointer">
                        <ArrowRight className="w-3.5 h-3.5" />
                     </button>
                   </div>
                   
                   <div className="space-y-2.5">
                     {recentTasks.length === 0 ? (
                        <div className="bg-white/5 border border-white/10 p-4 rounded-xl backdrop-blur-sm">
                           <p className="text-xs text-slate-400 font-medium text-center">No pending tasks ahead. You're all caught up! 🎉</p>
                        </div>
                     ) : recentTasks.map(task => {
                        const isOverdue = task.dueDate && isBefore(new Date(task.dueDate), today);
                        return (
                           <div key={task.id} className="bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/15 p-3 rounded-xl transition-all cursor-pointer group backdrop-blur-sm" onClick={() => navigate('/tasks')}>
                              <div className="flex items-start justify-between gap-3">
                                 <div className="flex-1 min-w-0">
                                    <p className="text-xs font-bold text-white mb-2 group-hover:text-amber-300 transition-colors truncate">{task.title}</p>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[8px] uppercase tracking-wider font-black">
                                       <span className={`px-1.5 py-0.5 rounded ${task.status === 'In Progress' ? 'bg-blue-500/25 text-blue-300' : 'bg-amber-500/25 text-amber-300'}`}>
                                          {task.status}
                                       </span>
                                       <PriorityBadge priority={task.priority} darkSurface className="text-[8px]" />
                                       {task.dueDate && (
                                          <span className={`flex items-center gap-1 leading-none ${isOverdue ? 'text-rose-400 font-extrabold' : 'text-slate-400'}`}>
                                             <Calendar className="w-3 h-3" />
                                             {isOverdue ? 'Overdue' : format(new Date(task.dueDate), 'MMM dd')}
                                          </span>
                                       )}
                                    </div>
                                 </div>
                                 <div className="w-6 h-6 rounded-lg bg-white/5 flex items-center justify-center group-hover:bg-amber-400/20 transition-colors shrink-0">
                                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-amber-300 transition-colors" />
                                 </div>
                              </div>
                           </div>
                        );
                     })}
                   </div>
                </div>
              </motion.section>

              {/* Today's Focus (From Tomorrow's Goals) */}
              {!isTeamView && targetReportInfo?.report?.tomorrowGoals && targetReportInfo.report.tomorrowGoals.length > 0 && (
                <motion.section variants={item} className="bg-indigo-600 p-5 rounded-2xl shadow-md text-white relative overflow-hidden text-left">
                   <div className="absolute -top-12 -right-12 w-48 h-48 bg-white/10 rounded-full blur-3xl pointer-events-none"></div>
                   <div className="relative z-10">
                      <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
                         <Target className="w-4 h-4 text-indigo-200 animate-pulse" /> {targetReportInfo.title}
                      </h3>
                      <div className="bg-white/10 border border-white/20 p-3.5 rounded-xl backdrop-blur-sm">
                         <p className="text-xs text-indigo-50 font-medium whitespace-pre-wrap leading-relaxed">
                            {targetReportInfo.report.tomorrowGoals}
                         </p>
                      </div>
                      <p className="text-[10px] text-indigo-300 font-bold mt-2.5 text-right">
                         {targetReportInfo.subtitle}
                      </p>
                   </div>
                </motion.section>
              )}

              {/* Recent Files Section */}
              <motion.section variants={item} className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs text-left">
                <div className="flex items-center justify-between gap-4 mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl border border-emerald-100/60 shadow-2xs">
                      <Folder className="w-4 h-4 text-emerald-600" />
                    </div>
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900 leading-none">Recent Team Files</h3>
                      <p className="text-[10px] text-slate-400 font-bold mt-1 uppercase tracking-wider">Latest Uploads</p>
                    </div>
                  </div>
                  <button 
                    onClick={() => navigate('/files')}
                    className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span>View All</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-2">
                  {recentFiles.length === 0 ? (
                    <div className="bg-slate-50 border border-slate-200/50 p-4 rounded-xl text-center">
                      <p className="text-xs text-slate-400 font-medium">No team files uploaded yet.</p>
                      <button 
                        onClick={() => navigate('/files')} 
                        className="mt-2 text-xs font-bold text-indigo-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Upload className="w-3 h-3" /> Upload First File
                      </button>
                    </div>
                  ) : (
                    recentFiles.map(file => {
                      const typeConfig = getFileTypeConfig(file.name, file.type);
                      const IconComp = typeConfig.Icon;
                      const uploader = users.find(u => u.uid === file.uploadedBy || u.id === file.uploadedBy);
                      const uploaderName = uploader?.name || uploader?.email || 'Team Member';

                      return (
                        <div 
                          key={file.id} 
                          className="flex items-center justify-between bg-slate-50/70 hover:bg-slate-100/80 border border-slate-200/50 rounded-xl p-2.5 transition-all group"
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className={`w-8 h-8 shrink-0 ${typeConfig.bgClass} rounded-lg flex items-center justify-center border ${typeConfig.borderClass} shadow-2xs`}>
                              <IconComp className={`w-3.5 h-3.5 ${typeConfig.colorClass}`} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <p className="text-xs font-bold text-slate-900 truncate leading-snug">{file.name}</p>
                                <span className={`px-1.5 py-0.2 text-[8px] font-extrabold rounded border ${typeConfig.badgeClass} shrink-0`}>
                                  {typeConfig.label}
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-400 font-medium mt-0.5 flex items-center gap-1.5 truncate">
                                <span className="truncate">{uploaderName}</span>
                                <span>•</span>
                                <span className="shrink-0">{file.uploadedAt ? formatDistanceToNow(new Date(file.uploadedAt), { addSuffix: true }) : ''}</span>
                                {file.size ? (
                                  <>
                                    <span>•</span>
                                    <span className="shrink-0">{formatFileSize(file.size)}</span>
                                  </>
                                ) : null}
                              </p>
                            </div>
                          </div>

                          <a
                            href={file.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ml-2 p-1.5 text-slate-500 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200/80 rounded-lg transition-all shrink-0 active:scale-95 shadow-2xs"
                            title="Open / Download"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      );
                    })
                  )}
                </div>
              </motion.section>

            </div>
          </div>

          {/* --- Comprehensive Task Analysis Section --- */}
          <motion.div variants={item} className="mt-8 space-y-6">
            <div className="flex items-center gap-3 mb-2 px-1">
               <BarChart2 className="w-5 h-5 text-indigo-600" />
               <h2 className="text-lg font-bold text-slate-900">Comprehensive Task Analysis</h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
              
              {/* Timeline & Urgency */}
              <div className="panel-card flex flex-col hover:border-slate-300">
                 <div>
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-5 flex items-center gap-2">
                       <AlertTriangle className="w-4 h-4 text-amber-500" /> Priority Radar
                    </h3>
                    <div className="space-y-3">
                       <div className="flex items-center justify-between p-3.5 bg-rose-50/40 border border-rose-100 rounded-xl border-l-4 border-l-red-500 shadow-2xs">
                          <span className="font-semibold text-xs text-rose-700">Overdue</span>
                          <span className="text-lg font-black text-rose-700 font-display">{taskTimelineStats.overdue}</span>
                       </div>
                       <div className="flex items-center justify-between p-3.5 bg-amber-50/45 border border-amber-100 rounded-xl border-l-4 border-l-amber-500 shadow-2xs">
                          <span className="font-semibold text-xs text-amber-700">Due This Week</span>
                          <span className="text-lg font-black text-amber-700 font-display">{taskTimelineStats.dueThisWeek}</span>
                       </div>
                       <div className="flex items-center justify-between p-3.5 bg-blue-50/45 border border-blue-100 rounded-xl border-l-4 border-l-blue-500 shadow-2xs">
                          <span className="font-semibold text-xs text-blue-700">Upcoming (Later)</span>
                          <span className="text-lg font-black text-blue-700 font-display">{taskTimelineStats.dueLater}</span>
                       </div>
                       <div className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200/60 rounded-xl border-l-4 border-l-slate-400 shadow-2xs">
                          <span className="font-semibold text-xs text-slate-600">No Due Date</span>
                          <span className="text-lg font-black text-slate-600 font-display">{taskTimelineStats.noDate}</span>
                       </div>
                    </div>
                 </div>
              </div>

              {/* Status Breakdown (Donut Chart) */}
              <div className="panel-card flex flex-col hover:border-slate-300">
                <div>
                   <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-5 flex items-center gap-2">
                      <PieChartIcon className="w-4 h-4 text-emerald-500" /> Global Task Status
                   </h3>
                   {pieData.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10">
                         <CheckSquare className="w-10 h-10 text-slate-200 mb-2" />
                         <p className="text-xs font-bold text-slate-400">No active tasks.</p>
                      </div>
                   ) : (
                      <div className="h-56 mt-2 relative">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie
                              isAnimationActive={false}
                              data={pieData} cx="50%" cy="50%" innerRadius={66} outerRadius={84}
                              paddingAngle={6} dataKey="value" stroke="none" labelLine={false}
                            >
                              {pieData.map((entry, index) => (
                                <Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                              ))}
                            </Pie>
                            <Tooltip contentStyle={{ borderRadius: '0.75rem', border: '1px solid #e2e8f0', fontWeight: 'bold' }} itemStyle={{ color: '#0f172a' }} />
                            <Legend iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: 'bold', color: '#64748b' }} />
                          </PieChart>
                        </ResponsiveContainer>
                        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none mt-[-15px]">
                           <span className="text-3xl font-black text-slate-900 font-display">{pieData.reduce((a, b) => a + b.value, 0)}</span>
                           <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Tasks</span>
                        </div>
                      </div>
                   )}
                </div>
              </div>

              {/* Workload by Employee */}
              <div className="panel-card flex flex-col hover:border-slate-300">
                <div>
                   <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-5 flex items-center gap-2">
                      <Users className="w-4 h-4 text-indigo-500" /> {isTeamView ? 'Top Active Workloads' : 'My Weekly Workload'}
                   </h3>
                   
                   {!isTeamView ? (
                      <div className="h-56 mt-2 ml-[-15px] pt-4 flex-1 items-end w-full">
                         {personalReportHistory.length === 0 ? (
                            <div className="flex flex-col items-center justify-center h-full text-center py-10">
                               <FileText className="w-10 h-10 text-slate-200 mb-2" />
                               <p className="text-xs font-bold text-slate-400">No report history to visualize.</p>
                            </div>
                         ) : (
                            <ResponsiveContainer width="100%" height="100%">
                               <BarChart data={personalReportHistory} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
                                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                                  <XAxis dataKey="dateStr" tickLine={false} axisLine={false} tick={{ fontSize: 9, fill: '#64748b', fontWeight: 600 }} />
                                  <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: '#64748b', fontWeight: 600 }} allowDecimals={false} />
                                  <Tooltip wrapperClassName="rounded-xl shadow-lg border-0 bg-slate-900/95 text-white" labelStyle={{ color: '#94a3b8', fontWeight: 'bold' }} itemStyle={{ color: '#fbbf24' }} />
                                  <Bar isAnimationActive={false} dataKey="hours" name="Logged Hours" fill="#6366f1" radius={[6, 6, 0, 0]} />
                                </BarChart>
                            </ResponsiveContainer>
                         )}
                      </div>
                   ) : (
                      <div className="h-56 mt-2 ml-[-15px] pt-4 flex-1 items-end w-full">
                         <ResourceUtilization data={resourceData} />
                      </div>
                   )}
                </div>
              </div>

            </div>
          </motion.div>

          {/* --- Daily Reporting Intelligence --- */}
          <motion.div variants={item} className="mt-8">
             <div className="bg-white p-6 sm:p-7 rounded-2xl border border-slate-200/80 shadow-2xs text-left">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                   <div className="flex items-center gap-3">
                      <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-100">
                         <FileText className="w-5 h-5 text-indigo-600" />
                      </div>
                      <div>
                         <h3 className="text-base font-bold text-slate-900 leading-none">Daily Reporting Intelligence</h3>
                         <p className="text-xs text-slate-500 font-medium mt-1">Cross-reference average logged hours versus employee confidence factor.</p>
                      </div>
                   </div>
                </div>
                <div className="h-64 sm:h-72 w-full mt-4">
                   <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={reportsTrendData} margin={{ top: 20, right: -5, left: -25, bottom: 5 }}>
                         <defs>
                            <linearGradient id="hoursGrad" x1="0" y1="0" x2="0" y2="1">
                               <stop offset="5%" stopColor="#6366f1" stopOpacity={0.2}/>
                               <stop offset="95%" stopColor="#6366f1" stopOpacity={0}/>
                            </linearGradient>
                         </defs>
                         <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                         <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: '#64748b', fontWeight: 600 }} />
                         <YAxis yAxisId="left" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} label={{ value: 'Hours', angle: -90, position: 'insideLeft', style: { textAnchor: 'middle', fontSize: '10px', fill: '#94a3b8', fontWeight: 'bold' } }} allowDecimals={false} />
                         <YAxis yAxisId="right" orientation="right" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }} label={{ value: 'Confidence', angle: 90, position: 'insideRight', style: { textAnchor: 'middle', fontSize: '10px', fill: '#94a3b8', fontWeight: 'bold' } }} allowDecimals={false} domain={[0, 5]} />
                         <Tooltip wrapperClassName="rounded-xl shadow-lg border-0 bg-white/95" contentStyle={{ borderRadius: '1rem', border: 'none' }} />
                         <Legend iconType="circle" wrapperStyle={{ fontSize: '11px', fontWeight: 'bold', color: '#64748b', paddingTop: '10px' }} />
                         <Bar isAnimationActive={false} yAxisId="left" dataKey="Avg Hours" fill="#6366f1" radius={[4, 4, 0, 0]} />
                         <Line isAnimationActive={false} yAxisId="right" type="monotone" dataKey="Confidence / 5" stroke="#f59e0b" strokeWidth={3} dot={{ r: 4 }} />
                      </ComposedChart>
                   </ResponsiveContainer>
                </div>
             </div>
          </motion.div>

          {/* Quality KPIs */}
          {kpiData.length > 0 && (
            <motion.div variants={item} className="mt-8 space-y-4">
              <div className="flex items-center gap-2.5 mb-3 px-1">
                <Star className="w-5 h-5 text-amber-500 fill-amber-500" />
                <h2 className="text-lg font-bold text-slate-900">
                   {isTeamView ? 'Monthly Quality KPIs' : 'My Quality KPI'}
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
                {kpiData.map((kpi, idx) => (
                  <div key={idx} className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs relative overflow-hidden group hover:border-slate-300 transition-all">
                    <div className="absolute top-0 right-0 p-3 opacity-5 pointer-events-none group-hover:scale-125 transition-transform duration-300">
                      <Star className="w-16 h-16" />
                    </div>
                    <h3 className="text-xs font-bold text-slate-500 mb-1">{kpi.name}</h3>
                    <div className="flex items-end gap-2 mb-1.5">
                      <span className="text-3xl font-black text-slate-900 font-display">{kpi.avgScore}</span>
                      <span className="text-xs font-bold text-amber-500 pb-1 flex items-center">
                        / 5 <Star className="w-3 h-3 ml-1 fill-current" />
                      </span>
                    </div>
                    <p className="text-[11px] font-semibold text-slate-400">
                       Based on {kpi.reportsRated} rated reports
                    </p>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </>
      ) : activeTab === 'availability' ? (
        <motion.div variants={container} initial="hidden" animate="show" className="space-y-8 animate-fade-in text-left">
          <TeamAvailabilityFocus users={users} tasks={tasks} />
        </motion.div>
      ) : activeTab === 'calendar' ? (
        <div className="space-y-8 text-left">
          <Suspense fallback={<div className="py-12 text-center text-xs font-semibold text-slate-400">Loading calendar...</div>}>
            <ProjectCalendar 
              tasks={tasks} 
              products={products} 
              phases={phases} 
              users={users} 
            />
          </Suspense>
        </div>
      ) : null}

      {/* --- Sticky Notes Slide-over Drawer --- */}
      <AnimatePresence>
        {isNotesOpen && (
          <>
            <motion.div 
               initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} 
               className="fixed inset-0 bg-slate-900/20 backdrop-blur-sm z-40 transition-opacity" 
               onClick={() => setIsNotesOpen(false)} 
            />
            <motion.div 
               initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} 
               transition={{ type: 'spring', damping: 25, stiffness: 200 }} 
               className="fixed inset-y-0 right-0 z-50 w-full md:w-[28rem] bg-[#f8fafc] shadow-2xl border-l border-slate-200 flex flex-col"
            >
               <div className="p-5 bg-white border-b border-slate-100 flex justify-between items-center z-10 sticky top-0 shadow-sm">
                  <h2 className="text-lg font-black text-slate-800 flex items-center gap-2">
                     <StickyNote className="w-5 h-5 text-amber-500" /> My Workspace Notes
                  </h2>
                  <button onClick={() => setIsNotesOpen(false)} className="p-2 bg-slate-50 hover:bg-slate-100 text-slate-500 rounded-full transition-colors cursor-pointer">
                     <X className="w-5 h-5" />
                  </button>
               </div>
               
               <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  {/* New Note Button */}
                  <button onClick={handleAddNote} className="w-full py-3.5 border-2 border-dashed border-slate-300 text-slate-500 rounded-2xl hover:border-amber-400 hover:text-amber-600 hover:bg-amber-50/50 transition-all font-bold flex items-center justify-center gap-2 group cursor-pointer text-xs">
                     <div className="bg-white p-1.5 rounded-full shadow-2xs group-hover:scale-110 transition-transform"><Plus className="w-4 h-4 text-amber-500" /></div>
                     Add a Sticky Note
                  </button>

                  {/* Notes Grid */}
                  <div className="columns-1 gap-5 space-y-5">
                     <AnimatePresence>
                       {stickyNotes.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map(note => (
                          <StickyNoteCard 
                             key={note.id} 
                             note={note} 
                             onUpdateText={handleUpdateNoteText} 
                             onUpdateColor={handleUpdateNoteColor} 
                             onDelete={handleDeleteNote} 
                          />
                       ))}
                     </AnimatePresence>
                  </div>
               </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Floating Action Button for quick notes */}
      <Suspense fallback={null}>
        <QuickNotesFAB />
      </Suspense>

    </motion.div>
  );
}

// Subcomponent: Sticky Note Card
function StickyNoteCard({ note, onUpdateText, onUpdateColor, onDelete }: { note: any, onUpdateText: (id: string, t: string) => void, onUpdateColor: (id: string, c: string) => void, onDelete: (id: string) => void }) {
   const [localText, setLocalText] = useState(note.text);
   useEffect(() => { setLocalText(note.text); }, [note.text]);
   
   const NOTE_COLORS = [
      { id: 'yellow', bg: 'bg-yellow-200/90', border: 'border-yellow-300/50', text: 'text-yellow-900', placeholder: 'placeholder-yellow-700/40', btnActive: 'border-yellow-500', btnBg: 'bg-yellow-400' },
      { id: 'pink', bg: 'bg-pink-200/90', border: 'border-pink-300/50', text: 'text-pink-900', placeholder: 'placeholder-pink-700/40', btnActive: 'border-pink-500', btnBg: 'bg-pink-400' },
      { id: 'blue', bg: 'bg-blue-200/90', border: 'border-blue-300/50', text: 'text-blue-900', placeholder: 'placeholder-blue-700/40', btnActive: 'border-blue-500', btnBg: 'bg-blue-400' },
      { id: 'green', bg: 'bg-green-200/90', border: 'border-green-300/50', text: 'text-green-900', placeholder: 'placeholder-green-700/40', btnActive: 'border-green-500', btnBg: 'bg-green-400' },
      { id: 'purple', bg: 'bg-purple-200/90', border: 'border-purple-300/50', text: 'text-purple-900', placeholder: 'placeholder-purple-700/40', btnActive: 'border-purple-500', btnBg: 'bg-purple-400' },
   ];

   const config = NOTE_COLORS.find(c => c.id === note.color) || NOTE_COLORS[0];

   return (
      <motion.div 
         layout initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.85 }}
         className={`relative p-4.5 rounded-2xl border backdrop-blur-sm ${config.bg} ${config.border} shadow-sm group break-inside-avoid`}
      >
         <textarea 
            value={localText} 
            onChange={(e) => setLocalText(e.target.value)}
            onBlur={() => { if (localText !== note.text) onUpdateText(note.id, localText); }}
            className={`w-full bg-transparent resize-none outline-none font-medium text-xs leading-relaxed ${config.placeholder} ${config.text}`}
            placeholder="Write down your thoughts..."
            rows={4}
         />
         <div className="flex justify-between items-end mt-2 pt-2 border-t border-black/5 opacity-0 group-hover:opacity-100 transition-opacity">
            <div className="flex gap-1.5 flex-wrap">
               {NOTE_COLORS.map(c => (
                  <button 
                     key={c.id} 
                     onClick={() => onUpdateColor(note.id, c.id)} 
                     className={`w-3.5 h-3.5 rounded-full ${c.btnBg} border-2 ${note.color === c.id ? c.btnActive : 'border-transparent'} hover:scale-110 transition-transform cursor-pointer`} 
                  />
               ))}
            </div>
            <button onClick={() => onDelete(note.id)} className="text-black/30 hover:text-red-600 transition-colors bg-white/40 p-1.5 rounded-lg shrink-0 ml-2 cursor-pointer">
               <Trash2 className="w-3.5 h-3.5"/>
            </button>
         </div>
      </motion.div>
   );
}
