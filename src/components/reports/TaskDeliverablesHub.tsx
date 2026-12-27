import React, { useState, useMemo } from 'react';
import { 
  CheckCircle2, Clock, AlertTriangle, AlertCircle, Search, Filter, 
  Sparkles, Plus, ExternalLink, FileText, Download, Printer, Link2, 
  Unlink, UserCheck, RefreshCw, FolderOpen, ShieldCheck, Check, Copy, 
  ChevronDown, ChevronUp, Eye, X, Paperclip, CheckSquare, Layers, Award,
  ArrowRight, MessageSquare
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'react-hot-toast';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { 
  Task, DailyReport, User, DeliverableItem, DeliverableDocument, 
  DeliverableApprovalStatus 
} from '../../types';
import { 
  buildDeliverablesMatrix, 
  computeEngineerSummaries, 
  findMatchingReportsForTask,
  suggestTasksForReport 
} from '../../utils/reportTaskMatcher';
import { downloadCSVFile } from '../../utils/csvExport';
import { StatusBadge } from '../ui/StatusBadge';
import { buildAllReportEmployees } from '../../utils/userHelpers';

interface TaskDeliverablesHubProps {
  tasks: Task[];
  reports: DailyReport[];
  users: User[];
  phases: any[];
  products: any[];
  onOpenReportDetails?: (report: DailyReport) => void;
}

export default function TaskDeliverablesHub({
  tasks,
  reports,
  users,
  phases,
  products,
  onOpenReportDetails
}: TaskDeliverablesHubProps) {
  const { profile, isAdmin } = useAuth();

  // Search & Filter state
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedEngineerId, setSelectedEngineerId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Completed' | 'In Progress' | 'Pending'>('all');
  const [approvalFilter, setApprovalFilter] = useState<string>('all');
  const [docFilter, setDocFilter] = useState<'all' | 'attached' | 'missing'>('all');
  const [linkFilter, setLinkFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [sortBy, setSortBy] = useState<'engineer' | 'status' | 'approval' | 'date'>('status');

  const allReportEmployees = useMemo(
    () => buildAllReportEmployees(users, reports),
    [users, reports]
  );

  // Modal states
  const [documentModalItem, setDocumentModalItem] = useState<DeliverableItem | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docUrl, setDocUrl] = useState('');
  const [docType, setDocType] = useState<'drive' | 'github' | 'external' | 'pdf'>('drive');
  const [isSavingDoc, setIsSavingDoc] = useState(false);

  // Link report modal
  const [linkModalItem, setLinkModalItem] = useState<DeliverableItem | null>(null);
  const [selectedReportToLink, setSelectedReportToLink] = useState('');
  const [isLinkingReport, setIsLinkingReport] = useState(false);

  // Approval notes modal
  const [approvalModalItem, setApprovalModalItem] = useState<DeliverableItem | null>(null);
  const [approvalStatusTarget, setApprovalStatusTarget] = useState<DeliverableApprovalStatus>('approved');
  const [approvalNotes, setApprovalNotes] = useState('');
  const [isUpdatingApproval, setIsUpdatingApproval] = useState(false);

  // Quick report detail preview modal
  const [previewReport, setPreviewReport] = useState<DailyReport | null>(null);

  // Batch auto-linking state
  const [isAutoLinking, setIsAutoLinking] = useState(false);
  const [autoLinkResult, setAutoLinkResult] = useState<string | null>(null);

  // Compute master deliverables matrix
  const matrix = useMemo(() => {
    return buildDeliverablesMatrix(tasks, reports, users);
  }, [tasks, reports, users]);

  // Compute engineer breakdown
  const engineerSummaries = useMemo(() => {
    return computeEngineerSummaries(matrix, reports, users);
  }, [matrix, reports, users]);

  // Overall KPIs
  const kpis = useMemo(() => {
    const total = matrix.length;
    const completed = matrix.filter(i => i.isCompleted).length;
    const approved = matrix.filter(i => i.approvalStatus === 'approved').length;
    const missingDocs = matrix.filter(i => i.documentStatus === 'missing').length;
    const withLinkedReports = matrix.filter(i => i.linkedReports.length > 0).length;
    const pendingReview = matrix.filter(i => i.isCompleted && i.approvalStatus !== 'approved').length;
    return {
      total,
      completed,
      approved,
      missingDocs,
      withLinkedReports,
      pendingReview,
      completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
      approvalRate: completed > 0 ? Math.round((approved / completed) * 100) : 0
    };
  }, [matrix]);

  // Filtered Matrix
  const filteredMatrix = useMemo(() => {
    return matrix.filter(item => {
      // Search
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const matchesTitle = item.task.title.toLowerCase().includes(term);
        const matchesEng = item.engineerName.toLowerCase().includes(term);
        const matchesOutput = item.expectedOutput.toLowerCase().includes(term);
        if (!matchesTitle && !matchesEng && !matchesOutput) return false;
      }

      // Engineer filter
      if (selectedEngineerId !== 'all' && item.task.assignedTo !== selectedEngineerId) {
        return false;
      }

      // Task status
      if (statusFilter !== 'all' && item.task.status !== statusFilter) {
        return false;
      }

      // Approval status
      if (approvalFilter !== 'all' && item.approvalStatus !== approvalFilter) {
        return false;
      }

      // Document status
      if (docFilter === 'attached' && item.documentStatus !== 'attached') return false;
      if (docFilter === 'missing' && item.documentStatus !== 'missing') return false;

      // Link status
      if (linkFilter === 'linked' && item.linkedReports.length === 0) return false;
      if (linkFilter === 'unlinked' && item.linkedReports.length > 0) return false;

      return true;
    }).sort((a, b) => {
      if (sortBy === 'status') {
        const order = { 'In Progress': 0, 'Completed': 1, 'Pending': 2 };
        return (order[a.task.status] ?? 3) - (order[b.task.status] ?? 3);
      }
      if (sortBy === 'approval') {
        const order = { 'pending': 0, 'needs_revision': 1, 'rejected': 2, 'approved': 3 };
        return (order[a.approvalStatus] ?? 4) - (order[b.approvalStatus] ?? 4);
      }
      if (sortBy === 'engineer') {
        return a.engineerName.localeCompare(b.engineerName);
      }
      if (sortBy === 'date') {
        return (b.lastReportedDate || '').localeCompare(a.lastReportedDate || '');
      }
      return 0;
    });
  }, [matrix, searchTerm, selectedEngineerId, statusFilter, approvalFilter, docFilter, linkFilter, sortBy]);

  // Run Smart Auto-Link Algorithm across all reports and tasks
  const handleRunAutoLink = async () => {
    setIsAutoLinking(true);
    let linkedCount = 0;
    try {
      // Find reports that don't have tasks or could have smart links
      for (const rep of reports) {
        const existingSelected = new Set(rep.selectedTasks || []);
        const suggested = suggestTasksForReport(rep, tasks, users);
        const highConfidenceTaskIds = suggested
          .filter(s => s.confidence >= 60)
          .map(s => s.task.id);

        let hasNew = false;
        highConfidenceTaskIds.forEach(tid => {
          if (!existingSelected.has(tid)) {
            existingSelected.add(tid);
            hasNew = true;
          }
        });

        if (hasNew) {
          const updatedArray = Array.from(existingSelected);
          await updateDoc(doc(db, 'dailyReports', rep.id), {
            selectedTasks: updatedArray
          });
          linkedCount++;
        }
      }

      if (linkedCount > 0) {
        toast.success(`Smart linking complete: updated ${linkedCount} reports and linked them to matching tasks!`);
        setAutoLinkResult(`Automatically linked ${linkedCount} reports based on accomplishments context and engineer assignment.`);
      } else {
        toast.success('All available reports and tasks are already optimally linked!');
        setAutoLinkResult('Verified: all reports match current project tasks.');
      }
    } catch (err: any) {
      console.error('Auto link error:', err);
      toast.error('An error occurred during smart linking: ' + (err.message || ''));
    } finally {
      setIsAutoLinking(false);
    }
  };

  // Quick Approval change handler
  const handleQuickApprovalChange = async (item: DeliverableItem, newStatus: DeliverableApprovalStatus) => {
    try {
      await updateDoc(doc(db, 'tasks', item.task.id), {
        approvalStatus: newStatus,
        approvedBy: profile?.name || profile?.email || 'Admin',
        approvedAt: new Date().toISOString()
      });
      toast.success(`Approval status updated to: ${getApprovalLabel(newStatus)}`);
    } catch (err: any) {
      console.error('Update approval error:', err);
      toast.error('Failed to update approval status');
    }
  };

  // Add document link to task
  const handleAddDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!documentModalItem || !docUrl.trim()) return;

    setIsSavingDoc(true);
    try {
      const existingDocs: DeliverableDocument[] = documentModalItem.task.submittedDocuments || [];
      const newDoc: DeliverableDocument = {
        id: 'doc_' + Date.now(),
        title: docTitle.trim() || 'Technical Deliverable Document',
        url: docUrl.trim(),
        type: docType,
        submittedAt: new Date().toISOString(),
        submittedBy: profile?.name || profile?.email || 'Engineer'
      };

      const updatedDocs = [...existingDocs, newDoc];

      await updateDoc(doc(db, 'tasks', documentModalItem.task.id), {
        submittedDocuments: updatedDocs
      });

      toast.success('Deliverable document link successfully added');
      setDocumentModalItem(null);
      setDocTitle('');
      setDocUrl('');
    } catch (err: any) {
      console.error('Save doc error:', err);
      toast.error('Failed to save document: ' + (err.message || ''));
    } finally {
      setIsSavingDoc(false);
    }
  };

  // Remove document link
  const handleRemoveDoc = async (task: Task, docId: string) => {
    if (!confirm('Are you sure you want to remove this deliverable document?')) return;
    try {
      const existingDocs = (task.submittedDocuments || []).filter(d => d.id !== docId);
      await updateDoc(doc(db, 'tasks', task.id), {
        submittedDocuments: existingDocs
      });
      toast.success('Document removed');
    } catch (err) {
      toast.error('Failed to remove document');
    }
  };

  // Manually link a daily report to a task
  const handleLinkReportToTask = async () => {
    if (!linkModalItem || !selectedReportToLink) return;
    setIsLinkingReport(true);
    try {
      const targetReport = reports.find(r => r.id === selectedReportToLink);
      if (!targetReport) return;

      const currentSelected = new Set(targetReport.selectedTasks || []);
      currentSelected.add(linkModalItem.task.id);

      await updateDoc(doc(db, 'dailyReports', targetReport.id), {
        selectedTasks: Array.from(currentSelected)
      });

      toast.success('Report successfully linked to task');
      setLinkModalItem(null);
      setSelectedReportToLink('');
    } catch (err: any) {
      toast.error('Failed to link report: ' + err.message);
    } finally {
      setIsLinkingReport(false);
    }
  };

  // Unlink a report from a task
  const handleUnlinkReport = async (taskId: string, reportId: string) => {
    try {
      const targetReport = reports.find(r => r.id === reportId);
      if (!targetReport) return;

      const updated = (targetReport.selectedTasks || []).filter(id => id !== taskId);
      await updateDoc(doc(db, 'dailyReports', reportId), {
        selectedTasks: updated
      });
      toast.success('Report unlinked from task');
    } catch (err) {
      toast.error('Failed to unlink report');
    }
  };

  // Detailed approval save with notes
  const handleSaveApprovalWithNotes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approvalModalItem) return;
    setIsUpdatingApproval(true);
    try {
      await updateDoc(doc(db, 'tasks', approvalModalItem.task.id), {
        approvalStatus: approvalStatusTarget,
        approvalNotes: approvalNotes.trim(),
        approvedBy: profile?.name || profile?.email || 'Admin',
        approvedAt: new Date().toISOString()
      });
      toast.success('Approval decision and technical notes saved');
      setApprovalModalItem(null);
    } catch (err: any) {
      toast.error('Failed to save approval: ' + err.message);
    } finally {
      setIsUpdatingApproval(false);
    }
  };

  // Print Executive Matrix
  const handlePrint = () => {
    window.print();
  };

  // Export CSV
  const handleExportCSV = () => {
    const headers = [
      'Engineer Name',
      'Role',
      'Task Title',
      'Task Status',
      'Expected Output',
      'Document Status',
      'Document URLs',
      'Approval Status',
      'Approval Notes',
      'Linked Reports Count',
      'Report Dates'
    ];

    const rows = filteredMatrix.map(item => {
      const docUrls = item.submittedDocuments.map(d => d.url).join(' | ');
      const reportDates = item.linkedReports.map(r => r.date).join(', ');
      return [
        item.engineerName,
        item.engineerRole,
        item.task.title,
        item.task.status,
        item.expectedOutput || '',
        item.documentStatus === 'attached' ? 'Attached' : item.documentStatus === 'missing' ? 'Missing Required' : 'Optional',
        docUrls,
        getApprovalLabel(item.approvalStatus),
        item.task.approvalNotes || '',
        item.linkedReports.length,
        reportDates
      ];
    });

    downloadCSVFile(
      `engineer_deliverables_report_${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    );
    toast.success('Deliverables report exported to CSV successfully');
  };

  // Copy Markdown summary
  const handleCopyMarkdown = () => {
    let md = `# Engineer Deliverables & Daily Reports Tracking Matrix\n`;
    md += `**Report Date:** ${new Date().toLocaleDateString('en-US')}\n`;
    md += `**Total Tasks:** ${kpis.total} | **Completed:** ${kpis.completed} | **Approved:** ${kpis.approved} | **Missing Documents:** ${kpis.missingDocs}\n\n`;
    md += `| Engineer | Task | Expected Output | Status | Approval | Linked Reports |\n`;
    md += `|---|---|---|---|---|---|\n`;

    filteredMatrix.forEach(i => {
      md += `| ${i.engineerName} | ${i.task.title} | ${i.expectedOutput} | ${i.task.status} | ${getApprovalLabel(i.approvalStatus)} | ${i.linkedReports.length} reports |\n`;
    });

    navigator.clipboard.writeText(md);
    toast.success('Deliverables markdown summary copied to clipboard');
  };

  function getApprovalLabel(status: DeliverableApprovalStatus) {
    switch (status) {
      case 'approved': return 'Approved';
      case 'needs_revision': return 'Needs Revision';
      case 'rejected': return 'Rejected';
      default: return 'Pending Review';
    }
  }

  return (
    <div className="space-y-6">
      {/* Executive Hero / Header with Actions */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden">
        {/* Glow accent */}
        <div className="absolute top-0 right-1/4 w-96 h-96 bg-primary/20 rounded-full blur-3xl pointer-events-none -mr-40 -mt-20"></div>
        <div className="absolute bottom-0 left-10 w-80 h-80 bg-accent/20 rounded-full blur-3xl pointer-events-none -ml-20 -mb-20"></div>

        <div className="relative z-10 flex flex-col xl:flex-row items-start xl:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-white/10 text-primary-light border border-white/10 backdrop-blur-md">
              <CheckSquare className="w-3.5 h-3.5" />
              <span>Integrated Deliverables & Document Tracking</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              Deliverables & Daily Task Matrix
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed font-medium">
              Bi-directional smart correlation between daily engineering reports and assigned tasks, tracking required deliverables, document attachments, and executive sign-off status.
            </p>
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-3 w-full xl:w-auto">
            {isAdmin && (
              <button
                onClick={handleRunAutoLink}
                disabled={isAutoLinking}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-gradient-to-r from-primary to-accent hover:from-primary-dark hover:to-accent text-white font-bold text-sm shadow-lg shadow-primary/25 hover:shadow-primary/40 transition-all duration-300 disabled:opacity-50 cursor-pointer"
                title="Inspect all daily reports and tasks to run smart auto-matching"
              >
                <Sparkles className={`w-4 h-4 ${isAutoLinking ? 'animate-spin' : ''}`} />
                <span>{isAutoLinking ? 'Analyzing & Linking...' : 'Auto-Link Tasks to Reports'}</span>
              </button>
            )}

            <button
              onClick={handleExportCSV}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm border border-white/15 transition-all cursor-pointer backdrop-blur-sm"
              title="Export matrix to CSV spreadsheet"
            >
              <Download className="w-4 h-4" />
              <span>Export CSV</span>
            </button>

            <button
              onClick={handleCopyMarkdown}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm border border-white/15 transition-all cursor-pointer backdrop-blur-sm"
              title="Copy Markdown summary"
            >
              <Copy className="w-4 h-4" />
              <span>Markdown Summary</span>
            </button>

            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm border border-white/15 transition-all cursor-pointer backdrop-blur-sm"
              title="Print report or save as PDF"
            >
              <Printer className="w-4 h-4" />
              <span>Print</span>
            </button>
          </div>
        </div>

        {/* Smart link feedback notification banner */}
        {autoLinkResult && (
          <motion.div 
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-4 p-3 bg-emerald-500/15 border border-emerald-400/30 rounded-xl text-xs text-emerald-200 flex items-center justify-between"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{autoLinkResult}</span>
            </div>
            <button 
              onClick={() => setAutoLinkResult(null)}
              className="text-white/60 hover:text-white p-1"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </div>

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        {/* Total Deliverables */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/80 shadow-xs hover:border-slate-300 transition-all">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500">Total Deliverables</span>
            <div className="w-8 h-8 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-slate-900">{kpis.total}</div>
          <div className="mt-1 text-[11px] font-semibold text-slate-400">
            {kpis.completed} completed tasks ({kpis.completionRate}%)
          </div>
        </div>

        {/* Approved Deliverables */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-emerald-200/80 shadow-xs hover:border-emerald-300 transition-all">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-emerald-700">Approved Deliverables</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
              <ShieldCheck className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-emerald-600">{kpis.approved}</div>
          <div className="mt-1 text-[11px] font-semibold text-emerald-600/80">
            Approval rate: {kpis.approvalRate}% of completed
          </div>
        </div>

        {/* Pending Review */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-amber-200/80 shadow-xs hover:border-amber-300 transition-all">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-amber-700">Awaiting Sign-off</span>
            <div className="w-8 h-8 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-amber-600">{kpis.pendingReview}</div>
          <div className="mt-1 text-[11px] font-semibold text-amber-600/80">
            Completed outputs needing review
          </div>
        </div>

        {/* Missing Documents */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-rose-200/80 shadow-xs hover:border-rose-300 transition-all">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-rose-700">Missing Documents</span>
            <div className="w-8 h-8 rounded-xl bg-rose-50 flex items-center justify-center text-rose-600">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-rose-600">{kpis.missingDocs}</div>
          <div className="mt-1 text-[11px] font-semibold text-rose-600/80">
            Requires Drive link or attachments
          </div>
        </div>

        {/* Linked Reports */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-indigo-200/80 shadow-xs hover:border-indigo-300 transition-all col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-indigo-700">Linked Daily Logs</span>
            <div className="w-8 h-8 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600">
              <Link2 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-black text-indigo-600">{kpis.withLinkedReports}</div>
          <div className="mt-1 text-[11px] font-semibold text-indigo-600/80">
            Across {matrix.length} registered tasks
          </div>
        </div>
      </div>

      {/* Engineer Overview Carousel / Grid */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200/80 shadow-xs">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-primary" />
            <h3 className="text-base font-extrabold text-slate-800">Deliverables by Engineer</h3>
          </div>
          <span className="text-xs text-slate-400 font-semibold">
            {engineerSummaries.length} registered engineers
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {engineerSummaries.map(eng => {
            const isSelected = selectedEngineerId === eng.userId;
            return (
              <button
                key={eng.userId}
                onClick={() => setSelectedEngineerId(isSelected ? 'all' : eng.userId)}
                className={`text-left p-4 rounded-2xl border transition-all cursor-pointer relative overflow-hidden ${
                  isSelected 
                    ? 'bg-primary/5 border-primary shadow-sm shadow-primary/10 ring-2 ring-primary/20' 
                    : 'bg-slate-50/70 border-slate-200/70 hover:bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0">
                    <h4 className="font-bold text-sm text-slate-900 truncate">{eng.name}</h4>
                    <span className="text-[11px] font-medium text-slate-500 truncate block">{eng.role}</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    eng.completionRate >= 80 ? 'bg-emerald-100 text-emerald-800' :
                    eng.completionRate >= 40 ? 'bg-blue-100 text-blue-800' :
                    'bg-slate-200 text-slate-700'
                  }`}>
                    {eng.completionRate}%
                  </span>
                </div>

                {/* Progress bar */}
                <div className="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden mb-3">
                  <div 
                    className="bg-primary h-full rounded-full transition-all duration-500"
                    style={{ width: `${eng.completionRate}%` }}
                  />
                </div>

                <div className="grid grid-cols-3 gap-1 text-[10px] text-center pt-1 border-t border-slate-200/50">
                  <div>
                    <span className="text-slate-400 block">Tasks</span>
                    <span className="font-extrabold text-slate-700">{eng.totalTasks}</span>
                  </div>
                  <div>
                    <span className="text-emerald-500 block">Approved</span>
                    <span className="font-extrabold text-emerald-700">{eng.approvedDeliverables}</span>
                  </div>
                  <div>
                    <span className="text-rose-500 block">Missing Doc</span>
                    <span className="font-extrabold text-rose-700">{eng.missingDocumentsCount}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-3xl p-5 border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
          {/* Search box */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search by task title, deliverable description, documents, or engineer..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-250 rounded-2xl text-xs sm:text-sm font-medium focus:bg-white focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all text-left"
            />
            {searchTerm && (
              <button 
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Quick select filters */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Engineer filter */}
            <select
              value={selectedEngineerId}
              onChange={(e) => setSelectedEngineerId(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-250 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-primary"
            >
              <option value="all">All Engineers ({allReportEmployees.length})</option>
              {allReportEmployees.map(u => (
                <option key={u.uid} value={u.uid}>
                  {u.name || u.email}{u.isDeleted ? ' (Former Member)' : ''}
                </option>
              ))}
            </select>

            {/* Status filter */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-2 bg-slate-50 border border-slate-250 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-primary"
            >
              <option value="all">Task Status (All)</option>
              <option value="Completed">Completed</option>
              <option value="In Progress">In Progress</option>
              <option value="Pending">Pending</option>
            </select>

            {/* Approval filter */}
            <select
              value={approvalFilter}
              onChange={(e) => setApprovalFilter(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-250 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-primary"
            >
              <option value="all">Approval Status (All)</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending Review</option>
              <option value="needs_revision">Needs Revision</option>
              <option value="rejected">Rejected</option>
            </select>

            {/* Document filter */}
            <select
              value={docFilter}
              onChange={(e) => setDocFilter(e.target.value as any)}
              className="px-3 py-2 bg-slate-50 border border-slate-250 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-primary"
            >
              <option value="all">Documents (All)</option>
              <option value="attached">Document Attached</option>
              <option value="missing">Missing Required Document</option>
            </select>

            {/* Link filter */}
            <select
              value={linkFilter}
              onChange={(e) => setLinkFilter(e.target.value as any)}
              className="px-3 py-2 bg-slate-50 border border-slate-250 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-primary"
            >
              <option value="all">Report Linking (All)</option>
              <option value="linked">Linked to Report</option>
              <option value="unlinked">No Report Linked</option>
            </select>

            {/* Sort filter */}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-3 py-2 bg-slate-100 border border-slate-250 rounded-xl text-xs font-bold text-slate-800 focus:outline-none"
            >
              <option value="status">Sort by: Task Status</option>
              <option value="approval">Sort by: Approval Status</option>
              <option value="engineer">Sort by: Engineer</option>
              <option value="date">Sort by: Latest Report Date</option>
            </select>
          </div>
        </div>

        {/* Active filters indicators */}
        <div className="flex items-center justify-between text-xs text-slate-500 pt-1 border-t border-slate-100">
          <span>Showing <strong>{filteredMatrix.length}</strong> of {matrix.length} deliverables</span>
          {(searchTerm || selectedEngineerId !== 'all' || statusFilter !== 'all' || approvalFilter !== 'all' || docFilter !== 'all' || linkFilter !== 'all') && (
            <button
              onClick={() => {
                setSearchTerm('');
                setSelectedEngineerId('all');
                setStatusFilter('all');
                setApprovalFilter('all');
                setDocFilter('all');
                setLinkFilter('all');
              }}
              className="text-primary hover:underline font-bold"
            >
              Reset Filters
            </button>
          )}
        </div>
      </div>

      {/* Matrix Table View */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/90 text-slate-600 text-xs font-extrabold border-b border-slate-200">
                <th className="py-4 px-4 sm:px-6">Assigned Engineer</th>
                <th className="py-4 px-4 sm:px-6 min-w-[220px]">Task & Phase</th>
                <th className="py-4 px-4 sm:px-6 min-w-[240px]">Deliverable & Documents</th>
                <th className="py-4 px-4 sm:px-6 min-w-[200px]">Linked Daily Reports</th>
                <th className="py-4 px-4 sm:px-6 text-center">Approval Status</th>
                <th className="py-4 px-4 sm:px-6 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
              {filteredMatrix.length > 0 ? (
                filteredMatrix.map(item => {
                  const phase = phases.find(p => p.id === item.task.phaseId);
                  const isTaskCompleted = item.task.status === 'Completed';

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                      {/* Engineer Info */}
                      <td className="py-4 px-4 sm:px-6 align-top">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-2xl bg-gradient-to-tr from-primary/20 to-accent/20 text-primary flex items-center justify-center font-black text-xs shrink-0 border border-primary/20">
                            {item.engineerName.slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <span className="font-bold text-slate-900 block truncate">{item.engineerName}</span>
                            <span className="text-[11px] font-semibold text-slate-400 block truncate">{item.engineerRole}</span>
                          </div>
                        </div>
                      </td>

                      {/* Task Info */}
                      <td className="py-4 px-4 sm:px-6 align-top">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-slate-800 leading-snug">{item.task.title}</span>
                          </div>
                          
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <StatusBadge status={item.task.status} />

                            {phase && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                                {phase.name}
                              </span>
                            )}

                            {item.task.dueDate && (
                              <span className="text-[10px] text-slate-400">
                                Due: {item.task.dueDate}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Deliverables & Documents */}
                      <td className="py-4 px-4 sm:px-6 align-top">
                        <div className="space-y-2">
                          <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200/60 text-xs font-semibold text-slate-700">
                            <span className="text-[10px] font-bold text-slate-400 block mb-0.5">Expected Deliverable:</span>
                            <span>{item.expectedOutput}</span>
                          </div>

                          {/* Document status pills */}
                          {item.submittedDocuments.length > 0 ? (
                            <div className="space-y-1">
                              <span className="text-[10px] font-bold text-slate-400 block">Uploaded Documents:</span>
                              <div className="flex flex-wrap gap-1.5">
                                {item.submittedDocuments.map(doc => (
                                  <div 
                                    key={doc.id}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-700 shadow-2xs hover:border-primary transition-all group"
                                  >
                                    <FileText className="w-3 h-3 text-primary" />
                                    <a 
                                      href={doc.url} 
                                      target="_blank" 
                                      rel="noopener noreferrer"
                                      className="hover:text-primary hover:underline truncate max-w-[130px]"
                                      title={doc.title}
                                    >
                                      {doc.title}
                                    </a>
                                    <ExternalLink className="w-2.5 h-2.5 text-slate-400" />
                                    
                                    {isAdmin && (
                                      <button
                                        onClick={() => handleRemoveDoc(item.task, doc.id)}
                                        className="text-slate-300 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-opacity p-0.5"
                                        title="Remove Document"
                                      >
                                        <X className="w-2.5 h-2.5" />
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 text-xs text-rose-600 font-bold">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>No documents attached yet</span>
                            </div>
                          )}

                          {/* Add Document button */}
                          <button
                            onClick={() => setDocumentModalItem(item)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:text-primary-dark transition-colors cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add Document / Drive File</span>
                          </button>
                        </div>
                      </td>

                      {/* Linked Daily Reports */}
                      <td className="py-4 px-4 sm:px-6 align-top">
                        <div className="space-y-2">
                          {item.linkedReports.length > 0 ? (
                            <div className="space-y-1.5">
                              {item.linkedReports.slice(0, 2).map(rep => (
                                <div 
                                  key={rep.id}
                                  className="p-2 rounded-xl bg-slate-50 border border-slate-200/80 text-xs flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-extrabold text-slate-800">{rep.date}</span>
                                      <span className="text-[10px] text-slate-500 truncate">({rep.userName || 'Engineer'})</span>
                                    </div>
                                    <p className="text-[11px] text-slate-500 truncate max-w-[150px]">
                                      {rep.accomplishments?.slice(0, 40)}...
                                    </p>
                                  </div>

                                  <div className="flex items-center gap-1">
                                    <button
                                      onClick={() => setPreviewReport(rep)}
                                      className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
                                      title="Preview Report"
                                    >
                                      <Eye className="w-3 h-3" />
                                    </button>
                                    {isAdmin && (
                                      <button
                                        onClick={() => handleUnlinkReport(item.task.id, rep.id)}
                                        className="p-1 rounded-lg hover:bg-rose-100 text-slate-400 hover:text-rose-600 cursor-pointer"
                                        title="Unlink Report"
                                      >
                                        <Unlink className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}

                              {item.linkedReports.length > 2 && (
                                <span className="text-[10px] text-slate-400 font-bold block">
                                  +{item.linkedReports.length - 2} other linked reports
                                </span>
                              )}

                              {/* Confidence badge */}
                              <div className="flex items-center gap-1.5 text-[10px] text-emerald-700 font-extrabold">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                <span>{item.matchReason} ({item.matchConfidence}%)</span>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <span className="text-xs text-slate-400 block font-medium">No report linked yet</span>
                              <span className="text-[10px] text-amber-600 bg-amber-50 px-2 py-0.5 rounded-md inline-block font-bold">
                                Awaiting daily report citation
                              </span>
                            </div>
                          )}

                          {/* Link manual button */}
                          <button
                            onClick={() => setLinkModalItem(item)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                          >
                            <Link2 className="w-3 h-3" />
                            <span>Link to Report</span>
                          </button>
                        </div>
                      </td>

                      {/* Approval Status Column */}
                      <td className="py-4 px-4 sm:px-6 align-top text-center">
                        <div className="inline-flex flex-col items-center gap-1.5">
                          {/* Approval badge */}
                          <span className={`px-3 py-1 rounded-xl text-xs font-black inline-flex items-center gap-1.5 ${
                            item.approvalStatus === 'approved' 
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                              : item.approvalStatus === 'needs_revision'
                              ? 'bg-blue-100 text-blue-800 border border-blue-300'
                              : item.approvalStatus === 'rejected'
                              ? 'bg-rose-100 text-rose-800 border border-rose-300'
                              : 'bg-amber-100 text-amber-800 border border-amber-300'
                          }`}>
                            {item.approvalStatus === 'approved' && <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />}
                            {item.approvalStatus === 'needs_revision' && <RefreshCw className="w-3.5 h-3.5 text-blue-600" />}
                            {item.approvalStatus === 'rejected' && <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />}
                            {item.approvalStatus === 'pending' && <Clock className="w-3.5 h-3.5 text-amber-600" />}
                            <span>{getApprovalLabel(item.approvalStatus).split(' ')[0]}</span>
                          </span>

                          {/* Quick Admin Actions */}
                          {isAdmin ? (
                            <div className="flex items-center gap-1 mt-1">
                              {item.approvalStatus !== 'approved' && (
                                <button
                                  onClick={() => handleQuickApprovalChange(item, 'approved')}
                                  className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[10px] font-extrabold border border-emerald-200 transition-all cursor-pointer"
                                  title="Approve deliverable immediately"
                                >
                                  Approve
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setApprovalModalItem(item);
                                  setApprovalStatusTarget(item.approvalStatus);
                                  setApprovalNotes(item.task.approvalNotes || '');
                                }}
                                className="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 text-[10px] font-bold border border-slate-200 transition-all cursor-pointer"
                                title="Edit approval status and review notes"
                              >
                                Notes
                              </button>
                            </div>
                          ) : null}

                          {item.task.approvalNotes && (
                            <p className="text-[10px] text-slate-500 max-w-[130px] truncate" title={item.task.approvalNotes}>
                              Note: {item.task.approvalNotes}
                            </p>
                          )}
                        </div>
                      </td>

                      {/* Row Actions */}
                      <td className="py-4 px-4 sm:px-6 align-top text-center">
                        <div className="flex flex-col items-center gap-1.5">
                          <button
                            onClick={() => setDocumentModalItem(item)}
                            className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs inline-flex items-center gap-1 w-full justify-center transition-all cursor-pointer"
                            title="Manage Documents"
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            <span>Document</span>
                          </button>

                          <button
                            onClick={() => {
                              setApprovalModalItem(item);
                              setApprovalStatusTarget(item.approvalStatus);
                              setApprovalNotes(item.task.approvalNotes || '');
                            }}
                            className="p-1.5 rounded-xl bg-primary/10 hover:bg-primary/20 text-primary font-bold text-xs inline-flex items-center gap-1 w-full justify-center transition-all cursor-pointer"
                            title="Approval History & Review"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Sign-off</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    <Layers className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                    <p className="text-sm font-bold text-slate-600">No deliverables match the current filter criteria.</p>
                    <p className="text-xs text-slate-400 mt-1">Try clearing filters or selecting another engineer.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL 1: Add Document Link */}
      <AnimatePresence>
        {documentModalItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 sm:p-7 max-w-lg w-full shadow-2xl border border-slate-100 text-left space-y-5"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-slate-900 text-base">Add Deliverable Document / Link</h3>
                    <span className="text-xs text-slate-400 font-semibold">{documentModalItem.task.title}</span>
                  </div>
                </div>
                <button 
                  onClick={() => setDocumentModalItem(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleAddDocument} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Document Title or File Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Schematic Diagram Rev 1.2 or Firmware Package"
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-250 rounded-xl text-sm focus:outline-none focus:border-primary"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Direct URL (Google Drive, GitHub, etc.)</label>
                  <input
                    type="url"
                    required
                    placeholder="https://drive.google.com/... or https://github.com/..."
                    value={docUrl}
                    onChange={(e) => setDocUrl(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-250 rounded-xl text-sm focus:outline-none focus:border-primary text-left"
                    dir="ltr"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Document Type</label>
                  <select
                    value={docType}
                    onChange={(e) => setDocType(e.target.value as any)}
                    className="w-full px-3.5 py-2.5 border border-slate-250 rounded-xl text-sm focus:outline-none focus:border-primary bg-white"
                  >
                    <option value="drive">Google Drive Document or Folder</option>
                    <option value="github">GitHub Repository / Commit</option>
                    <option value="pdf">PDF File / Test Report</option>
                    <option value="external">External Link</option>
                  </select>
                </div>

                <div className="p-3 bg-slate-50 rounded-xl text-xs text-slate-600 border border-slate-200">
                  <span className="font-bold block mb-1">Expected Deliverable Description:</span>
                  <p>{documentModalItem.expectedOutput}</p>
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setDocumentModalItem(null)}
                    className="px-4 py-2.5 rounded-xl border border-slate-250 text-slate-600 font-bold text-xs hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingDoc}
                    className="px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-dark text-white font-bold text-xs shadow-md transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isSavingDoc ? 'Saving...' : 'Save Document'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 2: Link Report Manually */}
      <AnimatePresence>
        {linkModalItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 sm:p-7 max-w-lg w-full shadow-2xl border border-slate-100 text-left space-y-5"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <Link2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-slate-900 text-base">Link Task to Daily Report</h3>
                    <span className="text-xs text-slate-400 font-semibold">{linkModalItem.task.title}</span>
                  </div>
                </div>
                <button 
                  onClick={() => setLinkModalItem(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Select Daily Report</label>
                  <select
                    value={selectedReportToLink}
                    onChange={(e) => setSelectedReportToLink(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-250 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-primary bg-white"
                  >
                    <option value="">-- Choose a report from list --</option>
                    {reports
                      .slice(0, 80)
                      .map(r => (
                        <option key={r.id} value={r.id}>
                          {r.date} - {r.userName || 'Engineer'} ({r.accomplishments?.slice(0, 35)}...)
                        </option>
                      ))}
                  </select>
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setLinkModalItem(null)}
                    className="px-4 py-2.5 rounded-xl border border-slate-250 text-slate-600 font-bold text-xs hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleLinkReportToTask}
                    disabled={!selectedReportToLink || isLinkingReport}
                    className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isLinkingReport ? 'Linking...' : 'Confirm Link'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 3: Detailed Approval & Notes */}
      <AnimatePresence>
        {approvalModalItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 sm:p-7 max-w-lg w-full shadow-2xl border border-slate-100 text-left space-y-5"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-slate-900 text-base">Approve Engineer Deliverable</h3>
                    <span className="text-xs text-slate-400 font-semibold">{approvalModalItem.task.title}</span>
                  </div>
                </div>
                <button 
                  onClick={() => setApprovalModalItem(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveApprovalWithNotes} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Approval Decision</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setApprovalStatusTarget('approved')}
                      className={`p-3 rounded-xl border text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        approvalStatusTarget === 'approved'
                          ? 'bg-emerald-500 text-white border-emerald-600 shadow-md'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>Approved</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setApprovalStatusTarget('pending')}
                      className={`p-3 rounded-xl border text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        approvalStatusTarget === 'pending'
                          ? 'bg-amber-500 text-white border-amber-600 shadow-md'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Clock className="w-4 h-4" />
                      <span>Pending Review</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setApprovalStatusTarget('needs_revision')}
                      className={`p-3 rounded-xl border text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        approvalStatusTarget === 'needs_revision'
                          ? 'bg-blue-500 text-white border-blue-600 shadow-md'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Needs Revision</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setApprovalStatusTarget('rejected')}
                      className={`p-3 rounded-xl border text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        approvalStatusTarget === 'rejected'
                          ? 'bg-rose-500 text-white border-rose-600 shadow-md'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <AlertTriangle className="w-4 h-4" />
                      <span>Rejected</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Reviewer Notes & Technical Feedback</label>
                  <textarea
                    rows={3}
                    placeholder="Add technical review notes regarding deliverable quality, test results, or documents..."
                    value={approvalNotes}
                    onChange={(e) => setApprovalNotes(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-slate-250 rounded-xl text-sm focus:outline-none focus:border-primary"
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setApprovalModalItem(null)}
                    className="px-4 py-2.5 rounded-xl border border-slate-250 text-slate-600 font-bold text-xs hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isUpdatingApproval}
                    className="px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-dark text-white font-bold text-xs shadow-md transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isUpdatingApproval ? 'Saving...' : 'Save Decision'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 4: Quick Preview of Daily Report */}
      <AnimatePresence>
        {previewReport && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 sm:p-7 max-w-xl w-full shadow-2xl border border-slate-100 text-left space-y-4 max-h-[85vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-slate-900 text-base">Linked Daily Report Details</h3>
                    <span className="text-xs text-slate-400 font-semibold">
                      Date: {previewReport.date} | Engineer: {previewReport.userName || previewReport.userEmail}
                    </span>
                  </div>
                </div>
                <button 
                  onClick={() => setPreviewReport(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Accomplishments */}
              <div className="space-y-1">
                <h4 className="text-xs font-bold text-slate-700">Logged Accomplishments:</h4>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80 text-xs font-medium text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {previewReport.accomplishments || 'No accomplishments entered'}
                </div>
              </div>

              {/* Blockers */}
              {previewReport.blockers && (
                <div className="space-y-1">
                  <h4 className="text-xs font-bold text-rose-700">Blockers & Issues:</h4>
                  <div className="p-3 bg-rose-50/60 rounded-xl border border-rose-200/60 text-xs font-medium text-rose-900 whitespace-pre-wrap">
                    {previewReport.blockers}
                  </div>
                </div>
              )}

              {/* Tomorrow goals */}
              {previewReport.tomorrowGoals && (
                <div className="space-y-1">
                  <h4 className="text-xs font-bold text-primary">Goals for Tomorrow:</h4>
                  <div className="p-3 bg-primary/5 rounded-xl border border-primary/20 text-xs font-medium text-slate-800 whitespace-pre-wrap">
                    {previewReport.tomorrowGoals}
                  </div>
                </div>
              )}

              {/* Drive link */}
              {previewReport.driveUrl && (
                <div className="pt-2">
                  <a
                    href={previewReport.driveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-50 text-emerald-700 rounded-xl text-xs font-bold border border-emerald-200 hover:bg-emerald-100 transition-colors"
                  >
                    <FolderOpen className="w-4 h-4" />
                    <span>Open Report File in Google Drive</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}

              <div className="flex justify-end pt-3 border-t border-slate-100">
                <button
                  onClick={() => setPreviewReport(null)}
                  className="px-5 py-2.5 rounded-xl bg-slate-900 text-white font-bold text-xs hover:bg-slate-800 cursor-pointer"
                >
                  Close Preview
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
