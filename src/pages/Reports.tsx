import React, { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { collection, query, onSnapshot, addDoc, orderBy, where, doc, updateDoc, limit } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, logActivity } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { format, subDays } from 'date-fns';
import { uploadToDrive } from '../lib/drive';
import { 
  Send, FileText, Calendar, Clock, User, Filter, Download, Paperclip, X, ExternalLink, Upload, 
  RefreshCw, Cloud, BarChart2, Sparkles, AlertCircle, Star, 
  CheckCircle2, Plus, Info, ChevronRight, ChevronUp, ChevronDown, AlertTriangle, Play, Award, ClipboardCheck, ArrowRight, Sparkle, Copy, CheckSquare, Smile,
  LogIn, LogOut, Mail, MessageSquare, Volume2, VolumeX, MessageCircle, CheckCircle, Shield, Square, Loader2, Link2
} from 'lucide-react';
import { cn } from '../lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import { getGeminiClient } from '../lib/gemini';
import { toast } from 'react-hot-toast';
import ReportNlpSummaryPanel from '../components/reports/ReportNlpSummaryPanel';
import { AiReviewDraftButton } from '../components/reports/AiReviewDraftButton';
import { suggestTasksForReport } from '../utils/reportTaskMatcher';
import { syncReportingSummaryToFirestore } from '../services/reportingSyncService';
import { useAppData } from '../contexts/AppDataContext';
import { useDriveStatus } from '../hooks/useDriveStatus';
import { useFileUpload } from '../hooks/useFileUpload';
import { buildAllReportEmployees, isDeletedEmployee, resolveReportAuthorName } from '../utils/userHelpers';
import { downloadCSVFile } from '../utils/csvExport';
import StatusBadge from '../components/ui/StatusBadge';

const WeeklyProgress = React.lazy(() => import('./WeeklyProgress'));
const TaskDeliverablesHub = React.lazy(() => import('../components/reports/TaskDeliverablesHub'));
const AiReportSummarizerModal = React.lazy(() => import('../components/reports/AiReportSummarizerModal'));
const LinkTaskToReportModal = React.lazy(() => import('../components/reports/LinkTaskToReportModal'));
const ReportsMarkdownView = React.lazy(() => import('../components/reports/ReportsMarkdownView'));
const ReportsSystemCharts = React.lazy(() => import('../components/reports/ReportsSystemCharts'));

type ReportsHubTab = 'daily' | 'deliverables' | 'weekly' | 'system';

const PRODUCT_TRACK_OPTIONS = [
  'SPX Smart Switch',
  'SPX Home',
  'SPX Core',
  'SPX IR Controller',
  'Mobile App & Cloud',
  'General / Operations',
];

const hasRealBlocker = (val?: unknown): boolean => {
  if (typeof val !== 'string') return false;
  const t = val.trim().toLowerCase();
  return t.length > 0 && !['none', 'n/a', 'na', '-', 'no', 'no blockers', 'لا يوجد', 'لايوجد'].includes(t);
};

export default function Reports() {
  const { profile, isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const resolveReportsTab = (raw: string | null): ReportsHubTab => {
    if (raw === 'deliverables' || raw === 'weekly' || raw === 'system') return raw;
    return 'daily';
  };
  const [activeTab, setActiveTab] = useState<ReportsHubTab>(() => resolveReportsTab(searchParams.get('tab')));
  const [isSummarizerModalOpen, setIsSummarizerModalOpen] = useState(false);
  const [summarizerPreselect, setSummarizerPreselect] = useState<{ date?: string; userId?: string } | null>(null);
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine'>('all');
  const [linkingTaskReport, setLinkingTaskReport] = useState<any | null>(null);
  const [isLinkTaskModalOpen, setIsLinkTaskModalOpen] = useState(false);

  // Report Reading & Replies state
  const [readingReportId, setReadingReportId] = useState<string | null>(null);
  const [expandedRepliesReportId, setExpandedRepliesReportId] = useState<string | null>(null);
  const [replyInputText, setReplyInputText] = useState<{ [reportId: string]: string }>({});
  const [submittingReply, setSubmittingReply] = useState<string | null>(null);
  
  const { tasks, products, phases, users, dailyReports: sharedDailyReports } = useAppData();
  const [reports, setReports] = useState<any[]>(() => sharedDailyReports);
  const { isDriveConnected: driveConnected, isCentralized } = useDriveStatus();
  const { setIsUploading } = useFileUpload();
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmittingDigest, setIsSubmittingDigest] = useState(false);
  
  const [generatingReport, setGeneratingReport] = useState(false);
  const [aiReport, setAiReport] = useState<string | null>(null);
  
  // States for Saved Executive Reports
  const [savedReports, setSavedReports] = useState<any[]>([]);
  const [selectedReportId, setSelectedReportId] = useState<string>('');
  const [executiveTab, setExecutiveTab] = useState<'kpi' | 'report' | 'actions'>('kpi');
  
  // Inline task creation panel states
  const [convertingActionId, setConvertingActionId] = useState<string | null>(null);
  const [taskCreationData, setTaskCreationData] = useState({
    productId: '',
    phaseId: '',
    assignedTo: '',
    priority: 'Medium',
    dueDate: '',
    estimatedEffort: '8'
  });
  
  // States for AI Employee Performance Evaluation
  const [selectedEmployee, setSelectedEmployee] = useState<string>('');
  const [evaluationPeriod, setEvaluationPeriod] = useState<'7days' | '30days' | 'all'>('30days');
  const [aiEvaluationResult, setAiEvaluationResult] = useState<string | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  const [isMobileFormExpanded, setIsMobileFormExpanded] = useState(false);
  const [isMobileFilterExpanded, setIsMobileFilterExpanded] = useState(false);

  const handleAddComment = async (reportId: string, currentComments: any[] = []) => {
    const text = commentInputs[reportId];
    if (!text?.trim() || !profile) return;
    
    try {
      const newComment = {
        id: Date.now().toString(),
        text: text.trim(),
        uid: profile.uid,
        name: profile.name || profile.email,
        createdAt: new Date().toISOString()
      };
      
      const updatedComments = [...currentComments, newComment];
      await updateDoc(doc(db, 'dailyReports', reportId), { comments: updatedComments });
      
      setCommentInputs(prev => ({ ...prev, [reportId]: '' }));
      toast.success('Comment added');
    } catch (error) {
      console.error(error);
      toast.error('Failed to add comment');
    }
  };

  const calculateDuration = (checkInStr: string, checkOutStr: string): number => {
    if (!checkInStr || !checkOutStr) return 0;
    const [inH, inM] = checkInStr.split(':').map(Number);
    const [outH, outM] = checkOutStr.split(':').map(Number);
    if (isNaN(inH) || isNaN(inM) || isNaN(outH) || isNaN(outM)) return 0;
    
    const inMinutes = inH * 60 + inM;
    let outMinutes = outH * 60 + outM;
    
    let diffMinutes = outMinutes - inMinutes;
    if (diffMinutes < 0) {
      diffMinutes += 24 * 60;
    }
    
    const hours = diffMinutes / 60;
    return Math.round(hours * 10) / 10;
  };

  const [newReport, setNewReport] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    productTag: '',
    revisionRef: '',
    hoursWorked: 8,
    checkIn: '09:00',
    checkOut: '17:00',
    accomplishments: '',
    blockers: 'None',
    selectedTasks: [] as string[],
    attachments: [] as any[],
    confidenceScore: 3,
    tomorrowGoals: ''
  });

  const goalsList = useMemo(() => {
    return (newReport.tomorrowGoals || '').split('\n').filter(g => g.trim() !== '');
  }, [newReport.tomorrowGoals]);

  const handleAddGoal = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed) return;
    setNewReport(prev => ({
      ...prev,
      tomorrowGoals: prev.tomorrowGoals ? `${prev.tomorrowGoals}\n${trimmed}` : trimmed
    }));
  };

  const handleRemoveGoal = (indexToRemove: number) => {
    const updatedList = goalsList.filter((_, idx) => idx !== indexToRemove);
    setNewReport(prev => ({
      ...prev,
      tomorrowGoals: updatedList.join('\n')
    }));
  };

  const reportQualityScore = useMemo(() => {
    let score = 20; // base score for date & hours
    if (newReport.accomplishments.trim().length > 15) score += 35; // detailed achievements
    else if (newReport.accomplishments.trim().length > 0) score += 15;
    
    if (newReport.selectedTasks.length > 0) score += 20; // linked deliverables
    
    if (goalsList.length > 0) score += 15; // tomorrow's plan
    
    if (newReport.blockers !== 'None' && newReport.blockers.trim().length > 3) score += 10; // active issue reporting
    else if (newReport.blockers === 'None') score += 10; // marked "no issues"
    
    return Math.min(score, 100);
  }, [newReport.accomplishments, newReport.selectedTasks, goalsList, newReport.blockers]);

  // URL State for Filters & Active Hub Tab
  const filterUser = searchParams.get('user') || '';
  const filterStartDate = searchParams.get('startDate') || '';
  const filterEndDate = searchParams.get('endDate') || '';
  const filterStatus = searchParams.get('status') || '';
  const filterBlockersOnly = searchParams.get('blockers') === '1';
  const [visibleReportCount, setVisibleReportCount] = useState(25);

  useEffect(() => {
    setVisibleReportCount(25);
  }, [scopeFilter, filterUser, filterStartDate, filterEndDate, filterStatus, filterBlockersOnly]);

  useEffect(() => {
    setActiveTab(resolveReportsTab(searchParams.get('tab')));
  }, [searchParams]);

  const handleSwitchTab = (tab: ReportsHubTab) => {
    setActiveTab(tab);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (tab === 'daily') next.delete('tab');
      else next.set('tab', tab);
      return next;
    }, { replace: true });
  };

  const updateFilter = (key: string, value: string) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  };

  const updateFilters = (updates: Record<string, string>) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(updates)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });
  };

  const userRole = (profile as any)?.role || '';
  const isReportManager = isAdmin ||
    userRole === 'admin' ||
    userRole === 'manager' ||
    userRole === 'hardware_lead' ||
    userRole === 'lead' ||
    userRole === 'Admin';
  const canViewAllReports = Boolean(profile && !profile.isBlocked);

  useEffect(() => {
    setReports(sharedDailyReports);
  }, [sharedDailyReports]);

  const selectedReportIdRef = useRef(selectedReportId);
  selectedReportIdRef.current = selectedReportId;

  useEffect(() => {
    if (activeTab !== 'system') return;

    const qSaved = query(collection(db, 'savedExecutiveReports'), orderBy('createdAt', 'desc'), limit(30));
    const unsubscribeSaved = onSnapshot(qSaved, (snapshot) => {
      const fetched = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as any));
      setSavedReports(fetched);
      
      // Auto select the first one if none selected and we have reports
      if (fetched.length > 0 && !selectedReportIdRef.current) {
        setSelectedReportId(fetched[0].id);
        setAiReport(fetched[0].content);
      }
    }, (error) => {
      console.error('Error fetching savedExecutiveReports:', error);
    });
    return () => unsubscribeSaved();
  }, [activeTab]);

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || isSubmitting) return;

    setIsSubmitting(true);
    try {
      let docRefId = editingReportId;
      if (editingReportId) {
        await updateDoc(doc(db, 'dailyReports', editingReportId), {
          ...newReport,
          userName: profile.name || profile.email || '',
          userEmail: profile.email || '',
          userRole: profile.role || '',
          hoursWorked: Number(newReport.hoursWorked),
          updatedAt: new Date().toISOString()
        });
        console.log('Report updated in Firestore successfully');
      } else {
        const docRef = await addDoc(collection(db, 'dailyReports'), {
          ...newReport,
          uid: profile.uid,
          userName: profile.name || profile.email || '',
          userEmail: profile.email || '',
          userRole: profile.role || '',
          hoursWorked: Number(newReport.hoursWorked),
          createdAt: new Date().toISOString()
        });
        docRefId = docRef.id;
        console.log('Report saved to Firestore successfully');
        
        // Log activity to Firestore
        if (profile) {
          logActivity(
            'report_submitted',
            `submitted a tracker report tracking ${newReport.hoursWorked} hours`,
            docRef.id,
            'Daily Report',
            { name: profile.name, role: profile.role, uid: profile.uid }
          ).catch(err => console.error('Failed to log report activity:', err));
        }
      }
      
      // Auto sync updated reporting summary to Firestore document /reporting/summary
      syncReportingSummaryToFirestore().catch(e => console.warn('Auto reporting sync notice:', e?.message));
      
      // Add attachments to the files collection
      if (!editingReportId && newReport.attachments && newReport.attachments.length > 0) {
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
            sourceType: 'Report'
          });
        }
      }

      // Send email notification to manager & info@smartpyramids.com via backend
      try {
        const response = await fetch('/api/send-report-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reportData: newReport,
            userName: profile.name,
            userEmail: profile.email,
            managerEmail: profile.email,
            recipientEmail: profile.email,
            isUpdate: !!editingReportId
          })
        });
        
        if (!response.ok) {
           const errData = await response.json().catch(() => null);
           console.error('Failed to send email notification:', errData);
           if (errData && errData.error && errData.error.includes("SMTP")) {
              toast.error("Report saved securely, but email sending failed because Secrets (SMTP Config) are missing in Settings.");
           } else {
              toast.error("Report saved, but we couldn't send the automated email notification.");
           }
        } else {
           const resData = await response.json().catch(() => ({}));
           console.log('Email notification sent successfully', resData);
           toast.success(`Report saved and emailed to manager (${profile.email || 'info@smartpyramids.com'})!`);
        }
      } catch (emailError) {
         console.error('Error stringifying email request', emailError);
         toast.error("Failed to connect to email server.");
      }

      // Notify Telegram Bot in background if enabled
      fetch('/api/telegram/notify-submission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report: {
            ...newReport,
            userName: profile.name || profile.email || 'Team Member',
            userRole: profile.role || 'R&D',
            tasksCompleted: newReport.accomplishments,
            hoursWorked: newReport.hoursWorked,
            rating: newReport.confidenceScore
          }
        })
      }).catch(e => console.warn('Telegram notification error:', e));

      setNewReport({
        date: format(new Date(), 'yyyy-MM-dd'),
        productTag: '',
        revisionRef: '',
        hoursWorked: 8,
        checkIn: '09:00',
        checkOut: '17:00',
        accomplishments: '',
        blockers: 'None',
        selectedTasks: [],
        attachments: [],
        confidenceScore: 3,
        tomorrowGoals: ''
      });
      setEditingReportId(null);
      toast.success(editingReportId ? 'Report updated successfully!' : 'Report submitted successfully!');
    } catch (error) {
      console.error('Error saving report to Firestore:', error);
      handleFirestoreError(error, editingReportId ? OperationType.UPDATE : OperationType.CREATE, 'dailyReports');
    } finally {
      setIsSubmitting(false);
    }
  };


  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    try {
      setUploadError(null);
      console.log('Starting file upload for', files.length, 'files');
      const totalFiles = files.length;
      
      for (let i = 0; i < totalFiles; i++) {
        const file = files[i];
        // Calculate base progress for already completed files
        const baseProgress = (i / totalFiles) * 100;
        
        const uploadedFile = await uploadToDrive(file, (progress) => {
          // Calculate overall progress: (completed_files * 100 + current_file_progress) / total_files
          const overallProgress = baseProgress + (progress / totalFiles);
          console.log(`Overall upload progress: ${Math.round(overallProgress)}%`);
          setUploadProgress(overallProgress);
        });
        
        setNewReport(prev => ({
          ...prev,
          attachments: [...prev.attachments, {
            name: uploadedFile.name,
            url: uploadedFile.url,
            size: uploadedFile.size,
            uploadedAt: uploadedFile.uploadedAt,
            id: uploadedFile.id,
            source: uploadedFile.source || 'gdrive-central'
          }]
        }));
      }
      console.log('All files uploaded successfully');
      setUploadProgress(null);
      toast.success('Attachment uploaded successfully!');
    } catch (error: any) {
      console.error('Error uploading file:', error);
      setUploadError(error?.message || 'Failed to upload file. Please try again.');
      setUploadProgress(null);
      toast.error(error?.message || 'Failed to upload attachment');
    } finally {
      setIsUploading(false);
    }
  };

  const handleSendLateReminders = async () => {
    setIsSubmitting(true);
    try {
      const today = format(new Date(), 'yyyy-MM-dd');
      const lateUsers: any[] = [];
      
      users.forEach(user => {
        const hasReportedToday = reports.some(r => r.uid === user.uid && r.date === today);
        if (!hasReportedToday) {
           const userPendingTasks = tasks.filter(t => t.assignedTo === user.uid && t.status !== 'Completed');
           lateUsers.push({
             email: user.email,
             name: user.name,
             pendingTasks: userPendingTasks
           });
        }
      });
      
      if (lateUsers.length === 0) {
        toast.success('All team members have already submitted their daily reports today!');
        setIsSubmitting(false);
        return;
      }
      
      const response = await fetch('/api/send-late-reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lateUsers, senderEmail: profile?.email })
      });
      
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success !== false) {
        if (data.warning) {
          toast(data.warning, { icon: '🔔', duration: 7000 });
        } else {
          toast.success(`Successfully sent reminders to ${lateUsers.length} team members.`);
        }
      } else {
        const errorMsg = data.error || data.warning || 'Failed to send reminders.';
        if (errorMsg.includes('535') || errorMsg.toLowerCase().includes('authentication') || errorMsg.toLowerCase().includes('invalid login')) {
          toast('Reminders delivered to members in-app & push! (Email delivery held: Hostinger SMTP login 535 - update mailbox password in Team > Reminders > Config).', { icon: '🔔', duration: 7000 });
        } else {
          toast.error(`Failed to send reminders: ${errorMsg}`);
        }
      }
    } catch (error) {
      console.error(error);
      toast.error('Error connecting to the server to send reminders.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendDailyDigest = async () => {
    setIsSubmittingDigest(true);
    try {
      const response = await fetch('/api/send-daily-digest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientEmail: profile?.email || 'info@smartpyramids.com' })
      });
      
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success !== false) {
        if (data.warning) {
          toast(data.warning, { icon: '📊', duration: 7000 });
        } else {
          toast.success(`Daily Digest sent successfully to ${data.recipient || profile?.email || 'managers'}! (Included Reports: ${data.reportsCount || 0}, Tasks: ${data.tasksCount || 0})`);
        }
      } else {
        const errorMsg = data.error || data.warning || 'Failed to send Daily Digest.';
        if (errorMsg.includes('535') || errorMsg.toLowerCase().includes('authentication') || errorMsg.toLowerCase().includes('invalid login')) {
          toast('Daily digest prepared! (Email delivery held: Hostinger SMTP login 535 - update mailbox password in Team > Reminders > Config).', { icon: '📊', duration: 7000 });
        } else {
          toast.error(`Failed to send digest: ${errorMsg}`);
        }
      }
    } catch (error) {
      console.error(error);
      toast.error('Error connecting to the server to send daily digest.');
    } finally {
      setIsSubmittingDigest(false);
    }
  };

  const handleRemoveNewAttachment = async (index: number) => {
    if (!isAdmin) {
      toast.error('Only administrators can remove attachments.');
      return;
    }
    const attachment = newReport.attachments[index];
    if (attachment.source === 'gdrive-central' && attachment.id) {
      try {
        await fetch(`/api/upload/${attachment.id}`, { method: 'DELETE' });
      } catch (e) {
        console.error("Failed to delete from central Drive", e);
      }
    }
    setNewReport(prev => ({
      ...prev,
      attachments: prev.attachments.filter((_, i) => i !== index)
    }));
  };

  const allReportEmployees = useMemo(
    () => buildAllReportEmployees(users, reports),
    [users, reports]
  );

  const getUserName = (uidOrReport: string | Record<string, any>) =>
    resolveReportAuthorName(users, uidOrReport, reports, 'Former Employee');

  const todayKey = useMemo(() => format(new Date(), 'yyyy-MM-dd'), []);
  const sevenDaysAgoKey = useMemo(() => format(subDays(new Date(), 6), 'yyyy-MM-dd'), []);

  const { blockersCount, missingTodayUsers } = useMemo(() => {
    const bCount = reports.filter((r) => hasRealBlocker(r?.blockers)).length;

    const submittedTodayIds = new Set<string>();
    for (const r of reports) {
      if (r?.date === todayKey && r?.uid) {
        submittedTodayIds.add(String(r.uid));
      }
    }

    const missing = (users || []).filter((u: any) => {
      if (!u || u.isBlocked) return false;
      const email = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
      if (email === 'design@smartpyramids.lab') return false;
      const ids = [u.uid, u.id, u.legacyUid, ...(Array.isArray(u.aliasIds) ? u.aliasIds : [])]
        .filter((v): v is string => Boolean(v))
        .map(String);
      return ids.length > 0 && !ids.some((id) => submittedTodayIds.has(id));
    });

    return { blockersCount: bCount, missingTodayUsers: missing };
  }, [reports, users, todayKey]);

  const filteredReports = useMemo(() => {
    const selectedEmp = filterUser
      ? allReportEmployees.find((e) => e.uid === filterUser || e.id === filterUser || e.aliasIds?.includes(filterUser))
      : null;
    const selectedEmpIds = selectedEmp?.aliasIds || (filterUser ? [filterUser] : []);

    return reports.filter(report => {
      if (scopeFilter === 'mine' && report.uid !== profile?.uid) return false;
      if (filterUser && !selectedEmpIds.includes(report.uid)) return false;
      if (filterStartDate && report.date < filterStartDate) return false;
      if (filterEndDate && report.date > filterEndDate) return false;
      if (filterStatus) {
        const status = report.reviewStatus || 'Pending';
        if (status !== filterStatus) return false;
      }
      if (filterBlockersOnly && !hasRealBlocker(report?.blockers)) {
        return false;
      }
      return true;
    });
  }, [reports, allReportEmployees, scopeFilter, profile?.uid, filterUser, filterStartDate, filterEndDate, filterStatus, filterBlockersOnly]);

  const handleReadSingleReport = (report: any) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast.error('Voice readout is not supported in this browser.');
      return;
    }

    if (readingReportId === report.id) {
      window.speechSynthesis.cancel();
      setReadingReportId(null);
      return;
    }

    window.speechSynthesis.cancel();
    const userName = getUserName(report.uid);
    const speechText = `Engineering report for ${userName} on ${report.date}. Hours worked: ${report.hoursWorked} hours. Accomplishments: ${report.accomplishments || 'Not specified'}. Tomorrow's plan: ${report.tomorrowGoals || 'Not specified'}. Blockers: ${report.blockers || 'None'}.`;

    const utterance = new SpeechSynthesisUtterance(speechText);
    utterance.lang = 'en-US';
    utterance.rate = 0.95;
    utterance.onstart = () => setReadingReportId(report.id);
    utterance.onend = () => setReadingReportId(null);
    utterance.onerror = () => setReadingReportId(null);

    window.speechSynthesis.speak(utterance);
    toast.success(`Reading report for ${userName}...`);
  };

  const handleAddReplyToReport = async (reportId: string) => {
    const text = (replyInputText[reportId] || '').trim();
    if (!text) {
      toast.error('Please enter a review note or reply message.');
      return;
    }

    setSubmittingReply(reportId);
    try {
      const targetReport = reports.find(r => r.id === reportId);
      const existingReplies = targetReport?.replies || [];
      const newReply = {
        id: `reply-${Date.now()}`,
        authorUid: profile?.uid || 'manager',
        authorName: profile?.name || profile?.email || 'Leadership',
        authorRole: profile?.role || 'Lead',
        text,
        createdAt: new Date().toISOString()
      };

      await updateDoc(doc(db, 'dailyReports', reportId), {
        replies: [...existingReplies, newReply],
        updatedAt: new Date().toISOString()
      });

      setReplyInputText(prev => ({ ...prev, [reportId]: '' }));
      toast.success('Official review reply added successfully');
    } catch (err: any) {
      console.error('Error adding reply:', err);
      toast.error('Failed to add reply');
    } finally {
      setSubmittingReply(null);
    }
  };

  const handleUpdateReportStatus = async (reportId: string, newStatus: string) => {
    try {
      await updateDoc(doc(db, 'dailyReports', reportId), {
        reviewStatus: newStatus,
        reviewedBy: profile?.name || profile?.email,
        reviewedAt: new Date().toISOString()
      });
      toast.success(`Report status updated to "${newStatus}"`);

      // If status changed to Needs Revision, provide convenient guidance to post AI review instructions
      if (newStatus === 'Needs Revision') {
        toast((t) => (
          <div className="text-xs">
            <p className="font-bold text-rose-700">Status set to Needs Revision</p>
            <p className="text-slate-600 mt-0.5">Use <strong>Smart Draft AI</strong> below to provide constructive revision instructions to the engineer.</p>
          </div>
        ), { duration: 5000, icon: '🔄' });
      }
    } catch (err: any) {
      console.error('Error updating status:', err);
      toast.error('Failed to update report status');
    }
  };

  // System Analytics processing
  const taskStatusData = useMemo(() => {
    const statuses = { Pending: 0, 'In Progress': 0, Completed: 0 };
    tasks.forEach(task => {
      if (statuses[task.status as keyof typeof statuses] !== undefined) {
        statuses[task.status as keyof typeof statuses]++;
      }
    });
    return Object.entries(statuses).map(([name, value]) => ({ name, value }));
  }, [tasks]);

  const tasksByProductData = useMemo(() => {
    const counts: Record<string, { product: string; pending: number; inProgress: number; completed: number }> = {};
    products.forEach(p => {
      counts[p.id] = { product: p.name, pending: 0, inProgress: 0, completed: 0 };
    });
    tasks.forEach(task => {
      if (counts[task.productId]) {
        if (task.status === 'Pending') counts[task.productId].pending++;
        else if (task.status === 'In Progress') counts[task.productId].inProgress++;
        else if (task.status === 'Completed') counts[task.productId].completed++;
      }
    });
    return Object.values(counts);
  }, [tasks, products]);

  const handleGenerateAIReport = async () => {
    setGeneratingReport(true);
    setAiReport(null);
    try {
      // Gather granular and qualitative information for an extremely high-fidelity and professional report
      const criticalTasks = tasks
        .filter(t => t.priority === 'High' || t.status === 'In Progress' || t.priority === 'Critical')
        .map(t => ({
          title: t.title || t.name,
          status: t.status,
          priority: t.priority,
          product: products.find(p => p.id === t.productId)?.name || 'Generic System',
          assignee: getUserName(t.assignedTo)
        }))
        .slice(0, 20);

      const recentTeamLogs = reports
        .slice(0, 15)
        .map(r => ({
          date: r.date,
          employee: getUserName(r.uid),
          hours: r.hoursWorked,
          confidence: r.confidenceScore,
          accomplishments: r.accomplishments,
          blockers: r.blockers,
          tomorrowGoals: r.tomorrowGoals || ''
        }));

      const activeProductsList = products.map(p => ({
        name: p.name,
        description: p.description
      }));

      const statsSummary = {
        totalTasks: tasks.length,
        completedTasks: tasks.filter(t => t.status === 'Completed').length,
        inProgressTasks: tasks.filter(t => t.status === 'In Progress').length,
        pendingTasks: tasks.filter(t => t.status === 'Pending').length,
        productsCount: products.length,
        usersCount: users.length,
        activePhases: phases.map(p => p.name || p)
      };

      const systemDateRange = {
        generatedAt: format(new Date(), "yyyy-MM-dd HH:mm:ss 'UTC'")
      };

      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are a world-class Chief Operating Officer (COO) and Lead Systems Engineering Auditor with deep technical expertise in complex hardware/software co-design, smart IoT architecture, and high-tech product delivery.
Please compile a highly authoritative, multi-dimensional AI Corporate Executive Summary and Engineering Audit Report. Use professional, boardroom-ready, elite corporate English.

The target system dataset is provided below:
- System Metadata & Timing: ${JSON.stringify(systemDateRange, null, 2)}
- Quantitative Core Status: ${JSON.stringify(statsSummary, null, 2)}
- Task Breakdown By Product: ${JSON.stringify(tasksByProductData, null, 2)}
- Core Pipeline Critical Deliverables (Active & Urgent): ${JSON.stringify(criticalTasks, null, 2)}
- Active Products: ${JSON.stringify(activeProductsList, null, 2)}
- Staff Daily Accomplishments & Active Operational Blockers (Recent Logs): ${JSON.stringify(recentTeamLogs, null, 2)}

You MUST respond ONLY with a raw, valid, minified JSON object in the following format. Ensure that you do not wrap it in any extra markdown blocks (do NOT use \`\`\`json tags, just respond with raw JSON):
{
  "markdownReport": "...(write the full audit report in beautiful detailed Markdown containing all 7 sections as detailed below)...",
  "actionItems": [
    {
      "text": "Conduct immediate signal integrity test on DIN relay boards.",
      "priority": "High"
    },
    ...
  ]
}

Ensure the "markdownReport" is highly comprehensive, detailed, dense, and contains these exact 7 sections (use standard Markdown, using bold highlights, clean bullet-points, high-contrast tables, and executive blockquotes):

1. 🏢 **Corporate Letterhead & Document Classification**:
   - Document ID: "SEC-AI-EXEC-REPT-${format(new Date(), 'yyyyMMdd')}"
   - Document Scope: Multi-Division Systems Performance Audit
   - Author: Automated AI Governance and Auditing Engine
   - Boardroom Routing: Directors, Technical Partners, and CEO
   - Classification: "STRICTLY CONFIDENTIAL - CLASSIFIED OPERATIONS LEVEL"

2. 🚀 **Unified Executive Narrative & Engineering Momentum**:
   - Synthesizing overall engineering progress. Address the work concentration, daily velocity, and whether deliverables are keeping up with standard technical milestones. Let your assessment match the ratio of completed-to-pending tasks in the provided statistics.

3. 📊 **Operational KPI Heatmap & Statistics Table**:
   - Formulate clean, detailed Markdown tables.
   - Summarize overall milestones (Total Tasks, Completed, In-Progress, Pending, Products, Engineers).
   - Show a product-by-product tabular overview summarizing pending, in-progress, and completed tasks. Include custom percentages of completion.

4. 🔬 **Product Pipeline Breakthroughs & Engineering Milestones**:
   - Analyze the raw accomplishment notes from the staff. Call out specifically named engineers (e.g. "Jane Doe") and their exact achievements.
   - Describe technical wins (e.g. hardware validations, firmware uploads, schematic reviews, physical packaging, etc.).

5. ⚠️ **Critical Blockers Audit & Proactive Engineering Mitigations**:
   - Review reported blockers from the logs. Identify actual constraints like material delays, component shortages, integration bugs, etc.
   - Provide concrete, technical mitigation guidelines (e.g., component-second-sourcing, firmware refactoring, automated signal processing benches) to fix the problems.

6. 🎯 **Tactical Action Advisory (30-60-90 Day Roadmap)**:
   - Deliver clear 30, 60, and 90-day actionable items for the leadership to de-risk high-priority deliverables and optimize engineer throughput.

7. ✍ *Governance Validation Protocols & Boardroom Sign-off**:
   - Present twin administrative digital signature boxes with lines for the CTO and CEO to approve the operational audit.`
      });

      let rawText = response.text || '';
      rawText = rawText.trim();
      if (rawText.startsWith("```json")) {
        rawText = rawText.substring(7);
      } else if (rawText.startsWith("```")) {
        rawText = rawText.substring(3);
      }
      if (rawText.endsWith("```")) {
        rawText = rawText.substring(0, rawText.length - 3);
      }
      rawText = rawText.trim();

      let parsedReport = { markdownReport: '', actionItems: [] as any[] };
      try {
        parsedReport = JSON.parse(rawText);
      } catch (parseErr) {
        console.warn("Gemini did not return valid JSON, parsing raw text instead", parseErr);
        parsedReport = {
          markdownReport: response.text || 'No report generated',
          actionItems: [
            { text: "Review active task backlogs and resolve current blockers", priority: "High" },
            { text: "Organize alignment meeting for R&D engineers to coordinate hardware-software integration", priority: "Medium" },
            { text: "Conduct technical code and hardware design reviews for active products", priority: "High" }
          ]
        };
      }

      // Add to Firestore database to preserve state
      const docRef = await addDoc(collection(db, 'savedExecutiveReports'), {
        title: `Corporate Performance & Executive Systems Audit (${format(new Date(), 'yyyy-MM-dd HH:mm')})`,
        content: parsedReport.markdownReport || response.text || 'No report generated',
        createdAt: new Date().toISOString(),
        createdBy: profile?.name || profile?.email || 'AI Engine',
        createdByUid: profile?.uid || '',
        statsSummary: {
          totalTasks: tasks.length,
          completedTasks: tasks.filter(t => t.status === 'Completed').length,
          inProgressTasks: tasks.filter(t => t.status === 'In Progress').length,
          pendingTasks: tasks.filter(t => t.status === 'Pending').length,
          productsCount: products.length,
          usersCount: users.length,
          averageConfidence: reports.length > 0 ? (reports.reduce((acc, curr) => acc + (curr.confidenceScore || 3), 0) / reports.length).toFixed(1) : '3.5',
          activeBlockersCount: reports.filter(r => r.blockers && r.blockers.toLowerCase() !== 'none' && r.blockers.toLowerCase() !== 'n/a' && r.blockers.trim() !== '').length
        },
        actionItems: (parsedReport.actionItems || []).map((item: any, index: number) => ({
          id: `rec-${Date.now()}-${index}`,
          text: item.text,
          priority: item.priority || 'Medium',
          checked: false,
          convertedTaskId: '',
          convertedTaskTitle: ''
        })),
        approvalCTO: false,
        approvalCTOBy: '',
        approvalCTODate: '',
        approvalCEO: false,
        approvalCEOBy: '',
        approvalCEODate: ''
      });

      setSelectedReportId(docRef.id);
      setAiReport(parsedReport.markdownReport || response.text || 'No report generated');
      toast.success("Executive Report generated and successfully archived in Boardroom Hub!");
    } catch (error) {
      console.error('AI Report Error:', error);
      toast.error(`Failed to generate AI report: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setGeneratingReport(false);
    }
  };

  const handleExportExecutiveReportMD = () => {
    if (!aiReport) {
      toast.error('AI Report content is empty.');
      return;
    }
    const blob = new Blob([aiReport], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `executive_report_${format(new Date(), 'yyyy-MM-dd')}.md`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('AI Executive Report exported as Markdown!');
  };

  const handleExportExecutiveReportPDF = () => {
    const contentEl = document.getElementById('ai-executive-report-content');
    if (!contentEl) {
      toast.error('Executive Report content not found for printing.');
      return;
    }

    const reportHtml = contentEl.innerHTML;
    const todayDate = format(new Date(), 'yyyy-MM-dd');
    
    // Find selected report metadata
    const activeReport = savedReports.find(r => r.id === selectedReportId) || {
      title: "Corporate Systems Performance & Executive Audit",
      createdBy: profile?.name || 'AI Engine',
      createdAt: new Date().toISOString(),
      statsSummary: {
        totalTasks: tasks.length,
        completedTasks: tasks.filter(t => t.status === 'Completed').length,
        inProgressTasks: tasks.filter(t => t.status === 'In Progress').length,
        pendingTasks: tasks.filter(t => t.status === 'Pending').length,
        productsCount: products.length,
        usersCount: users.length,
        averageConfidence: '3.5',
        activeBlockersCount: 0
      },
      approvalCTO: false,
      approvalCTOBy: '',
      approvalCTODate: '',
      approvalCEO: false,
      approvalCEOBy: '',
      approvalCEODate: '',
      actionItems: []
    };

    const stats = activeReport.statsSummary || {
      totalTasks: 0,
      completedTasks: 0,
      inProgressTasks: 0,
      pendingTasks: 0,
      productsCount: 0,
      usersCount: 0,
      averageConfidence: '3.5',
      activeBlockersCount: 0
    };

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const docInstance = iframe.contentWindow || iframe.contentDocument;
    if (!docInstance) {
      toast.error('Could not initialize print engine.');
      return;
    }

    const iframeDoc = (docInstance as Window).document || (docInstance as Document);
    
    // Generate recommendation items HTML
    let actionItemsHtml = '';
    if (activeReport.actionItems && activeReport.actionItems.length > 0) {
      actionItemsHtml = `
        <div style="margin-top: 30px; page-break-inside: avoid;">
          <h2 style="color: #1e3a8a; font-size: 16px; font-weight: 800; border-bottom: 2px solid #cbd5e1; padding-bottom: 6px; margin-bottom: 12px; text-transform: uppercase;">TACTICAL ACTION RECOMMENDATIONS CHECKLIST</h2>
          <table style="width: 100%; border-collapse: collapse; font-size: 11.5px; margin-bottom: 20px;">
            <thead>
              <tr style="background-color: #f1f5f9;">
                <th style="border: 1px solid #cbd5e1; padding: 8px 10px; font-weight: 700; text-align: left; color: #1e3a8a; width: 60px;">STATUS</th>
                <th style="border: 1px solid #cbd5e1; padding: 8px 10px; font-weight: 700; text-align: left; color: #1e3a8a; width: 80px;">PRIORITY</th>
                <th style="border: 1px solid #cbd5e1; padding: 8px 10px; font-weight: 700; text-align: left; color: #1e3a8a;">RECOMMENDED DIRECTIVE</th>
                <th style="border: 1px solid #cbd5e1; padding: 8px 10px; font-weight: 700; text-align: left; color: #1e3a8a; width: 150px;">CONVERTED SYSTEM TASK</th>
              </tr>
            </thead>
            <tbody>
              ${activeReport.actionItems.map((item: any) => `
                <tr>
                  <td style="border: 1px solid #cbd5e1; padding: 8px 10px; text-align: center; font-weight: bold; color: ${item.checked ? '#16a34a' : '#d97706'};">
                    ${item.checked ? '✓ RESOLVED' : '• PENDING'}
                  </td>
                  <td style="border: 1px solid #cbd5e1; padding: 8px 10px; font-weight: bold; color: ${item.priority === 'High' || item.priority === 'Critical' ? '#dc2626' : '#4b5563'};">
                    ${item.priority || 'Medium'}
                  </td>
                  <td style="border: 1px solid #cbd5e1; padding: 8px 10px;">
                    ${item.text}
                  </td>
                  <td style="border: 1px solid #cbd5e1; padding: 8px 10px; color: #475569; font-style: italic;">
                    ${item.convertedTaskTitle ? `✓ ${item.convertedTaskTitle}` : 'None'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    // Generate sign-off block HTML
    const signOffHtml = `
      <div style="margin-top: 40px; page-break-inside: avoid; border-top: 2px solid #e2e8f0; padding-top: 25px;">
        <h2 style="color: #1e3a8a; font-size: 15px; font-weight: 800; margin-bottom: 18px; text-transform: uppercase; letter-spacing: 0.05em; text-align: center;">GOVERNANCE VALIDATION PROTOCOLS & SIGN-OFFS</h2>
        <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 40px; margin-top: 15px;">
          <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 15px; text-align: center; background-color: #f8fafc; position: relative;">
            <div style="font-size: 11px; font-weight: bold; color: #475569; text-transform: uppercase; margin-bottom: 15px;">Chief Technology Officer (CTO) Validation</div>
            ${activeReport.approvalCTO ? `
              <div style="border: 2px dashed #16a34a; color: #16a34a; font-size: 13px; font-weight: 900; padding: 8px 12px; display: inline-block; transform: rotate(-3deg); margin-bottom: 10px; text-transform: uppercase; letter-spacing: 1px; border-radius: 4px; background-color: rgba(22, 163, 74, 0.05);">
                BOARDROOM APPROVED
              </div>
              <div style="font-size: 12px; font-weight: 600; color: #0f172a; margin-top: 5px;">Signed By: ${activeReport.approvalCTOBy}</div>
              <div style="font-size: 10px; color: #64748b; margin-top: 2px;">Timestamp: ${format(new Date(activeReport.approvalCTODate), 'yyyy-MM-dd HH:mm')}</div>
            ` : `
              <div style="height: 35px; border-bottom: 1px dashed #94a3b8; margin: 15px 30px;"></div>
              <div style="font-size: 10px; color: #94a3b8; font-style: italic;">Validation Pending Signature</div>
            `}
          </div>

          <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 15px; text-align: center; background-color: #f8fafc; position: relative;">
            <div style="font-size: 11px; font-weight: bold; color: #475569; text-transform: uppercase; margin-bottom: 15px;">Chief Executive Officer (CEO) Validation</div>
            ${activeReport.approvalCEO ? `
              <div style="border: 2px dashed #16a34a; color: #16a34a; font-size: 13px; font-weight: 900; padding: 8px 12px; display: inline-block; transform: rotate(-3deg); margin-bottom: 10px; text-transform: uppercase; letter-spacing: 1px; border-radius: 4px; background-color: rgba(22, 163, 74, 0.05);">
                BOARDROOM APPROVED
              </div>
              <div style="font-size: 12px; font-weight: 600; color: #0f172a; margin-top: 5px;">Signed By: ${activeReport.approvalCEOBy}</div>
              <div style="font-size: 10px; color: #64748b; margin-top: 2px;">Timestamp: ${format(new Date(activeReport.approvalCEODate), 'yyyy-MM-dd HH:mm')}</div>
            ` : `
              <div style="height: 35px; border-bottom: 1px dashed #94a3b8; margin: 15px 30px;"></div>
              <div style="font-size: 10px; color: #94a3b8; font-style: italic;">Validation Pending Signature</div>
            `}
          </div>
        </div>
      </div>
    `;

    const htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>AI Corporate Executive Audit Report</title>
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;950&family=JetBrains+Mono:wght@400;500&display=swap');
          
          body {
            font-family: 'Inter', system-ui, -apple-system, sans-serif;
            color: #0f172a;
            margin: 0;
            padding: 45px;
            line-height: 1.6;
            background-color: #ffffff;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }

          .header-container {
            border-bottom: 4px solid #1e3a8a;
            padding-bottom: 18px;
            margin-bottom: 25px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          }

          .header-title-box h1 {
            margin: 0;
            font-size: 24px;
            color: #1e3a8a;
            font-weight: 950;
            letter-spacing: -0.02em;
          }

          .header-title-box p {
            margin: 4px 0 0 0;
            font-size: 11px;
            color: #475569;
            text-transform: uppercase;
            font-weight: 600;
            letter-spacing: 0.05em;
          }

          .badge-ai {
            font-weight: 800;
            color: #ffffff;
            background-color: #1e3a8a;
            font-size: 10px;
            padding: 6px 14px;
            border-radius: 6px;
            letter-spacing: 1px;
            box-shadow: 0 2px 4px rgba(30, 58, 138, 0.2);
            text-transform: uppercase;
          }

          .meta-grid {
            background-color: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 10px;
            padding: 16px 20px;
            margin-bottom: 30px;
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 14px;
            font-size: 12px;
          }

          .meta-item {
            display: flex;
            flex-direction: column;
          }

          .meta-label {
            font-weight: 700;
            color: #475569;
            font-size: 9px;
            text-transform: uppercase;
            margin-bottom: 3px;
            letter-spacing: 0.05em;
          }

          .meta-value {
            font-weight: 600;
            color: #0f172a;
          }

          .report-body {
            font-size: 13.5px;
            color: #334155;
          }

          .report-body h1 {
            color: #1e3a8a;
            font-size: 17px;
            font-weight: 800;
            border-bottom: 2px solid #f1f5f9;
            padding-bottom: 6px;
            margin-top: 28px;
            margin-bottom: 12px;
            text-transform: uppercase;
            letter-spacing: -0.01em;
          }

          .report-body h2 {
            font-size: 14.5px;
            color: #0f172a;
            margin-top: 22px;
            margin-bottom: 10px;
            font-weight: 700;
          }

          .report-body h3 {
            font-size: 13.5px;
            color: #334155;
            margin-top: 18px;
            margin-bottom: 8px;
            font-weight: 600;
          }

          .report-body p {
            margin-top: 0;
            margin-bottom: 14px;
            text-align: justify;
          }

          .report-body ul, .report-body ol {
            margin-top: 0;
            margin-bottom: 16px;
            padding-inline-start: 20px;
          }

          .report-body li {
            margin-bottom: 6px;
          }

          .report-body table {
            width: 100%;
            border-collapse: collapse;
            margin: 20px 0;
            font-size: 12px;
          }

          .report-body th, .report-body td {
            border: 1px solid #cbd5e1;
            padding: 8px 10px;
            text-align: left;
          }

          .report-body th {
            background-color: #f1f5f9;
            font-weight: 700;
            color: #1e3a8a;
          }

          .report-body tr:nth-child(even) {
            background-color: #f8fafc;
          }

          .report-body blockquote {
            margin: 14px 0;
            padding: 10px 16px;
            border-left: 4px solid #1e3a8a;
            background-color: #f0f4f8;
            color: #1e3a8a;
            font-style: italic;
            border-radius: 4px;
          }

          .report-body code {
            font-family: 'JetBrains Mono', monospace;
            background-color: #f1f5f9;
            padding: 2px 5px;
            border-radius: 4px;
            font-size: 11px;
            color: #0f172a;
          }

          .footer {
            margin-top: 40px;
            padding-top: 15px;
            border-top: 1px solid #e2e8f0;
            text-align: center;
            font-size: 9.5px;
            color: #64748b;
          }

          @media print {
            @page {
              size: A4;
              margin: 15mm;
            }
            body {
               padding: 0;
            }
          }
        </style>
      </head>
      <body>
        <div class="header-container">
          <div class="header-title-box">
            <h1>Corporate Systems Performance & Executive Audit</h1>
            <p>Automated Corporate Governance Summary • Multi-Division Engineering</p>
          </div>
          <div class="badge-ai">
            CLASSIFIED - SECURE AI AUDIT
          </div>
        </div>

        <div class="meta-grid">
          <div class="meta-item">
            <span class="meta-label">Generated On</span>
            <span class="meta-value">${format(new Date(activeReport.createdAt), 'yyyy-MM-dd HH:mm')}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Author / Auditor</span>
            <span class="meta-value">${activeReport.createdBy}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Total Task Scope</span>
            <span class="meta-value">${stats.totalTasks} System Tasks (${stats.completedTasks} Completed)</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Organizational Health</span>
            <span class="meta-value">Confidence Rating: ${stats.averageConfidence}/5.0</span>
          </div>
        </div>

        <div class="report-body">
          ${reportHtml}
        </div>

        ${actionItemsHtml}
        
        ${signOffHtml}

        <div class="footer">
          This governance audit and systems evaluation report is an executive-level summary systematically analytical processed via secure models. Confidentiality and security protocols apply.
        </div>

        <script>
          window.onload = function() {
            setTimeout(function() {
              window.print();
            }, 300);
          };
        </script>
      </body>
      </html>
    `;

    const docElement = (docInstance as Window).window || docInstance;
    iframeDoc.open();
    iframeDoc.write(htmlContent);
    iframeDoc.close();

    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 5000);
  };

  const handleSelectReport = (reportId: string) => {
    setSelectedReportId(reportId);
    const rep = savedReports.find(r => r.id === reportId);
    if (rep) {
      setAiReport(rep.content);
    } else {
      setAiReport(null);
    }
  };

  const handleSignOff = async (roleType: 'CTO' | 'CEO') => {
    if (!selectedReportId || !profile) {
      toast.error('No report selected or unauthorized.');
      return;
    }
    
    try {
      const reportRef = doc(db, 'savedExecutiveReports', selectedReportId);
      const updateData: any = {};
      const dateNow = new Date().toISOString();
      const userName = profile.name || profile.email;
      
      if (roleType === 'CTO') {
        updateData.approvalCTO = true;
        updateData.approvalCTOBy = userName;
        updateData.approvalCTODate = dateNow;
      } else {
        updateData.approvalCEO = true;
        updateData.approvalCEOBy = userName;
        updateData.approvalCEODate = dateNow;
      }
      
      await updateDoc(reportRef, updateData);
      toast.success(`Signed off successfully as ${roleType}! Boardroom status updated.`);
      
      // Log boardroom activity
      logActivity(
        'boardroom_signoff',
        `approved and signed off Executive Audit Report as ${roleType}`,
        selectedReportId,
        'Executive Report',
        { name: profile.name, role: profile.role, uid: profile.uid }
      ).catch(err => console.error(err));
      
    } catch (error) {
      console.error('Error signing off:', error);
      toast.error('Failed to register sign-off in Firestore.');
    }
  };

  const handleToggleActionItem = async (reportId: string, actionItemId: string, currentChecked: boolean) => {
    try {
      const report = savedReports.find(r => r.id === reportId);
      if (!report) return;
      
      const updatedActionItems = report.actionItems.map((item: any) => {
        if (item.id === actionItemId) {
          return { ...item, checked: !currentChecked };
        }
        return item;
      });
      
      await updateDoc(doc(db, 'savedExecutiveReports', reportId), {
        actionItems: updatedActionItems
      });
      
      toast.success(currentChecked ? "Marked recommendation as pending" : "Marked recommendation as completed!");
    } catch (error) {
      console.error('Error toggling action item:', error);
      toast.error('Failed to update recommendation status.');
    }
  };

  const handleConvertToActionTask = async (actionItemId: string, actionItemText: string) => {
    if (!selectedReportId || !profile) {
      toast.error('Unauthorized or no report selected.');
      return;
    }
    
    try {
      const report = savedReports.find(r => r.id === selectedReportId);
      if (!report) return;
      
      const taskData = {
        title: actionItemText,
        productId: taskCreationData.productId || (products[0]?.id || ''),
        phaseId: taskCreationData.phaseId || (phases[0]?.id || ''),
        assignedTo: taskCreationData.assignedTo || profile.uid,
        status: 'Pending',
        priority: taskCreationData.priority || 'Medium',
        expectedOutput: `Resolve recommendation: "${actionItemText}"`,
        estimatedEffort: Number(taskCreationData.estimatedEffort) || 8,
        dueDate: taskCreationData.dueDate || format(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), 'yyyy-MM-dd'),
        createdAt: new Date().toISOString(),
        createdBy: profile.uid
      };
      
      const taskRef = await addDoc(collection(db, 'tasks'), taskData);
      
      // Update the recommendation in the saved executive report to link to this task
      const updatedActionItems = report.actionItems.map((item: any) => {
        if (item.id === actionItemId) {
          return { 
            ...item, 
            convertedTaskId: taskRef.id,
            convertedTaskTitle: taskData.title
          };
        }
        return item;
      });
      
      await updateDoc(doc(db, 'savedExecutiveReports', selectedReportId), {
        actionItems: updatedActionItems
      });
      
      toast.success("Successfully converted recommendation to an active system task! 📋");
      setConvertingActionId(null);
      
      // Log activity
      logActivity(
        'task_created',
        `created system task from boardroom recommendation: "${taskData.title}"`,
        taskRef.id,
        taskData.title,
        { name: profile.name, role: profile.role, uid: profile.uid }
      ).catch(err => console.error(err));
      
    } catch (error) {
      console.error('Error creating task from action item:', error);
      toast.error('Failed to create system task.');
    }
  };

  const handleEvaluateEmployee = async () => {
    if (!selectedEmployee) {
      toast.error('Please select an employee before running the evaluation.');
      return;
    }
    setEvaluating(true);
    setAiEvaluationResult(null);
    try {
      const employee = allReportEmployees.find(u => u.uid === selectedEmployee || u.id === selectedEmployee);
      const employeeName = employee ? (employee.name || employee.email || 'Former Employee') : getUserName(selectedEmployee);
      const employeeEmail = employee ? (employee.email || '') : '';
      
      const employeeTasks = tasks.filter(t => t.assignedTo === selectedEmployee);
      
      const cutoffDate = new Date();
      if (evaluationPeriod === '7days') {
        cutoffDate.setDate(cutoffDate.getDate() - 7);
      } else if (evaluationPeriod === '30days') {
        cutoffDate.setDate(cutoffDate.getDate() - 30);
      }
      
      const employeeReports = reports.filter(r => {
        if (r.uid !== selectedEmployee) return false;
        if (evaluationPeriod !== 'all') {
          const reportDate = new Date(r.date);
          return reportDate >= cutoffDate;
        }
        return true;
      });

      const metrics = {
        name: employeeName,
        email: employeeEmail,
        period: evaluationPeriod,
        totalTasksAssigned: employeeTasks.length,
        completedTasks: employeeTasks.filter(t => t.status === 'Completed').length,
        inProgressTasks: employeeTasks.filter(t => t.status === 'In Progress').length,
        pendingTasks: employeeTasks.filter(t => t.status === 'Pending').length,
        totalHoursWorked: employeeReports.reduce((sum, r) => sum + (r.hoursWorked || 0), 0),
        averageConfidenceScore: employeeReports.length 
          ? (employeeReports.reduce((sum, r) => sum + (r.confidenceScore || 0), 0) / employeeReports.length).toFixed(1)
          : 'N/A',
        managerPerformanceScores: employeeReports.map(r => r.managerScore).filter(Boolean),
        recentAccomplishments: employeeReports.map(r => r.accomplishments).slice(0, 8),
        recentBlockers: employeeReports.map(r => r.blockers).filter(b => b && b.toLowerCase() !== 'none').slice(0, 8),
        tomorrowGoals: employeeReports.map(r => r.tomorrowGoals).filter(Boolean).slice(0, 8)
      };

      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are an ultra-intelligent Senior Performance Evaluation & Human Resources Consultant specializing in technology engineering firms and integrated hardware/software solution providers.
Produce a highly professional, comprehensive, and intelligent Performance Evaluation and Matching Report, formatted elegantly in high-impact English, for the following employee based on their metrics, accomplishments, blockers, and goals:

${JSON.stringify(metrics, null, 2)}

Please structure and format the report beautifully using Markdown syntax so it is completely ready for discussion and presentation. Emphasize constructive growth opportunities, future milestones, and alignment with technical priorities. Address the following key areas:

1. 🏢 **Official Performance Certification Title**:
   - Document Name: "Certified Professional Performance Evaluation & Intelligent Matching Report"
   - Document Classification: "Confidential - Professional Development & Talents Audit"
   - Affected employee, target evaluation period, and overall performance rating.

2. 📋 **Executive Performance Summary & Engagement Scale**:
   - Write a polished, positive, and constructive analysis detailing the employee's focus, daily reporting consistency, and adequacy of hours spent versus actual deliverables.
   - Assign an overall tier rating: ⭐ Excellent / ⭐ Very Good / ⭐ Satisfactory / ⭐ Needs Development & Guidance.

3. 📊 **Accredited Key Performance Indicators (KPIs Table)**:
   - Construct a neat Markdown table outlining:
     * Total logged work hours
     * Deliverable status metrics (Completed / WIP / Pending)
     * Average confidence rating and performance scores

4. 🎯 **Strategic Priorities for Technical Growth & Self-Development**:
   - Identify 3 to 5 vital structural improvements the employee should immediately focus on.
   - Provide concrete instructions to advance technical skillsets and optimize roadmap planning.

5. ⚠️ **Structural Gaps, Obstacles, and Proactive AI Remedies (Blockers & AI Mitigation Solutions)**:
   - Provide a realistic review of any recurring blockers discussed in their logs.
   - Offer smart, architectural solutions to mitigate these bottlenecks directly.

6. 💪 **Core Strengths & Discovered Pivot Skills**:
   - Highlight achievements, high-performing logs, and technical proficiency that emerged during this period.

7. ✍️ **Official Administrative Sign-off validation protocol**:
   - "This performance record has been analyzed, checked, and digitally approved by the automated AI Talent Management Engine and Professional Standards Board."
   - Manager signature: ___________________________
   - HR Representative signature: ___________________________
   - Approval/Signing Date: ___________________________`,
      });

      setAiEvaluationResult(response.text || 'The AI engine was unable to process the data successfully.');
      toast.success('AI Performance Evaluation generated successfully!');
    } catch (error) {
      console.error('AI Evaluation Error:', error);
      toast.error(`Failed to generate AI Evaluation: ${error instanceof Error ? error.message : 'General Error'}`);
    } finally {
      setEvaluating(false);
    }
  };

  const handleExportEmployeeReportPDF = () => {
    const user = users.find(u => u.uid === selectedEmployee || u.id === selectedEmployee);
    const employeeName = user ? (user.name || user.email) : 'Unknown Employee';
    const contentEl = document.getElementById('ai-employee-report-content');
    if (!contentEl) {
      toast.error('Report content not found for export/printing.');
      return;
    }

    const reportHtml = contentEl.innerHTML;
    const todayDate = format(new Date(), 'yyyy-MM-dd');

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const docInstance = iframe.contentWindow || iframe.contentDocument;
    if (!docInstance) {
      toast.error('Could not initialize export printer.');
      return;
    }

    const iframeDoc = (docInstance as Window).document || (docInstance as Document);
    
    const isArabic = /[\u0600-\u06FF]/.test(aiEvaluationResult || '');
    const dir = isArabic ? 'rtl' : 'ltr';
    const alignment = isArabic ? 'right' : 'left';

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="${isArabic ? 'ar' : 'en'}" dir="${dir}">
      <head>
        <meta charset="utf-8">
        <title>AI Report - ${employeeName}</title>
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;850&family=Inter:wght@400;500;600;700&display=swap');
          
          body {
            font-family: 'Cairo', 'Inter', system-ui, -apple-system, sans-serif;
            color: #1e293b;
            margin: 0;
            padding: 40px;
            line-height: 1.6;
            background-color: #ffffff;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }

          .header-container {
            border-bottom: 3px solid #f59e0b;
            padding-bottom: 20px;
            margin-bottom: 30px;
            display: flex;
            justify-content: space-between;
            align-items: center;
          }

          .header-title-box h1 {
            margin: 0;
            font-size: 24px;
            color: #0f172a;
            font-weight: 850;
          }

          .header-title-box p {
            margin: 6px 0 0 0;
            font-size: 13px;
            color: #4b5563;
          }

          .badge-ai {
            font-weight: 800;
            color: #ffffff;
            background-color: #d97706;
            font-size: 13px;
            padding: 6px 14px;
            border-radius: 8px;
            letter-spacing: 1px;
            box-shadow: 0 2px 4px rgba(217, 119, 6, 0.2);
          }

          .meta-grid {
            background-color: #fcfbf7;
            border: 1px solid #fcd34d;
            border-radius: 12px;
            padding: 20px;
            margin-bottom: 30px;
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 16px;
            font-size: 14px;
          }

          .meta-item {
            display: flex;
            flex-direction: column;
          }

          .meta-label {
            font-weight: 700;
            color: #78350f;
            font-size: 11px;
            text-transform: uppercase;
            margin-bottom: 4px;
          }

          .meta-value {
            font-weight: 600;
            color: #1e293b;
          }

          .report-body {
            font-size: 14.5px;
            color: #334155;
          }

          .report-body h1, .report-body h2, .report-body h3, .report-body h4 {
            color: #0f172a;
            margin-top: 28px;
            margin-bottom: 14px;
            font-weight: 700;
          }

          .report-body h1 {
            font-size: 19px;
            border-bottom: 2px solid #e2e8f0;
            padding-bottom: 8px;
            margin-top: 32px;
          }

          .report-body h2 {
            font-size: 17px;
            color: #b45309;
            border-right: 4px solid #f59e0b;
            padding-right: 8px;
          }

          .report-body h3 {
            font-size: 15px;
            color: #4b5563;
          }

          .report-body p {
            margin-top: 0;
            margin-bottom: 16px;
            text-align: justify;
          }

          .report-body ul, .report-body ol {
            margin-top: 0;
            margin-bottom: 18px;
            padding-inline-start: 24px;
          }

          .report-body li {
            margin-bottom: 8px;
          }

          .report-body table {
            width: 100%;
            border-collapse: collapse;
            margin: 24px 0;
            font-size: 13.5px;
          }

          .report-body th, .report-body td {
            border: 1px solid #cbd5e1;
            padding: 10px 12px;
            text-align: ${alignment};
          }

          .report-body th {
            background-color: #f8fafc;
            font-weight: 700;
            color: #0f172a;
          }

          .report-body tr:nth-child(even) {
            background-color: #fdfdfd;
          }

          .report-body blockquote {
            margin: 16px 0;
            padding: 12px 20px;
            border-${alignment === 'right' ? 'right' : 'left'}: 5px solid #f59e0b;
            background-color: #fffbeb;
            color: #78350f;
            font-style: italic;
            border-radius: 4px;
          }

          .report-body code {
            font-family: monospace;
            background-color: #f1f5f9;
            padding: 3px 6px;
            border-radius: 4px;
            font-size: 12.5px;
          }

          .footer {
            margin-top: 60px;
            padding-top: 20px;
            border-top: 2px dashed #e2e8f0;
            text-align: center;
            font-size: 11px;
            color: #94a3b8;
          }

          @media print {
            @page {
              size: A4;
              margin: 20mm;
            }
            body {
               padding: 0;
            }
          }
        </style>
      </head>
      <body>
        <div class="header-container">
          <div class="header-title-box">
            <h1>Accredited AI Performance Evaluation Report</h1>
            <p>Intelligent Talent Management & Technical Auditing Infrastructure</p>
          </div>
          <div class="badge-ai">
            AI CERTIFIED
          </div>
        </div>

        <div class="meta-grid">
          <div class="meta-item">
            <span class="meta-label">Employee Name</span>
            <span class="meta-value">${employeeName}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Issue Date</span>
            <span class="meta-value">${todayDate}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Evaluation Standard</span>
            <span class="meta-value">Assigned Deliverables vs Daily Output Compliance</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Monitored Period</span>
            <span class="meta-value" style="color: #b45309; font-weight: 700;">
              ${evaluationPeriod === '7days' ? 'Last 7 Days' : 
                evaluationPeriod === '30days' ? 'Last 30 Days' : 
                'All historic data'}
            </span>
          </div>
        </div>

        <div class="report-body">
          ${reportHtml}
        </div>

        <div class="footer">
          This is an official performance analysis document systematically processed via secure analytical models to enhance workforce development.
        </div>

        <script>
          window.onload = function() {
            setTimeout(function() {
              window.print();
            }, 300);
          };
        </script>
      </body>
      </html>
    `;

    const docElement = (docInstance as Window).window || docInstance;
    iframeDoc.open();
    iframeDoc.write(htmlContent);
    iframeDoc.close();

    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 5000);
  };

  const handleExportCSV = () => {
    if (filteredReports.length === 0) return;

    const headers = ['Date', 'User', 'Status', 'Score', 'Hours Worked', 'Accomplishments', 'Blockers'];
    const rows = filteredReports.map(report => [
      report.date || '',
      getUserName(report.uid),
      report.reviewStatus || 'Pending',
      report.managerScore || 0,
      report.hoursWorked ?? '',
      report.accomplishments || '',
      report.blockers || '',
    ]);

    downloadCSVFile(`reports_export_${format(new Date(), 'yyyy-MM-dd')}.csv`, headers, rows);
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="space-y-8"
    >
      {/* Premium Executive Header */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-6 border-b border-slate-100 pb-6">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 font-display flex items-center gap-3">
            <span className="p-2.5 bg-primary text-white rounded-2xl shadow-lg shadow-primary/10">
              <FileText className="w-7 h-7" />
            </span>
            <span>Reports Hub</span>
          </h1>
          <p className="text-slate-500 text-sm mt-2 max-w-xl font-medium">
            Monitor and submit daily engineering logs, configure attachments, and generate accredited AI executive matching audits.
          </p>
        </div>
        
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4 w-full xl:w-auto">
          {/* Custom Navigation Pills */}
          <div role="tablist" aria-label="Reports sections" className="flex flex-wrap sm:flex-nowrap p-1.5 bg-slate-100/80 rounded-2xl w-full sm:w-auto border border-slate-200/50 gap-1 overflow-x-auto">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'daily'}
              onClick={() => handleSwitchTab('daily')}
              className={`flex-1 sm:flex-none px-4 py-2.5 text-xs sm:text-sm font-bold rounded-xl whitespace-nowrap transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer ${
                activeTab === 'daily' 
                  ? 'bg-white text-primary shadow-md shadow-slate-200/50' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>Daily Logs</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'deliverables'}
              onClick={() => handleSwitchTab('deliverables')}
              className={`flex-1 sm:flex-none px-4 py-2.5 text-xs sm:text-sm font-bold rounded-xl whitespace-nowrap transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer ${
                activeTab === 'deliverables' 
                  ? 'bg-white text-primary shadow-md shadow-slate-200/50' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <CheckSquare className="w-4 h-4 text-emerald-500" />
              <span>Deliverables & Task Matrix</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'weekly'}
              onClick={() => handleSwitchTab('weekly')}
              className={`flex-1 sm:flex-none px-4 py-2.5 text-xs sm:text-sm font-bold rounded-xl whitespace-nowrap transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer ${
                activeTab === 'weekly' 
                  ? 'bg-white text-primary shadow-md shadow-slate-200/50' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Calendar className="w-4 h-4 text-indigo-500" />
              <span>Weekly Progress</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'system'}
              onClick={() => handleSwitchTab('system')}
              className={`flex-1 sm:flex-none px-4 py-2.5 text-xs sm:text-sm font-bold rounded-xl whitespace-nowrap transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer ${
                activeTab === 'system' 
                  ? 'bg-white text-primary shadow-md shadow-slate-200/50' 
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <BarChart2 className="w-4 h-4" />
              <span>Analytics & AI</span>
            </button>
          </div>
          
          <div className="flex items-center gap-3">
            {isCentralized && (
              <div className="inline-flex items-center px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60 shadow-sm whitespace-nowrap">
                <Cloud className="w-3.5 h-3.5 mr-1.5 text-emerald-500" />
                <span>Centralized Drive Integration</span>
              </div>
            )}
            <button
              onClick={() => setIsSummarizerModalOpen(true)}
              className="inline-flex items-center justify-center px-4 py-2.5 border border-indigo-200/80 shadow-sm text-sm font-bold rounded-xl text-indigo-700 bg-indigo-50 hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 transition-all cursor-pointer gap-2 whitespace-nowrap"
              title="Request AI summary of past reports or specific engineers with audio readout"
            >
              <Sparkles className="w-4 h-4 text-indigo-600" />
              <span>AI Report Summarizer</span>
            </button>
            {isAdmin && activeTab === 'daily' && (
              <button
                onClick={handleExportCSV}
                disabled={filteredReports.length === 0}
                className="inline-flex items-center justify-center px-4 py-2.5 border-2 border-slate-200 shadow-sm text-sm font-bold rounded-xl text-slate-700 bg-white hover:bg-slate-50 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 disabled:cursor-not-allowed transition-all whitespace-nowrap"
              >
                <Download className="w-4 h-4 mr-2" />
                Export CSV
              </button>
            )}
          </div>
        </div>
      </div>

      {/* NLP Operational Summary Panel (Bottlenecks, Overdue Tasks, Pending Deliverables) */}
      {activeTab !== 'weekly' && (
        <ReportNlpSummaryPanel
          reports={reports}
          tasks={tasks}
          users={users}
          isAdmin={isAdmin}
          canViewAllReports={canViewAllReports}
          currentUserId={profile?.uid}
          onSelectEngineer={(uid) => {
            if (canViewAllReports) {
              setScopeFilter('all');
              setSelectedEmployee(uid);
            }
          }}
          onSelectTask={(_taskId) => {
            handleSwitchTab('deliverables');
          }}
          onSwitchTab={(tab) => {
            handleSwitchTab(tab);
          }}
        />
      )}

      {activeTab === 'daily' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Submit Report Form */}
        <motion.div 
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.4, delay: 0.1 }}
          className="lg:col-span-1"
        >
          {/* Mobile Collapsible Header Button */}
          <div className="lg:hidden mb-3">
            <button
              type="button"
              onClick={() => setIsMobileFormExpanded(!isMobileFormExpanded)}
              className="w-full flex items-center justify-between p-3.5 bg-slate-900 text-white rounded-2xl shadow-sm text-xs font-bold transition-all min-h-[48px] active:scale-[0.99]"
            >
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4.5 h-4.5 text-blue-400" />
                <span>{editingReportId ? 'Editing Daily Report Log' : 'Create Daily Report Log'}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-200 text-[10px] font-extrabold">
                  {reportQualityScore}% Quality
                </span>
                {isMobileFormExpanded || editingReportId ? <ChevronUp className="w-4 h-4 text-slate-300" /> : <ChevronDown className="w-4 h-4 text-slate-300" />}
              </div>
            </button>
          </div>

          <div className={cn("panel-card sticky top-8 space-y-6 transition-all", !isMobileFormExpanded && !editingReportId && "hidden lg:block")}>
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-slate-900 font-display flex items-center">
                <ClipboardCheck className="w-5.5 h-5.5 mr-2 text-accent" />
                <span>{editingReportId ? 'Edit Daily Log' : 'Create Daily Log'}</span>
              </h2>
              
              {/* Report Quality Meter */}
              <div className="text-right">
                <div className="text-[10px] uppercase font-extrabold tracking-wider text-slate-400">Quality Index</div>
                <div className={`text-base font-bold transition-colors ${
                  reportQualityScore >= 80 ? 'text-emerald-600' :
                  reportQualityScore >= 50 ? 'text-amber-500' : 'text-rose-500'
                }`}>
                  {reportQualityScore}%
                </div>
              </div>
            </div>

            {/* Quality Score Visual Progress Bar */}
            <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
              <div 
                className={`h-full rounded-full transition-all duration-500 ${
                  reportQualityScore >= 80 ? 'bg-emerald-500' :
                  reportQualityScore >= 50 ? 'bg-amber-400' : 'bg-rose-500'
                }`}
                style={{ width: `${reportQualityScore}%` }}
              />
            </div>

            {/* Structured TIP Accordion/Banner */}
            <div className="bg-amber-50/60 border border-amber-200/50 rounded-2xl p-4">
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-5 h-5 text-amber-500 mt-0.5 flex-shrink-0 animate-pulse" />
                <div className="space-y-1">
                  <h4 className="text-xs font-bold text-amber-800 uppercase tracking-wider">💡 Tips for an Approved Score</h4>
                  <p className="text-[11px] leading-relaxed text-amber-700 font-medium">
                    Link completed target tasks, list structured forward-looking goals for tomorrow, and keep technical blockers transparent to guarantee high-scoring evaluations.
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleSubmitReport} className="space-y-5">
              {/* Date Input */}
              <div className="space-y-1.5">
                <label className="block text-sm font-bold text-slate-700 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-slate-400" />
                  <span>Log Date</span>
                </label>
                <input
                  type="date"
                  required
                  className="block w-full text-slate-800 text-sm font-medium border border-slate-250 rounded-xl p-3 bg-white focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all"
                  value={newReport.date}
                  onChange={(e) => setNewReport({ ...newReport, date: e.target.value })}
                />
              </div>

              {/* Product Track & Git/PCB Revision */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Product / Track
                  </label>
                  <select
                    className="block w-full text-slate-800 text-xs font-semibold border border-slate-250 rounded-xl p-2.5 bg-white focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all"
                    value={newReport.productTag}
                    onChange={(e) => setNewReport({ ...newReport, productTag: e.target.value })}
                  >
                    <option value="">Select Product / Track</option>
                    {PRODUCT_TRACK_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Git Commit / PCB Rev
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. a03a3dc or PCB v2.1"
                    className="block w-full text-slate-800 text-xs font-mono border border-slate-250 rounded-xl p-2.5 bg-white focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all"
                    value={newReport.revisionRef}
                    onChange={(e) => setNewReport({ ...newReport, revisionRef: e.target.value })}
                  />
                </div>
              </div>

              {/* Check-In & Check-Out Inputs */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-sm font-bold text-slate-700 flex items-center gap-1.5">
                    <LogIn className="w-4 h-4 text-emerald-500" />
                    <span>Check-In Time</span>
                  </label>
                  <input
                    type="time"
                    required
                    className="block w-full text-sm font-medium border border-slate-250 rounded-xl p-3 bg-white focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all animate-fade-in"
                    value={newReport.checkIn || '09:00'}
                    onChange={(e) => {
                      const newIn = e.target.value;
                      const calculated = calculateDuration(newIn, newReport.checkOut || '17:00');
                      setNewReport({ 
                        ...newReport, 
                        checkIn: newIn,
                        hoursWorked: calculated
                      });
                    }}
                  />
                </div>
                
                <div className="space-y-1.5">
                  <label className="block text-sm font-bold text-slate-700 flex items-center gap-1.5">
                    <LogOut className="w-4 h-4 text-rose-500" />
                    <span>Check-Out Time</span>
                  </label>
                  <input
                    type="time"
                    required
                    className="block w-full text-sm font-medium border border-slate-250 rounded-xl p-3 bg-white focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all animate-fade-in"
                    value={newReport.checkOut || '17:00'}
                    onChange={(e) => {
                      const newOut = e.target.value;
                      const calculated = calculateDuration(newReport.checkIn || '09:00', newOut);
                      setNewReport({ 
                        ...newReport, 
                        checkOut: newOut,
                        hoursWorked: calculated
                      });
                    }}
                  />
                </div>
              </div>

              {/* Calculated Hours worked with presets */}
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="block text-sm font-bold text-slate-700 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-slate-400" />
                    <span>Calculated Duration Worked</span>
                  </label>
                  <span className="text-xs font-bold text-indigo-600 px-2 py-0.5 bg-indigo-50 rounded-full border border-indigo-100 animate-pulse">
                    {newReport.hoursWorked} hrs
                  </span>
                </div>
                
                {/* Numeric Input - Calculated and readOnly for safety, driven by checkIn/checkOut */}
                <input
                  type="number"
                  required
                  min="0"
                  max="24"
                  step="0.1"
                  className="block w-full text-sm font-semibold border border-slate-200 rounded-xl p-3 bg-slate-50 text-slate-650 focus:outline-none cursor-not-allowed"
                  value={newReport.hoursWorked}
                  readOnly
                  title="This value is automatically calculated from Check-In and Check-Out times."
                />
                
                {/* Quick Shift Presets */}
                <span className="text-[10px] font-bold text-slate-400 block pb-1">Swift Shifts Presets:</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Standard (9am-5pm)', in: '09:00', out: '17:00' },
                    { label: 'Early (8am-4pm)', in: '08:00', out: '16:00' },
                    { label: 'Late Shift (10am-6pm)', in: '10:00', out: '18:00' },
                    { label: 'Extended (9am-6pm)', in: '09:00', out: '18:00' }
                  ].map((preset, idx) => {
                    const presetDuration = calculateDuration(preset.in, preset.out);
                    const isActive = newReport.checkIn === preset.in && newReport.checkOut === preset.out;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setNewReport({
                          ...newReport,
                          checkIn: preset.in,
                          checkOut: preset.out,
                          hoursWorked: presetDuration
                        })}
                        className={`py-1.5 px-3 text-[11px] font-bold rounded-lg border transition-all ${
                          isActive
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200 shadow-sm'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label} • {presetDuration}h
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Accomplishments */}
              <div className="space-y-1.5">
                <label className="block text-sm font-bold text-slate-700">Detailed Accomplishments</label>
                <textarea
                  required
                  rows={4}
                  placeholder="What tasks, milestones, or technical systems did you complete or validate today?"
                  className="block w-full text-sm font-medium border border-slate-250 rounded-xl p-3.5 bg-white focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all leading-relaxed placeholder:text-slate-400"
                  value={newReport.accomplishments}
                  onChange={(e) => setNewReport({ ...newReport, accomplishments: e.target.value })}
                />
              </div>

              {/* Technical Task Checker badges */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-sm font-bold text-slate-700">Link Tasks & Deliverables</label>
                  <button
                    type="button"
                    onClick={() => {
                      if (!newReport.accomplishments.trim()) {
                        toast('Enter your accomplishments first to enable smart suggestions', { icon: 'ℹ️' });
                        return;
                      }
                      const suggestions = suggestTasksForReport(
                        { accomplishments: newReport.accomplishments, uid: profile?.uid },
                        tasks,
                        users
                      );
                      const matchedIds = suggestions.filter(s => s.confidence >= 35).map(s => s.task.id);
                      if (matchedIds.length > 0) {
                        const merged = Array.from(new Set([...newReport.selectedTasks, ...matchedIds]));
                        setNewReport(prev => ({ ...prev, selectedTasks: merged }));
                        toast.success(`Discovered and suggested ${matchedIds.length} matching tasks for your accomplishments!`);
                      } else {
                        toast('No direct task matches found for written accomplishments', { icon: '🔍' });
                      }
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:text-primary-dark bg-primary/10 hover:bg-primary/15 px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                    title="Analyze accomplishments text to suggest matching tasks automatically"
                  >
                    <Sparkles className="w-3 h-3 text-primary" />
                    <span>Smart Suggest</span>
                  </button>
                </div>

                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-xl p-3 bg-slate-50/50 space-y-1.5 no-scrollbar">
                  {tasks.filter(t => t.assignedTo === profile?.uid || isAdmin).length > 0 ? (
                    tasks.filter(t => t.assignedTo === profile?.uid || isAdmin).map(task => {
                      const isChecked = newReport.selectedTasks.includes(task.id);
                      return (
                        <label 
                          key={task.id} 
                          className={`flex flex-col space-y-1 p-2.5 rounded-xl border text-xs font-semibold cursor-pointer transition-all ${
                            isChecked 
                              ? 'bg-white border-accent text-slate-900 shadow-sm' 
                              : 'bg-white/60 border-slate-100 text-slate-500 hover:border-slate-200 hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center space-x-2.5">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                const val = e.target.checked;
                                setNewReport(prev => ({
                                  ...prev,
                                  selectedTasks: val ? [...prev.selectedTasks, task.id] : prev.selectedTasks.filter(id => id !== task.id)
                                }));
                              }}
                              className="rounded border-slate-300 text-accent focus:ring-accent w-4 h-4 ml-1.5"
                            />
                            <span className="truncate flex-1 font-bold text-slate-800">{task.title}</span>
                            <StatusBadge status={task.status} className="text-[9px] uppercase flex-shrink-0" />
                          </div>

                          {task.expectedOutput && (
                            <div className="pr-6 text-[11px] text-slate-400 font-normal truncate">
                              Output: {task.expectedOutput}
                            </div>
                          )}
                        </label>
                      );
                    })
                  ) : (
                    <div className="text-center py-4">
                      <p className="text-slate-400 text-xs">No active tasks currently assigned to you.</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Confidence Score slider */}
              <div className="space-y-1.5 bg-slate-50/60 border border-slate-200/40 p-4 rounded-2xl">
                <div className="flex justify-between items-center text-sm font-bold text-slate-700">
                  <span>Confidence Level Today</span>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold text-white ${
                    newReport.confidenceScore >= 4 ? 'bg-emerald-500' :
                    newReport.confidenceScore >= 3 ? 'bg-amber-500' : 'bg-rose-500'
                  }`}>
                    {newReport.confidenceScore}/5
                  </span>
                </div>
                
                <input 
                  type="range" 
                  min="1" 
                  max="5" 
                  step="1" 
                  value={newReport.confidenceScore} 
                  onChange={(e) => setNewReport({...newReport, confidenceScore: parseInt(e.target.value)})} 
                  className="w-full h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer mt-2.5 accent-accent" 
                />
                
                <div className="text-[10px] text-slate-400 flex justify-between font-bold mt-1 px-0.5">
                  <span>Blocked</span>
                  <span>Steady</span>
                  <span>Unstoppable</span>
                </div>
              </div>

              {/* Smart Blockers Toggle Layout */}
              <div className="space-y-2">
                <label className="block text-sm font-bold text-slate-700">Impediments & Technical Blockers</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setNewReport(prev => ({ ...prev, blockers: 'None' }))}
                    className={`p-2.5 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all ${
                      newReport.blockers === 'None'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300 shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Smile className="w-4 h-4 text-emerald-500" />
                    <span>No Blockers</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (newReport.blockers === 'None') {
                        setNewReport(prev => ({ ...prev, blockers: '' }));
                      }
                    }}
                    className={`p-2.5 text-xs font-bold rounded-xl border flex items-center justify-center gap-1.5 transition-all ${
                      newReport.blockers !== 'None'
                        ? 'bg-rose-50 text-rose-800 border-rose-300 shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 text-rose-500" />
                    <span>Has Blockers</span>
                  </button>
                </div>
                {newReport.blockers !== 'None' && (
                  <textarea
                    required
                    rows={2}
                    placeholder="Describe technical blockers, delayed roadmap dependencies, or hardware resource shortages in detail..."
                    className="block w-full text-sm font-medium border border-slate-250 rounded-xl p-3 bg-white focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all placeholder:text-slate-400"
                    value={newReport.blockers}
                    onChange={(e) => setNewReport({ ...newReport, blockers: e.target.value })}
                  />
                )}
              </div>

              {/* Tomorrow's Goals Checklist Builder */}
              <div className="space-y-1.5">
                <label className="block text-sm font-bold text-slate-700 flex items-center justify-between">
                  <span>Tomorrow's Action Plan</span>
                  <span className="text-[10px] text-slate-400 font-bold uppercase">Milestones Builder</span>
                </label>
                
                {goalsList.length > 0 ? (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1 no-scrollbar mb-2">
                    {goalsList.map((goal, index) => (
                      <motion.div 
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        key={index} 
                        className="flex items-center justify-between bg-white border border-slate-150 rounded-xl px-3 py-2 text-xs text-slate-700 shadow-sm group hover:border-slate-300 transition-all"
                      >
                        <div className="flex items-center space-x-2 truncate">
                          <CheckCircle2 className="w-3.5 h-3.5 text-accent flex-shrink-0" />
                          <span className="truncate font-semibold text-slate-700">{goal}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveGoal(index)}
                          className="p-1 text-slate-400 hover:text-rose-500 rounded-full hover:bg-rose-50 transition-colors"
                          title="Remove Bullet"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </motion.div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-5 bg-slate-50 border-2 border-dashed border-slate-200 rounded-xl mb-2">
                    <p className="text-[11px] text-slate-400 font-medium">No tomorrow's milestones added yet. Add a target action item below.</p>
                  </div>
                )}
                
                {/* Input with (+) Action Button */}
                <div className="flex gap-2">
                  <input
                    type="text"
                    id="new-goal-input"
                    placeholder="e.g., Fabricate CAD prototypes; complete RF match analysis..."
                    className="flex-1 rounded-xl border border-slate-250 shadow-xs focus:border-accent focus:ring-1 focus:ring-accent text-xs p-3 font-medium bg-white"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const val = e.currentTarget.value.trim();
                        if (val) {
                           handleAddGoal(val);
                           e.currentTarget.value = '';
                        }
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const input = document.getElementById('new-goal-input') as HTMLInputElement;
                      if (input && input.value.trim()) {
                        handleAddGoal(input.value.trim());
                        input.value = '';
                      }
                    }}
                    className="p-3 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-xl transition-all border border-slate-200/50"
                  >
                    <Plus className="w-4.5 h-4.5 text-slate-600" />
                  </button>
                </div>
              </div>

              {/* Attachments Upload */}
              <div className="space-y-1.5">
                <label className="block text-sm font-bold text-slate-700">Attachments & Hardware Schematics</label>
                <div className="flex items-center justify-center w-full">
                  <label className="flex flex-col items-center justify-center w-full h-28 border-2 border-slate-250 border-dashed rounded-xl cursor-pointer bg-white/60 hover:bg-slate-50 transition-colors">
                    <div className="flex flex-col items-center justify-center pt-3 pb-3">
                      <Upload className="w-6 h-6 mb-1 text-slate-400 animate-bounce" />
                      <p className="text-[11px] text-slate-500 font-semibold">Drag schematics or click to upload</p>
                    </div>
                    <input type="file" className="hidden" onChange={handleFileUpload} multiple />
                  </label>
                </div>

                {uploadProgress !== null && (
                  <div className="mt-2 text-center space-y-1">
                    <div className="bg-slate-200 rounded-full h-1.5 overflow-hidden">
                      <div 
                        className="bg-accent h-1.5 rounded-full transition-all duration-300" 
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-400 font-extrabold uppercase">Uploading... {Math.round(uploadProgress)}%</p>
                  </div>
                )}

                {uploadError && (
                  <div className="mt-2 p-2.5 bg-rose-50 border border-rose-200/50 rounded-xl text-center">
                    <p className="text-xs text-rose-600 font-semibold">{uploadError}</p>
                  </div>
                )}
                
                {newReport.attachments.length > 0 && (
                  <ul className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                    {newReport.attachments.map((att, index) => (
                      <li key={index} className="p-3 bg-white flex items-center justify-between hover:bg-slate-50">
                        <div className="flex items-center space-x-2.5 overflow-hidden">
                          <div className="flex-shrink-0 p-2 bg-accent/10 rounded-lg">
                            <FileText className="w-4 h-4 text-accent" />
                          </div>
                          <div className="truncate text-left">
                            <p className="text-xs font-bold text-slate-800 truncate">{att.name}</p>
                            <p className="text-[10px] text-slate-400 font-medium">
                              {att.size ? `${(att.size / 1024 / 1024).toFixed(2)} MB` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center space-x-1 flex-shrink-0 ml-3">
                          <a 
                            href={att.url} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="p-1 text-slate-400 hover:text-accent hover:bg-accent/5 rounded-md transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => handleRemoveNewAttachment(index)}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Submission Action buttons */}
              <div className="flex gap-3 pt-3 border-t border-slate-100">
                {editingReportId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingReportId(null);
                      setNewReport({
                        date: format(new Date(), 'yyyy-MM-dd'),
                        productTag: '',
                        revisionRef: '',
                        hoursWorked: 8,
                        checkIn: '09:00',
                        checkOut: '17:00',
                        accomplishments: '',
                        blockers: 'None',
                        selectedTasks: [],
                        attachments: [],
                        confidenceScore: 3,
                        tomorrowGoals: ''
                      });
                    }}
                    disabled={isSubmitting}
                    className="flex-1 py-3 px-4 border-2 border-slate-200 rounded-xl text-xs font-bold text-slate-600 bg-white hover:bg-slate-50 transition-colors"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isSubmitting || uploadProgress !== null}
                  className="flex-2 flex justify-center items-center py-3 px-4 border border-transparent rounded-xl text-xs font-bold text-white bg-primary hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary disabled:opacity-50 transition-all shadow-sm"
                >
                  <Send className="w-4 h-4 mr-1.5" /> 
                  <span>{isSubmitting ? 'Logging...' : uploadProgress !== null ? 'Uploading...' : editingReportId ? 'Save Changes' : 'Publish Report'}</span>
                </button>
              </div>
            </form>
          </div>
        </motion.div>

        {/* Reports Feed */}
        <div className="lg:col-span-2 space-y-6">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900 font-display flex items-center gap-2">
                <FileText className="w-5.5 h-5.5 text-primary" />
                <span>Team Engineering Log Stream</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isReportManager
                  ? 'Review and audit technical updates across the engineering team.'
                  : 'View daily technical updates from all colleagues or filter by team member.'}
              </p>
            </div>
            
            <div className="flex items-center gap-3 w-full sm:w-auto">
              {isAdmin && (
                <>
                  <button 
                    onClick={handleSendLateReminders}
                    disabled={isSubmitting}
                    className="bg-rose-50 hover:bg-rose-100 text-rose-700 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center transition-all border border-rose-100 disabled:opacity-50"
                    title="Send reminder emails to team members who haven't reported today."
                  >
                    <AlertCircle className="w-4 h-4 mr-1.5 text-rose-500" />
                    Send Reminders
                  </button>
                  <button 
                    onClick={handleSendDailyDigest}
                    disabled={isSubmittingDigest}
                    className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center transition-all border border-indigo-100 disabled:opacity-50"
                    title="Send a Daily Digest of deadlines and activities to managers."
                  >
                    <Mail className="w-4 h-4 mr-1.5 text-indigo-500" />
                    Send Daily Digest
                  </button>
                </>
              )}
              <button 
                onClick={() => window.location.reload()}
                className="text-xs text-slate-700 font-semibold hover:bg-slate-150 flex items-center bg-slate-100 border border-slate-200/50 px-3.5 py-2.5 rounded-xl transition-all"
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5 text-slate-500" /> 
                <span>Refresh Stream</span>
              </button>
            </div>
          </div>

          {/* Access & Scope Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-linear-to-r from-indigo-50/90 via-purple-50/70 to-white border border-indigo-150 rounded-2xl shadow-2xs">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center text-xs shadow-xs shrink-0">
                <Shield className="w-4.5 h-4.5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900">All-Team Reports Access</span>
                  <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                    Active ✓
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isReportManager
                    ? 'You have permission to review all engineering reports, generate AI summaries, listen to audio readouts, provide official feedback, and update statuses.'
                    : 'All team members can view colleagues\' reports, generate AI summaries, listen to audio readouts, and add peer comments.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-indigo-100 shadow-2xs self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setScopeFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  scopeFilter === 'all'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                👥 All Team Reports ({reports.length})
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter('mine')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  scopeFilter === 'mine'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                👤 My Reports ({reports.filter(r => r.uid === profile?.uid).length})
              </button>
            </div>
          </div>

          {/* Clean Unified Filters Panel (Available to all team members) */}
          {(
            <div className="panel-card border border-slate-200/60 shadow-sm p-4 sm:p-5 space-y-3 sm:space-y-4">
              <button
                type="button"
                onClick={() => setIsMobileFilterExpanded(!isMobileFilterExpanded)}
                className="w-full flex items-center justify-between text-slate-800 font-bold text-sm sm:border-b sm:border-slate-50 sm:pb-3 min-h-[40px] cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <Filter className="w-4.5 h-4.5 text-accent" />
                  <span>Filter Submissions</span>
                  {(filterUser || filterStatus || filterStartDate || filterEndDate || filterBlockersOnly) && (
                    <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-extrabold">
                      Filtered
                    </span>
                  )}
                </div>
                <div className="md:hidden flex items-center gap-1 text-xs text-slate-500">
                  <span>{isMobileFilterExpanded ? 'Hide' : 'Show Filters'}</span>
                  {isMobileFilterExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </div>
              </button>

              {/* 1-Click Quick Filter Bar */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => updateFilters({ startDate: todayKey, endDate: todayKey })}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer',
                    filterStartDate === todayKey && filterEndDate === todayKey
                      ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  )}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => updateFilters({ startDate: sevenDaysAgoKey, endDate: '' })}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer',
                    filterStartDate === sevenDaysAgoKey && !filterEndDate
                      ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  )}
                >
                  Last 7 Days
                </button>
                <button
                  type="button"
                  onClick={() => updateFilter('blockers', filterBlockersOnly ? '' : '1')}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer',
                    filterBlockersOnly
                      ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                      : 'bg-rose-50/70 text-rose-700 border-rose-200 hover:bg-rose-100/80'
                  )}
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Blockers Only ({blockersCount})</span>
                </button>
                {(filterUser || filterStatus || filterStartDate || filterEndDate || filterBlockersOnly) && (
                  <button
                    type="button"
                    onClick={() => updateFilters({ user: '', status: '', startDate: '', endDate: '', blockers: '' })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Clear Filters</span>
                  </button>
                )}
              </div>

              <div className={cn("grid grid-cols-1 md:grid-cols-4 gap-3 sm:gap-4 transition-all", !isMobileFilterExpanded && "hidden md:grid")}>
                <div className="space-y-1">
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider">Assigned Engineer</label>
                  <select
                    className="block w-full rounded-xl border border-slate-250 shadow-xs focus:ring-1 focus:ring-accent focus:border-accent text-xs p-3 font-semibold bg-white min-h-[44px]"
                    value={filterUser}
                    onChange={(e) => updateFilter('user', e.target.value)}
                  >
                    <option value="">All Team Members ({allReportEmployees.length})</option>
                    {allReportEmployees.map(u => (
                      <option key={u.uid} value={u.uid}>
                        {u.name || u.email}{u.isDeleted ? ' (Former Member)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                
                <div className="space-y-1">
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider">Review Status</label>
                  <select
                    className="block w-full rounded-xl border border-slate-250 shadow-xs focus:ring-1 focus:ring-accent focus:border-accent text-xs p-3 font-semibold bg-white min-h-[44px]"
                    value={filterStatus}
                    onChange={(e) => updateFilter('status', e.target.value)}
                  >
                    <option value="">All Review Levels</option>
                    <option value="Pending">🕒 Pending Review</option>
                    <option value="Approved">✅ Approved</option>
                    <option value="Needs Revision">🔄 Needs Revision</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider">Start Date</label>
                  <input
                    type="date"
                    className="block w-full rounded-xl border border-slate-250 shadow-xs focus:ring-1 focus:ring-accent focus:border-accent text-xs p-2.5 font-semibold bg-white min-h-[44px]"
                    value={filterStartDate}
                    onChange={(e) => updateFilter('startDate', e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider">End Date</label>
                  <input
                    type="date"
                    className="block w-full rounded-xl border border-slate-250 shadow-xs focus:ring-1 focus:ring-accent focus:border-accent text-xs p-2.5 font-semibold bg-white min-h-[44px]"
                    value={filterEndDate}
                    onChange={(e) => updateFilter('endDate', e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}
          
          {/* Missing Reports Today Strip */}
          {scopeFilter === 'all' && missingTodayUsers.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 bg-amber-50/80 border border-amber-200/80 rounded-2xl">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-900 mr-1 shrink-0">
                <Clock className="w-3.5 h-3.5 text-amber-600" />
                <span>Pending Today ({missingTodayUsers.length}):</span>
              </div>
              {missingTodayUsers.slice(0, 8).map((u: any) => (
                <span
                  key={u.id || u.uid}
                  className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white text-amber-900 border border-amber-200/90 shadow-2xs"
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

          {filteredReports.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-2xl border-2 border-dashed border-slate-200">
              <FileText className="w-10 h-10 text-slate-350 mx-auto mb-3" />
              <p className="text-slate-500 font-semibold text-sm">No engineering reports match current parameters.</p>
              <p className="text-xs text-slate-400 mt-1">Try broadening your search date limits or choosing a different team filter.</p>
            </div>
          ) : (
            <div className="space-y-5">
              <AnimatePresence>
              {filteredReports.slice(0, visibleReportCount).map((report, index) => {
                const status = report.reviewStatus || 'Pending';
                
                // Set color indicators on custom side borders
                const borderAccent = 
                  status === 'Approved' ? 'border-l-[6px] border-l-emerald-500' :
                  status === 'Needs Revision' ? 'border-l-[6px] border-l-rose-500' :
                  'border-l-[6px] border-l-amber-500';

                return (
                  <motion.div 
                    key={report.id} 
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ duration: 0.3, delay: Math.min(index * 0.04, 0.4) }}
                    className={`panel-card bg-white p-5 sm:p-6 shadow-sm border border-slate-150 rounded-2xl relative overflow-hidden transition-all hover:shadow-md ${borderAccent}`}
                  >
                    <div className="flex flex-col sm:flex-row justify-between items-start gap-4 mb-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-slate-100 flex-shrink-0 flex items-center justify-center font-bold text-slate-600 border border-slate-200 uppercase text-xs">
                          {getUserName(report).substring(0, 2)}
                        </div>
                        <div className="text-left">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-bold text-slate-900 leading-snug">{getUserName(report)}</p>
                            {isDeletedEmployee(users, report.uid) && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                                Former Member
                              </span>
                            )}
                            {report.productTag && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200">
                                {report.productTag}
                              </span>
                            )}
                            {report.revisionRef && (
                              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                                rev: {report.revisionRef}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-slate-500">
                            <span className="font-semibold">{report.date}</span>
                            <span>•</span>
                            <span className="font-semibold text-slate-700">{report.hoursWorked} hours logged</span>
                            <span>•</span>
                            
                            {/* Confidence indicators */}
                            <div className="flex items-center gap-0.5" title="Confidence Level Indicator">
                              {[1, 2, 3, 4, 5].map((score) => (
                                <div 
                                  key={score} 
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    report.confidenceScore >= score 
                                      ? (report.confidenceScore >= 4 ? 'bg-emerald-500' : report.confidenceScore >= 3 ? 'bg-amber-400' : 'bg-rose-500') 
                                      : 'bg-slate-205'
                                  }`} 
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                      
                      {/* Evaluation Control bar */}
                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                        
                        {/* Audio Read-Aloud Button */}
                        <button
                          type="button"
                          onClick={() => handleReadSingleReport(report)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                            readingReportId === report.id
                              ? 'bg-rose-500 text-white border-rose-600 animate-pulse shadow-xs'
                              : 'bg-white text-slate-700 hover:text-indigo-600 hover:bg-indigo-50/50 border-slate-200 shadow-2xs'
                          }`}
                          title={readingReportId === report.id ? 'Stop voice readout' : 'Listen to report details via audio readout'}
                        >
                          {readingReportId === report.id ? (
                            <>
                              <Square className="w-3.5 h-3.5 fill-current" />
                              <span>Stop Audio</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
                              <span>Read Aloud</span>
                            </>
                          )}
                        </button>

                        {/* Quick AI Summarize */}
                        <button
                          type="button"
                          onClick={() => {
                            setSummarizerPreselect({ date: report.date, userId: report.uid });
                            setIsSummarizerModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 transition-all cursor-pointer shadow-2xs"
                          title="Generate AI summary for this engineer and date"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                          <span>AI Summary</span>
                        </button>

                        {/* Link Task to Report (Fuzzy Matcher) */}
                        {(isReportManager || report.uid === profile?.uid) && (
                          <button
                            type="button"
                            onClick={() => {
                              setLinkingTaskReport(report);
                              setIsLinkTaskModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 transition-all cursor-pointer shadow-2xs"
                            title="Suggest and link relevant open tasks for this engineer using fuzzy matching"
                          >
                            <Link2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Link Task to Report</span>
                          </button>
                        )}

                        {/* Status Modifier */}
                        {isReportManager ? (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={status}
                              onChange={(e) => handleUpdateReportStatus(report.id, e.target.value)}
                              className={`text-[11px] font-extrabold uppercase rounded-xl px-3 py-1.5 outline-none border-0 ring-1 ring-inset cursor-pointer bg-white transition-all shadow-2xs ${
                                status === 'Pending' ? 'text-amber-700 ring-amber-300 bg-amber-50/40' :
                                status === 'Approved' ? 'text-emerald-700 ring-emerald-300 bg-emerald-50/40' :
                                status === 'Reviewed' ? 'text-blue-700 ring-blue-300 bg-blue-50/40' :
                                'text-rose-700 ring-rose-300 bg-rose-50/40'
                              }`}
                              title="Update report review status"
                            >
                              <option value="Pending">🕒 Pending Review</option>
                              <option value="Approved">✅ Approved</option>
                              <option value="Needs Revision">🔄 Revision Req</option>
                              <option value="Reviewed">🔍 Reviewed</option>
                            </select>
                          </div>
                        ) : (
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                            status === 'Pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                            status === 'Approved' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                            status === 'Reviewed' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                            'bg-rose-50 text-rose-700 border-rose-200'
                          }`}>
                            {status === 'Pending' ? '🕒 Pending Review' :
                             status === 'Approved' ? '✅ Approved' : 
                             status === 'Reviewed' ? '🔍 Reviewed' : '🔄 Revision Required'}
                          </span>
                        )}

                        {report.reviewedBy && (
                          <span className="hidden xl:inline text-[10px] text-slate-400 font-semibold" title={`Approved by ${report.reviewedBy}`}>
                            ✓ {report.reviewedBy}
                          </span>
                        )}

                        {report.uid === profile?.uid && (
                          <button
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
                                selectedTasks: report.selectedTasks || [],
                                attachments: report.attachments || [],
                                confidenceScore: report.confidenceScore || 3,
                                tomorrowGoals: report.tomorrowGoals || ''
                              });
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className="p-1 px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-primary/10 hover:text-primary transition-all text-xs font-bold text-slate-700"
                          >
                            Edit
                          </button>
                        )}
                        
                        {/* Interactive Manager Assessments */}
                        {isAdmin ? (
                          <div className="flex items-center bg-slate-50 px-2 py-1.5 rounded-xl border border-slate-150" title="Assess Quality">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                onClick={async () => {
                                  try {
                                    await updateDoc(doc(db, 'dailyReports', report.id), { managerScore: star });
                                    toast.success('Quality rating updated');
                                  } catch(err) {
                                    toast.error('Error saving rating');
                                  }
                                }}
                                className={`p-0.5 transition-colors ${(report.managerScore || 0) >= star ? 'text-amber-400' : 'text-slate-200 hover:text-amber-200'}`}
                              >
                                <Star className="w-4 h-4 fill-current" />
                              </button>
                            ))}
                          </div>
                        ) : report.managerScore > 0 ? (
                          <div className="flex items-center bg-amber-50/50 px-2.5 py-1 rounded-xl border border-amber-100" title="Confidence Score Verified">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <Star key={star} className={`w-3 h-3 ${(report.managerScore || 0) >= star ? 'text-amber-400 fill-current' : 'text-slate-200 fill-current'}`} />
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    
                     <div className="space-y-4 text-left">
                      {/* Check-ins Info banner */}
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-semibold text-slate-500 bg-slate-50 border border-slate-100/80 px-4 py-3 rounded-xl">
                        <div className="flex items-center gap-1.5">
                          <LogIn className="w-3.5 h-3.5 text-emerald-500" />
                          <span>Check-In: <span className="font-bold text-slate-800">{report.checkIn || '09:00'}</span></span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <LogOut className="w-3.5 h-3.5 text-rose-500" />
                          <span>Check-Out: <span className="font-bold text-slate-800">{report.checkOut || '17:00'}</span></span>
                        </div>
                        <div className="flex items-center gap-1.5 sm:border-l sm:border-slate-200 sm:pl-4">
                          <Clock className="w-3.5 h-3.5 text-indigo-500" />
                          <span>Duration Worked: <span className="font-bold text-indigo-600">{report.hoursWorked || 8} hrs</span></span>
                        </div>
                      </div>

                      {/* Accomplishments View wrapper */}
                      <div>
                        <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Accomplishments & Completed Work</h4>
                        <div className="bg-slate-50/60 rounded-xl p-3.5 border border-slate-100/80">
                          <p className="text-sm font-medium text-slate-800 whitespace-pre-wrap leading-relaxed">{report.accomplishments}</p>
                        </div>
                        
                        {/* Linked Deliverable checklist capsules & Fuzzy Link Action */}
                        <div className="mt-2.5">
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="text-[11px] font-bold text-slate-400">Assumed Deliverables Completed:</span>
                            {(isReportManager || report.uid === profile?.uid) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setLinkingTaskReport(report);
                                  setIsLinkTaskModalOpen(true);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 transition-colors cursor-pointer"
                              >
                                <Sparkles className="w-3 h-3 text-indigo-500" />
                                <span>Link Task to Report</span>
                              </button>
                            )}
                          </div>
                          {report.selectedTasks && report.selectedTasks.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5 items-center">
                              {report.selectedTasks.map((tid: string) => {
                                 const task = tasks.find(t => t.id === tid);
                                 return task ? (
                                   <span key={tid} className="inline-flex items-center text-[10px] font-bold bg-white border border-slate-200 text-slate-700 rounded-lg px-2 py-1 shadow-xs">
                                     <CheckCircle2 className="w-3 h-3 text-emerald-500 mr-1" />
                                     <span>{task.title}</span>
                                   </span>
                                 ) : null;
                              })}
                              {(isReportManager || report.uid === profile?.uid) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLinkingTaskReport(report);
                                    setIsLinkTaskModalOpen(true);
                                  }}
                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-50/80 hover:bg-indigo-100 border border-indigo-200/60 rounded-lg px-2 py-1 transition-all cursor-pointer"
                                  title="Manage linked tasks"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Manage Links</span>
                                </button>
                              )}
                            </div>
                          ) : (isReportManager || report.uid === profile?.uid) ? (
                            <button
                              type="button"
                              onClick={() => {
                                setLinkingTaskReport(report);
                                setIsLinkTaskModalOpen(true);
                              }}
                              className="w-full p-2.5 bg-slate-50/70 hover:bg-indigo-50/50 rounded-xl border border-dashed border-slate-200 hover:border-indigo-300 flex items-center justify-between cursor-pointer transition-all text-xs group"
                            >
                              <span className="text-slate-500 text-[11px] font-medium">No tasks linked yet. Click to suggest relevant open tasks using fuzzy matching.</span>
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 group-hover:text-indigo-700">
                                <Link2 className="w-3 h-3" />
                                Link Task to Report
                              </span>
                            </button>
                          ) : (
                            <p className="text-[11px] text-slate-400 italic">No linked deliverables logged for this report.</p>
                          )}
                        </div>
                      </div>
                      
                      {/* Tomorrow's Goals & Schedule list representation */}
                      {report.tomorrowGoals && (
                        <div>
                          <h4 className="text-[10px] font-bold text-accent uppercase tracking-wider mb-1.5">Tomorrow's Planned Milestones</h4>
                          <div className="bg-accent/5 rounded-xl p-3.5 border border-accent/10">
                            <ul className="space-y-1.5 list-none">
                              {report.tomorrowGoals.split('\n').filter(Boolean).map((goal: string, idx: number) => (
                                <li key={idx} className="text-xs font-semibold text-accent flex items-center gap-1.5">
                                  <ArrowRight className="w-3.5 h-3.5 text-accent flex-shrink-0" />
                                  <span>{goal}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      )}

                      {/* Blockers & Impediments */}
                      {report.blockers && report.blockers.toLowerCase() !== 'none' && (
                        <div>
                          <h4 className="text-[10px] font-bold text-rose-500 uppercase tracking-wider mb-1.5">Blocked Roadmap Dependencies</h4>
                          <div className="bg-rose-50/40 rounded-xl p-3.5 border border-rose-100">
                            <p className="text-xs font-bold text-rose-800 whitespace-pre-wrap flex items-start gap-1.5">
                              <AlertTriangle className="w-4 h-4 text-rose-500 flex-shrink-0 mt-0.5" />
                              <span>{report.blockers}</span>
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Attachments Micro-cards layout */}
                      {report.attachments && report.attachments.length > 0 && (
                        <div>
                          <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Technical Schematics & Artifacts</h4>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {report.attachments.map((att: any, index: number) => (
                              <div key={index} className="p-3 bg-white border border-slate-200 hover:border-slate-300 rounded-xl flex items-center justify-between shadow-xs transition-colors">
                                <div className="flex items-center space-x-2 w-[80%] overflow-hidden">
                                  <div className="p-2 bg-gradient-to-tr from-accent to-accent/5 rounded-lg flex-shrink-0">
                                    <FileText className="w-4 h-4 text-slate-800" />
                                  </div>
                                  <div className="truncate text-left">
                                    <p className="text-xs font-bold text-slate-800 truncate">{att.name}</p>
                                    <p className="text-[10px] text-slate-400 font-medium">
                                      {att.size ? `${(att.size / 1024 / 1024).toFixed(2)} MB` : ''} • {format(new Date(att.uploadedAt || Date.now()), 'MMM d')}
                                    </p>
                                  </div>
                                </div>
                                <a 
                                  href={att.url} 
                                  target="_blank" 
                                  rel="noopener noreferrer"
                                  className="p-1.5 text-slate-450 hover:text-accent hover:bg-slate-55 rounded-lg transition-all"
                                  title="Expand Schematic"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 text-slate-650" />
                                </a>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Official Replies & Management Feedback */}
                      <div className="pt-4 border-t border-slate-150">
                        <div className="flex items-center justify-between mb-3">
                          <h4 className="text-[11px] font-extrabold text-indigo-700 uppercase tracking-wider flex items-center gap-1.5">
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Official Review & Management Feedback</span>
                          </h4>
                          {report.replies && report.replies.length > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-700">
                              {report.replies.length} replies
                            </span>
                          )}
                        </div>

                        {report.replies && report.replies.length > 0 ? (
                          <div className="space-y-2.5 mb-3">
                            {report.replies.map((reply: any, rIdx: number) => (
                              <div key={reply.id || rIdx} className="bg-indigo-50/50 rounded-xl p-3 border border-indigo-100/80 text-xs">
                                <div className="flex items-center justify-between mb-1.5">
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-indigo-950">{reply.authorName || 'Leadership'}</span>
                                    <span className="px-2 py-0.2 rounded-md text-[9px] font-bold bg-white text-indigo-600 border border-indigo-200 uppercase">
                                      {reply.authorRole || 'Lead'}
                                    </span>
                                  </div>
                                  <span className="text-[10px] text-slate-400">
                                    {reply.createdAt ? format(new Date(reply.createdAt), 'MMM d, h:mm a') : ''}
                                  </span>
                                </div>
                                <p className="text-slate-800 leading-relaxed font-medium whitespace-pre-wrap">{reply.text}</p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-400 italic mb-2.5">No official review feedback logged on this report yet.</p>
                        )}

                        {/* Fast Response Presets & Official Reply Input (Managers/Admins) */}
                        {isReportManager && (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2.5">
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setReplyInputText(prev => ({ ...prev, [report.id]: '✅ Verified and approved. Milestones match sprint targets.' }))}
                                  className="px-2 py-0.5 text-[10px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors cursor-pointer"
                                >
                                  + Approved & Verified
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReplyInputText(prev => ({ ...prev, [report.id]: '🔄 Please provide more technical details on the blocker and update tomorrow.' }))}
                                  className="px-2 py-0.5 text-[10px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer"
                                >
                                  + Needs Clarification
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReplyInputText(prev => ({ ...prev, [report.id]: '⚡ Please sync with the hardware team to finalize lab bench measurements.' }))}
                                  className="px-2 py-0.5 text-[10px] font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors cursor-pointer"
                                >
                                  + Hardware Sync Req
                                </button>
                              </div>

                              {/* Smart Draft AI Button in Presets Bar */}
                              <AiReviewDraftButton
                                variant="reply"
                                currentInputText={replyInputText[report.id] || ''}
                                reportContext={{
                                  type: 'reply',
                                  reportId: report.id,
                                  reportAuthorName: getUserName(report.uid),
                                  reportAuthorRole: report.userRole || report.role || 'Hardware/IoT Engineer',
                                  reportDate: report.date,
                                  hoursWorked: report.hoursWorked,
                                  accomplishments: report.accomplishments,
                                  blockers: report.blockers,
                                  tomorrowGoals: report.tomorrowGoals,
                                  reviewStatus: status,
                                  currentCommentsCount: (report.comments || []).length
                                }}
                                onApplyDraft={(draftText) => {
                                  setReplyInputText(prev => ({ ...prev, [report.id]: draftText }));
                                }}
                              />
                            </div>

                            {/* Add Official Reply Input */}
                            <div className="flex items-center bg-white border border-indigo-200 rounded-xl overflow-hidden shadow-2xs focus-within:ring-2 focus-within:ring-indigo-500/20 focus-within:border-indigo-500 mb-4 p-0.5">
                              <input 
                                type="text" 
                                placeholder="Add official review feedback or management instruction..."
                                className="flex-1 px-3.5 py-2 text-xs font-medium outline-none text-slate-800"
                                value={replyInputText[report.id] || ''}
                                onChange={(e) => setReplyInputText(prev => ({ ...prev, [report.id]: e.target.value }))}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    handleAddReplyToReport(report.id);
                                  }
                                }}
                              />
                              
                              {/* Inline AI draft trigger right inside input control */}
                              <div className="px-1">
                                <AiReviewDraftButton
                                  variant="reply"
                                  currentInputText={replyInputText[report.id] || ''}
                                  reportContext={{
                                    type: 'reply',
                                    reportId: report.id,
                                    reportAuthorName: getUserName(report.uid),
                                    reportAuthorRole: report.userRole || report.role || 'Hardware/IoT Engineer',
                                    reportDate: report.date,
                                    hoursWorked: report.hoursWorked,
                                    accomplishments: report.accomplishments,
                                    blockers: report.blockers,
                                    tomorrowGoals: report.tomorrowGoals,
                                    reviewStatus: status,
                                    currentCommentsCount: (report.comments || []).length
                                  }}
                                  onApplyDraft={(draftText) => {
                                    setReplyInputText(prev => ({ ...prev, [report.id]: draftText }));
                                  }}
                                />
                              </div>

                              <button 
                                type="button"
                                onClick={() => handleAddReplyToReport(report.id)}
                                disabled={submittingReply === report.id || !replyInputText[report.id]?.trim()}
                                className="px-4 py-2 bg-indigo-600 text-white font-bold text-xs hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center gap-1.5 rounded-lg"
                              >
                                {submittingReply === report.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Send className="w-3.5 h-3.5 -rotate-45" />
                                )}
                                <span>Send Reply</span>
                              </button>
                            </div>
                          </>
                        )}
                      </div>

                      {/* Professional Slack-style Comments section */}
                      <div className="pt-4 border-t border-slate-100">
                        <div className="flex items-center justify-between mb-3">
                          <h4 className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider">Logs Commentary & Check-ins</h4>
                          <span className="text-[10px] text-slate-400 font-semibold">
                            {(report.comments || []).length} comment{report.comments?.length === 1 ? '' : 's'}
                          </span>
                        </div>
                        
                        {report.comments && report.comments.length > 0 && (
                          <div className="space-y-3 mb-3 max-h-60 overflow-y-auto border border-slate-100 p-3 rounded-2xl bg-slate-50/50 no-scrollbar">
                            {report.comments.map((comment: any) => (
                              <div key={comment.id} className="bg-white rounded-xl p-3 text-xs flex gap-3 shadow-xs border border-slate-100">
                                <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex-shrink-0 flex items-center justify-center font-bold text-slate-550 uppercase">
                                  {(comment.name || '?').substring(0, 2)}
                                </div>
                                <div className="flex-1 text-left">
                                  <div className="flex justify-between items-baseline mb-1">
                                    <span className="font-bold text-slate-850">{comment.name}</span>
                                    <span className="text-[9px] text-slate-400 font-semibold">{format(new Date(comment.createdAt), 'MMM d, h:mm a')}</span>
                                  </div>
                                  <p className="text-slate-650 leading-relaxed font-medium whitespace-pre-wrap">{comment.text}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        
                        {/* Custom Submit Comment field with Smart Draft AI */}
                        <div className="flex items-center bg-white border border-slate-250 rounded-xl overflow-hidden shadow-xs focus-within:border-accent focus-within:ring-1 focus-within:ring-accent p-0.5">
                          <input 
                            type="text" 
                            placeholder="Add clarifying comment, question, or peer note..."
                            className="flex-1 px-3.5 py-2 text-xs font-medium outline-none text-slate-800"
                            value={commentInputs[report.id] || ''}
                            onChange={(e) => setCommentInputs(prev => ({ ...prev, [report.id]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                handleAddComment(report.id, report.comments);
                              }
                            }}
                          />

                          {/* Smart Draft AI button next to comment input */}
                          <div className="px-1">
                            <AiReviewDraftButton
                              variant="comment"
                              currentInputText={commentInputs[report.id] || ''}
                              reportContext={{
                                type: 'comment',
                                reportId: report.id,
                                reportAuthorName: getUserName(report.uid),
                                reportAuthorRole: report.userRole || report.role || 'Hardware/IoT Engineer',
                                reportDate: report.date,
                                hoursWorked: report.hoursWorked,
                                accomplishments: report.accomplishments,
                                blockers: report.blockers,
                                tomorrowGoals: report.tomorrowGoals,
                                reviewStatus: status,
                                currentCommentsCount: (report.comments || []).length
                              }}
                              onApplyDraft={(draftText) => {
                                setCommentInputs(prev => ({ ...prev, [report.id]: draftText }));
                              }}
                            />
                          </div>

                          <button 
                            onClick={() => handleAddComment(report.id, report.comments)}
                            disabled={!commentInputs[report.id]?.trim()}
                            className="px-4 py-2 text-accent font-extrabold text-xs hover:bg-accent/5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors border-l border-slate-100 rounded-lg"
                          >
                            Add Comment
                          </button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
              </AnimatePresence>
              {filteredReports.length > visibleReportCount && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() => setVisibleReportCount((prev) => prev + 25)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 shadow-xs transition-all cursor-pointer"
                  >
                    <span>Load More Reports ({filteredReports.length - visibleReportCount} remaining)</span>
                    <ChevronDown className="w-4 h-4 text-slate-500" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      )}

      {activeTab === 'deliverables' && (
        <motion.div 
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="space-y-6"
        >
          <Suspense fallback={<div className="py-8 text-center text-xs font-semibold text-slate-400">Loading module...</div>}>
            <TaskDeliverablesHub 
              tasks={tasks}
              reports={reports}
              users={users}
              phases={phases}
              products={products}
            />
          </Suspense>
        </motion.div>
      )}

      {activeTab === 'weekly' && (
        <motion.div 
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          <Suspense fallback={
            <div className="flex flex-col items-center justify-center py-20 gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
              <span className="text-xs font-semibold text-slate-400">Loading weekly progress...</span>
            </div>
          }>
            <WeeklyProgress embedded />
          </Suspense>
        </motion.div>
      )}

      {activeTab === 'system' && (
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-8"
        >
          {/* Main Grid: Historical Reports Sidebar + Active Report Detail Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 text-left">
            
            {/* Left Column: Boardroom Report Archive (3 Cols) */}
            <div className="lg:col-span-4 space-y-6">
              <div className="panel-card bg-slate-900 border-slate-800 text-white relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-primary/10 rounded-full blur-2xl pointer-events-none" />
                <div className="relative z-10 flex flex-col justify-between h-full">
                  <div>
                    <div className="flex items-center gap-2 text-primary font-bold text-xs uppercase tracking-wider mb-2">
                      <Sparkles className="w-3.5 h-3.5" /> Corporate Systems Intelligence
                    </div>
                    <h3 className="text-xl font-bold text-white tracking-tight">Boardroom Hub</h3>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                      Secure registry of multi-division systems audits, strategic task backlogs, and real-time leadership approvals.
                    </p>
                  </div>
                  
                  <div className="mt-5 pt-4 border-t border-slate-800/80 flex justify-between items-center">
                    <div className="text-xs text-slate-400">
                      Total Audits: <span className="text-white font-bold">{savedReports.length}</span>
                    </div>
                    {isAdmin && (
                      <button
                        onClick={handleGenerateAIReport}
                        disabled={generatingReport || tasks.length === 0}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-900 bg-primary hover:bg-slate-200 rounded-lg transition-all shadow-sm cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        title={tasks.length === 0 ? "No data to analyze" : "Execute AI Systems Audit"}
                      >
                        {generatingReport ? (
                          <RefreshCw className="w-3 h-3 animate-spin" />
                        ) : (
                          <Plus className="w-3 h-3" />
                        )}
                        <span>{generatingReport ? 'Analyzing...' : 'New Audit'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Historical Archive List */}
              <div className="panel-card p-5 space-y-4">
                <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Boardroom Archives</h4>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 font-bold text-slate-600">Permanent</span>
                </div>

                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {savedReports.length === 0 ? (
                    <div className="text-center py-8 text-slate-400">
                      <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2 opacity-60" />
                      <p className="text-xs">No saved reports archived.</p>
                      <p className="text-[10px] mt-1 text-slate-400">Click "New Audit" above to run systems analysis.</p>
                    </div>
                  ) : (
                    savedReports.map((report) => {
                      const isSelected = selectedReportId === report.id;
                      const hasSignatures = report.approvalCTO && report.approvalCEO;
                      const partialSignatures = report.approvalCTO || report.approvalCEO;
                      
                      return (
                        <div
                          key={report.id}
                          className={`group relative p-3 rounded-xl border text-left transition-all duration-200 cursor-pointer ${
                            isSelected
                              ? 'bg-slate-50 border-primary shadow-sm'
                              : 'border-slate-150 hover:bg-slate-50/50 hover:border-slate-300'
                          }`}
                          onClick={() => handleSelectReport(report.id)}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-1">
                              <h5 className={`text-xs font-bold leading-snug line-clamp-2 ${isSelected ? 'text-primary' : 'text-slate-800'}`}>
                                {report.title || 'Executive Systems Audit'}
                              </h5>
                              <p className="text-[10px] text-slate-400 font-medium">
                                By {report.createdBy || 'AI Engine'} • {format(new Date(report.createdAt || Date.now()), 'MMM d, yyyy')}
                              </p>
                            </div>
                          </div>

                          {/* Approval Indicator Badges */}
                          <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold">
                              Confidence {report.statsSummary?.averageConfidence || '3.5'}/5
                            </span>
                            {hasSignatures ? (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold border border-emerald-150 flex items-center gap-0.5">
                                <CheckCircle2 className="w-2.5 h-2.5" /> Board Signoff
                              </span>
                            ) : partialSignatures ? (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 font-semibold border border-amber-100 flex items-center gap-0.5">
                                <Clock className="w-2.5 h-2.5 animate-pulse" /> Pending CEO
                              </span>
                            ) : (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-50 text-slate-400 font-medium border border-slate-100">
                                Unsigned
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Active Document Workspace (8 Cols) */}
            <div className="lg:col-span-8 space-y-6">
              
              {selectedReportId ? (
                (() => {
                  const activeReport = savedReports.find(r => r.id === selectedReportId);
                  if (!activeReport) return null;
                  
                  return (
                    <div className="panel-card p-6 space-y-6 relative overflow-hidden">
                      {/* Document Workspace Title Header */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                        <div>
                          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold uppercase tracking-wider">
                            <FileText className="w-4 h-4 text-primary" /> Active Boardroom Audit Workspace
                          </div>
                          <h4 className="text-lg font-bold text-slate-900 mt-1 tracking-tight">
                            {activeReport.title}
                          </h4>
                        </div>
                        
                        {/* Tab Selector inside report panel */}
                        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl self-start sm:self-center">
                          <button
                            onClick={() => setExecutiveTab('kpi')}
                            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                              executiveTab === 'kpi'
                                ? 'bg-white text-slate-900 shadow-sm'
                                : 'text-slate-500 hover:text-slate-900'
                            }`}
                          >
                            KPI Overview
                          </button>
                          <button
                            onClick={() => setExecutiveTab('report')}
                            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                              executiveTab === 'report'
                                ? 'bg-white text-slate-900 shadow-sm'
                                : 'text-slate-500 hover:text-slate-900'
                            }`}
                          >
                            Narrative
                          </button>
                          <button
                            onClick={() => setExecutiveTab('actions')}
                            className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                              executiveTab === 'actions'
                                ? 'bg-white text-slate-900 shadow-sm'
                                : 'text-slate-500 hover:text-slate-900'
                            }`}
                          >
                            Recommendations
                            {activeReport.actionItems?.filter((i: any) => !i.checked).length > 0 && (
                              <span className="ml-1 px-1.5 py-0.5 text-[9px] bg-amber-500 text-white rounded-full font-black">
                                {activeReport.actionItems.filter((i: any) => !i.checked).length}
                              </span>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* SUB-TAB VIEW 1: KPI OVERVIEW */}
                      {executiveTab === 'kpi' && (
                        <div className="space-y-6">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                            <div className="bg-slate-50/80 p-4 rounded-xl border border-slate-150 text-left">
                              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Portfolio Scope</div>
                              <div className="text-2xl font-black text-slate-800">{activeReport.statsSummary?.productsCount || products.length}</div>
                              <div className="text-[10px] text-slate-400 mt-1 font-semibold">Active system products</div>
                            </div>
                            <div className="bg-slate-50/80 p-4 rounded-xl border border-slate-150 text-left">
                              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Audited Tasks</div>
                              <div className="text-2xl font-black text-slate-800">{activeReport.statsSummary?.totalTasks || tasks.length}</div>
                              <div className="text-[10px] text-slate-400 mt-1 font-semibold">
                                {activeReport.statsSummary?.completedTasks || tasks.filter(t => t.status === 'Completed').length} resolved
                              </div>
                            </div>
                            <div className="bg-slate-50/80 p-4 rounded-xl border border-slate-150 text-left">
                              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Governance Quality</div>
                              <div className="text-2xl font-black text-indigo-600">
                                {activeReport.statsSummary?.averageConfidence || '3.5'}/5.0
                              </div>
                              <div className="text-[10px] text-indigo-400 mt-1 font-semibold">Leadership index score</div>
                            </div>
                            <div className="bg-slate-50/80 p-4 rounded-xl border border-slate-150 text-left">
                              <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Core Blockers</div>
                              <div className="text-2xl font-black text-rose-500">
                                {activeReport.statsSummary?.activeBlockersCount || 0} Active
                              </div>
                              <div className="text-[10px] text-rose-400 mt-1 font-semibold">Requires escalation</div>
                            </div>
                          </div>

                          <div className="bg-slate-50 p-5 rounded-2xl border border-slate-150 text-left">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">Governance Status Card</h4>
                            <div className="space-y-3">
                              <div className="flex items-center justify-between text-xs py-2 border-b border-slate-100">
                                <span className="font-semibold text-slate-500">Chief Technology Officer (CTO) Review</span>
                                {activeReport.approvalCTO ? (
                                  <div className="flex items-center gap-1.5 text-emerald-600 font-bold text-xs bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                                    <CheckCircle2 className="w-3.5 h-3.5 fill-emerald-100" />
                                    <span>APPROVED BY {activeReport.approvalCTOBy}</span>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-3">
                                    <span className="text-[11px] font-semibold text-slate-400 italic">Signature Pending</span>
                                    {isAdmin && (
                                      <button
                                        onClick={() => handleSignOff('CTO')}
                                        className="px-3 py-1 text-xs font-bold text-white bg-slate-800 hover:bg-slate-900 rounded-lg transition-all shadow-sm cursor-pointer"
                                      >
                                        Authorize Sign-off
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                              
                              <div className="flex items-center justify-between text-xs py-2">
                                <span className="font-semibold text-slate-500">Chief Executive Officer (CEO) Review</span>
                                {activeReport.approvalCEO ? (
                                  <div className="flex items-center gap-1.5 text-emerald-600 font-bold text-xs bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                                    <CheckCircle2 className="w-3.5 h-3.5 fill-emerald-100" />
                                    <span>APPROVED BY {activeReport.approvalCEOBy}</span>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-3">
                                    <span className="text-[11px] font-semibold text-slate-400 italic">Signature Pending</span>
                                    {isAdmin && (
                                      <button
                                        onClick={() => handleSignOff('CEO')}
                                        className="px-3 py-1 text-xs font-bold text-white bg-slate-800 hover:bg-slate-900 rounded-lg transition-all shadow-sm cursor-pointer"
                                      >
                                        Authorize Sign-off
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* SUB-TAB VIEW 2: EXECUTIVE NARRATIVE REPORT */}
                      {executiveTab === 'report' && (
                        <div className="space-y-4">
                          <div className="flex justify-end gap-2 pb-2">
                            <button
                              onClick={handleExportExecutiveReportMD}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 text-slate-500" />
                              <span>Export MD</span>
                            </button>
                            <button
                              onClick={handleExportExecutiveReportPDF}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-all shadow-sm cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5 text-slate-200" />
                              <span>Print Executive PDF</span>
                            </button>
                          </div>
                          
                          <div className="prose prose-sm sm:prose-base prose-slate max-w-none bg-white rounded-xl p-6 border border-slate-200 shadow-sm leading-relaxed max-h-[500px] overflow-y-auto">
                            <div id="ai-executive-report-content" className="text-slate-800 text-left">
                              <Suspense fallback={<div className="py-8 text-center text-xs font-semibold text-slate-400">Loading module...</div>}>
                                <ReportsMarkdownView content={activeReport.content} />
                              </Suspense>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* SUB-TAB VIEW 3: TACTICAL RECOMMENDATIONS CHECKLIST */}
                      {executiveTab === 'actions' && (
                        <div className="space-y-6">
                          <div className="flex justify-between items-center pb-2 border-b border-slate-100">
                            <div>
                              <h4 className="text-sm font-bold text-slate-900">Boardroom Action Directives</h4>
                              <p className="text-[11px] text-slate-400 mt-0.5">Toggle status of executive action items or immediately delegate them to engineering teams.</p>
                            </div>
                            <span className="text-xs px-2.5 py-1 rounded-full bg-slate-100 font-bold text-slate-700">
                              {activeReport.actionItems?.length || 0} Directives
                            </span>
                          </div>

                          <div className="space-y-3">
                            {(!activeReport.actionItems || activeReport.actionItems.length === 0) ? (
                              <div className="text-center py-10 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                                <ClipboardCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                                <p className="text-xs text-slate-400 font-medium">No tactical recommendations available for this report.</p>
                              </div>
                            ) : (
                              activeReport.actionItems.map((item: any) => {
                                const isConverting = convertingActionId === item.id;
                                
                                return (
                                  <div 
                                    key={item.id}
                                    className={`p-4 rounded-xl border transition-all text-left space-y-4 ${
                                      item.checked 
                                        ? 'bg-emerald-50/20 border-emerald-150' 
                                        : 'bg-white border-slate-150 hover:shadow-sm'
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="flex items-start gap-3">
                                        <button
                                          onClick={() => isAdmin && handleToggleActionItem(activeReport.id, item.id, !!item.checked)}
                                          disabled={!isAdmin}
                                          className={`mt-0.5 focus:outline-none transition-transform ${
                                            isAdmin ? 'active:scale-95 cursor-pointer' : 'cursor-default'
                                          } ${
                                            item.checked ? 'text-emerald-500' : 'text-slate-300 hover:text-slate-400'
                                          }`}
                                        >
                                          <CheckSquare className="w-5 h-5" />
                                        </button>
                                        
                                        <div>
                                          <p className={`text-xs font-semibold leading-relaxed ${item.checked ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                                            {item.text}
                                          </p>
                                          <div className="flex items-center gap-2 mt-1.5">
                                            <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                              item.priority === 'High' || item.priority === 'Critical'
                                                ? 'bg-rose-50 text-rose-600'
                                                : 'bg-slate-100 text-slate-600'
                                            }`}>
                                              {item.priority || 'Medium'} Priority
                                            </span>
                                            {item.convertedTaskId && (
                                              <span className="text-[10px] text-emerald-600 bg-emerald-50 border border-emerald-100 px-1.5 py-0.5 rounded font-semibold flex items-center gap-0.5">
                                                <CheckCircle2 className="w-3 h-3" /> Converted to task: "{item.convertedTaskTitle}"
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </div>

                                      {/* Action buttons */}
                                      {isAdmin && !item.convertedTaskId && !isConverting && (
                                        <button
                                          onClick={() => {
                                            setConvertingActionId(item.id);
                                            // Pre-fill task creation data
                                            setTaskCreationData({
                                              productId: products[0]?.id || '',
                                              phaseId: phases[0]?.id || '',
                                              assignedTo: users[0]?.uid || '',
                                              priority: item.priority || 'Medium',
                                              dueDate: format(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), 'yyyy-MM-dd'),
                                              estimatedEffort: '8'
                                            });
                                          }}
                                          className="text-[10px] font-bold px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg transition-all shrink-0 cursor-pointer"
                                        >
                                          Delegate Task
                                        </button>
                                      )}
                                    </div>

                                    {/* Task Conversion Form (Expanded inline) */}
                                    {isConverting && (
                                      <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 mt-2 space-y-3">
                                        <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                                          <span className="text-[11px] font-black uppercase text-indigo-600">Configure Delegated Task</span>
                                          <button 
                                            onClick={() => setConvertingActionId(null)}
                                            className="text-slate-400 hover:text-slate-600"
                                          >
                                            <X className="w-3.5 h-3.5" />
                                          </button>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                                          <div>
                                            <label className="block text-[10px] font-bold text-slate-500 uppercase">Assignee (Developer)</label>
                                            <select
                                              value={taskCreationData.assignedTo}
                                              onChange={(e) => setTaskCreationData(prev => ({ ...prev, assignedTo: e.target.value }))}
                                              className="mt-1 block w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                                            >
                                              <option value="">Select Assignee</option>
                                              {users.map(u => (
                                                <option key={u.uid} value={u.uid}>{u.name || u.email}</option>
                                              ))}
                                            </select>
                                          </div>

                                          <div>
                                            <label className="block text-[10px] font-bold text-slate-500 uppercase">Target System Product</label>
                                            <select
                                              value={taskCreationData.productId}
                                              onChange={(e) => setTaskCreationData(prev => ({ ...prev, productId: e.target.value }))}
                                              className="mt-1 block w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                                            >
                                              <option value="">Select Product</option>
                                              {products.map(p => (
                                                <option key={p.id} value={p.id}>{p.name}</option>
                                              ))}
                                            </select>
                                          </div>

                                          <div>
                                            <label className="block text-[10px] font-bold text-slate-500 uppercase">R&D Lifecycle Phase</label>
                                            <select
                                              value={taskCreationData.phaseId}
                                              onChange={(e) => setTaskCreationData(prev => ({ ...prev, phaseId: e.target.value }))}
                                              className="mt-1 block w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                                            >
                                              <option value="">Select Phase</option>
                                              {phases.map(ph => (
                                                <option key={ph.id} value={ph.id}>{ph.name}</option>
                                              ))}
                                            </select>
                                          </div>

                                          <div className="grid grid-cols-2 gap-2">
                                            <div>
                                              <label className="block text-[10px] font-bold text-slate-500 uppercase">Effort (Hours)</label>
                                              <input
                                                type="number"
                                                value={taskCreationData.estimatedEffort}
                                                onChange={(e) => setTaskCreationData(prev => ({ ...prev, estimatedEffort: e.target.value }))}
                                                className="mt-1 block w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                                                min="1"
                                                max="120"
                                              />
                                            </div>
                                            <div>
                                              <label className="block text-[10px] font-bold text-slate-500 uppercase">Priority</label>
                                              <select
                                                value={taskCreationData.priority}
                                                onChange={(e) => setTaskCreationData(prev => ({ ...prev, priority: e.target.value }))}
                                                className="mt-1 block w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                                              >
                                                <option value="Critical">Critical</option>
                                                <option value="High">High</option>
                                                <option value="Medium">Medium</option>
                                                <option value="Low">Low</option>
                                              </select>
                                            </div>
                                          </div>

                                          <div className="sm:col-span-2">
                                            <label className="block text-[10px] font-bold text-slate-500 uppercase">Completion Due Date</label>
                                            <input
                                              type="date"
                                              value={taskCreationData.dueDate}
                                              onChange={(e) => setTaskCreationData(prev => ({ ...prev, dueDate: e.target.value }))}
                                              className="mt-1 block w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                                            />
                                          </div>
                                        </div>

                                        <div className="flex justify-end gap-2 pt-2">
                                          <button
                                            onClick={() => setConvertingActionId(null)}
                                            className="px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100 rounded-lg transition-all cursor-pointer"
                                          >
                                            Cancel
                                          </button>
                                          <button
                                            onClick={() => handleConvertToActionTask(item.id, item.text)}
                                            className="px-4 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-all shadow-sm cursor-pointer"
                                          >
                                            Confirm & Delegate Task
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()
              ) : (
                <div className="panel-card text-center py-24 border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50/50 flex flex-col items-center justify-center">
                  <div className="p-4 bg-indigo-50 text-indigo-600 rounded-full mb-4 animate-bounce">
                    <FileText className="w-10 h-10" />
                  </div>
                  <h4 className="text-base font-bold text-slate-800">Boardroom Workplace Idle</h4>
                  <p className="text-sm text-slate-400 mt-2 max-w-md mx-auto">
                    Choose a previously generated systems audit from the historical archive or request the operational audit engine to construct an analytical boardroom report.
                  </p>
                  {isAdmin && (
                    <button
                      onClick={handleGenerateAIReport}
                      disabled={generatingReport || tasks.length === 0}
                      className="mt-6 inline-flex items-center px-4 py-2 border border-transparent shadow-sm text-sm font-medium rounded-xl text-white bg-primary hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                    >
                      {generatingReport ? (
                        <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4 mr-2" />
                      )}
                      {generatingReport ? 'Analyzing Enterprise System...' : 'Generate New Audit Report'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* AI Employee Performance Evaluation */}
          <div className="panel-card overflow-hidden relative text-left border-t-4 border-amber-500 shadow-md">
            <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/5 rounded-full blur-[80px] -mr-32 -mt-32 pointer-events-none" />
            
            <div className="relative z-10">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
                <div>
                  <h3 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-amber-500" />
                    <span>📝 Comprehensive AI Employee Performance Analytics & Matching</span>
                  </h3>
                  <p className="text-sm text-slate-500 mt-1">
                    Generate an exceptional performance report matching employees' daily logs and logged hours against assigned deliverables and technical targets.
                  </p>
                </div>
              </div>

              {/* Selector Bar */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200 mb-6">
                <div>
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Select Employee</label>
                  <select
                    className="block w-full rounded-lg border-slate-350 shadow-sm focus:border-amber-500 focus:ring-amber-500 text-sm p-2.5 border bg-white"
                    value={selectedEmployee}
                    onChange={(e) => setSelectedEmployee(e.target.value)}
                  >
                    <option value="">-- Choose employee from list --</option>
                    {allReportEmployees.map(u => (
                      <option key={u.uid} value={u.uid}>
                        {u.name || u.email}{u.isDeleted ? ' (Former Member)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 uppercase tracking-wider mb-2">Evaluation Period</label>
                  <div className="grid grid-cols-3 gap-2 bg-white p-1 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setEvaluationPeriod('7days')}
                      className={`text-xs py-1.5 rounded-md font-medium transition-all ${evaluationPeriod === '7days' ? 'bg-amber-100 text-amber-800 shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}
                    >
                      Last 7 Days
                    </button>
                    <button
                      type="button"
                      onClick={() => setEvaluationPeriod('30days')}
                      className={`text-xs py-1.5 rounded-md font-medium transition-all ${evaluationPeriod === '30days' ? 'bg-amber-100 text-amber-800 shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}
                    >
                      Last 30 Days
                    </button>
                    <button
                      type="button"
                      onClick={() => setEvaluationPeriod('all')}
                      className={`text-xs py-1.5 rounded-md font-medium transition-all ${evaluationPeriod === 'all' ? 'bg-amber-100 text-amber-800 shadow-sm' : 'text-slate-600 hover:bg-slate-50'}`}
                    >
                      All Archive
                    </button>
                  </div>
                </div>

                <div className="flex items-end">
                  <button
                    onClick={handleEvaluateEmployee}
                    disabled={evaluating || !selectedEmployee}
                    className="w-full inline-flex items-center justify-center px-4 py-2.5 border border-transparent shadow-sm text-sm font-semibold rounded-lg text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all gap-2"
                  >
                    {evaluating ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4 text-white animate-pulse" />
                    )}
                    <span>{evaluating ? 'Analyzing & Generating...' : 'Generate AI Performance Evaluation'}</span>
                  </button>
                </div>
              </div>

              {/* Evaluation Output Section */}
              {aiEvaluationResult ? (
                <div className="bg-amber-50/20 rounded-xl p-6 border border-amber-200/40 shadow-inner relative z-10 overflow-x-hidden space-y-4">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-amber-200/40">
                    <div className="flex items-center gap-2">
                      <div className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse" />
                      <span className="font-bold text-slate-800 text-base">Certified Performance Evaluation & Technical Matching</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          const blob = new Blob([aiEvaluationResult], { type: 'text/markdown;charset=utf-8;' });
                          const url = URL.createObjectURL(blob);
                          const link = document.createElement('a');
                          link.setAttribute('href', url);
                          link.setAttribute('download', `ai_evaluation_${selectedEmployee}_${format(new Date(), 'yyyy-MM-dd')}.md`);
                          document.body.appendChild(link);
                          link.click();
                          document.body.removeChild(link);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-slate-500" />
                        <span>Export MD</span>
                      </button>

                      <button
                        onClick={handleExportEmployeeReportPDF}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-all shadow-sm cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-amber-100 animate-pulse" />
                        <span>Print Certified PDF</span>
                      </button>
                    </div>
                  </div>
                  
                  <div className="prose prose-sm sm:prose max-w-none text-slate-800 leading-relaxed text-left font-sans">
                    <div id="ai-employee-report-content" className="bg-white p-6 sm:p-10 rounded-xl border border-slate-200 shadow-sm">
                      <Suspense fallback={<div className="py-8 text-center text-xs font-semibold text-slate-400">Loading module...</div>}>
                        <ReportsMarkdownView content={aiEvaluationResult} />
                      </Suspense>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50 relative z-10">
                  <User className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                  <p className="text-sm font-semibold text-slate-700">Please select an employee and trigger the evaluation to run AI Analytics</p>
                  <p className="text-xs text-slate-400 mt-1">Our artificial intelligence models match daily milestones against technical roadmap deliverables to provide comprehensive KPIs audits.</p>
                </div>
              )}
            </div>
          </div>

          <Suspense fallback={<div className="py-8 text-center text-xs font-semibold text-slate-400">Loading module...</div>}>
            <ReportsSystemCharts
              taskStatusData={taskStatusData}
              tasksByProductData={tasksByProductData}
            />
          </Suspense>
          
          {/* Quick Stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="panel-card p-4 sm:p-4 text-center">
              <p className="text-sm font-medium text-slate-500 mb-1">Total Users</p>
              <p className="text-3xl font-bold text-slate-800">{users.length}</p>
            </div>
            <div className="panel-card p-4 sm:p-4 text-center">
              <p className="text-sm font-medium text-slate-500 mb-1">Total Products</p>
              <p className="text-3xl font-bold text-slate-800">{products.length}</p>
            </div>
            <div className="panel-card p-4 sm:p-4 text-center">
              <p className="text-sm font-medium text-slate-500 mb-1">Total Phases</p>
              <p className="text-3xl font-bold text-slate-800">{phases.length}</p>
            </div>
            <div className="panel-card p-4 sm:p-4 text-center">
              <p className="text-sm font-medium text-slate-500 mb-1">Total Tasks</p>
              <p className="text-3xl font-bold text-slate-800">{tasks.length}</p>
            </div>
          </div>
        </motion.div>
      )}

      {/* AI Daily Reports Summarizer & Interactive Audio Reader Modal */}
      {isSummarizerModalOpen && (
        <Suspense fallback={<div className="py-8 text-center text-xs font-semibold text-slate-400">Loading module...</div>}>
          <AiReportSummarizerModal
            isOpen={isSummarizerModalOpen}
            onClose={() => {
              setIsSummarizerModalOpen(false);
              setSummarizerPreselect(null);
            }}
            reports={reports}
            users={users}
            initialDate={summarizerPreselect?.date}
            initialUserId={summarizerPreselect?.userId}
          />
        </Suspense>
      )}

      {/* Fuzzy Matching Link Task to Report Modal */}
      {isLinkTaskModalOpen && (
        <Suspense fallback={<div className="py-8 text-center text-xs font-semibold text-slate-400">Loading module...</div>}>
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
              setReports(prev => prev.map(r => r.id === reportId ? { ...r, selectedTasks: updatedTaskIds } : r));
            }}
          />
        </Suspense>
      )}
    </motion.div>
  );
}
