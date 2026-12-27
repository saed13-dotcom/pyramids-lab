import React, { useState } from 'react';
import { 
  CheckSquare, 
  UserPlus, 
  Calendar, 
  Clock, 
  Sparkles, 
  X, 
  Check, 
  AlertCircle, 
  Send,
  Flag,
  Layers,
  ArrowRight
} from 'lucide-react';
import { collection, addDoc } from 'firebase/firestore';
import { db, logActivity } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import toast from 'react-hot-toast';
import { ModalShell } from '../ui/ModalShell';

interface AgentActionModalProps {
  isOpen: boolean;
  onClose: () => void;
  users?: any[];
  initialTask?: {
    title?: string;
    description?: string;
    priority?: 'Low' | 'Medium' | 'High' | 'Critical';
    phase?: string;
    assignedTo?: string;
    estimatedEffort?: number;
    dueDate?: string;
  };
  taskDraft?: {
    title?: string;
    description?: string;
    priority?: 'Low' | 'Medium' | 'High' | 'Critical';
    phase?: string;
    assignedTo?: string;
    estimatedEffort?: number;
    dueDate?: string;
  };
  onTaskCreated?: (taskId: string, title: string) => void;
  onSuccess?: () => void;
}

export default function AgentActionModal({
  isOpen,
  onClose,
  users = [],
  initialTask,
  taskDraft,
  onTaskCreated,
  onSuccess
}: AgentActionModalProps) {
  const effectiveInitial = taskDraft || initialTask;
  const { profile } = useAuth();
  const isAdmin = (profile as any)?.role === 'admin' || (profile as any)?.role === 'lead';

  const [title, setTitle] = useState(effectiveInitial?.title || '');
  const [description, setDescription] = useState(effectiveInitial?.description || '');
  const [priority, setPriority] = useState<'Low' | 'Medium' | 'High' | 'Critical'>(effectiveInitial?.priority || 'High');
  const [phase, setPhase] = useState(effectiveInitial?.phase || 'EVT');
  const [assignedTo, setAssignedTo] = useState(effectiveInitial?.assignedTo || profile?.uid || '');
  const [estimatedEffort, setEstimatedEffort] = useState<number>(effectiveInitial?.estimatedEffort || 4);
  const [dueDate, setDueDate] = useState(effectiveInitial?.dueDate || new Date(Date.now() + 3 * 86400000).toISOString().split('T')[0]);
  const [saving, setSaving] = useState(false);

  // Sync with initialTask updates
  React.useEffect(() => {
    if (initialTask) {
      if (initialTask.title) setTitle(initialTask.title);
      if (initialTask.description) setDescription(initialTask.description);
      if (initialTask.priority) setPriority(initialTask.priority);
      if (initialTask.phase) setPhase(initialTask.phase);
      if (initialTask.assignedTo) setAssignedTo(initialTask.assignedTo);
      if (initialTask.estimatedEffort) setEstimatedEffort(initialTask.estimatedEffort);
      if (initialTask.dueDate) setDueDate(initialTask.dueDate);
    }
  }, [initialTask]);

  if (!isOpen) return null;

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error('Please enter a valid task title.');
      return;
    }

    setSaving(true);
    try {
      const taskData: any = {
        title: title.trim(),
        description: description.trim(),
        priority,
        phase,
        status: 'In Progress',
        assignedTo: assignedTo || profile?.uid || '',
        estimatedEffort: Number(estimatedEffort) || 1,
        dueDate: dueDate || null,
        createdAt: new Date().toISOString(),
        createdBy: profile?.uid || 'ai-agent-assistant',
        createdVia: 'AI_Agent_Assistant',
      };

      const docRef = await addDoc(collection(db, 'tasks'), taskData);

      // Log activity
      if (profile) {
        logActivity(
          'task_created',
          `AI Agent created task: "${taskData.title}"`,
          docRef.id,
          taskData.title,
          { name: profile.name || 'AI Assistant', role: profile.role || 'user', uid: profile.uid }
        ).catch(err => console.error('Failed to log activity:', err));
      }

      toast.success(`Task "${taskData.title}" created successfully in system!`);
      if (onTaskCreated) {
        onTaskCreated(docRef.id, taskData.title);
      }
      if (onSuccess) {
        onSuccess();
      }
      onClose();
    } catch (err: any) {
      console.error('Error creating task via Agent:', err);
      toast.error('Failed to create task in Firestore.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell isOpen={isOpen} onClose={onClose} animate={false}>
      <div 
        className="bg-white rounded-3xl shadow-2xl border border-slate-200/80 w-full max-w-xl overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-indigo-500/20 border border-indigo-400/30 rounded-2xl">
              <CheckSquare className="w-5 h-5 text-indigo-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-indigo-300 font-mono">
                  Agentic Action Hub
                </span>
                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  1-Click Execution
                </span>
              </div>
              <h3 className="font-extrabold text-white text-base mt-0.5">
                Create Live System Task
              </h3>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleCreateTask} className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Task Title */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Task Title <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Conduct Zero-Cross switching offset calibration test"
              className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-900 focus:bg-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none transition-all"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Detailed Description & Acceptance Criteria
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Include verification criteria, tolerance bounds, and expected deliverables..."
              className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:bg-white focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none transition-all leading-relaxed"
            />
          </div>

          {/* Grid: Priority, Phase, Estimated Hours */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Priority */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Flag className="w-3.5 h-3.5 text-slate-400" />
                Priority
              </label>
              <select
                value={priority}
                onChange={(e: any) => setPriority(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-indigo-500 outline-none"
              >
                <option value="Low">🟢 Low</option>
                <option value="Medium">🟡 Medium</option>
                <option value="High">🟠 High</option>
                <option value="Critical">🔴 Critical</option>
              </select>
            </div>

            {/* Phase */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                Product Stage
              </label>
              <select
                value={phase}
                onChange={(e) => setPhase(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-indigo-500 outline-none"
              >
                <option value="EVT">EVT (Eng. Validation)</option>
                <option value="DVT">DVT (Design Validation)</option>
                <option value="PVT">PVT (Prod. Validation)</option>
                <option value="GTM">GTM (Go-To-Market)</option>
                <option value="Operations">Operations / Support</option>
              </select>
            </div>

            {/* Estimated Hours */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                Est. Hours
              </label>
              <input
                type="number"
                min="0.5"
                step="0.5"
                value={estimatedEffort}
                onChange={(e) => setEstimatedEffort(Number(e.target.value))}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-indigo-500 outline-none"
              />
            </div>
          </div>

          {/* Grid: Assignee & Due Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Assignee */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <UserPlus className="w-3.5 h-3.5 text-slate-400" />
                Assigned Team Member
              </label>
              <select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                disabled={!isAdmin}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-indigo-500 outline-none disabled:opacity-60"
              >
                <option value="">Select engineer...</option>
                {users.map((u) => (
                  <option key={u.uid || u.id} value={u.uid || u.id}>
                    {u.name || u.displayName || u.email} ({u.role || 'Member'})
                  </option>
                ))}
              </select>
            </div>

            {/* Due Date */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                Target Due Date
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-indigo-500 outline-none"
              />
            </div>
          </div>

          {/* AI Banner info */}
          <div className="p-3 bg-indigo-50/70 border border-indigo-100 rounded-2xl flex items-start gap-2.5 text-indigo-900 text-xs">
            <Sparkles className="w-4 h-4 text-indigo-600 flex-shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              <span className="font-bold">Autonomous Sync:</span> This task will be instantly published to the company's live task board, assigned to the engineer, and monitored by the AI Agent in future progress summaries.
            </div>
          </div>

          {/* Buttons */}
          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-all"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 hover:shadow-indigo-600/30 transition-all flex items-center gap-1.5 disabled:opacity-50 active:scale-95"
            >
              {saving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Saving Task...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Create System Task</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
}
