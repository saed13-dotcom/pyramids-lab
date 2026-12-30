import React, { useState } from 'react';
import { Check, Plus, Trash2, ListChecks } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { db } from '../../firebase';
import { notifyTelegramEvent } from '../../lib/telegramNotifier';

export interface SubtaskItem {
  id: string;
  title: string;
  done: boolean;
}

interface TaskSubtasksSectionProps {
  task: any;
  canEdit: boolean;
  actorName?: string;
}

export default function TaskSubtasksSection({ task, canEdit, actorName }: TaskSubtasksSectionProps) {
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const subtasks: SubtaskItem[] = Array.isArray(task?.subtasks) ? task.subtasks : [];
  const completedCount = subtasks.filter((s) => s.done).length;
  const pct = subtasks.length > 0 ? Math.round((completedCount / subtasks.length) * 100) : 0;

  const persistSubtasks = async (nextSubtasks: SubtaskItem[], notifyDoneAll = false) => {
    setSaving(true);
    try {
      await updateDoc(doc(db, 'tasks', task.id), {
        subtasks: nextSubtasks,
        updatedAt: new Date().toISOString(),
      });
      if (notifyDoneAll && nextSubtasks.length > 0 && nextSubtasks.every((s) => s.done)) {
        notifyTelegramEvent({
          category: 'task',
          action: 'All Subtasks Completed',
          title: task.title || 'Task',
          actor: actorName || 'Engineer',
          details: `${nextSubtasks.length}/${nextSubtasks.length} checklist items done`,
          path: `/tasks?taskId=${encodeURIComponent(task.id)}`,
        });
      }
    } catch (err: any) {
      console.error('Failed to update subtasks:', err);
      toast.error(err?.message || 'Failed to update checklist');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (id: string) => {
    if (!canEdit || saving) return;
    const next = subtasks.map((s) => (s.id === id ? { ...s, done: !s.done } : s));
    await persistSubtasks(next, true);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSubtaskTitle.trim();
    if (!title || !canEdit || saving) return;
    const next: SubtaskItem[] = [
      ...subtasks,
      { id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, title, done: false },
    ];
    setNewSubtaskTitle('');
    await persistSubtasks(next, false);
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || saving) return;
    const next = subtasks.filter((s) => s.id !== id);
    await persistSubtasks(next, false);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListChecks className="w-4 h-4 text-[#2098D0]" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
            Subtasks &amp; Checklist
          </h4>
        </div>
        {subtasks.length > 0 && (
          <span className="text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
            {completedCount}/{subtasks.length} ({pct}%)
          </span>
        )}
      </div>

      {subtasks.length > 0 && (
        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-300 rounded-full ${
              pct === 100 ? 'bg-emerald-500' : 'bg-[#2098D0]'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {subtasks.length === 0 ? (
        <p className="text-xs text-slate-400 italic py-1">
          No checklist steps yet. Add concrete verification steps below.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {subtasks.map((item) => (
            <li
              key={item.id}
              className={`group flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border text-xs transition-all ${
                item.done
                  ? 'bg-emerald-50/40 border-emerald-200/70 text-slate-400'
                  : 'bg-white border-slate-200/80 text-slate-700 hover:border-slate-300'
              }`}
            >
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => handleToggle(item.id)}
                className="flex items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer disabled:cursor-default"
              >
                <span
                  className={`w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                    item.done
                      ? 'bg-emerald-500 border-emerald-500 text-white'
                      : 'border-slate-300 bg-white group-hover:border-[#2098D0]'
                  }`}
                >
                  {item.done && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span className={item.done ? 'line-through truncate' : 'font-medium break-words'}>
                  {item.title}
                </span>
              </button>

              {canEdit && (
                <button
                  type="button"
                  onClick={() => handleDelete(item.id)}
                  className="p-1 text-slate-300 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-all cursor-pointer"
                  title="Remove subtask"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <form onSubmit={handleAdd} className="flex items-center gap-2 pt-1">
          <input
            type="text"
            value={newSubtaskTitle}
            onChange={(e) => setNewSubtaskTitle(e.target.value)}
            placeholder="Add a step (e.g. Measure 3.3V–GND resistance)..."
            className="flex-1 text-xs px-3 py-2 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#2098D0] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newSubtaskTitle.trim() || saving}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </form>
      )}
    </div>
  );
}
