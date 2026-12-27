import React, { useState, useMemo, useEffect } from 'react';
import { 
  format, 
  startOfMonth, 
  endOfMonth, 
  eachDayOfInterval, 
  getDay, 
  addMonths, 
  subMonths, 
  isToday,
  startOfDay,
  isBefore,
  parseISO
} from 'date-fns';
import { 
  ChevronLeft, 
  ChevronRight, 
  Plus, 
  Trash2, 
  CheckCircle, 
  Clock, 
  AlertTriangle, 
  X, 
  Calendar as CalendarIcon, 
  Folder, 
  Layers, 
  User, 
  CheckSquare, 
  AlertCircle,
  Briefcase,
  Users,
  Sparkles,
  ArrowRight,
  RefreshCw
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { collection, addDoc, doc, updateDoc, deleteDoc } from 'firebase/firestore';
import { db, logActivity, handleFirestoreError, OperationType, getAccessToken, setAccessToken, connectGoogleCalendar } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import toast from 'react-hot-toast';
import { getInitials, getStableColor } from '../utils/avatarHelpers';
import { getPriorityBadgeClasses } from './ui/PriorityBadge';
import { UserAvatar } from './ui/UserAvatar';

interface GoogleEvent {
  id: string;
  summary: string;
  start: { date?: string; dateTime?: string };
  end: { date?: string; dateTime?: string };
  htmlLink: string;
}

interface ProjectCalendarProps {
  tasks: any[];
  products: any[];
  phases: any[];
  users: any[];
}



export default function ProjectCalendar({ tasks, products, phases, users }: ProjectCalendarProps) {
  const { profile, isAdmin } = useAuth();
  
  // Active calendar month
  const [currentMonth, setCurrentMonth] = useState<Date>(new Date());
  
  // Selected day for detailed milestone list / quick-add
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  
  // Filters state
  const [selectedProductId, setSelectedProductId] = useState<string>('all');
  const [selectedPriority, setSelectedPriority] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedUserId, setSelectedUserId] = useState<string>('all');

  // Quick Task Creator Form State
  const [isAddingTask, setIsAddingTask] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');
  const [newTask, setNewTask] = useState({
    title: '',
    productId: '',
    phaseId: '',
    assignedTo: '',
    priority: 'Medium',
    status: 'Pending',
    expectedOutput: '',
    estimatedEffort: ''
  });

  // Automatically select the first product in the dropdown when opening quick-add
  useEffect(() => {
    if (products.length > 0 && !newTask.productId) {
      setNewTask(prev => ({ 
        ...prev, 
        productId: products[0].id,
        phaseId: phases.find(p => p.productId === products[0].id)?.id || ''
      }));
    }
  }, [products, phases, newTask.productId]);

  // Handle product change in quick-add to filter available phases
  const handleProductChange = (productId: string) => {
    const firstPhase = phases.find(p => p.productId === productId);
    setNewTask(prev => ({
      ...prev,
      productId,
      phaseId: firstPhase ? firstPhase.id : ''
    }));
  };

  // Calendar calculations
  const monthStart = startOfMonth(currentMonth);
  const monthEnd = endOfMonth(currentMonth);
  const daysInMonth = eachDayOfInterval({ start: monthStart, end: monthEnd });
  
  const [googleEvents, setGoogleEvents] = useState<GoogleEvent[]>([]);
  const [isFetchingEvents, setIsFetchingEvents] = useState(false);
  const [hasGoogleAuth, setHasGoogleAuth] = useState(!!getAccessToken());

  const fetchGoogleEvents = async (token?: string) => {
    const accessToken = token || getAccessToken();
    if (!accessToken) {
       setHasGoogleAuth(false);
       return;
    }
    setHasGoogleAuth(true);
    setIsFetchingEvents(true);
    try {
      const timeMin = monthStart.toISOString();
      const timeMax = monthEnd.toISOString();
      const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&orderBy=startTime`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.status === 401 || res.status === 403) {
        setHasGoogleAuth(false);
        setAccessToken(null);
        throw new Error('Google Calendar session expired. Please connect again.');
      }
      const data = await res.json();
      if (data.items) {
        setGoogleEvents(data.items);
      }
    } catch (err: any) {
      console.error('Failed to fetch Google Calendar events:', err);
      if (err.message && err.message.includes('expired')) {
        toast.error(err.message);
      }
    } finally {
      setIsFetchingEvents(false);
    }
  };

  useEffect(() => {
    fetchGoogleEvents();
  }, [currentMonth]);

  const handleConnectGoogle = async () => {
    try {
      setIsFetchingEvents(true);
      const { accessToken } = await connectGoogleCalendar();
      if (accessToken) {
         await fetchGoogleEvents(accessToken);
         toast.success("Google Calendar connected!");
      } else {
         toast.error("Google sign-in completed, but no calendar token was received.");
      }
    } catch (err: any) {
       console.error('Connect Google error:', err);
       if (err?.code === 'auth/popup-blocked') {
         toast.error("Sign-in popup was blocked by browser. Please allow popups.");
       } else if (err?.code === 'auth/popup-closed-by-user') {
         toast.error("Google sign-in popup was closed before completion.");
       } else {
         toast.error(err?.message || "Failed to connect Google Calendar.");
       }
    } finally {
       setIsFetchingEvents(false);
    }
  };

  // Padding days for the start of the grid (Sun=0, Mon=1...)
  const startDayOfWeek = getDay(monthStart);
  
  // Next / Prev month navigation
  const nextMonth = () => setCurrentMonth(addMonths(currentMonth, 1));
  const prevMonth = () => setCurrentMonth(subMonths(currentMonth, 1));
  const selectToday = () => {
    setCurrentMonth(new Date());
    setSelectedDate(new Date());
  };

  // Filter tasks based on selected filter dropdowns
  const filteredTasks = useMemo(() => {
    return tasks.filter(task => {
      if (!task.dueDate) return false;
      
      const productMatch = selectedProductId === 'all' || task.productId === selectedProductId;
      const priorityMatch = selectedPriority === 'all' || task.priority === selectedPriority;
      const statusMatch = selectedStatus === 'all' || task.status === selectedStatus;
      const userMatch = selectedUserId === 'all' || 
        (selectedUserId === 'mine' ? task.assignedTo === profile?.uid : task.assignedTo === selectedUserId);
      
      return productMatch && priorityMatch && statusMatch && userMatch;
    });
  }, [tasks, selectedProductId, selectedPriority, selectedStatus, selectedUserId, profile?.uid]);

  // Group tasks by date for calendar render
  const tasksByDate = useMemo(() => {
    const groups: { [key: string]: any[] } = {};
    filteredTasks.forEach(task => {
      const dateKey = task.dueDate; // format YYYY-MM-DD
      if (!groups[dateKey]) {
        groups[dateKey] = [];
      }
      groups[dateKey].push(task);
    });
    return groups;
  }, [filteredTasks]);

  const googleEventsByDate = useMemo(() => {
     const groups: { [key: string]: GoogleEvent[] } = {};
     googleEvents.forEach(event => {
        let dateKey = '';
        if (event.start?.date) {
           dateKey = event.start.date;
        } else if (event.start?.dateTime) {
           dateKey = format(parseISO(event.start.dateTime), 'yyyy-MM-dd');
        }
        if (dateKey) {
           if (!groups[dateKey]) groups[dateKey] = [];
           groups[dateKey].push(event);
        }
     });
     return groups;
  }, [googleEvents]);

  // Tasks for the selected single day
  const selectedDayTasks = useMemo(() => {
    const dateKey = format(selectedDate, 'yyyy-MM-dd');
    return tasks.filter(task => task.dueDate === dateKey);
  }, [tasks, selectedDate]);
  
  const selectedDayGoogleEvents = useMemo(() => {
     const dateKey = format(selectedDate, 'yyyy-MM-dd');
     return googleEventsByDate[dateKey] || [];
  }, [googleEventsByDate, selectedDate]);

  // Project phase mappings
  const projectPhases = useMemo(() => {
    if (!newTask.productId) return [];
    return phases
      .filter(p => p.productId === newTask.productId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }, [phases, newTask.productId]);

  // Handle task status toggle (Pending -> In Progress -> Completed)
  const cycleTaskStatus = async (taskId: string, currentStatus: string) => {
    let nextStatus = 'Pending';
    if (currentStatus === 'Pending') nextStatus = 'In Progress';
    else if (currentStatus === 'In Progress') nextStatus = 'Completed';
    else nextStatus = 'Pending';

    try {
      const taskRef = doc(db, 'tasks', taskId);
      const updateData: any = { status: nextStatus };
      if (nextStatus === 'Completed') {
        updateData.completedAt = new Date().toISOString();
      } else {
        updateData.completedAt = null;
      }

      await updateDoc(taskRef, updateData);
      
      const updatedTask = tasks.find(t => t.id === taskId);
      if (updatedTask && profile) {
        logActivity(
          'task_updated',
          `updated status of "${updatedTask.title}" to ${nextStatus}`,
          taskId,
          updatedTask.title,
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(err => console.error('Failed to log activity:', err));
      }

      toast.success(`Task status updated to ${nextStatus}`);
    } catch (error) {
      console.error('Failed to update task status:', error);
      toast.error('Could not update status');
    }
  };

  // Delete task with confirmation
  const handleRemoveTask = async (taskId: string, title: string) => {
    if (!window.confirm(`Are you sure you want to remove the milestone: "${title}"?`)) {
      return;
    }
    try {
      await deleteDoc(doc(db, 'tasks', taskId));
      
      if (profile) {
        logActivity(
          'task_deleted',
          `deleted milestone task: "${title}"`,
          taskId,
          title,
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(err => console.error('Failed to log activity:', err));
      }
      
      toast.success('Milestone removed successfully');
    } catch (error) {
      console.error('Failed to delete task:', error);
      toast.error('Could not delete milestone');
    }
  };

  // Submit quick add task
  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!newTask.title.trim()) {
      setFormError('Please enter a milestone title');
      return;
    }
    if (!newTask.productId) {
      setFormError('Please select a product');
      return;
    }

    try {
      const dateKey = format(selectedDate, 'yyyy-MM-dd');
      const taskData: any = {
        title: newTask.title.trim(),
        productId: newTask.productId,
        phaseId: newTask.phaseId || '',
        assignedTo: newTask.assignedTo || profile?.uid || '',
        priority: newTask.priority,
        status: newTask.status,
        expectedOutput: newTask.expectedOutput.trim(),
        dueDate: dateKey,
        createdAt: new Date().toISOString(),
        createdBy: profile?.uid || ''
      };

      if (newTask.estimatedEffort) {
        taskData.estimatedEffort = Number(newTask.estimatedEffort);
      }

      const docRef = await addDoc(collection(db, 'tasks'), taskData);

      if (profile) {
        logActivity(
          'task_created',
          `created milestone: "${taskData.title}" on ${dateKey}`,
          docRef.id,
          taskData.title,
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(err => console.error('Failed to log activity:', err));
      }

      // Reset form
      setNewTask({
        title: '',
        productId: products[0]?.id || '',
        phaseId: phases.find(p => p.productId === products[0]?.id)?.id || '',
        assignedTo: '',
        priority: 'Medium',
        status: 'Pending',
        expectedOutput: '',
        estimatedEffort: ''
      });
      setIsAddingTask(false);
      toast.success('R&D Milestone added successfully!');
    } catch (error) {
      console.error('Failed to create task:', error);
      setFormError('Failed to create milestone task');
    }
  };

  // Reset all filters
  const resetFilters = () => {
    setSelectedProductId('all');
    setSelectedPriority('all');
    setSelectedStatus('all');
    setSelectedUserId('all');
  };

  const hasActiveFilters = selectedProductId !== 'all' || selectedPriority !== 'all' || selectedStatus !== 'all' || selectedUserId !== 'all';

  // CSS classes helper for priority badges
  const getPriorityBadgeColor = (priority: string) => getPriorityBadgeClasses(priority);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-8">
      {/* LEFT COLUMN: Filters & Calendar Grid (2 Cols wide on Desktop) */}
      <div className="xl:col-span-2 space-y-6">
        
        {/* FILTERS CONTROL PANEL */}
        <div className="bg-white p-6 rounded-[2rem] border border-slate-200 shadow-sm text-left">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <span className="p-1.5 bg-indigo-50 text-indigo-600 rounded-lg">
                <Users className="w-4 h-4" />
              </span>
              Filter Deadlines & Milestones
            </h3>
            {hasActiveFilters && (
              <button 
                onClick={resetFilters}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors"
              >
                Reset Filters
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
            {/* Project Filter */}
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">R&D Project</label>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                <option value="all">All Projects</option>
                {products.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>

            {/* Priority Filter */}
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">Priority</label>
              <select
                value={selectedPriority}
                onChange={(e) => setSelectedPriority(e.target.value)}
                className="w-full text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                <option value="all">All Priorities</option>
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Critical">Critical</option>
              </select>
            </div>

            {/* Status Filter */}
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">Status</label>
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="w-full text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                <option value="all">All Statuses</option>
                <option value="Pending">Pending</option>
                <option value="In Progress">In Progress</option>
                <option value="Completed">Completed</option>
              </select>
            </div>

            {/* Assignee Filter */}
            <div>
              <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">Assignee</label>
              <select
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="w-full text-xs font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                <option value="all">All Team Members</option>
                <option value="mine">Assigned to Me</option>
                {users.map(u => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* CALENDAR MONTH GRID CARD */}
        <div className="bg-white p-6 sm:p-8 rounded-[2rem] border border-slate-200 shadow-sm text-left flex flex-col">
          {/* Calendar Header with Navigation */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-2xl border border-indigo-100">
                <CalendarIcon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900 leading-none">
                  {format(currentMonth, 'MMMM yyyy')}
                </h3>
                <p className="text-[11px] text-slate-400 font-bold uppercase tracking-wider mt-1.5">
                  Visualizing {filteredTasks.length} Scheduled Deliverables
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
               {!hasGoogleAuth ? (
                  <button 
                     onClick={handleConnectGoogle}
                     disabled={isFetchingEvents}
                     className="px-3 py-1.5 bg-white border border-slate-200 hover:border-indigo-300 text-xs font-bold text-slate-700 rounded-xl shadow-sm hover:bg-slate-50 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                     <svg className="w-3.5 h-3.5" viewBox="0 0 48 48">
                        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
                        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
                        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
                        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
                     </svg>
                     <span>{isFetchingEvents ? 'Connecting...' : 'Connect Google Calendar'}</span>
                  </button>
               ) : (
                  <div className="flex items-center gap-1.5 bg-emerald-50 text-emerald-700 px-2.5 py-1 rounded-xl border border-emerald-200 text-xs font-bold shadow-xs">
                     <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                     <span>Synced</span>
                     <button onClick={() => fetchGoogleEvents()} disabled={isFetchingEvents} className="text-emerald-700 hover:text-emerald-900 transition-colors p-1" title="Refresh Calendar Sync">
                        <RefreshCw className={`w-3.5 h-3.5 ${isFetchingEvents ? 'animate-spin' : ''}`} />
                     </button>
                     <button 
                        onClick={() => { setAccessToken(null); setHasGoogleAuth(false); setGoogleEvents([]); toast.success('Disconnected Google Calendar'); }}
                        className="text-slate-400 hover:text-rose-600 transition-colors px-1 text-[10px] font-bold" 
                        title="Disconnect"
                     >
                        Disconnect
                     </button>
                  </div>
               )}
               <div className="flex items-center gap-1 bg-slate-50 p-1.5 border border-slate-200/60 rounded-2xl shadow-inner">
                 <button 
                   onClick={prevMonth}
                   className="p-2 hover:bg-white text-slate-600 rounded-xl transition-all cursor-pointer hover:shadow-sm"
                   title="Previous Month"
                 >
                   <ChevronLeft className="w-4 h-4" />
                 </button>
                 <button 
                   onClick={selectToday}
                   className="px-3.5 py-1.5 text-xs font-black text-slate-800 hover:bg-white rounded-xl transition-all cursor-pointer hover:shadow-sm"
                 >
                   Today
                 </button>
                 <button 
                   onClick={nextMonth}
                   className="p-2 hover:bg-white text-slate-600 rounded-xl transition-all cursor-pointer hover:shadow-sm"
                   title="Next Month"
                 >
                   <ChevronRight className="w-4 h-4" />
                 </button>
               </div>
            </div>
          </div>

          {/* Weekday Names Header */}
          <div className="grid grid-cols-7 gap-1 sm:gap-2 mb-2 text-center">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, idx) => (
              <div 
                key={day} 
                className={`text-[10px] font-black uppercase tracking-widest pb-2 ${
                  idx === 0 || idx === 6 ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                {day}
              </div>
            ))}
          </div>

          {/* Month Day Grid */}
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2.5">
            {/* Empty cells for starting offset padding */}
            {Array.from({ length: startDayOfWeek }).map((_, idx) => (
              <div key={`empty-${idx}`} className="h-24 sm:h-32 bg-slate-50/40 border border-slate-150/40 rounded-2xl pointer-events-none" />
            ))}

            {/* Actual Month Days */}
            {daysInMonth.map((day) => {
              const dayStr = format(day, 'yyyy-MM-dd');
              const dayTasks = tasksByDate[dayStr] || [];
              const dayGoogleEvents = googleEventsByDate[dayStr] || [];
              const isSelected = format(day, 'yyyy-MM-dd') === format(selectedDate, 'yyyy-MM-dd');
              const dayIsToday = isToday(day);

              return (
                <div
                  key={dayStr}
                  onClick={() => setSelectedDate(day)}
                  className={`h-24 sm:h-32 p-1.5 sm:p-2.5 border rounded-2xl flex flex-col justify-between text-left transition-all relative group cursor-pointer ${
                    isSelected 
                      ? 'bg-indigo-50/30 border-indigo-500 ring-2 ring-indigo-500/10 shadow-md' 
                      : dayIsToday 
                        ? 'bg-slate-50 border-indigo-200 hover:bg-slate-100/70' 
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {/* Day Number Header */}
                  <div className="flex items-center justify-between">
                    {dayIsToday ? (
                      <span className="text-[9px] font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded-lg">
                        Today
                      </span>
                    ) : <span />}
                    <span className={`text-xs font-black font-mono ${
                      isSelected ? 'text-indigo-650' : dayIsToday ? 'text-slate-800' : 'text-slate-500'
                    }`}>
                      {format(day, 'd')}
                    </span>
                  </div>

                  {/* Day's Tasks list container */}
                  <div className="flex-1 mt-1.5 space-y-1 overflow-y-auto no-scrollbar scroll-smooth">
                    {dayGoogleEvents.map((event, idx) => (
                        <div
                          key={event.id}
                          className="text-[9px] font-bold px-1.5 py-0.5 rounded border border-blue-200/80 bg-blue-50 text-blue-800 flex items-center gap-1 truncate"
                          title={`Google Calendar: ${event.summary}`}
                        >
                          <CalendarIcon className="w-2 h-2 shrink-0 text-blue-500" />
                          <span className="truncate leading-none">{event.summary}</span>
                        </div>
                    ))}
                    {dayTasks.map((task, idx) => {
                      const projColor = getStableColor(products.find(p => p.id === task.productId)?.name || '');
                      const isComp = task.status === 'Completed';

                      // Truncate at maximum 3 items on standard screen layout, rest marked as "+X"
                      if (idx + dayGoogleEvents.length >= 3) {
                        if (idx + dayGoogleEvents.length === 3) {
                          return (
                            <div 
                              key="more" 
                              className="text-[9px] font-extrabold text-slate-400 pl-1 py-0.2"
                            >
                              +{dayTasks.length + dayGoogleEvents.length - 3} more
                            </div>
                          );
                        }
                        return null;
                      }

                      return (
                        <div
                          key={task.id}
                          className={`text-[9px] font-bold px-1.5 py-0.5 rounded border flex items-center gap-1 truncate ${
                            isComp 
                              ? 'bg-slate-50 text-slate-400 border-slate-200 line-through' 
                              : 'text-slate-800 border-slate-200/80 bg-white'
                          }`}
                          style={!isComp ? { borderLeft: `3px solid ${projColor}` } : {}}
                          title={`${task.title} (${task.status})`}
                        >
                          {!isComp && (
                            <span 
                              className="w-1.5 h-1.5 rounded-full shrink-0 animate-pulse" 
                              style={{ backgroundColor: projColor }} 
                            />
                          )}
                          <span className="truncate leading-none">{task.title}</span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick-add hover trigger icon */}
                  <div className="absolute bottom-1 right-1 sm:bottom-2 sm:right-2 opacity-0 group-hover:opacity-100 transition-opacity p-0.5 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md">
                    <Plus className="w-2.5 h-2.5 text-slate-600" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Selected Date Milestones Manager & Form (1 Col on Desktop, full width on Mobile) */}
      <div className="space-y-6">
        
        {/* MILESTONE LIST CARD */}
        <div className="bg-white p-6 sm:p-8 rounded-[2rem] border border-slate-200 shadow-sm text-left flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
            <div>
              <h4 className="text-sm font-black text-slate-500 uppercase tracking-widest leading-none">Milestones Scheduled</h4>
              <h3 className="text-base font-extrabold text-slate-900 mt-1.5 flex items-center gap-2">
                <span className="p-1 bg-indigo-50 text-indigo-600 rounded">
                  <CalendarIcon className="w-4 h-4" />
                </span>
                {format(selectedDate, 'MMM d, yyyy')}
              </h3>
            </div>
            
            <button
              onClick={() => setIsAddingTask(!isAddingTask)}
              className={`p-2 rounded-xl transition-all border outline-none cursor-pointer flex items-center justify-center ${
                isAddingTask 
                  ? 'bg-slate-900 border-slate-900 text-white shadow-sm' 
                  : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-600 border-indigo-100'
              }`}
              title="Add New Milestone for selected date"
            >
              {isAddingTask ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            </button>
          </div>

          {/* Render Quick Form if active */}
          <AnimatePresence mode="wait">
            {isAddingTask ? (
              <motion.form 
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                onSubmit={handleQuickAddSubmit}
                className="space-y-4 mb-6 p-4 bg-slate-50 rounded-2xl border border-slate-200/60 text-xs overflow-hidden"
              >
                <div className="flex items-center justify-between">
                  <h5 className="font-extrabold text-slate-800 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    New R&D Milestone Form
                  </h5>
                  <span className="text-[10px] font-mono text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded">
                    Due: {format(selectedDate, 'yyyy-MM-dd')}
                  </span>
                </div>

                {formError && (
                  <div className="p-2.5 bg-rose-50 border border-rose-100 rounded-xl text-rose-700 font-semibold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* Milestone Title */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Milestone / Deliverable Title *</label>
                  <input
                    type="text"
                    value={newTask.title}
                    onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
                    placeholder="e.g., Complete ESP32-S3 Pin Mapping"
                    className="w-full text-xs font-semibold text-slate-800 bg-white border border-slate-250 rounded-xl px-3 py-2 outline-none focus:border-indigo-500"
                    required
                  />
                </div>

                {/* Project Selection */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">R&D Project *</label>
                  <select
                    value={newTask.productId}
                    onChange={(e) => handleProductChange(e.target.value)}
                    className="w-full text-xs font-semibold text-slate-800 bg-white border border-slate-250 rounded-xl px-3 py-2 outline-none focus:border-indigo-500"
                    required
                  >
                    <option value="" disabled>Select a project</option>
                    {products.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>

                {/* Phase Selection */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Project Phase / Frame</label>
                  <select
                    value={newTask.phaseId}
                    onChange={(e) => setNewTask({ ...newTask, phaseId: e.target.value })}
                    className="w-full text-xs font-semibold text-slate-800 bg-white border border-slate-250 rounded-xl px-3 py-2 outline-none focus:border-indigo-500"
                  >
                    <option value="">No specific phase</option>
                    {projectPhases.map(ph => (
                      <option key={ph.id} value={ph.id}>Phase {ph.order}: {ph.name}</option>
                    ))}
                  </select>
                </div>

                {/* Assignee & Effort */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Assignee</label>
                    <select
                      value={newTask.assignedTo}
                      onChange={(e) => setNewTask({ ...newTask, assignedTo: e.target.value })}
                      className="w-full text-xs font-semibold text-slate-800 bg-white border border-slate-250 rounded-xl px-3 py-2 outline-none focus:border-indigo-500"
                    >
                      <option value="">Assign to Me</option>
                      {users.map(u => (
                        <option key={u.id} value={u.id}>{u.name}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Est. Effort (Hrs)</label>
                    <input
                      type="number"
                      value={newTask.estimatedEffort}
                      onChange={(e) => setNewTask({ ...newTask, estimatedEffort: e.target.value })}
                      placeholder="e.g., 8"
                      min="1"
                      className="w-full text-xs font-semibold text-slate-800 bg-white border border-slate-250 rounded-xl px-3 py-2 outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                {/* Priority Selection */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Milestone Priority</label>
                  <div className="flex gap-2">
                    {['Low', 'Medium', 'High', 'Critical'].map(p => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setNewTask({ ...newTask, priority: p })}
                        className={`flex-1 py-1.5 rounded-lg border font-bold text-center transition-all ${
                          newTask.priority === p 
                            ? 'bg-indigo-650 border-indigo-650 text-white shadow-sm' 
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Expected Output */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Expected Output & Deliverables</label>
                  <textarea
                    value={newTask.expectedOutput}
                    onChange={(e) => setNewTask({ ...newTask, expectedOutput: e.target.value })}
                    placeholder="Describe technical outputs or criteria for completeness..."
                    rows={3}
                    className="w-full text-xs font-semibold text-slate-800 bg-white border border-slate-250 rounded-xl px-3 py-2 outline-none focus:border-indigo-500 resize-none"
                  />
                </div>

                {/* Form Buttons */}
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsAddingTask(false)}
                    className="flex-1 py-2 text-slate-500 hover:text-slate-800 font-bold border border-slate-250 rounded-xl bg-white transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-2 text-white bg-indigo-600 hover:bg-indigo-700 font-bold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    Create Milestone <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.form>
            ) : null}
          </AnimatePresence>

          {/* List Scheduled Day Milestones */}
          <div className="space-y-4 max-h-[500px] overflow-y-auto no-scrollbar">
            {selectedDayTasks.length === 0 && selectedDayGoogleEvents.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center py-12 px-4 bg-slate-50 rounded-3xl border border-slate-200/50">
                <CheckSquare className="w-10 h-10 text-slate-200 mb-3" />
                <h5 className="text-xs font-bold text-slate-700">No deadlines or milestones scheduled</h5>
                <p className="text-[10px] text-slate-400 font-medium mt-1">Select another day or click the "+" icon to schedule an R&D milestone.</p>
              </div>
            ) : (
              <>
              {selectedDayGoogleEvents.map(event => (
                 <div key={event.id} className="p-4 rounded-2xl border bg-blue-50/30 border-blue-100 hover:shadow-md transition-all relative overflow-hidden flex flex-col justify-between" style={{ borderLeft: '4px solid #3b82f6' }}>
                   <div className="flex flex-wrap items-center gap-1.5 mb-2">
                     <span className="text-[9px] font-extrabold bg-blue-500 text-white px-1.5 py-0.5 rounded-md uppercase tracking-wider flex items-center gap-1">
                       <CalendarIcon className="w-2.5 h-2.5" />
                       Google Calendar
                     </span>
                   </div>
                   <div className="flex justify-between items-start gap-4 mb-2.5">
                     <div className="min-w-0">
                       <h4 className="text-xs font-bold text-slate-900 leading-tight">
                         {event.summary}
                       </h4>
                     </div>
                     <a href={event.htmlLink} target="_blank" rel="noopener noreferrer" className="p-1 hover:bg-blue-100 text-blue-600 rounded-lg transition-colors border border-transparent hover:border-blue-200 shrink-0 cursor-pointer" title="View in Google Calendar">
                        <ArrowRight className="w-3.5 h-3.5" />
                     </a>
                   </div>
                   {event.start?.dateTime && (
                     <div className="flex items-center justify-between border-t border-slate-100/60 pt-2.5 text-[10px]">
                        <span className="font-extrabold text-slate-500">
                          {format(parseISO(event.start.dateTime), 'p')}
                          {event.end?.dateTime && ` - ${format(parseISO(event.end.dateTime), 'p')}`}
                        </span>
                     </div>
                   )}
                 </div>
              ))}
              {selectedDayTasks.map(task => {
                const product = products.find(p => p.id === task.productId);
                const phase = phases.find(ph => ph.id === task.phaseId);
                const userObj = users.find(u => u.id === task.assignedTo || u.uid === task.assignedTo);
                const isComp = task.status === 'Completed';
                const isProg = task.status === 'In Progress';
                const projColor = getStableColor(product?.name || '');

                return (
                  <div 
                    key={task.id}
                    className={`p-4 rounded-2xl border transition-all relative overflow-hidden flex flex-col justify-between ${
                      isComp 
                        ? 'bg-slate-50/75 border-slate-200/80 opacity-75' 
                        : 'bg-white border-slate-200 hover:shadow-md'
                    }`}
                    style={!isComp ? { borderLeft: `4px solid ${projColor}` } : {}}
                  >
                    {/* Project & Phase labels */}
                    <div className="flex flex-wrap items-center gap-1.5 mb-2">
                      <span 
                        className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-md uppercase tracking-wider text-white flex items-center gap-1"
                        style={{ backgroundColor: projColor }}
                      >
                        <Folder className="w-2.5 h-2.5" />
                        {product?.name || 'Unknown R&D'}
                      </span>
                      {phase && (
                        <span className="text-[9px] font-extrabold text-slate-450 bg-slate-100 border border-slate-200/40 px-1.5 py-0.5 rounded-md uppercase tracking-wider flex items-center gap-1">
                          <Layers className="w-2.5 h-2.5 text-slate-400" />
                          Ph {phase.order}: {phase.name}
                        </span>
                      )}
                    </div>

                    {/* Milestone Title & Actions */}
                    <div className="flex justify-between items-start gap-4 mb-2.5">
                      <div className="min-w-0">
                        <h4 className={`text-xs font-bold text-slate-900 leading-tight ${isComp ? 'line-through text-slate-400' : ''}`}>
                          {task.title}
                        </h4>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {/* Status cycle trigger button */}
                        <button
                          onClick={() => cycleTaskStatus(task.id, task.status)}
                          className={`p-1 rounded-lg transition-colors border cursor-pointer ${
                            isComp 
                              ? 'bg-emerald-50 text-emerald-600 border-emerald-100' 
                              : isProg 
                                ? 'bg-blue-50 text-blue-600 border-blue-100' 
                                : 'bg-slate-50 text-slate-500 border-slate-200'
                          }`}
                          title={`Click to toggle status: ${task.status}`}
                        >
                          {isComp ? (
                            <CheckCircle className="w-3.5 h-3.5" />
                          ) : isProg ? (
                            <Clock className="w-3.5 h-3.5 animate-spin" style={{ animationDuration: '3s' }} />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          )}
                        </button>
                        
                        {/* Remove Task button (accessible to admins or tasks owned by self) */}
                        {(isAdmin || task.createdBy === profile?.uid) && (
                          <button
                            onClick={() => handleRemoveTask(task.id, task.title)}
                            className="p-1 hover:bg-rose-50 text-rose-500 hover:text-rose-700 rounded-lg transition-colors border border-transparent hover:border-rose-100 cursor-pointer"
                            title="Delete milestone"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Technical Output Details */}
                    {task.expectedOutput && (
                      <p className="text-[10px] text-slate-500 font-medium bg-slate-50 p-2.5 rounded-xl border border-slate-100/50 mb-3 leading-normal max-h-20 overflow-y-auto">
                        <span className="font-extrabold text-slate-655 block mb-0.5">Verification Output:</span>
                        {task.expectedOutput}
                      </p>
                    )}

                    {/* Metadata Footer: Assignee, Priority & Effort */}
                    <div className="flex items-center justify-between border-t border-slate-100/60 pt-2.5 text-[10px]">
                      {/* Assignee details */}
                      <div className="flex items-center gap-1.5 min-w-0">
                        <UserAvatar
                          user={userObj || { name: 'Unassigned' }}
                          sizeClass="w-5 h-5"
                          textClass="text-[8px] font-black"
                        />
                        <span className="font-bold text-slate-700 truncate max-w-[80px]">
                          {userObj?.name || 'Unassigned'}
                        </span>
                      </div>

                      {/* Right side stats */}
                      <div className="flex items-center gap-1.5">
                        {task.estimatedEffort && (
                          <span className="font-extrabold text-slate-450 bg-slate-50 border border-slate-150 px-1.5 py-0.5 rounded">
                            {task.estimatedEffort}h
                          </span>
                        )}
                        <span className={`px-2 py-0.5 rounded font-black uppercase tracking-wider border text-[8px] ${getPriorityBadgeColor(task.priority)}`}>
                          {task.priority}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              </>
            )}
          </div>
        </div>

        {/* COMPACT LEGEND CARD */}
        <div className="bg-white p-5 rounded-[2rem] border border-slate-200 shadow-sm text-left">
          <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">Color Coded Legend</h4>
          <div className="space-y-2 max-h-40 overflow-y-auto no-scrollbar">
            {products.length === 0 ? (
              <p className="text-[10px] text-slate-400 font-bold">No active R&D projects.</p>
            ) : (
              products.map(p => {
                const color = getStableColor(p.name);
                return (
                  <div key={p.id} className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                    <span className="text-[10px] font-extrabold text-slate-700 truncate">{p.name}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
