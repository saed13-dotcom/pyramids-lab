import React, { useState } from 'react';
import { Plus, Zap, Calendar, Flag, Package, User } from 'lucide-react';
import { addDoc, collection } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { db, logActivity } from '../../firebase';
import { notifyTelegramEvent } from '../../lib/telegramNotifier';
import { syncReportingSummaryToFirestore } from '../../services/reportingSyncService';

interface TaskQuickAddBarProps {
  products: any[];
  phases: any[];
  users: any[];
  profile: any;
  isAdmin: boolean;
  defaultProductId?: string;
  onOpenDetailedModal: () => void;
}

export default function TaskQuickAddBar({
  products,
  phases,
  users,
  profile,
  isAdmin,
  defaultProductId = '',
  onOpenDetailedModal,
}: TaskQuickAddBarProps) {
  const [title, setTitle] = useState('');
  const [productId, setProductId] = useState(defaultProductId);
  const [assignedTo, setAssignedTo] = useState('');
  const [priority, setPriority] = useState<'Low' | 'Medium' | 'High' | 'Critical'>('Medium');
  const [dueDate, setDueDate] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const activeProducts = products.filter((p) => (p.status || 'Active') === 'Active');

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle || submitting) return;

    setSubmitting(true);
    try {
      const effectiveProductId = productId || defaultProductId || '';
      const matchingPhases = phases
        .filter((ph) => ph.productId === effectiveProductId)
        .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
      const chosenPhase =
        matchingPhases.find((ph) => ph.status === 'In Progress') ||
        matchingPhases[0] ||
        null;

      const finalAssignee = isAdmin ? (assignedTo || profile?.uid || '') : (profile?.uid || '');

      const taskData: any = {
        title: cleanTitle,
        ...(effectiveProductId ? { productId: effectiveProductId } : {}),
        phaseId: chosenPhase?.id || '',
        assignedTo: finalAssignee,
        status: 'Pending',
        priority,
        dueDate: dueDate || '',
        expectedOutput: '',
        subtasks: [],
        createdAt: new Date().toISOString(),
        createdBy: profile?.uid || '',
      };

      const docRef = await addDoc(collection(db, 'tasks'), taskData);

      syncReportingSummaryToFirestore().catch(() => {});

      if (profile) {
        logActivity(
          'task_created',
          `quick-added task: "${cleanTitle}"`,
          docRef.id,
          cleanTitle,
          { name: profile.name, role: profile.role, uid: profile.uid }
        ).catch(() => {});
      }

      const assignedUser = users.find((u) => u.uid === finalAssignee || u.id === finalAssignee);
      notifyTelegramEvent({
        category: 'task',
        action: 'New Task Created',
        title: cleanTitle,
        actor: profile?.name || profile?.email || 'Engineer',
        details: `Assigned to: ${assignedUser?.name || profile?.name || 'Unassigned'} | Priority: ${priority}${dueDate ? ` | Due: ${dueDate}` : ''}`,
        priority: priority === 'Critical' ? 'p0' : priority === 'High' ? 'high' : 'normal',
        path: `/tasks?taskId=${encodeURIComponent(docRef.id)}`,
      });

      setTitle('');
      setDueDate('');
      toast.success('Task added!');
    } catch (err: any) {
      console.error('Quick add task failed:', err);
      toast.error(err?.message || 'Failed to add task');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleQuickSubmit}
      className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-2.5 sm:p-3 flex flex-col lg:flex-row items-stretch lg:items-center gap-2"
    >
      <div className="flex items-center gap-2 flex-1 min-w-0 px-2">
        <span className="w-7 h-7 rounded-lg bg-[#070D19] text-[#5CC2F2] flex items-center justify-center shrink-0">
          <Zap className="w-3.5 h-3.5" />
        </span>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Quick add task... (type title and press Enter)"
          className="w-full text-sm text-slate-800 placeholder:text-slate-400 bg-transparent focus:outline-none py-1.5"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 px-1 lg:px-0">
        <div className="relative flex items-center">
          <Package className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
          <select
            value={productId || defaultProductId}
            onChange={(e) => setProductId(e.target.value)}
            aria-label="Product"
            className="pl-7 pr-6 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 focus:outline-none focus:border-[#2098D0]"
          >
            <option value="">All / General</option>
            {activeProducts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {isAdmin && (
          <div className="relative flex items-center">
            <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <select
              value={assignedTo}
              onChange={(e) => setAssignedTo(e.target.value)}
              aria-label="Assignee"
              className="pl-7 pr-6 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 focus:outline-none focus:border-[#2098D0] max-w-[140px]"
            >
              <option value="">Assign to me</option>
              {users
                .filter((u) => !u.isBlocked && u.name)
                .map((u) => (
                  <option key={u.uid || u.id} value={u.uid || u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        <div className="relative flex items-center">
          <Flag className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as any)}
            aria-label="Priority"
            className="pl-7 pr-5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 focus:outline-none focus:border-[#2098D0]"
          >
            <option value="Low">Low</option>
            <option value="Medium">Medium</option>
            <option value="High">High</option>
            <option value="Critical">Critical</option>
          </select>
        </div>

        <div className="relative flex items-center">
          <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            aria-label="Due Date"
            className="pl-7 pr-2 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 focus:outline-none focus:border-[#2098D0]"
          />
        </div>

        <button
          type="submit"
          disabled={!title.trim() || submitting}
          className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-[#2098D0] hover:bg-[#1982B3] disabled:opacity-40 text-white text-xs font-bold transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{submitting ? 'Adding...' : 'Add'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenDetailedModal}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors cursor-pointer"
          title="Open detailed task form with AI breakdown & phase selection"
        >
          <span>Full Form</span>
        </button>
      </div>
    </form>
  );
}
