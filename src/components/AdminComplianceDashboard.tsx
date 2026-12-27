import React, { useState, useEffect, useMemo } from 'react';
import { doc, updateDoc, collection, addDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, logActivity } from '../firebase';
import { useAuth, Role } from '../contexts/AuthContext';
import { Task } from '../types';
import {
  Shield,
  Clock,
  Users,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Bell,
  Send,
  Download,
  Search,
  Filter,
  Globe,
  Sun,
  Moon,
  Sparkles,
  ArrowUpDown,
  RefreshCw,
  MessageSquare,
  Wrench,
  Cpu,
  Cloud,
  Palette,
  Check,
  ChevronRight,
  TrendingUp,
  AlertCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { TIMEZONE_OPTIONS } from '../constants/timezones';
import { downloadCSVFile } from '../utils/csvExport';
import { isPrimaryAdmin } from '../constants/auth';

export { TIMEZONE_OPTIONS };

export type ComplianceTier = 'compliant' | 'warning' | 'overdue';

interface MemberComplianceInfo {
  user: any;
  timezone: string;
  localTimeStr: string;
  localHour: number;
  inShift: boolean;
  near9Pm: boolean;
  minutesUntil9Pm: number;
  lastActiveDate: Date | null;
  hoursElapsed: number | null;
  tier: ComplianceTier;
  tierLabel: string;
}

interface AdminComplianceDashboardProps {
  users: any[];
  tasks?: Task[];
}

export default function AdminComplianceDashboard({ users, tasks = [] }: AdminComplianceDashboardProps) {
  const { profile, isAdmin } = useAuth();
  const navigate = useNavigate();

  const [currentTime, setCurrentTime] = useState(new Date());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRole, setSelectedRole] = useState<string>('all');
  const [selectedTier, setSelectedTier] = useState<string>('all');
  const [selectedTimezoneFilter, setSelectedTimezoneFilter] = useState<string>('all');
  const [isNudgingAll, setIsNudgingAll] = useState(false);
  const [nudgingUserIds, setNudgingUserIds] = useState<Record<string, boolean>>({});
  const [verifyingUserIds, setVerifyingUserIds] = useState<Record<string, boolean>>({});

  // Real-time second ticker for precision live clocks across timezones
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Compute compliance and timezone data for every member
  const membersCompliance = useMemo<MemberComplianceInfo[]>(() => {
    return users.map((user) => {
      const tz = user.timezone || 'Africa/Cairo';

      // 1. Timezone clock calculation
      let localTimeStr = '--:--:--';
      let localHour = 12;
      let inShift = true;
      let near9Pm = false;
      let minutesUntil9Pm = 0;

      try {
        localTimeStr = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true
        }).format(currentTime);

        const hourParts = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          hour: 'numeric',
          minute: 'numeric',
          hour12: false
        }).formatToParts(currentTime);

        const h = parseInt(hourParts.find((p) => p.type === 'hour')?.value || '12', 10);
        const m = parseInt(hourParts.find((p) => p.type === 'minute')?.value || '0', 10);
        localHour = h;
        inShift = h >= 9 && h < 21;
        near9Pm = h === 20 || h === 21;

        if (h < 21) {
          minutesUntil9Pm = (20 - h) * 60 + (60 - m);
        } else {
          minutesUntil9Pm = (24 - h + 20) * 60 + (60 - m);
        }
      } catch (err) {
        localTimeStr = currentTime.toLocaleTimeString();
      }

      // 2. Activity / Check-in compliance SLA calculation
      // Evaluate latest of lastCheckIn, lastSeen, or createdAt
      const rawDate = user.lastCheckIn || user.lastSeen || user.updatedAt || user.createdAt;
      let lastActiveDate: Date | null = null;
      let hoursElapsed: number | null = null;
      let tier: ComplianceTier = 'overdue';
      let tierLabel = 'Overdue (>48h)';

      if (rawDate) {
        const d = new Date(rawDate);
        if (!isNaN(d.getTime())) {
          lastActiveDate = d;
          hoursElapsed = (currentTime.getTime() - d.getTime()) / (1000 * 60 * 60);

          if (hoursElapsed <= 24) {
            tier = 'compliant';
            tierLabel = 'Compliant (<24h)';
          } else if (hoursElapsed <= 48) {
            tier = 'warning';
            tierLabel = 'At Risk (24-48h)';
          } else {
            tier = 'overdue';
            tierLabel = 'Overdue (>48h)';
          }
        }
      } else {
        // No recorded check-in baseline
        tier = 'overdue';
        tierLabel = 'No Check-in';
      }

      return {
        user,
        timezone: tz,
        localTimeStr,
        localHour,
        inShift,
        near9Pm,
        minutesUntil9Pm,
        lastActiveDate,
        hoursElapsed,
        tier,
        tierLabel
      };
    });
  }, [users, currentTime]);

  // Aggregate Executive KPIs
  const stats = useMemo(() => {
    const total = membersCompliance.length;
    if (total === 0) {
      return {
        total: 0,
        compliantCount: 0,
        warningCount: 0,
        overdueCount: 0,
        complianceRate: 0,
        inShiftCount: 0,
        timezonesCount: 0
      };
    }

    const compliantCount = membersCompliance.filter((m) => m.tier === 'compliant').length;
    const warningCount = membersCompliance.filter((m) => m.tier === 'warning').length;
    const overdueCount = membersCompliance.filter((m) => m.tier === 'overdue').length;
    const inShiftCount = membersCompliance.filter((m) => m.inShift).length;
    const uniqueTimezones = new Set(membersCompliance.map((m) => m.timezone));

    const complianceRate = Math.round((compliantCount / total) * 100);

    return {
      total,
      compliantCount,
      warningCount,
      overdueCount,
      complianceRate,
      inShiftCount,
      timezonesCount: uniqueTimezones.size
    };
  }, [membersCompliance]);

  // Group members into Timezone Clusters
  const timezoneClusters = useMemo(() => {
    const map = new Map<string, MemberComplianceInfo[]>();
    membersCompliance.forEach((item) => {
      const list = map.get(item.timezone) || [];
      list.push(item);
      map.set(item.timezone, list);
    });

    return Array.from(map.entries()).map(([tz, members]) => {
      const tzMeta = TIMEZONE_OPTIONS.find((t) => t.value === tz);
      const label = tzMeta ? tzMeta.label : tz;
      const gmt = tzMeta ? tzMeta.gmt : '';
      const sample = members[0];
      const compliantInCluster = members.filter((m) => m.tier === 'compliant').length;
      return {
        timezone: tz,
        label,
        gmt,
        members,
        localTimeStr: sample.localTimeStr,
        inShift: sample.inShift,
        near9Pm: sample.near9Pm,
        compliantInCluster,
        totalInCluster: members.length
      };
    });
  }, [membersCompliance]);

  // Group members into Role breakdown
  const roleBreakdown = useMemo(() => {
    const roles: Record<string, { total: number; compliant: number; warning: number; overdue: number }> = {
      all: { total: 0, compliant: 0, warning: 0, overdue: 0 },
      hardware: { total: 0, compliant: 0, warning: 0, overdue: 0 },
      firmware: { total: 0, compliant: 0, warning: 0, overdue: 0 },
      cloud: { total: 0, compliant: 0, warning: 0, overdue: 0 },
      designer: { total: 0, compliant: 0, warning: 0, overdue: 0 },
      admin: { total: 0, compliant: 0, warning: 0, overdue: 0 }
    };

    membersCompliance.forEach((m) => {
      const r = m.user.role || 'hardware';
      if (!roles[r]) {
        roles[r] = { total: 0, compliant: 0, warning: 0, overdue: 0 };
      }
      roles.all.total++;
      roles[r].total++;

      if (m.tier === 'compliant') {
        roles.all.compliant++;
        roles[r].compliant++;
      } else if (m.tier === 'warning') {
        roles.all.warning++;
        roles[r].warning++;
      } else {
        roles.all.overdue++;
        roles[r].overdue++;
      }
    });

    return roles;
  }, [membersCompliance]);

  // Filtered members for Roster Table
  const filteredMembers = useMemo(() => {
    return membersCompliance.filter((item) => {
      // 1. Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = item.user.name?.toLowerCase().includes(q);
        const matchesEmail = item.user.email?.toLowerCase().includes(q);
        const matchesRole = item.user.role?.toLowerCase().includes(q);
        const matchesTz = item.timezone.toLowerCase().includes(q);
        if (!matchesName && !matchesEmail && !matchesRole && !matchesTz) return false;
      }

      // 2. Role Filter
      if (selectedRole !== 'all' && item.user.role !== selectedRole) {
        return false;
      }

      // 3. Compliance Tier Filter
      if (selectedTier !== 'all' && item.tier !== selectedTier) {
        return false;
      }

      // 4. Timezone Cluster Filter
      if (selectedTimezoneFilter !== 'all' && item.timezone !== selectedTimezoneFilter) {
        return false;
      }

      return true;
    });
  }, [membersCompliance, searchQuery, selectedRole, selectedTier, selectedTimezoneFilter]);

  // Handlers
  const handleUpdateTimezone = async (userId: string, newTz: string) => {
    try {
      await updateDoc(doc(db, 'users', userId), { timezone: newTz });
      toast.success(`Timezone set to ${newTz}`);
      logActivity(`Updated member timezone to ${newTz}`, profile?.name || 'Admin');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
    }
  };

  const handleSendNudge = async (member: MemberComplianceInfo) => {
    const userId = member.user.id || member.user.uid;
    setNudgingUserIds((prev) => ({ ...prev, [userId]: true }));

    try {
      // 1. Create in-app notification in Firestore
      await addDoc(collection(db, 'notifications'), {
        recipientUid: userId,
        title: '⏰ Daily Check-in Compliance Nudge',
        message: `Hello ${member.user.name || 'Team Member'}, this is a reminder from Workspace Operations to submit your daily engineering check-in and task progress.`,
        type: 'reminder',
        priority: 'High',
        read: false,
        createdAt: new Date().toISOString(),
        actionUrl: '/reports'
      });

      // 2. Server broadcast trigger (push & logs)
      fetch('/api/reminders/send-9pm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Daily Check-in Compliance Reminder',
          message: `Workspace Administrator requested your daily check-in update. Please submit your progress.`,
          priority: 'High',
          targetRole: member.user.role || 'all',
          trigger: `Admin Nudge to ${member.user.name}`
        })
      }).catch(() => {});

      await logActivity(
        `Sent check-in compliance nudge to ${member.user.name} (${member.user.email})`,
        profile?.name || 'Admin'
      );
      toast.success(`Compliance nudge sent to ${member.user.name}!`);
    } catch (err) {
      console.error('Nudge failed:', err);
      toast.error('Failed to send nudge notification');
    } finally {
      setNudgingUserIds((prev) => ({ ...prev, [userId]: false }));
    }
  };

  const handleVerifyCheckIn = async (member: MemberComplianceInfo) => {
    const userId = member.user.id || member.user.uid;
    setVerifyingUserIds((prev) => ({ ...prev, [userId]: true }));

    try {
      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'users', userId), {
        lastCheckIn: nowIso,
        lastSeen: nowIso
      });

      await logActivity(
        `Manually verified daily check-in for ${member.user.name}`,
        profile?.name || 'Admin'
      );
      toast.success(`Verified check-in for ${member.user.name}!`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
    } finally {
      setVerifyingUserIds((prev) => ({ ...prev, [userId]: false }));
    }
  };

  const handleNudgeAllOverdue = async () => {
    const overdueMembers = membersCompliance.filter((m) => m.tier === 'overdue' || m.tier === 'warning');
    if (overdueMembers.length === 0) {
      toast('All team members are currently compliant!', { icon: '🎉' });
      return;
    }

    setIsNudgingAll(true);
    try {
      const promises = overdueMembers.map((m) => {
        const uId = m.user.id || m.user.uid;
        return addDoc(collection(db, 'notifications'), {
          recipientUid: uId,
          title: '⏰ Urgent Check-in Compliance Alert',
          message: `Your workspace status shows an overdue or approaching check-in. Please submit your daily report or active update immediately.`,
          type: 'reminder',
          priority: 'High',
          read: false,
          createdAt: new Date().toISOString(),
          actionUrl: '/reports'
        });
      });

      await Promise.all(promises);

      // Trigger server push
      await fetch('/api/reminders/send-9pm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Urgent Check-in Compliance Alert',
          message: `Workspace alert: Multiple members are overdue for daily progress check-in. Please log your report.`,
          priority: 'High',
          targetRole: 'all',
          trigger: `Admin Batch Nudge (${overdueMembers.length} members)`
        })
      });

      await logActivity(
        `Broadcasted compliance reminder to ${overdueMembers.length} overdue members`,
        profile?.name || 'Admin'
      );
      toast.success(`Nudge alerts dispatched to all ${overdueMembers.length} overdue members!`);
    } catch (err: any) {
      toast.error('Failed to dispatch batch nudges: ' + err.message);
    } finally {
      setIsNudgingAll(false);
    }
  };

  const handleExportCSV = () => {
    try {
      const headers = [
        'Member Name',
        'Email',
        'Role',
        'Timezone',
        'Local Time',
        'In Shift (9AM-9PM)',
        'Last Check-in Date',
        'Hours Elapsed',
        'Compliance Status'
      ];

      const rows = membersCompliance.map((m) => [
        m.user.name || 'Unknown',
        m.user.email || '',
        m.user.role || 'hardware',
        m.timezone,
        m.localTimeStr,
        m.inShift ? 'Yes' : 'No',
        m.lastActiveDate ? m.lastActiveDate.toISOString() : 'None',
        m.hoursElapsed !== null ? m.hoursElapsed.toFixed(1) : 'N/A',
        m.tierLabel
      ]);

      downloadCSVFile(
        `team_compliance_audit_${new Date().toISOString().slice(0, 10)}.csv`,
        headers,
        rows
      );
      toast.success('Compliance audit CSV exported successfully');
    } catch (err) {
      toast.error('Failed to export CSV');
    }
  };

  const formatRelativeTime = (d: Date | null, hours: number | null) => {
    if (!d || hours === null) return 'Never recorded';
    if (hours < 1) {
      const mins = Math.max(1, Math.round(hours * 60));
      return `${mins}m ago`;
    }
    if (hours < 24) {
      return `${Math.round(hours)}h ago`;
    }
    const days = Math.floor(hours / 24);
    return `${days}d ago (${d.toLocaleDateString()})`;
  };

  const getRoleBadge = (role: string) => {
    switch (role) {
      case 'admin':
        return { label: 'Admin', icon: <Shield className="w-3 h-3 text-rose-600" />, style: 'bg-rose-50 text-rose-700 border-rose-200' };
      case 'hardware':
        return { label: 'Hardware', icon: <Wrench className="w-3 h-3 text-amber-600" />, style: 'bg-amber-50 text-amber-700 border-amber-200' };
      case 'firmware':
        return { label: 'Firmware', icon: <Cpu className="w-3 h-3 text-emerald-600" />, style: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
      case 'cloud':
        return { label: 'Cloud', icon: <Cloud className="w-3 h-3 text-indigo-600" />, style: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
      case 'designer':
        return { label: 'Designer', icon: <Palette className="w-3 h-3 text-fuchsia-600" />, style: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200' };
      default:
        return { label: role, icon: <Users className="w-3 h-3 text-slate-600" />, style: 'bg-slate-50 text-slate-700 border-slate-200' };
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Header & Quick Actions */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200/70 text-indigo-700 text-xs font-black">
              <Shield className="w-3.5 h-3.5 text-indigo-600" />
              <span>Admin Operations & SLA Audit</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2.5">
              <span>Member Timezones, Roles & Compliance Hub</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 font-medium">
              Real-time synchronization of member working hours, global timezones, active engineering disciplines, and daily 24h check-in adherence.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleExportCSV}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-all cursor-pointer shadow-2xs active:scale-95"
              title="Download full team compliance status as CSV"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span>Export Audit CSV</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={handleNudgeAllOverdue}
                disabled={isNudgingAll || stats.overdueCount + stats.warningCount === 0}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black text-white transition-all cursor-pointer shadow-sm active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
                  stats.overdueCount > 0 ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
                }`}
                title="Send individual reminder alerts to all members with pending check-ins"
              >
                {isNudgingAll ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Bell className="w-3.5 h-3.5" />
                )}
                <span>Nudge All Overdue ({stats.overdueCount + stats.warningCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* 2. Executive KPI Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mt-6 pt-6 border-t border-slate-100">
          {/* Card 1: Compliance Rate */}
          <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-200/70 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Compliance Rate
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full font-black bg-emerald-100 text-emerald-800">
                24h Window
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums">
                {stats.complianceRate}%
              </span>
              <span className="text-xs font-bold text-slate-500">
                {stats.compliantCount} of {stats.total} on-track
              </span>
            </div>
            <div className="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${
                  stats.complianceRate >= 80
                    ? 'bg-emerald-500'
                    : stats.complianceRate >= 50
                    ? 'bg-amber-500'
                    : 'bg-rose-500'
                }`}
                style={{ width: `${stats.complianceRate}%` }}
              />
            </div>
          </div>

          {/* Card 2: In-Shift Members */}
          <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-200/70 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span className="flex items-center gap-1.5">
                <Sun className="w-3.5 h-3.5 text-amber-500" /> Active Shift (Day)
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full font-black bg-amber-100 text-amber-800">
                9 AM - 9 PM
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums">
                {stats.inShiftCount}
              </span>
              <span className="text-xs font-bold text-slate-500">
                of {stats.total} working now
              </span>
            </div>
            <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
              <Moon className="w-3 h-3 text-indigo-400" />
              <span>{stats.total - stats.inShiftCount} in off-shift / nighttime</span>
            </div>
          </div>

          {/* Card 3: Overdue Action Required */}
          <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-200/70 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600" /> Overdue Check-ins
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full font-black bg-rose-100 text-rose-800">
                &gt;48h Gap
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl sm:text-3xl font-black text-rose-600 tabular-nums">
                {stats.overdueCount}
              </span>
              <span className="text-xs font-bold text-slate-500">
                +{stats.warningCount} at risk
              </span>
            </div>
            <div className="text-[11px] font-semibold text-slate-500">
              {stats.overdueCount === 0 ? (
                <span className="text-emerald-600 font-bold">✓ Zero critical SLA breaches</span>
              ) : (
                <span className="text-rose-600 font-bold">Requires immediate admin nudge</span>
              )}
            </div>
          </div>

          {/* Card 4: Global Timezone Span */}
          <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-200/70 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span className="flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-indigo-600" /> Timezone Clusters
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full font-black bg-indigo-100 text-indigo-800">
                Distributed
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums">
                {stats.timezonesCount}
              </span>
              <span className="text-xs font-bold text-slate-500">
                active regions
              </span>
            </div>
            <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
              <Clock className="w-3 h-3 text-slate-400" />
              <span>Target 9 PM synchronization</span>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Global Timezone Regional Matrix & Live Digital Clocks */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Globe className="w-4 h-4 text-indigo-600" />
              <span>Regional Timezone Matrix & Live Clocks</span>
            </h3>
            <p className="text-xs text-slate-500">
              Synchronized local clocks for each team cluster. Click any cluster to filter the roster table below.
            </p>
          </div>
          {selectedTimezoneFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedTimezoneFilter('all')}
              className="text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer self-start sm:self-auto"
            >
              Clear Timezone Filter (Show All)
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {timezoneClusters.map((cluster) => {
            const isSelected = selectedTimezoneFilter === cluster.timezone;
            return (
              <div
                key={cluster.timezone}
                onClick={() =>
                  setSelectedTimezoneFilter(isSelected ? 'all' : cluster.timezone)
                }
                className={`p-4 rounded-2xl border transition-all cursor-pointer relative overflow-hidden group shadow-2xs hover:shadow-sm ${
                  isSelected
                    ? 'ring-2 ring-indigo-600 border-indigo-600 bg-indigo-50/40'
                    : 'border-slate-200/80 bg-slate-50/50 hover:bg-slate-50 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-black text-slate-900 truncate" title={cluster.label}>
                    {cluster.label}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                      cluster.inShift
                        ? 'bg-amber-100 text-amber-900 border border-amber-200'
                        : 'bg-indigo-100 text-indigo-900 border border-indigo-200'
                    }`}
                  >
                    {cluster.inShift ? <Sun className="w-2.5 h-2.5" /> : <Moon className="w-2.5 h-2.5" />}
                    <span>{cluster.inShift ? 'Day' : 'Night'}</span>
                  </span>
                </div>

                {/* Digital Clock Display */}
                <div className="flex items-baseline justify-between mb-3">
                  <div className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight font-mono tabular-nums">
                    {cluster.localTimeStr}
                  </div>
                  {cluster.near9Pm && (
                    <span className="text-[10px] px-2 py-0.5 rounded-md font-black bg-rose-100 text-rose-800 animate-pulse border border-rose-200">
                      ⏰ 9 PM Target
                    </span>
                  )}
                </div>

                {/* Members in Cluster */}
                <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 text-xs">
                  <div className="flex items-center -space-x-1.5 overflow-hidden">
                    {cluster.members.slice(0, 4).map((m, idx) => (
                      <div
                        key={m.user.id || idx}
                        className="w-6 h-6 rounded-full border-2 border-white flex items-center justify-center text-[10px] font-black text-white shrink-0"
                        style={{
                          backgroundColor:
                            m.user.avatarColor ||
                            (m.user.name?.charCodeAt(0) % 2 === 0 ? '#4f46e5' : '#059669')
                        }}
                        title={`${m.user.name} (${m.user.role})`}
                      >
                        {m.user.name?.charAt(0) || 'U'}
                      </div>
                    ))}
                    {cluster.members.length > 4 && (
                      <span className="w-6 h-6 rounded-full bg-slate-200 text-slate-700 font-bold text-[9px] flex items-center justify-center border-2 border-white shrink-0">
                        +{cluster.members.length - 4}
                      </span>
                    )}
                  </div>

                  <span className="text-[11px] font-bold text-slate-600">
                    <span className="text-emerald-600 font-extrabold">{cluster.compliantInCluster}</span> /{' '}
                    {cluster.totalInCluster} Compliant
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Role & Compliance Distribution Overview */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-indigo-600" />
              <span>Role Distribution & Compliance Matrix</span>
            </h3>
            <p className="text-xs text-slate-500">
              Filter roster by engineering role or compliance tier to identify operational bottlenecks.
            </p>
          </div>
        </div>

        {/* Role Filters Bar */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: 'All Roles', count: roleBreakdown.all.total },
            { id: 'hardware', label: 'Hardware', count: roleBreakdown.hardware?.total || 0, icon: <Wrench className="w-3 h-3 text-amber-600" /> },
            { id: 'firmware', label: 'Firmware', count: roleBreakdown.firmware?.total || 0, icon: <Cpu className="w-3 h-3 text-emerald-600" /> },
            { id: 'cloud', label: 'Cloud', count: roleBreakdown.cloud?.total || 0, icon: <Cloud className="w-3 h-3 text-indigo-600" /> },
            { id: 'designer', label: 'Designer', count: roleBreakdown.designer?.total || 0, icon: <Palette className="w-3 h-3 text-fuchsia-600" /> },
            { id: 'admin', label: 'Admin', count: roleBreakdown.admin?.total || 0, icon: <Shield className="w-3 h-3 text-rose-600" /> }
          ].map((r) => {
            const isSelected = selectedRole === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedRole(r.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                  isSelected
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {r.icon}
                <span>{r.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                  }`}
                >
                  {r.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Compliance Tier Filter Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">
            Status Filter:
          </span>
          {[
            { id: 'all', label: 'All Statuses', count: stats.total, badgeClass: 'bg-slate-100 text-slate-800' },
            { id: 'compliant', label: '🟢 Compliant (<24h)', count: stats.compliantCount, badgeClass: 'bg-emerald-100 text-emerald-800' },
            { id: 'warning', label: '🟡 At Risk (24-48h)', count: stats.warningCount, badgeClass: 'bg-amber-100 text-amber-800' },
            { id: 'overdue', label: '🔴 Overdue (>48h)', count: stats.overdueCount, badgeClass: 'bg-rose-100 text-rose-800' }
          ].map((t) => {
            const isSelected = selectedTier === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedTier(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                  isSelected
                    ? 'ring-2 ring-slate-900 bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{t.label}</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${isSelected ? 'bg-white/20 text-white' : t.badgeClass}`}>
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 5. Member Compliance Roster Table & Direct Operations */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>Member Compliance & Timezone Roster ({filteredMembers.length})</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Live inspection of check-in times, timezone assignments, and direct individual nudges.
            </p>
          </div>

          {/* Search box */}
          <div className="relative w-full sm:w-72">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search member, email or timezone..."
              className="w-full pl-9 pr-4 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 text-xs"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Table Content */}
        <div className="overflow-x-auto -mx-6 px-6">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50/70">
              <tr>
                <th scope="col" className="px-4 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Member
                </th>
                <th scope="col" className="px-4 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Role
                </th>
                <th scope="col" className="px-4 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Timezone & Live Clock
                </th>
                <th scope="col" className="px-4 py-3.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Last Recorded Check-in
                </th>
                <th scope="col" className="px-4 py-3.5 text-center text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Compliance Status
                </th>
                <th scope="col" className="px-4 py-3.5 text-right text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Admin Actions
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-slate-100">
              {filteredMembers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center">
                    <div className="space-y-2 max-w-sm mx-auto">
                      <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                        <Users className="w-6 h-6" />
                      </div>
                      <p className="text-sm font-extrabold text-slate-700">No members match current filters</p>
                      <p className="text-xs text-slate-400">
                        Try resetting role filters, status chips, or clear your search term.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setSelectedRole('all');
                          setSelectedTier('all');
                          setSelectedTimezoneFilter('all');
                        }}
                        className="px-3.5 py-1.5 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-xl cursor-pointer"
                      >
                        Reset All Filters
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredMembers.map((m) => {
                  const uId = m.user.id || m.user.uid;
                  const roleMeta = getRoleBadge(m.user.role || 'hardware');
                  const isOnline =
                    m.user.lastSeen &&
                    currentTime.getTime() - new Date(m.user.lastSeen).getTime() < 300000;

                  return (
                    <tr key={uId} className="hover:bg-slate-50/70 transition-colors">
                      {/* 1. Member Profile Info */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            {m.user.photoURL || m.user.photoUrl ? (
                              <img
                                src={m.user.photoURL || m.user.photoUrl}
                                alt={m.user.name}
                                referrerPolicy="no-referrer"
                                className="w-9 h-9 rounded-xl object-cover border border-slate-200"
                              />
                            ) : (
                              <div
                                className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold text-xs shadow-inner"
                                style={{
                                  backgroundColor:
                                    m.user.avatarColor ||
                                    (m.user.name?.charCodeAt(0) % 2 === 0 ? '#4f46e5' : '#059669')
                                }}
                              >
                                {m.user.name?.charAt(0)?.toUpperCase() || '?'}
                              </div>
                            )}
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
                                isOnline ? 'bg-emerald-500 ring-1 ring-emerald-300' : 'bg-slate-300'
                              }`}
                              title={isOnline ? 'Online now' : 'Offline'}
                            />
                          </div>

                          <div>
                            <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                              <span>{m.user.name || 'Anonymous User'}</span>
                              {isPrimaryAdmin(m.user.email) && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded font-black bg-indigo-100 text-indigo-700">
                                  Owner
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 font-medium">
                              {m.user.email}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* 2. Role Badge */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${roleMeta.style}`}
                        >
                          {roleMeta.icon}
                          <span>{roleMeta.label}</span>
                        </span>
                      </td>

                      {/* 3. Timezone & Live Clock with Quick Edit */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-black text-slate-900 tabular-nums">
                              {m.localTimeStr}
                            </span>
                            <span
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold ${
                                m.inShift
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                              }`}
                            >
                              {m.inShift ? '☀️ Shift' : '🌙 Off'}
                            </span>
                          </div>

                          {/* Inline Timezone Selector */}
                          <select
                            value={m.timezone}
                            onChange={(e) => handleUpdateTimezone(uId, e.target.value)}
                            disabled={!isAdmin}
                            className="text-[11px] font-semibold text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer disabled:cursor-default disabled:bg-transparent disabled:border-none"
                            title="Update member working timezone"
                          >
                            {TIMEZONE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>

                      {/* 4. Last Recorded Check-in */}
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="space-y-0.5">
                          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>{formatRelativeTime(m.lastActiveDate, m.hoursElapsed)}</span>
                          </div>
                          {m.hoursElapsed !== null && (
                            <div className="text-[10px] text-slate-400 font-mono">
                              {m.hoursElapsed.toFixed(1)} hours elapsed
                            </div>
                          )}
                        </div>
                      </td>

                      {/* 5. Compliance Status Badge */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-center">
                        {m.tier === 'compliant' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-black bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-2xs">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Compliant</span>
                          </span>
                        ) : m.tier === 'warning' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-black bg-amber-50 text-amber-800 border border-amber-200 shadow-2xs animate-pulse">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                            <span>At Risk</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-black bg-rose-50 text-rose-700 border border-rose-200 shadow-2xs">
                            <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                            <span>Overdue (&gt;48h)</span>
                          </span>
                        )}
                      </td>

                      {/* 6. Admin Action Buttons */}
                      <td className="px-4 py-3.5 whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Send Nudge Button */}
                          <button
                            type="button"
                            onClick={() => handleSendNudge(m)}
                            disabled={nudgingUserIds[uId]}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-all cursor-pointer disabled:opacity-50"
                            title="Send instant check-in reminder alert"
                          >
                            {nudgingUserIds[uId] ? (
                              <RefreshCw className="w-3 h-3 animate-spin" />
                            ) : (
                              <Bell className="w-3 h-3 text-indigo-600" />
                            )}
                            <span className="hidden sm:inline">Nudge</span>
                          </button>

                          {/* Verify Check-in (Admin on-behalf) */}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => handleVerifyCheckIn(m)}
                              disabled={verifyingUserIds[uId]}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition-all cursor-pointer disabled:opacity-50"
                              title="Mark verified check-in for today"
                            >
                              {verifyingUserIds[uId] ? (
                                <RefreshCw className="w-3 h-3 animate-spin" />
                              ) : (
                                <Check className="w-3 h-3 text-emerald-600" />
                              )}
                              <span className="hidden sm:inline">Verify</span>
                            </button>
                          )}

                          {/* Direct Chat Shortcut */}
                          {profile?.uid !== uId && (
                            <button
                              type="button"
                              onClick={() => {
                                localStorage.setItem('chat_preselect_uid', uId);
                                navigate('/chat');
                              }}
                              className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                              title="Direct Chat"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
