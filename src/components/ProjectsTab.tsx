import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc, arrayUnion } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useUsers } from '../contexts/AppDataContext';
import { motion, AnimatePresence } from 'motion/react';
import { ModalShell } from './ui/ModalShell';
import { 
  Briefcase, Building, Calendar, DollarSign, Target, Plus, X, 
  FileText, Clock, CheckCircle2, Ban, Search, Link as LinkIcon, Trash2,
  CheckSquare, MessageSquare, TrendingUp, Presentation, GripVertical,
  Brain, ShieldAlert, Sparkles, Filter, List, LayoutGrid, AlertTriangle,
  Award, CornerDownRight, ChevronRight, CheckCircle, RefreshCw, BarChart2,
  Lightbulb
} from 'lucide-react';
import { format, isPast, isToday } from 'date-fns';
import { getGeminiClient, Type } from '../lib/gemini';
import { 
  BarChart, Bar, Cell, PieChart, Pie, ResponsiveContainer, XAxis, YAxis, Tooltip 
} from 'recharts';
import toast from 'react-hot-toast';

const PROJECT_TYPES = ['Investor Pitch', 'Government Initiative', 'Grant', 'Partnership', 'Internal Development'];
const STATUSES = ['Draft', 'Submitted', 'Under Review', 'Approved', 'Rejected'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];

const statusColors: Record<string, { bg: string, text: string, border: string, icon: any, colBg: string }> = {
  'Draft': { bg: 'bg-slate-100', text: 'text-slate-600', border: 'border-slate-200', colBg: 'bg-slate-50/50', icon: FileText },
  'Submitted': { bg: 'bg-indigo-50', text: 'text-indigo-600', border: 'border-indigo-100', colBg: 'bg-indigo-50/20', icon: Target },
  'Under Review': { bg: 'bg-amber-50', text: 'text-amber-600', border: 'border-amber-100', colBg: 'bg-amber-50/20', icon: Clock },
  'Approved': { bg: 'bg-emerald-50', text: 'text-emerald-600', border: 'border-emerald-100', colBg: 'bg-emerald-50/20', icon: CheckCircle2 },
  'Rejected': { bg: 'bg-rose-50', text: 'text-rose-600', border: 'border-rose-100', colBg: 'bg-rose-50/20', icon: Ban },
};

const priorityColors: Record<string, { bg: string, text: string, dot: string }> = {
  'Low': { bg: 'bg-slate-100', text: 'text-slate-600', dot: 'bg-slate-400' },
  'Medium': { bg: 'bg-sky-50', text: 'text-sky-700', dot: 'bg-sky-500' },
  'High': { bg: 'bg-amber-50', text: 'text-amber-700', dot: 'bg-amber-500' },
  'Critical': { bg: 'bg-rose-50', text: 'text-rose-700', dot: 'bg-rose-600 animate-pulse' }
};

export default function ProjectsTab() {
  const { profile } = useAuth();
  const { users: teamUsers } = useUsers();
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  
  // Filtering & View state
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('All');
  const [filterPriority, setFilterPriority] = useState('All');
  const [filterLead, setFilterLead] = useState('All');
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  
  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'details' | 'checklist' | 'logs' | 'ai'>('details');
  const [formData, setFormData] = useState<any>({
    title: '', organization: '', type: PROJECT_TYPES[0], status: STATUSES[0], priority: 'Medium',
    deadline: '', budget: '', description: '', attachments: '', leadId: '',
    checklist: [], logs: [],
    // AI insights fields
    aiMilestones: [], aiPitchAngle: '', aiRiskScore: null, aiFeasibilityScore: null,
    aiRiskAnalysis: '', aiSwot: null, aiGeneratedAt: ''
  });

  const [newItemText, setNewItemText] = useState('');
  const [newLogText, setNewLogText] = useState('');
  
  // AI Loading State
  const [isAiGenerating, setIsAiGenerating] = useState(false);
  const [aiStep, setAiStep] = useState('');

  useEffect(() => {
    const unsubProjects = onSnapshot(collection(db, 'projects'), (snapshot) => {
      setProjects(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      setLoading(false);
    }, (error) => {
      console.error('Projects listener error:', error);
      setLoading(false);
    });

    return () => { unsubProjects(); };
  }, []);

  const openModal = (project?: any) => {
    setActiveTab('details');
    if (project) {
      setEditingId(project.id);
      setFormData({
        title: project.title || '',
        organization: project.organization || '',
        type: project.type || PROJECT_TYPES[0],
        status: project.status || STATUSES[0],
        priority: project.priority || 'Medium',
        deadline: project.deadline || '',
        budget: project.budget || '',
        description: project.description || '',
        attachments: project.attachments || '',
        leadId: project.leadId || '',
        checklist: project.checklist || [],
        logs: project.logs || [],
        aiMilestones: project.aiMilestones || [],
        aiPitchAngle: project.aiPitchAngle || '',
        aiRiskScore: project.aiRiskScore !== undefined ? project.aiRiskScore : null,
        aiFeasibilityScore: project.aiFeasibilityScore !== undefined ? project.aiFeasibilityScore : null,
        aiRiskAnalysis: project.aiRiskAnalysis || '',
        aiSwot: project.aiSwot || null,
        aiGeneratedAt: project.aiGeneratedAt || ''
      });
    } else {
      setEditingId(null);
      setFormData({
        title: '', organization: '', type: PROJECT_TYPES[0], status: STATUSES[0], priority: 'Medium',
        deadline: '', budget: '', description: '', attachments: '', leadId: profile?.uid || '',
        checklist: [], logs: [],
        aiMilestones: [], aiPitchAngle: '', aiRiskScore: null, aiFeasibilityScore: null,
        aiRiskAnalysis: '', aiSwot: null, aiGeneratedAt: ''
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async () => {
    if (!formData.title) return;
    try {
      const payload = {
        ...formData,
        updatedAt: new Date().toISOString()
      };
      if (editingId) {
        await updateDoc(doc(db, 'projects', editingId), payload);
      } else {
        await addDoc(collection(db, 'projects'), {
          ...payload,
          createdAt: new Date().toISOString()
        });
      }
      setIsModalOpen(false);
    } catch (error) {
      console.error("Error saving project: ", error);
    }
  };

  const handleDelete = async (id: string) => {
    if(window.confirm("Are you sure you want to delete this project?")) {
      await deleteDoc(doc(db, 'projects', id));
      setIsModalOpen(false);
    }
  };

  // --- Checklist & Logs Handlers ---
  const handleAddChecklist = () => {
    if (!newItemText.trim()) return;
    const newChecklist = [...formData.checklist, { id: Date.now().toString(), text: newItemText, completed: false }];
    setFormData({ ...formData, checklist: newChecklist });
    setNewItemText('');
  };
  
  const toggleChecklist = (id: string) => {
    const newChecklist = formData.checklist.map((c: any) => c.id === id ? { ...c, completed: !c.completed } : c);
    setFormData({ ...formData, checklist: newChecklist });
  };
  
  const handleAddLog = () => {
    if (!newLogText.trim()) return;
    const newLog = { id: Date.now().toString(), text: newLogText, date: new Date().toISOString(), uid: profile?.uid, name: profile?.name };
    const newLogs = [newLog, ...formData.logs];
    setFormData({ ...formData, logs: newLogs });
    setNewLogText('');
  };

  // --- Drag & Drop Handlers ---
  const handleDragStart = (e: React.DragEvent, id: string) => {
     e.dataTransfer.setData('projectId', id);
  };
  const handleDragOver = (e: React.DragEvent, status: string) => {
     e.preventDefault();
     setDragOverCol(status);
  };
  const handleDragLeave = (e: React.DragEvent) => {
     e.preventDefault();
     setDragOverCol(null);
  };
  const handleDrop = async (e: React.DragEvent, status: string) => {
     e.preventDefault();
     setDragOverCol(null);
     const id = e.dataTransfer.getData('projectId');
     if (id && projects.find(p => p.id === id)?.status !== status) {
         try {
            const logEntry = { 
               id: Date.now().toString(), 
               text: `Moved status to: ${status}`, 
               date: new Date().toISOString(), 
               uid: profile?.uid, 
               name: profile?.name 
            };
            await updateDoc(doc(db, 'projects', id), { 
                status: status, 
                updatedAt: new Date().toISOString(),
                logs: arrayUnion(logEntry)
            });
         } catch (err) { console.error('Error dragging project:', err); }
     }
  };

  // --- Direct Status / Priority updates from List View ---
  const handleQuickUpdate = async (id: string, updates: Record<string, any>) => {
    try {
      await updateDoc(doc(db, 'projects', id), {
        ...updates,
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error('Quick update failed:', err);
    }
  };

  // --- AI Model Generation ---
  const generateAiAssistedInsights = async () => {
    if (!formData.title || !formData.description) {
      toast.error("Please provide at least a Project Title and brief Description to run AI strategic insights.");
      return;
    }
    setIsAiGenerating(true);
    setAiStep("Initializing Neural Matrix...");
    
    try {
      setTimeout(() => setAiStep("Analyzing Market Context & Demands..."), 1000);
      setTimeout(() => setAiStep("Drafting Tailored Pitching Tactics..."), 2000);
      setTimeout(() => setAiStep("Assessing Risk Factors & Milestones..."), 3200);

      const response = await getGeminiClient().models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are a Senior Silicon Valley Venture Architech, Elite Bid Manager, and Business Strategy Expert.
Please analyze this project initiative proposal details:
- Title: "${formData.title}"
- Option/Type: "${formData.type}"
- Target Organization: "${formData.organization || 'Unspecified target enterprise/entity'}"
- Budget/Value Parameter: "${formData.budget || 'Unspecified'}"
- Current Status: "${formData.status}"
- Description/Notes: "${formData.description}"

Perform an exceptionally rigorous strategy planning bid assessment and SWOT audit. Provide output strictly matching this schema:
1. "pitchAngle": highly persuasive 2-sentence pitch formulation aiming at this project type and target audience.
2. "milestones": String array (Exactly 5 distinct target actions/hard deliverables needed to bring this bid to success).
3. "swot": Object containing "strengths", "weaknesses", "opportunities", and "threats". (Each being a string array of exactly 3 concise bullet points).
4. "riskScore": integer from 0 (very secure/safe check) to 100 (extreme danger / resource risk).
5. "feasibilityScore": integer from 0 (impossible) to 100 (ready-to-go plug-and-play).
6. "riskAnalysis": A brief paragraph outlining active bottlenecks, key contingencies, and overall strategic success assessment.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            // @ts-ignore
            type: Type.OBJECT,
            properties: {
              pitchAngle: { type: Type.STRING },
              milestones: { type: Type.ARRAY, items: { type: Type.STRING } },
              swot: {
                type: Type.OBJECT,
                properties: {
                  strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
                  weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
                  opportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
                  threats: { type: Type.ARRAY, items: { type: Type.STRING } }
                }
              },
              riskScore: { type: Type.INTEGER },
              feasibilityScore: { type: Type.INTEGER },
              riskAnalysis: { type: Type.STRING }
            },
            required: ['pitchAngle', 'milestones', 'swot', 'riskScore', 'feasibilityScore', 'riskAnalysis']
          }
        }
      });

      const data = JSON.parse(response.text || '{}');
      setFormData((prev: any) => ({
        ...prev,
        aiMilestones: data.milestones || [],
        aiPitchAngle: data.pitchAngle || '',
        aiRiskScore: data.riskScore !== undefined ? data.riskScore : 50,
        aiFeasibilityScore: data.feasibilityScore !== undefined ? data.feasibilityScore : 50,
        aiRiskAnalysis: data.riskAnalysis || '',
        aiSwot: data.swot || null,
        aiGeneratedAt: new Date().toISOString()
      }));

    } catch (e) {
      console.error("AI Generation error:", e);
      toast.error("Smart proposal analysis failed. Details: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setIsAiGenerating(false);
      setAiStep('');
    }
  };

  // Convert AI generated milestones into actual interactive checklist
  const applyAiMilestonesToChecklist = () => {
    if (!formData.aiMilestones || formData.aiMilestones.length === 0) return;
    const itemsToAdd = formData.aiMilestones.map((milestoneText: string, idx: number) => ({
      id: `ai-${Date.now()}-${idx}`,
      text: milestoneText,
      completed: false
    }));
    setFormData((prev: any) => ({
      ...prev,
      checklist: [...prev.checklist, ...itemsToAdd]
    }));
    // Clear aiMilestones so it looks accepted
    setFormData((prev: any) => ({ ...prev, aiMilestones: [] }));
    setActiveTab('checklist');
  };

  // --- Calculations for Analytics ---
  const filteredProjects = projects.filter(p => {
    const matchesSearch = p.title?.toLowerCase().includes(search.toLowerCase()) || 
                          p.organization?.toLowerCase().includes(search.toLowerCase()) ||
                          p.description?.toLowerCase().includes(search.toLowerCase());
    const matchesType = filterType === 'All' || p.type === filterType;
    const matchesPriority = filterPriority === 'All' || p.priority === filterPriority;
    const matchesLead = filterLead === 'All' || p.leadId === filterLead;
    return matchesSearch && matchesType && matchesPriority && matchesLead;
  });

  const pipelineValue = projects.reduce((acc, p) => {
     if (['Submitted', 'Under Review'].includes(p.status)) {
         const val = parseFloat((p.budget || '').replace(/[^0-9.]/g, ''));
         return acc + (isNaN(val) ? 0 : val);
     }
     return acc;
  }, 0);

  const approvedCount = projects.filter(p => p.status === 'Approved').length;
  const rejectedCount = projects.filter(p => p.status === 'Rejected').length;
  const totalConcluded = approvedCount + rejectedCount;
  const winRate = totalConcluded > 0 ? Math.round((approvedCount / totalConcluded) * 100) : 0;
  
  // Custom smart KPI metrics
  const activeCount = projects.filter(p => ['Submitted', 'Under Review'].includes(p.status)).length;
  const averageRisk = (() => {
    const rated = projects.filter(p => p.aiRiskScore !== undefined && p.aiRiskScore !== null);
    if (rated.length === 0) return 0;
    return Math.round(rated.reduce((sum, p) => sum + p.aiRiskScore, 0) / rated.length);
  })();

  // Charts data
  // 1. Pipeline distribution by status
  const statusChartData = STATUSES.map(stat => {
    const list = projects.filter(p => p.status === stat);
    const count = list.length;
    const totalVal = list.reduce((sum, p) => {
      const parsed = parseFloat((p.budget || '').replace(/[^0-9.]/g, ''));
      return sum + (isNaN(parsed) ? 0 : parsed);
    }, 0);
    return { name: stat, count, budget: totalVal };
  });

  // 2. Project counts by type
  const typeChartData = PROJECT_TYPES.map(type => {
    const count = projects.filter(p => p.type === type).length;
    return { name: type, value: count };
  });

  const TYPE_COLORS = ['#6366f1', '#3b82f6', '#0ea5e9', '#14b8a6', '#f59e0b'];

  if (loading) {
     return (
       <div className="flex flex-col items-center justify-center h-[500px] gap-4 w-full">
         <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600"></div>
         <p className="text-sm font-bold text-slate-500">Loading Pipeline State Engine...</p>
       </div>
     );
  }

  return (
    <div className="bg-white rounded-[2rem] border border-slate-200/80 shadow-sm overflow-hidden flex flex-col h-[calc(100vh-10rem)] min-h-[600px] transition-all">
      
      {/* Header Toolbar & KPIs */}
      <div className="p-6 border-b border-slate-200/80 flex flex-col gap-5 bg-slate-50/50">
        
        {/* Main Title & Action Switches */}
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div>
            <div className="flex items-center gap-2">
               <span className="p-1 px-2.5 bg-indigo-50 text-indigo-700 text-xs font-black tracking-wider uppercase rounded-md border border-indigo-100">Smart Hub</span>
               <h2 className="text-xl font-black text-slate-800 flex items-center gap-2 tracking-tight">
                  <Presentation className="w-6 h-6 text-indigo-600" />
                  Portfolio & Initiatives Pipeline
               </h2>
            </div>
            <p className="text-[13px] text-slate-400 mt-0.5 font-bold">Track bids, pitches, and government grants with intelligent AI risk assessments.</p>
          </div>
          
          <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
            {/* View switcher */}
            <div className="bg-slate-200/60 p-1 rounded-xl flex gap-1 shadow-inner">
               <button 
                 onClick={() => setViewMode('board')} 
                 className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${viewMode === 'board' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
               >
                 <LayoutGrid className="w-3.5 h-3.5" /> Board
               </button>
               <button 
                 onClick={() => setViewMode('list')} 
                 className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${viewMode === 'list' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
               >
                 <List className="w-3.5 h-3.5" /> Spreadsheet
               </button>
            </div>

            {/* Toggle Analytics */}
            <button 
              onClick={() => setShowAnalytics(!showAnalytics)} 
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all border ${showAnalytics ? 'bg-slate-800 text-white border-slate-800' : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-200'}`}
            >
              <BarChart2 className="w-4 h-4" /> 
              {showAnalytics ? "Hide Analytics" : "Show Analytics"}
            </button>

            {/* New pitch button */}
            <button onClick={() => openModal()} className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded-xl text-sm font-bold transition-all shadow-md shadow-indigo-100 hover:shadow-indigo-200">
              <Plus className="w-4 h-4" /> Register Pitch
            </button>
          </div>
        </div>

        {/* KPIs Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200/60 shadow-sm flex items-center justify-between">
            <div>
               <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">Pipeline Volume</p>
               <h3 className="text-lg font-black text-slate-800 mt-1">
                 {pipelineValue > 1e6 ? `${(pipelineValue / 1e6).toFixed(1)}M` : pipelineValue.toLocaleString()} <span className="text-xs font-bold text-slate-400">SAR</span>
               </h3>
               <p className="text-[10px] text-indigo-500 font-bold mt-0.5">Submitted / Reviewing</p>
            </div>
            <div className="p-2.5 bg-indigo-100 rounded-xl text-indigo-600">
               <DollarSign className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200/60 shadow-sm flex items-center justify-between">
            <div>
               <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">Funnel Success</p>
               <h3 className="text-lg font-black text-slate-800 mt-1">{winRate}%</h3>
               <p className="text-[10px] text-emerald-500 font-bold mt-0.5">Win/Loss Ratio</p>
            </div>
            <div className="p-2.5 bg-emerald-100 rounded-xl text-emerald-600">
               <TrendingUp className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200/60 shadow-sm flex items-center justify-between">
            <div>
               <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">Active Pipeline</p>
               <h3 className="text-lg font-black text-slate-800 mt-1">{activeCount} pitches</h3>
               <p className="text-[10px] text-slate-400 font-bold mt-0.5">Requiring attention</p>
            </div>
            <div className="p-2.5 bg-amber-100 rounded-xl text-amber-600">
               <Clock className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white p-4 rounded-2xl border border-slate-200/60 shadow-sm flex items-center justify-between">
            <div>
               <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">AI Risk Matrix</p>
               <h3 className="text-lg font-black text-slate-800 mt-1">{averageRisk > 0 ? `${averageRisk}/100` : 'N/A'}</h3>
               <p className="text-[10px] text-sky-500 font-bold mt-0.5">Avg Risk score</p>
            </div>
            <div className="p-2.5 bg-sky-100 rounded-xl text-sky-600">
               <Brain className="w-5 h-5 animate-pulse" />
            </div>
          </div>
        </div>

        {/* Dynamic Analytics Charts (Collapsible) */}
        <AnimatePresence>
          {showAnalytics && (
            <motion.div 
              initial={{ height: 0, opacity: 0 }} 
              animate={{ height: 'auto', opacity: 1 }} 
              exit={{ height: 0, opacity: 0 }} 
              className="overflow-hidden"
            >
              <div className="bg-white p-6 rounded-2xl border border-slate-200/80 grid grid-cols-1 md:grid-cols-2 gap-6 mt-2">
                 <div>
                    <h4 className="text-xs font-black text-slate-500 uppercase tracking-wider mb-4 flex items-center gap-1">
                      <BarChart2 className="w-4 h-4 text-indigo-500" /> Value Weight by Status (SAR)
                    </h4>
                    <div className="h-44">
                       <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={statusChartData}>
                             <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} tickLine={false} />
                             <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} />
                             <Tooltip formatter={(value) => [`${value.toLocaleString()} SAR`, 'Budget']} />
                             <Bar dataKey="budget" radius={[6, 6, 0, 0]}>
                                {statusChartData.map((entry, index) => (
                                   <Cell key={`cell-${index}`} fill={entry.name === 'Approved' ? '#10b981' : entry.name === 'Rejected' ? '#f43f5e' : '#6366f1'} />
                                ))}
                             </Bar>
                          </BarChart>
                       </ResponsiveContainer>
                    </div>
                 </div>

                 <div>
                    <h4 className="text-xs font-black text-slate-500 uppercase tracking-wider mb-4 flex items-center gap-1">
                      <Award className="w-4 h-4 text-emerald-500" /> Initiative Count by Type
                    </h4>
                    <div className="h-44 flex items-center">
                       <div className="flex-1 h-full">
                          <ResponsiveContainer width="100%" height="100%">
                             <PieChart>
                                <Pie 
                                  data={typeChartData} 
                                  innerRadius={35} 
                                  outerRadius={60} 
                                  paddingAngle={3} 
                                  dataKey="value"
                                >
                                   {typeChartData.map((entry, index) => (
                                      <Cell key={`cell-${index}`} fill={TYPE_COLORS[index % TYPE_COLORS.length]} />
                                   ))}
                                </Pie>
                                <Tooltip />
                             </PieChart>
                          </ResponsiveContainer>
                       </div>
                       <div className="w-48 space-y-1 bg-slate-50 p-3 rounded-xl border border-slate-100">
                          {typeChartData.map((item, index) => (
                             <div key={item.name} className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                                <div className="flex items-center gap-1.5 truncate">
                                   <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: TYPE_COLORS[index % TYPE_COLORS.length] }}></span>
                                   <span className="truncate">{item.name}</span>
                                </div>
                                <span className="text-slate-800">{item.value}</span>
                             </div>
                          ))}
                       </div>
                    </div>
                 </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Smart Filters bar */}
        <div className="flex flex-col md:flex-row gap-3 items-center bg-slate-100/50 p-2.5 rounded-xl border border-slate-200/50">
          <div className="relative w-full md:flex-1">
             <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
             <input 
               type="text" 
               placeholder="Search registry by title, client, or terms..." 
               value={search} onChange={e => setSearch(e.target.value)}
               className="pl-9 pr-4 py-2 w-full bg-white border border-slate-200 hover:border-slate-300 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-100 font-medium"
             />
          </div>

          <div className="flex flex-wrap gap-2 w-full md:w-auto">
             <div className="flex items-center gap-1.5 bg-white border border-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600">
                <Filter className="w-3.5 h-3.5 text-slate-400" />
                <span>Type:</span>
                <select value={filterType} onChange={e => setFilterType(e.target.value)} className="outline-none bg-transparent cursor-pointer font-extrabold pr-1">
                   <option value="All">All Types</option>
                   {PROJECT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
             </div>

             <div className="flex items-center gap-1.5 bg-white border border-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600">
                <Brain className="w-3.5 h-3.5 text-slate-400" />
                <span>Priority:</span>
                <select value={filterPriority} onChange={e => setFilterPriority(e.target.value)} className="outline-none bg-transparent cursor-pointer font-extrabold pr-1">
                   <option value="All">All Priorities</option>
                   {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
             </div>

             <div className="flex items-center gap-1.5 bg-white border border-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600">
                <Briefcase className="w-3.5 h-3.5 text-slate-400" />
                <span>Lead:</span>
                <select value={filterLead} onChange={e => setFilterLead(e.target.value)} className="outline-none bg-transparent cursor-pointer font-extrabold pr-1">
                   <option value="All">All Leads</option>
                   {teamUsers.map(u => <option key={u.uid} value={u.uid}>{u.name}</option>)}
                </select>
             </div>
          </div>
        </div>
      </div>

      {/* Main Board View */}
      {viewMode === 'board' ? (
        <div className="flex-1 overflow-x-auto overflow-y-hidden bg-slate-50/50 p-6">
          <div className="flex gap-6 h-full min-w-max pb-4">
             {STATUSES.map(status => {
               const columnProjects = filteredProjects.filter(p => p.status === status);
               const config = statusColors[status];
               const Icon = config.icon;
               const isDragOver = dragOverCol === status;

               return (
                 <div 
                    key={status} 
                    className="w-80 flex flex-col h-full rounded-2xl"
                    onDragOver={(e) => handleDragOver(e, status)}
                    onDragLeave={handleDragLeave}
                    onDrop={(e) => handleDrop(e, status)}
                 >
                    <div className="flex items-center justify-between mb-3 px-2 pointer-events-none">
                       <h3 className="font-extrabold text-[13px] uppercase tracking-wider text-slate-500 flex items-center gap-2">
                          <span className={`p-1.5 rounded-lg ${config.bg} ${config.text}`}><Icon className="w-3.5 h-3.5" /></span>
                          {status}
                       </h3>
                       <span className="bg-slate-200/80 text-slate-600 text-xs font-black px-2 py-0.5 rounded-md">{columnProjects.length}</span>
                    </div>
                    
                    <div className={`flex-1 ${config.colBg} border border-slate-200/50 rounded-2xl p-3 overflow-y-auto space-y-3 min-h-[150px] transition-all ${isDragOver ? 'ring-2 ring-indigo-500/80 bg-indigo-50/10' : ''}`}>
                       {columnProjects.map(project => {
                          const isLate = project.deadline && isPast(new Date(project.deadline)) && !isToday(new Date(project.deadline)) && project.status !== 'Approved';
                          const leadUser = teamUsers.find(u => u.uid === project.leadId);
                          const progress = project.checklist && project.checklist.length > 0 ? 
                                         Math.round((project.checklist.filter((c:any) => c.completed).length / project.checklist.length) * 100) : 0;
                          
                          const pColors = priorityColors[project.priority || 'Medium'];

                          return (
                            <motion.div 
                              layoutId={project.id}
                              key={project.id}
                              draggable
                              onDragStart={(e: any) => handleDragStart(e, project.id)}
                              onClick={() => openModal(project)}
                              className="bg-white p-4.5 rounded-xl border border-slate-200 hover:border-indigo-400 hover:shadow-lg hover:-translate-y-0.5 transition-all cursor-grab active:cursor-grabbing group shadow-sm flex flex-col gap-2 relative"
                            >
                               <div className="flex justify-between items-center">
                                 <span className="text-[9px] font-black uppercase tracking-wider text-indigo-600 bg-indigo-50/80 px-2 py-0.5 rounded-sm">
                                   {project.type}
                                 </span>
                                 <div className="flex items-center gap-1.5">
                                    {project.priority && (
                                       <span className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded flex items-center gap-1 ${pColors.bg} ${pColors.text}`}>
                                          <span className={`w-1.5 h-1.5 rounded-full ${pColors.dot}`}></span>
                                          {project.priority}
                                       </span>
                                    )}
                                    <GripVertical className="w-3.5 h-3.5 text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity" />
                                 </div>
                               </div>
                               
                               <div>
                                 <h4 className="font-extrabold text-slate-800 text-sm mb-0.5 leading-snug group-hover:text-indigo-600 transition-colors truncate">{project.title}</h4>
                                 {project.organization && (
                                    <p className="text-[11px] font-semibold text-slate-400 flex items-center gap-1">
                                       <Building className="w-3 h-3" /> {project.organization}
                                    </p>
                                 )}
                               </div>

                               <p className="text-[11px] font-medium text-slate-500 line-clamp-2 leading-relaxed bg-slate-50/50 p-2 rounded-lg border border-slate-100">
                                 {project.description || "No project description provided."}
                               </p>
                               
                               <div className="flex items-center justify-between pt-1 border-t border-slate-100 mt-1">
                                  <div className="flex items-center gap-2">
                                      {leadUser ? (
                                          <div className="w-5.5 h-5.5 rounded-full bg-slate-100 text-slate-700 font-extrabold text-[9px] flex items-center justify-center border border-slate-200 shrink-0" title={`Lead: ${leadUser.name}`}>
                                              {leadUser.name.split(' ').map((n: string) => n.charAt(0)).join('').toUpperCase()}
                                          </div>
                                      ) : (
                                          <div className="w-5.5 h-5.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 shrink-0 border-dashed text-[8px] flex items-center justify-center font-bold" title="Unassigned">UA</div>
                                      )}

                                      {project.checklist && project.checklist.length > 0 && (
                                         <div className="flex items-center gap-1 text-[10px] font-black text-slate-400" title="Milestone checklist">
                                            <CheckSquare className="w-3 h-3 text-slate-300" />
                                            {project.checklist.filter((c:any) => c.completed).length}/{project.checklist.length}
                                         </div>
                                      )}
                                      
                                      {project.aiRiskScore !== undefined && project.aiRiskScore !== null && (
                                         <div className="flex items-center gap-0.5 text-[9px] font-bold text-sky-600 bg-sky-50 px-1.5 py-0.5 rounded border border-sky-100" title="AI Feasibility and Risk analyzed">
                                            <Brain className="w-3 h-3 text-sky-500" /> Smart
                                         </div>
                                      )}
                                  </div>
                                  
                                  {project.deadline && (
                                     <div className={`flex items-center gap-1 text-[10px] font-bold ${isLate ? 'text-rose-500 bg-rose-50 px-1.5 py-0.5 rounded' : 'text-slate-400'}`}>
                                        <Calendar className="w-3 h-3" />
                                        {format(new Date(project.deadline), 'MMM d')}
                                     </div>
                                  )}
                               </div>

                               {/* Progress slider bar */}
                               {project.checklist && project.checklist.length > 0 && (
                                   <div className="w-full bg-slate-100 rounded-full h-1 mt-1 overflow-hidden" title={`${progress}% complete`}>
                                      <div className={`h-1 rounded-full transition-all ${progress === 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${progress}%` }}></div>
                                   </div>
                               )}
                            </motion.div>
                          )
                       })}
                       {columnProjects.length === 0 && (
                          <div className="h-28 border-2 border-dashed border-slate-200/80 rounded-xl flex flex-col items-center justify-center text-slate-400 font-bold text-[10px] uppercase tracking-wider bg-white/20 p-4">
                             <CornerDownRight className="w-4 h-4 mb-1 text-slate-300" />
                             Drop to transition
                          </div>
                       )}
                    </div>
                 </div>
               )
             })}
          </div>
        </div>
      ) : (
        /* Spreadsheet ListView */
        <div className="flex-1 overflow-auto bg-white p-4">
           {filteredProjects.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3">
                 <Search className="w-8 h-8 text-slate-300" />
                 <p className="text-sm font-bold text-slate-400">No projects match the active search criteria.</p>
              </div>
           ) : (
              <table className="w-full text-left border-collapse">
                 <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-black text-slate-400 uppercase tracking-wider bg-slate-50/60">
                       <th className="py-3 px-4">Title & client</th>
                       <th className="py-3 px-4">Category</th>
                       <th className="py-3 px-4">Value</th>
                       <th className="py-3 px-4">Priority</th>
                       <th className="py-3 px-4">Status</th>
                       <th className="py-3 px-4">Deadline</th>
                       <th className="py-3 px-4 text-center">Milestones</th>
                       <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-100">
                    {filteredProjects.map(project => {
                       const leadUser = teamUsers.find(u => u.uid === project.leadId);
                       const pct = project.checklist && project.checklist.length > 0 ? 
                                       Math.round((project.checklist.filter((c:any) => c.completed).length / project.checklist.length) * 100) : 0;
                       
                       const isLate = project.deadline && isPast(new Date(project.deadline)) && !isToday(new Date(project.deadline)) && project.status !== 'Approved';
                       const pColors = priorityColors[project.priority || 'Medium'];
                       const sColors = statusColors[project.status || 'Draft'];

                       return (
                          <tr key={project.id} className="hover:bg-slate-50/60 text-xs font-bold text-slate-700 transition-colors">
                             <td className="py-3 px-4 max-w-xs">
                                <button onClick={() => openModal(project)} className="text-left font-black text-slate-800 hover:text-indigo-600 block truncate">
                                   {project.title}
                                </button>
                                {project.organization ? (
                                   <span className="text-[10px] font-semibold text-slate-400 flex items-center gap-1.5 mt-0.5">
                                      <Building className="w-3 h-3" /> {project.organization}
                                      {leadUser && <span className="text-slate-300">| Lead: {leadUser.name}</span>}
                                   </span>
                                ) : (
                                   leadUser && <span className="text-[10px] font-semibold text-slate-400">Lead: {leadUser.name}</span>
                                )}
                             </td>
                             <td className="py-3 px-4">
                                <span className="text-[10px] font-black uppercase text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">
                                   {project.type}
                                </span>
                             </td>
                             <td className="py-3 px-4 text-slate-950 font-black">
                                {project.budget ? project.budget : '—'}
                             </td>
                             <td className="py-3 px-4">
                                <select 
                                  value={project.priority || 'Medium'} 
                                  onChange={(e) => handleQuickUpdate(project.id, { priority: e.target.value })}
                                  className={`outline-none border-none py-1 px-2 rounded font-extrabold text-[10px] ${pColors.bg} ${pColors.text}`}
                                >
                                   {PRIORITIES.map(pri => <option key={pri} value={pri}>{pri}</option>)}
                                </select>
                             </td>
                             <td className="py-3 px-4">
                                <select 
                                  value={project.status || 'Draft'} 
                                  onChange={(e) => handleQuickUpdate(project.id, { status: e.target.value })}
                                  className={`outline-none border-none py-1 px-2 rounded font-extrabold text-[10px] ${sColors.bg} ${sColors.text}`}
                                >
                                   {STATUSES.map(stat => <option key={stat} value={stat}>{stat}</option>)}
                                </select>
                             </td>
                             <td className="py-3 px-4">
                                <span className={isLate ? "text-rose-600 font-black" : "text-slate-500"}>
                                   {project.deadline ? format(new Date(project.deadline), 'MMM dd, yyyy') : '—'}
                                </span>
                             </td>
                             <td className="py-3 px-4 text-center">
                                <div className="inline-flex items-center gap-2">
                                   <span className="text-[10px] font-black text-slate-500">{pct}%</span>
                                   <div className="w-12 bg-slate-100 rounded-full h-1 overflow-hidden">
                                      <div className={`h-1 rounded-full ${pct === 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${pct}%` }}></div>
                                   </div>
                                </div>
                             </td>
                             <td className="py-3 px-4 text-right">
                                <div className="flex justify-end gap-2">
                                   <button onClick={() => openModal(project)} className="p-1 px-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-md transition-colors" title="Edit Full Project Card">
                                      Detail
                                   </button>
                                   {project.aiRiskScore && (
                                      <span className="p-1 bg-sky-50 text-sky-600 border border-sky-100 rounded-md" title="AI Strategic Insights Configured">
                                         <Brain className="w-3.5 h-3.5" />
                                      </span>
                                   )}
                                </div>
                             </td>
                          </tr>
                       );
                    })}
                 </tbody>
              </table>
           )}
        </div>
      )}

      {/* Project Modal with Tabs */}
      <ModalShell isOpen={isModalOpen} onClose={() => setIsModalOpen(false)}>
        <motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="bg-white rounded-3xl shadow-2xl relative z-10 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200"
        >
              {/* Modal Header */}
              <div className="px-6 py-4.5 border-b border-slate-150 flex justify-between items-center bg-slate-50/50 shrink-0">
                <div className="flex items-center gap-2">
                  {formData.aiRiskScore !== null && <Brain className="w-5 h-5 text-sky-500" />}
                  <h2 className="text-lg font-extrabold text-slate-800 truncate max-w-md">
                     {editingId ? formData.title : 'Register Launch Pitch / Bid'}
                  </h2>
                </div>
                <button onClick={() => setIsModalOpen(false)} className="p-1.5 hover:bg-slate-200 text-slate-400 hover:text-slate-600 rounded-full transition-colors"><X className="w-5 h-5"/></button>
              </div>

              {/* Tabs list (includes AI Insights tab) */}
              <div className="flex border-b border-slate-100 px-6 shrink-0 z-20 bg-white overflow-x-auto whitespace-nowrap">
                 <button onClick={() => setActiveTab('details')} className={`px-4 py-3 text-xs font-black uppercase tracking-wider border-b-2 transition-colors ${activeTab === 'details' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-400 hover:text-slate-800'}`}>Project Details</button>
                 <button onClick={() => setActiveTab('checklist')} className={`px-4 py-3 text-xs font-black uppercase tracking-wider border-b-2 transition-colors ${activeTab === 'checklist' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-400 hover:text-slate-800'}`}>Checklist ({formData.checklist?.length || 0})</button>
                 <button onClick={() => setActiveTab('logs')} className={`px-4 py-3 text-xs font-black uppercase tracking-wider border-b-2 transition-colors ${activeTab === 'logs' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-400 hover:text-slate-800'}`}>Updates & Feedback</button>
                 
                 <button 
                   onClick={() => setActiveTab('ai')} 
                   className={`px-4 py-3 text-xs font-black uppercase tracking-wider border-b-2 transition-colors flex items-center gap-1.5 ${activeTab === 'ai' ? 'border-sky-500 text-sky-600' : 'border-transparent text-indigo-400 hover:text-indigo-600'}`}
                 >
                    <Sparkles className="w-3.5 h-3.5 animate-bounce" /> 
                    AI Bid Insights {formData.aiRiskScore !== null && '✨'}
                 </button>
              </div>

              {/* Scrollable Content Pane */}
              <div className="p-6 overflow-y-auto flex-1 bg-white">
                 
                 {/* DETAILS TAB */}
                 {activeTab === 'details' && (
                     <div className="space-y-4 animate-fade-in text-slate-700">
                        <div>
                          <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1">Project/Initiative Title *</label>
                          <input type="text" value={formData.title} onChange={e => setFormData({...formData, title: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 font-extrabold text-slate-800" placeholder="E.g. Smart City Innovation Bid" />
                        </div>
                        
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1">Target Organization</label>
                            <div className="relative">
                               <Building className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                               <input type="text" value={formData.organization} onChange={e => setFormData({...formData, organization: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-4 py-2.5 text-sm outline-none focus:border-indigo-500 font-bold" placeholder="E.g. Ministry of Municipalities" />
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1">Estimated Budget / Value</label>
                            <div className="relative">
                               <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                               <input type="text" value={formData.budget} onChange={e => setFormData({...formData, budget: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-4 py-2.5 text-sm outline-none focus:border-indigo-500 font-bold" placeholder="E.g. 1,450,000 SAR" />
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-y border-slate-100 py-4 my-2">
                           <div>
                             <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1 text-slate-500">Assign Lead</label>
                             <select value={formData.leadId} onChange={e => setFormData({...formData, leadId: e.target.value})} className="w-full bg-white border border-slate-250 rounded-xl px-3 py-2.5 text-xs font-extrabold appearance-none outline-none focus:ring-2 focus:ring-indigo-100 cursor-pointer text-slate-700">
                               <option value="">Unassigned</option>
                               {teamUsers.map(u => <option key={u.uid} value={u.uid}>{u.name}</option>)}
                             </select>
                           </div>
                           <div>
                             <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1 text-slate-500">Current Status</label>
                             <select value={formData.status} onChange={e => setFormData({...formData, status: e.target.value})} className="w-full bg-white border border-slate-250 rounded-xl px-3 py-2.5 text-xs font-extrabold appearance-none outline-none focus:ring-2 focus:ring-indigo-100 cursor-pointer text-slate-700">
                               {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                             </select>
                           </div>
                           <div>
                             <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1 text-slate-500">Pipeline Priority</label>
                             <select value={formData.priority} onChange={e => setFormData({...formData, priority: e.target.value})} className="w-full bg-white border border-slate-250 rounded-xl px-3 py-2.5 text-xs font-extrabold appearance-none outline-none focus:ring-2 focus:ring-indigo-100 cursor-pointer text-slate-700">
                               {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
                             </select>
                           </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                           <div>
                             <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1">Deadline Date</label>
                             <input type="date" value={formData.deadline} onChange={e => setFormData({...formData, deadline: e.target.value})} className="w-full bg-white border border-slate-250 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-700 outline-none" />
                           </div>
                           <div>
                             <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1">Project Type Category</label>
                             <select value={formData.type} onChange={e => setFormData({...formData, type: e.target.value})} className="w-full bg-white border border-slate-250 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-705 outline-none cursor-pointer">
                               {PROJECT_TYPES.map(k => <option key={k} value={k}>{k}</option>)}
                             </select>
                           </div>
                        </div>

                        <div>
                          <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1">Scope Details & Pitches Summary</label>
                          <textarea value={formData.description} onChange={e => setFormData({...formData, description: e.target.value})} rows={3} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-indigo-500 font-medium resize-none text-slate-800" placeholder="Describe client requirements, bid scopes, technology requirements..."></textarea>
                        </div>

                        <div>
                          <label className="block text-xs font-extrabold text-slate-500 uppercase tracking-wider mb-1">Shared Deliverables Link (Google Drive, Docs, Box...)</label>
                          <div className="relative">
                             <LinkIcon className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                             <input type="url" value={formData.attachments} onChange={e => setFormData({...formData, attachments: e.target.value})} className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-4 py-2.5 text-sm outline-none focus:border-indigo-500 font-medium text-indigo-600" placeholder="https://drive.google.com/drive/folders/..." />
                          </div>
                          {formData.attachments && (
                            <a href={formData.attachments} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 mt-2 text-xs font-black text-indigo-600 hover:text-indigo-800 hover:underline">
                              Navigate to Client Folder ↗
                            </a>
                          )}
                        </div>
                     </div>
                 )}

                 {/* CHECKLIST TAB */}
                 {activeTab === 'checklist' && (
                     <div className="space-y-4 animate-fade-in flex flex-col h-full text-slate-750">
                        <p className="text-xs font-bold text-slate-400">Add milestones and delivery metrics requested by the client or tender. Use the Smart AI tab to draft these instantly!</p>
                        <div className="flex gap-2">
                            <input 
                               type="text" 
                               value={newItemText} 
                               onChange={e => setNewItemText(e.target.value)}
                               onKeyDown={e => e.key === 'Enter' && handleAddChecklist()}
                               placeholder="Type customized criteria or milestone..." 
                               className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs outline-none focus:border-indigo-500 font-bold"
                            />
                            <button onClick={handleAddChecklist} className="bg-indigo-650 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-xl font-black text-xs transition-colors shadow-sm shadow-indigo-100">Add Action</button>
                        </div>
                        <div className="space-y-2 mt-2 flex-1 max-h-[300px] overflow-y-auto pr-1">
                           {formData.checklist?.length === 0 ? (
                               <div className="text-center py-10 border border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
                                   <CheckSquare className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                                   <p className="text-xs font-bold text-slate-400">No active milestones configured.</p>
                               </div>
                           ) : formData.checklist?.map((item: any) => (
                               <div key={item.id} className="flex items-start gap-3 p-3 bg-slate-50/70 rounded-xl border border-slate-100 hover:border-slate-200 transition-colors group">
                                  <button onClick={() => toggleChecklist(item.id)} className={`mt-0.5 w-4.5 h-4.5 rounded border flex flex-shrink-0 items-center justify-center transition-colors ${item.completed ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-350 bg-white hover:border-indigo-400'}`}>
                                     {item.completed && <CheckCircle className="w-3.5 h-3.5" />}
                                  </button>
                                  <p className={`text-xs font-bold flex-1 leading-relaxed ${item.completed ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{item.text}</p>
                                  <button onClick={() => {
                                      setFormData({...formData, checklist: formData.checklist.filter((c:any) => c.id !== item.id)})
                                  }} className="text-slate-300 hover:text-rose-500 focus:outline-none opacity-0 group-hover:opacity-100 transition-opacity">
                                      <X className="w-4 h-4"/>
                                  </button>
                               </div>
                           ))}
                        </div>
                     </div>
                 )}

                 {/* LOGS TAB */}
                 {activeTab === 'logs' && (
                     <div className="space-y-4 animate-fade-in flex flex-col h-full text-slate-800">
                        <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                           <textarea 
                              value={newLogText} 
                              onChange={e => setNewLogText(e.target.value)}
                              placeholder="Add meeting minutes, investor feedback comments, or pipeline updates..." 
                              className="w-full bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs outline-none focus:border-indigo-500 font-medium resize-none mb-3"
                              rows={2}
                           />
                           <div className="flex justify-end">
                              <button onClick={handleAddLog} disabled={!newLogText.trim()} className="bg-slate-800 hover:bg-slate-900 text-white px-5 py-1.5 rounded-lg text-xs font-bold transition-all disabled:opacity-50">Log Update</button>
                           </div>
                        </div>

                        <div className="space-y-3 max-h-[250px] overflow-y-auto pr-1">
                           {formData.logs?.length === 0 ? (
                               <p className="text-xs font-bold text-slate-400 text-center py-8">No specific milestone logs reported.</p>
                           ) : formData.logs?.map((log: any) => (
                               <div key={log.id} className="p-3 rounded-xl border border-slate-100 bg-white shadow-xs flex items-start gap-2.5">
                                   <div className="w-6.5 h-6.5 rounded-full bg-slate-100 text-slate-600 font-extrabold text-[9px] flex items-center justify-center border border-slate-200 shrink-0">
                                      {log.name?.charAt(0).toUpperCase() || 'U'}
                                   </div>
                                   <div className="flex-1">
                                      <div className="flex justify-between items-center mb-0.5">
                                         <span className="font-extrabold text-slate-800 text-[11px]">{log.name || 'Anonymous User'}</span>
                                         <span className="text-[9px] font-bold text-slate-400">{format(new Date(log.date), 'MMM d, h:mm a')}</span>
                                      </div>
                                      <p className="text-[11.5px] text-slate-500 leading-relaxed font-bold">{log.text}</p>
                                   </div>
                               </div>
                           ))}
                        </div>
                     </div>
                 )}

                 {/* SMART AI INSIGHTS TAB */}
                 {activeTab === 'ai' && (
                     <div className="space-y-5 animate-fade-in text-slate-700">
                        
                        {/* Top Action Card */}
                        <div className="p-5.5 rounded-2xl bg-gradient-to-br from-indigo-900 via-slate-900 to-indigo-950 text-white border border-indigo-950 shadow-md relative overflow-hidden flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                           {/* Decorative glow background */}
                           <div className="absolute -right-16 -bottom-16 w-44 h-44 bg-indigo-500/20 blur-[50px] rounded-full pointer-events-none"></div>

                           <div className="relative z-10">
                              <h3 className="text-sm font-black flex items-center gap-2 tracking-tight">
                                <Brain className="w-4.5 h-4.5 text-sky-400" />
                                Smart Advisor & Win Tactics
                              </h3>
                              <p className="text-[11px] text-indigo-200 max-w-sm font-semibold mt-1">Generate deep strategic audits, SWOT matrices, critical risk metrics, and custom milestones via Gemini model.</p>
                           </div>

                           <button 
                             onClick={generateAiAssistedInsights} 
                             disabled={isAiGenerating}
                             className="relative z-10 shrink-0 px-4 py-2 bg-gradient-to-r from-sky-400 to-indigo-500 hover:from-sky-500 hover:to-indigo-650 text-slate-950 font-black text-xs rounded-xl flex items-center gap-2 shadow shadow-sky-300/10 transition-all disabled:opacity-55 cursor-pointer"
                           >
                             <Sparkles className="w-3.5 h-3.5 text-slate-950" />
                             {isAiGenerating ? "Thinking..." : (formData.aiRiskScore !== null ? "Re-Audit Proposal" : "Run Strategic Advisor")}
                           </button>
                        </div>

                        {/* Loading State Animation */}
                        {isAiGenerating && (
                           <div className="py-12 flex flex-col items-center justify-center gap-4 bg-slate-50 border border-slate-100 rounded-2xl">
                              <div className="relative">
                                 <div className="w-16 h-16 rounded-full border-4 border-indigo-100 border-t-indigo-600 animate-spin"></div>
                                 <Brain className="w-6 h-6 text-indigo-500 absolute inset-0 m-auto animate-pulse" />
                              </div>
                              <div className="text-center">
                                 <p className="text-xs font-black text-slate-700">{aiStep}</p>
                                 <p className="text-[10px] text-slate-400 font-extrabold mt-1">Gemini AI is parsing description parameters...</p>
                              </div>
                           </div>
                        )}

                        {/* Loaded Strategic Data Screen */}
                        {!isAiGenerating && formData.aiRiskScore !== null && (
                           <div className="space-y-5">
                              
                              {/* Risk / Feasibility score meters */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                 {/* Risk gauge */}
                                 <div className="p-4 rounded-xl border border-rose-100 bg-rose-50/10 flex items-center gap-4">
                                    <div className="p-3 bg-rose-50 rounded-xl text-rose-500">
                                       <ShieldAlert className="w-5 h-5" />
                                    </div>
                                    <div className="flex-1">
                                       <span className="text-[10px] font-black text-rose-500 uppercase tracking-widest block">Neural Risk Rating</span>
                                       <div className="flex items-baseline gap-1.5 mt-0.5">
                                          <h4 className="text-lg font-black text-slate-800">{formData.aiRiskScore} <span className="text-xs font-bold text-slate-400">/ 100</span></h4>
                                          <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-sm ${formData.aiRiskScore > 65 ? 'bg-rose-100 text-rose-700' : formData.aiRiskScore > 35 ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                                             {formData.aiRiskScore > 65 ? 'High Risk' : formData.aiRiskScore > 35 ? 'Moderate Risk' : 'Low Risk'}
                                          </span>
                                       </div>
                                       <div className="w-full bg-slate-100 rounded-full h-1.5 mt-2 overflow-hidden">
                                          <div className="bg-rose-500 h-1.5 rounded-full" style={{ width: `${formData.aiRiskScore}%` }}></div>
                                       </div>
                                    </div>
                                 </div>

                                 {/* Feasibility gauge */}
                                 <div className="p-4 rounded-xl border border-emerald-100 bg-emerald-50/10 flex items-center gap-4">
                                    <div className="p-3 bg-emerald-50 rounded-xl text-emerald-500">
                                       <Award className="w-5 h-5" />
                                    </div>
                                    <div className="flex-1">
                                       <span className="text-[10px] font-black text-emerald-500 uppercase tracking-widest block">Feasibility Rating</span>
                                       <div className="flex items-baseline gap-1.5 mt-0.5">
                                          <h4 className="text-lg font-black text-slate-800">{formData.aiFeasibilityScore} <span className="text-xs font-bold text-slate-400">/ 100</span></h4>
                                          <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-sm ${formData.aiFeasibilityScore > 70 ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-10s text-slate-500'}`}>
                                             {formData.aiFeasibilityScore > 70 ? 'Optimal' : formData.aiFeasibilityScore > 40 ? 'Viable' : 'Difficult'}
                                          </span>
                                       </div>
                                       <div className="w-full bg-slate-100 rounded-full h-1.5 mt-2 overflow-hidden">
                                          <div className="bg-emerald-500 h-1.5 rounded-full" style={{ width: `${formData.aiFeasibilityScore}%` }}></div>
                                       </div>
                                    </div>
                                 </div>
                              </div>

                              {/* Persuasive Angle pitch angle */}
                              {formData.aiPitchAngle && (
                                 <div className="p-4.5 rounded-xl bg-sky-50/40 border border-sky-100">
                                    <h5 className="text-[11px] font-black text-sky-700 uppercase tracking-wider flex items-center gap-1.5 mb-1">
                                       <Lightbulb className="w-3.5 h-3.5 text-sky-500" /> Strategic Pitch formulation Angle
                                    </h5>
                                    <p className="text-xs font-extrabold text-slate-700 leading-relaxed italic">
                                       "{formData.aiPitchAngle}"
                                    </p>
                                 </div>
                              )}

                              {/* SWOT matrix */}
                              {formData.aiSwot && (
                                 <div className="space-y-2">
                                    <h5 className="text-[11px] font-black text-slate-500 uppercase tracking-wider">SWOT Intelligence Grid</h5>
                                    <div className="grid grid-cols-2 gap-3.5">
                                       {/* Strengths */}
                                       <div className="p-3 border border-emerald-100/80 bg-emerald-50/5 rounded-xl">
                                          <span className="text-[10px] font-black uppercase text-emerald-600 block mb-1.5">💪 Strengths</span>
                                          <ul className="space-y-1">
                                             {formData.aiSwot.strengths?.map((s: string, idx: number) => (
                                                <li key={idx} className="text-[10px] text-slate-600 leading-tight font-semibold flex items-start gap-1">
                                                   <span className="text-emerald-500 mt-0.5">•</span> <span>{s}</span>
                                                </li>
                                             ))}
                                          </ul>
                                       </div>

                                       {/* Weaknesses */}
                                       <div className="p-3 border border-amber-100/80 bg-amber-50/5 rounded-xl">
                                          <span className="text-[10px] font-black uppercase text-amber-600 block mb-1.5">⚠️ Weaknesses</span>
                                          <ul className="space-y-1">
                                             {formData.aiSwot.weaknesses?.map((w: string, idx: number) => (
                                                <li key={idx} className="text-[10px] text-slate-600 leading-tight font-semibold flex items-start gap-1">
                                                   <span className="text-amber-500 mt-0.5">•</span> <span>{w}</span>
                                                </li>
                                             ))}
                                          </ul>
                                       </div>

                                       {/* Opportunities */}
                                       <div className="p-3 border border-indigo-105/80 bg-indigo-50/5 rounded-xl">
                                          <span className="text-[10px] font-black uppercase text-indigo-500 block mb-1.5">🚀 Opportunities</span>
                                          <ul className="space-y-1">
                                             {formData.aiSwot.opportunities?.map((o: string, idx: number) => (
                                                <li key={idx} className="text-[10px] text-slate-600 leading-tight font-semibold flex items-start gap-1">
                                                   <span className="text-indigo-500 mt-0.5">•</span> <span>{o}</span>
                                                </li>
                                             ))}
                                          </ul>
                                       </div>

                                       {/* Threats */}
                                       <div className="p-3 border border-rose-100/80 bg-rose-50/5 rounded-xl">
                                          <span className="text-[10px] font-black uppercase text-rose-500 block mb-1.5">⚡ Threats</span>
                                          <ul className="space-y-1">
                                             {formData.aiSwot.threats?.map((t: string, idx: number) => (
                                                <li key={idx} className="text-[10px] text-slate-600 leading-tight font-semibold flex items-start gap-1">
                                                   <span className="text-rose-400 mt-0.5">•</span> <span>{t}</span>
                                                </li>
                                             ))}
                                          </ul>
                                       </div>
                                    </div>
                                 </div>
                              )}

                              {/* Brief strategic recommendations analysis text */}
                              {formData.aiRiskAnalysis && (
                                 <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                                    <h5 className="text-[11px] font-black text-slate-500 uppercase tracking-wider mb-2">Core Strategic Recommendations</h5>
                                    <p className="text-xs text-slate-600 leading-relaxed font-semibold">
                                       {formData.aiRiskAnalysis}
                                    </p>
                                 </div>
                              )}

                              {/* Draft Milestones & Apply Button */}
                              {formData.aiMilestones && formData.aiMilestones.length > 0 && (
                                 <div className="p-5.5 rounded-2xl bg-slate-900 text-white border border-slate-950 flex flex-col gap-4">
                                    <div>
                                       <h5 className="text-xs font-black text-sky-400 uppercase tracking-wide flex items-center gap-1.5">
                                          <CheckCircle className="w-4 h-4 text-sky-400" /> AI Drafted Milestones / Requirements
                                       </h5>
                                       <p className="text-[10.5px] text-slate-400 font-medium mt-1">Accept guidelines suggested by our strategy matrix to directly append them to your interactive criteria checklist.</p>
                                    </div>
                                    
                                    <div className="space-y-2">
                                       {formData.aiMilestones.map((text: string, index: number) => (
                                          <div key={index} className="flex items-start gap-2 text-xs font-bold bg-slate-800/80 p-2.5 rounded-lg border border-slate-700/60 leading-relaxed">
                                             <span className="text-sky-400 text-[10px] px-1.5 py-0.2 bg-slate-900 rounded border border-slate-700 shrink-0">#{index+1}</span>
                                             <span>{text}</span>
                                          </div>
                                       ))}
                                    </div>

                                    <div className="flex justify-end pt-1">
                                       <button 
                                         onClick={applyAiMilestonesToChecklist} 
                                         className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs rounded-xl flex items-center gap-1.5 shadow"
                                       >
                                          Apply Milestones to Checklist <ChevronRight className="w-4 h-4" />
                                       </button>
                                    </div>
                                 </div>
                              )}

                              {/* Footer timestamp */}
                              {formData.aiGeneratedAt && (
                                 <p className="text-[10px] font-bold text-slate-400 text-right mt-1">
                                    Audit generated at {format(new Date(formData.aiGeneratedAt), 'MMM dd yyyy, h:mm a')}
                                 </p>
                              )}
                           </div>
                        )}

                        {/* Initially empty state */}
                        {!isAiGenerating && formData.aiRiskScore === null && (
                           <div className="text-center py-16 px-4 bg-slate-50 border border-slate-150 rounded-2xl">
                              <Sparkles className="w-10 h-10 text-indigo-400/85 mx-auto mb-3 animate-pulse" />
                              <h4 className="text-sm font-black text-slate-700 tracking-tight">Strategy Matrix Unregistered</h4>
                              <p className="text-xs text-slate-400 font-bold max-w-sm mx-auto mt-1 leading-relaxed">Let Gemini evaluate resource allocations, identify potential bottleneck risks, compile client targets, and form a concrete blueprint to win.</p>
                           </div>
                        )}
                     </div>
                 )}
              </div>
              
              {/* Modal Actions Footer */}
              <div className="p-5 border-t border-slate-150 bg-slate-50 flex justify-between items-center shrink-0">
                 {editingId ? (
                   <button onClick={() => handleDelete(editingId)} className="p-2 text-rose-500 hover:bg-rose-100 rounded-xl transition-colors" title="Delete Bid Card">
                     <Trash2 className="w-5 h-5"/>
                   </button>
                 ) : <div></div>}
                 
                 <div className="flex gap-2">
                    <button onClick={() => setIsModalOpen(false)} className="px-5 py-2.5 rounded-xl font-bold text-slate-600 hover:bg-slate-200 transition-colors text-xs uppercase tracking-wide">Cancel</button>
                    <button onClick={handleSave} disabled={!formData.title} className="px-5 py-2.5 rounded-xl font-black text-white bg-indigo-650 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-md shadow-indigo-100 text-xs uppercase tracking-wider">
                      {editingId ? 'Modify Project' : 'Publish Project'}
                    </button>
                 </div>
              </div>
        </motion.div>
      </ModalShell>
    </div>
  );
}
