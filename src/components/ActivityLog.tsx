import React, { useState, useEffect, useMemo } from 'react';
import { collection, query, orderBy, onSnapshot, getDocs, limit } from 'firebase/firestore';
import { db, logActivity } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useAppData } from '../contexts/AppDataContext';
import { format, formatDistanceToNow, isAfter, subDays, startOfDay } from 'date-fns';
import { 
  CheckCircle2, PlusCircle, Edit3, FolderPlus, FileText, MessageSquare, 
  FileUp, Clock, Search, Filter, User, Activity, Calendar, AlertCircle, 
  BarChart2, RefreshCw, Layers, TrendingUp
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';

export interface ActivityItem {
  id: string;
  type: 'task_created' | 'task_completed' | 'task_updated' | 'product_created' | 'product_updated' | 'phase_created' | 'phase_updated' | 'report_submitted' | 'comment_added' | 'file_uploaded';
  userId: string;
  userName: string;
  userRole: string;
  targetId: string;
  targetTitle: string;
  description: string;
  timestamp: string;
}

export default function ActivityLog({ maxItems }: { maxItems?: number }) {
  const { profile } = useAuth();
  const { tasks: sharedTasks, dailyReports: sharedReports, products: sharedProducts, users: sharedUsers } = useAppData();
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [backfilling, setBackfilling] = useState(false);

  // Search and Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [userFilter, setUserFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('7d'); // 'today', '7d', '30d', 'all'

  // Dynamic user list gathered from logs for filtering
  const [usersInLogs, setUsersInLogs] = useState<{ uid: string; name: string }[]>([]);

  useEffect(() => {
    const fetchLimit = maxItems ? Math.max(maxItems * 2, 10) : 100;
    const qLogs = query(collection(db, 'activityLogs'), orderBy('timestamp', 'desc'), limit(fetchLimit));
    
    const unsubscribe = onSnapshot(qLogs, (snapshot) => {
      const logsList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ActivityItem));
      setActivities(logsList);
      
      // Extract unique users for filtering
      const userMap = new Map<string, string>();
      logsList.forEach(log => {
        if (log.userId && log.userName) {
          userMap.set(log.userId, log.userName);
        }
      });
      const extractedUsers = Array.from(userMap.entries()).map(([uid, name]) => ({ uid, name }));
      setUsersInLogs(extractedUsers);
      setLoading(false);
    }, (error) => {
      console.warn('ActivityLog listener paused:', (error as any)?.code || error.message);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [maxItems]);

  // Manual history backfill helper retained only if explicitly needed (never auto-triggered inside onSnapshot)

  // Filter & Search Evaluation
  const filteredActivities = useMemo(() => {
    const today = startOfDay(new Date());
    
    return activities.filter(activity => {
      // 1. Action type match
      if (typeFilter !== 'all') {
        if (typeFilter === 'tasks' && !activity.type.startsWith('task_')) return false;
        if (typeFilter === 'products' && !activity.type.startsWith('product') && !activity.type.startsWith('phase')) return false;
        if (typeFilter === 'reports' && activity.type !== 'report_submitted') return false;
        if (typeFilter === 'files' && activity.type !== 'file_uploaded') return false;
        if (typeFilter === 'comments' && activity.type !== 'comment_added') return false;
      }

      // 2. User match
      if (userFilter !== 'all' && activity.userId !== userFilter) {
        return false;
      }

      // 3. Date constraint
      if (dateFilter !== 'all' && activity.timestamp) {
        const activityDate = new Date(activity.timestamp);
        if (dateFilter === 'today' && activityDate < today) return false;
        if (dateFilter === '7d' && activityDate < subDays(today, 7)) return false;
        if (dateFilter === '30d' && activityDate < subDays(today, 30)) return false;
      }

      // 4. Keyword text search
      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase();
        const descMatch = activity.description?.toLowerCase().includes(q);
        const userMatch = activity.userName?.toLowerCase().includes(q);
        const titleMatch = activity.targetTitle?.toLowerCase().includes(q);
        return descMatch || userMatch || titleMatch;
      }

      return true;
    });
  }, [activities, searchQuery, typeFilter, userFilter, dateFilter]);

  // Paginated/Limited output
  const displayedActivities = useMemo(() => {
    if (maxItems) {
      return filteredActivities.slice(0, maxItems);
    }
    return filteredActivities;
  }, [filteredActivities, maxItems]);

  // Statistics for top summary
  const stats = useMemo(() => {
    const today = startOfDay(new Date());
    const actionsToday = activities.filter(a => new Date(a.timestamp) >= today).length;
    const completedTasksNum = activities.filter(a => a.type === 'task_completed').length;
    const reportsCount = activities.filter(a => a.type === 'report_submitted').length;
    
    // Find most active user
    const userActivityCount = new Map<string, number>();
    activities.forEach(a => {
      userActivityCount.set(a.userName, (userActivityCount.get(a.userName) || 0) + 1);
    });
    
    let activeUser = 'N/A';
    let maxActions = 0;
    userActivityCount.forEach((v, k) => {
      if (v > maxActions) {
        maxActions = v;
        activeUser = k;
      }
    });

    return { actionsToday, completedTasksNum, reportsCount, activeUser };
  }, [activities]);

  // Graph Data (Activity per day for the last 7 days)
  const graphData = useMemo(() => {
    const dataList = [];
    const today = startOfDay(new Date());
    for (let i = 6; i >= 0; i--) {
      const day = subDays(today, i);
      const startOfDayTime = startOfDay(day);
      const count = activities.filter(act => {
        const actDay = startOfDay(new Date(act.timestamp));
        return actDay.getTime() === startOfDayTime.getTime();
      }).length;

      dataList.push({
        name: format(day, 'EEE'),
        Actions: count
      });
    }
    return dataList;
  }, [activities]);

  // Activity Configuration Map (Icons, Colors, Friendly Action Labels)
  const getActivityConfig = (type: string) => {
    switch(type) {
      case 'task_created':
        return { 
          icon: PlusCircle, 
          color: 'text-amber-500', 
          bg: 'bg-amber-500/10', 
          border: 'border-amber-100', 
          label: 'Created Task',
          badgeClass: 'bg-amber-50 text-amber-700 border-amber-200'
        };
      case 'task_completed':
        return { 
          icon: CheckCircle2, 
          color: 'text-emerald-500', 
          bg: 'bg-emerald-500/10', 
          border: 'border-emerald-100', 
          label: 'Completed Task',
          badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
        };
      case 'task_updated':
        return { 
          icon: Edit3, 
          color: 'text-indigo-500', 
          bg: 'bg-indigo-500/10', 
          border: 'border-indigo-100', 
          label: 'Updated Task',
          badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200'
        };
      case 'product_created':
        return { 
          icon: FolderPlus, 
          color: 'text-purple-500', 
          bg: 'bg-purple-500/10', 
          border: 'border-purple-100', 
          label: 'Created Product',
          badgeClass: 'bg-purple-50 text-purple-700 border-purple-200'
        };
      case 'product_updated':
        return { 
          icon: Edit3, 
          color: 'text-pink-500', 
          bg: 'bg-pink-500/10', 
          border: 'border-pink-100', 
          label: 'Updated Product',
          badgeClass: 'bg-pink-50 text-pink-700 border-pink-200'
        };
      case 'phase_created':
        return { 
          icon: Layers, 
          color: 'text-sky-500', 
          bg: 'bg-sky-500/10', 
          border: 'border-sky-100', 
          label: 'Added Phase',
          badgeClass: 'bg-sky-50 text-sky-700 border-sky-200'
        };
      case 'phase_updated':
        return { 
          icon: RefreshCw, 
          color: 'text-cyan-500', 
          bg: 'bg-cyan-500/10', 
          border: 'border-cyan-100', 
          label: 'Phase Updated',
          badgeClass: 'bg-cyan-50 text-cyan-700 border-cyan-200'
        };
      case 'report_submitted':
        return { 
          icon: FileText, 
          color: 'text-blue-500', 
          bg: 'bg-blue-500/10', 
          border: 'border-blue-100', 
          label: 'Report Submitted',
          badgeClass: 'bg-blue-50 text-blue-700 border-blue-200'
        };
      case 'comment_added':
        return { 
          icon: MessageSquare, 
          color: 'text-teal-500', 
          bg: 'bg-teal-500/10', 
          border: 'border-teal-100', 
          label: 'Comment Left',
          badgeClass: 'bg-teal-50 text-teal-700 border-teal-200'
        };
      case 'file_uploaded':
        return { 
          icon: FileUp, 
          color: 'text-violet-500', 
          bg: 'bg-violet-500/10', 
          border: 'border-violet-100', 
          label: 'File Uploaded',
          badgeClass: 'bg-violet-50 text-violet-700 border-violet-200'
        };
      default:
        return { 
          icon: Activity, 
          color: 'text-slate-500', 
          bg: 'bg-slate-500/10', 
          border: 'border-slate-100', 
          label: 'General Team Action',
          badgeClass: 'bg-slate-50 text-slate-700 border-slate-200'
        };
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 bg-white rounded-3xl border border-slate-200 shadow-sm animate-pulse">
        <div className="relative flex h-10 w-10 shrink-0 select-none items-center justify-center rounded-full bg-slate-100 border border-slate-200">
          <Activity className="h-5 w-5 text-slate-400 animate-spin" />
        </div>
        <p className="mt-4 text-sm font-bold text-slate-500">
          {backfilling ? 'Assembling collaborative activity history...' : 'Analyzing firestore team logs...'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      
      {/* Visual Analytics Block under team logs (Only on full view) */}
      {!maxItems && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          
          <div className="lg:col-span-2 bg-white rounded-3xl border border-slate-200 p-6 shadow-sm relative overflow-hidden flex flex-col justify-between">
            <div className="absolute top-[-20%] right-[-10%] w-[35%] h-[45%] bg-accent/5 rounded-full blur-[80px]" />
            <div className="mb-4">
              <h4 className="text-sm font-extrabold text-[#111827] flex items-center gap-2">
                <BarChart2 className="w-4 h-4 text-accent" /> Hourly/Daily Dynamic
              </h4>
              <p className="text-xs text-slate-400 font-medium mt-0.5">Quantity of collaborative updates over current cycle</p>
            </div>
            
            <div className="h-44 w-full mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={graphData} margin={{ top: 5, right: 0, left: -25, bottom: 0 }}>
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748b', fontWeight: 600 }} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748b', fontWeight: 600 }} allowDecimals={false} />
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <Tooltip cursor={{ fill: 'rgba(241, 245, 249, 0.5)' }} contentStyle={{ borderRadius: '0.75rem', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }} />
                  <Bar dataKey="Actions" fill="#0F172A" radius={[6, 6, 0, 0]} barSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4">
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Logged Today</p>
                <h4 className="text-3.5xl font-black text-slate-900 font-display mt-1 leading-none">{stats.actionsToday}</h4>
                <p className="text-[10px] text-emerald-600 font-bold flex items-center gap-1 mt-2 leading-none">
                  <TrendingUp className="w-3.5 h-3.5" /> High progress rate
                </p>
              </div>
              <div className="p-3 bg-emerald-50 text-emerald-500 border border-emerald-100 rounded-2xl shrink-0">
                <Activity className="w-5 h-5" />
              </div>
            </div>

            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Task Completions</p>
                <h4 className="text-3.5xl font-black text-slate-900 font-display mt-1 leading-none">{stats.completedTasksNum}</h4>
                <p className="text-[10px] text-slate-400 font-bold mt-2 leading-none">
                  Tracked since initial log
                </p>
              </div>
              <div className="p-3 bg-indigo-50 text-indigo-500 border border-indigo-100 rounded-2xl shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            </div>
          </div>

        </section>
      )}

      {/* Main Filter & Search Workspace (Only on full view) */}
      {!maxItems && (
        <section className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm space-y-4">
          
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            {/* Realtime Search input */}
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input 
                type="text"
                placeholder="Search description, target title, or teammate..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-11 pr-5 py-3 text-xs md:text-sm font-semibold text-slate-900 border border-slate-200/80 rounded-2xl focus:outline-none focus:ring-1 focus:ring-slate-400 focus:border-slate-400 transition-all bg-slate-50/50"
              />
            </div>
            
            {/* Action filter */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex bg-slate-100 p-1.5 rounded-2xl shadow-inner border border-slate-200/40 shrink-0">
                <button 
                  onClick={() => setDateFilter('today')} 
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold tracking-tight transition-all cursor-pointer ${dateFilter === 'today' ? 'bg-white shadow text-slate-900' : 'text-slate-400 hover:text-slate-700'}`}
                >
                  Today
                </button>
                <button 
                  onClick={() => setDateFilter('7d')} 
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold tracking-tight transition-all cursor-pointer ${dateFilter === '7d' ? 'bg-white shadow text-slate-900' : 'text-slate-400 hover:text-slate-700'}`}
                >
                  7 Days
                </button>
                <button 
                  onClick={() => setDateFilter('30d')} 
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold tracking-tight transition-all cursor-pointer ${dateFilter === '30d' ? 'bg-white shadow text-slate-900' : 'text-slate-400 hover:text-slate-700'}`}
                >
                  30 Days
                </button>
                <button 
                  onClick={() => setDateFilter('all')} 
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold tracking-tight transition-all cursor-pointer ${dateFilter === 'all' ? 'bg-white shadow text-slate-900' : 'text-slate-400 hover:text-slate-700'}`}
                >
                  All
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            {/* Category Select filter */}
            <div className="flex items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-[11px] font-extrabold text-slate-450 uppercase tracking-wider shrink-0">Category:</span>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="flex-1 py-1.5 px-3 border border-slate-200 rounded-xl font-bold bg-white text-xs outline-none focus:ring-1 focus:ring-slate-400"
              >
                <option value="all">All Collaborative Actions</option>
                <option value="tasks">Tasks Creation & Complete</option>
                <option value="products">Hardware Products & Phases</option>
                <option value="reports">Submitted Professional Reports</option>
                <option value="files">Attached File Uploads</option>
              </select>
            </div>

            {/* Team member select filter */}
            <div className="flex items-center gap-2">
              <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-[11px] font-extrabold text-slate-455 uppercase tracking-wider shrink-0">Teammate:</span>
              <select
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                className="flex-1 py-1.5 px-3 border border-slate-200 rounded-xl font-bold bg-white text-xs outline-none focus:ring-1 focus:ring-slate-400"
              >
                <option value="all">All Teammates</option>
                {usersInLogs.map(user => (
                  <option key={user.uid} value={user.uid}>{user.name}</option>
                ))}
              </select>
            </div>
          </div>

        </section>
      )}

      {/* Main Chronological List */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm relative overflow-hidden p-6 sm:p-8">
        
        {maxItems && (
          <div className="flex items-center justify-between mb-6">
            <h4 className="text-sm font-extrabold text-slate-900 uppercase tracking-widest flex items-center gap-1.5">
              <Clock className="w-4.5 h-4.5 text-accent" /> Recent Updates
            </h4>
          </div>
        )}

        {displayedActivities.length === 0 ? (
          <div className="text-center py-16 flex flex-col items-center">
            <div className="w-12 h-12 bg-slate-50 border border-slate-150 rounded-full flex items-center justify-center mb-3">
              <AlertCircle className="w-5 h-5 text-slate-300" />
            </div>
            <p className="text-sm font-bold text-slate-400">No collaborative activities match your selection.</p>
            <button 
              onClick={() => { setSearchQuery(''); setTypeFilter('all'); setUserFilter('all'); setDateFilter('7d'); }}
              className="mt-3 text-xs font-bold text-accent hover:underline cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="flow-root relative before:absolute before:inset-0 before:ml-6 before:-translate-x-px before:h-full before:w-0.5 before:bg-gradient-to-b before:from-transparent before:via-slate-200 before:to-transparent">
            <ul className="">
              {displayedActivities.map((activity, itemIdx) => {
                const config = getActivityConfig(activity.type);
                return (
                  <li key={activity.id}>
                    <div className={`relative ${itemIdx !== displayedActivities.length - 1 ? "pb-8" : ""}`}>
                      {itemIdx !== displayedActivities.length - 1 ? (
                        <span className="absolute left-6 top-6 -ml-px h-full w-0.5 bg-slate-100" aria-hidden="true" />
                      ) : null}
                      <div className="relative flex items-start space-x-4">
                        
                        {/* Status Type Icon */}
                        <div className={`relative flex items-center justify-center w-12 h-12 rounded-full border border-white ${config.bg} ${config.color} shadow-sm shrink-0 index-10`}>
                          <config.icon className="w-5 h-5" aria-hidden="true" />
                        </div>
                        
                        {/* Dynamic Log Text Box */}
                        <div className="min-w-0 flex-1 bg-slate-50/50 hover:bg-slate-50 border border-slate-100 hover:border-slate-200 p-4 rounded-2xl transition-all">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                            
                            {/* User & action tag lines */}
                            <div className="text-sm text-slate-550 leading-snug flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-slate-900">{activity.userName}</span>
                              {activity.userRole && (
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wide border ${
                                  activity.userRole === 'admin' ? 'bg-indigo-50 text-indigo-700 border-indigo-150' :
                                  activity.userRole === 'hardware' ? 'bg-orange-50 text-orange-700 border-orange-150' :
                                  activity.userRole === 'firmware' ? 'bg-sky-50 text-sky-750 border-sky-150' :
                                  activity.userRole === 'cloud' ? 'bg-emerald-50 text-emerald-700 border-emerald-150' :
                                  activity.userRole === 'designer' ? 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-150' :
                                  'bg-slate-50 text-slate-500 border-slate-200'
                                }`}>
                                  {activity.userRole}
                                </span>
                              )}
                              
                              {/* Color-coded Activity Type badge */}
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold border tracking-tight ${config.badgeClass}`}>
                                {config.label}
                              </span>

                              <span className="text-slate-450">•</span>
                              <span className="font-semibold">{activity.description}</span>
                            </div>

                            {/* Relative display time tag */}
                            <div className="text-[10px] sm:text-xs font-semibold text-slate-400 whitespace-nowrap bg-white py-1 px-2.5 rounded-full border border-slate-100 mt-1 sm:mt-0 self-start sm:self-auto">
                              {activity.timestamp ? formatDistanceToNow(new Date(activity.timestamp), { addSuffix: true }) : 'recent'}
                            </div>

                          </div>

                          {/* Target identifier context */}
                          {activity.targetTitle && (
                            <div className="mt-3 flex items-center gap-1.5">
                              <span className={`text-[10px] font-extrabold uppercase tracking-widest border px-2.5 py-1 rounded-lg ${config.badgeClass}`}>
                                {config.label}
                              </span>
                              <span className="text-xs font-bold text-slate-600 truncate max-w-xs block select-all">
                                {activity.targetTitle}
                              </span>
                            </div>
                          )}

                        </div>

                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

      </div>

    </div>
  );
}
