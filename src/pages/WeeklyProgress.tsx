import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, onSnapshot, doc, updateDoc, where, orderBy } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, logActivity } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import { 
  format, startOfWeek, endOfWeek, eachDayOfInterval, addDays, subWeeks, parseISO, isWithinInterval, startOfDay 
} from 'date-fns';
import { 
  Calendar, Clock, AlertCircle, CheckCircle2, Star, ChevronDown, ChevronUp, ChevronRight, Sparkles,
  RefreshCw, ClipboardCheck, ArrowRight, User, Trash2, Shield, Info, MoreHorizontal, BookOpen,
  Check, X, Award, HelpCircle, MessageSquare, Plus, FileText, BarChart3, Users, ThumbsUp, Send, Copy
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, LineChart, Line, Cell
} from 'recharts';
import { getGeminiClient } from '../lib/gemini';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { toast } from 'react-hot-toast';
import { buildAllReportEmployees } from '../utils/userHelpers';



interface WeekOption {
  start: Date;
  end: Date;
  label: string;
  yearWeekKey: string; // e.g. "2026-W24"
}

export default function WeeklyProgress({ embedded = false }: { embedded?: boolean }) {
  const { profile, isAdmin } = useAuth();
  
  // Real datasets (shared via AppDataContext)
  const { dailyReports: reports, tasks, users, products } = useAppData();
  
  // States
  const [selectedWeekIdx, setSelectedWeekIdx] = useState<number>(0);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [weeklySummary, setWeeklySummary] = useState<string | null>(null);
  
  // Modal detail review state
  const [selectedReportForModal, setSelectedReportForModal] = useState<any | null>(null);
  
  // Feedback comment and score inputs
  const [managerRatingInputs, setManagerRatingInputs] = useState<Record<string, number>>({});
  const [feedbackInputs, setFeedbackInputs] = useState<Record<string, string>>({});
  const [submittingFeedback, setSubmittingFeedback] = useState<Record<string, boolean>>({});

  // Expanded card section tracking
  const [expandedUsers, setExpandedUsers] = useState<Record<string, boolean>>({});
  
  // Tab layout
  const [activeSubTab, setActiveSubTab] = useState<'matrix' | 'feed' | 'ai-retro'>('matrix');

  // Generate list of the last 8 weeks for selection (starting from Mon to Sun)
  const weekOptions = useMemo<WeekOption[]>(() => {
    const list: WeekOption[] = [];
    const today = new Date();
    
    for (let i = 0; i < 8; i++) {
      const targetDate = subWeeks(today, i);
      // Start of week (Monday = 1)
      const weekStart = startOfWeek(targetDate, { weekStartsOn: 1 });
      const weekEnd = endOfWeek(targetDate, { weekStartsOn: 1 });
      
      const formattedStart = format(weekStart, 'MMM dd');
      const formattedEnd = format(weekEnd, 'MMM dd, yyyy');
      const currentLabel = i === 0 ? ' (Current)' : i === 1 ? ' (Last Week)' : '';
      
      const year = format(weekStart, 'yyyy');
      const weekNumber = format(weekStart, 'I'); // ISO Week number
      
      list.push({
        start: weekStart,
        end: weekEnd,
        label: `${formattedStart} - ${formattedEnd}${currentLabel}`,
        yearWeekKey: `${year}-W${weekNumber}`
      });
    }
    return list;
  }, []);

  const selectedWeek = weekOptions[selectedWeekIdx] || weekOptions[0];



  // Compute days of interest for specified week
  const weekDays = useMemo(() => {
    return eachDayOfInterval({
      start: selectedWeek.start,
      end: selectedWeek.end
    });
  }, [selectedWeek]);

  // Filter daily reports strictly belonging to currently selected week interval
  const thisWeekReports = useMemo(() => {
    return reports.filter(r => {
      if (!r.date) return false;
      try {
        const d = parseISO(r.date);
        return d >= startOfDay(selectedWeek.start) && d <= endOfWeek(selectedWeek.end, { weekStartsOn: 1 });
      } catch (e) {
        return false;
      }
    });
  }, [reports, selectedWeek]);

  // Group reports by user ID for this week
  const reportsByMember = useMemo(() => {
    const map: Record<string, any[]> = {};
    thisWeekReports.forEach(r => {
      if (!map[r.uid]) {
        map[r.uid] = [];
      }
      map[r.uid].push(r);
    });
    // Sort items inside by date
    Object.keys(map).forEach(uid => {
      map[uid].sort((a, b) => a.date.localeCompare(b.date));
    });
    return map;
  }, [thisWeekReports]);

  // Aggregate Metrics & Key Performance Indicators
  const metrics = useMemo(() => {
    const totalHours = thisWeekReports.reduce((acc, r) => acc + (Number(r.hoursWorked) || 0), 0);
    const validConfidences = thisWeekReports.filter(r => r.confidenceScore !== undefined && r.confidenceScore > 0);
    const averageConfidence = validConfidences.length 
      ? (validConfidences.reduce((acc, r) => acc + r.confidenceScore, 0) / validConfidences.length).toFixed(1)
      : 'N/A';
    
    // Count active blockers reported (non-empty block lines)
    const activeBlockers = thisWeekReports.filter(r => r.blockers && r.blockers.trim().toLowerCase() !== 'none').length;
    
    // Checked-in ratio: users that logged at least once this week
    const reportingActiveUsersCount = Object.keys(reportsByMember).length;
    const totalTeamCount = users.filter(u => u.role !== 'admin').length || users.length || 1;
    const complianceRate = Math.round((reportingActiveUsersCount / (totalTeamCount || 1)) * 100);

    return {
      totalHours,
      averageConfidence,
      activeBlockers,
      complianceRate,
      submissionsCount: thisWeekReports.length,
      reportingActiveUsersCount,
      totalTeamCount
    };
  }, [thisWeekReports, reportsByMember, users]);

  // Task metrics completed or ongoing this week
  const weeklyTaskStats = useMemo(() => {
    const completedThisWeek = tasks.filter(t => t.status === 'Completed').length; // simple approximation based on overall datasets
    const inProgress = tasks.filter(t => t.status === 'In Progress').length;
    const pending = tasks.filter(t => t.status === 'Pending').length;

    return {
      completed: completedThisWeek,
      inProgress,
      pending,
      total: tasks.length
    };
  }, [tasks]);

  // Combine active users plus any deleted/former employees who submitted reports this week
  const allWeeklyEmployees = useMemo(
    () => buildAllReportEmployees(users, thisWeekReports),
    [users, thisWeekReports]
  );

  // Matrix Submission mapping
  const submissionsMatrix = useMemo(() => {
    return allWeeklyEmployees.map(user => {
      const userReports = reportsByMember[user.uid] || [];
      const dayStatuses = weekDays.map(day => {
        const dayStr = format(day, 'yyyy-MM-dd');
        const reportFound = userReports.find(r => r.date === dayStr);
        return {
          day,
          dayStr,
          hasReport: !!reportFound,
          report: reportFound || null
        };
      });

      const totalWorkedHrs = userReports.reduce((currSum, r) => currSum + (Number(r.hoursWorked) || 0), 0);
      const avgConf = userReports.length
        ? (userReports.reduce((currSum, r) => currSum + (Number(r.confidenceScore) || 3), 0) / userReports.length).toFixed(1)
        : 'N/A';

      return {
        user,
        days: dayStatuses,
        totalHours: totalWorkedHrs,
        avgConfidence: avgConf,
        logsCount: userReports.length
      };
    }).sort((a, b) => b.totalHours - a.totalHours);
  }, [allWeeklyEmployees, weekDays, reportsByMember]);

  // Charting dynamic stats metrics for the selected week index
  const chartData = useMemo(() => {
    return weekDays.map(day => {
      const dayStr = format(day, 'yyyy-MM-dd');
      const dayLabel = format(day, 'EEE dd');
      const dayReports = thisWeekReports.filter(r => r.date === dayStr);
      
      const totalHours = dayReports.reduce((sum, r) => sum + (Number(r.hoursWorked) || 0), 0);
      const avgConf = dayReports.length
        ? dayReports.reduce((sum, r) => sum + (Number(r.confidenceScore) || 3), 0) / dayReports.length
        : 0;

      return {
        name: dayLabel,
        'Hours Logged': totalHours,
        'Avg Confidence': parseFloat(avgConf.toFixed(1))
      };
    });
  }, [weekDays, thisWeekReports]);

  // Handle Review Rating & Scores Save
  const handleReviewSubmit = async (reportId: string) => {
    const rating = managerRatingInputs[reportId];
    const comment = feedbackInputs[reportId];

    if (rating === undefined && !comment?.trim()) {
      toast.error('Please enter a feedback comment or select a score.');
      return;
    }

    setSubmittingFeedback(prev => ({ ...prev, [reportId]: true }));
    try {
      const reportRef = doc(db, 'dailyReports', reportId);
      const updatePayload: Record<string, any> = {
        reviewStatus: 'Approved',
        updatedAt: new Date().toISOString()
      };

      if (rating !== undefined) {
        updatePayload.managerScore = rating;
      }

      if (comment?.trim()) {
        const commentObj = {
          id: Date.now().toString(),
          text: comment.trim(),
          uid: profile?.uid || 'manager',
          name: profile?.name || 'Manager',
          createdAt: new Date().toISOString()
        };
        
        // Find existing comments
        const targetReport = thisWeekReports.find(r => r.id === reportId);
        const currentComments = targetReport?.comments || [];
        updatePayload.comments = [...currentComments, commentObj];
      }

      await updateDoc(reportRef, updatePayload);
      
      // Log governance audit action
      await logActivity(
        'report_reviewed',
        `reviewed daily report for ID ${reportId} with score/comment feedback`,
        reportId,
        'Review Update',
        { name: profile?.name || 'Admin', role: profile?.role || 'admin', uid: profile?.uid }
      );

      // Clear inputs
      setFeedbackInputs(prev => ({ ...prev, [reportId]: '' }));
      toast.success('Governance feedback saved successfully!');
    } catch (error) {
      console.error('Failed to submit report feedback:', error);
      toast.error('Permission denied or network failure.');
    } finally {
      setSubmittingFeedback(prev => ({ ...prev, [reportId]: false }));
    }
  };

  // Generate Weekly Summary AI (Gemini Flash)
  const handleGenerateAIWeeklySummary = async () => {
    if (thisWeekReports.length === 0) {
      toast.error('There are no reporting updates for this week yet to summarize.');
      return;
    }

    setGeneratingSummary(true);
    setWeeklySummary(null);

    try {
      // Gather relevant structured context text
      const quantitativeFacts = {
        weekLabel: selectedWeek.label,
        totalHoursLogged: metrics.totalHours,
        totalReportsSubmitted: metrics.submissionsCount,
        averageConfidence: metrics.averageConfidence,
        reportingSubmissionsRatio: `${metrics.reportingActiveUsersCount} of ${metrics.totalTeamCount} engineers active`,
        pendingTasksCount: weeklyTaskStats.pending,
        inProgressTasksCount: weeklyTaskStats.inProgress,
        completedTasksCount: weeklyTaskStats.completed
      };

      const qualitativeLogs = thisWeekReports.map(r => {
        const member = users.find(u => u.uid === r.uid || u.id === r.uid);
        const name = member ? (member.name || member.email || 'Unknown Staff') : 'Unknown Staff';
        const role = member?.role ? ` (${member.role})` : '';
        return {
          engineer: `${name}${role}`,
          date: r.date,
          hours: r.hoursWorked,
          accomplishments: r.accomplishments,
          blockers: r.blockers,
          goals: r.tomorrowGoals || 'Not specified'
        };
      });

      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are an elite, world-class Technical COO and Engineering Director auditing high-intensity R&D work logs.
Assemble a high-fidelity Weekly Team Progress and Audit Retrospective for our Smart Pyramids engineering roster.

Selected Week: ${quantitativeFacts.weekLabel}
Corporate Statistical Overview: ${JSON.stringify(quantitativeFacts, null, 2)}
Consolidated Daily Logs: ${JSON.stringify(qualitativeLogs, null, 2)}

Structure your comprehensive output beautifully inside these classified corporate audit sections in Standard Markdown:

1. 🏢 **EXECUTIVE SUMMARY & ENGINEERING MOMENTUM**:
   - Deliver a boardroom-ready executive synthesis of the week's output. Address overall team agility, core R&D velocity, and a clear rating (Scale: Critical / Caution / Healthy / Elite) based on reported accomplishments and blockers.

2. 📈 **TEAM DIVISIONAL STATS MATRIX**:
   - Design a neat, high-contrast Markdown table displaying engineers, total logged hours, and average confidence levels. Highlight high-performing areas and drop-offs.

3. 🔬 **DIVISION-BY-DIVISION BREAKTHROUGHS**:
   - Synthesize major accomplishments worked on grouped logical roles (Admin, Hardware, Firmware, Cloud). Call out specifically named engineers (e.g. "Jane Doe") and translate their logs to clean technical summaries of breakthroughs achieved.

4. ⚠️ **UNRESOLVED ROADBLOCKS & SYSTEM RISK AUDIT**:
   - Consolidate all reported blockers. Group by critical material, engineering dependency, or software bottleneck.
   - For every bottleneck, offer a practical, professional technical recommendation (Proactive Mitigations) to de-risk the roadmap.

5. ⚡ **STRATEGIC COMMAND ROADMAP FOR NEXT WEEK**:
   - Present tactical suggestions, resource realignment, or immediate actions for management to optimize output next week.

6. ✍️ **OFFICIAL GOVERNANCE PROTOCOL CHECKLIST**:
   - End with signature lines for leadership sign-off and approval status verification notes.

Be extremely dense with actual details. Maintain professional corporate gravitas throughout. Do not invent mock names; use ONLY the real metadata provided.`,
        config: {
          systemInstruction: "You are an automated corporate-level governance evaluator producing authoritative, beautifully written, and deeply analytical Weekly Team Progress Audits."
        }
      });

      setWeeklySummary(response.text || 'Failed to trigger summary synthesis.');
      toast.success('Weekly AI Retrospective synthesized successfully!');
      
      // Log summary action
      if (profile) {
        logActivity(
          'weekly_summary_generated',
          `synthesized AI Weekly Progress summary report for ${selectedWeek.label}`,
          selectedWeek.yearWeekKey,
          'Weekly Summary Report',
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(err => console.error(err));
      }
    } catch (error) {
      console.error('AI Weekly Summary Error:', error);
      toast.error('Failed to communicate with Gemini Operational Intelligence.');
    } finally {
      setGeneratingSummary(false);
    }
  };

  const copySummaryToClipboard = () => {
    if (!weeklySummary) return;
    navigator.clipboard.writeText(weeklySummary);
    toast.success('Retrospective copied to clipboard!');
  };

  const toggleUserExpansion = (uid: string) => {
    setExpandedUsers(prev => ({ ...prev, [uid]: !prev[uid] }));
  };

  return (
    <div className={embedded ? "space-y-8 animate-fade-in relative z-10 w-full h-full" : "space-y-8 animate-fade-in relative z-10 w-full max-w-7xl mx-auto h-full"}>
      {/* Upper Navigation Title & Week Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 bg-white p-8 rounded-[2.5rem] border border-slate-100 shadow-sm">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-3">
            <ClipboardCheck className="h-8.5 w-8.5 text-slate-800" />
            <span>Weekly Team Progress</span>
          </h1>
          <p className="text-slate-500 font-medium text-sm mt-1">
            Consolidated engineering timelines, submission matrix tracking, peer scores, and AI retrospectives.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Calendar className="h-5 w-5 text-slate-400" />
          <div className="relative">
            <select
              value={selectedWeekIdx}
              onChange={(e) => {
                setSelectedWeekIdx(Number(e.target.value));
                setWeeklySummary(null); // Reset retrospective on week change
              }}
              className="appearance-none bg-slate-50 border border-slate-100 text-slate-900 font-bold text-sm rounded-2xl py-3 pl-5 pr-12 focus:outline-none focus:ring-2 focus:ring-slate-800 focus:bg-white transition-all cursor-pointer shadow-sm"
            >
              {weekOptions.map((item, idx) => (
                <option key={idx} value={idx}>
                  {item.label}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 h-4.5 w-4.5 text-slate-500 pointer-events-none" />
          </div>
        </div>
      </div>

      {/* Aggregate KPI Stats Banner */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
        <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-5 hover:border-slate-300 transition-colors">
          <div className="bg-slate-50 p-4 rounded-2xl text-slate-800">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">Logged Output</span>
            <span className="text-2xl font-black text-slate-900 block">{metrics.totalHours} hrs</span>
            <span className="text-[10px] text-slate-400 font-bold block mt-0.5">Across {metrics.submissionsCount} daily updates</span>
          </div>
        </div>

        <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-5 hover:border-slate-300 transition-colors">
          <div className="bg-emerald-50 p-4 rounded-2xl text-emerald-600">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">Compliance Index</span>
            <span className="text-2xl font-black text-slate-900 block">{metrics.complianceRate}%</span>
            <span className="text-[10px] text-slate-400 font-bold block mt-0.5">{metrics.reportingActiveUsersCount} of {metrics.totalTeamCount} active users</span>
          </div>
        </div>

        <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-5 hover:border-slate-300 transition-colors">
          <div className="bg-amber-50 p-4 rounded-2xl text-amber-600">
            <Star className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">Confidence Average</span>
            <span className="text-2xl font-black text-slate-900 block">{metrics.averageConfidence} / 5</span>
            <span className="text-[10px] text-slate-400 font-bold block mt-0.5">Aggregated weekly index rating</span>
          </div>
        </div>

        <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm flex items-center gap-5 hover:border-slate-300 transition-colors">
          <div className="bg-rose-50 p-4 rounded-2xl text-rose-600">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">Active Blockers</span>
            <span className="text-2xl font-black text-slate-900 block">{metrics.activeBlockers} Roadblocks</span>
            <span className="text-[10px] text-slate-400 font-bold block mt-0.5">High risk blockers identified</span>
          </div>
        </div>
      </div>

      {/* Main Core View Area with subtabs */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        
        {/* Progress Charts & Left Module (occupies 1 span) */}
        <div className="lg:col-span-1 space-y-8">
          
          {/* Sub Navigation Tabs */}
          <div className="bg-white p-3.5 rounded-3xl border border-slate-100 shadow-sm space-y-1">
            <button
              onClick={() => setActiveSubTab('matrix')}
              className={`w-full text-left py-3 px-4.5 rounded-2xl text-xs font-bold transition-all duration-300 flex items-center justify-between ${
                activeSubTab === 'matrix' 
                  ? 'bg-slate-900 text-white shadow-lg shadow-slate-950/10' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Calendar className="w-4 h-4" />
                <span>Attendance Matrix</span>
              </div>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => setActiveSubTab('feed')}
              className={`w-full text-left py-3 px-4.5 rounded-2xl text-xs font-bold transition-all duration-300 flex items-center justify-between ${
                activeSubTab === 'feed' 
                  ? 'bg-slate-900 text-white shadow-lg shadow-slate-950/10' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <FileText className="w-4 h-4" />
                <span>Weekly Update Feed</span>
              </div>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => setActiveSubTab('ai-retro')}
              className={`w-full text-left py-3 px-4.5 rounded-2xl text-xs font-bold transition-all duration-300 flex items-center justify-between ${
                activeSubTab === 'ai-retro' 
                  ? 'bg-slate-900 text-white shadow-lg shadow-slate-950/10' 
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2.5 font-bold">
                <Sparkles className="w-4 h-4 text-amber-500 animate-pulse" />
                <span>AI Technical Retrospective</span>
              </div>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Quick Tasks Summary */}
          <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 mb-4 flex items-center gap-2.5">
              <BarChart3 className="w-4.5 h-4.5 text-slate-500" />
              <span>Overall Task Backlog Status</span>
            </h3>
            <div className="space-y-4">
              <div className="group relative">
                <div className="flex justify-between text-xs font-bold text-slate-600 mb-1.5">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    Completed Tasks
                  </span>
                  <span>
                    {weeklyTaskStats.completed} <span className="text-slate-400 font-normal">({weeklyTaskStats.total ? ((weeklyTaskStats.completed / weeklyTaskStats.total) * 100).toFixed(1) : '0.0'}%)</span>
                  </span>
                </div>
                <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden p-0.5 cursor-pointer">
                  <div 
                    className="bg-emerald-500 h-full rounded-full transition-all duration-500 group-hover:bg-emerald-400" 
                    style={{ width: `${weeklyTaskStats.total ? (weeklyTaskStats.completed / weeklyTaskStats.total) * 100 : 0}%` }}
                    title={`Completed Tasks: ${weeklyTaskStats.completed} of ${weeklyTaskStats.total} total (${weeklyTaskStats.total ? ((weeklyTaskStats.completed / weeklyTaskStats.total) * 100).toFixed(1) : 0}%)`}
                  />
                </div>
              </div>

              <div className="group relative">
                <div className="flex justify-between text-xs font-bold text-slate-600 mb-1.5">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                    In Progress Solutions
                  </span>
                  <span>
                    {weeklyTaskStats.inProgress} <span className="text-slate-400 font-normal">({weeklyTaskStats.total ? ((weeklyTaskStats.inProgress / weeklyTaskStats.total) * 100).toFixed(1) : '0.0'}%)</span>
                  </span>
                </div>
                <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden p-0.5 cursor-pointer">
                  <div 
                    className="bg-amber-500 h-full rounded-full transition-all duration-500 group-hover:bg-amber-400" 
                    style={{ width: `${weeklyTaskStats.total ? (weeklyTaskStats.inProgress / weeklyTaskStats.total) * 100 : 0}%` }}
                    title={`In Progress: ${weeklyTaskStats.inProgress} of ${weeklyTaskStats.total} total (${weeklyTaskStats.total ? ((weeklyTaskStats.inProgress / weeklyTaskStats.total) * 100).toFixed(1) : 0}%)`}
                  />
                </div>
              </div>

              <div className="group relative">
                <div className="flex justify-between text-xs font-bold text-slate-600 mb-1.5">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-slate-500"></span>
                    Pending Scopes
                  </span>
                  <span>
                    {weeklyTaskStats.pending} <span className="text-slate-400 font-normal">({weeklyTaskStats.total ? ((weeklyTaskStats.pending / weeklyTaskStats.total) * 100).toFixed(1) : '0.0'}%)</span>
                  </span>
                </div>
                <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden p-0.5 cursor-pointer">
                  <div 
                    className="bg-slate-500 h-full rounded-full transition-all duration-500 group-hover:bg-slate-400" 
                    style={{ width: `${weeklyTaskStats.total ? (weeklyTaskStats.pending / weeklyTaskStats.total) * 100 : 0}%` }}
                    title={`Pending Scopes: ${weeklyTaskStats.pending} of ${weeklyTaskStats.total} total (${weeklyTaskStats.total ? ((weeklyTaskStats.pending / weeklyTaskStats.total) * 100).toFixed(1) : 0}%)`}
                  />
                </div>
              </div>
              
              <div className="pt-3 border-t border-slate-50 text-[10px] text-slate-450 font-bold uppercase tracking-wider flex justify-between">
                <span>Total Tracked Backlog Items:</span>
                <span className="text-slate-700 font-black">{weeklyTaskStats.total} tasks</span>
              </div>
            </div>
          </div>

          {/* Graphical Analytics (Weekly logged hours chart) */}
          <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 mb-4 flex items-center gap-2">
              <Clock className="w-4 h-4 text-slate-400" />
              <span>Hours distribution by day</span>
            </h3>
            <div className="h-44 text-xs font-sans">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 5, right: 5, left: -25, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="name" tickLine={false} axisLine={false} stroke="#94a3b8" fontSize={10} />
                  <YAxis tickLine={false} axisLine={false} stroke="#94a3b8" fontSize={10} />
                  <Tooltip 
                    cursor={{ fill: '#f8fafc', radius: 6 }}
                    content={({ active, payload, label }) => {
                      if (active && payload && payload.length) {
                        const data = payload[0].payload;
                        const totalWeeklyHours = chartData.reduce((acc, item) => acc + (item['Hours Logged'] || 0), 0);
                        const dayPercentage = totalWeeklyHours > 0 
                          ? ((data['Hours Logged'] / totalWeeklyHours) * 100).toFixed(1) 
                          : '0.0';

                        return (
                          <div className="bg-slate-900 border border-slate-800 text-white rounded-2xl shadow-xl p-3.5 text-xs space-y-2 text-left select-none font-sans">
                            <p className="font-extrabold text-slate-300 border-b border-slate-800 pb-1 text-xs">{label}</p>
                            <div className="flex justify-between gap-6">
                              <span className="text-indigo-400 font-bold">Hours Logged:</span>
                              <span className="font-black text-slate-100">{data['Hours Logged']} hrs</span>
                            </div>
                            <div className="flex justify-between gap-6">
                              <span className="text-emerald-400 font-bold">Share of Weekly Hours:</span>
                              <span className="font-black text-emerald-300">{dayPercentage}%</span>
                            </div>
                            {data['Avg Confidence'] > 0 && (
                              <div className="flex justify-between gap-6">
                                <span className="text-amber-400 font-bold">Avg Confidence:</span>
                                <span className="font-black text-amber-300">{data['Avg Confidence']} / 5</span>
                              </div>
                            )}
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Bar dataKey="Hours Logged" fill="#1e293b" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

        </div>

        {/* Content Tabs (occupies 2 spans) */}
        <div className="lg:col-span-2 space-y-8">
          
          <AnimatePresence mode="wait">
            {/* SUB-TAB 1: MATRIX AND PRESENCE DETECTOR */}
            {activeSubTab === 'matrix' && (
              <motion.div
                key="matrix"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="bg-white rounded-[2rem] border border-slate-100 shadow-sm p-8"
              >
                <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-50">
                  <div>
                    <h2 className="text-lg font-extrabold text-[#0f172a]">Week Attendance & Submissions Matrix</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Track who submitted reports and log completion statuses for each day of the week.</p>
                  </div>
                  <Calendar className="w-5 h-5 text-slate-500" />
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left min-w-[700px] border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100">
                        <th className="py-4 text-[10px] font-extrabold text-slate-450 uppercase tracking-wider min-w-[150px]">Team Member</th>
                        {weekDays.slice(0, 5).map(day => ( // Mon-Fri standard workdays
                          <th key={day.toString()} className="text-center py-4 text-[10px] font-extrabold text-slate-450 uppercase tracking-wider">
                            <div>{format(day, 'EEE')}</div>
                            <div className="text-[9px] text-slate-400 mt-0.5">{format(day, 'dd')}</div>
                          </th>
                        ))}
                        {/* Weekend columns */}
                        <th className="text-center py-4 text-[10px] font-extrabold text-slate-500 uppercase tracking-wider bg-slate-50/50 rounded-t-lg">Sat/Sun</th>
                        <th className="py-4 text-right text-[10px] font-extrabold text-slate-450 uppercase tracking-wider pl-4">Metrics</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {submissionsMatrix.map(row => {
                        const isMainUser = profile?.uid === row.user.uid;
                        return (
                          <tr key={row.user.uid} className={`hover:bg-slate-50/50 transition-colors ${isMainUser ? 'bg-slate-50/30' : ''}`}>
                            <td className="py-4.5 pr-3">
                              <div className="flex items-center gap-3">
                                <div className="h-9 w-9 bg-slate-100 text-slate-900 rounded-xl flex items-center justify-center font-extrabold text-xs shadow-inner">
                                  {row.user.name ? row.user.name.substring(0, 2).toUpperCase() : 'SP'}
                                </div>
                                <div className="leading-tight">
                                  <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                                    <span>{row.user.name}</span>
                                    {row.user.role === 'admin' && (
                                      <span className="text-[8px] text-white bg-slate-900 px-1.5 py-0.5 rounded font-extrabold uppercase">Lead</span>
                                    )}
                                  </div>
                                  <span className="text-[10px] text-slate-400 font-bold capitalize">{row.user.role} DIVISION</span>
                                </div>
                              </div>
                            </td>
                            
                            {row.days.slice(0, 5).map(dayStatus => (
                              <td key={dayStatus.dayStr} className="text-center py-4 select-none">
                                {dayStatus.hasReport ? (
                                  <button
                                    onClick={() => setSelectedReportForModal(dayStatus.report)}
                                    className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 hover:scale-110 active:scale-95 border border-emerald-100/60 shadow-sm transition-all focus:outline-none"
                                    title={`Report submitted: ${dayStatus.report?.hoursWorked} hrs. Click to inspect.`}
                                  >
                                    <Check className="w-4 h-4" />
                                  </button>
                                ) : (
                                  <div 
                                    className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-xl bg-slate-50 text-slate-350 border border-slate-100/40"
                                    title="No report submitted for this date"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </div>
                                )}
                              </td>
                            ))}

                            {/* Weekend cells consolidated */}
                            <td className="text-center py-4 bg-slate-50/20">
                              <div className="flex items-center justify-center gap-1">
                                {row.days.slice(5).map(dayStatus => (
                                  dayStatus.hasReport ? (
                                    <button
                                      key={dayStatus.dayStr}
                                      onClick={() => setSelectedReportForModal(dayStatus.report)}
                                      className="h-6.5 w-6.5 text-[9px] inline-flex items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 border border-emerald-100/60 shadow-sm transition-all"
                                      title={`Weekend update logged: ${dayStatus.report?.hoursWorked} hrs`}
                                    >
                                      WE
                                    </button>
                                  ) : null
                                ))}
                                {!row.days.slice(5).some(d => d.hasReport) && (
                                  <span className="text-[10px] text-slate-350 font-bold">-</span>
                                )}
                              </div>
                            </td>

                            <td className="py-4.5 text-right pl-4">
                              <div className="leading-tight">
                                <div className="text-xs font-black text-slate-900">{row.totalHours} hrs</div>
                                <div className="text-[10px] text-slate-400 font-bold">Avg Conf: {row.avgConfidence}</div>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Legend Guidelines */}
                <div className="mt-8 pt-5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4 text-xs font-bold text-slate-500">
                  <div className="flex items-center gap-6">
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block w-4.5 h-4.5 bg-emerald-50 border border-emerald-100 rounded text-emerald-600 text-[10px] flex items-center justify-center font-extrabold">✓</span>
                      <span>Report Submitted (Click to read log)</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block w-4.5 h-4.5 bg-slate-50 border border-slate-100 rounded text-slate-350 text-[10px] flex items-center justify-center font-extrabold">✓</span>
                      <span>No report submitted</span>
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-450 font-bold uppercase tracking-wider font-bold">Attendance statistics update live.</p>
                </div>
              </motion.div>
            )}

            {/* SUB-TAB 2: UPDATES DETAILED FEED EXPANSIONS */}
            {activeSubTab === 'feed' && (
              <motion.div
                key="feed"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="space-y-6"
              >
                <div className="bg-white rounded-[2rem] border border-slate-100 shadow-sm p-8">
                  <h2 className="text-lg font-extrabold text-[#0f172a]">Weekly Submission Feed Groupings</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Expand individual team members to review their accomplishments, roadblocks, goals, and provide direct manager approvals and reviews.
                  </p>
                </div>

                {allWeeklyEmployees.map(user => {
                  const userReports = reportsByMember[user.uid] || [];
                  const isExpanded = !!expandedUsers[user.uid];
                  
                  return (
                    <div key={user.uid} className="bg-white rounded-[2rem] border border-slate-100 shadow-sm overflow-hidden transition-all duration-300">
                      
                      {/* Member Headline Row */}
                      <div 
                        onClick={() => toggleUserExpansion(user.uid)}
                        className="p-6 flex items-center justify-between hover:bg-slate-50/50 transition-colors cursor-pointer select-none"
                      >
                        <div className="flex items-center gap-4">
                          <div className="h-11 w-11 bg-slate-100 text-slate-800 rounded-2xl flex items-center justify-center font-black text-sm border border-slate-200/50 shadow-inner">
                            {user.name ? user.name.substring(0, 2).toUpperCase() : 'SP'}
                          </div>
                          <div>
                            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2 flex-wrap">
                              <span>{user.name}</span>
                              <span className="text-[9px] bg-slate-100 text-slate-600 font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">{user.role || 'Member'}</span>
                              {user.isDeleted && (
                                <span className="text-[9px] bg-amber-50 text-amber-700 border border-amber-200 font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">
                                  Former Member
                                </span>
                              )}
                            </h3>
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{userReports.length} reports logged this week</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-4">
                          <div className="text-right">
                            <span className="text-xs font-black text-slate-900 block">
                              {userReports.reduce((currSum, r) => currSum + (Number(r.hoursWorked) || 0), 0)} hrs logged
                            </span>
                            <span className="text-[10px] text-slate-400 font-bold block mt-0.5">
                              Avg Confidence:{' '}
                              {userReports.length
                                ? (userReports.reduce((currSum, r) => currSum + (Number(r.confidenceScore) || 3), 0) / userReports.length).toFixed(1)
                                : 'N/A'}{' '}/ 5
                            </span>
                          </div>
                          <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 text-slate-500">
                            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          </div>
                        </div>
                      </div>

                      {/* Content Panel */}
                      <AnimatePresence initial={false}>
                        {isExpanded && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.3 }}
                          >
                            <div className="border-t border-slate-50 bg-[#FBFDFE] p-6 lg:p-8 space-y-6">
                              {userReports.length === 0 ? (
                                <div className="text-center py-8 text-slate-400 text-xs font-bold bg-slate-50/50 rounded-2xl">
                                  No weekly submissions recorded for this employee.
                                </div>
                              ) : (
                                <div className="space-y-6">
                                  {userReports.map((report, idx) => {
                                    const rating = managerRatingInputs[report.id] !== undefined ? managerRatingInputs[report.id] : report.managerScore;
                                    const reviewStatus = report.reviewStatus || 'Pending';
                                    
                                    return (
                                      <div key={report.id} className="bg-white p-6 rounded-3xl border border-slate-100/80 shadow-xs relative">
                                        <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-50">
                                          <div className="flex items-center gap-2.5 text-xs text-slate-500 font-bold">
                                            <Calendar className="w-4 h-4 text-slate-400" />
                                            <span>{format(parseISO(report.date), 'EEEE, MMMM dd, yyyy')}</span>
                                            <span className="text-slate-200">•</span>
                                            <Clock className="w-4 h-4 text-slate-400 ml-1" />
                                            <span>Worked {report.hoursWorked} hrs ({report.checkIn} - {report.checkOut})</span>
                                          </div>
                                          
                                          {/* Status rating pill */}
                                          <div className="flex items-center gap-2">
                                            {report.managerScore && (
                                              <span className="inline-flex items-center gap-1 text-[9px] font-extrabold bg-amber-50 text-amber-700 px-2 py-0.5 rounded-md border border-amber-100/60 uppercase">
                                                <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                                                Score: {report.managerScore}
                                              </span>
                                            )}
                                            <span className={`text-[10px] font-extrabold uppercase px-2.5 py-1 rounded-full border ${
                                              reviewStatus === 'Approved' 
                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-150' 
                                                : 'bg-slate-50 text-slate-500 border-slate-150'
                                            }`}>
                                              {reviewStatus}
                                            </span>
                                          </div>
                                        </div>

                                        {/* Structured Content Grid */}
                                        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 leading-relaxed">
                                          <div className="md:col-span-12 space-y-3">
                                            <div>
                                              <h4 className="text-[10px] font-extrabold text-[#475569] uppercase tracking-[0.1em] mb-1">Weekly accomplishments achieved</h4>
                                              <p className="text-xs text-[#0f172a] whitespace-pre-line bg-slate-50/50 p-4 rounded-2xl border border-slate-100">{report.accomplishments}</p>
                                            </div>

                                            {report.tomorrowGoals && (
                                              <div>
                                                <h4 className="text-[10px] font-extrabold text-[#475569] uppercase tracking-[0.1em] mb-1">Goals for next steps</h4>
                                                <ul className="text-xs text-slate-700 list-disc list-inside space-y-1 bg-slate-50/30 p-4 rounded-2xl border border-slate-100/50">
                                                  {report.tomorrowGoals.split('\n').map((goal: string, gIdx: number) => (
                                                    goal.trim() && <li key={gIdx} className="leading-normal">{goal}</li>
                                                  ))}
                                                </ul>
                                              </div>
                                            )}

                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                                              <div className="bg-slate-50/20 p-3 rounded-2xl border border-dashed border-slate-100">
                                                <h5 className="text-[10px] font-extrabold text-[#475569] uppercase tracking-wider mb-0.5">Report Confidence Matrix</h5>
                                                <div className="flex items-center gap-1 text-xs text-slate-900 font-bold">
                                                  <Star className={`w-3.5 h-3.5 ${report.confidenceScore >= 1 ? 'text-amber-500 fill-amber-500' : 'text-slate-200'}`} />
                                                  <Star className={`w-3.5 h-3.5 ${report.confidenceScore >= 2 ? 'text-amber-500 fill-amber-500' : 'text-slate-200'}`} />
                                                  <Star className={`w-3.5 h-3.5 ${report.confidenceScore >= 3 ? 'text-amber-500 fill-amber-500' : 'text-slate-200'}`} />
                                                  <Star className={`w-3.5 h-3.5 ${report.confidenceScore >= 4 ? 'text-amber-500 fill-amber-500' : 'text-slate-200'}`} />
                                                  <Star className={`w-3.5 h-3.5 ${report.confidenceScore >= 5 ? 'text-amber-500 fill-amber-500' : 'text-slate-200'}`} />
                                                  <span className="ml-1.5 text-slate-500">({report.confidenceScore}/5 confidence index)</span>
                                                </div>
                                              </div>

                                              <div className="bg-slate-50/20 p-3 rounded-2xl border border-dashed border-slate-100">
                                                <h5 className="text-[10px] font-extrabold text-[#475569] uppercase tracking-wider mb-0.5">Identified Blockers / Constraints</h5>
                                                <p className="text-xs text-slate-700 font-bold flex items-center gap-1.5">
                                                  <span className={`inline-block w-2.5 h-2.5 rounded-full ${
                                                    (!report.blockers || report.blockers.toLowerCase() === 'none') ? 'bg-emerald-500' : 'bg-rose-500'
                                                  }`} />
                                                  <span>{report.blockers || 'None reported.'}</span>
                                                </p>
                                              </div>
                                            </div>

                                            {/* Discussion comments log */}
                                            {report.comments && report.comments.length > 0 && (
                                              <div className="pt-3 pb-1 border-t border-slate-55 space-y-2.5">
                                                <h5 className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest flex items-center gap-1">
                                                  <MessageSquare className="w-3.5 h-3.5" />
                                                  <span>Review Comments Logs ({report.comments.length})</span>
                                                </h5>
                                                <div className="space-y-2">
                                                  {report.comments.map((commentObj: any) => (
                                                    <div key={commentObj.id} className="bg-slate-50 p-3.5 rounded-2xl border border-slate-100/60 leading-normal">
                                                      <div className="flex justify-between items-center text-[10px] text-slate-500 font-bold mb-1">
                                                        <span>{commentObj.name}</span>
                                                        <span>{format(parseISO(commentObj.createdAt), 'MMM dd, h:mm a')}</span>
                                                      </div>
                                                      <p className="text-xs text-slate-800 font-medium">{commentObj.text}</p>
                                                    </div>
                                                  ))}
                                                </div>
                                              </div>
                                            )}

                                            {/* Manager Peer-Review Feedback Panel */}
                                            {isAdmin && (
                                              <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col gap-3">
                                                <span className="text-[10px] font-extrabold text-slate-900 uppercase tracking-widest block">Governance Review Controls</span>
                                                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                                                  <div className="md:col-span-4 flex items-center gap-2">
                                                    <span className="text-[11px] font-bold text-slate-500">Manager Rating Score:</span>
                                                    <div className="flex items-center gap-1">
                                                      {[1, 2, 3, 4, 5].map((num) => (
                                                        <button
                                                          key={num}
                                                          onClick={() => setManagerRatingInputs(prev => ({ ...prev, [report.id]: num }))}
                                                          className={`h-7 w-7 rounded-lg border text-xs font-bold transition-all focus:outline-none flex items-center justify-center ${
                                                            rating === num 
                                                              ? 'bg-amber-505 border-amber-500 text-white shadow-sm' 
                                                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                                          }`}
                                                        >
                                                          {num}
                                                        </button>
                                                      ))}
                                                    </div>
                                                  </div>

                                                  <div className="md:col-span-8 flex gap-2">
                                                    <input
                                                      type="text"
                                                      placeholder="Provide constructive feedback comment..."
                                                      value={feedbackInputs[report.id] || ''}
                                                      onChange={(e) => setFeedbackInputs(prev => ({ ...prev, [report.id]: e.target.value }))}
                                                      className="flex-1 bg-white border border-slate-200 text-xs font-medium rounded-xl px-3.5 py-2 focus:outline-none focus:ring-2 focus:ring-slate-800"
                                                    />
                                                    <button
                                                      onClick={() => handleReviewSubmit(report.id)}
                                                      disabled={submittingFeedback[report.id]}
                                                      className="bg-[#0f172a] hover:bg-slate-800 text-white font-bold text-xs py-2 px-4.5 rounded-xl transition-all shadow-sm focus:outline-none disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                                                    >
                                                      <Send className="w-3.5 h-3.5" />
                                                      <span>Verify Log</span>
                                                    </button>
                                                  </div>
                                                </div>
                                              </div>
                                            )}

                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </motion.div>
            )}

            {/* SUB-TAB 3: AI PROGRESS RETROSPECTIVE */}
            {activeSubTab === 'ai-retro' && (
              <motion.div
                key="ai-retro"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="bg-white rounded-[2rem] border border-slate-100 shadow-sm p-8 space-y-6"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-50">
                  <div>
                    <h2 className="text-lg font-extrabold text-[#0f172a]">AI Weekly Progress Retrospective</h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Assemble all active daily logs, timelines, and stats, synthesizing them into a boardroom executive-level status report.
                    </p>
                  </div>
                  <button
                    onClick={handleGenerateAIWeeklySummary}
                    disabled={generatingSummary || thisWeekReports.length === 0}
                    className="group flex items-center gap-2 bg-[#0f172a] hover:bg-slate-800 text-white font-extrabold text-xs py-3 px-5 rounded-2xl transition-all duration-300 disabled:opacity-50 shadow-md shadow-slate-900/10 active:scale-95 cursor-pointer focus:outline-none"
                  >
                    <Sparkles className="h-4.5 w-4.5 text-amber-500 animate-pulse group-hover:rotate-12 transition-transform" />
                    <span>Compile AI Audit</span>
                  </button>
                </div>

                {generatingSummary && (
                  <div className="py-20 flex flex-col items-center justify-center space-y-4">
                    <div className="h-10 w-10 border-4 border-slate-900/10 border-t-slate-900 animate-spin rounded-full" />
                    <div className="text-center">
                      <p className="text-sm font-bold text-slate-800">Synthesizing weekly timelines logs...</p>
                      <p className="text-xs text-slate-450 mt-1 font-medium">Evaluating tasks completions, confidence ratios, and roadblocks.</p>
                    </div>
                  </div>
                )}

                {!generatingSummary && !weeklySummary && (
                  <div className="py-16 text-center max-w-md mx-auto space-y-4">
                    <div className="bg-slate-50 h-16 w-16 mx-auto rounded-3xl flex items-center justify-center border border-slate-100/50 shadow-inner">
                      <Sparkles className="w-8 h-8 text-amber-500" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Retrospective Summary Ready</h3>
                      <p className="text-xs text-slate-505 leading-relaxed mt-1.5">
                        Trigger Gemini Flash engine to analyze {thisWeekReports.length} logged daily records and compiled metadata for this week range.
                      </p>
                    </div>
                  </div>
                )}

                {/* Styled Retrospective Text Output */}
                {weeklySummary && (
                  <div className="space-y-4">
                    <div className="flex justify-end gap-2.5">
                      <button
                        onClick={copySummaryToClipboard}
                        className="flex items-center gap-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-150 text-slate-600 font-bold text-xs py-2 px-3.5 rounded-xl transition-all active:scale-95 cursor-pointer focus:outline-none"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Retrospective</span>
                      </button>
                    </div>

                    <div className="bg-slate-50/50 p-6 md:p-8 rounded-[2rem] border border-slate-100 max-h-[600px] overflow-y-auto scroll-smooth custom-scrollbar text-justify prose prose-slate max-w-none text-xs leading-relaxed">
                      <div className="markdown-body">
                        <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>{weeklySummary}</ReactMarkdown>
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            )}

          </AnimatePresence>

        </div>
        
      </div>

      {/* MODAL WINDOW SPECIFIC DETAILS VIEW */}
      <AnimatePresence>
        {selectedReportForModal && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4 z-50">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-[2.5rem] border border-slate-100 shadow-2xl w-full max-w-2xl overflow-hidden"
            >
              {/* Header bar */}
              <div className="p-6 bg-slate-900 text-white flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold flex items-center gap-2">
                    <ClipboardCheck className="w-4.5 h-4.5 text-accent" />
                    <span>Daily Progress Detail Entry</span>
                  </h3>
                  <p className="text-[10px] text-slate-400 font-bold mt-0.5">
                    User ID: {selectedReportForModal.uid} • Logged Date: {selectedReportForModal.date}
                  </p>
                </div>
                <button
                  onClick={() => setSelectedReportForModal(null)}
                  className="p-2 bg-white/10 text-white/80 hover:bg-white/20 active:scale-95 rounded-xl transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Log Details */}
              <div className="p-8 space-y-6">
                <div className="grid grid-cols-2 gap-4 pb-4 border-b border-slate-100">
                  <div>
                    <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest block">Hours Logged</span>
                    <span className="text-xl font-black text-slate-900 block">{selectedReportForModal.hoursWorked} Hours</span>
                    <span className="text-xs text-slate-505 font-bold">{selectedReportForModal.checkIn} Check-in • {selectedReportForModal.checkOut} Check-out</span>
                  </div>

                  <div>
                    <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest block font-bold">Confidence Metric</span>
                    <div className="flex items-center gap-1 mt-1 text-slate-900">
                      {[1, 2, 3, 4, 5].map((num) => (
                        <Star 
                          key={num} 
                          className={`w-4 h-4 ${selectedReportForModal.confidenceScore >= num ? 'text-amber-500 fill-amber-500' : 'text-slate-200'}`} 
                        />
                      ))}
                      <span className="text-xs font-extrabold ml-1.5 bg-slate-50 px-2 py-0.5 border rounded">
                        {selectedReportForModal.confidenceScore} / 5
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <div>
                    <h5 className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1.5">Accomplishments</h5>
                    <p className="text-xs text-slate-800 whitespace-pre-line bg-slate-50 p-4 border rounded-2xl leading-relaxed">
                      {selectedReportForModal.accomplishments}
                    </p>
                  </div>

                  {selectedReportForModal.tomorrowGoals && (
                    <div>
                      <h5 className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1.5">Tomorrow's planned goals</h5>
                      <ul className="text-xs text-slate-800 list-disc list-inside space-y-1 bg-slate-50/50 p-4 border rounded-2xl leading-relaxed">
                        {selectedReportForModal.tomorrowGoals.split('\n').map((goal: string, idx: number) => (
                          goal.trim() && <li key={idx}>{goal}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <h5 className="text-[10px] font-extrabold text-[#475569] uppercase tracking-wider mb-1">Obstacles or Blockers</h5>
                    <p className="text-xs text-slate-800 font-bold flex items-center gap-2">
                      <span className={`inline-block w-2.5 h-2.5 rounded-full ${
                        (!selectedReportForModal.blockers || selectedReportForModal.blockers.toLowerCase() === 'none') ? 'bg-emerald-500' : 'bg-rose-500'
                      }`} />
                      <span>{selectedReportForModal.blockers || 'None reported.'}</span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Close Footer bar */}
              <div className="p-6 bg-slate-50 border-t border-slate-100 flex justify-end">
                <button
                  onClick={() => setSelectedReportForModal(null)}
                  className="bg-[#0f172a] hover:bg-slate-800 text-white font-extrabold text-xs py-2.5 px-6 rounded-xl transition-all shadow-sm active:scale-95 cursor-pointer"
                >
                  Acknowledge & Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
