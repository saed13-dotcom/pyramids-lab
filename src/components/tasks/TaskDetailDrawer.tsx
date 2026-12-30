import React, { useState, useEffect } from 'react';
import {
  X,
  Edit2,
  Trash2,
  MessageSquare,
  Paperclip,
  History,
  FileText,
  Calendar,
  Clock,
  AlertTriangle,
  ExternalLink,
  Upload,
  Send,
  ListChecks,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import { doc, updateDoc } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { db } from '../../firebase';
import { matchesUserRecord } from '../../utils/userHelpers';
import { notifyTelegramEvent } from '../../lib/telegramNotifier';
import UserAvatar from '../ui/UserAvatar';
import TaskSubtasksSection from './TaskSubtasksSection';

interface TaskDetailDrawerProps {
  task: any | null;
  onClose: () => void;
  products: any[];
  phases: any[];
  users: any[];
  profile: any;
  isAdmin: boolean;
  canEdit: boolean;
  comments: any[];
  activityLogs: any[];
  newCommentText: string;
  onCommentTextChange: (val: string) => void;
  onAddComment: (e: React.FormEvent) => void;
  onStatusChange: (taskId: string, status: string) => Promise<void>;
  onPriorityChange: (taskId: string, priority: string) => Promise<void>;
  onOpenEditModal: (task: any) => void;
  onRequestDelete: (taskId: string) => void;
  onDiscussInChat: (task: any) => void;
  onDeleteAttachment: (taskId: string, attachment: any) => Promise<void>;
  formatSafeDate: (ts?: string | null, withTime?: boolean) => string;
  formatSafeDistance: (ts?: string | null) => string;
}

type DrawerTab = 'overview' | 'comments' | 'files' | 'activity';

export default function TaskDetailDrawer({
  task,
  onClose,
  products,
  phases,
  users,
  profile,
  isAdmin,
  canEdit,
  comments,
  activityLogs,
  newCommentText,
  onCommentTextChange,
  onAddComment,
  onStatusChange,
  onPriorityChange,
  onOpenEditModal,
  onRequestDelete,
  onDiscussInChat,
  onDeleteAttachment,
  formatSafeDate,
  formatSafeDistance,
}: TaskDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTab>('overview');
  const [blockerInput, setBlockerInput] = useState('');
  const [savingInline, setSavingInline] = useState(false);

  useEffect(() => {
    setBlockerInput(task?.blockerReason || '');
    setActiveTab('overview');
  }, [task?.id]);

  useEffect(() => {
    if (!task) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [task, onClose]);

  if (!task) return null;

  const phase = phases.find((p) => p.id === task.phaseId);
  const product = products.find((p) => p.id === (phase?.productId || task.productId));
  const assignedUser = users.find((u) => matchesUserRecord(u, task.assignedTo));
  const attachments: any[] = Array.isArray(task.attachments) ? task.attachments : [];
  const taskLogs = activityLogs.filter(
    (log) =>
      log.targetId === task.id ||
      (log.targetName && task.title && log.targetName === task.title)
  );

  const handleInlineFieldUpdate = async (field: string, value: any, label: string) => {
    if (!canEdit || savingInline) return;
    setSavingInline(true);
    try {
      await updateDoc(doc(db, 'tasks', task.id), {
        [field]: value,
        updatedAt: new Date().toISOString(),
      });
      notifyTelegramEvent({
        category: 'task',
        action: `Task ${label} Updated`,
        title: task.title || 'Task',
        actor: profile?.name || profile?.email || 'Engineer',
        details: `${label}: ${value || 'Cleared'}`,
        priority: field === 'blockerReason' && value ? 'p0' : 'normal',
        path: `/tasks?taskId=${encodeURIComponent(task.id)}`,
      });
      toast.success(`${label} updated`);
    } catch (err: any) {
      toast.error(err?.message || `Failed to update ${label}`);
    } finally {
      setSavingInline(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-[2px]" onClick={onClose}>
        <motion.aside
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ type: 'spring', stiffness: 360, damping: 34 }}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
        >
          {/* Drawer Top Bar */}
          <div className="px-5 py-4 bg-[#070D19] text-white flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-bold uppercase tracking-wider">
                {product && (
                  <span className="px-2 py-0.5 rounded bg-[#2098D0]/20 text-[#5CC2F2] border border-[#2098D0]/30">
                    {product.name}
                  </span>
                )}
                {phase && (
                  <span className="text-slate-400 truncate max-w-[220px]">
                    / {phase.name}
                  </span>
                )}
              </div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white leading-snug break-words">
                {task.title}
              </h2>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onDiscussInChat(task)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-sky-300 text-xs font-bold transition-colors cursor-pointer"
                title="Discuss this task in Team Chat"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Chat</span>
              </button>
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenEditModal(task)}
                    className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    title="Full Edit"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDelete(task.id)}
                    className="p-1.5 rounded-lg text-slate-300 hover:text-rose-400 hover:bg-white/10 transition-colors cursor-pointer"
                    title="Delete Task"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Close drawer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Inline Quick-Edit Metadata Grid */}
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Status
              </label>
              <select
                disabled={!canEdit}
                value={task.status || 'Pending'}
                onChange={(e) => onStatusChange(task.id, e.target.value)}
                className={`w-full text-xs font-bold rounded-lg px-2.5 py-1.5 border focus:outline-none cursor-pointer disabled:opacity-70 ${
                  task.status === 'Completed'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : task.status === 'Blocked'
                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                      : task.status === 'In Progress'
                        ? 'bg-sky-50 border-sky-300 text-sky-800'
                        : 'bg-amber-50 border-amber-300 text-amber-800'
                }`}
              >
                <option value="Pending">Pending</option>
                <option value="In Progress">In Progress</option>
                <option value="Blocked">Blocked</option>
                <option value="Completed">Completed</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Priority
              </label>
              <select
                disabled={!canEdit}
                value={task.priority || 'Medium'}
                onChange={(e) => onPriorityChange(task.id, e.target.value)}
                className={`w-full text-xs font-bold rounded-lg px-2.5 py-1.5 border focus:outline-none cursor-pointer disabled:opacity-70 ${
                  task.priority === 'Critical'
                    ? 'bg-rose-50 border-rose-300 text-rose-800'
                    : task.priority === 'High'
                      ? 'bg-orange-50 border-orange-300 text-orange-800'
                      : task.priority === 'Low'
                        ? 'bg-slate-100 border-slate-300 text-slate-700'
                        : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Critical">Critical</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Assignee
              </label>
              {isAdmin ? (
                <select
                  value={task.assignedTo || ''}
                  onChange={(e) => handleInlineFieldUpdate('assignedTo', e.target.value, 'Assignee')}
                  className="w-full text-xs font-semibold rounded-lg px-2 py-1.5 border border-slate-200 bg-white text-slate-800 focus:outline-none focus:border-[#2098D0]"
                >
                  <option value="">Unassigned</option>
                  {users
                    .filter((u) => !u.isBlocked && u.name)
                    .map((u) => (
                      <option key={u.uid || u.id} value={u.uid || u.id}>
                        {u.name}
                      </option>
                    ))}
                </select>
              ) : (
                <div className="flex items-center gap-1.5 py-1 text-xs font-semibold text-slate-700 truncate">
                  {assignedUser && <UserAvatar user={assignedUser} sizeClass="w-5 h-5" />}
                  <span className="truncate">{assignedUser?.name || 'Unassigned'}</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Due Date
              </label>
              <input
                type="date"
                disabled={!canEdit}
                value={task.dueDate || ''}
                onChange={(e) => handleInlineFieldUpdate('dueDate', e.target.value, 'Due Date')}
                className="w-full text-xs font-semibold rounded-lg px-2 py-1.5 border border-slate-200 bg-white text-slate-800 focus:outline-none focus:border-[#2098D0] disabled:opacity-70"
              />
            </div>
          </div>

          {/* Blocker Banner if Status === Blocked */}
          {task.status === 'Blocked' && (
            <div className="px-5 py-3 bg-rose-50 border-b border-rose-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
              <div className="flex items-center gap-2 text-rose-700 text-xs font-bold shrink-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Blocker:</span>
              </div>
              <input
                type="text"
                disabled={!canEdit}
                value={blockerInput}
                onChange={(e) => setBlockerInput(e.target.value)}
                onBlur={() => {
                  if (blockerInput !== (task.blockerReason || '')) {
                    handleInlineFieldUpdate('blockerReason', blockerInput.trim(), 'Blocker Reason');
                  }
                }}
                placeholder="Describe what is blocking this task (saves on blur)..."
                className="flex-1 text-xs px-2.5 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-900 placeholder:text-rose-400 focus:outline-none focus:border-rose-500"
              />
            </div>
          )}

          {/* Drawer Tabs */}
          <div className="px-5 border-b border-slate-200 bg-white flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
            {[
              { id: 'overview', label: 'Overview & Checklist', icon: ListChecks },
              { id: 'comments', label: `Comments (${comments.length})`, icon: MessageSquare },
              { id: 'files', label: `Files (${attachments.length})`, icon: Paperclip },
              { id: 'activity', label: `Activity (${taskLogs.length})`, icon: History },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as DrawerTab)}
                className={`flex items-center gap-1.5 px-3 py-3 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === t.id
                    ? 'border-[#2098D0] text-[#070D19]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <t.icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          {/* Drawer Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-6 custom-scrollbar">
            {activeTab === 'overview' && (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-slate-400" />
                      <span>Expected Output / Deliverable</span>
                    </h4>
                    {task.estimatedEffort && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                        <Clock className="w-3 h-3" /> {task.estimatedEffort}h est.
                      </span>
                    )}
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/70 text-sm text-slate-700 prose prose-sm max-w-none">
                    {task.expectedOutput ? (
                      <ReactMarkdown>{task.expectedOutput}</ReactMarkdown>
                    ) : (
                      <p className="text-xs text-slate-400 italic m-0">
                        No detailed deliverable description yet. Click the Edit icon above to add specs or acceptance criteria.
                      </p>
                    )}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100">
                  <TaskSubtasksSection
                    task={task}
                    canEdit={canEdit}
                    actorName={profile?.name || profile?.email}
                  />
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
                  {task.createdAt && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      Created {formatSafeDate(task.createdAt, true)}
                    </span>
                  )}
                  {task.completedAt && (
                    <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                      Completed {formatSafeDate(task.completedAt, true)}
                    </span>
                  )}
                </div>
              </>
            )}

            {activeTab === 'comments' && (
              <div className="space-y-4">
                <form onSubmit={onAddComment} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newCommentText}
                    onChange={(e) => onCommentTextChange(e.target.value)}
                    placeholder="Write an update or @mention an engineer..."
                    className="flex-1 text-xs px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#2098D0] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!newCommentText.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#2098D0] hover:bg-[#1982B3] disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send</span>
                  </button>
                </form>

                {comments.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-8">
                    No comments on this task yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {comments.map((c) => {
                      const author = users.find((u) => matchesUserRecord(u, c.createdBy));
                      return (
                        <div key={c.id} className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                          <UserAvatar user={author || { name: 'Engineer' }} sizeClass="w-7 h-7" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-800">
                                {author?.name || 'Engineer'}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                {formatSafeDistance(c.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs text-slate-700 mt-1 whitespace-pre-wrap break-words">
                              {c.text}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'files' && (
              <div className="space-y-3">
                {attachments.length === 0 ? (
                  <div className="text-center py-10 border border-dashed border-slate-200 rounded-xl space-y-2">
                    <Upload className="w-5 h-5 text-slate-300 mx-auto" />
                    <p className="text-xs text-slate-400">
                      No attachments yet. Open Full Edit to upload schematics, logs, or photos.
                    </p>
                  </div>
                ) : (
                  attachments.map((att, idx) => (
                    <div
                      key={att.id || att.url || idx}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50"
                    >
                      <a
                        href={att.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-xs font-semibold text-slate-800 hover:text-[#2098D0]"
                      >
                        <Paperclip className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{att.name || 'Attachment'}</span>
                        <ExternalLink className="w-3 h-3 shrink-0 text-slate-400" />
                      </a>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => onDeleteAttachment(task.id, att)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Delete attachment"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'activity' && (
              <div className="space-y-2.5">
                {taskLogs.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-8">
                    No recorded activity yet for this task.
                  </p>
                ) : (
                  taskLogs.map((log, idx) => (
                    <div key={log.id || idx} className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs">
                      <span className="w-2 h-2 rounded-full bg-[#2098D0] mt-1.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-slate-700">
                          <span className="font-bold text-slate-900">{log.userName || 'Engineer'}</span>{' '}
                          {log.details}
                        </p>
                        <span className="text-[10px] text-slate-400">
                          {formatSafeDistance(log.timestamp)}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </motion.aside>
      </div>
    </AnimatePresence>
  );
}
