import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  buildDiscussInChatUrl,
  dispatchMentionNotifications,
  extractMentionedUidsFromText,
} from '../lib/chatHelpers';
import {
  collection,
  addDoc,
  doc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, logActivity } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { format, subDays } from 'date-fns';
import { uploadToDrive } from '../lib/drive';
import { notifyTelegramEvent } from '../lib/telegramNotifier';
import {
  Send,
  FileText,
  Calendar,
  Clock,
  Filter,
  Download,
  X,
  ExternalLink,
  Upload,
  Sparkles,
  Star,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  ClipboardCheck,
  ArrowRight,
  MessageSquare,
  Shield,
  Loader2,
  Link2,
  Smile,
  CheckSquare,
  GitBranch,
  Edit3,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { motion } from 'motion/react';
import { toast } from 'react-hot-toast';
import { suggestTasksForReport } from '../utils/reportTaskMatcher';
import { syncReportingSummaryToFirestore } from '../services/reportingSyncService';
import { useAppData } from '../contexts/AppDataContext';
import { useFileUpload } from '../hooks/useFileUpload';
import {
  buildAllReportEmployees,
  isDeletedEmployee,
  resolveReportAuthorName,
} from '../utils/userHelpers';
import { downloadCSVFile } from '../utils/csvExport';
import StatusBadge from '../components/ui/StatusBadge';

const AiReportSummarizerModal = React.lazy(
  () => import('../components/reports/AiReportSummarizerModal')
);
const LinkTaskToReportModal = React.lazy(
  () => import('../components/reports/LinkTaskToReportModal')
);

type ReportsHubTab = 'daily';

const FALLBACK_PRODUCTS = [
  'SPX Smart Switch',
  'SPX Home',
  'SPX Core',
  'SPX IR',
];

const EXTRA_TRACKS = ['Mobile App & Cloud', 'General / Operations'];

const NONE_BLOCKER_TOKENS = new Set([
  'none',
  'n/a',
  'na',
  '-',
  'no',
  'nil',
  'none.',
  'no blockers',
  'لا يوجد',
  'لايوجد',
  'لا يوجد عوائق',
]);

function hasRealBlocker(val?: unknown): boolean {
  if (typeof val !== 'string') return false;
  const norm = val.trim().toLowerCase();
  return norm.length > 0 && !NONE_BLOCKER_TOKENS.has(norm);
}

function parseSafeDate(value: unknown): Date | null {
  if (!value) return null;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatSafeTimestamp(value: unknown, pattern = 'MMM d, h:mm a'): string {
  const d = parseSafeDate(value);
  if (!d) return '';
  try {
    return format(d, pattern);
  } catch {
    return '';
  }
}

function calculateDuration(checkInStr: string, checkOutStr: string): number {
  if (!checkInStr || !checkOutStr) return 0;
  const [inH, inM] = checkInStr.split(':').map(Number);
  const [outH, outM] = checkOutStr.split(':').map(Number);
  if ([inH, inM, outH, outM].some((n) => Number.isNaN(n))) return 0;
  let diff = outH * 60 + outM - (inH * 60 + inM);
  if (diff < 0) diff += 24 * 60;
  return Math.round((diff / 60) * 10) / 10;
}

const CONFIDENCE_OPTIONS = [
  { value: 1, label: 'Blocked', activeClass: 'bg-rose-600 text-white border-rose-600' },
  { value: 2, label: 'Slow', activeClass: 'bg-orange-500 text-white border-orange-500' },
  { value: 3, label: 'Steady', activeClass: 'bg-amber-500 text-white border-amber-500' },
  { value: 4, label: 'Good', activeClass: 'bg-[#2098D0] text-white border-[#2098D0]' },
  { value: 5, label: 'Smooth', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
];

const SHIFT_PRESETS = [
  { label: '9–5', in: '09:00', out: '17:00' },
  { label: '10–6', in: '10:00', out: '18:00' },
  { label: '8–4', in: '08:00', out: '16:00' },
];

const makeEmptyReport = () => ({
  date: format(new Date(), 'yyyy-MM-dd'),
  productTag: '',
  revisionRef: '',
  hoursWorked: 8,
  checkIn: '09:00',
  checkOut: '17:00',
  accomplishments: '',
  blockers: 'None',
  blockerSeverity: 'none' as 'none' | 'P1' | 'P0',
  selectedTasks: [] as string[],
  attachments: [] as any[],
  confidenceScore: 3,
  tomorrowGoals: '',
});

export default function Reports() {
  const navigate = useNavigate();
  const { profile, isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { tasks, products, phases, users, dailyReports: sharedDailyReports } = useAppData();
  const { setIsUploading } = useFileUpload();

  const resolveReportsTab = (_raw: string | null): ReportsHubTab => 'daily';

  const [activeTab, setActiveTab] = useState<ReportsHubTab>('daily');
  const [reports, setReports] = useState<any[]>(() => sharedDailyReports);

  // Modals
  const [isSummarizerModalOpen, setIsSummarizerModalOpen] = useState(false);
  const [linkingTaskReport, setLinkingTaskReport] = useState<any | null>(null);
  const [isLinkTaskModalOpen, setIsLinkTaskModalOpen] = useState(false);

  // Form state
  const [newReport, setNewReport] = useState(makeEmptyReport);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [taskScope, setTaskScope] = useState<'mine' | 'all'>(() =>
    isAdmin ? 'all' : 'mine'
  );
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isMobileFormExpanded, setIsMobileFormExpanded] = useState(false);

  // Stream UI state
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine'>('all');
  const [isMobileFilterExpanded, setIsMobileFilterExpanded] = useState(false);
  const [visibleReportCount, setVisibleReportCount] = useState(25);
  const [expandedNotesReportId, setExpandedNotesReportId] = useState<string | null>(null);
  const [noteInputs, setNoteInputs] = useState<Record<string, string>>({});
  const [submittingNoteId, setSubmittingNoteId] = useState<string | null>(null);

  // URL Filters
  const filterUser = searchParams.get('user') || '';
  const filterProduct = searchParams.get('product') || '';
  const filterStartDate = searchParams.get('startDate') || '';
  const filterEndDate = searchParams.get('endDate') || '';
  const filterStatus = searchParams.get('status') || '';
  const filterBlockersOnly = searchParams.get('blockers') === '1';
  const filterCommitOnly = searchParams.get('withCommit') === '1';

  useEffect(() => {
    setReports(sharedDailyReports);
  }, [sharedDailyReports]);

  useEffect(() => {
    setActiveTab(resolveReportsTab(searchParams.get('tab')));
  }, [searchParams]);

  useEffect(() => {
    setVisibleReportCount(25);
  }, [
    scopeFilter,
    filterUser,
    filterProduct,
    filterStartDate,
    filterEndDate,
    filterStatus,
    filterBlockersOnly,
  ]);

  const userRole = (profile as any)?.role || '';
  const isReportManager =
    isAdmin ||
    userRole === 'admin' ||
    userRole === 'manager' ||
    userRole === 'hardware_lead' ||
    userRole === 'lead' ||
    userRole === 'Admin';

  const productTrackOptions = useMemo(() => {
    const activeNames = (products || [])
      .filter((p: any) => p?.name && (!p.status || p.status === 'Active'))
      .map((p: any) => String(p.name));
    const base = activeNames.length > 0 ? activeNames : FALLBACK_PRODUCTS;
    return Array.from(new Set([...base, ...EXTRA_TRACKS]));
  }, [products]);

  const openTaskOptions = useMemo(() => {
    const open = (tasks || []).filter((t: any) => t.status !== 'Completed');
    const scoped =
      taskScope === 'mine' ? open.filter((t: any) => t.assignedTo === profile?.uid) : open;
    return scoped.sort((a: any, b: any) => {
      if (a.status === 'In Progress' && b.status !== 'In Progress') return -1;
      if (a.status !== 'In Progress' && b.status === 'In Progress') return 1;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
  }, [tasks, taskScope, profile?.uid]);

  const allReportEmployees = useMemo(
    () => buildAllReportEmployees(users, reports),
    [users, reports]
  );

  const getUserName = (uidOrReport: string | Record<string, any>) =>
    resolveReportAuthorName(users, uidOrReport, reports, 'Former Employee');

  const todayKey = useMemo(() => format(new Date(), 'yyyy-MM-dd'), []);
  const sevenDaysAgoKey = useMemo(() => format(subDays(new Date(), 6), 'yyyy-MM-dd'), []);

  const { blockersCount, missingTodayUsers, myReportsCount } = useMemo(() => {
    let bCount = 0;
    let mineCount = 0;
    const submittedTodayIds = new Set<string>();

    for (const r of reports) {
      if (hasRealBlocker(r?.blockers)) bCount += 1;
      if (r?.uid === profile?.uid) mineCount += 1;
      const rDate = r?.date
        ? String(r.date).slice(0, 10)
        : r?.createdAt
          ? String(r.createdAt).slice(0, 10)
          : '';
      if (rDate === todayKey && r?.uid) {
        submittedTodayIds.add(String(r.uid));
      }
    }

    const missing = (users || []).filter((u: any) => {
      if (!u || u.isBlocked) return false;
      if (String(u.role || '').toLowerCase() === 'admin') return false;
      const email = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
      if (email === 'design@smartpyramids.lab') return false;
      const ids = [u.uid, u.id, u.legacyUid, ...(Array.isArray(u.aliasIds) ? u.aliasIds : [])]
        .filter((v): v is string => Boolean(v))
        .map(String);
      return ids.length > 0 && !ids.some((id) => submittedTodayIds.has(id));
    });

    return { blockersCount: bCount, missingTodayUsers: missing, myReportsCount: mineCount };
  }, [reports, users, todayKey, profile?.uid]);

  const filteredReports = useMemo(() => {
    const selectedEmp = filterUser
      ? allReportEmployees.find(
          (e) =>
            e.uid === filterUser ||
            e.id === filterUser ||
            e.aliasIds?.includes(filterUser)
        )
      : null;
    const selectedEmpIds = selectedEmp?.aliasIds || (filterUser ? [filterUser] : []);

    return reports.filter((report) => {
      if (scopeFilter === 'mine' && report.uid !== profile?.uid) return false;
      if (filterUser && !selectedEmpIds.includes(report.uid)) return false;
      if (filterProduct && report.productTag !== filterProduct) return false;
      if (filterStartDate && String(report.date || '') < filterStartDate) return false;
      if (filterEndDate && String(report.date || '') > filterEndDate) return false;
      if (filterStatus && (report.reviewStatus || 'Pending') !== filterStatus) return false;
      if (filterBlockersOnly && !hasRealBlocker(report?.blockers)) return false;
      if (filterCommitOnly && !String(report?.revisionRef || '').trim()) return false;
      return true;
    });
  }, [
    reports,
    allReportEmployees,
    scopeFilter,
    profile?.uid,
    filterUser,
    filterProduct,
    filterStartDate,
    filterEndDate,
    filterStatus,
    filterBlockersOnly,
    filterCommitOnly,
  ]);

  const hasActiveFilters = Boolean(
    filterUser ||
      filterProduct ||
      filterStatus ||
      filterStartDate ||
      filterEndDate ||
      filterBlockersOnly ||
      filterCommitOnly
  );

  const handleSwitchTab = (tab: ReportsHubTab) => {
    setActiveTab(tab);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (tab === 'daily') next.delete('tab');
        else next.set('tab', tab);
        return next;
      },
      { replace: true }
    );
  };

  const updateFilter = (key: string, value: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  };

  const updateFilters = (updates: Record<string, string>) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(updates)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });
  };

  const handleToggleTask = (task: any, checked: boolean) => {
    setNewReport((prev) => {
      const nextTasks = checked
        ? Array.from(new Set([...prev.selectedTasks, task.id]))
        : prev.selectedTasks.filter((id) => id !== task.id);
      const nextProduct =
        checked && !prev.productTag && task.product ? String(task.product) : prev.productTag;
      return { ...prev, selectedTasks: nextTasks, productTag: nextProduct };
    });
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || isSubmitting) return;
    if (!newReport.accomplishments.trim()) {
      toast.error('Please enter your accomplishments.');
      return;
    }

    setIsSubmitting(true);
    try {
      const rawBlocker = newReport.blockers.trim();
      const formattedBlocker =
        rawBlocker === '' || rawBlocker.toLowerCase() === 'none'
          ? 'None'
          : newReport.blockerSeverity === 'P0' && !rawBlocker.startsWith('[P0]')
            ? `[P0] ${rawBlocker}`
            : rawBlocker;
      const payload = {
        ...newReport,
        hoursWorked: Number(newReport.hoursWorked) || 0,
        blockers: formattedBlocker,
        blockerSeverity: formattedBlocker === 'None' ? 'none' : newReport.blockerSeverity === 'P0' ? 'P0' : 'P1',
        userName: profile.name || profile.email || '',
        userEmail: profile.email || '',
        userRole: profile.role || '',
      };

      let docRefId = editingReportId;
      if (editingReportId) {
        await updateDoc(doc(db, 'dailyReports', editingReportId), {
          ...payload,
          updatedAt: new Date().toISOString(),
        });
      } else {
        const docRef = await addDoc(collection(db, 'dailyReports'), {
          ...payload,
          uid: profile.uid,
          createdAt: new Date().toISOString(),
        });
        docRefId = docRef.id;

        logActivity(
          'report_submitted',
          `submitted a daily report (${payload.hoursWorked} hrs${payload.productTag ? ` · ${payload.productTag}` : ''})`,
          docRef.id,
          'Daily Report',
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch((err) => console.warn('Activity log error:', err));
      }

      // Sync reporting summary in background
      syncReportingSummaryToFirestore().catch((err) =>
        console.warn('Auto reporting sync notice:', err?.message)
      );

      // Index uploaded attachments into files collection
      if (!editingReportId && newReport.attachments.length > 0) {
        for (const att of newReport.attachments) {
          await addDoc(collection(db, 'files'), {
            name: att.name,
            url: att.url,
            type: att.type || 'application/octet-stream',
            size: att.size || 0,
            uploadedAt: att.uploadedAt || new Date().toISOString(),
            uploadedBy: profile.uid,
            sourceId: docRefId,
            sourceTitle: `Report (${newReport.date})`,
            sourceType: 'Report',
          });
        }
      }

      // Fire-and-forget silent notifications (no error toast spam if SMTP is unconfigured)
      fetch('/api/send-report-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportData: payload,
          userName: profile.name,
          userEmail: profile.email,
          managerEmail: profile.email,
          recipientEmail: profile.email,
          isUpdate: Boolean(editingReportId),
        }),
      }).catch(() => {});

      fetch('/api/telegram/notify-submission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isUpdate: Boolean(editingReportId),
          report: {
            ...payload,
            userName: profile.name || profile.email || 'Team Member',
            userRole: profile.role || 'R&D',
            tasksCompleted: payload.accomplishments,
            rating: payload.confidenceScore,
          },
        }),
      }).catch(() => {});

      setNewReport(makeEmptyReport());
      setEditingReportId(null);
      setIsMobileFormExpanded(false);
      toast.success(
        editingReportId ? 'Report updated!' : 'Daily report submitted!'
      );
    } catch (error) {
      console.error('Error saving report:', error);
      handleFirestoreError(
        error,
        editingReportId ? OperationType.UPDATE : OperationType.CREATE,
        'dailyReports'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    setUploadError(null);
    try {
      const totalFiles = files.length;
      for (let i = 0; i < totalFiles; i++) {
        const file = files[i];
        const baseProgress = (i / totalFiles) * 100;
        const uploadedFile = await uploadToDrive(file, (progress) => {
          setUploadProgress(baseProgress + progress / totalFiles);
        });
        setNewReport((prev) => ({
          ...prev,
          attachments: [
            ...prev.attachments,
            {
              name: uploadedFile.name,
              url: uploadedFile.url,
              size: uploadedFile.size,
              uploadedAt: uploadedFile.uploadedAt,
              id: uploadedFile.id,
              source: uploadedFile.source || 'gdrive-central',
            },
          ],
        }));
      }
      setUploadProgress(null);
      toast.success('Attachment uploaded!');
    } catch (error: any) {
      setUploadError(error?.message || 'Upload failed. Please try again.');
      setUploadProgress(null);
      toast.error(error?.message || 'Failed to upload attachment');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleRemoveNewAttachment = async (index: number) => {
    if (!isAdmin) {
      toast.error('Only administrators can remove attachments.');
      return;
    }
    const attachment = newReport.attachments[index];
    if (attachment?.source === 'gdrive-central' && attachment?.id) {
      fetch(`/api/upload/${attachment.id}`, { method: 'DELETE' }).catch(() => {});
    }
    setNewReport((prev) => ({
      ...prev,
      attachments: prev.attachments.filter((_, i) => i !== index),
    }));
  };

  const handleUpdateReportStatus = async (reportId: string, newStatus: string) => {
    try {
      const targetReport = reports.find((r) => r.id === reportId);
      await updateDoc(doc(db, 'dailyReports', reportId), {
        reviewStatus: newStatus,
        reviewedBy: profile?.name || profile?.email,
        reviewedAt: new Date().toISOString(),
      });
      notifyTelegramEvent({
        category: 'report',
        action: 'Report Review Updated',
        title: `${targetReport?.userName || 'Engineer'} (${targetReport?.date || 'Daily Report'}) → ${newStatus}`,
        actor: profile?.name || profile?.email || 'Manager',
        priority: newStatus === 'Needs Revision' ? 'high' : 'normal',
        path: '/reports',
      });
      toast.success(`Status updated to ${newStatus}`);
    } catch (err) {
      console.error(err);
      toast.error('Failed to update status');
    }
  };

  const handleAddNote = async (report: any) => {
    const text = (noteInputs[report.id] || '').trim();
    if (!text || !profile) return;

    setSubmittingNoteId(report.id);
    try {
      const existingComments = Array.isArray(report.comments) ? report.comments : [];
      const newNote = {
        id: Date.now().toString(),
        text,
        uid: profile.uid,
        name: profile.name || profile.email,
        role: isReportManager ? 'Review' : profile.role || 'Note',
        createdAt: new Date().toISOString(),
      };
      await updateDoc(doc(db, 'dailyReports', report.id), {
        comments: [...existingComments, newNote],
        updatedAt: new Date().toISOString(),
      });
      setNoteInputs((prev) => ({ ...prev, [report.id]: '' }));
      setExpandedNotesReportId(report.id);

      notifyTelegramEvent({
        category: 'report',
        action: 'New Note on Daily Report',
        title: `${report.userName || 'Engineer'} (${report.date || 'Daily Report'})`,
        actor: profile.name || profile.email || 'Team Member',
        details: text.slice(0, 260),
        path: '/reports',
      });

      const { uids: mentionedUids } = extractMentionedUidsFromText(text, users, profile.uid);
      const notifyTargets = new Set<string>(mentionedUids);
      const authorUid = report.uid || report.userId;
      if (authorUid && authorUid !== profile.uid) {
        notifyTargets.add(authorUid);
      }
      if (notifyTargets.size > 0) {
        dispatchMentionNotifications({
          recipientUids: Array.from(notifyTargets),
          users,
          senderUid: profile.uid,
          senderName: profile.name || profile.email || 'Engineer',
          title: `💬 Note on Daily Report (${report.date || ''})`,
          message: text,
          url: '/reports',
          type: 'report_comment',
        });
      }

      toast.success('Note added');
    } catch (err) {
      console.error(err);
      toast.error('Failed to save note');
    } finally {
      setSubmittingNoteId(null);
    }
  };

  const handleExportCSV = () => {
    if (filteredReports.length === 0) return;
    const headers = [
      'Date',
      'Engineer',
      'Product',
      'Revision',
      'Status',
      'Score',
      'Hours',
      'Confidence',
      'Accomplishments',
      'Blockers',
    ];
    const rows = filteredReports.map((r) => [
      r.date || '',
      getUserName(r),
      r.productTag || '',
      r.revisionRef || '',
      r.reviewStatus || 'Pending',
      r.managerScore || 0,
      r.hoursWorked ?? '',
      r.confidenceScore ?? '',
      r.accomplishments || '',
      r.blockers || '',
    ]);
    downloadCSVFile(
      `spx_reports_${format(new Date(), 'yyyy-MM-dd')}.csv`,
      headers,
      rows
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="space-y-6 pb-10"
    >
      {/* Compact SPX Header */}
      <header className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 border-b border-slate-200/70 pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 font-display flex items-center gap-2.5">
            <span className="p-2 bg-[#0B1220] text-[#5CC2F2] rounded-xl shadow-xs">
              <FileText className="w-5.5 h-5.5" />
            </span>
            <span>Daily Engineering Reports</span>
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-1.5 font-medium">
            Fast daily logs linked to open tasks, Git commits/PCB revs, and P0/P1 blockers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full xl:w-auto">
          <div className="flex items-center gap-2 ml-auto xl:ml-0">
            <button
              type="button"
              onClick={() => setIsSummarizerModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-[#116b96] bg-sky-50 hover:bg-sky-100 border border-sky-200/80 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#2098D0]" />
              <span>AI Summary</span>
            </button>
            {isAdmin && activeTab === 'daily' && (
              <button
                type="button"
                onClick={handleExportCSV}
                disabled={filteredReports.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* TAB 1: DAILY LOGS */}
      {activeTab === 'daily' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Column: Fast 30-Second Daily Report Form (5 Cols on xl) */}
          <div className="xl:col-span-5 xl:sticky xl:top-6">
            <div className="xl:hidden mb-3">
              <button
                type="button"
                onClick={() => setIsMobileFormExpanded((v) => !v)}
                className="w-full flex items-center justify-between p-3.5 bg-[#0B1220] text-white rounded-2xl text-xs font-bold cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-[#5CC2F2]" />
                  {editingReportId ? 'Editing Report' : 'New Daily Report'}
                </span>
                {isMobileFormExpanded || editingReportId ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
            </div>

            <div
              className={cn(
                'bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-5 space-y-4',
                !isMobileFormExpanded && !editingReportId && 'hidden xl:block'
              )}
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <ClipboardCheck className="w-4.5 h-4.5 text-[#2098D0]" />
                  <span>{editingReportId ? 'Edit Daily Report' : 'New Daily Report'}</span>
                </h2>
                <span className="px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200/70 text-[#116b96] text-xs font-extrabold tabular-nums">
                  {newReport.hoursWorked}h logged
                </span>
              </div>

              <form onSubmit={handleSubmitReport} className="space-y-4">
                {/* Row 1: Date & Product */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      Date
                    </label>
                    <input
                      type="date"
                      required
                      value={newReport.date}
                      onChange={(e) => setNewReport({ ...newReport, date: e.target.value })}
                      className="block w-full text-xs font-semibold text-slate-800 border border-slate-200 rounded-xl px-3 py-2.5 bg-white focus:outline-none focus:border-[#2098D0] focus:ring-1 focus:ring-[#2098D0]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      Product
                    </label>
                    <select
                      value={newReport.productTag}
                      onChange={(e) =>
                        setNewReport({ ...newReport, productTag: e.target.value })
                      }
                      className="block w-full text-xs font-semibold text-slate-800 border border-slate-200 rounded-xl px-3 py-2.5 bg-white focus:outline-none focus:border-[#2098D0] focus:ring-1 focus:ring-[#2098D0]"
                    >
                      <option value="">Select Product</option>
                      {productTrackOptions.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Row 2: Check-In / Check-Out + Quick Shift Pills */}
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                        Check-In
                      </label>
                      <input
                        type="time"
                        required
                        value={newReport.checkIn}
                        onChange={(e) => {
                          const checkIn = e.target.value;
                          setNewReport({
                            ...newReport,
                            checkIn,
                            hoursWorked: calculateDuration(checkIn, newReport.checkOut),
                          });
                        }}
                        className="block w-full text-xs font-semibold text-slate-800 border border-slate-200 rounded-xl px-3 py-2 bg-white focus:outline-none focus:border-[#2098D0]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                        Check-Out
                      </label>
                      <input
                        type="time"
                        required
                        value={newReport.checkOut}
                        onChange={(e) => {
                          const checkOut = e.target.value;
                          setNewReport({
                            ...newReport,
                            checkOut,
                            hoursWorked: calculateDuration(newReport.checkIn, checkOut),
                          });
                        }}
                        className="block w-full text-xs font-semibold text-slate-800 border border-slate-200 rounded-xl px-3 py-2 bg-white focus:outline-none focus:border-[#2098D0]"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-bold text-slate-400 mr-1">Shift:</span>
                    {SHIFT_PRESETS.map((preset) => {
                      const active =
                        newReport.checkIn === preset.in && newReport.checkOut === preset.out;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            setNewReport({
                              ...newReport,
                              checkIn: preset.in,
                              checkOut: preset.out,
                              hoursWorked: calculateDuration(preset.in, preset.out),
                            })
                          }
                          className={cn(
                            'px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer',
                            active
                              ? 'bg-[#0B1220] text-white border-[#0B1220]'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          )}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Row 3: Accomplishments + Commit / PCB Rev */}
                <div className="space-y-2">
                  <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                    Accomplishments
                  </label>
                  <textarea
                    required
                    rows={4}
                    placeholder="What did you finish, test, or fix today?"
                    value={newReport.accomplishments}
                    onChange={(e) =>
                      setNewReport({ ...newReport, accomplishments: e.target.value })
                    }
                    className="block w-full text-xs sm:text-sm font-medium text-slate-800 border border-slate-200 rounded-xl p-3 bg-white focus:outline-none focus:border-[#2098D0] focus:ring-1 focus:ring-[#2098D0] leading-relaxed placeholder:text-slate-400"
                  />
                  <div className="relative">
                    <GitBranch className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Optional Git commit / PCB rev (e.g. a03a3dc · PCB v2.1)"
                      value={newReport.revisionRef}
                      onChange={(e) =>
                        setNewReport({ ...newReport, revisionRef: e.target.value })
                      }
                      className="block w-full pl-8 pr-3 py-2 text-[11px] font-mono text-slate-700 border border-slate-200 rounded-xl bg-slate-50/70 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                    />
                  </div>
                </div>

                {/* Row 4: Open Tasks Worked On */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      Tasks Worked On ({newReport.selectedTasks.length})
                    </label>
                    <div className="flex items-center gap-1.5">
                      <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200/70">
                        <button
                          type="button"
                          onClick={() => setTaskScope('mine')}
                          className={cn(
                            'px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer',
                            taskScope === 'mine'
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-500'
                          )}
                        >
                          My Open
                        </button>
                        <button
                          type="button"
                          onClick={() => setTaskScope('all')}
                          className={cn(
                            'px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer',
                            taskScope === 'all'
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-500'
                          )}
                        >
                          All Open
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!newReport.accomplishments.trim()) {
                            toast('Write accomplishments first to auto-match tasks.', {
                              icon: 'ℹ️',
                            });
                            return;
                          }
                          const suggestions = suggestTasksForReport(
                            { accomplishments: newReport.accomplishments, uid: profile?.uid },
                            tasks,
                            users
                          );
                          const matched = suggestions
                            .filter((s) => s.confidence >= 35)
                            .map((s) => s.task.id);
                          if (matched.length > 0) {
                            setNewReport((prev) => ({
                              ...prev,
                              selectedTasks: Array.from(
                                new Set([...prev.selectedTasks, ...matched])
                              ),
                            }));
                            toast.success(`Matched ${matched.length} task(s)!`);
                          } else {
                            toast('No direct task match found.', { icon: '🔍' });
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-sky-50 text-[#116b96] border border-sky-200/70 hover:bg-sky-100 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3 text-[#2098D0]" />
                        <span>Auto-Match</span>
                      </button>
                    </div>
                  </div>

                  <div className="max-h-44 overflow-y-auto border border-slate-200/80 rounded-xl p-2 bg-slate-50/60 space-y-1.5">
                    {openTaskOptions.length === 0 ? (
                      <p className="text-center py-4 text-[11px] font-medium text-slate-400">
                        {taskScope === 'mine'
                          ? 'No open tasks assigned to you.'
                          : 'No open tasks found.'}
                      </p>
                    ) : (
                      openTaskOptions.map((task: any) => {
                        const checked = newReport.selectedTasks.includes(task.id);
                        return (
                          <label
                            key={task.id}
                            className={cn(
                              'flex items-start gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-colors',
                              checked
                                ? 'bg-white border-[#2098D0] shadow-2xs'
                                : 'bg-white/70 border-slate-100 hover:border-slate-200'
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => handleToggleTask(task, e.target.checked)}
                              className="mt-0.5 rounded border-slate-300 text-[#2098D0] focus:ring-[#2098D0]"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-[11px] font-bold text-slate-800 line-clamp-1">
                                {task.title}
                              </p>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                {task.product && (
                                  <span className="text-[9px] font-bold text-sky-700 bg-sky-50 px-1.5 py-0.2 rounded border border-sky-100">
                                    {task.product}
                                  </span>
                                )}
                                <StatusBadge
                                  status={task.status}
                                  className="text-[9px] uppercase"
                                />
                              </div>
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Row 5: Blockers Toggle */}
                <div className="space-y-2">
                  <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                    Blockers
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setNewReport((prev) => ({ ...prev, blockers: 'None' }))}
                      className={cn(
                        'py-2 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer transition-colors',
                        newReport.blockers === 'None'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      )}
                    >
                      <Smile className="w-3.5 h-3.5 text-emerald-600" />
                      <span>No Blockers</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setNewReport((prev) => ({
                          ...prev,
                          blockers: prev.blockers === 'None' ? '' : prev.blockers,
                        }))
                      }
                      className={cn(
                        'py-2 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer transition-colors',
                        newReport.blockers !== 'None'
                          ? 'bg-rose-50 text-rose-800 border-rose-300'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      )}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                      <span>Has Blocker</span>
                    </button>
                  </div>
                  {newReport.blockers !== 'None' && (
                    <div className="space-y-2">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setNewReport((prev) => ({ ...prev, blockerSeverity: 'P0' }))}
                          className={cn(
                            'flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer',
                            newReport.blockerSeverity === 'P0'
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
                          )}
                        >
                          P0 — Stops Pilot / Fab
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewReport((prev) => ({ ...prev, blockerSeverity: 'P1' }))}
                          className={cn(
                            'flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer',
                            newReport.blockerSeverity !== 'P0'
                              ? 'bg-amber-500 text-white border-amber-500'
                              : 'bg-white text-amber-800 border-amber-200 hover:bg-amber-50'
                          )}
                        >
                          P1 — Technical Issue
                        </button>
                      </div>
                      <textarea
                        required
                        rows={2}
                        placeholder="Describe the blocker clearly so it can be unblocked fast..."
                        value={newReport.blockers}
                        onChange={(e) =>
                          setNewReport({ ...newReport, blockers: e.target.value })
                        }
                        className="block w-full text-xs font-medium text-slate-800 border border-rose-200 rounded-xl p-2.5 bg-rose-50/30 focus:outline-none focus:border-rose-400"
                      />
                    </div>
                  )}
                </div>

                {/* Row 6: Tomorrow's Plan (Simple Textarea) */}
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                    Tomorrow&apos;s Plan <span className="text-slate-400 font-medium normal-case">(1 goal per line)</span>
                  </label>
                  <textarea
                    rows={2}
                    placeholder="e.g. Oscilloscope 5V rail check on fresh PCB"
                    value={newReport.tomorrowGoals}
                    onChange={(e) =>
                      setNewReport({ ...newReport, tomorrowGoals: e.target.value })
                    }
                    className="block w-full text-xs font-medium text-slate-800 border border-slate-200 rounded-xl p-2.5 bg-white focus:outline-none focus:border-[#2098D0]"
                  />
                </div>

                {/* Row 7: Confidence (5-Button Selector) + Compact File Attachment */}
                <div className="space-y-2">
                  <label className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                    Confidence
                  </label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {CONFIDENCE_OPTIONS.map((opt) => {
                      const active = newReport.confidenceScore === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setNewReport({ ...newReport, confidenceScore: opt.value })
                          }
                          className={cn(
                            'py-1.5 rounded-lg border text-center transition-all cursor-pointer',
                            active
                              ? opt.activeClass
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          )}
                        >
                          <div className="text-xs font-black leading-none">{opt.value}</div>
                          <div className="text-[9px] font-semibold mt-0.5 truncate px-0.5">
                            {opt.label}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="flex items-center justify-between gap-2 px-3 py-2.5 border border-dashed border-slate-300 rounded-xl bg-slate-50/60 hover:bg-slate-100/70 cursor-pointer transition-colors">
                    <span className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                      <Upload className="w-4 h-4 text-[#2098D0]" />
                      <span>Attach files / logs / schematics</span>
                    </span>
                    <span className="text-[10px] font-bold text-slate-400">Browse</span>
                    <input type="file" className="hidden" onChange={handleFileUpload} multiple />
                  </label>

                  {uploadProgress !== null && (
                    <div className="space-y-1">
                      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#2098D0] transition-all"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                      <p className="text-[10px] font-bold text-slate-400">
                        Uploading {Math.round(uploadProgress)}%
                      </p>
                    </div>
                  )}

                  {uploadError && (
                    <p className="text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                      {uploadError}
                    </p>
                  )}

                  {newReport.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {newReport.attachments.map((att, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700"
                        >
                          <FileText className="w-3 h-3 text-[#2098D0]" />
                          <span className="max-w-[140px] truncate">{att.name}</span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => handleRemoveNewAttachment(idx)}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Submit Row */}
                <div className="flex gap-2.5 pt-2 border-t border-slate-100">
                  {editingReportId && (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => {
                        setEditingReportId(null);
                        setNewReport(makeEmptyReport());
                      }}
                      className="px-4 py-2.5 rounded-xl text-xs font-bold border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={isSubmitting || uploadProgress !== null}
                    className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-[#2098D0] hover:bg-[#1b84b6] disabled:opacity-50 transition-colors cursor-pointer shadow-xs"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isSubmitting
                        ? 'Saving...'
                        : uploadProgress !== null
                          ? 'Uploading...'
                          : editingReportId
                            ? 'Save Changes'
                            : 'Publish Report'}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* Right Column: Clean Scannable Team Reports Stream (7 Cols on xl) */}
          <div className="xl:col-span-7 space-y-4">
            {/* Compact Filter Bar */}
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex bg-slate-100 p-0.5 rounded-xl border border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => setScopeFilter('all')}
                    className={cn(
                      'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
                      scopeFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    )}
                  >
                    All Team ({reports.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeFilter('mine')}
                    className={cn(
                      'px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer',
                      scopeFilter === 'mine'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    )}
                  >
                    My Reports ({myReportsCount})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateFilters({ startDate: todayKey, endDate: todayKey })}
                    className={cn(
                      'px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer',
                      filterStartDate === todayKey && filterEndDate === todayKey
                        ? 'bg-[#0B1220] text-white border-[#0B1220]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    )}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateFilters({ startDate: sevenDaysAgoKey, endDate: '' })
                    }
                    className={cn(
                      'px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer',
                      filterStartDate === sevenDaysAgoKey && !filterEndDate
                        ? 'bg-[#0B1220] text-white border-[#0B1220]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    )}
                  >
                    Last 7 Days
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateFilter('blockers', filterBlockersOnly ? '' : '1')
                    }
                    className={cn(
                      'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer',
                      filterBlockersOnly
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                    )}
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>Blockers ({blockersCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateFilter('withCommit', filterCommitOnly ? '' : '1')
                    }
                    className={cn(
                      'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer',
                      filterCommitOnly
                        ? 'bg-[#0B1220] text-white border-[#0B1220]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    )}
                  >
                    <GitBranch className="w-3 h-3" />
                    <span>With Commit</span>
                  </button>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() =>
                        updateFilters({
                          user: '',
                          product: '',
                          status: '',
                          startDate: '',
                          endDate: '',
                          blockers: '',
                          withCommit: '',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-slate-500 hover:bg-slate-100 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsMobileFilterExpanded((v) => !v)}
                    className="md:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border border-slate-200 text-slate-600 cursor-pointer"
                  >
                    <Filter className="w-3 h-3" />
                    <span>More</span>
                  </button>
                </div>
              </div>

              <div
                className={cn(
                  'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100',
                  !isMobileFilterExpanded && 'hidden md:grid'
                )}
              >
                <select
                  value={filterUser}
                  onChange={(e) => updateFilter('user', e.target.value)}
                  className="text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl px-2.5 py-2 bg-slate-50/70 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                >
                  <option value="">All Engineers</option>
                  {allReportEmployees.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.name || u.email}
                      {u.isDeleted ? ' (Former)' : ''}
                    </option>
                  ))}
                </select>

                <select
                  value={filterProduct}
                  onChange={(e) => updateFilter('product', e.target.value)}
                  className="text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl px-2.5 py-2 bg-slate-50/70 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                >
                  <option value="">All Products</option>
                  {productTrackOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>

                <select
                  value={filterStatus}
                  onChange={(e) => updateFilter('status', e.target.value)}
                  className="text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl px-2.5 py-2 bg-slate-50/70 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                >
                  <option value="">All Statuses</option>
                  <option value="Pending">Pending</option>
                  <option value="Approved">Approved</option>
                  <option value="Reviewed">Reviewed</option>
                  <option value="Needs Revision">Needs Revision</option>
                </select>

                <input
                  type="date"
                  value={filterStartDate}
                  onChange={(e) => updateFilter('startDate', e.target.value)}
                  title="From date"
                  className="text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl px-2.5 py-2 bg-slate-50/70 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                />

                <input
                  type="date"
                  value={filterEndDate}
                  onChange={(e) => updateFilter('endDate', e.target.value)}
                  title="To date"
                  className="text-xs font-semibold text-slate-700 border border-slate-200 rounded-xl px-2.5 py-2 bg-slate-50/70 focus:bg-white focus:outline-none focus:border-[#2098D0]"
                />
              </div>
            </div>

            {/* Clean Pending Today Strip */}
            {scopeFilter === 'all' && missingTodayUsers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 bg-amber-50/80 border border-amber-200/80 rounded-xl">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-amber-900 shrink-0">
                  <Clock className="w-3.5 h-3.5 text-amber-600" />
                  <span>Pending Today ({missingTodayUsers.length}):</span>
                </span>
                {missingTodayUsers.slice(0, 8).map((u: any) => (
                  <span
                    key={u.id || u.uid}
                    className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white text-amber-900 border border-amber-200/80"
                  >
                    {u.name || u.email}
                  </span>
                ))}
                {missingTodayUsers.length > 8 && (
                  <span className="text-[11px] font-bold text-amber-700">
                    +{missingTodayUsers.length - 8} more
                  </span>
                )}
              </div>
            )}

            {/* Reports List */}
            {filteredReports.length === 0 ? (
              <div className="text-center py-14 bg-white rounded-2xl border border-dashed border-slate-300">
                <FileText className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
                <p className="text-sm font-bold text-slate-600">No reports match your filters.</p>
                <p className="text-xs text-slate-400 mt-1">
                  Try clearing filters or widening the date range.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredReports.slice(0, visibleReportCount).map((report) => {
                  const status = report.reviewStatus || 'Pending';
                  const authorName = getUserName(report);
                  const borderAccent =
                    status === 'Approved'
                      ? 'border-l-4 border-l-emerald-500'
                      : status === 'Needs Revision'
                        ? 'border-l-4 border-l-rose-500'
                        : status === 'Reviewed'
                          ? 'border-l-4 border-l-[#2098D0]'
                          : 'border-l-4 border-l-amber-400';

                  const linkedTaskIds: string[] = Array.isArray(report.selectedTasks)
                    ? report.selectedTasks
                    : [];

                  const mergedNotes = [
                    ...(Array.isArray(report.replies)
                      ? report.replies.map((rep: any, i: number) => ({
                          id: rep.id || `rep-${i}`,
                          author: rep.authorName || 'Review',
                          tag: 'Review',
                          text: rep.text || '',
                          createdAt: rep.createdAt || '',
                        }))
                      : []),
                    ...(Array.isArray(report.comments)
                      ? report.comments.map((c: any, i: number) => ({
                          id: c.id || `com-${i}`,
                          author: c.name || 'Team',
                          tag: c.role === 'Review' ? 'Review' : 'Note',
                          text: c.text || '',
                          createdAt: c.createdAt || '',
                        }))
                      : []),
                  ].sort(
                    (a, b) =>
                      (parseSafeDate(a.createdAt)?.getTime() || 0) -
                      (parseSafeDate(b.createdAt)?.getTime() || 0)
                  );

                  const isNotesExpanded = expandedNotesReportId === report.id;
                  const canLinkTasks = isReportManager || report.uid === profile?.uid;
                  const showBlocker = hasRealBlocker(report.blockers);

                  return (
                    <article
                      key={report.id}
                      className={cn(
                        'bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 space-y-3.5 transition-shadow hover:shadow-sm',
                        borderAccent
                      )}
                    >
                      {/* Card Header */}
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-[#0B1220] text-[#5CC2F2] flex items-center justify-center font-bold text-xs uppercase shrink-0">
                            {authorName.slice(0, 2)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-bold text-slate-900 leading-snug">
                                {authorName}
                              </p>
                              {isDeletedEmployee(users, report.uid) && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200">
                                  Former
                                </span>
                              )}
                              {report.productTag && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-50 text-[#116b96] border border-sky-200/70">
                                  {report.productTag}
                                </span>
                              )}
                              {report.revisionRef && (
                                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                  {report.revisionRef}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[11px] font-semibold text-slate-500">
                              <span className="text-slate-700">{report.date}</span>
                              <span>•</span>
                              <span className="tabular-nums">
                                {report.checkIn || '09:00'}–{report.checkOut || '17:00'} (
                                {report.hoursWorked ?? 8}h)
                              </span>
                              <span>•</span>
                              <span
                                className={cn(
                                  'px-1.5 py-0.2 rounded text-[10px] font-extrabold tabular-nums',
                                  (report.confidenceScore || 3) >= 4
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : (report.confidenceScore || 3) >= 3
                                      ? 'bg-amber-50 text-amber-800'
                                      : 'bg-rose-50 text-rose-700'
                                )}
                              >
                                {report.confidenceScore || 3}/5
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Compact Right Controls */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(buildDiscussInChatUrl({ refType: 'report', refId: report.id }))
                            }
                            className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#116b96] border border-sky-200/80 transition-colors cursor-pointer"
                            title="Discuss this report in Team Chat"
                          >
                            <MessageSquare className="w-3 h-3" />
                            <span>Discuss</span>
                          </button>
                          {isReportManager ? (
                            <select
                              value={status}
                              onChange={(e) =>
                                handleUpdateReportStatus(report.id, e.target.value)
                              }
                              className={cn(
                                'text-[10px] font-extrabold uppercase rounded-lg px-2 py-1 border cursor-pointer outline-none',
                                status === 'Approved'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : status === 'Reviewed'
                                    ? 'bg-sky-50 text-[#116b96] border-sky-200'
                                    : status === 'Needs Revision'
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                              )}
                            >
                              <option value="Pending">Pending</option>
                              <option value="Reviewed">Reviewed</option>
                              <option value="Approved">Approved</option>
                              <option value="Needs Revision">Needs Revision</option>
                            </select>
                          ) : (
                            <span
                              className={cn(
                                'text-[10px] font-extrabold uppercase rounded-lg px-2 py-1 border',
                                status === 'Approved'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : status === 'Reviewed'
                                    ? 'bg-sky-50 text-[#116b96] border-sky-200'
                                    : status === 'Needs Revision'
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                              )}
                            >
                              {status}
                            </span>
                          )}

                          {isAdmin ? (
                            <div
                              className="flex items-center bg-slate-50 px-1.5 py-1 rounded-lg border border-slate-200/70"
                              title="Rate report quality"
                            >
                              {[1, 2, 3, 4, 5].map((star) => (
                                <button
                                  key={star}
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await updateDoc(doc(db, 'dailyReports', report.id), {
                                        managerScore: star,
                                      });
                                      toast.success('Rating saved');
                                    } catch {
                                      toast.error('Failed to save rating');
                                    }
                                  }}
                                  className={cn(
                                    'p-0.5 cursor-pointer transition-colors',
                                    (report.managerScore || 0) >= star
                                      ? 'text-amber-400'
                                      : 'text-slate-200 hover:text-amber-300'
                                  )}
                                >
                                  <Star className="w-3.5 h-3.5 fill-current" />
                                </button>
                              ))}
                            </div>
                          ) : report.managerScore > 0 ? (
                            <div className="flex items-center bg-amber-50 px-1.5 py-1 rounded-lg border border-amber-200/70">
                              {[1, 2, 3, 4, 5].map((star) => (
                                <Star
                                  key={star}
                                  className={cn(
                                    'w-3 h-3 fill-current',
                                    report.managerScore >= star
                                      ? 'text-amber-400'
                                      : 'text-slate-200'
                                  )}
                                />
                              ))}
                            </div>
                          ) : null}

                          {report.uid === profile?.uid && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingReportId(report.id);
                                setNewReport({
                                  date: report.date || format(new Date(), 'yyyy-MM-dd'),
                                  productTag: report.productTag || '',
                                  revisionRef: report.revisionRef || '',
                                  hoursWorked: report.hoursWorked || 8,
                                  checkIn: report.checkIn || '09:00',
                                  checkOut: report.checkOut || '17:00',
                                  accomplishments: report.accomplishments || '',
                                  blockers: report.blockers || 'None',
                                  blockerSeverity: hasRealBlocker(report.blockers)
                                    ? (report.blockerSeverity === 'P0' || String(report.blockers || '').startsWith('[P0]') ? 'P0' : 'P1')
                                    : 'none',
                                  selectedTasks: Array.isArray(report.selectedTasks)
                                    ? report.selectedTasks
                                    : [],
                                  attachments: Array.isArray(report.attachments)
                                    ? report.attachments
                                    : [],
                                  confidenceScore: report.confidenceScore || 3,
                                  tomorrowGoals: report.tomorrowGoals || '',
                                });
                                setIsMobileFormExpanded(true);
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer transition-colors"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Accomplishments */}
                      <div className="bg-slate-50/70 rounded-xl p-3.5 border border-slate-100">
                        <p className="text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                          {report.accomplishments}
                        </p>
                      </div>

                      {/* Linked Tasks + Single Link Button */}
                      {(linkedTaskIds.length > 0 || canLinkTasks) && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {linkedTaskIds.map((tid) => {
                            const t = tasks.find((task: any) => task.id === tid);
                            if (!t) return null;
                            return (
                              <span
                                key={tid}
                                className="inline-flex items-center gap-1 text-[10px] font-bold bg-white border border-slate-200 text-slate-700 rounded-lg px-2 py-1"
                              >
                                <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                                <span className="max-w-[220px] truncate">{t.title}</span>
                              </span>
                            );
                          })}
                          {canLinkTasks && (
                            <button
                              type="button"
                              onClick={() => {
                                setLinkingTaskReport(report);
                                setIsLinkTaskModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-[#116b96] bg-sky-50 hover:bg-sky-100 border border-sky-200/70 rounded-lg px-2 py-1 cursor-pointer transition-colors"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>Link Tasks</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Blocker (only if real) */}
                      {showBlocker && (
                        <div className="bg-rose-50/60 border border-rose-200/80 rounded-xl px-3.5 py-2.5 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <p className="text-xs font-semibold text-rose-800 whitespace-pre-wrap">
                            {report.blockers}
                          </p>
                        </div>
                      )}

                      {/* Tomorrow's Plan (compact) */}
                      {report.tomorrowGoals && String(report.tomorrowGoals).trim() && (
                        <div className="bg-sky-50/50 border border-sky-100 rounded-xl px-3.5 py-2.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[#116b96] mb-1">
                            Next Plan
                          </p>
                          <ul className="space-y-1">
                            {String(report.tomorrowGoals)
                              .split('\n')
                              .filter((line) => line.trim())
                              .map((goal, idx) => (
                                <li
                                  key={idx}
                                  className="text-xs font-medium text-slate-700 flex items-start gap-1.5"
                                >
                                  <ArrowRight className="w-3.5 h-3.5 text-[#2098D0] shrink-0 mt-0.5" />
                                  <span>{goal}</span>
                                </li>
                              ))}
                          </ul>
                        </div>
                      )}

                      {/* Attachments */}
                      {Array.isArray(report.attachments) && report.attachments.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {report.attachments.map((att: any, idx: number) => (
                            <a
                              key={idx}
                              href={att.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center justify-between gap-2 p-2.5 bg-white border border-slate-200 hover:border-[#2098D0]/60 rounded-xl transition-colors"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <FileText className="w-3.5 h-3.5 text-[#2098D0] shrink-0" />
                                <span className="text-xs font-semibold text-slate-800 truncate">
                                  {att.name}
                                </span>
                              </span>
                              <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            </a>
                          ))}
                        </div>
                      )}

                      {/* Unified Collapsible Feedback & Notes Footer */}
                      <div className="pt-2.5 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedNotesReportId((prev) =>
                              prev === report.id ? null : report.id
                            )
                          }
                          className="w-full flex items-center justify-between text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          <span className="flex items-center gap-1.5">
                            <MessageSquare className="w-3.5 h-3.5 text-[#2098D0]" />
                            <span>Feedback &amp; Notes ({mergedNotes.length})</span>
                            {report.reviewedBy && (
                              <span className="text-[10px] font-semibold text-emerald-700 ml-1 inline-flex items-center gap-0.5">
                                <Shield className="w-3 h-3" /> {report.reviewedBy}
                              </span>
                            )}
                          </span>
                          {isNotesExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {isNotesExpanded && (
                          <div className="mt-3 space-y-2.5">
                            {mergedNotes.length > 0 && (
                              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                                {mergedNotes.map((n) => (
                                  <div
                                    key={n.id}
                                    className={cn(
                                      'rounded-xl p-2.5 border text-xs',
                                      n.tag === 'Review'
                                        ? 'bg-sky-50/50 border-sky-100'
                                        : 'bg-slate-50 border-slate-150'
                                    )}
                                  >
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                      <span className="flex items-center gap-1.5 font-bold text-slate-800">
                                        <span>{n.author}</span>
                                        <span
                                          className={cn(
                                            'text-[9px] px-1.5 py-0.2 rounded uppercase font-extrabold',
                                            n.tag === 'Review'
                                              ? 'bg-white text-[#116b96] border border-sky-200'
                                              : 'bg-white text-slate-500 border border-slate-200'
                                          )}
                                        >
                                          {n.tag}
                                        </span>
                                      </span>
                                      <span className="text-[10px] text-slate-400">
                                        {formatSafeTimestamp(n.createdAt)}
                                      </span>
                                    </div>
                                    <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">
                                      {n.text}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                placeholder={
                                  isReportManager
                                    ? 'Add review feedback or note...'
                                    : 'Add a note...'
                                }
                                value={noteInputs[report.id] || ''}
                                onChange={(e) =>
                                  setNoteInputs((prev) => ({
                                    ...prev,
                                    [report.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleAddNote(report);
                                  }
                                }}
                                className="flex-1 px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#2098D0]"
                              />
                              <button
                                type="button"
                                disabled={
                                  submittingNoteId === report.id ||
                                  !noteInputs[report.id]?.trim()
                                }
                                onClick={() => handleAddNote(report)}
                                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#0B1220] hover:bg-slate-800 text-white disabled:opacity-40 cursor-pointer transition-colors"
                              >
                                Send
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}

                {filteredReports.length > visibleReportCount && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => setVisibleReportCount((prev) => prev + 25)}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 cursor-pointer transition-colors"
                    >
                      <span>
                        Load More ({filteredReports.length - visibleReportCount} remaining)
                      </span>
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Single Clean AI Summary Modal */}
      {isSummarizerModalOpen && (
        <Suspense fallback={null}>
          <AiReportSummarizerModal
            isOpen={isSummarizerModalOpen}
            onClose={() => setIsSummarizerModalOpen(false)}
            reports={reports}
            users={users}
          />
        </Suspense>
      )}

      {/* Link Task to Report Modal */}
      {isLinkTaskModalOpen && (
        <Suspense fallback={null}>
          <LinkTaskToReportModal
            isOpen={isLinkTaskModalOpen}
            onClose={() => {
              setIsLinkTaskModalOpen(false);
              setLinkingTaskReport(null);
            }}
            report={linkingTaskReport}
            tasks={tasks}
            users={users}
            phases={phases}
            onUpdated={(reportId, updatedTaskIds) => {
              setReports((prev) =>
                prev.map((r) =>
                  r.id === reportId ? { ...r, selectedTasks: updatedTaskIds } : r
                )
              );
            }}
          />
        </Suspense>
      )}
    </motion.div>
  );
}
