import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Award,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  FileText,
  MessageSquare,
  AlertTriangle,
  Star,
  ArrowRight,
  Plus,
  Trophy,
  Flame,
  Hash,
} from 'lucide-react';
import { format, formatDistanceToNow } from 'date-fns';
import { useAuth } from '../../contexts/AuthContext';
import { useAppData } from '../../contexts/AppDataContext';
import { useChatUnread } from '../../hooks/useChatUnread';
import { matchesUserRecord } from '../../utils/userHelpers';
import { isDmThreadId, LAB_FEED_THREAD_ID } from '../../lib/chatHelpers';
import { PRIMARY_ADMIN_EMAIL } from '../../constants/auth';
import UserAvatar from '../ui/UserAvatar';

function getCairoTodayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
}

/**
 * Generates Egyptian workdays (Sun-Thu; excludes Fri=5 and Sat=6) for the current month up to today.
 */
function getCurrentMonthWorkdays(todayKey: string): {
  monthLabel: string;
  monthPrefix: string;
  workdaysUpToToday: string[];
  allMonthWorkdays: string[];
} {
  const [yStr, mStr, dStr] = todayKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  const todayDay = Number(dStr);
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthPrefix = `${yStr}-${mStr}`;
  const monthLabel = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
  }).format(new Date(year, month - 1, 1));

  const workdaysUpToToday: string[] = [];
  const allMonthWorkdays: string[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dt = new Date(year, month - 1, day);
    const dow = dt.getDay(); // 0=Sun .. 5=Fri, 6=Sat
    if (dow === 5 || dow === 6) continue;
    const key = `${monthPrefix}-${String(day).padStart(2, '0')}`;
    allMonthWorkdays.push(key);
    if (day <= todayDay) {
      workdaysUpToToday.push(key);
    }
  }

  return { monthLabel, monthPrefix, workdaysUpToToday, allMonthWorkdays };
}

function getReportDateKey(r: any): string {
  if (typeof r?.date === 'string' && r.date.length >= 10) return r.date.slice(0, 10);
  if (typeof r?.createdAt === 'string' && r.createdAt.length >= 10) return r.createdAt.slice(0, 10);
  return '';
}

function getReportHours(r: any): number {
  const raw = r?.hoursWorked ?? r?.hoursSpent ?? r?.hours ?? 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 24 ? n : 0;
}

function safeDistance(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return formatDistanceToNow(d, { addSuffix: true });
  } catch {
    return '';
  }
}

interface EngineerPersonalDashboardProps {
  onSwitchToTeamView?: () => void;
  showAdminToggle?: boolean;
}

export default function EngineerPersonalDashboard({
  onSwitchToTeamView,
  showAdminToggle = false,
}: EngineerPersonalDashboardProps) {
  const navigate = useNavigate();
  const { profile, user } = useAuth();
  const { tasks, products, phases, users, dailyReports } = useAppData();

  const myUid = profile?.uid || user?.uid || '';
  const myUserRecord = useMemo(() => {
    if (!profile) return null;
    return (
      users.find(
        (u: any) =>
          matchesUserRecord(u, profile.uid) ||
          (profile.email && matchesUserRecord(u, profile.email))
      ) || profile
    );
  }, [users, profile]);

  const isMyRecord = (uid?: string | null): boolean => {
    if (!uid || !profile) return false;
    if (uid === profile.uid || (profile.legacyUid && uid === profile.legacyUid)) return true;
    return matchesUserRecord(myUserRecord, uid);
  };

  const { totalUnread, messagesNeedingReply } = useChatUnread(myUid);

  const todayKey = useMemo(() => getCairoTodayKey(), []);
  const { monthLabel, monthPrefix, workdaysUpToToday, allMonthWorkdays } = useMemo(
    () => getCurrentMonthWorkdays(todayKey),
    [todayKey]
  );

  // 1. My Tasks (active priority queue + completion stats)
  const { myTasks, myCompletedCount, myCompletionRate, priorityTasks } = useMemo(() => {
    const mine = tasks.filter((t: any) => isMyRecord(t.assignedTo));
    const completed = mine.filter((t: any) => t.status === 'Completed');
    const open = mine.filter((t: any) => t.status !== 'Completed');

    const urgencyScore = (t: any): number => {
      let s = 0;
      if (t.status === 'Blocked') s += 1000;
      if (t.dueDate && t.dueDate < todayKey) s += 500;
      if (t.priority === 'Critical') s += 200;
      else if (t.priority === 'High') s += 120;
      else if (t.priority === 'Medium') s += 50;
      if (t.status === 'In Progress') s += 40;
      return s;
    };

    const sortedOpen = [...open].sort((a, b) => {
      const diff = urgencyScore(b) - urgencyScore(a);
      if (diff !== 0) return diff;
      return String(a.dueDate || '9999-99-99').localeCompare(String(b.dueDate || '9999-99-99'));
    });

    return {
      myTasks: mine,
      myCompletedCount: completed.length,
      myCompletionRate: mine.length > 0 ? Math.round((completed.length / mine.length) * 100) : 0,
      priorityTasks: sortedOpen,
    };
  }, [tasks, myUserRecord, profile, todayKey]);

  // 2. My Reports, Monthly Attendance, Hours, Missed Reports & Manager Feedback
  const {
    myReports,
    avgManagerRating,
    ratedCount,
    approvedCount,
    needsRevisionCount,
    monthAttendedDays,
    monthTotalHours,
    missedDates,
    submittedToday,
    feedbackItems,
  } = useMemo(() => {
    const mine = dailyReports
      .filter((r: any) => isMyRecord(r.uid || r.userId))
      .sort((a: any, b: any) => getReportDateKey(b).localeCompare(getReportDateKey(a)));

    const rated = mine.filter(
      (r: any) => r.managerScore !== undefined && r.managerScore !== null && Number(r.managerScore) > 0
    );
    const avg =
      rated.length > 0
        ? Math.round((rated.reduce((acc: number, r: any) => acc + Number(r.managerScore), 0) / rated.length) * 10) / 10
        : null;

    const approved = mine.filter((r: any) => r.reviewStatus === 'Approved').length;
    const needsRev = mine.filter((r: any) => r.reviewStatus === 'Needs Revision').length;

    // Current month attendance & hours
    const monthReports = mine.filter((r: any) => getReportDateKey(r).startsWith(monthPrefix));
    const attendedSet = new Set<string>();
    let hoursSum = 0;
    for (const r of monthReports) {
      const dk = getReportDateKey(r);
      if (dk) attendedSet.add(dk);
      hoursSum += getReportHours(r);
    }

    // Only count missed workdays strictly after the engineer's first report date (so new hires aren't penalized for days before joining)
    const firstReportDate = mine.length > 0 ? getReportDateKey(mine[mine.length - 1]) : todayKey;
    const effectiveStart = firstReportDate && firstReportDate > `${monthPrefix}-01` ? firstReportDate : `${monthPrefix}-01`;
    const missed = workdaysUpToToday.filter(
      (d) => d >= effectiveStart && !attendedSet.has(d)
    );

    // Feedback / comments on previous reports
    const feedback = mine
      .map((r: any) => {
        const comments = Array.isArray(r.comments) ? r.comments : [];
        const replies = Array.isArray(r.replies) ? r.replies : [];
        const allNotes = [
          ...comments.map((c: any) => ({
            id: c.id || Math.random().toString(),
            author: c.name || 'Management',
            text: c.text || '',
            createdAt: c.createdAt || r.reviewedAt || '',
          })),
          ...replies.map((rep: any) => ({
            id: rep.id || Math.random().toString(),
            author: rep.authorName || 'Management',
            text: rep.text || '',
            createdAt: rep.createdAt || r.reviewedAt || '',
          })),
        ].filter((n) => n.text.trim().length > 0);

        const latestNote = allNotes[allNotes.length - 1] || null;
        if (!latestNote && r.reviewStatus !== 'Needs Revision') return null;
        return {
          reportId: r.id,
          date: getReportDateKey(r),
          reviewStatus: r.reviewStatus || 'Pending',
          managerScore: Number(r.managerScore) || 0,
          note: latestNote,
          totalNotes: allNotes.length,
        };
      })
      .filter(Boolean)
      .slice(0, 6) as Array<{
        reportId: string;
        date: string;
        reviewStatus: string;
        managerScore: number;
        note: { id: string; author: string; text: string; createdAt: string } | null;
        totalNotes: number;
      }>;

    return {
      myReports: mine,
      avgManagerRating: avg,
      ratedCount: rated.length,
      approvedCount: approved,
      needsRevisionCount: needsRev,
      monthAttendedDays: attendedSet,
      monthTotalHours: Math.round(hoursSum * 10) / 10,
      missedDates: missed,
      submittedToday: attendedSet.has(todayKey),
      feedbackItems: feedback,
    };
  }, [dailyReports, myUserRecord, profile, monthPrefix, workdaysUpToToday, todayKey]);

  // 3. Team Performance Leaderboard (transparent numeric ranking across active engineers)
  const { leaderboard, myRank, myScore } = useMemo(() => {
    const activeEngineers = users.filter((u: any) => {
      if (!u || u.isBlocked) return false;
      const role = String(u.role || '').trim().toLowerCase();
      const email = String(u.email || '').trim().toLowerCase();
      if (role === 'admin') return false;
      if (email === PRIMARY_ADMIN_EMAIL.toLowerCase()) return false;
      if (email === 'design@smartpyramids.lab') return false;
      return Boolean(u.name || u.email);
    });

    const expectedDays = Math.max(1, workdaysUpToToday.length);

    const scored = activeEngineers.map((eng: any) => {
      const engTasks = tasks.filter((t: any) => matchesUserRecord(eng, t.assignedTo));
      const engDone = engTasks.filter((t: any) => t.status === 'Completed').length;
      const taskRate = engTasks.length > 0 ? (engDone / engTasks.length) * 100 : 50;

      const engReports = dailyReports.filter((r: any) => matchesUserRecord(eng, r.uid || r.userId));
      const engRated = engReports.filter(
        (r: any) => r.managerScore !== undefined && r.managerScore !== null && Number(r.managerScore) > 0
      );
      const ratingPct =
        engRated.length > 0
          ? (engRated.reduce((s: number, r: any) => s + Number(r.managerScore), 0) / engRated.length / 5) * 100
          : 70;

      const engMonthDays = new Set(
        engReports
          .map((r: any) => getReportDateKey(r))
          .filter((d: string) => d.startsWith(monthPrefix))
      ).size;
      const attendancePct = Math.min(100, (engMonthDays / expectedDays) * 100);

      // Composite Score: 40% Task Completion + 35% Manager Rating + 25% Monthly Attendance
      const composite = Math.round(taskRate * 0.4 + ratingPct * 0.35 + attendancePct * 0.25);

      return {
        uid: eng.uid || eng.id,
        user: eng,
        name: eng.name || eng.email,
        role: eng.role || 'Engineer',
        taskRate: Math.round(taskRate),
        avgRating:
          engRated.length > 0
            ? Math.round((engRated.reduce((s: number, r: any) => s + Number(r.managerScore), 0) / engRated.length) * 10) / 10
            : null,
        monthDays: engMonthDays,
        score: composite,
        isMe: matchesUserRecord(eng, myUid) || (profile?.email && matchesUserRecord(eng, profile.email)),
      };
    });

    scored.sort((a, b) => b.score - a.score || b.monthDays - a.monthDays);
    const idx = scored.findIndex((s) => s.isMe);

    return {
      leaderboard: scored,
      myRank: idx >= 0 ? idx + 1 : null,
      myScore: idx >= 0 ? scored[idx].score : null,
    };
  }, [users, tasks, dailyReports, workdaysUpToToday, monthPrefix, myUid, profile?.email]);

  const getProductNameForTask = (task: any): string => {
    const phase = phases.find((p: any) => p.id === task.phaseId);
    const prodId = phase?.productId || task.productId;
    const prod = products.find((p: any) => p.id === prodId);
    return prod?.name || '';
  };

  return (
    <div className="space-y-6 pb-10 max-w-7xl mx-auto">
      {/* Top Hero Banner: Engineer Identity, Live Rank & Primary CTAs */}
      <section className="rounded-3xl bg-[#070D19] text-white p-5 sm:p-6 border border-slate-800 shadow-xl relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_85%_15%,rgba(32,152,208,0.22),transparent_45%)]" />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="ring-2 ring-[#2098D0]/60 rounded-full shrink-0">
              <UserAvatar user={myUserRecord || profile || { name: 'Engineer' }} sizeClass="w-14 h-14" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white truncate">
                  Welcome, {profile?.name || 'Engineer'}
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-[#2098D0]/20 text-[#5CC2F2] border border-[#2098D0]/40">
                  {profile?.role || 'Engineer'}
                </span>
                {myRank !== null && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-500/20 text-amber-300 border border-amber-400/30">
                    <Trophy className="w-3 h-3" />
                    <span>
                      Rank #{myRank} / {leaderboard.length} ({myScore} pts)
                    </span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 mt-1">
                {monthLabel} •{' '}
                {submittedToday ? (
                  <span className="text-emerald-400 font-bold">Today&apos;s report submitted ✓</span>
                ) : (
                  <span className="text-amber-300 font-bold">Today&apos;s daily report is still pending</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {showAdminToggle && onSwitchToTeamView && (
              <button
                type="button"
                onClick={onSwitchToTeamView}
                className="px-3.5 py-2.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-white border border-white/15 cursor-pointer transition-colors"
              >
                Switch to Admin Executive View
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate(`/reports?openComposer=1&date=${todayKey}`)}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer shadow-sm ${
                submittedToday
                  ? 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                  : 'bg-[#2098D0] hover:bg-[#1982B3] text-white'
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>{submittedToday ? 'New Report' : "Submit Today's Report"}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/chat')}
              className="relative inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition-colors cursor-pointer"
            >
              <MessageSquare className="w-4 h-4 text-[#5CC2F2]" />
              <span>Team Chat</span>
              {totalUnread > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black leading-none">
                  {totalUnread}
                </span>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* 4 Core Personal Performance KPIs */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              Task Completion
            </span>
            <CheckSquare className="w-4 h-4 text-[#2098D0]" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {myCompletionRate}%
            </span>
            <span className="text-xs font-semibold text-slate-400">
              {myCompletedCount}/{myTasks.length} done
            </span>
          </div>
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#2098D0] rounded-full transition-all duration-500"
              style={{ width: `${myCompletionRate}%` }}
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              Manager Rating
            </span>
            <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {avgManagerRating !== null ? `${avgManagerRating}/5` : '—'}
            </span>
            <span className="text-xs font-semibold text-slate-400">
              {ratedCount} rated
            </span>
          </div>
          <p className="text-[11px] font-semibold text-slate-500">
            {approvedCount} Approved
            {needsRevisionCount > 0 && (
              <span className="text-rose-600 font-bold"> • {needsRevisionCount} Needs Revision</span>
            )}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              Monthly Attendance
            </span>
            <Clock className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {monthAttendedDays.size}d
            </span>
            <span className="text-sm font-extrabold text-[#116b96] tabular-nums">
              {monthTotalHours}h
            </span>
          </div>
          <p className="text-[11px] font-semibold text-slate-500">
            {monthAttendedDays.size > 0
              ? `Avg ${(monthTotalHours / monthAttendedDays.size).toFixed(1)}h / day in ${monthLabel.split(' ')[0]}`
              : `No logs yet in ${monthLabel.split(' ')[0]}`}
          </p>
        </div>

        <div
          className={`rounded-2xl border p-4 shadow-2xs space-y-2 ${
            missedDates.length > 0
              ? 'bg-rose-50/60 border-rose-200'
              : 'bg-emerald-50/50 border-emerald-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
              Missed Reports
            </span>
            <Calendar className={`w-4 h-4 ${missedDates.length > 0 ? 'text-rose-600' : 'text-emerald-600'}`} />
          </div>
          <div className="flex items-baseline gap-2">
            <span className={`text-2xl font-extrabold tabular-nums ${missedDates.length > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              {missedDates.length}
            </span>
            <span className="text-xs font-semibold text-slate-500">
              this month
            </span>
          </div>
          <p className="text-[11px] font-semibold text-slate-600">
            {missedDates.length === 0 ? 'Perfect streak this month! 🔥' : 'Click a missed date below to fill'}
          </p>
        </div>
      </section>

      {/* Main 2-Column Workspace Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (7 Cols): Priority Tasks + Manager Feedback + Monthly Attendance */}
        <div className="xl:col-span-7 space-y-6">
          {/* 1. Tasks To Work On Now */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#2098D0]" />
                  <span>My Priority Tasks To Work On ({priorityTasks.length})</span>
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Ordered by blockers, overdue dates, and priority
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/tasks')}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#116b96] hover:underline cursor-pointer"
              >
                <span>Open Board</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {priorityTasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                All your assigned tasks are completed! 🎉
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {priorityTasks.slice(0, 7).map((task: any) => {
                  const isOverdue = Boolean(task.dueDate && task.dueDate < todayKey);
                  const prodName = getProductNameForTask(task);
                  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
                  const subDone = subtasks.filter((s: any) => s.done).length;

                  return (
                    <li
                      key={task.id}
                      onClick={() => navigate(`/tasks?taskId=${encodeURIComponent(task.id)}`)}
                      className="px-5 py-3.5 hover:bg-slate-50/80 transition-colors cursor-pointer flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs sm:text-sm font-bold text-slate-900">
                            {task.title}
                          </span>
                          {task.status === 'Blocked' && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-extrabold uppercase">
                              Blocked
                            </span>
                          )}
                          {isOverdue && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-extrabold uppercase">
                              Overdue
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          {prodName && (
                            <span className="px-2 py-0.5 rounded-md bg-sky-50 text-[#116b96] font-bold text-[10px]">
                              {prodName}
                            </span>
                          )}
                          <span className="font-semibold">{task.status || 'Pending'}</span>
                          <span>•</span>
                          <span
                            className={`font-bold ${
                              task.priority === 'Critical' || task.priority === 'High'
                                ? 'text-rose-600'
                                : 'text-slate-500'
                            }`}
                          >
                            {task.priority || 'Medium'}
                          </span>
                          {task.dueDate && (
                            <>
                              <span>•</span>
                              <span className={isOverdue ? 'text-rose-600 font-bold' : ''}>
                                Due {task.dueDate}
                              </span>
                            </>
                          )}
                          {subtasks.length > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">
                              ✓ {subDone}/{subtasks.length}
                            </span>
                          )}
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-300 shrink-0 mt-1" />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 2. Manager Feedback & Comments on Previous Reports */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-amber-500" />
                  <span>Manager Notes on My Previous Reports</span>
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Latest reviews, feedback comments, and ratings on your daily reports
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/reports')}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#116b96] hover:underline cursor-pointer"
              >
                <span>My Reports ({myReports.length})</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {feedbackItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No manager comments on your reports yet.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {feedbackItems.map((fb) => (
                  <li
                    key={fb.reportId}
                    onClick={() => navigate('/reports')}
                    className="px-5 py-3.5 hover:bg-slate-50/70 transition-colors cursor-pointer space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold text-slate-800">{fb.date}</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase border ${
                            fb.reviewStatus === 'Approved'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : fb.reviewStatus === 'Needs Revision'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-sky-50 text-[#116b96] border-sky-200'
                          }`}
                        >
                          {fb.reviewStatus}
                        </span>
                      </div>
                      {fb.managerScore > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-xs font-extrabold text-amber-500">
                          <Star className="w-3.5 h-3.5 fill-current" />
                          <span>{fb.managerScore}/5</span>
                        </span>
                      )}
                    </div>
                    {fb.note ? (
                      <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 border border-slate-200/60 rounded-xl px-3 py-2">
                        <span className="font-bold text-slate-900">{fb.note.author}: </span>
                        {fb.note.text}
                      </p>
                    ) : (
                      <p className="text-xs text-rose-600 font-semibold">
                        Marked as Needs Revision — please review and update this report.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 3. Monthly Attendance & Missed Reports Calendar Strip */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-600" />
                  <span>{monthLabel} Attendance &amp; Missed Reports</span>
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Sun–Thu workdays • {monthAttendedDays.size} attended ({monthTotalHours}h) • {missedDates.length} missed
                </p>
              </div>
              <div className="flex items-center gap-3 text-[10px] font-bold text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Logged
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> Missed
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {allMonthWorkdays.map((dateKey) => {
                const dayNum = dateKey.slice(8, 10);
                const isFuture = dateKey > todayKey;
                const isAttended = monthAttendedDays.has(dateKey);
                const isMissed = missedDates.includes(dateKey);

                return (
                  <button
                    key={dateKey}
                    type="button"
                    disabled={isFuture}
                    onClick={() => {
                      if (isMissed) {
                        navigate(`/reports?openComposer=1&date=${dateKey}`);
                      } else {
                        navigate(`/reports?startDate=${dateKey}&endDate=${dateKey}`);
                      }
                    }}
                    title={
                      isAttended
                        ? `${dateKey}: Report submitted`
                        : isMissed
                          ? `${dateKey}: Missed — click to submit`
                          : `${dateKey}: Upcoming`
                    }
                    className={`w-9 h-9 rounded-xl text-xs font-extrabold border flex items-center justify-center transition-all ${
                      isAttended
                        ? 'bg-emerald-500 text-white border-emerald-500 cursor-pointer hover:bg-emerald-600'
                        : isMissed
                          ? 'bg-rose-50 text-rose-700 border-rose-300 cursor-pointer hover:bg-rose-100'
                          : 'bg-slate-50 text-slate-400 border-slate-200 cursor-default'
                    }`}
                  >
                    {dayNum}
                  </button>
                );
              })}
            </div>

            {missedDates.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200/80 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-rose-800">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>
                    <strong>{missedDates.length} missed report(s):</strong>{' '}
                    {missedDates.slice(-4).join(', ')}
                    {missedDates.length > 4 ? ` (+${missedDates.length - 4} more)` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/reports?openComposer=1&date=${missedDates[missedDates.length - 1]}`)}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  Submit Latest Missing
                </button>
              </div>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN (5 Cols): Chat Messages Needing Reply + Team Performance Ranking */}
        <div className="xl:col-span-5 space-y-6">
          {/* 4. Chat Messages Needing Reply */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-[#2098D0]" />
                  <span>Chat Messages Needing Reply</span>
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Unread DMs &amp; @mentions waiting for your response
                </p>
              </div>
              {messagesNeedingReply.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold">
                  {messagesNeedingReply.length}
                </span>
              )}
            </div>

            {messagesNeedingReply.length === 0 ? (
              <div className="p-7 text-center space-y-2">
                <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
                <p className="text-xs font-semibold text-slate-600">All caught up on Team Chat!</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {messagesNeedingReply.map((msg) => {
                  const sender = users.find((u: any) => matchesUserRecord(u, msg.createdBy));
                  const isDm = isDmThreadId(msg.threadId);
                  return (
                    <li
                      key={msg.id}
                      onClick={() =>
                        navigate(`/chat?thread=${encodeURIComponent(msg.threadId)}&msgId=${encodeURIComponent(msg.id)}`)
                      }
                      className="px-5 py-3.5 hover:bg-sky-50/50 transition-colors cursor-pointer flex items-start gap-3"
                    >
                      <UserAvatar user={sender || { name: 'Teammate' }} sizeClass="w-8 h-8" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {sender?.name || 'Teammate'}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {safeDistance(msg.createdAt)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span
                            className={`inline-flex items-center gap-0.5 text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                              isDm
                                ? 'bg-indigo-50 text-indigo-700'
                                : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {isDm ? 'Direct Msg' : <><Hash className="w-2.5 h-2.5" /> Mention</>}
                          </span>
                          <p className="text-xs text-slate-600 truncate">{msg.text}</p>
                        </div>
                      </div>
                      <span className="px-2 py-1 rounded-lg bg-[#2098D0]/10 text-[#116b96] text-[10px] font-extrabold shrink-0 self-center">
                        Reply
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 5. Live Team Performance Ranking */}
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-500" />
                  <span>Team Performance Ranking</span>
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Score: 40% Tasks • 35% Manager Rating • 25% Attendance
                </p>
              </div>
              {myRank !== null && (
                <span className="px-2.5 py-1 rounded-xl bg-[#070D19] text-[#5CC2F2] text-xs font-extrabold">
                  #{myRank}
                </span>
              )}
            </div>

            <ul className="divide-y divide-slate-100">
              {leaderboard.map((row, index) => {
                const rank = index + 1;
                const medal =
                  rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
                return (
                  <li
                    key={row.uid}
                    className={`px-5 py-3 flex items-center justify-between gap-3 ${
                      row.isMe ? 'bg-sky-50/80 border-l-4 border-l-[#2098D0]' : ''
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-6 text-center text-xs font-black text-slate-600 shrink-0">
                        {medal}
                      </span>
                      <UserAvatar user={row.user} sizeClass="w-7 h-7" />
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-slate-900 truncate flex items-center gap-1.5">
                          <span>{row.name}</span>
                          {row.isMe && (
                            <span className="px-1.5 py-0.5 rounded bg-[#2098D0] text-white text-[9px] font-black uppercase">
                              You
                            </span>
                          )}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {row.taskRate}% tasks • {row.avgRating ? `${row.avgRating}★` : '—'} • {row.monthDays}d logged
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden hidden sm:block">
                        <div
                          className={`h-full rounded-full ${
                            rank === 1 ? 'bg-amber-400' : row.isMe ? 'bg-[#2098D0]' : 'bg-slate-400'
                          }`}
                          style={{ width: `${row.score}%` }}
                        />
                      </div>
                      <span className="text-xs font-extrabold text-slate-900 tabular-nums w-11 text-right">
                        {row.score} pt
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
