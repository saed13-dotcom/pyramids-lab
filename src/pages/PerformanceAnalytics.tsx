import React, { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot, query, where, getDocs } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, logActivity } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import { getGeminiClient } from '../lib/gemini';
import { 
  Award, Brain, CheckCircle, Clock, FileText, Mail, Search, Sparkles, 
  TrendingUp, Users, Zap, Loader2, ArrowRight, Star, ShieldCheck, HelpCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import toast from 'react-hot-toast';

export default function PerformanceAnalytics({ embedded = false }: { embedded?: boolean }) {
  const { isAdmin, profile } = useAuth();
  const { users, tasks, dailyReports, loading: appLoading } = useAppData();
  const loading = appLoading.users || appLoading.tasks || appLoading.dailyReports;

  // Selected employee states
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<string>('');
  const [certifiedEmailSent, setCertifiedEmailSent] = useState(false);
  const [isCertifying, setIsCertifying] = useState(false);

  // Project matching states
  const [projectDescription, setProjectDescription] = useState('');
  const [isMatching, setIsMatching] = useState(false);
  const [matchResults, setMatchResults] = useState<string>('');

  // Active Tab
  const [activeTab, setActiveTab] = useState<'individual' | 'matching'>('individual');



  // Selected user object
  const selectedUser = useMemo(() => {
    return users.find(u => u.id === selectedUserId || u.uid === selectedUserId);
  }, [users, selectedUserId]);

  // Calculated metrics for selected user
  const selectedUserMetrics = useMemo(() => {
    if (!selectedUserId) return null;

    const userTasks = tasks.filter(
      t => t.assignedTo === selectedUserId || (selectedUser && (t.assignedTo === selectedUser.uid || t.assignedTo === selectedUser.id))
    );
    const completedTasks = userTasks.filter(t => t.status === 'Completed');
    const inProgressTasks = userTasks.filter(t => t.status === 'In Progress');
    const pendingTasks = userTasks.filter(t => t.status === 'Pending' || t.status === 'Todo');
    
    // Check overdue tasks (Pending/In Progress with past due date)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const overdueTasks = userTasks.filter(t => {
      if (t.status === 'Completed') return false;
      if (!t.dueDate) return false;
      return new Date(t.dueDate) < today;
    });

    const userReports = dailyReports.filter(
      r => r.uid === selectedUserId || (selectedUser && (r.uid === selectedUser.uid || r.uid === selectedUser.id))
    );
    const totalHours = Math.round(
      userReports.reduce((acc, r) => acc + (Number(r.hoursWorked ?? r.hoursSpent ?? r.hours) || 0), 0) * 10
    ) / 10;
    
    const scoresWithVal = userReports.filter(r => r.managerScore !== undefined && r.managerScore !== null);
    const avgScore = scoresWithVal.length > 0 
      ? (scoresWithVal.reduce((acc, r) => acc + Number(r.managerScore), 0) / scoresWithVal.length).toFixed(1)
      : 'N/A';

    return {
      totalTasks: userTasks.length,
      completedCount: completedTasks.length,
      inProgressCount: inProgressTasks.length,
      pendingCount: pendingTasks.length,
      overdueCount: overdueTasks.length,
      completionRate: userTasks.length > 0 ? Math.round((completedTasks.length / userTasks.length) * 100) : 0,
      totalHours,
      avgScore,
      recentAccomplishments: userReports.slice(0, 5).map(r => ({ date: r.date, text: r.accomplishments })),
      recentBlockers: userReports.slice(0, 5).map(r => ({ date: r.date, text: r.blockers })).filter(b => b.text && b.text.trim() !== '')
    };
  }, [selectedUserId, selectedUser, tasks, dailyReports]);

  // Auto-select first user if none selected
  useEffect(() => {
    if (users.length > 0 && !selectedUserId) {
      setSelectedUserId(users[0].id || users[0].uid);
    }
  }, [users, selectedUserId]);

  // Reset analysis when user changes
  useEffect(() => {
    setAnalysisResult('');
    setCertifiedEmailSent(false);
  }, [selectedUserId]);

  // Trigger Gemini AI Analytics
  const generatePerformanceReview = async () => {
    if (!selectedUser || !selectedUserMetrics) return;

    try {
      setIsAnalyzing(true);
      setAnalysisResult('');
      
      const ai = getGeminiClient();
      const prompt = `
        You are an elite Chief Technical Officer (CTO) and Executive Talent Coach.
        Generate a comprehensive, high-fidelity engineering performance assessment and talent audit for:
        
        Employee Name: ${selectedUser.name}
        Role: ${selectedUser.role || 'Engineer'}
        Email: ${selectedUser.email}
        
        [OPERATIONAL METRICS]:
        - Task Completion Rate: ${selectedUserMetrics.completionRate}% (${selectedUserMetrics.completedCount} of ${selectedUserMetrics.totalTasks} completed)
        - In Progress Tasks: ${selectedUserMetrics.inProgressCount}
        - Overdue Tasks: ${selectedUserMetrics.overdueCount}
        - Total Engineering Hours Logged (Recent): ${selectedUserMetrics.totalHours} hrs
        - Average Manager Performance Rating: ${selectedUserMetrics.avgScore} / 5
        
        [RECENT ACCOMPLISHMENTS LOG]:
        ${JSON.stringify(selectedUserMetrics.recentAccomplishments, null, 2)}
        
        [RECENT OPERATIONAL BLOCKERS LOG]:
        ${JSON.stringify(selectedUserMetrics.recentBlockers, null, 2)}
        
        Structure your professional audit with these clear, polished markdown sections:
        
        ## 📊 EXECUTIVE TALENT AUDIT SUMMARY
        (Provide a sophisticated 3-sentence high-level performance overview)
        
        ## 💪 CORE ENGINEERING STRENGTHS & COMPETENCIES
        (Highlight 3 key technical or execution achievements based on their accomplishments)
        
        ## 📈 STRATEGIC GROWTH & OPTIMIZATION AREAS
        (Provide constructive recommendations based on their blockers and task performance)
        
        ## 🏅 ESTIMATED DOMAIN CAPABILITY SCORE
        - **Execution Speed:** [Score 1-100]%
        - **Reliability & Consistency:** [Score 1-100]%
        - **Blocker Resolution Autonomy:** [Score 1-100]%
        - **Overall Professional Index:** [Score 1-100]%
        
        Keep the language exceptionally professional, precise, helpful, and motivating. Write in English.
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt
      });

      setAnalysisResult(response.text || 'Failed to generate analysis.');
      
      if (profile) {
        await logActivity(
          'ai_performance_review',
          `generated AI performance audit for ${selectedUser.name}`,
          selectedUser.id || selectedUser.uid,
          selectedUser.name,
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(err => console.error('Failed to log activity:', err));
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to connect to Gemini API.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Send Certified Email via Backend NodeMailer
  const sendCertifiedMail = async () => {
    if (!selectedUser || !analysisResult || !selectedUserMetrics) {
      toast.error('Please generate the AI performance review first.');
      return;
    }

    try {
      setIsCertifying(true);
      
      const certifiedId = `SP-CERT-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

      const response = await fetch('/api/send-certified-mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toEmail: selectedUser.email,
          employeeName: selectedUser.name,
          role: selectedUser.role || 'Engineer',
          certifiedId,
          analysisText: analysisResult,
          metrics: {
            completionRate: selectedUserMetrics.completionRate,
            totalHours: selectedUserMetrics.totalHours,
            avgScore: selectedUserMetrics.avgScore
          }
        })
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(errText || 'Failed to send certified email.');
      }

      setCertifiedEmailSent(true);
      toast.success('Official Certified Performance Review sent successfully via email!');

      if (profile) {
        await logActivity(
          'certified_email_sent',
          `sent official certified performance review to ${selectedUser.name} (Cert ID: ${certifiedId})`,
          selectedUser.id || selectedUser.uid,
          selectedUser.name,
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(err => console.error('Failed to log activity:', err));
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to dispatch certified email.');
    } finally {
      setIsCertifying(false);
    }
  };

  // Smart Role/Project Matching Engine using Gemini
  const runProjectMatching = async () => {
    if (!projectDescription.trim()) {
      toast.error('Please enter the project description or skill requirements.');
      return;
    }

    try {
      setIsMatching(true);
      setMatchResults('');

      const serializedUsers = users.map(u => {
        const userTasks = tasks.filter(t => t.assignedTo === u.id || t.assignedTo === u.uid);
        const completed = userTasks.filter(t => t.status === 'Completed');
        return {
          id: u.id || u.uid,
          name: u.name,
          role: u.role || 'Engineer',
          email: u.email,
          completedTasks: completed.map(t => t.title),
          pendingTasks: userTasks.filter(t => t.status !== 'Completed').map(t => t.title)
        };
      });

      const ai = getGeminiClient();
      const prompt = `
        You are a highly analytical technical director matching team members to an upcoming engineering project.
        
        [UPCOMING PROJECT REQUIREMENTS]:
        ${projectDescription}
        
        [AVAILABLE ENGINEERING POOL]:
        ${JSON.stringify(serializedUsers, null, 2)}
        
        Perform a rigorous algorithmic match based on the engineer's stated role, completed work, and workload capacity.
        Structure your answer in polished, executive markdown:
        
        # 🎯 SMART PROJECT MATCHING INDEX
        
        Provide a rank-ordered table of candidates with columns: Rank, Candidate Name, Stated Role, Match Score (%), Recommendation.
        
        ## 🔬 INDEPTH ENGINEERING CAPABILITY MAPPING
        
        For each candidate, explain in 2-3 precise bullet points:
        - Why they are matched at their percentage (skill fit, experience).
        - Recommended role on this project.
        - Feasibility of taking this project based on current workload.
        
        Conclude with a high-level strategic recommendation on team composition. Write in English.
      `;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt
      });

      setMatchResults(response.text || 'Failed to match candidates.');
      
      if (profile) {
        await logActivity(
          'smart_project_matching',
          `performed smart project matching for description: "${projectDescription.substring(0, 50)}..."`,
          'system',
          'Matching Engine',
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(err => console.error('Failed to log activity:', err));
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to complete project matching.');
    } finally {
      setIsMatching(false);
    }
  };

  // Helper to parse simple markdown to html for display
  const renderMarkdown = (text: string) => {
    if (!text) return null;
    return text.split('\n').map((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('# ')) {
        return <h1 key={idx} className="text-xl font-extrabold text-slate-900 mt-6 mb-3 border-b pb-2 tracking-wide uppercase">{trimmed.substring(2)}</h1>;
      }
      if (trimmed.startsWith('## ')) {
        return <h2 key={idx} className="text-base font-extrabold text-slate-800 mt-5 mb-2.5 flex items-center gap-2"><Sparkles className="w-4.5 h-4.5 text-primary shrink-0" /> {trimmed.substring(3)}</h2>;
      }
      if (trimmed.startsWith('### ')) {
        return <h3 key={idx} className="text-sm font-bold text-slate-700 mt-4 mb-2">{trimmed.substring(4)}</h3>;
      }
      if (trimmed.startsWith('- ')) {
        return <li key={idx} className="ml-4 list-disc text-sm text-slate-600 mb-1.5 leading-relaxed">{trimmed.substring(2)}</li>;
      }
      if (trimmed.startsWith('* ')) {
        return <li key={idx} className="ml-4 list-disc text-sm text-slate-600 mb-1.5 leading-relaxed">{trimmed.substring(2)}</li>;
      }
      if (trimmed === '') {
        return <div key={idx} className="h-2" />;
      }
      return <p key={idx} className="text-sm text-slate-600 leading-relaxed mb-2.5 font-medium">{trimmed}</p>;
    });
  };

  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-center p-8 bg-slate-50 rounded-[2.5rem]">
        <ShieldCheck className="w-16 h-16 text-rose-500 mb-4" />
        <h2 className="text-xl font-bold text-slate-900 mb-1">Administrative Restrict</h2>
        <p className="text-slate-500 max-w-sm">You must have administrator privileges to access performance analytics and match systems.</p>
      </div>
    );
  }

  return (
    <div className={embedded ? "space-y-8 pb-8" : "space-y-8 pb-12"}>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <span className="text-xs font-black uppercase tracking-wider text-primary">Advanced Operations</span>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-1">AI Performance Hub</h1>
          <p className="text-slate-500 font-medium text-sm mt-1">Algorithmic employee performance analysis, talent tracking, and smart project matchmaking.</p>
        </div>
        <div className="flex bg-slate-100 p-1 rounded-2xl border border-slate-200">
          <button
            onClick={() => setActiveTab('individual')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${activeTab === 'individual' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}
          >
            <Brain className="w-4 h-4" />
            Performance Audit
          </button>
          <button
            onClick={() => setActiveTab('matching')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${activeTab === 'matching' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'}`}
          >
            <Zap className="w-4 h-4" />
            Project Matching
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center py-20">
          <Loader2 className="w-10 h-10 text-primary animate-spin mb-4" />
          <p className="text-sm font-bold text-slate-400 uppercase tracking-widest">Compiling Database...</p>
        </div>
      ) : activeTab === 'individual' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Employee Directory Column */}
          <div className="lg:col-span-4 bg-white p-6 rounded-[2rem] border border-slate-200 shadow-sm space-y-6">
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <Users className="w-4.5 h-4.5 text-primary" />
              Engineering Directory
            </h3>
            
            <div className="space-y-2.5 max-h-[450px] overflow-y-auto pr-1">
              {users.map((u) => {
                const isSelected = selectedUserId === u.id || selectedUserId === u.uid;
                const completed = tasks.filter(t => (t.assignedTo === u.id || t.assignedTo === u.uid) && t.status === 'Completed').length;
                const total = tasks.filter(t => t.assignedTo === u.id || t.assignedTo === u.uid).length;
                return (
                  <button
                    key={u.id || u.uid}
                    onClick={() => setSelectedUserId(u.id || u.uid)}
                    className={`w-full text-left p-4 rounded-2xl border transition-all flex items-center justify-between group cursor-pointer ${isSelected ? 'bg-slate-900 border-slate-900 text-white shadow-lg shadow-slate-900/10' : 'bg-slate-50 border-slate-200/80 hover:bg-slate-100 hover:border-slate-300'}`}
                  >
                    <div className="min-w-0">
                      <p className={`text-sm font-bold truncate ${isSelected ? 'text-white' : 'text-slate-800'}`}>{u.name}</p>
                      <p className={`text-[10px] uppercase font-bold tracking-wider mt-0.5 ${isSelected ? 'text-slate-300' : 'text-slate-400'}`}>{u.role || 'Member'}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className={`inline-flex px-2 py-0.5 rounded text-[10px] font-extrabold ${isSelected ? 'bg-white/10 text-white' : 'bg-slate-200/50 text-slate-600'}`}>
                        {completed}/{total} Tasks
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedUser && selectedUserMetrics && (
              <div className="bg-slate-50 p-5 rounded-2xl border border-slate-100 space-y-4">
                <h4 className="text-[11px] font-black uppercase text-slate-400 tracking-wider">Metrics Snapshot</h4>
                <div className="grid grid-cols-2 gap-4">
                  <div className="bg-white p-3 rounded-xl border border-slate-150">
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Hours Logged</span>
                    <span className="block text-lg font-black text-slate-800 mt-0.5">{selectedUserMetrics.totalHours}h</span>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-slate-150">
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Manager Score</span>
                    <span className="block text-lg font-black text-slate-800 mt-0.5">{selectedUserMetrics.avgScore}</span>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-slate-150">
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Task Comp. Rate</span>
                    <span className="block text-lg font-black text-emerald-600 mt-0.5">{selectedUserMetrics.completionRate}%</span>
                  </div>
                  <div className="bg-white p-3 rounded-xl border border-slate-150">
                    <span className="text-[9px] font-bold text-slate-400 uppercase">Overdue Tasks</span>
                    <span className={`block text-lg font-black mt-0.5 ${selectedUserMetrics.overdueCount > 0 ? 'text-rose-600' : 'text-slate-500'}`}>{selectedUserMetrics.overdueCount}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* AI Audit Column */}
          <div className="lg:col-span-8 bg-white p-8 rounded-[2.5rem] border border-slate-200 shadow-sm space-y-6 min-h-[500px]">
            {selectedUser ? (
              <>
                <div className="border-b pb-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">{selectedUser.name}</h2>
                    <p className="text-slate-400 font-bold text-xs uppercase tracking-wider mt-0.5">{selectedUser.role || 'Member'} • {selectedUser.email}</p>
                  </div>
                  <button
                    onClick={generatePerformanceReview}
                    disabled={isAnalyzing}
                    className="px-5 py-3 bg-slate-900 text-white font-bold text-xs rounded-xl shadow-lg hover:bg-slate-800 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isAnalyzing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Analyzing Performance...
                      </>
                    ) : (
                      <>
                        <Brain className="w-4 h-4" />
                        Generate AI Performance Audit
                      </>
                    )}
                  </button>
                </div>

                <AnimatePresence mode="wait">
                  {analysisResult ? (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="space-y-6"
                    >
                      <div className="bg-indigo-50/40 border border-indigo-100 rounded-[2rem] p-6 sm:p-8 relative overflow-hidden">
                        {/* Certified Seal background */}
                        <div className="absolute right-[-20px] top-[-20px] text-indigo-100 pointer-events-none opacity-20">
                          <ShieldCheck className="w-48 h-48" />
                        </div>

                        <div className="relative z-10 space-y-6">
                          <div className="flex flex-wrap justify-between items-center gap-4 border-b border-indigo-100 pb-4">
                            <div className="flex items-center gap-2 text-indigo-800">
                              <Award className="w-5 h-5 shrink-0" />
                              <span className="text-sm font-extrabold uppercase tracking-widest text-indigo-700">Official AI Technical Assessment Matrix</span>
                            </div>
                            <button
                              onClick={sendCertifiedMail}
                              disabled={isCertifying || certifiedEmailSent}
                              className={`px-4.5 py-2.5 rounded-xl font-bold text-xs shadow-md transition-all flex items-center gap-2 cursor-pointer ${certifiedEmailSent ? 'bg-emerald-600 text-white shadow-emerald-600/15' : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-600/15'} disabled:opacity-75`}
                            >
                              {isCertifying ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  Certifying...
                                </>
                              ) : certifiedEmailSent ? (
                                <>
                                  <ShieldCheck className="w-4 h-4" />
                                  SENT CERTIFIED WITH MAIL
                                </>
                              ) : (
                                <>
                                  <Mail className="w-4 h-4" />
                                  SEND CERTIFIED MAIL
                                </>
                              )}
                            </button>
                          </div>

                          <div className="prose max-w-none text-slate-800">
                            {renderMarkdown(analysisResult)}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-20 text-center text-slate-400">
                      <Brain className="w-16 h-16 text-slate-200 mb-4" />
                      <h4 className="text-sm font-bold uppercase tracking-wider text-slate-500">No Assessment Loaded</h4>
                      <p className="text-xs text-slate-400 max-w-sm mt-1 font-medium">Click the "Generate AI Performance Audit" button to trigger the deep engineering audit protocol.</p>
                    </div>
                  )}
                </AnimatePresence>
              </>
            ) : (
              <div className="flex items-center justify-center h-full text-slate-400">
                Please select an employee from the directory.
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Project Matching Engine Tab */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 bg-white p-6 rounded-[2rem] border border-slate-200 shadow-sm space-y-6">
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <Zap className="w-4.5 h-4.5 text-primary" />
              Describe Scope & Requirements
            </h3>

            <div className="space-y-4">
              <textarea
                value={projectDescription}
                onChange={(e) => setProjectDescription(e.target.value)}
                placeholder="Example: We need a Graphic Designer to create aesthetic custom smart switch faceplate designs (laser-engraved icons, acrylic touch panels, and retail packaging), or a Firmware/Hardware engineer for sensor integration."
                rows={8}
                className="w-full py-3.5 px-4 rounded-2xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary text-sm font-medium"
              />

              <button
                onClick={runProjectMatching}
                disabled={isMatching || !projectDescription.trim()}
                className="w-full py-4 bg-slate-900 text-white font-bold text-xs rounded-2xl shadow-lg hover:bg-slate-800 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isMatching ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Running Match Algorithm...
                  </>
                ) : (
                  <>
                    <Search className="w-4 h-4" />
                    Analyze & Match Candidates
                  </>
                )}
              </button>
            </div>

            <div className="bg-slate-50 p-5 rounded-2xl border border-slate-100 space-y-3">
              <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Algorithmic Criteria</h4>
              <ul className="space-y-2 text-xs text-slate-500 font-medium">
                <li className="flex items-center gap-2">
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  Stated primary engineering role
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  Historical completed task similarities
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  Active pending workload capacity
                </li>
              </ul>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white p-8 rounded-[2.5rem] border border-slate-200 shadow-sm min-h-[500px]">
            <AnimatePresence mode="wait">
              {matchResults ? (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="space-y-6"
                >
                  <div className="flex items-center gap-2 text-slate-800 border-b pb-4">
                    <Zap className="w-5 h-5 text-amber-500 shrink-0" />
                    <span className="text-sm font-extrabold uppercase tracking-widest">Calculated Team Match Matrix</span>
                  </div>
                  <div className="prose max-w-none text-slate-800 bg-slate-50/50 p-6 rounded-2xl border border-slate-150">
                    {renderMarkdown(matchResults)}
                  </div>
                </motion.div>
              ) : (
                <div className="flex flex-col items-center justify-center py-20 h-full text-center text-slate-400">
                  <Search className="w-16 h-16 text-slate-200 mb-4" />
                  <h4 className="text-sm font-bold uppercase tracking-wider text-slate-500">Ready to Match</h4>
                  <p className="text-xs text-slate-400 max-w-sm mt-1 font-medium">Input your engineering requirements on the left, and run the matching engine to find the ideal match inside your engineering pool.</p>
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </div>
  );
}
