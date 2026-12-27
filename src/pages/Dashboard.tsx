import React, { useEffect, useState, useMemo, Suspense, lazy } from 'react';
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  doc,
  updateDoc,
  deleteDoc,
  orderBy,
  limit,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import StatusBadge from '../components/ui/StatusBadge';
import UserAvatar from '../components/ui/UserAvatar';
import PriorityBadge from '../components/ui/PriorityBadge';
import {
  format,
  isBefore,
  startOfDay,
  subDays,
  addDays,
  formatDistanceToNow,
} from 'date-fns';
import {
  CheckCircle,
  Clock,
  FileText,
  AlertTriangle,
  Package,
  Users,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Activity,
  CheckSquare,
  Calendar,
  ChevronRight,
  Plus,
  Rocket,
  StickyNote,
  Target,
  X,
  Trash2,
  Star,
  MessageSquare,
  Folder,
  ExternalLink,
  Upload,
  ShieldCheck,
  Box,
  Cpu,
  UserX,
} from 'lucide-react';
import {
  PILOT_BATCH_60_UNITS,
  computeDvtSummary,
  computePilotUnitVerdict,
  type DvtTestResultEntry,
  type PilotUnitRecord,
} from '../constants/dvtTestCatalog';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import ResourceUtilization from '../components/ResourceUtilization';
import ActivityLog from '../components/ActivityLog';
import TeamAvailabilityFocus from '../components/TeamAvailabilityFocus';
import { getFileTypeConfig, formatFileSize } from '../lib/fileIcons';

const DashboardTrendsPanel = lazy(() => import('../components/dashboard/DashboardTrendsPanel'));
const ProjectCalendar = lazy(() => import('../components/ProjectCalendar'));
const QuickNotesFAB = lazy(() => import('../components/QuickNotesFAB'));

const NONE_BLOCKER_TOKENS = new Set([
  'none',
  'no',
  'n/a',
  'na',
  'nil',
  '-',
  'none.',
  'no blockers',
  'لا يوجد',
  'لايوجد',
  'لا يوجد عوائق',
]);

function isRealBlocker(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const norm = text.trim().toLowerCase();
  return norm.length > 0 && !NONE_BLOCKER_TOKENS.has(norm);
}

function parseSafeDate(value: unknown, dateOnly = false): Date | null {
  if (!value) return null;
  const raw = String(value);
  const candidate = dateOnly ? `${raw.slice(0, 10)}T00:00:00` : raw;
  const d = new Date(candidate);
  return Number.isNaN(d.getTime()) ? null : d;
}

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.12 } },
};

const item = {
  hidden: { opacity: 1 },
  show: { opacity: 1 },
};

const DashboardSkeleton = () => (
  <div className="space-y-6 pb-12 animate-pulse">
    <div className="flex flex-col sm:flex-row justify-between gap-4">
      <div className="h-12 bg-slate-200 rounded-xl w-64" />
      <div className="h-10 bg-slate-200 rounded-xl w-44" />
    </div>
    <div className="h-36 bg-slate-200 rounded-2xl" />
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[...Array(4)].map((_, i) => (
        <div key={i} className="h-28 bg-slate-200 rounded-2xl" />
      ))}
    </div>
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      <div className="xl:col-span-8 h-[380px] bg-slate-200 rounded-2xl" />
      <div className="xl:col-span-4 h-[380px] bg-slate-200 rounded-2xl" />
    </div>
  </div>
);

export default function Dashboard() {
  const { profile, isAdmin } = useAuth();
  const navigate = useNavigate();

  const {
    tasks,
    products,
    phases,
    users,
    dailyReports: reports,
    loading: appLoading,
  } = useAppData();
  const loading =
    appLoading.users || appLoading.tasks || appLoading.products || appLoading.phases;

  // UI States
  const [viewMode, setViewMode] = useState<'team' | 'personal'>('team');
  const [timeRange, setTimeRange] = useState<'7d' | '14d'>('7d');
  const [activeTab, setActiveTab] = useState<'overview' | 'availability' | 'calendar'>('overview');
  const [attentionTab, setAttentionTab] = useState<'blockers' | 'tasks' | 'missing' | null>(null);
  const [bottomLeftTab, setBottomLeftTab] = useState<'workload' | 'kpis'>('workload');
  const [bottomRightTab, setBottomRightTab] = useState<'activity' | 'files'>('activity');

  // Sticky Notes
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [stickyNotes, setStickyNotes] = useState<any[]>([]);

  // Live Overview-only docs
  const [recentFiles, setRecentFiles] = useState<any[]>([]);
  const [dvtResults, setDvtResults] = useState<Record<string, DvtTestResultEntry>>({});
  const [pilotUnits, setPilotUnits] = useState<Record<string, PilotUnitRecord>>({});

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

    const unsubPilot = onSnapshot(
      doc(db, 'gtm_budgets', 'spx_pilot_batch_60_v1'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { units?: Record<string, PilotUnitRecord> };
          setPilotUnits(data?.units || {});
        } else {
          setPilotUnits({});
        }
      },
      (e) => console.warn('Pilot batch listener paused:', (e as any)?.code || e.message)
    );

    const filesQuery = query(collection(db, 'files'), orderBy('uploadedAt', 'desc'), limit(5));
    const unsubFiles = onSnapshot(
      filesQuery,
      (snapshot) => {
        setRecentFiles(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (e) => console.warn('Recent files listener paused:', (e as any)?.code || e.message)
    );

    return () => {
      unsubDvt();
      unsubPilot();
      unsubFiles();
    };
  }, [profile?.uid, activeTab]);

  // Only subscribe to Sticky Notes when drawer is open
  useEffect(() => {
    if (!profile?.uid || !isNotesOpen) return;

    const notesQuery = query(
      collection(db, 'stickyNotes'),
      where('uid', '==', profile.uid),
      limit(50)
    );
    const unsubNotes = onSnapshot(
      notesQuery,
      (snapshot) => {
        setStickyNotes(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (e) => console.warn('Sticky notes listener paused:', (e as any)?.code || e.message)
    );

    return () => unsubNotes();
  }, [profile?.uid, isNotesOpen]);

  const isTeamView = viewMode === 'team';
  const today = useMemo(() => startOfDay(new Date()), []);
  const todayStr = useMemo(() => format(today, 'yyyy-MM-dd'), [today]);

  const relevantTasks = useMemo(() => {
    if (isTeamView) return tasks;
    return tasks.filter((t) => t.assignedTo === profile?.uid);
  }, [tasks, isTeamView, profile?.uid]);

  const relevantReports = useMemo(() => {
    if (isTeamView) return reports;
    return reports.filter((r) => r.uid === profile?.uid);
  }, [reports, isTeamView, profile?.uid]);

  // DVT & 60-Unit Pilot Summary
  const dvtSummary = useMemo(() => computeDvtSummary(dvtResults), [dvtResults]);

  const pilotSummary = useMemo(() => {
    let passed = 0;
    let failed = 0;
    let pending = 0;
    for (const def of PILOT_BATCH_60_UNITS) {
      const verdict = computePilotUnitVerdict(pilotUnits[def.unitCode], def.sku);
      if (verdict === 'PASS') passed += 1;
      else if (verdict === 'FAIL') failed += 1;
      else pending += 1;
    }
    return {
      total: PILOT_BATCH_60_UNITS.length,
      passed,
      failed,
      pending,
    };
  }, [pilotUnits]);

  const switchSuiteStats = useMemo(() => {
    const hw = dvtSummary.bySuite.switch_hw;
    const fw = dvtSummary.bySuite.switch_fw;
    return {
      passed: hw.passed + fw.passed,
      total: hw.total + fw.total,
      p0Open: hw.p0Open + fw.p0Open,
    };
  }, [dvtSummary]);

  const homeCoreSuiteStats = dvtSummary.bySuite.home_core;

  // Users, online roster & today's reporting pulse
  const activeTeamMembers = useMemo(() => {
    return users.filter(
      (u) => !u.isBlocked && String(u.role || '').toLowerCase() !== 'admin'
    );
  }, [users]);

  const todaySubmittedUserIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of reports || []) {
      const rDate = r?.date
        ? String(r.date).slice(0, 10)
        : r?.createdAt
          ? String(r.createdAt).slice(0, 10)
          : '';
      if (rDate === todayStr && r?.uid) {
        set.add(r.uid);
      }
    }
    return set;
  }, [reports, todayStr]);

  const todaySubmittedUsersCount = useMemo(() => {
    return activeTeamMembers.filter((u) => todaySubmittedUserIds.has(u.uid || u.id)).length;
  }, [activeTeamMembers, todaySubmittedUserIds]);

  const missingTodayUsers = useMemo(() => {
    return activeTeamMembers.filter((u) => !todaySubmittedUserIds.has(u.uid || u.id));
  }, [activeTeamMembers, todaySubmittedUserIds]);

  const onlineRoster = useMemo(() => {
    const nowMs = Date.now();
    return users
      .filter((u) => !u.isBlocked)
      .map((u) => {
        const lastSeenDate = parseSafeDate(u.lastSeen);
        const isOnline = lastSeenDate ? nowMs - lastSeenDate.getTime() < 300000 : false;
        return { user: u, lastSeenDate, isOnline };
      })
      .sort((a, b) => {
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        const aTime = a.lastSeenDate ? a.lastSeenDate.getTime() : 0;
        const bTime = b.lastSeenDate ? b.lastSeenDate.getTime() : 0;
        return bTime - aTime;
      });
  }, [users]);

  const onlineUsersCount = useMemo(
    () => onlineRoster.filter((entry) => entry.isOnline).length,
    [onlineRoster]
  );

  // Core task & report metrics
  const metrics = useMemo(() => {
    let pending = 0;
    let completed = 0;
    let overdue = 0;
    let inProgress = 0;
    let compLastPeriod = 0;
    let currentPeriodCompleted = 0;

    const daysOffset = timeRange === '7d' ? 7 : 14;
    const periodStart = subDays(today, daysOffset);
    const prevPeriodStart = subDays(today, daysOffset * 2);

    relevantTasks.forEach((task) => {
      if (task.status === 'Completed') completed++;
      else if (task.status === 'In Progress') inProgress++;
      else if (task.status === 'Pending') pending++;

      if (task.status === 'Pending' || task.status === 'In Progress') {
        const due = parseSafeDate(task.dueDate, true);
        if (due && isBefore(due, today)) {
          overdue++;
        }
      }

      if (task.status === 'Completed') {
        const compDate = parseSafeDate(task.completedAt);
        if (compDate) {
          if (compDate >= periodStart) currentPeriodCompleted++;
          else if (compDate >= prevPeriodStart && compDate < periodStart) compLastPeriod++;
        }
      }
    });

    let completedDelta = 0;
    if (compLastPeriod > 0) {
      completedDelta = Math.round(((currentPeriodCompleted - compLastPeriod) / compLastPeriod) * 100);
    } else if (currentPeriodCompleted > 0) {
      completedDelta = 100;
    }

    const reportsToday = relevantReports.filter((r) => {
      const rDate = r.date
        ? String(r.date).slice(0, 10)
        : r.createdAt
          ? String(r.createdAt).slice(0, 10)
          : '';
      return rDate === todayStr;
    }).length;

    return {
      pending,
      completed,
      overdue,
      inProgress,
      reportsToday,
      completedDelta,
    };
  }, [relevantTasks, relevantReports, today, todayStr, timeRange]);

  const taskTimelineStats = useMemo(() => {
    let overdue = 0;
    let dueThisWeek = 0;
    let dueLater = 0;
    let noDate = 0;
    const nextWeek = addDays(today, 7);

    relevantTasks.forEach((t) => {
      if (t.status === 'Completed') return;
      const d = parseSafeDate(t.dueDate, true);
      if (!d) {
        noDate++;
        return;
      }
      if (isBefore(d, today)) overdue++;
      else if (isBefore(d, nextWeek)) dueThisWeek++;
      else dueLater++;
    });

    return { overdue, dueThisWeek, dueLater, noDate };
  }, [relevantTasks, today]);

  const pieData = useMemo(
    () =>
      [
        { name: 'Pending', value: metrics.pending },
        { name: 'In Progress', value: metrics.inProgress },
        { name: 'Completed', value: metrics.completed },
      ].filter((d) => d.value > 0),
    [metrics]
  );

  const activityData = useMemo(() => {
    const data = [];
    const daysToShow = timeRange === '7d' ? 7 : 14;
    for (let i = daysToShow - 1; i >= 0; i--) {
      const d = subDays(today, i);
      const dateStr = format(d, 'MMM dd');
      const dateKey = format(d, 'yyyy-MM-dd');

      const dayTasks = relevantTasks.filter((t) => {
        const parsed = parseSafeDate(t.completedAt);
        if (!parsed) return false;
        return startOfDay(parsed).getTime() === d.getTime();
      }).length;

      const dayReports = relevantReports.filter((r) => {
        const rDate = r.date
          ? String(r.date).slice(0, 10)
          : r.createdAt
            ? String(r.createdAt).slice(0, 10)
            : '';
        return rDate === dateKey;
      }).length;

      data.push({ name: dateStr, CompletedTasks: dayTasks, Reports: dayReports });
    }
    return data;
  }, [relevantTasks, relevantReports, today, timeRange]);

  const reportsTrendData = useMemo(() => {
    const data = [];
    for (let i = 6; i >= 0; i--) {
      const d = subDays(today, i);
      const dateStr = format(d, 'MMM dd');
      const dateKey = format(d, 'yyyy-MM-dd');
      const daysReports = relevantReports.filter((r) => {
        const rDate = r.date ? String(r.date).slice(0, 10) : '';
        return rDate === dateKey;
      });

      let avgHours = 0;
      let avgConfidence = 0;
      if (daysReports.length > 0) {
        avgHours = Number(
          (
            daysReports.reduce((acc, r) => acc + (Number(r.hoursWorked) || 0), 0) /
            daysReports.length
          ).toFixed(1)
        );
        avgConfidence = Number(
          (
            daysReports.reduce((acc, r) => acc + (Number(r.confidenceScore) || 3), 0) /
            daysReports.length
          ).toFixed(1)
        );
      }

      data.push({
        name: dateStr,
        'Avg Hours': avgHours,
        'Confidence / 5': avgConfidence,
        'Report Count': daysReports.length,
      });
    }
    return data;
  }, [relevantReports, today]);

  const { avg7dHours, avg7dConfidence } = useMemo(() => {
    const activeDays = reportsTrendData.filter((d) => d['Report Count'] > 0);
    if (activeDays.length === 0) return { avg7dHours: 0, avg7dConfidence: 0 };
    const hoursSum = activeDays.reduce((acc, d) => acc + d['Avg Hours'], 0);
    const confSum = activeDays.reduce((acc, d) => acc + d['Confidence / 5'], 0);
    return {
      avg7dHours: Number((hoursSum / activeDays.length).toFixed(1)),
      avg7dConfidence: Number((confSum / activeDays.length).toFixed(1)),
    };
  }, [reportsTrendData]);

  // Unified real blockers list (single source of truth for KPI + list)
  const activeBlockersList = useMemo(() => {
    return relevantReports
      .filter((r) => isRealBlocker(r.blockers))
      .map((r) => {
        const u = users.find((user) => user.uid === r.uid || user.id === r.uid);
        return {
          id: r.id,
          reporter: u?.name || u?.email || 'Unknown Teammate',
          text: String(r.blockers).trim(),
          date: r.date ? String(r.date).slice(0, 10) : '',
          uid: r.uid,
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [relevantReports, users]);

  const priorityTasks = useMemo(() => {
    return [...relevantTasks]
      .filter((t) => t.status !== 'Completed')
      .sort((a, b) => {
        const aDue = parseSafeDate(a.dueDate, true);
        const bDue = parseSafeDate(b.dueDate, true);
        const aOverdue = aDue ? isBefore(aDue, today) : false;
        const bOverdue = bDue ? isBefore(bDue, today) : false;
        if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;
        if (aDue && bDue) return aDue.getTime() - bDue.getTime();
        if (aDue && !bDue) return -1;
        if (!aDue && bDue) return 1;
        return 0;
      })
      .slice(0, 5);
  }, [relevantTasks, today]);

  const kpiData = useMemo(() => {
    const currentMonthPrefix = format(today, 'yyyy-MM');
    const map = new Map<string, { name: string; totalScore: number; count: number }>();

    relevantReports.forEach((r) => {
      if (r.date && String(r.date).startsWith(currentMonthPrefix) && r.managerScore) {
        const uObj = users.find((u) => u.uid === r.uid || u.id === r.uid);
        const userName =
          uObj?.name || uObj?.email || (isTeamView ? 'Unknown' : profile?.name || 'Unknown');
        const entry = map.get(userName) || { name: userName, totalScore: 0, count: 0 };
        entry.totalScore += Number(r.managerScore);
        entry.count += 1;
        map.set(userName, entry);
      }
    });

    return Array.from(map.values())
      .map((u) => ({
        name: u.name,
        avgScore: Number((u.totalScore / u.count).toFixed(1)),
        reportsRated: u.count,
      }))
      .sort((a, b) => b.avgScore - a.avgScore)
      .slice(0, 8);
  }, [relevantReports, users, isTeamView, profile, today]);

  const resourceData = useMemo(() => {
    if (!isTeamView) return [];
    const map = new Map<string, { name: string; scheduledHours: number; capacityHours: number }>();

    activeTeamMembers.forEach((u) => {
      const uUid = u.uid || u.id;
      map.set(uUid, { name: u.name || u.email || 'Unknown', scheduledHours: 0, capacityHours: 40 });
    });

    relevantTasks.forEach((t) => {
      if (t.status === 'Completed' || !t.assignedTo) return;
      if (!map.has(t.assignedTo)) {
        const user = users.find((u) => u.uid === t.assignedTo || u.id === t.assignedTo);
        map.set(t.assignedTo, {
          name: user?.name || user?.email || 'Unassigned',
          scheduledHours: 0,
          capacityHours: 40,
        });
      }
      const entry = map.get(t.assignedTo)!;
      entry.scheduledHours += Number(t.estimatedEffort) || 2;
    });

    return Array.from(map.values())
      .filter((u) => u.scheduledHours > 0 || u.name !== 'Unassigned')
      .sort((a, b) => b.scheduledHours - a.scheduledHours)
      .slice(0, 8);
  }, [relevantTasks, users, activeTeamMembers, isTeamView]);

  const personalReportHistory = useMemo(() => {
    return [...relevantReports]
      .filter((r) => Boolean(r.date))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .slice(-7)
      .map((r) => {
        const parsed = parseSafeDate(r.date, true);
        return {
          dateStr: parsed ? format(parsed, 'MMM dd') : String(r.date),
          hours: Number(r.hoursWorked) || 0,
          score: r.managerScore ? Number(r.managerScore) : 0,
        };
      });
  }, [relevantReports]);

  const targetReportInfo = useMemo(() => {
    if (!profile?.uid || relevantReports.length === 0) return null;

    const sortedDesc = [...relevantReports].sort((a, b) => {
      const d1 = parseSafeDate(b.createdAt || b.date)?.getTime() || 0;
      const d2 = parseSafeDate(a.createdAt || a.date)?.getTime() || 0;
      return d1 - d2;
    });

    const pastReport = sortedDesc.find((r) => String(r.date || '') < todayStr);
    if (pastReport) {
      return {
        report: pastReport,
        title: "Today's Focus",
        subtitle: `From your last report (${pastReport.date})`,
      };
    }

    const todayReport = sortedDesc[0];
    if (todayReport && String(todayReport.date || '') >= todayStr) {
      return {
        report: todayReport,
        title: "Tomorrow's Focus",
        subtitle: `From your report today (${todayReport.date})`,
      };
    }

    return null;
  }, [relevantReports, profile?.uid, todayStr]);

  const productsWithProgress = useMemo(() => {
    const phasesByProduct = new Map<string, any[]>();
    phases.forEach((p) => {
      if (!p.productId) return;
      const list = phasesByProduct.get(p.productId) || [];
      list.push(p);
      phasesByProduct.set(p.productId, list);
    });

    const taskStatsByPhase = new Map<
      string,
      { total: number; completed: number; overdue: number }
    >();
    tasks.forEach((t) => {
      if (!t.phaseId) return;
      const cur = taskStatsByPhase.get(t.phaseId) || { total: 0, completed: 0, overdue: 0 };
      cur.total += 1;
      if (t.status === 'Completed') {
        cur.completed += 1;
      } else {
        const due = parseSafeDate(t.dueDate, true);
        if (due && isBefore(due, today)) cur.overdue += 1;
      }
      taskStatsByPhase.set(t.phaseId, cur);
    });

    return products
      .filter((product) => !product.status || product.status === 'Active')
      .map((product) => {
      const productPhases = phasesByProduct.get(product.id) || [];
      let totalTasks = 0;
      let completedTasks = 0;
      let overdueTasks = 0;
      productPhases.forEach((p) => {
        const s = taskStatsByPhase.get(p.id);
        if (s) {
          totalTasks += s.total;
          completedTasks += s.completed;
          overdueTasks += s.overdue;
        }
      });
      const progress = totalTasks > 0 ? (completedTasks / totalTasks) * 100 : 0;
      return { product, productPhases, totalTasks, completedTasks, overdueTasks, progress };
    });
  }, [products, phases, tasks, today]);

  const effectiveAttentionTab: 'blockers' | 'tasks' | 'missing' = useMemo(() => {
    if (attentionTab === 'missing' && !isTeamView) return 'tasks';
    if (attentionTab) return attentionTab;
    return activeBlockersList.length > 0 ? 'blockers' : 'tasks';
  }, [attentionTab, isTeamView, activeBlockersList.length]);

  const scrollToAttention = (tab: 'blockers' | 'tasks' | 'missing') => {
    setAttentionTab(tab);
    setTimeout(() => {
      document.getElementById('dashboard-attention')?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }, 30);
  };

  const handleMitigateBlocker = async (reportId: string) => {
    try {
      await updateDoc(doc(db, 'dailyReports', reportId), {
        blockers: 'None',
        blockerMitigatedAt: new Date().toISOString(),
      });
    } catch (e) {
      console.error('Failed to mitigate blocker:', e);
    }
  };

  const handleOpenChat = (uid: string) => {
    localStorage.setItem('chat_preselect_uid', uid);
    navigate('/chat');
  };

  // Sticky Notes handlers
  const handleAddNote = async () => {
    const colors = ['yellow', 'pink', 'blue', 'green', 'purple'];
    const randomColor = colors[Math.floor(Math.random() * colors.length)];
    try {
      await addDoc(collection(db, 'stickyNotes'), {
        uid: profile?.uid,
        text: '',
        color: randomColor,
        createdAt: new Date().toISOString(),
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

  if (loading) return <DashboardSkeleton />;

  return (
    <motion.div
      variants={container}
      initial="hidden"
      animate="show"
      className="space-y-6 pb-12 relative overflow-hidden"
    >
      {/* Header & Quick Actions */}
      <header className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 border-b border-slate-200/70 pb-5">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 mb-1.5">
            <motion.h1
              variants={item}
              className="text-3xl sm:text-3.5xl font-extrabold text-slate-900 tracking-tight leading-none font-display"
            >
              Dashboard
            </motion.h1>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200/70 text-[11px] font-bold text-slate-600">
              {format(new Date(), 'EEE, MMM dd')}
            </span>
            <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200/60 items-center sm:ml-2">
              <button
                type="button"
                onClick={() => setViewMode('team')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'team'
                    ? 'bg-white shadow-xs text-slate-900 border border-slate-200/60'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Team View
              </button>
              <button
                type="button"
                onClick={() => setViewMode('personal')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  viewMode === 'personal'
                    ? 'bg-white shadow-xs text-slate-900 border border-slate-200/60'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                My View
              </button>
            </div>
            <button
              type="button"
              onClick={() => setIsNotesOpen(true)}
              className="flex items-center gap-1.5 bg-amber-50/80 hover:bg-amber-100/90 border border-amber-200/70 text-amber-800 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-2xs cursor-pointer"
            >
              <StickyNote className="w-3.5 h-3.5 text-amber-600" />
              <span className="hidden sm:inline">Sticky Notes</span>
            </button>
          </div>
          <motion.p variants={item} className="text-slate-500 font-medium text-xs sm:text-sm">
            Welcome back, <span className="text-slate-900 font-bold">{profile?.name}</span>.
            {isTeamView
              ? ' Release gates, active blockers, and R&D velocity at a glance.'
              : ' Your focus, assigned tasks, and daily report status.'}
          </motion.p>
        </div>

        <motion.div variants={item} className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/tasks')}
            className="h-10 px-4 rounded-xl text-xs font-bold bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 flex items-center gap-1.5 cursor-pointer shadow-2xs transition-colors"
          >
            <Plus className="w-4 h-4 text-slate-500" />
            <span>New Task</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/reports')}
            className="h-10 px-4 rounded-xl text-xs font-bold bg-[#2098D0] hover:bg-[#1b84b6] text-white flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>Submit Report</span>
          </button>
        </motion.div>
      </header>

      {/* Tab Switcher */}
      <div className="flex border-b border-slate-200/70 pb-px gap-6 -mt-1">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className={`pb-3 text-sm font-bold relative transition-all cursor-pointer ${
            activeTab === 'overview' ? 'text-[#2098D0]' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          Overview
          {activeTab === 'overview' && (
            <motion.div
              layoutId="activeDashboardTab"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#2098D0] rounded-full"
            />
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('availability')}
          className={`pb-3 text-sm font-bold relative transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'availability'
              ? 'text-[#2098D0]'
              : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          <Users className="w-4 h-4 text-[#2098D0]" />
          <span>Team Availability</span>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/70 text-emerald-700 text-[10px] font-extrabold tabular-nums">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            {onlineUsersCount}
          </span>
          {activeTab === 'availability' && (
            <motion.div
              layoutId="activeDashboardTab"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#2098D0] rounded-full"
            />
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('calendar')}
          className={`pb-3 text-sm font-bold relative transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'calendar' ? 'text-[#2098D0]' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          <Calendar className="w-4 h-4 text-[#2098D0]" />
          <span>Project Calendar</span>
          {activeTab === 'calendar' && (
            <motion.div
              layoutId="activeDashboardTab"
              className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#2098D0] rounded-full"
            />
          )}
        </button>
      </div>

      {activeTab === 'overview' ? (
        <div className="space-y-6">
          {/* TIER 1: Executive Command Strip */}
          {isTeamView ? (
            <motion.section
              variants={item}
              className="bg-[#0B1220] text-white rounded-2xl p-5 border border-slate-800 shadow-sm space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#2098D0]/15 border border-[#2098D0]/40 text-[#5CC2F2] text-[10px] font-bold uppercase tracking-wider">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    SPX Pilot Readiness
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                      dvtSummary.p0Open === 0
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        dvtSummary.p0Open === 0 ? 'bg-emerald-400' : 'bg-rose-400'
                      }`}
                    />
                    {dvtSummary.p0Open === 0
                      ? 'PILOT GO'
                      : `HOLD — ${dvtSummary.p0Open} P0 Open`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/products?tab=qc')}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#2098D0] hover:bg-[#1b84b6] text-white transition-colors cursor-pointer shrink-0"
                >
                  <span>Open DVT &amp; Pilot QC</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() => navigate('/products?tab=qc')}
                  className="text-left p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 hover:border-[#2098D0]/60 transition-colors cursor-pointer"
                >
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Overall DVT Gates
                  </p>
                  <div className="flex items-baseline justify-between gap-2 mt-1.5">
                    <span className="text-xl font-black tabular-nums">
                      {dvtSummary.passed}/{dvtSummary.total}
                    </span>
                    <span className="text-xs font-bold text-[#5CC2F2] tabular-nums">
                      {dvtSummary.passRate}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mt-2">
                    <div
                      className="h-full bg-[#2098D0] rounded-full transition-all duration-300"
                      style={{ width: `${dvtSummary.passRate}%` }}
                    />
                  </div>
                  <p className="text-[10px] font-semibold text-slate-400 mt-1.5 tabular-nums">
                    {dvtSummary.p0Passed}/{dvtSummary.p0Total} P0 gates passed
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/products?tab=qc')}
                  className="text-left p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 hover:border-[#2098D0]/60 transition-colors cursor-pointer"
                >
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <Cpu className="w-3 h-3 text-[#5CC2F2]" />
                    Smart Switch (HW+FW)
                  </p>
                  <div className="flex items-baseline justify-between gap-2 mt-1.5">
                    <span className="text-xl font-black tabular-nums">
                      {switchSuiteStats.passed}/{switchSuiteStats.total}
                    </span>
                    <span
                      className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded ${
                        switchSuiteStats.p0Open === 0
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {switchSuiteStats.p0Open === 0
                        ? 'Ready'
                        : `${switchSuiteStats.p0Open} P0 open`}
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-slate-400 mt-2">
                    Power rail, TS04, OTA &amp; burn-in
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/products?tab=qc')}
                  className="text-left p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 hover:border-[#2098D0]/60 transition-colors cursor-pointer"
                >
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-[#5CC2F2]" />
                    SPX Home &amp; Core
                  </p>
                  <div className="flex items-baseline justify-between gap-2 mt-1.5">
                    <span className="text-xl font-black tabular-nums">
                      {homeCoreSuiteStats.passed}/{homeCoreSuiteStats.total}
                    </span>
                    <span
                      className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded ${
                        homeCoreSuiteStats.p0Open === 0
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {homeCoreSuiteStats.p0Open === 0
                        ? 'Ready'
                        : `${homeCoreSuiteStats.p0Open} P0 open`}
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-slate-400 mt-2">
                    Home: Eth &amp; RTC · Core: Wi-Fi &amp; RS-485
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/products?tab=qc')}
                  className="text-left p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 hover:border-[#2098D0]/60 transition-colors cursor-pointer"
                >
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                    <Box className="w-3 h-3 text-[#5CC2F2]" />
                    60-Unit Pilot Batch
                  </p>
                  <div className="flex items-baseline justify-between gap-2 mt-1.5">
                    <span className="text-xl font-black tabular-nums">
                      {pilotSummary.passed}/{pilotSummary.total}
                    </span>
                    <span className="text-[10px] font-extrabold text-emerald-300">Ready</span>
                  </div>
                  <p className="text-[10px] font-semibold text-slate-400 mt-2 tabular-nums">
                    {pilotSummary.failed > 0 ? (
                      <span className="text-rose-400 font-bold">{pilotSummary.failed} failed</span>
                    ) : (
                      <span>{pilotSummary.pending} pending inspection</span>
                    )}
                  </p>
                </button>
              </div>
            </motion.section>
          ) : (
            <motion.section
              variants={item}
              className="bg-[#0B1220] text-white rounded-2xl p-5 border border-slate-800 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#2098D0]/15 border border-[#2098D0]/40 text-[#5CC2F2] text-[10px] font-bold uppercase tracking-wider">
                    <Target className="w-3.5 h-3.5" />
                    {targetReportInfo?.title || "Today's Focus"}
                  </span>
                  {targetReportInfo?.subtitle && (
                    <span className="text-[11px] font-medium text-slate-400">
                      {targetReportInfo.subtitle}
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed whitespace-pre-wrap line-clamp-3">
                  {targetReportInfo?.report?.tomorrowGoals?.trim()
                    ? targetReportInfo.report.tomorrowGoals
                    : 'No focus goals logged yet. Submit your daily report to pin tomorrow’s priorities right here.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/reports')}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#2098D0] hover:bg-[#1b84b6] text-white transition-colors cursor-pointer shrink-0"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>
                  {metrics.reportsToday > 0 ? 'View Today’s Report' : "Submit Today's Report"}
                </span>
              </button>
            </motion.section>
          )}

          {/* TIER 2: 4 High-Signal Clickable KPI Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {isTeamView ? (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/tasks')}
                  className="text-left p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between w-full">
                    <div
                      className={`p-2 rounded-xl border ${
                        metrics.overdue > 0
                          ? 'bg-rose-50 text-rose-600 border-rose-100'
                          : 'bg-emerald-50 text-emerald-600 border-emerald-100'
                      }`}
                    >
                      <AlertTriangle className="w-4.5 h-4.5" />
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300" />
                  </div>
                  <div className="mt-3.5">
                    <p
                      className={`text-2xl sm:text-3xl font-black tracking-tight leading-none font-display tabular-nums ${
                        metrics.overdue > 0 ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      {metrics.overdue}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1.5">Overdue Tasks</p>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5 tabular-nums">
                      {taskTimelineStats.dueThisWeek} due this week · {metrics.inProgress} active
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => scrollToAttention('blockers')}
                  className="text-left p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between w-full">
                    <div
                      className={`p-2 rounded-xl border ${
                        activeBlockersList.length > 0
                          ? 'bg-rose-50 text-rose-600 border-rose-100'
                          : 'bg-emerald-50 text-emerald-600 border-emerald-100'
                      }`}
                    >
                      <ShieldCheck className="w-4.5 h-4.5" />
                    </div>
                    {activeBlockersList.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200/70">
                        Action
                      </span>
                    )}
                  </div>
                  <div className="mt-3.5">
                    <p
                      className={`text-2xl sm:text-3xl font-black tracking-tight leading-none font-display tabular-nums ${
                        activeBlockersList.length > 0 ? 'text-rose-600' : 'text-emerald-600'
                      }`}
                    >
                      {activeBlockersList.length}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1.5">Active Blockers</p>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5">
                      {activeBlockersList.length > 0
                        ? 'Click to review & resolve'
                        : 'All paths clear'}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    missingTodayUsers.length > 0
                      ? scrollToAttention('missing')
                      : navigate('/reports')
                  }
                  className="text-left p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between w-full">
                    <div className="p-2 rounded-xl border bg-sky-50 text-[#2098D0] border-sky-100">
                      <FileText className="w-4.5 h-4.5" />
                    </div>
                    {missingTodayUsers.length > 0 ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200/70 tabular-nums">
                        {missingTodayUsers.length} missing
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                        100%
                      </span>
                    )}
                  </div>
                  <div className="mt-3.5">
                    <p className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight leading-none font-display tabular-nums">
                      {todaySubmittedUsersCount}/{activeTeamMembers.length}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1.5">Today&apos;s Reports</p>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5">
                      {missingTodayUsers.length > 0
                        ? `${missingTodayUsers.length} engineer(s) pending today`
                        : 'All active engineers submitted'}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/tasks')}
                  className="text-left p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between w-full">
                    <div className="p-2 rounded-xl border bg-emerald-50 text-emerald-600 border-emerald-100">
                      <CheckCircle className="w-4.5 h-4.5" />
                    </div>
                    <div
                      className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        metrics.completedDelta >= 0
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60'
                          : 'bg-rose-50 text-rose-700 border-rose-200/60'
                      }`}
                    >
                      {metrics.completedDelta >= 0 ? (
                        <TrendingUp className="w-3 h-3" />
                      ) : (
                        <TrendingDown className="w-3 h-3" />
                      )}
                      <span>{Math.abs(metrics.completedDelta)}%</span>
                    </div>
                  </div>
                  <div className="mt-3.5">
                    <p className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight leading-none font-display tabular-nums">
                      {metrics.completed}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1.5">Completed Tasks</p>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5 tabular-nums">
                      7d avg: {avg7dConfidence}/5 conf · {avg7dHours}h/d
                    </p>
                  </div>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => navigate('/tasks')}
                  className="text-left p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between w-full">
                    <div className="p-2 rounded-xl border bg-sky-50 text-[#2098D0] border-sky-100">
                      <Clock className="w-4.5 h-4.5" />
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300" />
                  </div>
                  <div className="mt-3.5">
                    <p className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight leading-none font-display tabular-nums">
                      {metrics.pending + metrics.inProgress}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1.5">Active Tasks</p>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5 tabular-nums">
                      {metrics.inProgress} in progress · {metrics.pending} pending
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/tasks')}
                  className="text-left p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between w-full">
                    <div
                      className={`p-2 rounded-xl border ${
                        metrics.overdue > 0
                          ? 'bg-rose-50 text-rose-600 border-rose-100'
                          : 'bg-emerald-50 text-emerald-600 border-emerald-100'
                      }`}
                    >
                      <AlertTriangle className="w-4.5 h-4.5" />
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300" />
                  </div>
                  <div className="mt-3.5">
                    <p
                      className={`text-2xl sm:text-3xl font-black tracking-tight leading-none font-display tabular-nums ${
                        metrics.overdue > 0 ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      {metrics.overdue}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1.5">Overdue Tasks</p>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5 tabular-nums">
                      {taskTimelineStats.dueThisWeek} due this week
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/tasks')}
                  className="text-left p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between w-full">
                    <div className="p-2 rounded-xl border bg-emerald-50 text-emerald-600 border-emerald-100">
                      <CheckCircle className="w-4.5 h-4.5" />
                    </div>
                    <div
                      className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        metrics.completedDelta >= 0
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200/60'
                          : 'bg-rose-50 text-rose-700 border-rose-200/60'
                      }`}
                    >
                      {metrics.completedDelta >= 0 ? (
                        <TrendingUp className="w-3 h-3" />
                      ) : (
                        <TrendingDown className="w-3 h-3" />
                      )}
                      <span>{Math.abs(metrics.completedDelta)}%</span>
                    </div>
                  </div>
                  <div className="mt-3.5">
                    <p className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight leading-none font-display tabular-nums">
                      {metrics.completed}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1.5">Completed Tasks</p>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5">
                      Across assigned roadmap
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/reports')}
                  className="text-left p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs hover:border-slate-300 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between w-full">
                    <div
                      className={`p-2 rounded-xl border ${
                        metrics.reportsToday > 0
                          ? 'bg-emerald-50 text-emerald-600 border-emerald-100'
                          : 'bg-amber-50 text-amber-600 border-amber-100'
                      }`}
                    >
                      <FileText className="w-4.5 h-4.5" />
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300" />
                  </div>
                  <div className="mt-3.5">
                    <p
                      className={`text-2xl font-black tracking-tight leading-none font-display ${
                        metrics.reportsToday > 0 ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    >
                      {metrics.reportsToday > 0 ? 'Submitted' : 'Pending'}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1.5">Today&apos;s Report</p>
                    <p className="text-[11px] font-medium text-slate-400 mt-0.5">
                      Click to open daily reports
                    </p>
                  </div>
                </button>
              </>
            )}
          </section>

          {/* TIER 3: Primary Operational Workspace (8 / 4 Split) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left 8 Columns: Products Progress + Unified Trends Chart */}
            <div className="xl:col-span-8 space-y-6">
              {/* Active Products Progress (Above charts for immediate hardware visibility) */}
              <motion.section
                variants={item}
                className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200/80 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Package className="w-4.5 h-4.5 text-[#2098D0]" />
                      <span>Active Products &amp; Hardware Progress</span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-extrabold tabular-nums">
                        {productsWithProgress.length}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Live milestone completion across SPX product lines.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/products')}
                    className="text-xs font-bold text-[#2098D0] hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <span>Manage Products</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {productsWithProgress.length === 0 ? (
                  <div className="text-center bg-slate-50 rounded-xl p-8 border border-slate-200/70 border-dashed">
                    <p className="text-sm text-slate-500 font-medium">No active products found.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {productsWithProgress.map(
                      ({
                        product,
                        productPhases,
                        totalTasks,
                        completedTasks,
                        overdueTasks,
                        progress,
                      }) => {
                        const pct = Math.round(progress);
                        return (
                          <button
                            key={product.id}
                            type="button"
                            onClick={() => navigate('/products')}
                            className="text-left p-4 bg-slate-50/50 hover:bg-white rounded-xl border border-slate-200/80 hover:border-[#2098D0]/60 hover:shadow-xs transition-all cursor-pointer flex flex-col gap-3"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-9 h-9 rounded-lg bg-white border border-slate-200/80 flex items-center justify-center shrink-0">
                                  <Package className="w-4 h-4 text-[#2098D0]" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-slate-900 truncate leading-snug">
                                    {product.name}
                                  </p>
                                  <p className="text-[11px] font-medium text-slate-500 mt-0.5 tabular-nums">
                                    {completedTasks}/{totalTasks} tasks done
                                  </p>
                                </div>
                              </div>
                              <div className="flex flex-col items-end shrink-0">
                                <span className="text-lg font-black text-slate-900 font-display tabular-nums leading-none">
                                  {pct}%
                                </span>
                                {overdueTasks > 0 && (
                                  <span className="mt-1 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200/70 text-rose-700 text-[9px] font-extrabold tabular-nums">
                                    {overdueTasks} overdue
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-[width] duration-300 ${
                                  pct >= 100 ? 'bg-emerald-500' : 'bg-[#2098D0]'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>

                            {productPhases.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {productPhases.slice(0, 4).map((ph) => (
                                  <StatusBadge
                                    key={ph.id}
                                    status={ph.status}
                                    label={ph.name}
                                    variant="soft"
                                    className="text-[9px] leading-none"
                                  />
                                ))}
                                {productPhases.length > 4 && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[9px] font-bold">
                                    +{productPhases.length - 4}
                                  </span>
                                )}
                              </div>
                            )}
                          </button>
                        );
                      }
                    )}
                  </div>
                )}
              </motion.section>

              {/* Unified Engineering Trends (Lazy Recharts Panel) */}
              <Suspense
                fallback={
                  <div className="h-80 rounded-2xl bg-white border border-slate-200/80 animate-pulse" />
                }
              >
                <DashboardTrendsPanel
                  isTeamView={isTeamView}
                  timeRange={timeRange}
                  onTimeRangeChange={setTimeRange}
                  activityData={activityData}
                  reportsTrendData={reportsTrendData}
                  pieData={pieData}
                  taskTimelineStats={taskTimelineStats}
                  onNavigateTasks={() => navigate('/tasks')}
                />
              </Suspense>
            </div>

            {/* Right 4 Columns: Control Room */}
            <div id="dashboard-attention" className="xl:col-span-4 space-y-6">
              {/* Attention Required (Unified Blockers / Priority / Missing Reports) */}
              <motion.section
                variants={item}
                className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2 mb-3.5">
                  <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                    <span>Attention Required</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(effectiveAttentionTab === 'tasks' ? '/tasks' : '/reports')
                    }
                    className="text-[11px] font-bold text-[#2098D0] hover:underline flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>Open All</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>

                <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200/60 mb-4 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setAttentionTab('blockers')}
                    className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                      effectiveAttentionTab === 'blockers'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <span>Blockers</span>
                    {activeBlockersList.length > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-extrabold tabular-nums">
                        {activeBlockersList.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttentionTab('tasks')}
                    className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                      effectiveAttentionTab === 'tasks'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <span>Priority</span>
                    {metrics.overdue > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-rose-100 text-rose-700 text-[9px] font-extrabold tabular-nums">
                        {metrics.overdue}
                      </span>
                    )}
                  </button>
                  {isTeamView && (
                    <button
                      type="button"
                      onClick={() => setAttentionTab('missing')}
                      className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                        effectiveAttentionTab === 'missing'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      <span>Missing</span>
                      {missingTodayUsers.length > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 text-[9px] font-extrabold tabular-nums">
                          {missingTodayUsers.length}
                        </span>
                      )}
                    </button>
                  )}
                </div>

                {effectiveAttentionTab === 'blockers' && (
                  <div className="space-y-2.5 max-h-[22rem] overflow-y-auto pr-1">
                    {activeBlockersList.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-8 text-center">
                        <CheckCircle className="w-8 h-8 text-emerald-500 mb-2" />
                        <p className="text-xs font-bold text-slate-700">All paths clear!</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          No active blockers in daily reports.
                        </p>
                      </div>
                    ) : (
                      activeBlockersList.map((blocker) => {
                        const parsedDate = parseSafeDate(blocker.date, true);
                        return (
                          <div
                            key={blocker.id}
                            className="p-3 bg-rose-50/40 border border-rose-100 rounded-xl space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-6 h-6 rounded-full bg-white border border-rose-200 flex items-center justify-center text-[9px] font-black text-rose-700 uppercase shrink-0">
                                  {blocker.reporter.slice(0, 2)}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-[11px] font-bold text-slate-900 truncate leading-none">
                                    {blocker.reporter}
                                  </p>
                                  <p className="text-[10px] text-slate-500 mt-0.5">
                                    {parsedDate ? format(parsedDate, 'MMM dd') : blocker.date}
                                  </p>
                                </div>
                              </div>
                              <span className="text-[9px] uppercase font-extrabold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 shrink-0">
                                Blocker
                              </span>
                            </div>
                            <p className="text-xs text-slate-700 leading-relaxed bg-white p-2.5 rounded-lg border border-rose-100/80">
                              {blocker.text}
                            </p>
                            {(isAdmin || blocker.uid === profile?.uid) && (
                              <button
                                type="button"
                                onClick={() => handleMitigateBlocker(blocker.id)}
                                className="w-full py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/70 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                              >
                                <CheckCircle className="w-3 h-3" />
                                <span>Mark Resolved</span>
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {effectiveAttentionTab === 'tasks' && (
                  <div className="space-y-2 max-h-[22rem] overflow-y-auto pr-1">
                    {priorityTasks.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-8 text-center">
                        <CheckSquare className="w-8 h-8 text-emerald-500 mb-2" />
                        <p className="text-xs font-bold text-slate-700">All caught up!</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">No pending tasks ahead.</p>
                      </div>
                    ) : (
                      priorityTasks.map((task) => {
                        const due = parseSafeDate(task.dueDate, true);
                        const isOverdue = due ? isBefore(due, today) : false;
                        const assignee = isTeamView
                          ? users.find((u) => u.uid === task.assignedTo || u.id === task.assignedTo)
                          : null;
                        const firstName = assignee?.name
                          ? String(assignee.name).split(' ')[0]
                          : '';
                        return (
                          <button
                            key={task.id}
                            type="button"
                            onClick={() => navigate('/tasks')}
                            className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer group ${
                              isOverdue
                                ? 'bg-rose-50/40 border-rose-200/70 hover:border-rose-300'
                                : 'bg-slate-50/70 border-slate-200/70 hover:bg-white hover:border-[#2098D0]/50'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-bold text-slate-900 group-hover:text-[#2098D0] transition-colors line-clamp-1">
                                {task.title}
                              </p>
                              <ChevronRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-[#2098D0] shrink-0 mt-0.5" />
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-2">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                  task.status === 'In Progress'
                                    ? 'bg-sky-50 text-[#116b96] border border-sky-200/60'
                                    : 'bg-amber-50 text-amber-800 border border-amber-200/60'
                                }`}
                              >
                                {task.status}
                              </span>
                              <PriorityBadge priority={task.priority} className="text-[9px]" />
                              {firstName && (
                                <span className="text-[10px] font-semibold text-slate-500">
                                  · {firstName}
                                </span>
                              )}
                              {due && (
                                <span
                                  className={`ml-auto text-[10px] font-bold flex items-center gap-1 ${
                                    isOverdue ? 'text-rose-600' : 'text-slate-500'
                                  }`}
                                >
                                  <Calendar className="w-3 h-3" />
                                  {isOverdue ? 'Overdue' : format(due, 'MMM dd')}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                {isTeamView && effectiveAttentionTab === 'missing' && (
                  <div className="space-y-2 max-h-[22rem] overflow-y-auto pr-1">
                    {missingTodayUsers.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-8 text-center">
                        <CheckCircle className="w-8 h-8 text-emerald-500 mb-2" />
                        <p className="text-xs font-bold text-slate-700">100% Submitted!</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Every active engineer submitted today&apos;s report.
                        </p>
                      </div>
                    ) : (
                      missingTodayUsers.map((member) => {
                        const memberId = member.uid || member.id;
                        return (
                          <div
                            key={memberId}
                            className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-amber-50/40 border border-amber-100"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <UserAvatar user={member} sizeClass="w-8 h-8" textClass="text-xs" />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 truncate leading-none">
                                  {member.name || member.email}
                                </p>
                                <p className="text-[10px] font-medium text-amber-700 mt-1 flex items-center gap-1 truncate">
                                  <UserX className="w-3 h-3 shrink-0" />
                                  <span>{member.jobTitle || member.role || 'Engineer'}</span>
                                </p>
                              </div>
                            </div>
                            {memberId !== profile?.uid && (
                              <button
                                type="button"
                                onClick={() => handleOpenChat(memberId)}
                                className="p-1.5 bg-white hover:bg-sky-50 text-[#2098D0] border border-slate-200 hover:border-[#2098D0]/50 rounded-lg transition-colors cursor-pointer shrink-0"
                                title={`Remind ${member.name || 'teammate'}`}
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </motion.section>

              {/* Compact Team Online Presence */}
              {isTeamView && (
                <motion.section
                  variants={item}
                  className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2 mb-3.5">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-extrabold text-slate-900">Team Online</h3>
                      <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-full tabular-nums">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        {onlineUsersCount} Online
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('availability')}
                      className="text-[11px] font-bold text-[#2098D0] hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      <span>Full Board</span>
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {onlineRoster.map(({ user, lastSeenDate, isOnline }) => {
                      const uid = user.uid || user.id;
                      const selfUser = uid === profile?.uid;
                      const relativeTime = lastSeenDate
                        ? formatDistanceToNow(lastSeenDate, { addSuffix: true })
                        : 'Offline';

                      return (
                        <div
                          key={uid}
                          className="flex items-center justify-between bg-slate-50/70 hover:bg-slate-100/80 border border-slate-200/50 rounded-xl p-2 transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="relative shrink-0">
                              <UserAvatar user={user} sizeClass="w-8 h-8" textClass="text-xs" />
                              <span
                                className={`absolute -bottom-0.5 -right-0.5 block h-2.5 w-2.5 rounded-full ring-2 ring-white ${
                                  isOnline ? 'bg-emerald-500' : 'bg-slate-300'
                                }`}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <p className="text-xs font-bold text-slate-800 truncate leading-none">
                                  {user.name || user.email}
                                </p>
                                {selfUser && (
                                  <span className="text-[8px] font-extrabold text-[#116b96] bg-sky-50 px-1 py-0.2 rounded border border-sky-200/70 uppercase shrink-0">
                                    You
                                  </span>
                                )}
                              </div>
                              <p
                                className={`text-[10px] mt-0.5 ${
                                  isOnline
                                    ? 'text-emerald-600 font-bold'
                                    : 'text-slate-400 font-medium'
                                }`}
                              >
                                {isOnline ? 'Active now' : relativeTime}
                              </p>
                            </div>
                          </div>
                          {!selfUser && (
                            <button
                              type="button"
                              onClick={() => handleOpenChat(uid)}
                              className="p-1.5 text-[#2098D0] bg-white hover:bg-sky-50 border border-slate-200 hover:border-[#2098D0]/50 rounded-lg transition-colors cursor-pointer shrink-0"
                              title={`Chat with ${user.name || 'teammate'}`}
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </motion.section>
              )}
            </div>
          </div>

          {/* TIER 4: Secondary Analytics, Activity & Files (Compact 2-Column Strip) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Capacity & Quality Card */}
            <motion.section
              variants={item}
              className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  {bottomLeftTab === 'workload' ? (
                    <Users className="w-4 h-4 text-[#2098D0]" />
                  ) : (
                    <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                  )}
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {bottomLeftTab === 'workload'
                      ? isTeamView
                        ? 'Team Workload'
                        : 'My Recent Hours'
                      : 'Monthly Quality KPIs'}
                  </h3>
                </div>
                <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200/60">
                  <button
                    type="button"
                    onClick={() => setBottomLeftTab('workload')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                      bottomLeftTab === 'workload'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    Workload
                  </button>
                  <button
                    type="button"
                    onClick={() => setBottomLeftTab('kpis')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                      bottomLeftTab === 'kpis'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    Quality KPIs ({kpiData.length})
                  </button>
                </div>
              </div>

              {bottomLeftTab === 'workload' ? (
                isTeamView ? (
                  <ResourceUtilization data={resourceData} />
                ) : personalReportHistory.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <FileText className="w-8 h-8 text-slate-200 mb-2" />
                    <p className="text-xs font-bold text-slate-400">No logged reports yet.</p>
                  </div>
                ) : (
                  <div className="space-y-3 py-1">
                    {personalReportHistory.map((row) => {
                      const widthPct = Math.min(100, Math.round((row.hours / 10) * 100));
                      return (
                        <div key={row.dateStr} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-slate-700">{row.dateStr}</span>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-500 tabular-nums">
                                {row.hours} hrs
                              </span>
                              {row.score > 0 && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200/70 text-amber-700 text-[9px] font-extrabold tabular-nums">
                                  {row.score}/5
                                  <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#2098D0] transition-[width] duration-300"
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : kpiData.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center">
                  <Star className="w-8 h-8 text-slate-200 mb-2" />
                  <p className="text-xs font-bold text-slate-400">
                    No manager-rated reports this month yet.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {kpiData.map((kpi, idx) => (
                    <div
                      key={kpi.name}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-50/70 border border-slate-200/60"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="w-6 h-6 rounded-lg bg-[#0B1220] text-white text-[10px] font-black flex items-center justify-center shrink-0 tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-800 truncate leading-none">
                            {kpi.name}
                          </p>
                          <div className="flex items-center gap-2 mt-1.5">
                            <div className="flex-1 max-w-[120px] h-1.5 bg-slate-200 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-amber-400 rounded-full"
                                style={{ width: `${Math.min(100, (kpi.avgScore / 5) * 100)}%` }}
                              />
                            </div>
                            <span className="text-[10px] text-slate-400 font-medium tabular-nums">
                              {kpi.reportsRated} rated
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-base font-black text-slate-900 font-display tabular-nums">
                          {kpi.avgScore}
                        </span>
                        <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </motion.section>

            {/* Operations & Files Card */}
            <motion.section
              variants={item}
              className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  {bottomRightTab === 'activity' ? (
                    <Activity className="w-4 h-4 text-[#2098D0]" />
                  ) : (
                    <Folder className="w-4 h-4 text-emerald-600" />
                  )}
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {bottomRightTab === 'activity' ? 'Activity Feed' : 'Recent Team Files'}
                  </h3>
                </div>
                <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200/60">
                  <button
                    type="button"
                    onClick={() => setBottomRightTab('activity')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                      bottomRightTab === 'activity'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    Activity
                  </button>
                  <button
                    type="button"
                    onClick={() => setBottomRightTab('files')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                      bottomRightTab === 'files'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    Files ({recentFiles.length})
                  </button>
                </div>
              </div>

              {bottomRightTab === 'activity' ? (
                <ActivityLog maxItems={5} />
              ) : (
                <div className="space-y-2">
                  {recentFiles.length === 0 ? (
                    <div className="bg-slate-50 border border-slate-200/60 p-6 rounded-xl text-center">
                      <p className="text-xs text-slate-400 font-medium">No team files uploaded yet.</p>
                      <button
                        type="button"
                        onClick={() => navigate('/files')}
                        className="mt-2 text-xs font-bold text-[#2098D0] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        <span>Upload First File</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      {recentFiles.map((file) => {
                        const typeConfig = getFileTypeConfig(file.name, file.type);
                        const IconComp = typeConfig.Icon;
                        const uploader = users.find(
                          (u) => u.uid === file.uploadedBy || u.id === file.uploadedBy
                        );
                        const uploaderName = uploader?.name || uploader?.email || 'Team Member';
                        const uploadedDate = parseSafeDate(file.uploadedAt);

                        return (
                          <div
                            key={file.id}
                            className="flex items-center justify-between bg-slate-50/70 hover:bg-slate-100/80 border border-slate-200/50 rounded-xl p-2.5 transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div
                                className={`w-8 h-8 shrink-0 ${typeConfig.bgClass} rounded-lg flex items-center justify-center border ${typeConfig.borderClass}`}
                              >
                                <IconComp className={`w-3.5 h-3.5 ${typeConfig.colorClass}`} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-xs font-bold text-slate-900 truncate leading-snug">
                                    {file.name}
                                  </p>
                                  <span
                                    className={`px-1.5 py-0.2 text-[8px] font-extrabold rounded border ${typeConfig.badgeClass} shrink-0`}
                                  >
                                    {typeConfig.label}
                                  </span>
                                </div>
                                <p className="text-[10px] text-slate-400 font-medium mt-0.5 flex items-center gap-1.5 truncate">
                                  <span className="truncate">{uploaderName}</span>
                                  {uploadedDate && (
                                    <>
                                      <span>•</span>
                                      <span className="shrink-0">
                                        {formatDistanceToNow(uploadedDate, { addSuffix: true })}
                                      </span>
                                    </>
                                  )}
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
                              className="ml-2 p-1.5 text-slate-500 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200/80 rounded-lg transition-colors shrink-0"
                              title="Open / Download"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        );
                      })}
                      <div className="pt-1 text-right">
                        <button
                          type="button"
                          onClick={() => navigate('/files')}
                          className="text-[11px] font-bold text-[#2098D0] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <span>View All Files</span>
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </motion.section>
          </div>
        </div>
      ) : activeTab === 'availability' ? (
        <motion.div
          variants={container}
          initial="hidden"
          animate="show"
          className="space-y-8 animate-fade-in text-left"
        >
          <TeamAvailabilityFocus users={users} tasks={tasks} />
        </motion.div>
      ) : activeTab === 'calendar' ? (
        <div className="space-y-8 text-left">
          <Suspense
            fallback={
              <div className="py-12 text-center text-xs font-semibold text-slate-400">
                Loading calendar...
              </div>
            }
          >
            <ProjectCalendar
              tasks={tasks}
              products={products}
              phases={phases}
              users={users}
            />
          </Suspense>
        </div>
      ) : null}

      {/* Sticky Notes Slide-over Drawer */}
      <AnimatePresence>
        {isNotesOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-slate-900/20 backdrop-blur-sm z-40 transition-opacity"
              onClick={() => setIsNotesOpen(false)}
            />
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="fixed inset-y-0 right-0 z-50 w-full md:w-[28rem] bg-[#f8fafc] shadow-2xl border-l border-slate-200 flex flex-col"
            >
              <div className="p-5 bg-white border-b border-slate-100 flex justify-between items-center z-10 sticky top-0 shadow-sm">
                <h2 className="text-lg font-black text-slate-800 flex items-center gap-2">
                  <StickyNote className="w-5 h-5 text-amber-500" /> My Workspace Notes
                </h2>
                <button
                  type="button"
                  onClick={() => setIsNotesOpen(false)}
                  className="p-2 bg-slate-50 hover:bg-slate-100 text-slate-500 rounded-full transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                <button
                  type="button"
                  onClick={handleAddNote}
                  className="w-full py-3.5 border-2 border-dashed border-slate-300 text-slate-500 rounded-2xl hover:border-amber-400 hover:text-amber-600 hover:bg-amber-50/50 transition-all font-bold flex items-center justify-center gap-2 group cursor-pointer text-xs"
                >
                  <div className="bg-white p-1.5 rounded-full shadow-2xs group-hover:scale-110 transition-transform">
                    <Plus className="w-4 h-4 text-amber-500" />
                  </div>
                  Add a Sticky Note
                </button>

                <div className="columns-1 gap-5 space-y-5">
                  <AnimatePresence>
                    {[...stickyNotes]
                      .sort(
                        (a, b) =>
                          (parseSafeDate(b.createdAt)?.getTime() || 0) -
                          (parseSafeDate(a.createdAt)?.getTime() || 0)
                      )
                      .map((note) => (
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

      <Suspense fallback={null}>
        <QuickNotesFAB />
      </Suspense>
    </motion.div>
  );
}

function StickyNoteCard({
  note,
  onUpdateText,
  onUpdateColor,
  onDelete,
}: {
  note: any;
  onUpdateText: (id: string, t: string) => void;
  onUpdateColor: (id: string, c: string) => void;
  onDelete: (id: string) => void;
}) {
  const [localText, setLocalText] = useState(note.text);
  useEffect(() => {
    setLocalText(note.text);
  }, [note.text]);

  const NOTE_COLORS = [
    {
      id: 'yellow',
      bg: 'bg-yellow-200/90',
      border: 'border-yellow-300/50',
      text: 'text-yellow-900',
      placeholder: 'placeholder-yellow-700/40',
      btnActive: 'border-yellow-500',
      btnBg: 'bg-yellow-400',
    },
    {
      id: 'pink',
      bg: 'bg-pink-200/90',
      border: 'border-pink-300/50',
      text: 'text-pink-900',
      placeholder: 'placeholder-pink-700/40',
      btnActive: 'border-pink-500',
      btnBg: 'bg-pink-400',
    },
    {
      id: 'blue',
      bg: 'bg-blue-200/90',
      border: 'border-blue-300/50',
      text: 'text-blue-900',
      placeholder: 'placeholder-blue-700/40',
      btnActive: 'border-blue-500',
      btnBg: 'bg-blue-400',
    },
    {
      id: 'green',
      bg: 'bg-green-200/90',
      border: 'border-green-300/50',
      text: 'text-green-900',
      placeholder: 'placeholder-green-700/40',
      btnActive: 'border-green-500',
      btnBg: 'bg-green-400',
    },
    {
      id: 'purple',
      bg: 'bg-purple-200/90',
      border: 'border-purple-300/50',
      text: 'text-purple-900',
      placeholder: 'placeholder-purple-700/40',
      btnActive: 'border-purple-500',
      btnBg: 'bg-purple-400',
    },
  ];

  const config = NOTE_COLORS.find((c) => c.id === note.color) || NOTE_COLORS[0];

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.85 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.85 }}
      className={`relative p-4.5 rounded-2xl border backdrop-blur-sm ${config.bg} ${config.border} shadow-sm group break-inside-avoid`}
    >
      <textarea
        value={localText}
        onChange={(e) => setLocalText(e.target.value)}
        onBlur={() => {
          if (localText !== note.text) onUpdateText(note.id, localText);
        }}
        className={`w-full bg-transparent resize-none outline-none font-medium text-xs leading-relaxed ${config.placeholder} ${config.text}`}
        placeholder="Write down your thoughts..."
        rows={4}
      />
      <div className="flex justify-between items-end mt-2 pt-2 border-t border-black/5 opacity-0 group-hover:opacity-100 transition-opacity">
        <div className="flex gap-1.5 flex-wrap">
          {NOTE_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onUpdateColor(note.id, c.id)}
              className={`w-3.5 h-3.5 rounded-full ${c.btnBg} border-2 ${
                note.color === c.id ? c.btnActive : 'border-transparent'
              } hover:scale-110 transition-transform cursor-pointer`}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => onDelete(note.id)}
          className="text-black/30 hover:text-red-600 transition-colors bg-white/40 p-1.5 rounded-lg shrink-0 ml-2 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </motion.div>
  );
}
