import React, { useState, useMemo, useEffect } from 'react';
import { 
  Sparkles, AlertTriangle, Clock, CheckSquare, ChevronDown, ChevronUp,
  RefreshCw, Copy, Check, Filter, Search, User, ExternalLink, ShieldAlert,
  Flame, HelpCircle, FileText, ArrowRight, Zap, CheckCircle2, Shield
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { format, differenceInDays, parseISO, subDays } from 'date-fns';
import { toast } from 'react-hot-toast';
import { getGeminiClient } from '../../lib/gemini';
import { DailyReport, Task, User as UserType } from '../../types';
import { buildAllReportEmployees, resolveReportAuthorName } from '../../utils/userHelpers';
import { isTaskCompletedStatus } from '../../utils/taskStatus';

interface ReportNlpSummaryPanelProps {
  reports: any[];
  tasks: any[];
  users: any[];
  isAdmin?: boolean;
  canViewAllReports?: boolean;
  currentUserId?: string;
  onSelectEngineer?: (uid: string) => void;
  onSelectTask?: (taskId: string) => void;
  onSwitchTab?: (tab: 'daily' | 'deliverables' | 'system') => void;
}

export interface ExtractedBottleneck {
  id: string;
  reportId: string;
  engineerUid: string;
  engineerName: string;
  engineerRole: string;
  date: string;
  rawText: string;
  summary: string;
  category: 'hardware' | 'equipment' | 'dependency' | 'firmware' | 'operational';
  urgency: 'critical' | 'high' | 'medium';
  impactedTask?: string;
  recommendedAction?: string;
}

export interface OverdueTaskItem {
  id: string;
  title: string;
  assignedTo: string;
  engineerName: string;
  dueDate: string;
  daysOverdue: number;
  priority: string;
  expectedOutput: string;
  status: string;
  relatedReportSnippet?: string;
}

export interface PendingDeliverableItem {
  taskId: string;
  taskTitle: string;
  assignedTo: string;
  engineerName: string;
  expectedOutput: string;
  requiredDocuments: string[];
  submittedDocumentsCount: number;
  approvalStatus: string;
  status: string;
  dueDate?: string;
}

export default function ReportNlpSummaryPanel({
  reports,
  tasks,
  users,
  isAdmin = false,
  canViewAllReports = true,
  currentUserId,
  onSelectEngineer,
  onSelectTask,
  onSwitchTab
}: ReportNlpSummaryPanelProps) {
  const [isExpanded, setIsExpanded] = useState(true);
  const [activeSubTab, setActiveSubTab] = useState<'bottlenecks' | 'overdue' | 'deliverables'>('bottlenecks');
  const [timeFilter, setTimeFilter] = useState<'all' | '7days' | '3days' | 'today'>('7days');
  const [selectedEngineerId, setSelectedEngineerId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  
  // Deep AI Synthesis State
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiExecutiveBrief, setAiExecutiveBrief] = useState<string | null>(null);
  const [aiHealthRating, setAiHealthRating] = useState<'Optimal' | 'Caution' | 'Critical'>('Caution');
  const [lastAnalyzedAt, setLastAnalyzedAt] = useState<string | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [acknowledgedBottlenecks, setAcknowledgedBottlenecks] = useState<Set<string>>(new Set());

  const todayStr = useMemo(() => format(new Date(), 'yyyy-MM-dd'), []);

  const allReportEmployees = useMemo(
    () => buildAllReportEmployees(users, reports),
    [users, reports]
  );

  // Helper to resolve user names (including former/deleted employees)
  const getUserName = useMemo(() => {
    return (uid?: string) => {
      if (!uid) return 'Unassigned';
      return resolveReportAuthorName(users, uid, reports, 'Former Employee');
    };
  }, [users, reports]);

  const getUserRole = useMemo(() => {
    return (uid?: string) => {
      if (!uid) return 'R&D Engineering';
      const u = allReportEmployees.find(user => (user.uid || user.id) === uid);
      return u?.role || 'Engineer';
    };
  }, [allReportEmployees]);

  // Filter reports by time window and engineer
  const filteredReports = useMemo(() => {
    const now = new Date();
    return reports.filter(r => {
      const repDate = r.date || (r.createdAt ? String(r.createdAt).slice(0, 10) : '');
      if (!repDate) return false;

      // Engineer filter
      if (selectedEngineerId !== 'all' && r.uid !== selectedEngineerId) {
        return false;
      }

      // Time filter
      if (timeFilter === 'today') {
        return repDate === todayStr;
      } else if (timeFilter === '3days') {
        const threshold = format(subDays(now, 3), 'yyyy-MM-dd');
        return repDate >= threshold;
      } else if (timeFilter === '7days') {
        const threshold = format(subDays(now, 7), 'yyyy-MM-dd');
        return repDate >= threshold;
      }
      return true;
    });
  }, [reports, selectedEngineerId, timeFilter, todayStr]);

  // 1. NLP Heuristic Extraction: Urgent Bottlenecks from Daily Reports
  const extractedBottlenecks = useMemo<ExtractedBottleneck[]>(() => {
    const list: ExtractedBottleneck[] = [];

    filteredReports.forEach((r, idx) => {
      const rawBlocker = (r.blockers || '').trim();
      const rawTextLower = rawBlocker.toLowerCase();
      
      // Ignore trivial empty / no blocker statements
      const isNegligible = 
        !rawBlocker ||
        rawTextLower === 'none' ||
        rawTextLower === 'none.' ||
        rawTextLower === 'n/a' ||
        rawTextLower === 'na' ||
        rawTextLower === 'no' ||
        rawTextLower === 'nil' ||
        rawTextLower === '-' ||
        rawTextLower === 'لا يوجد' ||
        rawTextLower === 'لا توجد' ||
        rawTextLower === 'لايوجد' ||
        rawTextLower === 'all good' ||
        rawTextLower === 'nothing';

      if (isNegligible) return;

      // Heuristic Categorization
      let category: ExtractedBottleneck['category'] = 'operational';
      if (
        rawTextLower.includes('pcb') || 
        rawTextLower.includes('hardware') || 
        rawTextLower.includes('sensor') || 
        rawTextLower.includes('component') || 
        rawTextLower.includes('chip') || 
        rawTextLower.includes('shortage') || 
        rawTextLower.includes('delivery') || 
        rawTextLower.includes('part') ||
        rawTextLower.includes('قطعة') ||
        rawTextLower.includes('شريحة')
      ) {
        category = 'hardware';
      } else if (
        rawTextLower.includes('lab') || 
        rawTextLower.includes('oscilloscope') || 
        rawTextLower.includes('meter') || 
        rawTextLower.includes('chamber') || 
        rawTextLower.includes('machine') || 
        rawTextLower.includes('power supply') ||
        rawTextLower.includes('جهاز') ||
        rawTextLower.includes('معمل')
      ) {
        category = 'equipment';
      } else if (
        rawTextLower.includes('waiting for') || 
        rawTextLower.includes('depends on') || 
        rawTextLower.includes('approval') || 
        rawTextLower.includes('review from') || 
        rawTextLower.includes('delayed by') || 
        rawTextLower.includes('waiting') ||
        rawTextLower.includes('في انتظار') ||
        rawTextLower.includes('معلق على')
      ) {
        category = 'dependency';
      } else if (
        rawTextLower.includes('bug') || 
        rawTextLower.includes('firmware') || 
        rawTextLower.includes('flash') || 
        rawTextLower.includes('code') || 
        rawTextLower.includes('crash') || 
        rawTextLower.includes('error') || 
        rawTextLower.includes('reboot') || 
        rawTextLower.includes('compiler') ||
        rawTextLower.includes('عطل') ||
        rawTextLower.includes('خطأ')
      ) {
        category = 'firmware';
      }

      // Severity Scoring
      let urgency: ExtractedBottleneck['urgency'] = 'medium';
      const criticalKeywords = ['stopped', 'critical', 'blocker', 'halted', 'broken', 'failed', 'cannot proceed', 'dead', 'blocking release', 'موقف', 'معطل', 'حرج'];
      const highKeywords = ['delayed', 'shortage', 'waiting', 'issue', 'urgent', 'problem', 'pending', 'delay', 'مشكلة', 'تأخير', 'نقص'];

      if (criticalKeywords.some(kw => rawTextLower.includes(kw))) {
        urgency = 'critical';
      } else if (highKeywords.some(kw => rawTextLower.includes(kw)) || category === 'hardware') {
        urgency = 'high';
      }

      // Check if raw text references a specific task
      const matchedTask = tasks.find(t => 
        (r.selectedTasks && r.selectedTasks.includes(t.id)) ||
        (t.title && rawTextLower.includes(t.title.toLowerCase().slice(0, 15)))
      );

      // AI/heuristic recommended action
      let recommendedAction = 'Coordinate directly with the engineer to clear external dependencies.';
      if (category === 'hardware') {
        recommendedAction = 'Check laboratory procurement stock and expedite alternate component vendor dispatch.';
      } else if (category === 'equipment') {
        recommendedAction = 'Schedule dedicated bench time or calibrate backup diagnostic instrument.';
      } else if (category === 'firmware') {
        recommendedAction = 'Pair with senior embedded engineer for JTAG trace or firmware branch review.';
      } else if (category === 'dependency') {
        recommendedAction = 'Escalate dependency with project lead to unblock milestone handoff.';
      }

      list.push({
        id: `btn-${r.id || idx}`,
        reportId: r.id,
        engineerUid: r.uid,
        engineerName: getUserName(r.uid) || r.userName || 'Engineer',
        engineerRole: getUserRole(r.uid),
        date: r.date || todayStr,
        rawText: rawBlocker,
        summary: rawBlocker.length > 120 ? `${rawBlocker.slice(0, 120)}...` : rawBlocker,
        category,
        urgency,
        impactedTask: matchedTask?.title,
        recommendedAction
      });
    });

    // Sort: Critical first, then High, then Medium, then most recent date
    const urgencyOrder = { critical: 0, high: 1, medium: 2 };
    return list.sort((a, b) => {
      if (urgencyOrder[a.urgency] !== urgencyOrder[b.urgency]) {
        return urgencyOrder[a.urgency] - urgencyOrder[b.urgency];
      }
      return b.date.localeCompare(a.date);
    });
  }, [filteredReports, tasks, getUserName, getUserRole, todayStr]);

  // 2. Overdue Tasks Tracker
  const overdueTasksList = useMemo<OverdueTaskItem[]>(() => {
    return tasks
      .filter(t => {
        if (!t.dueDate) return false;
        if (isTaskCompletedStatus(t.status)) return false;

        // Engineer filter
        if (selectedEngineerId !== 'all' && t.assignedTo !== selectedEngineerId) {
          return false;
        }

        // Compare date with today
        return t.dueDate < todayStr;
      })
      .map(t => {
        let daysOverdue = 1;
        try {
          daysOverdue = Math.max(1, differenceInDays(new Date(), parseISO(t.dueDate)));
        } catch {
          daysOverdue = 1;
        }

        // Correlate with reports mentioning this task
        const relatedReport = reports.find(r => 
          (r.selectedTasks && r.selectedTasks.includes(t.id)) ||
          (r.accomplishments && r.accomplishments.toLowerCase().includes(t.title.toLowerCase().slice(0, 15)))
        );

        return {
          id: t.id,
          title: t.title,
          assignedTo: t.assignedTo,
          engineerName: getUserName(t.assignedTo),
          dueDate: t.dueDate,
          daysOverdue,
          priority: t.priority || 'Medium',
          expectedOutput: t.expectedOutput || 'Pending deliverable specifications',
          status: t.status || 'In Progress',
          relatedReportSnippet: relatedReport ? (relatedReport.accomplishments || relatedReport.blockers) : undefined
        };
      })
      .sort((a, b) => b.daysOverdue - a.daysOverdue);
  }, [tasks, selectedEngineerId, todayStr, getUserName, reports]);

  // 3. Pending Deliverables & Missing Documents Tracker
  const pendingDeliverablesList = useMemo<PendingDeliverableItem[]>(() => {
    return tasks
      .filter(t => {
        const isDone = isTaskCompletedStatus(t.status);
        
        // Engineer filter
        if (selectedEngineerId !== 'all' && t.assignedTo !== selectedEngineerId) {
          return false;
        }

        const requiredDocs = t.requiredDocuments || [];
        const submittedDocs = t.submittedDocuments || [];
        const approval = t.approvalStatus || 'pending';

        // Include if uncompleted, or if documents are missing/pending approval
        const hasMissingDocs = requiredDocs.length > 0 && submittedDocs.length < requiredDocs.length;
        const isPendingApproval = approval !== 'approved';
        const hasExpectedOutput = Boolean(t.expectedOutput && t.expectedOutput.trim());

        return (!isDone && hasExpectedOutput) || hasMissingDocs || isPendingApproval;
      })
      .map(t => ({
        taskId: t.id,
        taskTitle: t.title,
        assignedTo: t.assignedTo,
        engineerName: getUserName(t.assignedTo),
        expectedOutput: t.expectedOutput || 'Functional milestone deliverable',
        requiredDocuments: t.requiredDocuments || [],
        submittedDocumentsCount: (t.submittedDocuments || []).length,
        approvalStatus: t.approvalStatus || 'pending',
        status: t.status || 'In Progress',
        dueDate: t.dueDate
      }))
      .sort((a, b) => {
        // Unapproved and missing docs at the top
        if (a.approvalStatus !== b.approvalStatus) {
          return a.approvalStatus === 'pending' ? -1 : 1;
        }
        return (a.dueDate || '').localeCompare(b.dueDate || '');
      });
  }, [tasks, selectedEngineerId, getUserName]);

  // Filter items by search query
  const searchedBottlenecks = useMemo(() => {
    if (!searchQuery.trim()) return extractedBottlenecks;
    const q = searchQuery.toLowerCase();
    return extractedBottlenecks.filter(b => 
      b.rawText.toLowerCase().includes(q) ||
      b.engineerName.toLowerCase().includes(q) ||
      b.category.toLowerCase().includes(q) ||
      b.urgency.toLowerCase().includes(q)
    );
  }, [extractedBottlenecks, searchQuery]);

  const searchedOverdueTasks = useMemo(() => {
    if (!searchQuery.trim()) return overdueTasksList;
    const q = searchQuery.toLowerCase();
    return overdueTasksList.filter(t => 
      t.title.toLowerCase().includes(q) ||
      t.engineerName.toLowerCase().includes(q) ||
      t.expectedOutput.toLowerCase().includes(q) ||
      t.priority.toLowerCase().includes(q)
    );
  }, [overdueTasksList, searchQuery]);

  const searchedDeliverables = useMemo(() => {
    if (!searchQuery.trim()) return pendingDeliverablesList;
    const q = searchQuery.toLowerCase();
    return pendingDeliverablesList.filter(d => 
      d.taskTitle.toLowerCase().includes(q) ||
      d.engineerName.toLowerCase().includes(q) ||
      d.expectedOutput.toLowerCase().includes(q)
    );
  }, [pendingDeliverablesList, searchQuery]);

  // Compute Overall Health
  useEffect(() => {
    const criticalCount = extractedBottlenecks.filter(b => b.urgency === 'critical').length;
    const overdueCount = overdueTasksList.length;

    if (criticalCount > 1 || overdueCount > 5) {
      setAiHealthRating('Critical');
    } else if (criticalCount > 0 || overdueCount > 0 || extractedBottlenecks.length > 2) {
      setAiHealthRating('Caution');
    } else {
      setAiHealthRating('Optimal');
    }
  }, [extractedBottlenecks, overdueTasksList]);

  // Trigger Deep NLP Synthesis via Gemini 3.8 Flash
  const handleRunDeepNlpAnalysis = async () => {
    setIsAnalyzing(true);
    try {
      const ai = getGeminiClient();

      // Formulate compact payload for NLP analysis
      const bottleneckPayload = extractedBottlenecks.slice(0, 8).map(b => ({
        engineer: b.engineerName,
        role: b.engineerRole,
        urgency: b.urgency,
        category: b.category,
        blockerText: b.rawText,
        date: b.date
      }));

      const overduePayload = overdueTasksList.slice(0, 8).map(t => ({
        task: t.title,
        engineer: t.engineerName,
        daysOverdue: t.daysOverdue,
        priority: t.priority
      }));

      const deliverablesPayload = pendingDeliverablesList.slice(0, 8).map(d => ({
        task: d.taskTitle,
        engineer: d.engineerName,
        expectedOutput: d.expectedOutput,
        approvalStatus: d.approvalStatus
      }));

      const prompt = `You are the Lead Operations & Engineering Intelligence Officer at Smart Pyramids Hardware Laboratory.
Perform a high-level Natural Language Processing (NLP) synthesis on the following extracted laboratory telemetry:

1. Bottlenecks & Roadblocks Reported:
${JSON.stringify(bottleneckPayload, null, 2)}

2. Overdue Engineering Tasks:
${JSON.stringify(overduePayload, null, 2)}

3. Pending Deliverables & Required Documents:
${JSON.stringify(deliverablesPayload, null, 2)}

Please write an executive, highly actionable summary in clean English Markdown (around 3 to 4 short paragraphs) adhering to:
- **Core Diagnosis**: State the single most critical root obstacle currently dragging lab velocity (e.g., supplier parts, testing bench bottlenecks, inter-team handoffs).
- **Overdue Impact**: Directly correlate why the overdue tasks are slipping based on report blockers.
- **Pending Deliverables Risk**: Highlight 2 specific deliverables most in jeopardy of missing production release gates.
- **Immediate Executive Directive**: Provide 2 crisp, numbered prescriptive action items for leadership to unblock the team immediately today.
Do not use conversational fluff. Be authoritative, quantitative, and concise.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt
      });

      const responseText = response.text || 'NLP operational analysis complete.';
      setAiExecutiveBrief(responseText);
      setLastAnalyzedAt(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }));
      toast.success('Deep NLP summary synthesized successfully!');
    } catch (err: any) {
      console.error('NLP analysis error:', err);
      toast.error('Failed to run AI NLP synthesis: ' + (err?.message || 'Check connection'));
      // Fallback deterministic synthesis
      setAiExecutiveBrief(
        `**Laboratory Operational Diagnosis**\n\nThe engineering team currently has **${extractedBottlenecks.length} active roadblocks** and **${overdueTasksList.length} overdue tasks** across active hardware phases.\n\n` +
        `• **Key Bottlenecks**: ${extractedBottlenecks.slice(0, 2).map(b => `${b.engineerName} reported: "${b.summary}"`).join('; ') || 'No critical roadblocks reported.'}\n` +
        `• **Overdue Milestones**: ${overdueTasksList.slice(0, 2).map(t => `"${t.title}" (${t.daysOverdue} days late, assigned to ${t.engineerName})`).join('; ') || 'All tasks are on track.'}\n` +
        `• **Immediate Action**: Expedite component verification and verify pending output documents in the Deliverables Matrix.`
      );
      setLastAnalyzedAt(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }));
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Copy Executive Brief to Clipboard
  const handleCopyBrief = () => {
    const briefContent = aiExecutiveBrief || 
      `Smart Pyramids Lab Executive Telemetry Summary (${todayStr})\n` +
      `• Active Urgent Bottlenecks: ${extractedBottlenecks.length}\n` +
      `• Overdue Engineering Tasks: ${overdueTasksList.length}\n` +
      `• Pending Deliverables: ${pendingDeliverablesList.length}\n\n` +
      `Top Roadblocks:\n` +
      extractedBottlenecks.slice(0, 3).map(b => `- [${b.urgency.toUpperCase()}] ${b.engineerName}: ${b.rawText}`).join('\n') +
      `\n\nTop Overdue Tasks:\n` +
      overdueTasksList.slice(0, 3).map(t => `- ${t.title} (${t.daysOverdue} days overdue, ${t.engineerName})`).join('\n');

    navigator.clipboard.writeText(briefContent);
    setCopiedBrief(true);
    toast.success('Executive brief copied to clipboard');
    setTimeout(() => setCopiedBrief(false), 2000);
  };

  const toggleAcknowledge = (id: string) => {
    setAcknowledgedBottlenecks(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden transition-all duration-200">
      {/* Top Banner & KPI Bar */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0 shadow-inner">
              <Zap className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="text-lg font-bold font-display tracking-tight text-white">
                  {(isAdmin || canViewAllReports) ? 'Operational NLP Intelligence Radar' : 'My Workload & Roadblocks Radar'}
                </h3>
                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                  aiHealthRating === 'Critical' 
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' 
                    : aiHealthRating === 'Caution' 
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' 
                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                }`}>
                  <Shield className="w-3 h-3" />
                  <span>{(isAdmin || canViewAllReports) ? `Lab Health: ${aiHealthRating}` : `Status: ${aiHealthRating}`}</span>
                </span>
                {(isAdmin || canViewAllReports) && (
                  <span className="text-[11px] text-slate-400 font-mono hidden sm:inline">
                    Gemini 3.8 Flash NLP
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
                {(isAdmin || canViewAllReports) 
                  ? 'Automated NLP synthesis analyzing engineering daily reports, open task schedules, and milestone deliverable outputs.'
                  : 'Personal overview of your assigned tasks, logged roadblocks, and pending milestone deliverables.'}
              </p>
            </div>
          </div>

          {/* Quick Metrics Badges & Expand Button */}
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            <button
              onClick={() => { setActiveSubTab('bottlenecks'); setIsExpanded(true); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                activeSubTab === 'bottlenecks' && isExpanded 
                  ? 'bg-rose-500 text-white shadow-sm shadow-rose-900/40' 
                  : 'bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10'
              }`}
            >
              <Flame className="w-3.5 h-3.5 text-rose-400" />
              <span>{extractedBottlenecks.length} Bottlenecks</span>
            </button>

            <button
              onClick={() => { setActiveSubTab('overdue'); setIsExpanded(true); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                activeSubTab === 'overdue' && isExpanded 
                  ? 'bg-amber-500 text-slate-950 shadow-sm shadow-amber-900/40' 
                  : 'bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-amber-300" />
              <span>{overdueTasksList.length} Overdue</span>
            </button>

            <button
              onClick={() => { setActiveSubTab('deliverables'); setIsExpanded(true); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                activeSubTab === 'deliverables' && isExpanded 
                  ? 'bg-indigo-500 text-white shadow-sm shadow-indigo-900/40' 
                  : 'bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5 text-indigo-300" />
              <span>{pendingDeliverablesList.length} Pending Outputs</span>
            </button>

            {/* Collapse / Expand Toggle */}
            <button
              onClick={() => setIsExpanded(!isExpanded)}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer border border-white/10 ml-1"
              title={isExpanded ? 'Collapse Summary Panel' : 'Expand Summary Panel'}
            >
              {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25 }}
            className="p-5 sm:p-6 space-y-5"
          >
            {/* Filter Toolbar & Deep AI Action */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              {/* Left: Sub-tab Switchers */}
              <div className="flex p-1 bg-slate-100 rounded-2xl w-full md:w-auto">
                <button
                  onClick={() => setActiveSubTab('bottlenecks')}
                  className={`flex-1 md:flex-none px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    activeSubTab === 'bottlenecks' 
                      ? 'bg-white text-slate-900 shadow-xs' 
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5 text-rose-500" />
                  <span>Urgent Bottlenecks ({extractedBottlenecks.length})</span>
                </button>
                <button
                  onClick={() => setActiveSubTab('overdue')}
                  className={`flex-1 md:flex-none px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    activeSubTab === 'overdue' 
                      ? 'bg-white text-slate-900 shadow-xs' 
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5 text-amber-500" />
                  <span>Overdue Tasks ({overdueTasksList.length})</span>
                </button>
                <button
                  onClick={() => setActiveSubTab('deliverables')}
                  className={`flex-1 md:flex-none px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                    activeSubTab === 'deliverables' 
                      ? 'bg-white text-slate-900 shadow-xs' 
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Pending Deliverables ({pendingDeliverablesList.length})</span>
                </button>
              </div>

              {/* Right: Filters & AI Action */}
              <div className="flex items-center gap-2.5 flex-wrap">
                {/* Time Range Filter */}
                <select
                  value={timeFilter}
                  onChange={(e) => setTimeFilter(e.target.value as any)}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-700 focus:outline-hidden focus:border-indigo-500 cursor-pointer"
                >
                  <option value="today">Today's Reports</option>
                  <option value="3days">Last 3 Days</option>
                  <option value="7days">Last 7 Days</option>
                  <option value="all">All Available</option>
                </select>

                {/* Engineer Filter (Available only to Admins/Managers) */}
                {canViewAllReports ? (
                  <select
                    value={selectedEngineerId}
                    onChange={(e) => setSelectedEngineerId(e.target.value)}
                    className="px-3 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-xl text-slate-700 focus:outline-hidden focus:border-indigo-500 cursor-pointer max-w-[150px] truncate"
                  >
                    <option value="all">All Engineers</option>
                    {allReportEmployees.map(u => (
                      <option key={u.uid || u.id} value={u.uid || u.id}>
                        {u.name || u.email}{u.isDeleted ? ' (Former)' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="px-3 py-1.5 text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60 rounded-xl">
                    My Tasks & Roadblocks
                  </span>
                )}

                {/* Search Input (Admins Only) */}
                {(isAdmin || canViewAllReports) && (
                  <div className="relative">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter insights..."
                      className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 w-36 sm:w-44"
                    />
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  </div>
                )}

                {/* Deep NLP Synthesis Trigger (Admins Only) */}
                {(isAdmin || canViewAllReports) && (
                  <button
                    onClick={handleRunDeepNlpAnalysis}
                    disabled={isAnalyzing}
                    className="px-3.5 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Run Google Gemini 3.8 Flash to synthesize multi-report correlations and executive remedies"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${isAnalyzing ? 'animate-spin' : 'text-amber-300'}`} />
                    <span>{isAnalyzing ? 'Synthesizing...' : 'Run Deep NLP'}</span>
                  </button>
                )}

                {/* Copy Brief (Admins Only) */}
                {(isAdmin || canViewAllReports) && (
                  <button
                    onClick={handleCopyBrief}
                    className="p-2 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all cursor-pointer border border-slate-200/60"
                    title="Copy Executive Brief"
                  >
                    {copiedBrief ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            </div>

            {/* AI Synthesized Executive Brief (Only shown to Admins) */}
            {(isAdmin || canViewAllReports) && aiExecutiveBrief && (
              <div className="p-4 rounded-2xl bg-gradient-to-r from-indigo-50/70 via-slate-50 to-indigo-50/40 border border-indigo-100 text-slate-800 space-y-2 relative">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="p-1.5 bg-indigo-600 text-white rounded-lg shadow-xs">
                      <Sparkles className="w-3.5 h-3.5" />
                    </span>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-950 font-display">
                      Executive NLP Synthesis & Cross-Correlation
                    </h4>
                  </div>
                  {lastAnalyzedAt && (
                    <span className="text-[11px] text-slate-400 font-mono">
                      Generated at {lastAnalyzedAt}
                    </span>
                  )}
                </div>
                <div className="text-xs leading-relaxed text-slate-700 space-y-2 prose prose-xs max-w-none prose-p:my-1 prose-headings:my-1.5 font-medium">
                  {aiExecutiveBrief.split('\n\n').map((paragraph, pIdx) => (
                    <p key={pIdx}>{paragraph}</p>
                  ))}
                </div>
              </div>
            )}

            {/* TAB CONTENT 1: URGENT BOTTLENECKS */}
            {activeSubTab === 'bottlenecks' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    Showing <strong>{searchedBottlenecks.length}</strong> roadblocks extracted from daily logs
                  </span>
                  <span className="text-[11px]">
                    Classified via semantic keyword heuristics
                  </span>
                </div>

                {searchedBottlenecks.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                    <p className="text-sm font-bold text-slate-800">Zero Urgent Bottlenecks Detected</p>
                    <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                      Engineers have reported clear progress with no blocking obstacles across the selected time filter.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {searchedBottlenecks.map((btn) => {
                      const isAck = acknowledgedBottlenecks.has(btn.id);

                      return (
                        <div 
                          key={btn.id}
                          className={`p-4 rounded-2xl border transition-all space-y-3 flex flex-col justify-between ${
                            btn.urgency === 'critical'
                              ? 'bg-rose-50/30 border-rose-200/80 shadow-2xs'
                              : btn.urgency === 'high'
                              ? 'bg-amber-50/20 border-amber-200/80 shadow-2xs'
                              : 'bg-white border-slate-200/80 shadow-2xs'
                          } ${isAck ? 'opacity-60 bg-slate-50 border-slate-200' : ''}`}
                        >
                          <div className="space-y-2">
                            {/* Card Header: Urgency & Category */}
                            <div className="flex items-center justify-between gap-2">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                btn.urgency === 'critical'
                                  ? 'bg-rose-600 text-white'
                                  : btn.urgency === 'high'
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-slate-200 text-slate-700'
                              }`}>
                                {btn.urgency}
                              </span>

                              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider bg-slate-100 px-2 py-0.5 rounded-md">
                                {btn.category}
                              </span>
                            </div>

                            {/* Raw Blocker Quote */}
                            <blockquote className="text-xs font-semibold text-slate-900 border-l-2 border-indigo-500 pl-2.5 py-0.5 italic leading-relaxed">
                              "{btn.rawText}"
                            </blockquote>

                            {/* AI Recommended Mitigation */}
                            <div className="text-[11px] text-slate-600 bg-slate-50/80 p-2.5 rounded-xl border border-slate-100 space-y-1">
                              <span className="font-bold text-slate-700 flex items-center gap-1 text-[10px] uppercase tracking-wider">
                                <Sparkles className="w-3 h-3 text-indigo-500" />
                                Recommended Action:
                              </span>
                              <p className="leading-normal">{btn.recommendedAction}</p>
                            </div>
                          </div>

                          {/* Footer: Engineer & Action */}
                          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                            <div>
                              <button
                                onClick={() => onSelectEngineer && onSelectEngineer(btn.engineerUid)}
                                className="font-bold text-slate-800 hover:text-indigo-600 hover:underline transition-colors block text-left"
                              >
                                {btn.engineerName}
                              </button>
                              <span className="text-[10px] text-slate-400 font-mono">
                                {btn.date}
                              </span>
                            </div>

                            <button
                              onClick={() => toggleAcknowledge(btn.id)}
                              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                                isAck 
                                  ? 'bg-emerald-100 text-emerald-800' 
                                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                              }`}
                            >
                              {isAck ? 'Acknowledged' : 'Mark Ack'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB CONTENT 2: OVERDUE TASKS */}
            {activeSubTab === 'overdue' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    Showing <strong>{searchedOverdueTasks.length}</strong> tasks past due date
                  </span>
                  <span className="text-[11px]">
                    Chronological schedule latency tracker
                  </span>
                </div>

                {searchedOverdueTasks.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                    <p className="text-sm font-bold text-slate-800">No Overdue Tasks</p>
                    <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                      All laboratory hardware tasks are currently within scheduled delivery windows.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-4">Task Name & Expected Output</th>
                          <th className="py-3 px-4">Assigned Engineer</th>
                          <th className="py-3 px-4">Priority</th>
                          <th className="py-3 px-4">Due Date</th>
                          <th className="py-3 px-4 text-rose-600">Days Overdue</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {searchedOverdueTasks.map((t) => (
                          <tr key={t.id} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="font-bold text-slate-900">{t.title}</div>
                              <div className="text-[11px] text-slate-500 truncate max-w-xs mt-0.5">
                                {t.expectedOutput}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 font-semibold text-slate-700">
                              {t.engineerName}
                            </td>
                            <td className="py-3.5 px-4">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                t.priority === 'High' 
                                  ? 'bg-rose-100 text-rose-800' 
                                  : t.priority === 'Medium'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}>
                                {t.priority}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-slate-600">
                              {t.dueDate}
                            </td>
                            <td className="py-3.5 px-4 font-mono font-bold text-rose-600 tabular-nums">
                              +{t.daysOverdue} days
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <button
                                onClick={() => {
                                  if (onSelectTask) onSelectTask(t.id);
                                  if (onSwitchTab) onSwitchTab('deliverables');
                                }}
                                className="px-2.5 py-1 text-[11px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer"
                              >
                                <span>Inspect</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB CONTENT 3: PENDING DELIVERABLES */}
            {activeSubTab === 'deliverables' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    Showing <strong>{searchedDeliverables.length}</strong> pending engineering outputs & documents
                  </span>
                  <button
                    onClick={() => onSwitchTab && onSwitchTab('deliverables')}
                    className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <span>Open Deliverables Matrix</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>

                {searchedDeliverables.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                    <p className="text-sm font-bold text-slate-800">All Deliverables Approved & Complete</p>
                    <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                      All required technical document outputs for active phases have been reviewed and approved.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {searchedDeliverables.map((d) => (
                      <div 
                        key={d.taskId}
                        className="p-4 rounded-2xl border border-slate-200 bg-white shadow-2xs space-y-3 flex flex-col justify-between"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              d.approvalStatus === 'approved' 
                                ? 'bg-emerald-100 text-emerald-800' 
                                : d.approvalStatus === 'needs_revision'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}>
                              Status: {d.approvalStatus}
                            </span>

                            {d.dueDate && (
                              <span className="text-[10px] text-slate-400 font-mono">
                                Due: {d.dueDate}
                              </span>
                            )}
                          </div>

                          <div className="font-bold text-xs text-slate-900 leading-tight">
                            {d.taskTitle}
                          </div>

                          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-[11px] text-slate-600 space-y-1">
                            <span className="font-bold text-slate-700 block text-[10px] uppercase tracking-wider">
                              Required Output:
                            </span>
                            <p className="leading-normal">{d.expectedOutput}</p>
                          </div>

                          {d.requiredDocuments.length > 0 && (
                            <div className="text-[10px] text-slate-500 space-y-1">
                              <span className="font-semibold block">Required Documentation:</span>
                              <div className="flex flex-wrap gap-1">
                                {d.requiredDocuments.map((docName, dIdx) => (
                                  <span key={dIdx} className="px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded text-[10px] flex items-center gap-1">
                                    <FileText className="w-2.5 h-2.5 text-slate-400" />
                                    <span>{docName}</span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-700">
                            {d.engineerName}
                          </span>

                          <button
                            onClick={() => {
                              if (onSelectTask) onSelectTask(d.taskId);
                              if (onSwitchTab) onSwitchTab('deliverables');
                            }}
                            className="font-bold text-indigo-600 hover:underline flex items-center gap-1 cursor-pointer"
                          >
                            <span>Matrix View</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
